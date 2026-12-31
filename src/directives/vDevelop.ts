import type { ObjectDirective } from 'vue';

/** How long a photo takes to come out of its paper (ms) */
const DEVELOP = 350;

/**
 * A photo late to load comes out of its white paper, quickly, rather than at once (as those on the lawn do) ; there
 * already, or while the page has no script, it just shows
 */
const vDevelop: ObjectDirective<HTMLImageElement> = {
	mounted(image) {
		if (image.complete) return;
		image.style.opacity = '0';
		const show = async (loaded: boolean) => {
			// (ready to be painted : else it would still come at once, its fade gone by)
			if (loaded) await image.decode().catch(() => {});
			image.style.opacity = '';
			if (loaded) image.animate({ opacity: [0, 1] }, { duration: DEVELOP, easing: 'ease-out' });
		};
		image.addEventListener('load', () => void show(true), { once: true });
		image.addEventListener('error', () => void show(false), { once: true });
	}
};

export default vDevelop;
