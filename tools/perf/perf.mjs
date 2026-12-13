/**
 * Measures the site as a visitor goes through it : frames per second, stalls (and the scripts behind them), the garden's
 * and the pond's GPU time and resolution, memory, console errors. Against the dev server or a production build (it
 * reads the scenes running through `window.__scenes`).
 *
 *   node tools/perf/perf.mjs                      Chrome on this computer (headless, WebGPU)
 *   node tools/perf/perf.mjs --phone              Chrome on an Android phone plugged in by USB (see below)
 *   node tools/perf/perf.mjs --remote             What a device measured itself with `?debug` (an iPhone : see below)
 *   node tools/perf/remote.mjs tour               An iPhone driven through the site over the Wi-Fi (`?remote` : see there)
 *   node tools/perf/perf.mjs scenario.json        Its own steps (the default ones : DEFAULT_STEPS)
 *
 * Options : --url https://localhost:4321/ --width 1600 --height 900 --dpr 1 --mobile (an iPhone : 390×844 ×3, touch)
 * --throttle 4 (computer only : a slower processor) --out .perf
 *
 * The phone : USB debugging on (Settings › About › tap "Build number" 7 times, then Developer options › USB debugging),
 * Chrome open on it, the dev server running here. It needs adb (Android SDK Platform-Tools) : found on the PATH, in
 * %LOCALAPPDATA%\Android\Sdk\platform-tools, in tools/perf/platform-tools, or at $ADB. The phone reaches the dev server
 * through the cable (adb reverse) : its certificate is not trusted there, so its errors are ignored for the test (else :
 * run the server with DEV_HTTP=1 and pass --url=http://localhost:4321/).
 *
 * An iPhone (it cannot be inspected from Windows) : on the same Wi-Fi, open the dev server's « Network » address it prints
 * at start (https://192.168.…:4321/?debug, accept its certificate) and go through the site. In development, `?debug`
 * sends what it measures to the dev server each second (.perf/remote) : `--remote` sums the last visit up (no long frames
 * there : Safari cannot tell them).
 *
 * A step : { "wait": ms } | { "sample": seconds, "label": "…" } | { "navigate": "/path" or "a CSS selector" } |
 * { "eval": "expression" } | { "shot": "name" }
 */
import { execFileSync } from 'node:child_process';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// (`--url=…` or `--url …` : the options that take a value take the next word too)
const VALUED = ['url', 'out', 'width', 'height', 'dpr', 'throttle'];
const args = process.argv.slice(2).reduce((all, arg, index, list) => {
	const previous = list[index - 1];
	if (previous && VALUED.includes(previous.slice(2)) && !arg.startsWith('--')) all[all.length - 1] += `=${arg}`;
	else all.push(arg);
	return all;
}, []);
const flag = (name, fallback) => {
	const found = args.find((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`));
	if (!found) return fallback;
	return found.includes('=') ? found.slice(found.indexOf('=') + 1) : true;
};
const phone = !!flag('phone', false);
const url = flag('url', 'https://localhost:4321/');
const port = Number(new URL(url).port || (url.startsWith('https') ? 443 : 80));
const scenario = args.find((arg) => !arg.startsWith('--'));
const outDir = join(flag('out', '.perf'), new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + (phone ? '-phone' : ''));

/** Through the site as a visitor : the home as it loads, a project of it, the biography (the pond), the home again */
const DEFAULT_STEPS = [
	{ sample: 15, label: 'accueil (chargement)' },
	{ shot: 'accueil' },
	{ navigate: 'a[href^="/projects/"]' },
	{ sample: 8, label: 'projet' },
	{ shot: 'projet' },
	{ navigate: '/biography' },
	{ sample: 10, label: 'biographie (étang)' },
	{ shot: 'biographie' },
	{ navigate: '/' },
	{ sample: 8, label: 'retour accueil' }
];
const steps = scenario ? JSON.parse(readFileSync(scenario, 'utf8')).steps : DEFAULT_STEPS;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fail = (message) => {
	console.error(`\n✖ ${message}\n`);
	process.exit(1);
};

// What a device sent itself (`?debug`, in development) : its last visit, page by page
if (flag('remote', false)) {
	const folder = join(flag('out', '.perf'), 'remote');
	const visits = existsSync(folder)
		? readdirSync(folder)
				.filter((name) => name.endsWith('.jsonl'))
				.map((name) => ({ name, at: statSync(join(folder, name)).mtimeMs }))
				.sort((a, b) => b.at - a.at)
		: [];
	if (!visits.length) fail('Aucune mesure reçue : ouvre le site avec ?debug sur l’appareil, en passant par le serveur de dev.');
	const lines = readFileSync(join(folder, visits[0].name), 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line));
	const device = lines.find((line) => line.device)?.device;
	console.log(`Visite du ${new Date(visits[0].at).toLocaleString('fr-FR')} (${visits[0].name})`);
	if (device) console.log(`${device.agent}\nÉcran ${device.screen} · ${device.cores ?? '?'} cœurs`);
	// (a stretch : the seconds spent on one page, one after the other)
	const stretches = [];
	for (const line of lines) {
		const current = stretches.at(-1);
		if (current && current.page === line.page) current.lines.push(line);
		else stretches.push({ page: line.page, lines: [line] });
	}
	console.table(
		stretches.map(({ page, lines: seconds }) => {
			const fps = seconds.map((second) => second.fps).sort((a, b) => a - b);
			const gpu = seconds.map((second) => second.gpu).filter((value) => value !== null);
			return {
				page,
				secondes: seconds.length,
				'img/s (médiane)': fps[Math.floor(fps.length / 2)],
				'img/s (pire)': fps[0],
				'pire image (ms)': Math.max(...seconds.map((second) => second.worst ?? 0)),
				'GPU (ms)': gpu.length ? +(gpu.reduce((a, b) => a + b, 0) / gpu.length).toFixed(1) : '—',
				scène: seconds.at(-1).scene?.split('\n')[1] ?? '—'
			};
		})
	);
	const errors = lines.flatMap((line) => line.errors ?? []);
	console.log(errors.length ? `Erreurs (${errors.length}) :\n  ${errors.slice(0, 12).join('\n  ')}` : 'Aucune erreur dans la console.');
	process.exit(0);
}

// The browser : this computer's Chrome (headless), or the phone's
let cleanup = () => {};
let target;
if (phone) target = await openOnPhone();
else target = await openOnComputer();

async function openOnComputer() {
	const chrome = [
		process.env.CHROME,
		'C:/Program Files/Google/Chrome/Application/chrome.exe',
		'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
		'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
		'/usr/bin/google-chrome'
	].find((path) => path && existsSync(path));
	if (!chrome) fail('Chrome introuvable : indique son chemin dans la variable CHROME.');
	const debugPort = 9300 + Math.floor(Math.random() * 300);
	const proc = spawn(chrome, [
		'--headless=new',
		`--remote-debugging-port=${debugPort}`,
		`--user-data-dir=${mkdtempSync(join(tmpdir(), 'perf-'))}`,
		'--ignore-certificate-errors',
		'--enable-unsafe-webgpu',
		'--enable-features=Vulkan,WebGPU',
		`--window-size=${flag('width', 1600)},${flag('height', 900)}`,
		'about:blank'
	]);
	cleanup = () => proc.kill();
	for (let i = 0; i < 60; i++) {
		try {
			const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
			const page = list.find((entry) => entry.type === 'page');
			if (page) return page;
		} catch {
			// (not up yet)
		}
		await sleep(250);
	}
	fail('Chrome ne répond pas.');
}

async function openOnPhone() {
	const adb = [
		process.env.ADB,
		join(here, 'platform-tools', 'adb.exe'),
		join(here, 'platform-tools', 'adb'),
		process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
		'adb'
	].find((path) => {
		if (!path) return false;
		try {
			execFileSync(path, ['version'], { stdio: 'ignore' });
			return true;
		} catch {
			return false;
		}
	});
	if (!adb)
		fail(
			'adb introuvable. Installe les « SDK Platform-Tools » d’Android (developer.android.com/tools/releases/platform-tools),\n  ' +
				'décompresse-les dans tools/perf/platform-tools, ou indique le chemin d’adb dans la variable ADB.'
		);
	const run = (...command) => execFileSync(adb, command, { encoding: 'utf8' }).trim();
	const devices = run('devices')
		.split('\n')
		.slice(1)
		.map((line) => line.trim().split(/\s+/))
		.filter((parts) => parts.length >= 2);
	if (!devices.length) fail('Aucun téléphone détecté : branche-le et active le débogage USB.');
	if (devices.some(([, state]) => state === 'unauthorized')) fail('Le téléphone refuse : accepte « Autoriser le débogage USB » sur son écran, puis relance.');
	const serial = devices.find(([, state]) => state === 'device')?.[0];
	if (!serial) fail(`Téléphone dans l’état « ${devices[0][1]} » : débranche-le, rebranche-le et relance.`);
	const adbOn = (...command) => run('-s', serial, ...command);
	const model = adbOn('shell', 'getprop', 'ro.product.model');
	const android = adbOn('shell', 'getprop', 'ro.build.version.release');
	console.log(`Téléphone : ${model} (Android ${android})`);

	// (the phone reaches the dev server through the cable ; this computer reaches its Chrome the same way)
	const debugPort = 9222;
	adbOn('reverse', `tcp:${port}`, `tcp:${port}`);
	adbOn('forward', `tcp:${debugPort}`, 'localabstract:chrome_devtools_remote');
	cleanup = () => {
		try {
			adbOn('forward', '--remove', `tcp:${debugPort}`);
			adbOn('reverse', '--remove', `tcp:${port}`);
		} catch {
			// (unplugged meanwhile)
		}
	};
	try {
		const version = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
		console.log(`Chrome : ${version.Browser}`);
	} catch {
		cleanup();
		fail('Chrome ne répond pas sur le téléphone : ouvre-le, déverrouille l’écran, puis relance.');
	}
	const page = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
	const close = cleanup;
	cleanup = () => {
		void fetch(`http://127.0.0.1:${debugPort}/json/close/${page.id}`).catch(() => {});
		close();
	};
	return page;
}

// The DevTools protocol
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
	ws.addEventListener('open', resolve);
	ws.addEventListener('error', reject);
});
let id = 0;
const pending = new Map();
const errors = [];
ws.addEventListener('message', ({ data }) => {
	const message = JSON.parse(data);
	if (message.id && pending.has(message.id)) {
		pending.get(message.id)(message);
		pending.delete(message.id);
	} else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
		errors.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
	} else if (message.method === 'Runtime.exceptionThrown') {
		errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
	}
});
const send = (method, params = {}) =>
	new Promise((resolve) => {
		pending.set(++id, resolve);
		ws.send(JSON.stringify({ id, method, params }));
	});
const evaluate = async (expression) => {
	const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
	return response.result?.result?.value ?? null;
};

// Each frame's interval, and the long ones with the scripts that made them (Long Animation Frames)
const LOGGER = `(() => {
	window.__frames = [];
	window.__loaf = [];
	let last = performance.now();
	const tick = (t) => { window.__frames.push(t - last); last = t; requestAnimationFrame(tick); };
	requestAnimationFrame(tick);
	try {
		new PerformanceObserver((list) => {
			for (const e of list.getEntries()) {
				if (e.duration < 50) continue;
				const end = e.startTime + e.duration;
				window.__loaf.push({
					at: Math.round(e.startTime), ms: Math.round(e.duration),
					render: e.renderStart ? Math.round(end - e.renderStart) : 0,
					style: e.styleAndLayoutStart ? Math.round(end - e.styleAndLayoutStart) : 0,
					scripts: e.scripts.map((s) => [Math.round(s.duration), s.sourceFunctionName || s.invoker, (s.sourceURL || '').replace(/^.*\\//, '').replace(/\\?.*$/, '')]).filter((s) => s[0] > 4)
				});
			}
		}).observe({ type: 'long-animation-frame', buffered: true });
	} catch {}
})();`;
const STATS = `(() => {
	const scenes = window.__scenes ? [...window.__scenes].map((scene) => scene.debugInfo()).filter(Boolean) : [];
	const g = scenes.find((scene) => scene.kind === 'garden'), p = scenes.find((scene) => scene.kind === 'pond');
	const num = (v, d = 1) => (typeof v === 'number' ? +v.toFixed(d) : null);
	return {
		garden: g ? { gpu: num(g.gpu), ratio: num(g.ratio, 2), finest: num(g.finest, 2), density: num(g.density, 2) } : null,
		pond: p ? { gpu: num(p.gpu), sharpness: num(p.sharpness, 2) } : null,
		heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null
	};
})()`;

await send('Runtime.enable');
await send('Page.enable');
await send('Page.addScriptToEvaluateOnNewDocument', { source: LOGGER });
if (phone) await send('Security.setIgnoreCertificateErrors', { ignore: true });
else {
	// (`--mobile` : an iPhone's screen, touched, unless sizes are given)
	const mobile = !!flag('mobile', false);
	await send('Emulation.setDeviceMetricsOverride', {
		width: Number(flag('width', mobile ? 390 : 1600)),
		height: Number(flag('height', mobile ? 844 : 900)),
		deviceScaleFactor: Number(flag('dpr', mobile ? 3 : 1)),
		mobile
	});
	if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
	const throttle = Number(flag('throttle', 1));
	if (throttle > 1) await send('Emulation.setCPUThrottlingRate', { rate: throttle });
}
await send('Page.navigate', { url });
await sleep(1500);

mkdirSync(outDir, { recursive: true });
const device = await evaluate(`(async () => {
	const adapter = await navigator.gpu?.requestAdapter?.().catch(() => null);
	const info = adapter?.info ?? {};
	return {
		screen: innerWidth + '×' + innerHeight + ' @' + devicePixelRatio, cores: navigator.hardwareConcurrency, memory: navigator.deviceMemory ?? null,
		gpu: adapter ? [info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'WebGPU' : 'pas de WebGPU',
		agent: navigator.userAgent
	};
})()`);
console.log(`Écran ${device?.screen} · ${device?.cores} cœurs · ${device?.memory ?? '?'} Go · GPU : ${device?.gpu}`);

const seconds = [];
const shots = [];
let seen = 0;
for (const step of steps) {
	if (step.wait) await sleep(step.wait);
	if (step.eval) console.log('  eval :', JSON.stringify(await evaluate(step.eval)));
	if (step.navigate) {
		const where = JSON.stringify(step.navigate);
		const ok = await evaluate(`(() => {
			const to = ${where}.startsWith('/') ? ${where} : document.querySelector(${where})?.getAttribute('href');
			if (!to) return false;
			const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove();
			return to;
		})()`);
		console.log(ok ? `→ ${ok}` : `✖ pas de lien pour ${step.navigate}`);
	}
	if (step.shot) {
		// (a capture holds the page's frames up while it is taken, the longer the larger the screen : those are not counted)
		const from = await evaluate('performance.now()');
		const shot = await send('Page.captureScreenshot', { format: 'png' });
		if (shot.result) writeFileSync(join(outDir, `${step.shot}.png`), Buffer.from(shot.result.data, 'base64'));
		await sleep(400);
		shots.push([from, await evaluate('performance.now()')]);
		seen = (await evaluate('window.__frames.length')) ?? seen;
	}
	if (step.sample) {
		for (let s = 0; s < step.sample; s++) {
			await sleep(1000);
			const [count, gaps] = await evaluate(`[window.__frames.length, window.__frames.slice(${seen}).map(Math.round)]`) ?? [seen, []];
			seen = count;
			const stats = await evaluate(STATS);
			seconds.push({ label: step.label, gaps, ...stats });
		}
	}
}
const longFrames = ((await evaluate('window.__loaf')) ?? []).filter(
	(frame) => !shots.some(([from, to]) => frame.at + frame.ms > from && frame.at < to)
);

// The report : by stretch of the visit, then what the long frames were spent on
const percentile = (values, share) => values[Math.min(values.length - 1, Math.floor(values.length * share))] ?? 0;
const rows = [];
for (const label of [...new Set(seconds.map((second) => second.label))]) {
	const stretch = seconds.filter((second) => second.label === label);
	const gaps = stretch.flatMap((second) => second.gaps).sort((a, b) => a - b);
	const last = stretch.at(-1);
	const fps = stretch.map((second) => second.gaps.length).sort((a, b) => a - b);
	rows.push({
		étape: label,
		'img/s (médiane)': percentile(fps, 0.5),
		'img/s (pire)': fps[0] ?? 0,
		'p95 (ms)': percentile(gaps, 0.95),
		'pire (ms)': gaps.at(-1) ?? 0,
		'> 50 ms': gaps.filter((gap) => gap > 50).length,
		'jardin GPU (ms)': last.garden?.gpu ?? '—',
		'jardin résolution': last.garden ? `${last.garden.ratio}/${last.garden.finest}` : '—',
		'étang GPU (ms)': last.pond?.gpu ?? '—',
		'étang netteté': last.pond?.sharpness ?? '—',
		'mémoire JS (Mo)': last.heap ?? '—'
	});
}
console.log('');
console.table(rows);

const spent = new Map();
for (const frame of longFrames)
	for (const [duration, name, file] of frame.scripts) {
		const key = `${name || '?'} (${file || '?'})`;
		spent.set(key, (spent.get(key) ?? 0) + duration);
	}
const heaviest = [...spent].sort((a, b) => b[1] - a[1]).slice(0, 10);
if (heaviest.length) {
	console.log(`Images de plus de 50 ms : ${longFrames.length}. Le temps passé, par script :`);
	for (const [key, duration] of heaviest) console.log(`  ${String(Math.round(duration)).padStart(6)} ms  ${key}`);
}
// (what the scripts do not explain : the page's own styles, layout and paint, or a frame held by the GPU)
const unexplained = longFrames
	.map((frame) => ({ ...frame, scripted: frame.scripts.reduce((sum, [duration]) => sum + duration, 0) }))
	.filter((frame) => frame.ms - frame.scripted > 100)
	.sort((a, b) => b.ms - a.ms)
	.slice(0, 6);
if (unexplained.length) {
	console.log('Images longues hors scripts (à s, durée : scripts / styles et mise en page / rendu) :');
	for (const frame of unexplained)
		console.log(`  ${(frame.at / 1000).toFixed(1).padStart(6)} s  ${frame.ms} ms : ${frame.scripted} / ${frame.style ?? '?'} / ${frame.render ?? '?'} ms`);
}
console.log(errors.length ? `\nErreurs (${errors.length}) :\n  ${errors.slice(0, 12).join('\n  ')}` : '\nAucune erreur dans la console.');

writeFileSync(join(outDir, 'report.json'), JSON.stringify({ url, phone, device, rows, longFrames, errors, seconds }, null, '\t'));
console.log(`\nRapport et captures : ${outDir}`);
ws.close();
cleanup();
process.exit(0);
