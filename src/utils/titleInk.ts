import type { TitleInk, WaterTitle } from '#stores/pond.ts';

/** Around the words (screen heights) : the room the water needs to bend them */
export const ROOM = 0.1;
/** The most pixels one is drawn on, across */
const MOST = 2560;

/**
 * The last titles drawn, by what they are made of (their words, letters and boxes) : the same words again (the page come
 * back to) are the same ink, sent to the GPU once, and not even drawn (drawing all of a page's titles and reading their
 * pixels back held an iPhone a quarter of a second, at each arrival on the biography)
 */
const inks = new Map<string, TitleInk>();
const INKS_KEPT = 12;

/**
 * A heading's words as the page lays them out (their lines, their italics, their size), drawn white on black : the
 * pond's water is written with it. Each word is drawn over its own box on the page, in its own style. `middle` : where
 * the middle of `within` lies on screen (CSS px), the heading being read wherever it is scrolled to
 */
export function drawTitleInk(
	heading: HTMLElement,
	within: HTMLElement,
	middle: { x: number; y: number }
): WaterTitle | null {
	const frame = within.getBoundingClientRect();
	if (!frame.width || !frame.height) return null;
	const origin = { x: frame.left + frame.width / 2, y: frame.top + frame.height / 2 };

	const words: { text: string; box: DOMRect; style: CSSStyleDeclaration }[] = [];
	const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
	const range = document.createRange();
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const text = node.textContent ?? '';
		const style = getComputedStyle(node.parentElement!);
		for (const match of text.matchAll(/[^\s ]+/g)) {
			range.setStart(node, match.index);
			range.setEnd(node, match.index + match[0].length);
			const box = range.getBoundingClientRect();
			if (box.width) words.push({ text: match[0], box, style });
		}
	}
	if (!words.length) return null;

	const room = ROOM * innerHeight;
	const left = Math.min(...words.map(({ box }) => box.left)) - room;
	const top = Math.min(...words.map(({ box }) => box.top)) - room;
	const width = Math.max(...words.map(({ box }) => box.right)) + room - left;
	const height = Math.max(...words.map(({ box }) => box.bottom)) + room - top;

	const scale = Math.min(devicePixelRatio || 1, 2, MOST / width);
	const place = {
		left: left - origin.x + middle.x,
		top: top - origin.y + middle.y,
		width,
		height,
		size: parseFloat(words[0].style.fontSize)
	};
	const key = [
		scale,
		...words.map(({ text, box, style }) =>
			[
				text,
				style.fontStyle,
				style.fontWeight,
				style.fontSize,
				style.fontFamily,
				style.letterSpacing,
				box.left - left,
				box.top - top,
				box.width,
				box.height
			].join('|')
		)
	].join('/');
	const known = inks.get(key);
	if (known) return { ink: known, ...place };

	const ink = document.createElement('canvas');
	ink.width = Math.ceil(width * scale);
	ink.height = Math.ceil(height * scale);
	// (kept off the GPU, its pixels being read back : handed over as plain data, no canvas shared between the two)
	const context = ink.getContext('2d', { willReadFrequently: true });
	if (!context) return null;
	context.fillStyle = '#000';
	context.fillRect(0, 0, ink.width, ink.height);
	context.fillStyle = '#fff';
	context.textBaseline = 'alphabetic';
	for (const { text, box, style } of words) {
		context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
		if ('letterSpacing' in context)
			context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
		const metrics = context.measureText(text);
		const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = metrics;
		// (where a canvas's letters cannot be spaced, their spacing as a slight squeeze)
		const squeeze = box.width / Math.max(1, metrics.width);
		const baseline = box.top - top + (box.height - ascent - descent) / 2 + ascent;
		context.setTransform(scale * squeeze, 0, 0, scale, (box.left - left) * scale, baseline * scale);
		context.fillText(text, 0, 0);
	}
	const drawn = context.getImageData(0, 0, ink.width, ink.height).data;
	const pixels = new Uint8Array(ink.width * ink.height);
	for (let i = 0; i < pixels.length; i++) pixels[i] = drawn[i * 4];
	const made = { pixels, width: ink.width, height: ink.height };
	inks.set(key, made);
	if (inks.size > INKS_KEPT) inks.delete(inks.keys().next().value!);
	return { ink: made, ...place };
}
