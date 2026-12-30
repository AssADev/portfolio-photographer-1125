import gsap from 'gsap';

import { $gardenQuads } from '#stores/garden.ts';

import { insideQuad } from '../garden/quad';

type Points = [number, number][];

/**
 * `element` goes under a print falling on it : cut out wherever the print is (`quad`, its corners on screen, read every
 * frame ; grown by `margin` px), until the print hides it all (`onHidden`). It counts only once seen clear of `element` :
 * for a frame before it falls, it is still told in its place, where it hid all of it, a blink. Returns what stops it
 */
export function hideUnder(element: HTMLElement, quad: () => Points | null, onHidden: () => void, margin = 10) {
	let hidden = 0;
	let falls = false;
	const cut = () => {
		const points = quad();
		if (!points) return;
		const cx = points.reduce((sum, [x]) => sum + x, 0) / 4;
		const cy = points.reduce((sum, [, y]) => sum + y, 0) / 4;
		const grown = points.map(([x, y]): [number, number] => {
			const distance = Math.hypot(x - cx, y - cy) || 1;
			return [x + ((x - cx) / distance) * margin, y + ((y - cy) / distance) * margin];
		});
		const rect = element.getBoundingClientRect();
		const [xs, ys] = [grown.map(([x]) => x), grown.map(([, y]) => y)];
		falls ||=
			Math.max(...ys) < rect.top ||
			Math.min(...ys) > rect.bottom ||
			Math.max(...xs) < rect.left ||
			Math.min(...xs) > rect.right;
		if (!falls) return;
		const local = grown.map(([x, y]) => `${(x - rect.left).toFixed(1)}px ${(y - rect.top).toFixed(1)}px`);
		const [w, h] = [rect.width + 40, rect.height + 40];
		element.style.clipPath = `polygon(evenodd, -40px -40px, ${w}px -40px, ${w}px ${h}px, -40px ${h}px, -40px -40px, ${local.join(', ')}, ${local[0]})`;
		const covered = [
			[rect.left, rect.top],
			[rect.right, rect.top],
			[rect.right, rect.bottom],
			[rect.left, rect.bottom]
		].every(([x, y]) => insideQuad(grown, x, y));
		hidden = covered ? hidden + 1 : 0;
		if (hidden > 2) {
			stop();
			onHidden();
		}
	};
	gsap.ticker.add(cut);
	const stop = () => gsap.ticker.remove(cut);
	return stop;
}

/** The corners on screen of the garden's print `front` */
export const printCorners = (front: number) =>
	$gardenQuads.get().find((quad) => quad.kind === 'print' && quad.index === front)?.points ?? null;

/** `hideUnder` the garden's print `front` */
export const hideUnderPrint = (element: HTMLElement, front: number, onHidden: () => void, margin = 10) =>
	hideUnder(element, () => printCorners(front), onHidden, margin);

/**
 * The corners on screen of `element`, inside `transformed` (turned and moved by its own transform, its parent not
 * turned)
 */
export function cornersOf(element: HTMLElement, transformed: HTMLElement): Points {
	const style = getComputedStyle(transformed);
	const matrix = new DOMMatrix(style.transform === 'none' ? undefined : style.transform);
	const [ox, oy] = style.transformOrigin.split(' ').map(parseFloat);
	const parent = transformed.parentElement!.getBoundingClientRect();
	const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = element;
	return [
		[x, y],
		[x + w, y],
		[x + w, y + h],
		[x, y + h]
	].map(([px, py]) => {
		const point = matrix.transformPoint(new DOMPoint(px - ox, py - oy));
		return [parent.left + transformed.offsetLeft + ox + point.x, parent.top + transformed.offsetTop + oy + point.y];
	});
}
