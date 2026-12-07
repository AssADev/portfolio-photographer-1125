import type gsap from 'gsap';

/**
 * A museum label laid down on `timeline` at `at` : it comes up, turned (`turn`, deg), and settles flat ; then, with
 * `words`, what is written on it (its `[data-word]`) rises one after the other from under its lower edge (the box
 * holding them clips them : nothing shows off the label), and its tag (`[data-tag]`) comes up last, growing. Its own
 * resting turn belongs to its parent : GSAP takes over the CSS `rotate` of what it animates
 */
export function layCard(
	timeline: gsap.core.Timeline,
	card: HTMLElement | null | undefined,
	at: number,
	turn = -2.6,
	words = true
) {
	if (!card) return timeline;
	timeline.fromTo(
		card,
		{ autoAlpha: 0, y: 30, scale: 1.04, rotation: turn },
		{ autoAlpha: 1, y: 0, scale: 1, rotation: 0, duration: 1.2, ease: 'power3.out', clearProps: 'transform' },
		at
	);
	if (!words) return timeline;
	const written = card.querySelectorAll('[data-word]');
	timeline.fromTo(
		written,
		{ autoAlpha: 0, y: 34 },
		{ autoAlpha: 1, y: 0, duration: 0.95, ease: 'back.out(1.3)', stagger: 0.1, clearProps: 'transform' },
		at + 0.25
	);
	const tag = card.querySelector('[data-tag]');
	if (tag)
		timeline.fromTo(
			tag,
			{ autoAlpha: 0, y: 12, scale: 0.86 },
			{ autoAlpha: 1, y: 0, scale: 1, duration: 0.8, ease: 'power3.out', clearProps: 'transform' },
			at + 0.4 + written.length * 0.1
		);
	return timeline;
}
