/**
 * The GPU's preflight, without three : WebGPU, else WebGL. Only a visitor with no GPU at all never downloads the scenes
 * (the pages show their plain fallback).
 */
type GPUUnsupportedReason = 'no-api' | 'no-adapter' | 'software' | 'device' | 'timeout' | 'no-webgl';

/** `device` : none, it draws by WebGL */
type GPUProbe =
	| { ok: true; device: GPUDevice | null; vendor: string; architecture: string }
	| { ok: false; reason: GPUUnsupportedReason };

/** (long : a machine just woken takes seconds to give its GPU, and the loader waits) */
const TIMEOUT = 12_000;

const SOFTWARE = 'software';
let bySoftware = false;
/** No GPU draws here, the processor does (the browser's graphics acceleration switched off, or its driver missing) */
export const drawnBySoftware = () => bySoftware;

/** Those that draw far less in a frame than the others, by their maker */
export const isSmallGPU = (vendor = '', architecture = '') =>
	/software|intel|qualcomm|arm|img|imagination|samsung|mediatek|broadcom/.test(vendor.toLowerCase()) ||
	// (AMD's drawn by the processor's own chip, on most of its laptops)
	(/amd/.test(vendor.toLowerCase()) && architecture.startsWith('gcn-5'));

/**
 * A GPU lost here not long ago, or a page that died as its scenes started (its mark still there, neither calm nor left) :
 * they are made lighter from then on, one at a time. Made again just as they were, they would only fell it again
 */
const SHAKEN = { lost: 'gpu:lost', starting: 'gpu:starting', lasts: 1_800_000, calm: 12_000 };
let shaken = false;
const shake = () => {
	shaken = true;
	try {
		sessionStorage.setItem(SHAKEN.lost, String(Date.now()));
	} catch {
		// (no storage : for this page only)
	}
};
export const isShaken = () => {
	if (shaken) return true;
	try {
		return (shaken = Date.now() - Number(sessionStorage.getItem(SHAKEN.lost) ?? 0) < SHAKEN.lasts);
	} catch {
		return false;
	}
};
let watched = false;
const watchStart = () => {
	if (watched) return;
	watched = true;
	try {
		if (sessionStorage.getItem(SHAKEN.starting)) shake();
		sessionStorage.setItem(SHAKEN.starting, '1');
		const calm = () => sessionStorage.removeItem(SHAKEN.starting);
		window.addEventListener('pagehide', calm);
		void visibleDelay(SHAKEN.calm).then(calm);
	} catch {
		// (no storage : nothing to know it by)
	}
};

/** Apple's : fast, but slowed far more than the others by one long shader holding much at once */
export const isAppleGPU = (vendor = '') => /apple/.test(vendor.toLowerCase());

/** Resolves once the page has been visible for `ms` : a tab opened in the background may get no adapter until shown */
function visibleDelay(ms: number) {
	return new Promise<void>((resolve) => {
		let left = ms;
		let started = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const finish = () => {
			document.removeEventListener('visibilitychange', toggle);
			resolve();
		};
		const run = () => {
			started = performance.now();
			timer = setTimeout(finish, left);
		};
		const toggle = () => {
			if (!document.hidden) return run();
			clearTimeout(timer);
			left = Math.max(left - (performance.now() - started), 0);
		};
		document.addEventListener('visibilitychange', toggle);
		if (!document.hidden) run();
	});
}

let probing: Promise<GPUProbe> | null = null;

/**
 * In development, Astro's router loads the next page whole in a hidden frame before each change of page (to keep its
 * islands' styles) : nothing is drawn there, or a second garden and pond would be built on the way, holding it up
 */
const inPreloadFrame = () => import.meta.env.DEV && typeof window !== 'undefined' && window.self !== window.top;

/** WebGPU failed here once made (a shader refused, its device never coming) : WebGL from then on */
let webglOnly = false;
export const settleForWebGL = () => {
	webglOnly = true;
	probing = null;
};

/** The faster of two graphics cards. (Windows doesn't heed it yet, and says so in the console : not asked for there) */
const wanted = (): GPURequestAdapterOptions =>
	/Windows/.test(navigator.userAgent) ? {} : { powerPreference: 'high-performance' };

/** A WebGPU core device. Compatibility-only adapters (Android on GLES) and software ones are left to WebGL */
async function probeWebGPU(): Promise<GPUProbe> {
	if (webglOnly || !('gpu' in navigator) || !navigator.gpu) return { ok: false, reason: 'no-api' };
	const adapter = await navigator.gpu.requestAdapter(wanted()).catch(() => null);
	if (!adapter) return { ok: false, reason: 'no-adapter' };
	const info = adapter.info as (GPUAdapterInfo & { isFallbackAdapter?: boolean }) | undefined;
	if (info?.isFallbackAdapter) return { ok: false, reason: 'software' };

	// (all it can do, or else only what every device does : some refuse a feature they announce)
	const device =
		(await adapter
			.requestDevice({ requiredFeatures: [...adapter.features] as GPUFeatureName[] })
			.catch(() => null)) ??
		(await navigator.gpu
			.requestAdapter(wanted())
			.then((again) => again?.requestDevice() ?? null)
			.catch(() => null));
	return device
		? { ok: true, device, vendor: info?.vendor ?? '', architecture: info?.architecture ?? '' }
		: { ok: false, reason: 'device' };
}

/** WebGL 2, even drawn by the processor alone (no GPU, or its use switched off) : slowly, coarser, but there */
function probeWebGL(): GPUProbe {
	const context = document.createElement('canvas').getContext('webgl2');
	if (!context) return { ok: false, reason: 'no-webgl' };
	const names = context.getExtension('WEBGL_debug_renderer_info');
	const name = String(context.getParameter(names?.UNMASKED_RENDERER_WEBGL ?? context.RENDERER));
	const drawsFields = !!context.getExtension('EXT_color_buffer_float');
	context.getExtension('WEBGL_lose_context')?.loseContext();
	if (!drawsFields) return { ok: false, reason: 'no-webgl' };
	// (« Mali-G78 », « Adreno (TM) 660 » : phones that do not tell their maker)
	const vendor = /swiftshader|llvmpipe|softpipe|basic render/i.test(name)
		? SOFTWARE
		: /mali/i.test(name)
			? 'arm'
			: /adreno/i.test(name)
				? 'qualcomm'
				: /powervr/i.test(name)
					? 'img'
					: name;
	bySoftware = vendor === SOFTWARE;
	return { ok: true, device: null, vendor, architecture: '' };
}

/** What draws the scenes (once per visit) : WebGPU, or WebGL where it isn't to be had */
export function probeGPU(timeout = TIMEOUT): Promise<GPUProbe> {
	if (inPreloadFrame()) return Promise.resolve({ ok: false, reason: 'no-api' });
	const expired = visibleDelay(timeout).then((): GPUProbe => ({ ok: false, reason: 'timeout' }));
	watchStart();
	return (probing ??= Promise.race([probeWebGPU(), expired]).then((probe) => {
		if (probe.ok) return probe;
		const webgl = probeWebGL();
		// (`info` : seen from a visitor's console, why it is not WebGPU)
		console.info(`[GPU] No WebGPU (${probe.reason}) :`, webgl.ok ? 'WebGL' : webgl.reason);
		return webgl;
	}));
}

/**
 * A browser that knows WebGPU, yet gives neither it nor WebGL : more often than none at all, the 3D kept from the site for
 * a while, its GPU lost just before the page was loaded again (`awaitGPU` : it is worth asking for again)
 */
export const isWithheld = (probe: GPUProbe) => !probe.ok && probe.reason === 'no-webgl' && !!navigator.gpu;

/** So many losses `within` (ms) and it is let go of ; how long it is waited for, try after try (ms) */
const LOSSES = { most: 3, within: 600_000, waits: [350, 1200, 3000], later: 10_000, patience: 18 };
let losses: number[] = [];
let recovering: Promise<GPUProbe> | null = null;
let returning: Promise<GPUProbe> | null = null;

/**
 * The device lost (the GPU restarted by the system, the browser's GPU process crashed) : another one, for both scenes,
 * a little later (the browser starts that process again first). WebGL after a few losses in a row, WebGPU would only
 * fail again ; none if WebGL is lost as often
 */
export function recoverGPU(): Promise<GPUProbe> {
	return (recovering ??= (async () => {
		shake();
		const now = Date.now();
		losses = [...losses.filter((at) => now - at < LOSSES.within), now];
		let probe: GPUProbe = { ok: false, reason: 'device' };
		probing = null;
		if (losses.length > LOSSES.most) {
			if (webglOnly) return probe;
			losses = [];
			settleForWebGL();
			return probeGPU();
		}
		for (const wait of LOSSES.waits) {
			await visibleDelay(wait);
			probing = null;
			probe = await probeGPU();
			if (probe.ok) break;
		}
		return probe;
	})().finally(() => (recovering = null)));
}

/**
 * Not given back at once : asked for again now and then (Chrome keeps the 3D from a site whose GPU was just lost, for two
 * minutes), for three minutes
 */
export function awaitGPU(): Promise<GPUProbe> {
	return (returning ??= (async () => {
		let probe: GPUProbe = { ok: false, reason: 'device' };
		if (losses.length > LOSSES.most) return probe;
		for (let i = 0; i < LOSSES.patience && !probe.ok; i++) {
			await visibleDelay(LOSSES.later);
			probing = null;
			probe = await probeGPU();
		}
		return probe;
	})().finally(() => (returning = null)));
}
