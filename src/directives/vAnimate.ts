import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import type { Directive, DirectiveBinding } from 'vue';

import { type AnimationOptions, animations, killSplits } from '#utils/Animations.ts';

import { $global } from '#stores/global.ts';

interface AnimateBinding {
	type: string;
	options?: AnimationOptions;
}

type AnimateElement = HTMLElement & { _gsapAnim?: gsap.core.Animation };
type AnimateDirectiveBinding = DirectiveBinding<string | AnimateBinding>;

const pendingElements = new Map<HTMLElement, AnimateDirectiveBinding>();
let unsubscribe: (() => void) | null = null;

const IMAGES_TIMEOUT = 3000;

// Waits for the images of the element (or the element itself if it's an <img>) to be loaded and decoded,
// so the animation doesn't reveal an empty box with the image popping in afterwards.
// Resolves anyway after a timeout so a heavy/broken image never blocks the animation :
const waitForImages = (el: HTMLElement): Promise<void> => {
	const images = el instanceof HTMLImageElement ? [el] : Array.from(el.querySelectorAll('img'));
	const pending = images.filter((img) => !img.complete || img.naturalWidth === 0);
	if (!pending.length) return Promise.resolve();

	const loads = pending.map((img) => {
		// The element is about to be revealed : no reason to keep waiting for the lazy loading heuristic :
		if (img.loading === 'lazy') img.loading = 'eager';
		return img.decode().catch(() => undefined);
	});

	return Promise.race([
		Promise.all(loads).then(() => undefined),
		new Promise<void>((resolve) => setTimeout(resolve, IMAGES_TIMEOUT))
	]);
};

const playWhenReady = (el: HTMLElement, anim: gsap.core.Animation) => {
	if (anim.data?.vAnimateQueued) return;
	anim.data = { ...anim.data, vAnimateQueued: true };

	waitForImages(el).then(() => {
		if (el.isConnected) anim.play();
	});
};

const processPendingElements = () => {
	if (!$global.get().isSiteLoaded) return;

	// A single element failing to initialize (e.g. a GSAP/ScrollTrigger error) must not prevent
	// the others from being processed, and the map/listener must always be cleaned up :
	pendingElements.forEach((binding, el) => {
		try {
			init(el, binding);
		} catch (error) {
			console.error('[v-animate] Failed to initialize an animation.', error, el);
		}
	});
	pendingElements.clear();
	if (unsubscribe) {
		unsubscribe();
		unsubscribe = null;
	}
};

const init = (el: AnimateElement, binding: AnimateDirectiveBinding) => {
	if (!$global.get().isSiteLoaded) {
		pendingElements.set(el, binding);
		if (!unsubscribe) {
			unsubscribe = $global.listen(() => {
				processPendingElements();
			});
		}
		return;
	}

	const value = binding.value;
	const type = typeof value === 'string' ? value : value.type;
	const options: AnimationOptions = typeof value === 'string' ? {} : value.options || {};

	// If containerAnimation is expected but not yet ready, we wait :
	if ('containerAnimation' in options && !options.containerAnimation) return;

	// If we already have a ScrollTrigger for this element, we don't recreate it :
	const existingST = ScrollTrigger.getAll().find((st) => st.trigger === el);
	if (existingST || el._gsapAnim) return;

	const animationFn = animations[type];
	if (!animationFn) {
		console.warn(`[v-animate] Animation type "${type}" not found.`);
		return;
	}

	const anim = animationFn(el, options);
	el._gsapAnim = anim;

	// Once the animation is initialized, hide the trigger attribute :
	el.removeAttribute('data-v-animate');

	if (anim instanceof gsap.core.Timeline || anim instanceof gsap.core.Tween) {
		// The animation is played by the ScrollTrigger once the images are ready :
		anim.pause();

		try {
			ScrollTrigger.create({
				trigger: el,
				once: true,
				onEnter: () => playWhenReady(el, anim),
				// When the trigger is already passed (fast scroll, anchor, scroll restoration) :
				onLeave: () => playWhenReady(el, anim),
				containerAnimation: options.containerAnimation,
				start: options.start || (options.containerAnimation ? 'left bottom' : 'top bottom')
			});
		} catch (error) {
			// A stale/orphaned ScrollTrigger left over from a previous page (Astro islands aren't
			// unmounted on client-side navigation) can corrupt GSAP's internal pin recalculation and
			// make ScrollTrigger.create() throw. If that happens, fall back to just playing the
			// animation immediately rather than leaving the element permanently hidden :
			console.error('[v-animate] ScrollTrigger.create() failed, playing the animation immediately.', error, el);
			playWhenReady(el, anim);
		}
	}
};

const vAnimate: Directive<AnimateElement, string | AnimateBinding> = {
	mounted(el, binding) {
		init(el, binding);
	},
	updated(el, binding) {
		init(el, binding);
	},
	unmounted(el) {
		pendingElements.delete(el);
		ScrollTrigger.getAll().forEach((st) => {
			if (st.trigger === el) st.kill();
		});
		if (el._gsapAnim) {
			el._gsapAnim.kill();
			delete el._gsapAnim;
		}
		killSplits(el);
	}
};

export default vAnimate;
