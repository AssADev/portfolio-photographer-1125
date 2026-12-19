import gsap from 'gsap';
import { SplitText } from 'gsap/SplitText';

export interface AnimationOptions {
	delay?: number;
	start?: string;
	revert?: boolean;
	direction?: 'up' | 'down' | 'left' | 'right';
	containerAnimation?: gsap.core.Animation;
	duration?: number;
	staggers?: number;
	ease?: gsap.EaseString | gsap.EaseFunction;
	rotate?: number;
	reset?: boolean;
	withTranslate?: boolean;
	fromTopRight?: boolean;
	fromBottomLeft?: boolean;
	fromBottomRight?: boolean;
	from?: 'left' | 'right';
	toTopRight?: boolean;
	onStart?: () => void;
	onComplete?: () => void;
	[key: string]: unknown;
}

/**
 * The last text split made for each animated element. Until reverted, a split keeps observing its text (its size, the
 * fonts loading) : the one before is stopped when the element is split again (its text already replaced), the last when
 * the element goes (`killSplits`), else they would keep each page they were in
 */
const splits = new WeakMap<HTMLElement, SplitText>();
const splitText = (el: HTMLElement, target: gsap.DOMTarget, vars: SplitText.Vars) => {
	splits.get(el)?.kill();
	const split = new SplitText(target, vars);
	splits.set(el, split);
	return split;
};

/** Stops the split made for an element (its text left as it is) */
export const killSplits = (el: HTMLElement) => {
	splits.get(el)?.kill();
	splits.delete(el);
};

export const animations: Record<string, (el: HTMLElement, options: AnimationOptions) => gsap.core.Animation> = {
	'reveal-button-dot': (el, options) => {
		const tl = gsap.timeline({
			delay: options.delay || 0
		});

		// Animation :
		tl.from(el, {
			clipPath: 'inset(0% 100% 100% 0%)',
			duration: 1.2,
			ease: 'power3.inOut',
			pointerEvents: 'none',
			immediateRender: true,
			onComplete: () => {
				gsap.set(el, { clearProps: 'all' });
			}
		});

		// Animation of the dot :
		const dot = el.querySelector('svg');
		if (dot) {
			tl.from(
				dot,
				{
					scale: 0,
					rotateZ: 90,
					delay: 0.65,
					duration: 0.4,
					ease: 'power2.out',
					transition: 'none',
					immediateRender: true,
					transformOrigin: 'center center',
					onComplete: () => {
						gsap.set(dot, { clearProps: 'all' });
					}
				},
				0
			);
		}

		// Animation of the text :
		const span = el.querySelector('span');
		if (span) {
			tl.add(
				animations['reveal-letters'](span, {
					delay: 0.55,
					staggers: 0.0475
				}),
				0
			);
		}

		return tl;
	},

	'reveal-letters': (el, options) => {
		const split = splitText(el, el, { type: 'words,chars', mask: 'chars', charsClass: 'char', autoSplit: true });
		const chars = split.chars;

		return gsap.from(chars, {
			x: '120%',
			duration: 1.1,
			stagger: options.staggers || 0.075,
			ease: 'power4.out',
			delay: options.delay || 0,
			immediateRender: true,
			onComplete: () => {
				if (options.revert !== false) split.revert();
				options.onComplete?.();
			}
		});
	},

	'reveal-letters-speed': (el, options) => {
		const split = splitText(el, el, { type: 'words,chars', mask: 'chars', autoSplit: true });
		const chars = split.chars;

		const tween = gsap.from(chars, {
			x: options.direction === 'left' ? '-120%' : '120%',
			duration: 0.4,
			stagger: 0.03,
			ease: 'power2.out',
			delay: options.delay || 0,
			immediateRender: true,
			onStart: () => {
				options.onStart?.();
			},
			onComplete: () => {
				if (options.revert !== false) split.revert();
				options.onComplete?.();
			}
		});

		tween.data = { split };
		return tween;
	},

	'hide-letters-speed': (el, options) => {
		const split = splitText(el, el, { type: 'words,chars', mask: 'chars', autoSplit: true });
		const chars = split.chars;

		const tween = gsap.to(chars, {
			x: options.direction === 'right' ? '120%' : '-120%',
			duration: 0.4,
			stagger: 0.03,
			ease: 'power2.out',
			delay: options.delay || 0,
			onStart: () => {
				options.onStart?.();
			},
			onComplete: () => {
				if (options.revert !== false) split.revert();
				options.onComplete?.();
			}
		});

		tween.data = { split };
		return tween;
	},

	'reveal-paragraphs': (el, options) => {
		const originalHTML = el.innerHTML;
		el.innerHTML = originalHTML.replace(/[ \t\n\r]*<br\s*\/?>[ \t\n\r]*/gi, '\u200B<br>\u200B');

		const target = el.querySelector('p') || el;
		const split = splitText(el, target, { type: 'lines', mask: 'lines', autoSplit: true });
		const lines = split.lines;

		return gsap.from(lines, {
			y: '120%',
			rotateZ: '15deg',
			duration: 1.1,
			stagger: 0.075,
			ease: 'power4.out',
			transformOrigin: 'left center',
			delay: options.delay || 0,
			immediateRender: true,
			onComplete: () => {
				if (options.revert !== false) {
					split.revert();
					el.innerHTML = originalHTML;
				}
			}
		});
	},

	/** A button's ground unrolled sideways (`from` : the side it comes from), its corners kept round */
	'reveal-side': (el, options) => {
		const radius = getComputedStyle(el).borderRadius || '0px';
		const left = options.from === 'left';
		const start = left
			? `inset(0px ${el.offsetWidth}px 0px 0px round ${radius})`
			: `inset(0px 0px 0px ${el.offsetWidth}px round ${radius})`;
		return gsap.fromTo(
			el,
			{ clipPath: start },
			{
				clipPath: `inset(0px 0px 0px 0px round ${radius})`,
				duration: options.duration ?? 1.35,
				ease: options.ease ?? 'expo.inOut',
				delay: options.delay || 0,
				immediateRender: true,
				clearProps: 'clipPath'
			}
		);
	},

	/** The name : its ground unrolled from the left, then its letters, as the contact's turn into « close » */
	'reveal-header-identity': (el, options) => {
		const tl = gsap.timeline({
			delay: options.delay || 0,
			onStart: () => gsap.set(el, { pointerEvents: 'none' }),
			onComplete: () => gsap.set(el, { clearProps: 'pointerEvents' })
		});
		tl.add(animations['reveal-side'](el, { from: 'left' }), 0);
		const span = el.querySelector('span');
		if (span) tl.add(animations['reveal-letters-speed'](span, {}), 0.8);
		return tl;
	},

	/** The menu's button grown from its centre, the contact then unrolled from behind it, its letters after */
	'reveal-header-interactions': (el, options) => {
		const tl = gsap.timeline({
			delay: options.delay || 0,
			onStart: () => gsap.set(el, { pointerEvents: 'none' }),
			onComplete: () => gsap.set(el, { clearProps: 'pointerEvents' })
		});
		const menu = el.querySelector<HTMLElement>('.menu-cta');
		const contact = el.querySelector<HTMLElement>('.contact-cta-wrapper');
		const contactLabel = el.querySelector<HTMLElement>('.label-contact');
		const menuIcon = el.querySelector('.menu-cta svg, .menu-cta .partials-icon-plus-minus');
		if (menu)
			tl.fromTo(
				menu,
				{ scale: 0 },
				{ scale: 1, duration: 0.8, ease: 'expo.out', immediateRender: true, clearProps: 'scale' },
				0
			);
		if (menuIcon)
			tl.fromTo(
				menuIcon,
				{ scale: 0.5, autoAlpha: 0, rotate: -90 },
				{
					scale: 1,
					autoAlpha: 1,
					rotate: 0,
					duration: 0.8,
					ease: 'power4.out',
					immediateRender: true,
					clearProps: 'scale,opacity,visibility,rotate'
				},
				0.2
			);
		// (from its right edge, under the menu's button : it seems to come out from behind it ; with the name's ground,
		// in step, its letters with the name's : `reveal-header-identity`)
		if (contact) tl.add(animations['reveal-side'](contact, {}), 0);
		if (contactLabel) tl.add(animations['reveal-letters-speed'](contactLabel, {}), 0.8);
		return tl;
	},

	'scale-down': (el, options) => {
		return gsap.to(el, {
			scale: 0.25,
			opacity: 0,
			rotate: options.rotate || 0,
			duration: options.duration || 0.8,
			ease: options.ease || 'power3.out',
			delay: options.delay || 0,
			onComplete: () => {
				if (options.reset) gsap.set(el, { clearProps: 'all' });
			}
		});
	},

	// (to its own values written out, as `fade-in`)
	'scale-up': (el, options) => {
		return gsap.fromTo(
			el,
			{ scale: 0.25, opacity: 0, rotate: options.rotate || 0 },
			{
				scale: 1,
				opacity: 1,
				rotate: 0,
				duration: options.duration || 1.2,
				ease: options.ease || 'power3.out',
				delay: options.delay || 0,
				immediateRender: true,
				onStart: () => {
					gsap.set(el, { transition: 'none' });
				},
				onComplete: () => {
					if (options.reset) gsap.set(el, { clearProps: 'all' });
				}
			}
		);
	}
};
