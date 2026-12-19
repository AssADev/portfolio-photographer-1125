import type gsap from 'gsap';
import type { Directive } from 'vue';

import { type AnimationOptions, animations, killSplits } from '#utils/Animations.ts';

import { $global } from '#stores/global.ts';

type AnimateElement = HTMLElement & { _gsapAnim?: gsap.core.Animation; _unwait?: () => void };
type Animate = { type: string; options?: AnimationOptions };

/** An element of the interface comes in with one of `animations`, once the loader has gone (hidden until then : `[data-v-animate]`) */
const vAnimate: Directive<AnimateElement, Animate> = {
	mounted(el, { value: { type, options = {} } }) {
		const play = () => {
			el._gsapAnim = animations[type](el, options);
			el.removeAttribute('data-v-animate');
		};
		if ($global.get().isSiteLoaded) return play();
		el._unwait = $global.listen(({ isSiteLoaded }) => {
			if (!isSiteLoaded) return;
			el._unwait?.();
			play();
		});
	},
	unmounted(el) {
		el._unwait?.();
		el._gsapAnim?.kill();
		killSplits(el);
	}
};

export default vAnimate;
