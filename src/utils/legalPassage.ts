import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import gsap from 'gsap';
import type { SplitText } from 'gsap/SplitText';

import { reducedMotion } from '#utils/device.ts';
import { holdSwap } from '#utils/holdSwap.ts';
import { clearWords, writeOn } from '#utils/pondWords.ts';

import { $garden } from '#stores/garden.ts';
import { $global, onceSiteLoaded } from '#stores/global.ts';

/** How its lines go, however many they are : the last one leaves `amount` after the first (s) */
const GOING = { duration: 0.6, ease: 'power3.in', stagger: { amount: 0.16 } };

/**
 * When they come (s) : at once from another page, as the loader fades the first time ; from the pond's, once it has
 * withdrawn from where they are written (`Pond.vue`, `recede`)
 */
const COMING = { at: 0.1, first: 0.35, pond: 1.5 };

let page: HTMLElement | null = null;
/** Its lines as they come (none left once they are all there, put back together) */
let coming: SplitText | null = null;
let gone: Promise<unknown> | null = null;

/** A page of plain text (`LegalLayout`) comes as what is written on the pond does, line by line */
const arrive = async () => {
	const root = document.querySelector<HTMLElement>('.legal');
	if (root === page) return;
	page = root;
	coming = gone = null;
	if (!root) return;
	const from = !$global.get().isSiteLoaded ? 'first' : $garden.get().pond ? 'pond' : 'at';
	// (its lines told apart in its own letters)
	await document.fonts.ready;
	onceSiteLoaded(() => {
		if (page !== root || gone) return;
		if (!reducedMotion()) {
			const timeline = gsap.timeline();
			coming = writeOn(timeline, root, COMING[from]);
		}
		root.classList.add('is-here');
	});
};

const inSight = (element: Element) => {
	const { top, bottom } = element.getBoundingClientRect();
	return bottom > 0 && top < innerHeight;
};

/** Then goes the same way, its lines still rising (from where they are, if they were coming) as its rules draw back */
const leave = (root: HTMLElement) => {
	const timeline = gsap.timeline();
	const words = coming?.lines.length ? coming : [...root.querySelectorAll('[data-written]')].filter(inSight);
	clearWords(timeline, words, 0, GOING);
	timeline.to(
		root.querySelectorAll('[data-rule]'),
		{ '--drawn': 0, duration: 0.7, ease: 'power3.inOut', overwrite: true },
		0
	);
	return timeline.then();
};

export const startLegalPassages = () => {
	void arrive();
	document.addEventListener('astro:after-swap', () => void arrive());
	document.addEventListener('astro:before-preparation', (event: TransitionBeforePreparationEvent) => {
		if (page && !reducedMotion()) holdSwap(event, (gone ??= leave(page)));
	});
};
