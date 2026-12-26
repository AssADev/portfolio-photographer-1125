import gsap from 'gsap';

import { reducedMotion } from '#utils/device.ts';
import { readPixels } from '#utils/readPixels.ts';
import { SITE_PAPER } from '#utils/sitePaper.ts';
import { sleep } from '#utils/sleep.ts';

import noiseUrl from '../assets/garden/noise.webp?url';
import { SHORE } from '../pond/shore';

/**
 * `rows` : how finely its edge is drawn, soft as it is (stretched over the screen) ; `patience` : how long its noise is waited for (ms) ;
 * `longest` : closed by then, however slow the page's own frames are (ms)
 */
const ROUND = { duration: 1.3, ease: 'power1.inOut', rows: 360, patience: 500, longest: 2500 };

let noise: Promise<ReturnType<typeof readPixels>> | undefined;
/** The picture its edge wanders by, the pond's and the lawn's own : asked for as soon as it may be needed */
export const readyPaper = () => (noise ??= decoded());
const decoded = async () => {
	const image = Object.assign(new Image(), { src: noiseUrl });
	return image.decode().then(
		() => readPixels(image, 512),
		() => null
	);
};

/**
 * The site's paper closes over all of the page, from the screen's edges to its middle, in the ragged round the pond opens
 * and withdraws in (`PondPost`). Drawn over the page, by the processor : its scenes, its words and its buttons go
 * alike, and it is the same where there is no scene. Returns the paper, left there
 */
export const closeOnPaper = async () => {
	const paper = document.createElement('canvas');
	paper.setAttribute('aria-hidden', 'true');
	Object.assign(paper.style, { position: 'fixed', inset: '0', zIndex: '100', width: '100%', height: '100%' });
	document.body.append(paper);

	const whole = () => (paper.style.background = SITE_PAPER);
	const context = reducedMotion() ? null : paper.getContext('2d');
	if (!context) {
		whole();
		return paper;
	}
	const read = await Promise.race([readyPaper(), sleep(ROUND.patience).then(() => null)]);

	const { rows } = ROUND;
	const aspect = innerWidth / innerHeight;
	const columns = Math.round(rows * aspect);
	paper.width = columns;
	paper.height = rows;

	const picture = context.createImageData(columns, rows);
	const { data } = picture;
	const color = gsap.utils.splitColor(SITE_PAPER);
	// (how far from the middle each pixel is, in screen heights, wandering as the pond's shore does)
	const places = new Float32Array(columns * rows);
	let [near, far] = [Infinity, -Infinity];
	for (let i = 0; i < places.length; i++) {
		const x = (i % columns) / rows;
		const y = Math.floor(i / columns) / rows;
		const [px, py] = [x * 1080, y * 1080];
		const wander = read
			? (read(px / SHORE.wide, py / SHORE.wide, 0) - 0.5) * 1.45 +
				(read(px / SHORE.fine + 0.37, py / SHORE.fine + 0.61, 1) - 0.5) * 0.55
			: 0;
		places[i] = Math.hypot(x - aspect / 2, y - 0.5) + wander * SHORE.ragged;
		near = Math.min(near, places[i]);
		far = Math.max(far, places[i]);
		data.set(color, i * 4);
	}

	// (from the farthest of them to the nearest : it sets off at the click, and stops only once all is paper)
	const round = { front: far + SHORE.soft };
	const draw = () => {
		for (let i = 0; i < places.length; i++) {
			const out = Math.min(1, Math.max(0, (places[i] - round.front + SHORE.soft) / (2 * SHORE.soft)));
			data[i * 4 + 3] = out * out * (3 - 2 * out) * 255;
		}
		context.putImageData(picture, 0, 0);
	};
	const { duration, ease, longest } = ROUND;
	const closing = gsap.to(round, { front: near - SHORE.soft, duration, ease, onUpdate: draw });
	await Promise.race([closing.then(), sleep(longest)]);
	closing.kill();
	whole();
	return paper;
};
