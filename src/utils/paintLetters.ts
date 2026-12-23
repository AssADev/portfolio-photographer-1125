import gsap from 'gsap';

/** At most this many pixels in the canvas (a 5K screen's whole first screen would be 7 million, uploaded each frame) */
const MOST = 3_600_000;

/** The shadows of a computed `text-shadow`, last first (the first one is drawn over the others) */
const shadowsOf = (value: string) =>
	value === 'none'
		? []
		: value
				.split(/,(?![^(]*\))/)
				.map((shadow) => {
					const color = shadow.match(/rgba?\([^)]*\)|#[0-9a-f]+/i)?.[0] ?? 'transparent';
					const [x = 0, y = 0, blur = 0] = (shadow.replace(color, '').match(/-?[\d.]+px/g) ?? []).map(
						parseFloat
					);
					return { color, x, y, blur };
				})
				.reverse();

/** Where `element` lies in `frame` (px), from their offsets : what transforms `frame` itself does not count */
export const offsetIn = (element: HTMLElement, frame: HTMLElement) => {
	let [x, y] = [0, 0];
	for (let at: HTMLElement | null = element; at && at !== frame; at = at.offsetParent as HTMLElement | null) {
		x += at.offsetLeft;
		y += at.offsetTop;
	}
	return [x, y];
};

/**
 * Letters written in `frame`, painted on a canvas as large as it, as they show (their font, colour, shadows, and what
 * GSAP does to them : `autoAlpha`, `yPercent`, `rotation`). `paint` redraws them only when something has changed ;
 * true then
 */
export function letterPainter(frame: HTMLElement, letters: () => Iterable<HTMLElement>) {
	const canvas = document.createElement('canvas');
	const context = canvas.getContext('2d')!;
	let last = '';
	const paint = () => {
		const [width, height] = [frame.offsetWidth, frame.offsetHeight];
		if (!width || !height) return false;
		const ratio = Math.min(devicePixelRatio, Math.sqrt(MOST / (width * height)));
		const seen = [...letters()].map((letter) => {
			const style = getComputedStyle(letter);
			const opacity = style.visibility === 'hidden' ? 0 : Number(gsap.getProperty(letter, 'opacity'));
			return {
				letter,
				style,
				opacity,
				lift: Number(gsap.getProperty(letter, 'yPercent')),
				turn: Number(gsap.getProperty(letter, 'rotation'))
			};
		});
		const state = [
			width,
			height,
			ratio,
			...seen.map(
				({ style, opacity, lift, turn }) =>
					`${opacity.toFixed(3)} ${lift.toFixed(2)} ${turn.toFixed(2)} ${style.color} ${style.textShadow} ${style.font}`
			)
		].join('|');
		if (state === last) return false;
		last = state;
		const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
		if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
		context.setTransform(1, 0, 0, 1, 0, 0);
		context.clearRect(0, 0, w, h);
		for (const { letter, style, opacity, lift, turn } of seen) {
			if (opacity <= 0.001) continue;
			const [x, y] = offsetIn(letter, frame);
			const [boxWidth, boxHeight] = [letter.offsetWidth, letter.offsetHeight];
			context.setTransform(ratio, 0, 0, ratio, 0, 0);
			context.translate(x + boxWidth / 2, y + boxHeight / 2 + (lift / 100) * boxHeight);
			context.rotate((turn * Math.PI) / 180);
			context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
			context.textBaseline = 'alphabetic';
			const text = letter.textContent ?? '';
			const metrics = context.measureText(text);
			const [ascent, descent] = [metrics.fontBoundingBoxAscent, metrics.fontBoundingBoxDescent];
			// (as an inline box : its glyphs' box in the middle of its line)
			const baseline = (boxHeight - ascent - descent) / 2 + ascent - boxHeight / 2;
			context.globalAlpha = opacity;
			for (const shadow of shadowsOf(style.textShadow)) {
				context.shadowColor = shadow.color;
				context.shadowOffsetX = shadow.x * ratio;
				context.shadowOffsetY = shadow.y * ratio;
				context.shadowBlur = shadow.blur * ratio;
				context.fillStyle = style.color;
				context.fillText(text, -boxWidth / 2, baseline);
			}
			context.shadowColor = 'transparent';
			context.fillStyle = style.color;
			context.fillText(text, -boxWidth / 2, baseline);
		}
		return true;
	};
	return { canvas, paint };
}
