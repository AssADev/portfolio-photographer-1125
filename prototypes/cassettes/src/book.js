// What is inside a case : its pages, and where each photo is on them. Photos are never cropped.
import { SIZE } from './engine.js';
import { fit, write } from './type.js';
import { INK, PAPER } from './sleeves.js';

export const LID = 0.03, WALL = 0.02;
export const PAGE = { w: SIZE.W - 0.05, h: SIZE.H - 0.07 };
export const HINGE = -SIZE.W / 2 + 0.018;
const M = 0.05, FULL = [0, 0, 1, 1];

/**
 * Two pages side by side : a wide photo crosses both, two tall photos share them.
 * On phones (`tall`) only the right page is seen : one tall photo, or two wide ones.
 * `leaves` : what is on the front and on the back of each sheet, `where` : the opening that shows each photo,
 * `spots` : for each opening, the photos and their place from the hinge.
 */
export function layout(ratios, tall) {
	const n = ratios.length, TITLE = n, END = n + 1;
	const where = [], spots = [[]];
	const spot = (s, i, x, y, w, h) => { where[i] = s; (spots[s] ??= []).push({ i, x, y, w, h }); };
	const inside = (asp, w, h) => { const l = Math.min(w, h * asp); return [l, l / asp]; };
	const rect = (x, y, w, h) => [(x - w / 2) / PAGE.w, 0.5 - (y + h / 2) / PAGE.h, (x + w / 2) / PAGE.w, 0.5 - (y - h / 2) / PAGE.h];
	const queue = ratios.map((asp, i) => ({ asp, i }));
	const take = (test) => { const j = queue.findIndex(test); return j < 0 ? null : queue.splice(j, 1)[0]; };
	const pages = [[{ r: FULL, uv: FULL, i: TITLE }]];
	const one = (s, side, { asp, i }) => { const [w, h] = inside(asp, PAGE.w - M * 2, PAGE.h - M * 2); spot(s, i, (side * PAGE.w) / 2, 0, w, h); return [{ r: rect(PAGE.w / 2, 0, w, h), uv: FULL, i }]; };

	if (tall) {
		while (queue.length) {
			const a = queue.shift(), s = pages.length;
			if (a.asp <= 1.1) { pages.push(one(s, 1, a)); continue; }
			const l = [a, take((o) => o.asp > 1.1)].filter(Boolean).map((o) => ({ ...o, size: inside(o.asp, PAGE.w - M * 2, (PAGE.h - M * 3) / 2) }));
			const sum = l.reduce((v, o) => v + o.size[1], 0) + (l.length - 1) * M;
			let y = sum / 2;
			pages.push(l.map(({ i, size: [w, h] }) => { const c = y - h / 2; y -= h + M; spot(s, i, PAGE.w / 2, c, w, h); return { r: rect(PAGE.w / 2, c, w, h), uv: FULL, i }; }));
		}
		return { leaves: pages.map((front) => ({ front, back: [] })), where, spots, title: TITLE, end: END };
	}
	let last = null;
	while (queue.length) {
		const a = queue.shift(), s = (pages.length + 1) >> 1;
		if (a.asp > 1.1) {
			const [w, h] = inside(a.asp, PAGE.w * 2 - M * 2, PAGE.h - M * 2), y = [0.5 - h / 2 / PAGE.h, 0.5 + h / 2 / PAGE.h], x = w / 2 / PAGE.w;
			spot(s, a.i, 0, 0, w, h);
			pages.push([{ r: [1 - x, y[0], 1, y[1]], uv: [0, 0, 0.5, 1], i: a.i }], [{ r: [0, y[0], x, y[1]], uv: [0.5, 0, 1, 1], i: a.i }]);
			continue;
		}
		const b = take((o) => o.asp <= 1.1);
		if (b) pages.push(one(s, -1, a), one(s, 1, b)); else last = a;
	}
	// A tall photo left alone faces the cassette, at the end :
	const s = (pages.length + 1) >> 1;
	pages.push(last ? one(s, -1, last) : [{ r: FULL, uv: FULL, i: END }]);
	return { leaves: Array.from({ length: pages.length / 2 }, (_, i) => ({ front: pages[i * 2], back: pages[i * 2 + 1] })), where, spots, title: TITLE, end: END };
}

/** The pages with text : the first one, and the one that announces the next project. */
export function paper(size, draw) {
	const cv = new OffscreenCanvas(Math.round((size * PAGE.w) / PAGE.h), size), g = cv.getContext('2d'), u = size / 100, W = cv.width, m = u * 5;
	g.fillStyle = PAPER; g.fillRect(0, 0, W, size);
	g.fillStyle = INK;
	const small = (t, x, y, right) => { g.font = `400 ${u * 2.1}px Roobert`; g.letterSpacing = '0px'; g.textAlign = right ? 'right' : 'left'; g.fillText(t, x, y); g.textAlign = 'left'; };
	const title = (t, y) => { const f = fit(g, t, W - m * 2, size * 0.4, { max: u * 13 }); f.lines.forEach((l, i) => write(g, l, f.s, m - f.s * 0.05, y + f.s * (0.74 + i * 0.88))); return y + f.h; };
	draw({ small, title, u, m, W, H: size });
	return cv;
}
