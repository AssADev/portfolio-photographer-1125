/**
 * The WebGPU preflight, without three : a visitor whose browser can't run the garden never downloads it (the pages
 * show their plain fallback).
 */
export type GPUUnsupportedReason = 'no-api' | 'compat-only' | 'no-adapter' | 'software' | 'device' | 'timeout';

export type GPUProbe =
	| { ok: true; device: GPUDevice; vendor: string; architecture: string }
	| { ok: false; reason: GPUUnsupportedReason };

const TIMEOUT = 4000;

/** Those that draw far less in a frame than the others, by their maker */
export const isSmallGPU = (vendor = '') => /intel|qualcomm|arm|img|imagination|samsung|mediatek|broadcom/.test(vendor.toLowerCase());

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
export const inPreloadFrame = () => import.meta.env.DEV && typeof window !== 'undefined' && window.self !== window.top;

/**
 * A WebGPU core device (once per visit). Compatibility-only adapters (Android on GLES) and software ones are refused :
 * no storage buffers in the vertex stage there, and the lawn would crawl.
 */
export function probeGPU(timeout = TIMEOUT): Promise<GPUProbe> {
	if (!('gpu' in navigator) || !navigator.gpu || inPreloadFrame()) return Promise.resolve({ ok: false, reason: 'no-api' });

	const probe = async (): Promise<GPUProbe> => {
		const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
		if (!adapter) {
			const compat = await navigator.gpu
				.requestAdapter({ featureLevel: 'compatibility' } as GPURequestAdapterOptions)
				.catch(() => null);
			return { ok: false, reason: compat ? 'compat-only' : 'no-adapter' };
		}
		if ((adapter.info as GPUAdapterInfo & { isFallbackAdapter?: boolean })?.isFallbackAdapter)
			return { ok: false, reason: 'software' };

		const device = await adapter
			.requestDevice({ requiredFeatures: [...adapter.features] as GPUFeatureName[] })
			.catch(() => null);
		return device
			? { ok: true, device, vendor: adapter.info?.vendor ?? '', architecture: adapter.info?.architecture ?? '' }
			: { ok: false, reason: 'device' };
	};

	const expired = visibleDelay(timeout).then((): GPUProbe => ({ ok: false, reason: 'timeout' }));
	return (probing ??= Promise.race([probe(), expired]));
}

/** So many losses `within` (ms) and it is let go of ; how long it is waited for, try after try (ms) */
const LOSSES = { most: 3, within: 600_000, waits: [350, 1200, 3000], later: 10_000, patience: 18 };
let losses: number[] = [];
let recovering: Promise<GPUProbe> | null = null;
let returning: Promise<GPUProbe> | null = null;

/**
 * The device lost (the GPU restarted by the system, the browser's GPU process crashed) : another one, for both scenes,
 * a little later (the browser starts that process again first). None after a few losses in a row : it would only fail
 * again, and the browsers themselves give up WebGPU then
 */
export function recoverGPU(): Promise<GPUProbe> {
	return (recovering ??= (async () => {
		const now = Date.now();
		losses = [...losses.filter((at) => now - at < LOSSES.within), now];
		let probe: GPUProbe = { ok: false, reason: 'device' };
		probing = null;
		if (losses.length > LOSSES.most) return probe;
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
