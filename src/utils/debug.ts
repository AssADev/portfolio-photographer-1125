/**
 * `?debug` in the address (kept for the visit ; `?debug=0` to stop) : the site's performance shown over it (Stats.js,
 * with the GPU's time and the resolution of the scene running). `?perf`, its former name, does the same.
 */
export const isDebug = () => {
	// (not in a frame : in development, Astro loads each next page in a hidden one)
	if (window.self !== window.top) return false;
	try {
		const params = new URLSearchParams(location.search);
		const asked = params.get('debug') ?? (params.has('perf') ? '' : null);
		if (asked === '0' || asked === 'off') sessionStorage.removeItem('debug');
		else if (asked !== null) sessionStorage.setItem('debug', '1');
		return !!sessionStorage.getItem('debug');
	} catch {
		// (no storage : private browsing, a sandboxed frame)
		return false;
	}
};

/** What a scene running tells of itself : its GPU time, its resolution (and the finest it may take), lines to show */
export type DebugInfo = {
	kind: 'garden' | 'pond';
	gpu: number | null;
	ratio: number;
	finest: number;
	density?: number;
	sharpness?: number;
	text: string;
};

/** A scene drawn on the GPU (the garden, the pond), as the meter reads it : null while it is not running */
export type DebugScene = {
	debugInfo(): DebugInfo | null;
};

/** The scenes there now (each adds itself when made, removes itself when disposed) */
export const debugScenes = new Set<DebugScene>();

// (read by tools/perf/perf.mjs, in production too, where `window.garden` and `window.pond` are not there)
if (typeof window !== 'undefined') Object.defineProperty(window, '__scenes', { value: debugScenes, configurable: true });
