import gsap from 'gsap';
import type { Ref } from 'vue';

import { animations } from '#utils/Animations.ts';

/** How long before the end of its letters' move a label counts as gone, or there (s) */
const OVERLAP = 0.25;

/**
 * A button's label changed for another, letter by letter (the two hooks of a `<transition mode="out-in">`) ; `busy` :
 * for as long as it takes
 */
export function useLabelSwap(busy: Ref<boolean>) {
	const play = (type: string, el: Element, done: () => void) => {
		const label = el.querySelector('span');
		if (!label) return done();
		const duration = animations[type](label, {}).totalDuration();
		gsap.delayedCall(Math.max(0, duration - OVERLAP), done);
	};

	const onLabelLeave = (el: Element, done: () => void) => {
		busy.value = true;
		play('hide-letters-speed', el, done);
	};

	const onLabelEnter = (el: Element, done: () => void) =>
		play('reveal-letters-speed', el, () => {
			busy.value = false;
			done();
		});

	return { onLabelLeave, onLabelEnter };
}
