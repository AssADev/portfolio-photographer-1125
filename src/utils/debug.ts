/**
 * `?debug` in the address (kept for the visit ; `?debug=0` to stop) : the site's performance shown over it (Stats.js,
 * with the GPU's time and the resolution of the scene running). `?perf`, its former name, does the same.
 */
export const isDebug = () => {
	// (asked both : `?remote` keeps it on too, what it measures being what is wanted of the phone)
	const remote = isRemote();
	return kept('debug', 'perf') || remote;
};

/**
 * `?remote` in the address, in development (kept for the visit ; `?remote=0` to stop) : the page takes orders from this
 * computer through the dev server (`node tools/perf/remote.mjs`), and measures itself as with `?debug`
 */
export const isRemote = () => import.meta.env.DEV && kept('remote');

/** A switch of the address kept for the visit : `?name` (or one of its former names) to turn it on, `?name=0` off */
const kept = (name: string, ...former: string[]) => {
	// (not in a frame : in development, Astro loads each next page in a hidden one)
	if (window.self !== window.top) return false;
	try {
		const params = new URLSearchParams(location.search);
		const asked = params.get(name) ?? (former.some((each) => params.has(each)) ? '' : null);
		if (asked === '0' || asked === 'off') sessionStorage.removeItem(name);
		else if (asked !== null) sessionStorage.setItem(name, '1');
		return !!sessionStorage.getItem(name);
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
