/**
 * The WebGPU preflight, without three : a visitor whose browser can't run the garden never downloads it (the pages
 * show their plain fallback).
 */
export type GPUUnsupportedReason = 'no-api' | 'compat-only' | 'no-adapter' | 'software' | 'device' | 'timeout';

export type GPUProbe =
	| { ok: true; device: GPUDevice; vendor: string; architecture: string }
	| { ok: false; reason: GPUUnsupportedReason };

const TIMEOUT = 4000;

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
