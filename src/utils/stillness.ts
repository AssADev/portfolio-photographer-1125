/** Still for this long, the visitor is taken to be looking at the page (ms) */
const QUIET = 900;
const STIRS = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart', 'scroll'] as const;

/** The visitor's last move (pointer, scroll, key) */
let stirred = 0;
if (!import.meta.env.SSR) {
	const stir = () => (stirred = performance.now());
	STIRS.forEach((name) => window.addEventListener(name, stir, { passive: true }));
}

/** Resolves once the visitor has been still for a moment : what would make the page stutter is done then, unfelt */
export const whenQuiet = async () => {
	const left = () => stirred + QUIET - performance.now();
	while (left() > 0) await new Promise((resolve) => setTimeout(resolve, left() + 20));
};

/** Runs `task` once the browser has nothing to do, then the visitor neither */
export const onceQuiet = (task: () => void) => {
	const run = () => void whenQuiet().then(task);
	if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 4000 });
	else setTimeout(run, 1200);
};
