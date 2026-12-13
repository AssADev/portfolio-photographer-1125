/**
 * The scenes' paces (`Pace`) held : none judges its frames meanwhile. A passing load (a page coming in, the garden and
 * the pond both drawn while one gives way to the other) says nothing of the level each can keep alone : judged, it
 * left them blurred long after. Apart from `pace.ts`, so that the pond's widget holds them without loading three.js
 */
let heldUntil = 0;
/** Held by the pages' own comings, apart : one there, it never releases what the scenes hold (one giving way to the other) */
let pageUntil = 0;

/** Held for `ms` more (or as long as they already were) */
export const holdPaces = (ms: number) => {
	heldUntil = Math.max(heldUntil, performance.now() + ms);
};

/** Judged again `after` ms from now : what held them is over */
export const releasePaces = (after = 300) => {
	heldUntil = Math.min(heldUntil, performance.now() + after);
};

export const pacesHeld = () => performance.now() < Math.max(heldUntil, pageUntil);

// (a page coming in : its fetching, its swap, its islands, its pictures decoding ; a moment after it, as long)
if (typeof document !== 'undefined') {
	document.addEventListener('astro:before-preparation', () => (pageUntil = performance.now() + 4000));
	document.addEventListener('astro:page-load', () => (pageUntil = performance.now() + 1500));
}
