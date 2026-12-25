import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';

/** The next page takes the place of this one once it is loaded, and once what is here has `gone` */
export const holdSwap = (event: TransitionBeforePreparationEvent, gone: Promise<unknown>) => {
	const load = event.loader;
	event.loader = async () => {
		await Promise.all([gone, load()]);
	};
};
