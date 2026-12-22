/** Still for this long, the visitor is taken to be looking at the page (ms) */
const QUIET = 900;
const STIRS = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart', 'scroll'] as const;

/** The visitor's last move (pointer, scroll, key) */
let stirred = 0;
if (!import.meta.env.SSR) {
	const stir = () => (stirred = performance.now());
	STIRS.forEach((name) => window.addEventListener(name, stir, { passive: true }));
}

/**
 * Resolves once the visitor has been still for a moment : what would make the page stutter is done then, unfelt. After
 * `most` (ms) at the latest : one who never stops moving waited for it all, a dozen seconds, the page opened
 */
export const whenQuiet = async (most = Infinity) => {
	const since = performance.now();
	const left = () => Math.min(stirred + QUIET, since + most) - performance.now();
	while (left() > 0) await new Promise((resolve) => setTimeout(resolve, left() + 20));
};

/** The visitor is moving, scrolling, now */
export const isStirring = () => performance.now() - stirred < 160;

/** For how long the visitor has been still (s) */
export const stillFor = () => (performance.now() - stirred) / 1000;

/** Runs `task` once the browser has nothing to do, then the visitor neither */
export const onceQuiet = (task: () => void, most?: number) => {
	const run = () => void whenQuiet(most).then(task);
	if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 4000 });
	else setTimeout(run, 1200);
};
