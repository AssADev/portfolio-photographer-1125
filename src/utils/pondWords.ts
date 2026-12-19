import gsap from 'gsap';
import { SplitText } from 'gsap/SplitText';

/** Between two lines (s) */
export const LINE_APART = 0.09;
/** The same, as they go */
const LINE_APART_GOING = 0.045;

const splitLines = (words: ArrayLike<Element>) =>
	new SplitText(words, { type: 'lines', mask: 'lines', linesClass: 'pond-words' });

/**
 * Words coming on the pond : their lines rise one after the other, each from under its own foot (`pond-words` gives
 * them the room for their letters' tails), added to `timeline` at `at` (s) ; hidden until then
 */
export const writeWords = (timeline: gsap.core.Timeline, words: ArrayLike<Element>, at: number) => {
	const split = splitLines(words);
	const { lines } = split;
	gsap.set(lines, { yPercent: 130, rotation: 6, transformOrigin: '0 50%' });
	timeline.to(
		lines,
		{
			yPercent: 0,
			rotation: 0,
			duration: 1.1,
			ease: 'power4.out',
			stagger: LINE_APART,
			onComplete: () => split.revert()
		},
		at
	);
	return split;
};

/** The same words going : their lines go up one after the other, each behind its own head (`from` : still on their way in) */
export const clearWords = (timeline: gsap.core.Timeline, words: ArrayLike<Element>, at: number, from?: SplitText) => {
	const split = from?.isSplit ? from : splitLines(words);
	timeline.to(
		split.lines,
		{ yPercent: -130, rotation: -5, duration: 0.55, ease: 'power2.in', stagger: LINE_APART_GOING },
		at
	);
	return split;
};
