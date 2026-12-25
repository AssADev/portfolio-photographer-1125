// The site as it answers : npm run test:site, the site running (npm run dev, or npm run preview after a build).
// Another address : SITE=https://… npm run test:site. No mail is ever sent : the form's is caught in the page
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env } from 'node:process';
import { after, before, test } from 'node:test';

const SITE = (env.SITE ?? 'https://localhost:4321').replace(/\/$/, '');
// (the certificate of the dev server is its own)
if (/^https:\/\/localhost\b/.test(SITE)) env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const get = (path) => fetch(SITE + path, { redirect: 'manual' });
const count = (html, pattern) => (html.match(pattern) ?? []).length;

let paths = [];
before(async () => {
	const sitemap = await get('/sitemap.xml').catch(() =>
		assert.fail(`Nothing answers at ${SITE} : start the site first`)
	);
	paths = [...new Set([...(await sitemap.text()).matchAll(/<loc>([^<]+)/g)].map(([, url]) => new URL(url).pathname))];
});

test('every page of the sitemap answers, with a title, a description and one heading', async () => {
	assert.ok(paths.length > 20, `only ${paths.length} pages in the sitemap`);
	const wrong = [];
	for (const path of paths) {
		const response = await get(path);
		const html = await response.text();
		if (response.status !== 200) wrong.push(`${path} : ${response.status}`);
		if (!/<title>[^<]{5,}/.test(html)) wrong.push(`${path} : no title`);
		if (!/name="description" content="[^"]{20,}/.test(html)) wrong.push(`${path} : no description`);
		if (count(html, /<h1[\s>]/g) !== 1) wrong.push(`${path} : ${count(html, /<h1[\s>]/g)} h1`);
	}
	assert.deepEqual(wrong, []);
});

test('every page has its other language', () => {
	const alone = paths.filter((path) => {
		const other = path.startsWith('/en') ? path.slice(3) || '/' : `/en${path === '/' ? '' : path}`;
		return !paths.includes(other);
	});
	assert.deepEqual(alone, []);
});

test('a page that does not exist says so, the old list of services leads to the home', async () => {
	assert.equal((await get('/nowhere')).status, 404);
	const services = await get('/services');
	assert.equal(services.status, 301);
	assert.equal(new URL(services.headers.get('location'), SITE).pathname, '/');
});

test('the legal pages, in both languages', async () => {
	for (const [path, title] of [
		['/legal-notice', 'Mentions <em>légales</em>'],
		['/privacy', 'Confidentialité'],
		['/en/legal-notice', 'Legal <em>notice</em>'],
		['/en/privacy', 'Privacy']
	]) {
		const response = await get(path);
		const html = await response.text();
		assert.equal(response.status, 200, path);
		assert.match(html, new RegExp(`<h1[^>]*>${title.replace('<em>', '<em[^>]*>')}</h1>`), path);
		assert.ok(html.includes(path.startsWith('/en') ? path.slice(3) : `/en${path}`), path);
		assert.ok(!html.includes('{email}'), path);
	}
});

test('each service : its prices, and no photo twice among those thrown on the pond', async () => {
	const services = paths.filter((path) => path.includes('/services/'));
	assert.ok(services.length >= 8);
	for (const path of services) {
		const html = await (await get(path)).text();
		assert.ok(count(html, /class="service-price-sign"/g) >= 4, `${path} : prices missing`);
		const files = [...html.matchAll(/data-file="([^"]+)"/g)].map(([, file]) => file);
		assert.equal(new Set(files).size, files.length, `${path} : a photo twice`);
	}
});

// In a browser
const chromePath = [
	env.CHROME,
	'C:/Program Files/Google/Chrome/Application/chrome.exe',
	'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
	'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
	'/usr/bin/google-chrome'
].find((path) => path && existsSync(path));

let chrome;
let send;
let evaluate;
let open;
/** Its visits from now on in a browser without WebGPU */
let withoutWebGPU;

const until = async (expression, what) => {
	for (let i = 0; i < 100; i++) {
		if (await evaluate(expression)) return;
		await wait(200);
	}
	assert.fail(`never came : ${what}`);
};

before(async () => {
	if (!chromePath) return;
	const port = 9800 + Math.floor(Math.random() * 190);
	chrome = spawn(chromePath, [
		'--headless=new',
		`--remote-debugging-port=${port}`,
		`--user-data-dir=${mkdtempSync(join(tmpdir(), 'site-test-'))}`,
		'--ignore-certificate-errors',
		'--no-first-run',
		'--window-size=1440,810',
		'about:blank'
	]);
	let target;
	for (let i = 0; i < 60 && !target; i++) {
		await wait(200);
		target = await fetch(`http://127.0.0.1:${port}/json`)
			.then((response) => response.json())
			.then((targets) => targets.find(({ type }) => type === 'page'))
			.catch(() => null);
	}
	assert.ok(target, 'Chrome did not start');
	const socket = new WebSocket(target.webSocketDebuggerUrl);
	await new Promise((resolve) => (socket.onopen = resolve));
	const waiting = new Map();
	let last = 0;
	socket.onmessage = ({ data }) => {
		const { id, result } = JSON.parse(data);
		waiting.get(id)?.(result);
	};
	send = (method, params = {}) =>
		new Promise((resolve) => {
			waiting.set(++last, resolve);
			socket.send(JSON.stringify({ id: last, method, params }));
		});
	evaluate = async (expression) => {
		const { result, exceptionDetails } = await send('Runtime.evaluate', {
			expression,
			awaitPromise: true,
			returnByValue: true
		});
		assert.ok(!exceptionDetails, exceptionDetails?.exception?.description);
		return result?.value;
	};
	await send('Page.enable');
	await send('Network.enable');
	// (no visit counted, no mail sent)
	await send('Network.setBlockedURLs', { urls: ['*api.web3forms.com*'] });
	await send('Page.addScriptToEvaluateOnNewDocument', {
		source: `{
			const real = window.fetch;
			window.fetch = async (url, options) => {
				if (!String(url).includes('web3forms')) return real(url, options);
				window.sent = Object.fromEntries(options.body);
				return new Response('{"success":true}');
			};
		}`
	});
	withoutWebGPU = () => send('Page.addScriptToEvaluateOnNewDocument', { source: 'delete Navigator.prototype.gpu;' });
	open = async (path) => {
		await send('Page.navigate', { url: SITE + path });
		await wait(500);
		await until(
			`document.readyState === 'complete' && !document.querySelector('.service-pond')?.closest('astro-island[ssr]') && !document.querySelector('header')?.closest('astro-island[ssr]')`,
			`${path}, its islands awake`
		);
	};
});
after(() => chrome?.kill());

const CHECKED = `document.querySelector('form [name=services]:checked')?.value`;

const browser = { skip: !chromePath && 'Chrome not found (its path in CHROME)' };

test('in each service, in both languages, a package picked opens the form on it', browser, async () => {
	for (const path of paths.filter((each) => each.includes('/services/'))) {
		await open(path);
		const title = await evaluate(`document.querySelectorAll('.service-offer-title')[1].textContent.trim()`);
		await evaluate(`document.querySelectorAll('.service-offer-book')[1].click()`);
		await until(`!!document.querySelector('.form-offer')`, `${path}, the package in the form`);
		assert.equal(await evaluate(`document.querySelector('.form-offer em').textContent`), title);
		assert.ok(await evaluate(CHECKED), `${path} : its service is not picked in the form`);
	}
});

test('the package goes with the message ; another service picked, it goes no more', browser, async () => {
	const fill = `(() => {
		const put = (name, value) => {
			const field = document.querySelector('form [name="' + name + '"]');
			field.value = value;
			field.dispatchEvent(new Event('input', { bubbles: true }));
			field.dispatchEvent(new Event('change', { bubbles: true }));
		};
		put('identity', 'Test');
		put('email', 'test@example.com');
		put('location', 'Metz');
		put('datetime', new Date().getFullYear() + 1 + '-06-01T10:00');
		put('message', 'Test');
	})()`;
	for (const changed of [false, true]) {
		await open('/services/events');
		await evaluate(`document.querySelectorAll('.service-offer-book')[1].click()`);
		await until(`!!document.querySelector('.form-offer')`, 'the form');
		await evaluate(fill);
		if (changed) await evaluate(`document.querySelector('form [name=services]').click()`);
		await wait(300);
		await evaluate(`document.querySelector('form .submit-cta').click()`);
		await until(`!!window.sent`, 'the message');
		const sent = await evaluate(`window.sent`);
		assert.equal(sent.identity, 'Test');
		if (changed) assert.equal(sent.offer, undefined);
		else assert.match(sent.offer, /.+, \d+ heures?, \d+€/);
		await until(`!!document.querySelector('.form-message.success')`, 'the thanks');
	}
});

test('the package can be taken off, its service kept', browser, async () => {
	await open('/services/pets');
	await evaluate(`document.querySelectorAll('.service-offer-book')[0].click()`);
	await until(`!!document.querySelector('.form-offer')`, 'the form');
	await evaluate(`document.querySelector('#site-contact .form-offer-remove').click()`);
	await until(`!document.querySelector('.form-offer')`, 'the package taken off');
	assert.ok(await evaluate(CHECKED), 'its service stays picked');
});

test('a year mistyped is refused, no message leaves with it', browser, async () => {
	await open('/services/events');
	await evaluate(`document.querySelectorAll('.service-offer-book')[1].click()`);
	await until(`!!document.querySelector('form [name=datetime]')`, 'the form');
	for (const [year, refused] of [
		['34444', true],
		[String(new Date().getFullYear() + 9), true],
		[String(new Date().getFullYear() + 1), false]
	]) {
		await evaluate(`(() => {
			const field = document.querySelector('form [name=datetime]');
			field.value = '${year}-04-23T04:34';
			field.dispatchEvent(new Event('input', { bubbles: true }));
			field.dispatchEvent(new Event('change', { bubbles: true }));
			document.querySelector('form .submit-cta').click();
		})()`);
		await until(
			`/(trop lointaine|too far)/.test(document.querySelector('form').textContent) === ${refused}`,
			`${year}, ${refused ? 'refused' : 'accepted'}`
		);
		assert.equal(await evaluate(`!!window.sent`), false);
	}
});

test('a visit begun on the home comes back to it by the name in the corner', browser, async () => {
	for (const [home, page] of [
		['/', '/services/pets'],
		['/en', '/en/services/pets']
	]) {
		await open(home);
		await evaluate(`(() => {
			const link = document.createElement('a');
			link.href = '${page}';
			document.body.append(link);
			link.click();
			link.remove();
		})()`);
		await until(`location.pathname === '${page}' && !!document.querySelector('.service-pond')`, page);
		await until(
			`document.querySelector('.identity-cta').getAttribute('href') === '${home}'`,
			'the link to the home'
		);
		await evaluate(`document.querySelector('.identity-cta').click()`);
		await until(`location.pathname === '${home}'`, `${home}, from ${page}`);
	}
});

const go = (path) =>
	evaluate(`(() => {
		const link = document.createElement('a');
		link.href = '${path}';
		document.querySelector('#app').append(link);
		link.click();
	})()`);

test('from a page that does not exist, the next ones come with their styles', browser, async () => {
	const sheets = `[...document.head.querySelectorAll('link[rel=stylesheet]')].map((each) => each.getAttribute('href')).sort().join()`;
	await open('/projects/maya-10-2025');
	const whole = await evaluate(sheets);
	await open('/nowhere');
	await go('/projects/maya-10-2025');
	await until(`!!document.querySelector('.project-stage.is-ready')`, 'the project');
	assert.equal(await evaluate(sheets), whole);
	assert.equal(
		await evaluate(`getComputedStyle(document.querySelector('.project-stage-frame img')).objectFit`),
		'cover'
	);
});

test('pages asked for one over the other : the last one comes, whole', browser, async () => {
	await open('/');
	await until(`document.body.classList.contains('has-garden')`, 'the garden');
	for (const path of ['/projects/maya-10-2025', '/', '/nowhere', '/biography', '/', '/services/pets', '/biography']) {
		await go(path);
		await wait(120);
	}
	await until(`location.pathname === '/biography' && !!document.querySelector('.pond.is-visible')`, 'the pond');
	await go('/');
	await wait(100);
	await go('/projects/maya-10-2025');
	await wait(100);
	await go('/');
	await until(`location.pathname === '/' && !document.querySelector('.pond.is-visible')`, 'the home, its pond gone');
	assert.equal(
		await evaluate(`[...document.body.children].filter((each) => each.style.zIndex === '25').length`),
		0,
		'a picture left in flight'
	);
});

test('the sound : from the first gesture, never without the visitor', browser, async () => {
	await open('/services/pets');
	assert.equal(await evaluate(`!!document.querySelector('.control.sound')`), false, 'its button is still there');
	await evaluate(`{
		const Real = window.AudioContext;
		window.AudioContext = class extends Real { constructor(...given) { super(...given); window.heard = this; } };
		window.there = true;
		document.hasFocus = () => window.there;
	}`);
	await wait(500);
	assert.equal(await evaluate(`!!window.heard`), false, 'heard before any gesture');
	await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', text: 'a' });
	await until(`window.heard?.state === 'running'`, 'the sound');
	await evaluate(`window.there = false; dispatchEvent(new Event('blur'))`);
	await until(`window.heard.state === 'suspended'`, 'the silence, the window left');
	await evaluate(`window.there = true; dispatchEvent(new Event('focus'))`);
	await until(`window.heard.state === 'running'`, 'the sound again, back on it');
});

// (the last one : WebGPU stays off after it)
test('without WebGPU, the garden still grows, by WebGL', browser, async (context) => {
	await withoutWebGPU();
	await open('/');
	assert.equal(await evaluate(`'gpu' in navigator`), false);
	const drawn = await evaluate(
		`!!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true })`
	);
	if (!drawn) return context.skip('no graphics card here');
	await until(`document.body.classList.contains('has-garden')`, 'the garden');
});
