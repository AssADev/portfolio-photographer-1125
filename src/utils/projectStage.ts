import { frameOf } from '../garden/config';
import { clamp } from './math';
import { PROJECT_WIDTHS } from './storyblokImage';

/** The thickest frame (a landscape print's), for a picture as high as 1 : what the line makes room for */
const { border: SIDE, chin: CHIN } = frameOf(1, 1);

/** What the line leaves under it (px) : the label (and the count beside it) over the bar at the screen's foot */
const BELOW = { desktop: 240, mobile: 240 };
/** The height of the line's middle, as a fraction of the screen's (a phone's : room over it for the buttons, then the count) */
const MIDDLE = { desktop: 0.44, mobile: 0.435 };
/** Narrower than this (px), a phone's line */
const MOBILE = 768;
/** The room a picture as high as 1 takes under the line's middle, its chin included */
const ROOM = 0.52 + (CHIN + SIDE) / 2;

/** A print's white frame as fractions of its picture's size (left, top, right, bottom) : the flight's */
export const frameFractions = (width: number, height: number): [number, number, number, number] => {
	const { border, chin } = frameOf(width, height);
	return [border / width, border / height, border / width, chin / height];
};

/**
 * The line of pictures on screen (px) : their height, the gap between them (the frame of the one looked at opens into
 * it), the height of their middle, how wide one may be, and where the line ends below, its chin included
 */
export function stageMetrics(width = innerWidth, height = innerHeight) {
	const mobile = width < MOBILE;
	const middle = mobile ? MIDDLE.mobile : MIDDLE.desktop;
	// (room kept under the line, its chin included, for the label and the count and the bar below them : on a low
	// screen the pictures are smaller, never the label lying over the bar)
	const below = mobile ? BELOW.mobile : BELOW.desktop;
	const roomy = (height * (1 - middle) - below) / ROOM;
	const main = Math.max(
		Math.min(mobile ? Math.min(height * 0.42, width * 1.05) : Math.min(height * 0.54, width * 0.36), roomy),
		height * 0.3
	);
	const centre = height * middle - (main * (CHIN - SIDE)) / 2;
	return {
		main,
		gap: clamp(width * 0.005, 6, 10) + main * SIDE,
		centre,
		widest: width * (mobile ? 0.8 : 0.6),
		bottom: centre + main / 2 + main * CHIN + main * 0.02
	};
}

/**
 * How wide a picture of `ratio` (width / height) shows on the line, as an `<img>`'s `sizes` : the same as `stageMetrics`
 * and `sizeIn`, in CSS. The browser takes its file from it at once, the screen's density counted, before any script
 */
const stageSizes = (ratio: number) => {
	const width = (mobile: boolean) => {
		const middle = mobile ? MIDDLE.mobile : MIDDLE.desktop;
		const below = mobile ? BELOW.mobile : BELOW.desktop;
		const roomy = `(${+((1 - middle) * 100).toFixed(2)}vh - ${below}px) / ${+ROOM.toFixed(4)}`;
		const high = mobile ? `min(42vh, 105vw, ${roomy})` : `min(54vh, 36vw, ${roomy})`;
		return `min(max(${high}, 30vh) * ${+ratio.toFixed(4)}, ${mobile ? 80 : 60}vw)`;
	};
	return `(max-width: ${MOBILE - 1}px) ${width(true)}, ${width(false)}`;
};

/**
 * A picture of the line's files (`at` : its address at a width) : each width it is served at, and how wide it shows.
 * The same on the page and in the flight to it : the browser takes the same file for both, the second from its cache
 */
export const stageSources = (at: (width: number) => string, ratio: number) => ({
	src: at(1080),
	srcset: PROJECT_WIDTHS.map((width) => `${at(width)} ${width}w`).join(', '),
	sizes: stageSizes(ratio)
});

/** The size of a picture of `ratio` (width / height), as high as `high`, never wider than `widest` */
export const sizeIn = (ratio: number, high: number, widest: number) => {
	const width = Math.min(high * ratio, widest);
	return { width, height: width / ratio };
};

/** Where the first picture of a project lies once its page is there : the middle of the line (px) */
export function stageLanding(ratio: number) {
	const metrics = stageMetrics();
	const { width, height } = sizeIn(ratio, metrics.main, metrics.widest);
	return { left: (innerWidth - width) / 2, top: metrics.centre - height / 2, width, height };
}

/** A number on two figures (`07`) */
export const pad = (value: number) => String(value).padStart(2, '0');
