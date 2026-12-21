import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';

import { reducedMotion } from '#utils/device.ts';
import { sheetsIn, sheetsUp } from '#utils/sheets.ts';

import { $garden } from '#stores/garden.ts';
import { $seamless } from '#stores/transit.ts';

/**
 * Where the garden cannot run (no GPU at all), its pages are plain lists on the paper : they come and go as those of the pond
 * do, what lies on them going up off the screen, then that of the next one coming up from under it. The other pages
 * (the pond's, a project's) have their own ways out and in, with or without their scene
 */
const plainPage = () =>
	$garden.get().status === 'unsupported' && !reducedMotion()
		? document.querySelector<HTMLElement>('#main [data-lawn]')
		: null;
/** The page that does not exist : its words go so with its garden too, but home, where its first print falls on them */
const errorPage = () =>
	reducedMotion() || $seamless.get() === 'lawn' ? null : document.querySelector<HTMLElement>('#main .error-page');

export const startPlainPassages = () => {
	document.addEventListener('astro:before-preparation', (event: TransitionBeforePreparationEvent) => {
		const page = plainPage() ?? errorPage();
		if (!page) return;
		const gone = sheetsUp(page);
		const load = event.loader;
		event.loader = async () => {
			await Promise.all([gone, load()]);
		};
	});
	document.addEventListener('astro:after-swap', () => sheetsIn(plainPage()));
};
