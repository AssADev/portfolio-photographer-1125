import { CanvasTexture, SRGBColorSpace } from 'three/webgpu';

import type { GardenItem } from '../layout';

/** Pixels per unit of the note : sharp up close on a 2× screen */
const SCALE = 1600;

const INK = '#2a2622';
const MUTE = '#756d64';
/** The label's own white, a little warm */
const CARD = '#fcfbf7';

/** The fonts of the notes, loaded once */
let fontsReady: Promise<unknown> | null = null;

export const loadNoteFonts = () =>
	(fontsReady ??= Promise.all([
		document.fonts.load('italic 400 64px Romie'),
		document.fonts.load('500 24px Roobert'),
		document.fonts.load('400 24px Roobert')
	]).catch(() => undefined));

const spaced = (context: CanvasRenderingContext2D, spacing: number) => {
	if ('letterSpacing' in context) context.letterSpacing = `${spacing}px`;
};

const fit = (
	context: CanvasRenderingContext2D,
	text: string,
	font: (size: number) => string,
	size: number,
	max: number
) => {
	// (its font set whatever its size : far off, a tag's words are drawn at 7 px. A hair of room : its label cut to its name,
	// a rounding shrank it at one size and not at another, and its two drawings showed doubled as one gave way to the other)
	context.font = font(size);
	for (const least = size / 4; size > least && context.measureText(text).width > max * 1.02; context.font = font(size))
		size *= 0.96;
	return size;
};

const finish = (canvas: HTMLCanvasElement) => {
	const texture = new CanvasTexture(canvas);
	texture.colorSpace = SRGBColorSpace;
	texture.anisotropy = 4;
	return texture;
};

/** A canvas for a sheet `width` × `height` units */
/** The label's drawings, in thousandths of 3 units : its margin, its name's size and spacing */
const PAD = 21;
const TITLE_SIZE = 58;
const TITLE_SPACING = -0.6;
const DRAWN_UNIT = 0.003;
const TITLE_FONT = (size: number) => `italic 400 ${size}px Romie`;

/** How small its name may get to stay on one line, a share of its size : smaller, it takes two */
const TITLE_SHRINK = 0.72;
/** Its name's line advance, when it takes two */
const TITLE_LINE = 56;
/** What a second line of its name adds to its height (units) */
export const NOTE_LINE = TITLE_LINE * DRAWN_UNIT;
const MARGINS = (PAD * 2 + 8) * DRAWN_UNIT;
/** Without its number its name stands higher, the label shorter as much (its own units, then the lawn's) */
const LINE_LIFT = 6;
export const NOTE_LIFT = LINE_LIFT * DRAWN_UNIT;

let measurer: CanvasRenderingContext2D | null = null;
/** Its number, over its name */
const LINE_FONT = (size: number) => `500 ${size}px Roobert`;
const LINE_SIZE = 11.5;
const LINE_SPACING = 0.6;
/** How wide a text of its name is as drawn (units) */
const named = (text: string) => (measurer!.measureText(text).width / 100) * TITLE_SIZE * DRAWN_UNIT;

/**
 * Its name laid out for a label at most `max` wide (units) : on one line, a little smaller if it must, else on two
 * balanced ones (a single word too long is shrunk instead), and the label's width it needs, margins either side ; null while
 * its font is not there yet (measured in another font, it would be wrong)
 */
export const noteTitle = (title: string, max: number) => {
	if (typeof document === 'undefined' || !document.fonts.check(TITLE_FONT(64))) return null;
	measurer ??= document.createElement('canvas').getContext('2d');
	if (!measurer) return null;
	measurer.font = TITLE_FONT(100);
	spaced(measurer, (TITLE_SPACING * 100) / TITLE_SIZE);
	const room = max - MARGINS;
	const whole = named(title);
	const words = title.split(' ');
	if (whole * TITLE_SHRINK <= room || words.length < 2)
		return { width: Math.min(whole, room) + MARGINS, lines: [title] };
	// (cut after a comma where both lines then fit, else where they are the most even)
	let best = { width: Infinity, lines: [title], score: Infinity };
	for (let at = 1; at < words.length; at++) {
		const lines = [words.slice(0, at).join(' '), words.slice(at).join(' ')];
		const width = Math.max(...lines.map(named));
		const score = width + (words[at - 1].endsWith(',') && width <= room ? 0 : 100);
		if (score < best.score) best = { width, lines, score };
	}
	return { width: Math.min(best.width, room) + MARGINS, lines: best.lines };
};

/** The tag's drawings, in hundredths of its height : the room before its text (its dot), after it, its size, spacing */
// (the site's dark button, in hundredths of its height : 30px high, its text 14px from 18px in, 8px left after it)
const TAG = { before: 60, after: 26.7, size: 46.7, spacing: 0 };
/** Its two looks : its service, a dark button with its dot ; its line, what kind of thing it is, a plain coloured one */
const TAGS = {
	service: { paper: '#1c1b19', ink: '#ffffff', before: TAG.before },
	line: { paper: '#ede7db', ink: INK, before: TAG.after }
} as const;
type TagKind = keyof typeof TAGS;
const TAG_FONT = (size: number) => `500 ${size}px Roobert`;

/**
 * How wide a tag `height` tall must be for its words (units) : its dot, its name, the room its name slides into as
 * the other dot comes ; null while its font is not there yet
 */
export const tagWidth = (text: string, height: number, kind: TagKind = 'service') => {
	if (typeof document === 'undefined' || !document.fonts.check(TAG_FONT(24))) return null;
	measurer ??= document.createElement('canvas').getContext('2d');
	if (!measurer) return null;
	measurer.font = TAG_FONT(TAG.size);
	spaced(measurer, TAG.spacing);
	return ((TAGS[kind].before + TAG.after + measurer.measureText(text.toUpperCase()).width) / 100) * height;
};

const sheet = (width: number, height: number, scale: number) => {
	const canvas = document.createElement('canvas');
	canvas.width = Math.round(width * scale);
	canvas.height = Math.round(height * scale);
	// (kept off the GPU : drawn once, then copied to the garden's)
	return { canvas, context: canvas.getContext('2d', { willReadFrequently: true })! };
};

/**
 * The label of a project, beside its print : a museum's label. A white card in a hairline frame, its number in small
 * capitals in the corner, its name alone in the serif italic. Drawn on a canvas, laid in the grass as a texture
 */
export function drawNote(item: GardenItem, lines: string[], width: number, height: number, scale = SCALE) {
	const { canvas, context } = sheet(width, height, scale);
	// (its drawings are measured in thousandths of 3 units : the same whatever its size)
	const unit = scale * DRAWN_UNIT;

	// (the sheet of the page that does not exist : blank, cream ; the page lays its own words over it)
	context.fillStyle = CARD;
	context.fillRect(0, 0, canvas.width, canvas.height);

	context.strokeStyle = 'rgba(42, 38, 34, 0.34)';
	context.lineWidth = Math.max(1, 0.5 * unit);
	context.strokeRect(4.5 * unit, 4.5 * unit, canvas.width - 9 * unit, canvas.height - 9 * unit);

	words(context, item, lines, unit, canvas.width);
	return finish(canvas);
}

/**
 * A note's words alone, on a clear `canvas` (resized to it) : laid by the page over the note's sheet, they stay sharp
 * whatever the scene's resolution. The same drawings as `drawNote`'s, to the pixel
 */
export function drawNoteInk(
	canvas: HTMLCanvasElement,
	item: Pick<GardenItem, 'number' | 'line'>,
	lines: string[],
	width: number,
	height: number,
	scale: number
) {
	canvas.width = Math.round(width * scale);
	canvas.height = Math.round(height * scale);
	const context = canvas.getContext('2d');
	if (!context) return;
	words(context, item, lines, scale * DRAWN_UNIT, canvas.width);
}

const words = (
	context: CanvasRenderingContext2D,
	item: Pick<GardenItem, 'number' | 'line'>,
	lines: string[],
	unit: number,
	width: number
) => {
	const pad = PAD * unit;
	// (some 9 px on a phone, as the project page's label has it : at 6.4, it could not be read)
	context.font = LINE_FONT(LINE_SIZE * unit);
	spaced(context, unit * LINE_SPACING);
	context.fillStyle = MUTE;
	// (its line is a tag of its own, over its upper edge : its name alone here)
	if (!item.line) context.fillText(`N° ${item.number}`, pad, 29 * unit);

	context.fillStyle = INK;
	spaced(context, TITLE_SPACING * unit);
	// (its name on the lines its width was made for ; each shrunk only if it still does not fit)
	const size = Math.min(...lines.map((line) => fit(context, line, TITLE_FONT, TITLE_SIZE * unit, width - pad * 2)));
	context.font = TITLE_FONT(size);
	// (a smaller name kept where the full one stands : its middle, not its baseline)
	const baseline = (item.line ? 83 - LINE_LIFT : 83) * unit - (TITLE_SIZE * unit - size) * 0.32;
	lines.forEach((line, k) => context.fillText(line, pad - 1.5 * unit, baseline + k * TITLE_LINE * unit));
};

/**
 * The tag of a project's service, laid over its label's lower edge : one of the site's dark buttons, its name in
 * capitals (its square dots are drawn by its material : they turn when it is hovered) ; or the tag of its line, pinned
 * over its upper edge
 */
export function drawTag(item: GardenItem, kind: TagKind, width: number, height: number, scale = SCALE) {
	const { canvas, context } = sheet(width, height, scale);
	context.fillStyle = TAGS[kind].paper;
	context.fillRect(0, 0, canvas.width, canvas.height);
	label(context, item, kind, canvas.width, canvas.height);
	return finish(canvas);
}

/** A tag's words alone, on a clear `canvas` (resized to it) : as `drawNoteInk`, for its tag */
export function drawTagInk(
	canvas: HTMLCanvasElement,
	item: Pick<GardenItem, TagKind>,
	kind: TagKind,
	width: number,
	height: number,
	scale: number
) {
	canvas.width = Math.round(width * scale);
	canvas.height = Math.round(height * scale);
	const context = canvas.getContext('2d');
	if (context) label(context, item, kind, canvas.width, canvas.height);
}

const label = (
	context: CanvasRenderingContext2D,
	item: Pick<GardenItem, TagKind>,
	kind: TagKind,
	width: number,
	height: number
) => {
	const unit = height / 100;
	context.textBaseline = 'alphabetic';
	context.fillStyle = TAGS[kind].ink;
	spaced(context, TAG.spacing * unit);
	const text = (item[kind] ?? '').toUpperCase();
	const left = TAGS[kind].before * unit;
	fit(context, text, TAG_FONT, TAG.size * unit, width - left - TAG.after * unit);
	// (its capitals centred on its height, as its dots are : measured on a plain one, an accent would lift them)
	const capitals = context.measureText('H').actualBoundingBoxAscent;
	context.fillText(text, left, (height + capitals) / 2);
};
