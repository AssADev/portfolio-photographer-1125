import gsap from 'gsap';
import { SplitText } from 'gsap/SplitText';

import { animations } from '#utils/Animations.ts';

/** Between two lines (s) */
const LINE_APART = 0.09;

/**
 * How lines move : on arriving, then from one text to another (those going and those coming alike). `level` : how they
 * turn upright meanwhile, there while they still rise. On a card that leans, a line that turns at all, or on a layer of
 * its own (`force3D`), is held up to a pixel aside : let go of once settled, its words jumped
 */
const ARRIVING = {
	rise: { duration: 1.1, ease: 'power4.out', stagger: LINE_APART, force3D: false },
	level: { duration: 0.5, ease: 'power2.out' }
};
export const TURNING = {
	rise: { duration: 0.95, ease: 'power3.inOut', stagger: 0.06, force3D: false },
	level: { duration: 0.68, ease: 'power3.inOut' }
};

/** Out of sight, under its foot or over its head : how far (% of its height), and how much it is turned (deg) */
const AWAY = 145;
const TURNED = 6;
/** They turn about their start : about their middle, one of their ends would stay in sight */
const transformOrigin = '0 50%';

/**
 * Lines cut at the same words taken apart as put back together, else they jump as the split goes : « est-elle » never at
 * its hyphen (whole in a split text), « photo ? » never at its no-break space (kept by `splitLines` : plain spaces are
 * made one here instead)
 */
const holdLines = (element: Element) => {
	const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	while (texts.nextNode()) {
		const text = texts.currentNode as Text;
		const held = text.data.replace(/(?<=\S)-(?=[^\s\u2060])/g, '-\u2060').replace(/[ \t\r\n]+/g, ' ');
		if (held !== text.data) text.data = held;
	}
};

const splitLines = (words: ArrayLike<Element>) => {
	Array.from(words).forEach(holdLines);
	const classes = { linesClass: 'pond-words', wordsClass: 'pond-word' };
	return new SplitText(words, { type: 'lines', mask: 'lines', ...classes, reduceWhiteSpace: false });
};

/** Read all at once before any is written to : one read after each written had the page laid out again for each */
const know = (elements: ArrayLike<Element>) =>
	Array.from(elements).forEach((element) => gsap.getProperty(element, 'x'));

/** Its lines, hidden from now on, come : put back together once they are all there */
const raise = (
	timeline: gsap.core.Timeline,
	split: SplitText,
	at: number,
	{ rise, level }: typeof ARRIVING,
	stagger = rise.stagger
) => {
	gsap.set(split.lines, { yPercent: AWAY, rotation: TURNED, transformOrigin });
	timeline
		.to(split.lines, { yPercent: 0, ...rise, stagger, onComplete: () => split.revert() }, at)
		.to(split.lines, { rotation: 0, ...rise, ...level, stagger }, at);
};

/**
 * Words coming on the pond : their lines rise one after the other, each from under its own foot, added to `timeline` at `at` (s) ; hidden until then
 */
export const writeWords = (
	timeline: gsap.core.Timeline,
	words: ArrayLike<Element>,
	at: number,
	motion: typeof ARRIVING = ARRIVING
) => {
	const split = splitLines(words);
	know(split.lines);
	raise(timeline, split, at, motion);
	return split;
};

/** What a label holds, in the order it comes : its words, its thin lines (`drawn-rule`), its tags and its buttons */
const WRITTEN = '[data-written]';
const RULE = '[data-rule]';
const UNROLLED = '[data-unrolled]';
const TAG = '.partials-button';
/** However much is written, its last line leaves this long after the first at most (s) */
const WITHIN = 0.5;

/** All of it, hidden, ready to come : the lines of its words, its thin lines, its tags and its buttons */
const compose = (timeline: gsap.core.Timeline, root: HTMLElement) => {
	const at = 0;
	const split = splitLines(root.querySelectorAll(WRITTEN));
	const { lines } = split;
	know(lines);
	know(root.querySelectorAll(`${TAG}, ${TAG} svg, ${TAG} span`));
	const apart = Math.min(LINE_APART, WITHIN / Math.max(lines.length, 1));
	/** Once the lines over it have left */
	const after = (element: Element) => {
		const over = lines.filter((line) => line.compareDocumentPosition(element) === Node.DOCUMENT_POSITION_FOLLOWING);
		return at + over.length * apart;
	};
	if (lines.length) raise(timeline, split, at, ARRIVING, apart);
	root.querySelectorAll(RULE).forEach((rule) => {
		gsap.set(rule, { '--drawn': 0 });
		timeline.to(rule, { '--drawn': 1, duration: 1.3, ease: 'power3.out' }, after(rule));
	});
	// (past its edges : its shadow whole)
	root.querySelectorAll(UNROLLED).forEach((element) => {
		gsap.set(element, { clipPath: 'inset(-30% 100% -30% 0%)' });
		const whole = { clipPath: 'inset(-30% -10% -30% -10%)', clearProps: 'clipPath' };
		timeline.to(element, { ...whole, duration: 1, ease: 'power3.out' }, after(element));
	});
	root.querySelectorAll<HTMLElement>(TAG).forEach((tag) => {
		timeline.add(animations['reveal-button-dot'](tag, {}), after(tag) + 0.1);
	});
	return split;
};

/** What is written on each `root`, made ready before it comes in sight, for a screen this wide */
type Written = { timeline: gsap.core.Timeline; split: SplitText; context: gsap.Context; width: number };
const written = new WeakMap<HTMLElement, Written>();

/**
 * All that is written on `root` made ready (hidden, held still), while the page is idle : telling its lines apart takes
 * it a few milliseconds, too much as it is scrolled. It lies level, as it is read
 */
export const prepareWriting = (root: HTMLElement) => {
	if (written.has(root)) return;
	const timeline = gsap.timeline({ paused: true });
	let split!: SplitText;
	const context = gsap.context(() => (split = compose(timeline, root)));
	written.set(root, { timeline, split, context, width: innerWidth });
};

/**
 * All that is written on `root` comes, from its top to its foot : the lines of its words rise, its thin lines are drawn,
 * its tags and its buttons unroll ; added to `timeline` at `at` (s), hidden until then
 */
export const writeOn = (timeline: gsap.core.Timeline, root: HTMLElement, at: number) => {
	// (the screen turned, or resized, since : its lines are others)
	if (written.get(root)?.width !== innerWidth) {
		written.get(root)?.context.revert();
		written.delete(root);
		prepareWriting(root);
	}
	const ready = written.get(root)!;
	written.delete(root);
	timeline.add(ready.timeline.paused(false), at);
	return ready.split;
};

/** The same words going (or their lines, told apart already) : they go on rising, each behind its own head */
export const clearWords = (
	timeline: gsap.core.Timeline,
	words: ArrayLike<Element> | SplitText,
	at: number,
	motion: gsap.TweenVars = TURNING.rise
) => {
	const split = words instanceof SplitText ? words : splitLines(words);
	know(split.lines);
	gsap.set(split.lines, { transformOrigin });
	timeline.to(split.lines, { yPercent: -AWAY, rotation: -TURNED, overwrite: true, ...motion }, at);
	return split;
};
