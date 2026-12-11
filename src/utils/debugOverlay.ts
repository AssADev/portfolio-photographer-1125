import Stats from 'three/addons/libs/stats.module.js';

import { debugScenes } from '#utils/debug.ts';

let started = false;

/**
 * Stats.js over the site : its frame rate, the main thread's time per frame, its memory (where the browser tells it),
 * the GPU's time per frame of the scene running ; under them, that scene's resolution. All its panels side by side.
 * In development, what it measures is also sent to the dev server each second (`.perf/remote`) : a phone that cannot be
 * inspected from this computer (an iPhone) measured all the same (`node tools/perf/perf.mjs --remote`)
 */
export function startDebugOverlay() {
	if (started) return;
	started = true;

	const stats = new Stats();
	const gpuPanel = stats.addPanel(new Stats.Panel('GPU', '#ff8', '#221'));
	stats.dom.style.cssText = 'position:fixed;top:0;left:0;z-index:100000;display:flex;opacity:.9;pointer-events:none';
	for (const panel of stats.dom.children) (panel as HTMLElement).style.display = 'block';

	const info = document.createElement('pre');
	info.style.cssText =
		'position:fixed;top:48px;left:0;z-index:100000;margin:0;padding:4px 6px;font:10px/1.4 ui-monospace,monospace;color:#fff;background:rgba(0,0,40,.8);pointer-events:none;white-space:pre';
	document.body.append(stats.dom, info);

	let gpuMost = 0;
	let sent = performance.now();
	const intervals: number[] = [];
	let last = performance.now();
	const frame = (now: number) => {
		intervals.push(now - last);
		last = now;
		stats.update();
		if (now - sent >= 1000) {
			sent = now;
			// (the garden and the pond both drawn while one gives way to the other : their times added)
			const running = [...debugScenes].map((each) => each.debugInfo()).filter((each) => each !== null);
			const timed = running.filter((each) => each.gpu !== null);
			const scene = running.length
				? { gpu: timed.length ? timed.reduce((sum, each) => sum + each.gpu!, 0) : null, text: running.map((each) => each.text).join('\n') }
				: null;
			if (scene?.gpu != null) {
				gpuMost = Math.max(gpuMost, scene.gpu * 1.5, 16.7);
				gpuPanel.update(scene.gpu, gpuMost);
			}
			info.textContent = scene ? scene.text : 'pas de scène 3D sur cette page';
			if (import.meta.env.DEV) report(intervals.splice(0), scene);
		}
		requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
	if (import.meta.env.DEV) watchErrors();
}

// In development : the measures sent to the dev server, for a device it cannot be inspected on
const session = Math.random().toString(36).slice(2, 8);
const errors: string[] = [];
let first = true;

const watchErrors = () => {
	addEventListener('error', (event) => errors.push(`${event.message} (${event.filename?.replace(/^.*\//, '')}:${event.lineno})`));
	addEventListener('unhandledrejection', (event) => errors.push(`rejet non géré : ${String(event.reason)}`));
	const error = console.error.bind(console);
	console.error = (...args: unknown[]) => {
		errors.push(args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(' '));
		error(...args);
	};
};

const report = (intervals: number[], scene: { gpu: number | null; text: string } | null) => {
	const sorted = intervals.map(Math.round).sort((a, b) => a - b);
	const line = {
		session,
		at: Math.round(performance.now() / 1000),
		page: location.pathname,
		fps: sorted.length,
		p95: sorted[Math.floor(sorted.length * 0.95)] ?? null,
		worst: sorted.at(-1) ?? null,
		gpu: scene?.gpu != null ? +scene.gpu.toFixed(1) : null,
		scene: scene?.text ?? null,
		heap: (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory
			? Math.round((performance as Performance & { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 1048576)
			: null,
		errors: errors.splice(0),
		...(first ? { device: { agent: navigator.userAgent, screen: `${innerWidth}×${innerHeight} @${devicePixelRatio}`, cores: navigator.hardwareConcurrency } } : {})
	};
	first = false;
	void fetch('/__perf', { method: 'POST', body: JSON.stringify(line), keepalive: true }).catch(() => {});
};
