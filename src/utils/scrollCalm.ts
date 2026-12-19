/** Scrolled slower than this (screens a second), the page is calm */
const CALM = 0.35;
/** How often its pace is looked at while something waits, and the least time between two let through (ms) */
const LOOKED_AT = 120;

const waiting = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let from = 0;
let at = 0;

const look = () => {
	const now = performance.now();
	const pace = Math.abs(scrollY - from) / innerHeight / ((now - at) / 1000);
	from = scrollY;
	at = now;
	if (pace > CALM) return;
	const [next] = waiting;
	if (next) {
		waiting.delete(next);
		next();
	}
	if (!waiting.size) {
		clearInterval(timer);
		timer = undefined;
	}
};

/**
 * `run` once the page is no longer scrolled fast, one at a time : for what holds the screen a moment (a film starting :
 * up to a quarter of a second on a Mac, over the pond). Returns what calls it off
 */
export const whenScrollCalm = (run: () => void) => {
	waiting.add(run);
	if (!timer) {
		from = scrollY;
		at = performance.now();
		timer = setInterval(look, LOOKED_AT);
	}
	return () => void waiting.delete(run);
};
