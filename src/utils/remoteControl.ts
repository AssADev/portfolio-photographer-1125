import { debugScenes } from '#utils/debug.ts';
import { sleep } from '#utils/sleep.ts';

/**
 * `?remote`, in development : this page asks the dev server for orders, one after the other, and sends back what each
 * gave, with the frames drawn while it ran. They are given from this computer by `node tools/perf/remote.mjs` : a phone
 * that cannot be inspected from it (an iPhone, over the Wi-Fi) driven and measured all the same.
 *
 * An order : { do: 'info' | 'logs' | 'eval' | 'navigate' | 'load' | 'scroll' | 'click' | 'sample' | 'wait' | 'shot' |
 * 'record', arg, duration, scale, steps }
 */
type Order = {
	id: string;
	do: string;
	arg?: unknown;
	duration?: number;
	scale?: number;
	label?: string;
	steps?: Order[];
};

let started = false;
const logs: string[] = [];

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** This tab's own name, the same from page to page and from one load to the next */
const deviceId = () => {
	let id = sessionStorage.getItem('remote-device');
	if (!id) {
		id = Math.random().toString(36).slice(2, 10);
		sessionStorage.setItem('remote-device', id);
	}
	return id;
};

const text = (value: unknown) => {
	if (value instanceof Error) return value.message;
	if (typeof value === 'string') return value;
	try {
		return JSON.stringify(value);
	} catch {
		return String(value);
	}
};

/** What the console says, kept to be sent on demand (the last 300 lines) */
const captureConsole = () => {
	const keep = (line: string) => {
		logs.push(line);
		if (logs.length > 300) logs.shift();
	};
	for (const level of ['log', 'info', 'warn', 'error'] as const) {
		const original = console[level].bind(console);
		console[level] = (...args: unknown[]) => {
			keep(`[${level}] ${args.map(text).join(' ')}`);
			original(...args);
		};
	}
	addEventListener('error', (event) =>
		keep(`[exception] ${event.message} (${event.filename?.replace(/^.*\//, '')}:${event.lineno})`)
	);
	addEventListener('unhandledrejection', (event) => keep(`[rejet non géré] ${text(event.reason)}`));
};

/** The frames drawn from now on, until the returned function is called : what it gives sums them up */
const recordFrames = () => {
	const gaps: number[] = [];
	const from = performance.now();
	let last = from;
	let on = true;
	const frame = (now: number) => {
		if (!on) return;
		gaps.push(now - last);
		last = now;
		requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
	return () => {
		on = false;
		const seconds = (performance.now() - from) / 1000;
		const sorted = gaps.map(Math.round).sort((a, b) => a - b);
		const running = [...debugScenes].map((each) => each.debugInfo()).filter((each) => each !== null);
		const timed = running.filter((each) => each.gpu !== null);
		return {
			seconds: +seconds.toFixed(1),
			fps: seconds > 0.2 ? Math.round(gaps.length / seconds) : null,
			p95: sorted[Math.floor(sorted.length * 0.95)] ?? null,
			worst: sorted.at(-1) ?? null,
			// (a frame over 25 ms : one at least missed at 60 Hz, a jolt ; over 50 ms : a stall the eye sees)
			missed: gaps.filter((gap) => gap > 25).length,
			long: gaps.filter((gap) => gap > 50).length,
			gpu: timed.length ? +timed.reduce((sum, each) => sum + each.gpu!, 0).toFixed(1) : null,
			scenes: running.map((each) => `${each.kind} ×${each.ratio.toFixed(2)}`)
		};
	};
};

const find = (selector: string) => {
	const element = document.querySelector(selector);
	if (!element) throw new Error(`rien ne répond à ${selector}`);
	return element;
};

/** The next page in place (Astro's router brings it in) : resolved once it is there */
const pageLoaded = (timeout = 12000) =>
	new Promise<void>((resolve) => {
		const done = () => {
			clearTimeout(timer);
			document.removeEventListener('astro:page-load', done);
			resolve();
		};
		const timer = setTimeout(done, timeout);
		document.addEventListener('astro:page-load', done);
	});

const navigate = async (where: string) => {
	const to = where.startsWith('/') ? where : find(where).getAttribute('href');
	if (!to) throw new Error(`pas de lien dans ${where}`);
	const path = (href: string) => new URL(href, location.href).pathname.replace(/(.)\/$/, '$1');
	const from = location.pathname;
	// (what the router did meanwhile : told when the page did not change)
	const seen: string[] = [];
	const events = ['astro:before-preparation', 'astro:before-swap', 'astro:page-load'];
	const start = performance.now();
	const note = (event: Event) =>
		seen.push(`${event.type.slice(6)} ${location.pathname} ${Math.round(performance.now() - start)} ms`);
	events.forEach((type) => document.addEventListener(type, note));
	const loaded = pageLoaded();
	// (a link clicked, as a visitor would : the router, its transition, the language's shutter)
	const link = document.createElement('a');
	link.href = to;
	document.body.append(link);
	link.click();
	link.remove();
	await loaded;
	// (the address may change after the page is there, a transition of the site's holding it)
	while (path(location.href) !== path(to) && performance.now() - start < 12000) await sleep(100);
	events.forEach((type) => document.removeEventListener(type, note));
	if (path(location.href) !== path(to))
		throw new Error(
			`toujours sur ${path(location.href)} (${from} → ${path(to)} demandé ; routeur : ${seen.join(', ') || 'rien'})`
		);
	return location.pathname;
};

/** Where to scroll to : 'top', 'bottom', a position, '+800' or '-800' from here, an element */
const scrollTarget = (to: unknown) => {
	const most = document.documentElement.scrollHeight - innerHeight;
	const within = (y: number) => Math.round(Math.min(most, Math.max(0, y)));
	if (to === 'top') return 0;
	if (to === 'bottom' || to === undefined) return within(most);
	if (typeof to === 'number') return within(to);
	if (typeof to === 'string' && /^[+-]\d+$/.test(to)) return within(scrollY + Number(to));
	if (typeof to === 'string' && /^\d+$/.test(to)) return within(Number(to));
	return within(find(String(to)).getBoundingClientRect().top + scrollY);
};

/**
 * Scrolled as a finger would carry the page there : eased, over `duration` (the page's own scroll, as on a phone). Each
 * step a script takes ends in a `scrollend` of its own, where a finger's scroll ends in one : Astro's router writes the
 * position in the history at each (`replaceState`), and past a few hundred in a few seconds the browser ignores them all,
 * the next page's address with them (the page changes, its address stays). Held back meanwhile, one given at the end
 */
const scroll = async (to: unknown, duration = 2000) => {
	const from = scrollY;
	const target = scrollTarget(to);
	const start = performance.now();
	const holdBack = (event: Event) => event.stopImmediatePropagation();
	addEventListener('scrollend', holdBack, { capture: true });
	try {
		for (;;) {
			const t = Math.min(1, (performance.now() - start) / Math.max(1, duration));
			const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
			scrollTo(0, from + (target - from) * eased);
			if (t >= 1) break;
			await nextFrame();
		}
		await nextFrame();
	} finally {
		removeEventListener('scrollend', holdBack, { capture: true });
	}
	document.dispatchEvent(new Event('scrollend', { bubbles: true }));
	await sleep(300);
	return Math.round(scrollY);
};

/** An expression (or statements, with their own `return`), awaited */
const evaluate = async (code: string) => {
	let run: () => Promise<unknown>;
	try {
		run = new Function(`return (async () => (${code}\n))()`) as () => Promise<unknown>;
	} catch {
		run = new Function(`return (async () => {${code}\n})()`) as () => Promise<unknown>;
	}
	return run();
};

/** What can be sent back of a value */
const plain = (value: unknown): unknown => {
	if (value instanceof Element) return value.outerHTML.slice(0, 500);
	if (value instanceof Error) return `${value.name} : ${value.message}`;
	try {
		return JSON.parse(JSON.stringify(value ?? null));
	} catch {
		return String(value);
	}
};

const info = () => ({
	page: location.pathname + location.search,
	title: document.title,
	scroll: Math.round(scrollY),
	height: document.documentElement.scrollHeight,
	screen: `${innerWidth}×${innerHeight} @${devicePixelRatio}`,
	agent: navigator.userAgent,
	cores: navigator.hardwareConcurrency ?? null,
	visible: document.visibilityState === 'visible'
});

/** The canvases seen now (the garden, the pond...), in the page's order */
const shownCanvases = () =>
	[...document.querySelectorAll('canvas')].filter((canvas) => {
		const rect = canvas.getBoundingClientRect();
		const style = getComputedStyle(canvas);
		return (
			canvas.width > 0 &&
			rect.width > 0 &&
			rect.height > 0 &&
			rect.bottom > 0 &&
			rect.top < innerHeight &&
			style.visibility !== 'hidden' &&
			style.display !== 'none' &&
			Number(style.opacity) > 0
		);
	});

/**
 * The canvases as the screen shows them : each at its place, stretched to the screen's own pixels (`scale` per CSS px)
 * as the browser does, on the page's background. The text and the buttons over them are not there (they are no
 * picture : the page's own HTML)
 */
const paint = (context: CanvasRenderingContext2D, scale: number) => {
	context.fillStyle = getComputedStyle(document.body).backgroundColor || '#fff';
	context.fillRect(0, 0, context.canvas.width, context.canvas.height);
	context.imageSmoothingEnabled = true;
	context.imageSmoothingQuality = 'high';
	for (const canvas of shownCanvases()) {
		const rect = canvas.getBoundingClientRect();
		context.globalAlpha = Number(getComputedStyle(canvas).opacity) || 1;
		try {
			context.drawImage(canvas, rect.left * scale, rect.top * scale, rect.width * scale, rect.height * scale);
		} catch {
			// (a canvas that cannot be read : left out)
		}
	}
	context.globalAlpha = 1;
};

const surface = (scale: number) => {
	const canvas = document.createElement('canvas');
	canvas.width = Math.round(innerWidth * scale);
	canvas.height = Math.round(innerHeight * scale);
	return { canvas, context: canvas.getContext('2d')! };
};

/** Sent to the dev server, kept in .perf/shots : its path there */
const upload = async (name: string, blob: Blob) => {
	const response = await fetch(`/__remote/upload?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
	if (!response.ok) throw new Error(`envoi refusé (${response.status})`);
	return ((await response.json()) as { path: string }).path;
};

/** A name of its own for a file : the page, the moment */
const fileName = (label: unknown, extension: string) =>
	`${String(label ?? (location.pathname.replace(/\W+/g, '-').replace(/^-|-$/g, '') || 'accueil')).replace(/[^\w-]+/g, '-')}-${Date.now().toString(36)}.${extension}`;

/**
 * A picture of the screen's scenes, at the screen's own pixels : what the eye sees of their sharpness. Taken in the frame
 * they are drawn in (their picture is there only until the next one begins), with each canvas's own pixels beside
 */
const shot = async ({ arg, scale }: Order) => {
	const ratio = Number(scale ?? devicePixelRatio);
	const { canvas, context } = surface(ratio);
	const raw: Array<{ canvas: HTMLCanvasElement; name: string }> = [];
	await new Promise<void>((resolve) =>
		requestAnimationFrame(() => {
			paint(context, ratio);
			for (const each of shownCanvases()) {
				if (each.width < 200) continue;
				const copy = document.createElement('canvas');
				copy.width = each.width;
				copy.height = each.height;
				copy.getContext('2d')!.drawImage(each, 0, 0);
				raw.push({ canvas: copy, name: String(each.className || 'canvas').split(' ')[0] });
			}
			resolve();
		})
	);
	const encode = (source: HTMLCanvasElement) =>
		new Promise<Blob>((resolve, reject) =>
			source.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('image vide'))), 'image/png')
		);
	const screen = await upload(fileName(arg, 'png'), await encode(canvas));
	const own: Record<string, string> = {};
	for (const each of raw)
		own[`${each.name} ${each.canvas.width}×${each.canvas.height}`] = await upload(
			fileName(`${arg ?? 'shot'}-${each.name}`, 'png'),
			await encode(each.canvas)
		);
	return { screen, scale: ratio, canvases: own };
};

/**
 * A film of the screen's scenes over `arg` seconds (or as long as `steps`, the orders run meanwhile : a scroll, a page
 * changing), at `scale` pixels per CSS px (2 by default : the screen's own would slow it down)
 */
const record = async (order: Order) => {
	const ratio = Number(order.scale ?? Math.min(2, devicePixelRatio));
	const { canvas, context } = surface(ratio);
	const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((each) =>
		MediaRecorder.isTypeSupported(each)
	);
	if (!type) throw new Error('pas de MediaRecorder ici');
	const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 10_000_000 });
	const chunks: Blob[] = [];
	recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
	let on = true;
	const frame = () => {
		if (!on) return;
		paint(context, ratio);
		requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
	recorder.start(500);
	const start = performance.now();
	const done: unknown[] = [];
	for (const step of order.steps ?? []) {
		const act = orders[step.do];
		if (!act || step.do === 'record' || step.do === 'load') throw new Error(`pas pendant un film : ${step.do}`);
		done.push(plain(await act(step)));
	}
	await sleep(Math.max(0, Number(order.arg ?? 0) * 1000 - (performance.now() - start)) + 300);
	on = false;
	const stopped = new Promise((resolve) => (recorder.onstop = resolve));
	recorder.stop();
	await stopped;
	const path = await upload(fileName(order.label, type.includes('mp4') ? 'mp4' : 'webm'), new Blob(chunks, { type }));
	return { film: path, seconds: +((performance.now() - start) / 1000).toFixed(1), scale: ratio, steps: done };
};

/** A finger put down and lifted at `x`, `y` (CSS px) : on whatever is there, as a visitor's tap */
const tap = ({ arg }: Order) => {
	const [x, y] = String(arg ?? '')
		.split(/[\s,]+/)
		.map(Number);
	if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('tap x y');
	const target = document.elementFromPoint(x, y);
	if (!target) throw new Error(`rien en ${x}, ${y}`);
	const at = { clientX: x, clientY: y, bubbles: true, cancelable: true, composed: true, view: window };
	const pointer = { ...at, pointerId: 1, pointerType: 'touch', isPrimary: true };
	target.dispatchEvent(new PointerEvent('pointerdown', pointer));
	target.dispatchEvent(new PointerEvent('pointerup', pointer));
	target.dispatchEvent(new MouseEvent('click', at));
	return `${target.tagName.toLowerCase()}${target.className ? `.${String(target.className).split(' ')[0]}` : ''}`;
};

/** A key pressed (Escape, Enter, ArrowDown...) where the focus is */
const key = ({ arg }: Order) => {
	const name = String(arg ?? 'Escape');
	const target = document.activeElement ?? document.body;
	for (const type of ['keydown', 'keyup'])
		target.dispatchEvent(new KeyboardEvent(type, { key: name, code: name, bubbles: true, cancelable: true }));
	return name;
};

const orders: Record<string, (order: Order) => unknown> = {
	tap,
	key,
	info,
	logs: () => logs.splice(0),
	eval: ({ arg }) => evaluate(String(arg)),
	navigate: ({ arg }) => navigate(String(arg ?? '/')),
	scroll: ({ arg, duration }) => scroll(arg, duration),
	click: ({ arg }) => {
		const element = find(String(arg)) as HTMLElement;
		element.click();
		return element.outerHTML.slice(0, 200);
	},
	sample: ({ arg }) => sleep(Number(arg ?? 5) * 1000),
	wait: ({ arg }) => sleep(Number(arg ?? 1000)),
	shot,
	record,
	// (answered first : the page is gone right after, the next one asks again for orders)
	load: ({ arg }) => {
		setTimeout(() => location.assign(String(arg ?? location.pathname)), 100);
		return String(arg ?? location.pathname);
	}
};

/** What an order gave, sent back : again if it did not get there (the Wi-Fi, a request held up) */
const answer = async (body: string) => {
	for (let attempt = 0; attempt < 4; attempt++) {
		try {
			const response = await fetch('/__remote/result', { method: 'POST', body, keepalive: body.length < 60000 });
			if (response.ok) return;
		} catch {
			// (tried again)
		}
		await sleep(500 * (attempt + 1));
	}
};

const run = async (order: Order) => {
	const stop = recordFrames();
	let result: { ok: boolean; value?: unknown; error?: string };
	try {
		const act = orders[order.do];
		if (!act) throw new Error(`ordre inconnu : ${order.do}`);
		result = { ok: true, value: plain(await act(order)) };
	} catch (error) {
		result = { ok: false, error: text(error) };
	}
	await answer(JSON.stringify({ id: order.id, ...result, frames: stop(), page: location.pathname }));
};

/** The screen kept on while the page is there : gone dark, the device takes no more orders (let go of once hidden) */
const stayAwake = () => {
	const hold = () => {
		if (document.visibilityState === 'visible') void navigator.wakeLock?.request('screen').catch(() => {});
	};
	document.addEventListener('visibilitychange', hold);
	// (some browsers grant it only once the page was touched)
	addEventListener('pointerdown', hold, { once: true });
	hold();
};

/** Asks for orders, one after the other, as long as the page is there */
export function startRemoteControl() {
	if (started) return;
	started = true;
	captureConsole();
	stayAwake();
	const id = deviceId();

	void (async () => {
		for (;;) {
			// (a request the network lost, never answered : given up after the time the server holds one, and asked again)
			const abort = new AbortController();
			const timer = setTimeout(() => abort.abort(), 35000);
			try {
				const response = await fetch(
					`/__remote/next?device=${id}&page=${encodeURIComponent(location.pathname)}`,
					{
						cache: 'no-store',
						signal: abort.signal
					}
				);
				clearTimeout(timer);
				if (response.status === 200) {
					const order = (await response.json()) as Order;
					await run(order);
					// (this page is about to be left : the next one takes the following orders)
					if (order.do === 'load') return;
				} else if (response.status !== 204) await sleep(2000);
			} catch {
				clearTimeout(timer);
				// (the dev server restarting, the Wi-Fi lost for a moment)
				await sleep(1000);
			}
		}
	})();
}
