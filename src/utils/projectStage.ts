import { PRINT } from '../garden/config';

/**
 * A print's white frame around a picture `width` × `height` px : as the home's print of that shape has it (a landscape
 * print's photo is lower, its chin the same : taller for its height)
 */
export const frameOf = (width: number, height: number) => {
	const landscape = width > height * 1.05;
	const unit = height / (landscape ? PRINT.photoLandscape[1] : PRINT.photoPortrait[1]);
	return { side: PRINT.border * unit, top: PRINT.border * unit, chin: PRINT.chin * unit };
};

/** The thickest frame (a landscape print's), for a picture as high as 1 : what the line makes room for */
const SIDE = PRINT.border / PRINT.photoLandscape[1];
const CHIN = PRINT.chin / PRINT.photoLandscape[1];

/** What the line leaves under it (px) : the label (and the count beside it) over the bar at the screen's foot */
const BELOW = { desktop: 240, mobile: 215 };

/** The same, as fractions of the picture's size (left, top, right, bottom) : the flight's */
export const frameFractions = (width: number, height: number): [number, number, number, number] => {
	const { side, top, chin } = frameOf(width, height);
	return [side / width, top / height, side / width, chin / height];
};

/**
 * The line of pictures on screen (px) : their height, the gap between them (the frame of the one looked at opens into
 * it), the height of their middle, how wide one may be, and where the line ends below, its chin included
 */
export function stageMetrics(width = innerWidth, height = innerHeight) {
	const mobile = width < 768;
	const middle = mobile ? 0.42 : 0.44;
	// (room kept under the line, its chin included, for the label and the count and the bar below them : on a low
	// screen the pictures are smaller, never the label lying over the bar)
	const below = mobile ? BELOW.mobile : BELOW.desktop;
	const roomy = (height * (1 - middle) - below) / (0.52 + (CHIN + SIDE) / 2);
	const main = Math.max(Math.min(mobile ? Math.min(height * 0.42, width * 1.05) : Math.min(height * 0.54, width * 0.36), roomy), height * 0.3);
	const centre = height * middle - (main * (CHIN - SIDE)) / 2;
	return {
		main,
		gap: Math.min(Math.max(width * 0.005, 6), 10) + main * SIDE,
		centre,
		widest: width * (mobile ? 0.8 : 0.6),
		bottom: centre + main / 2 + main * CHIN + main * 0.02
	};
}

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
