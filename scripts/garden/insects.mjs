/**
 * Bakes the garden's insects (`src/assets/garden/insects.webp`, 2K) : a grid of 4 × 4 cells, seen from above.
 * - row 0, wings (the right pair, the body's side at the left of the cell, the head up) : brimstone, blue morpho,
 *   peacock, comma ;
 * - row 1, wings : a pale moth ; a dragonfly's, of glass (painted as the tint it lays over what is under it) ; a
 *   camberwell beauty's ; a damselfly's, of glass ;
 * - row 2, bodies (the head up) : a butterfly's, a dragonfly's, a darter's (pale : tinted), a moth's ;
 * - row 3, ladybirds : the seven-spot, the harlequin (orange, nineteen spots), the harlequin (black, red spots) ; and a
 *   damselfly's body (pale : tinted).
 * The cells are INSECTS in src/garden/world/Fauna.ts.
 *
 * Usage : node scripts/garden/insects.mjs [--preview out.png]
 */

import { sharp, OUT, hash2, smooth, clamp, mix, smoothstep, PREVIEW, hex } from './lib.mjs';
// (a preview at half size : four times as fast)
const SIZE = PREVIEW ? 1024 : 2048;
const CELL = SIZE / 4;
const noise = (x, y, seed) => {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const fx = smooth(x - ix);
	const fy = smooth(y - iy);
	const a = hash2(ix, iy, seed);
	const b = hash2(ix + 1, iy, seed);
	const c = hash2(ix, iy + 1, seed);
	const d = hash2(ix + 1, iy + 1, seed);
	return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
};
const fbm = (x, y, seed) => noise(x, y, seed) * 0.6 + noise(x * 2.1, y * 2.1, seed + 3) * 0.3 + noise(x * 4.3, y * 4.3, seed + 7) * 0.1;
const voronoi = (x, y, seed) => {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	let first = 9;
	let second = 9;
	for (let j = -1; j <= 1; j++) {
		for (let i = -1; i <= 1; i++) {
			const d = Math.hypot(x - ix - i - hash2(ix + i, iy + j, seed), y - iy - j - hash2(ix + i, iy + j, seed + 1));
			if (d < first) {
				second = first;
				first = d;
			} else if (d < second) second = d;
		}
	}
	return second - first;
};
const mix3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const PIXEL = 2.5 / CELL;

// ---- Wings ----

const PATH_STEPS = 10;
/** A smooth line through its points (`closed` : back to the first) ; each of its points told where it lies between them */
const curve = (points, closed = false) => {
	const at = (i) => points[closed ? (i + points.length) % points.length : clamp(i, 0, points.length - 1)];
	const line = [];
	const spans = closed ? points.length : points.length - 1;
	for (let i = 0; i < spans; i++) {
		const [p, q, r, s] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
		for (let k = 0; k < PATH_STEPS; k++) {
			const t = k / PATH_STEPS;
			const by = (n) =>
				0.5 * (2 * q[n] + (r[n] - p[n]) * t + (2 * p[n] - 5 * q[n] + 4 * r[n] - s[n]) * t * t + (3 * q[n] - p[n] - 3 * r[n] + s[n]) * t ** 3);
			line.push([by(0), by(1), i + t]);
		}
	}
	line.push(closed ? [points[0][0], points[0][1], points.length] : [...points[points.length - 1], points.length - 1]);
	return line;
};
/** The nearest point of a line : how far, and where along it */
const nearest = (line, x, y, from = -1, to = 1e3) => {
	let best = 9;
	let where = from;
	for (let i = 0; i < line.length - 1; i++) {
		const [ax, ay, a] = line[i];
		const [bx, by, b] = line[i + 1];
		if (b < from || a > to) continue;
		const [dx, dy] = [bx - ax, by - ay];
		const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1));
		const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
		if (d < best) [best, where] = [d, a + (b - a) * t];
	}
	return [best, where];
};
const within = (line, x, y) => {
	let odd = false;
	for (let i = 0; i < line.length - 1; i++) {
		const [ax, ay] = line[i];
		const [bx, by] = line[i + 1];
		if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
	}
	return odd;
};
/** A round mark : 1 inside it, soft at its edge ; `flat` : how much wider than high */
const spot = (w, x, y, radius, soft = 0.012, flat = 1) => smoothstep(radius + soft, radius - soft, Math.hypot((w.x - x) / flat, w.y - y) + (w.dust - 0.5) * radius * 0.3);

/**
 * A wing, its root at 0, 0 (x out from the body, y ahead) : its outline through `points`, from the root along its leading
 * edge ; `outer` : from which of them to which its outer margin goes. Its veins, as a butterfly's : a long cell from the
 * root (its two corners), others from the cell to the margin, one or two along the body
 */
const wing = ({ points, outer, cell: [front, rear], scallop = 0, waves = 7 }) => {
	const line = curve(points, true);
	const [tip, corner] = outer;
	const on = (s) => {
		const at = tip + (corner - tip) * s;
		const k = clamp(Math.round(at * PATH_STEPS), 0, line.length - 1);
		return line[k];
	};
	const bent = (a, b, by) => curve([a, [(a[0] + b[0]) / 2 - (b[1] - a[1]) * by, (a[1] + b[1]) / 2 + (b[0] - a[0]) * by], b]);
	const root = [0.02, points[0][1]];
	const veins = [bent(root, front, 0.05), bent(root, rear, -0.06), bent(front, rear, 0)];
	const count = 7;
	for (let i = 0; i < count; i++) {
		const s = (i + 0.5) / count;
		const start = [mix(front[0], rear[0], s), mix(front[1], rear[1], s)];
		// (the last ones leave the cell's rear side, before its end)
		const back = clamp((s - 0.62) / 0.38) * 0.5;
		veins.push(bent([mix(start[0], rear[0] * 0.5, back), mix(start[1], rear[1] * 0.5, back)], on(s), 0.04 * (0.5 - s)));
	}
	const spread = [0, 1].flatMap((n) => [Math.min(...line.map((p) => p[n])), Math.max(...line.map((p) => p[n]))]);
	return { line, outer, scallop, waves, veins, spread };
};

/** Where a point is in a wing, or null out of it : its margin's distance and place, its veins, how far out it lies */
const inWing = (shape, x, y, seed) => {
	const [left, right, low, high] = shape.spread;
	const away = Math.max(left - x, x - right, low - y, y - high);
	if (away > 0.12) return { inside: -away };
	const [d, near] = nearest(shape.line, x, y);
	const [tip, corner] = shape.outer;
	const [margin, at] = nearest(shape.line, x, y, tip, corner);
	const along = clamp((at - tip) / (corner - tip));
	const notch = shape.scallop * (0.5 - 0.5 * Math.cos(along * shape.waves * Math.PI * 2)) * smoothstep(0.1, 0, margin);
	const inside = (within(shape.line, x, y) ? d : -d) - (near >= tip && near <= corner ? notch : 0);
	if (inside < -PIXEL * 2) return { inside };
	let vein = 9;
	for (const line of shape.veins) vein = Math.min(vein, nearest(line, x, y)[0]);
	const rho = Math.hypot(x, y);
	return { x, y, inside, margin: Math.max(margin - notch, 0), along, vein, rho, dust: fbm(x * 9, y * 9, seed) };
};

/**
 * The right pair of wings at a point of its cell (x 0..1.25 from the body out, y -1.25..1.25, ahead up) : the fore
 * wing over the hind one, its shade on it ; painted by `look`
 */
function wings(spec, seed, x, y) {
	const fore = inWing(spec.fore, x, y, seed);
	const over = smoothstep(-PIXEL, PIXEL, fore.inside);
	const hind = over < 1 ? inWing(spec.hind, x, y, seed + 9) : { inside: -1 };
	const alpha = Math.max(over, smoothstep(-PIXEL, PIXEL, hind.inside));
	if (alpha <= 0) return [0, 0, 0, 0];
	const paint = (w, isFore) => {
		let c = spec.look({ ...w, fore: isFore });
		// (its scales in rows across it, finer than the eye tells ; ribs standing a little, lit on one side)
		const angle = Math.atan2(w.y, w.x);
		const rows = noise(w.rho * 120, angle * 70, seed + 5) * 0.16 + noise(angle * 110, w.rho * 9, seed + 6) * 0.16;
		const rib = smoothstep(0.012, 0.003, w.vein);
		const slope = smoothstep(0.03, 0.008, w.vein) * (1 - rib);
		c = mix3(c, spec.vein ?? c.map((v) => v * 0.45), rib * (spec.ribs ?? 0.55) * smoothstep(0.02, 0.12, w.rho));
		// (long hairs at its root ; a fringe along its margin)
		const hairs = smoothstep(0.34, 0.04, w.rho + (noise(angle * 40, w.rho * 7, seed + 8) - 0.5) * 0.2);
		c = mix3(c, spec.hair, hairs * 0.75 * (0.7 + noise(angle * 60, w.rho * 12, seed + 11) * 0.5));
		c = mix3(c, mix3(spec.fringe, c, 0.35 + 0.4 * Math.round(noise(w.along * 46, 1, seed + 12))), smoothstep(0.016, 0.006, w.margin) * 0.8);
		// (each cell between two ribs swells a little)
		return c.map((v) => v * (0.8 + rows) * (1 - slope * 0.14) * mix(0.86, 1.08, smoothstep(0, 0.05, w.vein)) * mix(0.78, 1, smoothstep(0, 0.06, w.inside)));
	};
	let color = hind.inside > -PIXEL ? paint(hind, false) : null;
	if (color && fore.inside > -0.2) color = color.map((v) => v * mix(0.5, 1, smoothstep(0, 0.09, -fore.inside)));
	if (over > 0) color = color ? mix3(color, paint(fore, true), over) : paint(fore, true);
	return [...color.map((v) => clamp(v)), alpha];
}

const WINGS = {
	// Brimstone : lemon, green beneath it, its fore wing hooked at its tip, a point on its hind wing, an orange dot on each
	brimstone: {
		fore: wing({
			points: [[0, 0.03], [0.24, 0.3], [0.5, 0.55], [0.74, 0.74], [0.97, 0.82], [0.93, 0.64], [0.86, 0.44], [0.8, 0.22], [0.68, 0.06], [0.36, -0.02]],
			outer: [4, 8],
			cell: [[0.52, 0.42], [0.42, 0.14]]
		}),
		hind: wing({
			points: [[0, 0.02], [0.32, 0.12], [0.62, 0.1], [0.78, -0.06], [0.8, -0.28], [0.8, -0.5], [0.58, -0.64], [0.38, -0.78], [0.18, -0.74], [0.05, -0.42]],
			outer: [3, 8],
			cell: [[0.44, -0.12], [0.26, -0.36]]
		}),
		hair: hex('#d8d6a8'),
		fringe: hex('#a8683a'),
		ribs: 0.28,
		look: (w) => {
			let c = mix3(hex('#d9c81e'), hex('#c3c62c'), w.fore ? w.dust * 0.7 : 0.4 + w.dust * 0.6);
			c = mix3(c, hex('#a9b434'), smoothstep(0.55, 0.1, w.rho) * 0.6);
			c = mix3(c, hex('#e9da4a'), smoothstep(0.32, 0.05, w.margin) * 0.45);
			c = mix3(c, hex('#d2661a'), w.fore ? spot(w, 0.5, 0.3, 0.03) : spot(w, 0.4, -0.24, 0.034));
			return c;
		}
	},
	// Blue morpho : a metallic blue, darker at its root, a black border with white dots
	morpho: {
		fore: wing({
			points: [[0, 0.03], [0.24, 0.32], [0.52, 0.6], [0.8, 0.8], [0.98, 0.8], [0.99, 0.62], [0.92, 0.42], [0.88, 0.22], [0.76, 0.05], [0.38, -0.02]],
			outer: [3.6, 8],
			cell: [[0.5, 0.44], [0.4, 0.14]],
			scallop: 0.012
		}),
		hind: wing({
			points: [[0, 0.02], [0.34, 0.13], [0.68, 0.1], [0.86, -0.08], [0.88, -0.32], [0.76, -0.56], [0.56, -0.76], [0.34, -0.88], [0.14, -0.8], [0.03, -0.42]],
			outer: [3, 8.4],
			cell: [[0.46, -0.12], [0.28, -0.38]],
			scallop: 0.022
		}),
		hair: hex('#1c2a4e'),
		fringe: hex('#c9ccd4'),
		vein: hex('#08143c'),
		ribs: 0.6,
		look: (w) => {
			// (its shine lies in broad soft bands, never one flat blue)
			const shine = 0.5 + 0.5 * Math.sin(w.rho * 7 + w.x * 3 - w.y * 4 + w.dust * 1.6);
			let c = mix3(hex('#0b3fae'), hex('#1b7fe0'), smoothstep(0.1, 0.7, w.rho));
			c = mix3(c, hex('#4fb4f0'), shine * 0.5 * smoothstep(0.25, 0.6, w.rho));
			c = mix3(c, hex('#071a4c'), smoothstep(0.42, 0.06, w.rho) * 0.75);
			const wide = w.fore ? 0.1 + 0.14 * smoothstep(0.45, 0, w.along) : 0.09;
			const edge = smoothstep(wide + 0.035, wide - 0.015, w.margin + (w.dust - 0.5) * 0.05 - smoothstep(0.03, 0, w.vein) * 0.03);
			c = mix3(c, hex('#0a0a12'), edge);
			const row = w.along * 7;
			const across = Math.abs(row - Math.floor(row) - 0.5);
			c = mix3(c, hex('#e8ebf2'), smoothstep(0.17, 0.08, Math.hypot(across, (w.margin - 0.042) * 7)) * edge * 0.95);
			if (w.fore) c = mix3(c, hex('#e8ebf2'), smoothstep(0.16, 0.07, Math.hypot(across, (w.margin - 0.13) * 6)) * edge * smoothstep(0.4, 0.2, w.along));
			return c;
		}
	},
	// Peacock : rust red, a great eye at the tip of each wing, smoky borders, black and cream bars on its leading edge
	peacock: {
		fore: wing({
			points: [[0, 0.03], [0.22, 0.29], [0.5, 0.55], [0.76, 0.75], [0.94, 0.79], [0.97, 0.66], [0.86, 0.48], [0.85, 0.3], [0.84, 0.16], [0.7, 0.03], [0.34, -0.03]],
			outer: [4, 9],
			cell: [[0.5, 0.42], [0.4, 0.13]],
			scallop: 0.016
		}),
		hind: wing({
			points: [[0, 0.02], [0.34, 0.12], [0.66, 0.08], [0.8, -0.06], [0.82, -0.26], [0.82, -0.46], [0.64, -0.6], [0.46, -0.76], [0.22, -0.8], [0.08, -0.62], [0.03, -0.3]],
			outer: [3, 8],
			cell: [[0.42, -0.1], [0.26, -0.34]],
			scallop: 0.026
		}),
		hair: hex('#6a4630'),
		fringe: hex('#2a1c16'),
		vein: hex('#4a140e'),
		ribs: 0.5,
		look: (w) => {
			let c = mix3(hex('#9c2f16'), hex('#7c1f12'), w.dust);
			c = mix3(c, hex('#b8481e'), smoothstep(0.2, 0.5, w.rho) * (1 - w.dust) * 0.5);
			c = mix3(c, hex('#3c2c26'), smoothstep(0.12, 0.05, w.margin + (w.dust - 0.5) * 0.06) * 0.92);
			if (w.fore) {
				const lead = smoothstep(0.1, 0.06, w.y < w.x * 0.7 ? 1 : Math.abs(w.y - w.x * 1.02 - 0.05));
				c = mix3(c, hex('#120c0c'), lead * smoothstep(0.34, 0.37, w.rho) * smoothstep(0.56, 0.52, w.rho));
				c = mix3(c, hex('#d8b46a'), lead * smoothstep(0.54, 0.58, w.rho) * smoothstep(0.74, 0.7, w.rho));
				c = mix3(c, hex('#120c0c'), lead * smoothstep(0.71, 0.75, w.rho) * smoothstep(0.92, 0.86, w.rho));
				// Its eye : a cream crescent outside, a smoky violet heart, blue scales round it
				c = mix3(c, hex('#dcc07c'), spot(w, 0.79, 0.62, 0.165, 0.014));
				c = mix3(c, hex('#1a1016'), spot(w, 0.795, 0.625, 0.128, 0.02));
				c = mix3(c, hex('#6c7cc4'), spot(w, 0.84, 0.61, 0.085, 0.03) * (0.45 + noise(w.x * 90, w.y * 90, 3) * 0.6));
				c = mix3(c, hex('#6a1f18'), spot(w, 0.755, 0.64, 0.07, 0.025));
				for (const [x, y] of [[0.76, 0.38], [0.74, 0.25]]) c = mix3(c, hex('#d8d2de'), spot(w, x, y, 0.016, 0.008));
			} else {
				c = mix3(c, hex('#4a3a34'), smoothstep(0.42, 0.18, w.rho) * 0.5);
				c = mix3(c, hex('#b8a486'), spot(w, 0.6, -0.27, 0.165, 0.016));
				c = mix3(c, hex('#120c12'), spot(w, 0.6, -0.27, 0.13, 0.018));
				c = mix3(c, hex('#6f86d8'), clamp(spot(w, 0.62, -0.22, 0.055, 0.024) + spot(w, 0.59, -0.33, 0.045, 0.022)) * (0.55 + noise(w.x * 90, w.y * 90, 4) * 0.5));
			}
			return c;
		}
	},
	// Comma : a tawny orange, its margins ragged, dark brown spots and borders
	comma: {
		fore: wing({
			points: [[0, 0.03], [0.22, 0.28], [0.5, 0.54], [0.74, 0.72], [0.88, 0.74], [0.91, 0.61], [0.82, 0.49], [0.77, 0.36], [0.82, 0.24], [0.78, 0.11], [0.62, 0.02], [0.32, -0.03]],
			outer: [4, 10],
			cell: [[0.48, 0.41], [0.38, 0.13]],
			scallop: 0.022,
			waves: 6
		}),
		hind: wing({
			points: [[0, 0.02], [0.32, 0.12], [0.62, 0.08], [0.78, -0.04], [0.74, -0.18], [0.72, -0.3], [0.8, -0.46], [0.7, -0.52], [0.56, -0.54], [0.5, -0.7], [0.32, -0.74], [0.12, -0.66], [0.03, -0.32]],
			outer: [3, 10],
			cell: [[0.4, -0.1], [0.25, -0.32]],
			scallop: 0.026,
			waves: 7
		}),
		hair: hex('#8a5a2c'),
		fringe: hex('#c8a878'),
		vein: hex('#7a3c12'),
		ribs: 0.5,
		look: (w) => {
			let c = mix3(hex('#d8701a'), hex('#b9500e'), w.dust);
			c = mix3(c, hex('#e2923a'), smoothstep(0.4, 0.1, Math.abs(w.margin - 0.26)) * 0.45);
			c = mix3(c, hex('#8a4a1c'), smoothstep(0.4, 0.1, w.rho) * (w.fore ? 0.35 : 0.65));
			const spots = w.fore
				? [[0.36, 0.33, 0.045], [0.55, 0.5, 0.065], [0.5, 0.26, 0.04], [0.6, 0.14, 0.045], [0.4, 0.1, 0.042], [0.68, 0.6, 0.05]]
				: [[0.36, -0.04, 0.045], [0.5, -0.2, 0.05], [0.34, -0.3, 0.045]];
			for (const [x, y, r] of spots) c = mix3(c, hex('#2e1a10'), spot(w, x, y, r, 0.016, 1.15) * 0.94);
			c = mix3(c, hex('#5a2f16'), smoothstep(0.14, 0.03, w.margin + (w.dust - 0.5) * 0.08) * 0.92);
			const row = w.along * 6;
			c = mix3(c, hex('#dc9a48'), smoothstep(0.3, 0.14, Math.hypot(row - Math.floor(row) - 0.5, (w.margin - 0.115) * 9)) * 0.75);
			return c;
		}
	},
	// Camberwell beauty : a deep velvet maroon, a cream border flecked with dark, a row of blue spots inside it
	morio: {
		fore: wing({
			points: [[0, 0.03], [0.23, 0.3], [0.52, 0.57], [0.78, 0.76], [0.96, 0.79], [0.97, 0.66], [0.88, 0.48], [0.87, 0.3], [0.85, 0.15], [0.7, 0.03], [0.34, -0.03]],
			outer: [4, 9],
			cell: [[0.5, 0.43], [0.4, 0.13]],
			scallop: 0.018
		}),
		hind: wing({
			points: [[0, 0.02], [0.34, 0.12], [0.68, 0.08], [0.84, -0.06], [0.85, -0.28], [0.84, -0.48], [0.66, -0.62], [0.46, -0.8], [0.22, -0.84], [0.08, -0.64], [0.03, -0.3]],
			outer: [3, 8.4],
			cell: [[0.43, -0.1], [0.26, -0.35]],
			scallop: 0.026
		}),
		hair: hex('#4a2a22'),
		fringe: hex('#8a7a58'),
		vein: hex('#180a0a'),
		ribs: 0.5,
		look: (w) => {
			let c = mix3(hex('#4a1518'), hex('#2e0c10'), w.dust);
			c = mix3(c, hex('#662420'), smoothstep(0.3, 0.6, w.rho) * 0.45 * (1 - w.dust));
			const uneven = (w.dust - 0.5) * 0.05;
			c = mix3(c, hex('#0e0809'), smoothstep(0.23, 0.19, w.margin + uneven));
			const row = w.along * 8;
			c = mix3(c, hex('#4f74d6'), smoothstep(0.34, 0.16, Math.hypot(row - Math.floor(row) - 0.5, (w.margin - 0.155) * 9)) * smoothstep(0.02, 0.08, w.along));
			const border = smoothstep(0.115, 0.1, w.margin + uneven);
			const flecks = smoothstep(0.55, 0.8, noise(w.x * 70, w.y * 70, 13)) * 0.6;
			c = mix3(c, mix3(hex('#dccb92'), hex('#6e5838'), flecks), border);
			if (w.fore) for (const [x, y, r] of [[0.56, 0.56, 0.036], [0.75, 0.69, 0.034]]) c = mix3(c, hex('#d8c690'), spot(w, x, y, r, 0.014, 1.3) * (1 - border));
			return c;
		}
	},
	// A pale moth : fawn and grey, waved lines across its fore wing, a paler hind one
	moth: {
		fore: wing({
			points: [[0, 0.05], [0.24, 0.22], [0.54, 0.4], [0.86, 0.54], [1.04, 0.52], [1.02, 0.36], [0.94, 0.14], [0.8, -0.06], [0.6, -0.16], [0.26, -0.1]],
			outer: [4, 8],
			cell: [[0.54, 0.28], [0.44, 0.02]]
		}),
		hind: wing({
			points: [[0, 0], [0.32, -0.02], [0.6, -0.08], [0.72, -0.24], [0.68, -0.44], [0.52, -0.62], [0.32, -0.7], [0.14, -0.6], [0.03, -0.28]],
			outer: [2.6, 7],
			cell: [[0.36, -0.18], [0.24, -0.34]]
		}),
		hair: hex('#b8a688'),
		fringe: hex('#8a7858'),
		vein: hex('#7a684c'),
		ribs: 0.35,
		look: (w) => {
			if (!w.fore) return mix3(mix3(hex('#c4b494'), hex('#a08c6a'), smoothstep(0.4, 0.05, w.margin)), hex('#7a6648'), smoothstep(0.02, 0.008, Math.abs(w.margin - 0.17)) * 0.5);
			let c = mix3(hex('#b8a684'), hex('#8c7858'), w.dust * 0.8);
			// (two dark lines, zigzag, a pale one beside each ; a shaded band between them)
			const wave = Math.abs(((w.along * 9) % 1) - 0.5) * 0.05 + (w.dust - 0.5) * 0.05;
			const band = w.margin + wave;
			c = mix3(c, hex('#6e5a40'), smoothstep(0.24, 0.3, band) * smoothstep(0.56, 0.48, band) * 0.55);
			for (const at of [0.24, 0.56]) {
				c = mix3(c, hex('#382a1c'), smoothstep(0.022, 0.008, Math.abs(band - at)) * 0.85);
				c = mix3(c, hex('#dccfb2'), smoothstep(0.02, 0.008, Math.abs(band - at + 0.03)) * 0.6);
			}
			c = mix3(c, hex('#d8caa8'), spot(w, 0.56, 0.18, 0.05));
			c = mix3(c, hex('#4a3a28'), spot(w, 0.56, 0.18, 0.028));
			return mix3(c, hex('#5a4830'), smoothstep(0.05, 0.02, w.margin) * 0.5);
		}
	}
};

/** Glass wings : each its outline, its net of cells, as the tint it lays over what is under it */
function glassWings(spec, seed, x, y) {
	let alpha = 0;
	let color = [1, 1, 1];
	for (const shape of spec.wings) {
		const w = inWing(shape, x, y, seed);
		const cover = smoothstep(-PIXEL, PIXEL, w.inside);
		if (cover <= alpha) continue;
		alpha = cover;
		// (long cells near its leading edge and its root, small ones toward its margin)
		const fine = mix(0.75, 1.25, smoothstep(0.2, 0, w.margin));
		const net = smoothstep(0.085, 0.02, voronoi(x * spec.cells * fine, y * spec.cells * 2 * fine, seed));
		const long = smoothstep(0.0075, 0.002, w.vein);
		const lead = y > shape.middle * x ? smoothstep(0.018, 0.007, w.inside) : smoothstep(0.008, 0.002, w.inside);
		const veins = clamp(Math.max(lead, long * 0.85, net * spec.net));
		// (a play of colours on the membrane, amber at its root)
		const play = spec.membrane.map((c, i) => c * (0.95 + 0.06 * Math.sin(x * 8 + y * 13 + w.dust * 4 + i * 2.1)));
		color = mix3(play, [0.9, 0.72, 0.4], smoothstep(0.24, 0.04, w.rho) * spec.amber);
		color = mix3(color, spec.vein, veins);
		// (the dark mark by the tip of its leading edge)
		const [sx, sy] = shape.stigma;
		const lean = Math.atan2(sy, sx);
		const [u, v] = [(x - sx) * Math.cos(lean) + (y - sy) * Math.sin(lean), (y - sy) * Math.cos(lean) - (x - sx) * Math.sin(lean)];
		color = mix3(color, [0.16, 0.12, 0.1], smoothstep(1.15, 0.9, Math.max(Math.abs(u) / 0.05, Math.abs(v) / 0.017)));
	}
	return [...color, alpha];
}
const glassWing = (spec, middle, stigma) => ({ ...wing({ outer: [3, 6], cell: [[0.42, 0.06], [0.36, 0.0]], ...spec }), middle, stigma });

const GLASS = {
	dragonfly: {
		wings: [
			glassWing({ points: [[0, 0.05], [0.3, 0.125], [0.62, 0.2], [0.98, 0.262], [1.18, 0.262], [1.2, 0.205], [1, 0.115], [0.6, 0.03], [0.24, 0.0]], cell: [[0.6, 0.155], [0.5, 0.075]] }, 0.17, [1.04, 0.245]),
			glassWing({ points: [[0, 0.0], [0.3, 0.0], [0.62, -0.02], [0.94, -0.075], [1.12, -0.14], [1.1, -0.2], [0.86, -0.25], [0.5, -0.275], [0.22, -0.23], [0.05, -0.1]], outer: [3, 7], cell: [[0.55, -0.06], [0.42, -0.15]] }, -0.12, [0.98, -0.11])
		],
		membrane: [0.93, 0.96, 0.97],
		vein: [0.3, 0.28, 0.25],
		cells: 19,
		net: 0.55,
		amber: 0.55
	},
	// A damselfly's : narrow, stalked at the root, both pairs alike
	damselfly: {
		wings: [
			glassWing({ points: [[0, 0.02], [0.26, 0.09], [0.6, 0.2], [0.92, 0.29], [1.08, 0.31], [1.09, 0.262], [0.9, 0.17], [0.56, 0.075], [0.26, 0.04]], cell: [[0.5, 0.14], [0.46, 0.09]] }, 0.24, [0.95, 0.28]),
			glassWing({ points: [[0, -0.01], [0.26, -0.01], [0.6, -0.02], [0.9, -0.05], [1.05, -0.09], [1.03, -0.135], [0.82, -0.17], [0.52, -0.14], [0.26, -0.06]], cell: [[0.5, -0.045], [0.45, -0.09]] }, -0.09, [0.93, -0.075])
		],
		membrane: [0.95, 0.965, 0.98],
		vein: [0.26, 0.25, 0.26],
		cells: 22,
		net: 0.3,
		amber: 0.1
	}
};

// ---- Bodies (in their own sizes : the quads they are drawn on, in wingspans) ----

/** An ellipse : how far inside it (1 at its middle, 0 on its edge) */
const ellipse = (x, y, cx, cy, rx, ry) => 1 - Math.hypot((x - cx) / rx, (y - cy) / ry);
/** A thread through its points, narrowing from `wide` to `thin` ; 1 on it */
const thread = (x, y, line, wide, thin = wide) => {
	const [d, at] = nearest(line, x, y);
	const width = mix(wide, thin, at / line[line.length - 1][2]);
	return smoothstep(width + 0.0025, width - 0.0015, d);
};
/** Round : lit along its middle, dark at its sides, a soft gleam ; furred */
const rounded = (color, inside, fur, x, y, seed, gleam = 0) => {
	const hairs = 1 + (noise(x * 420, y * 60, seed) - 0.5) * 0.9 * fur;
	const high = smoothstep(0.55, 1, inside) * gleam;
	return color.map((v) => v * mix(0.32, 1.2, smoothstep(0, 0.8, inside)) * hairs + high);
};
/** Its hairs stand out of its edge : how much farther it reaches there */
const shaggy = (x, y, cx, cy, much, seed) => {
	const angle = Math.atan2(y - cy, x - cx);
	return (noise(angle * 44 + 90, Math.hypot(x - cx, y - cy) * 30, seed) - 0.45) * much;
};
/** What is laid one thing over another */
const layers = () => {
	let c = [0, 0, 0];
	let alpha = 0;
	return {
		over: (color, cover) => {
			const k = clamp(cover);
			c = alpha ? mix3(c, color, k) : color;
			alpha = Math.max(alpha, k);
		},
		done: () => [...c, alpha]
	};
};
/** Along an abdomen from its front (`from`) to its end, `count` segments : where in it, which one, its joints */
const segments = (y, from, to, count) => {
	const t = clamp((from - y) / (from - to));
	const s = t * count;
	return { t, local: s - Math.floor(s), joint: smoothstep(0.1, 0.02, Math.abs(s - Math.round(s))) };
};
/** An insect's great eye : its facets' depth, a dark false pupil, a window of sky in it */
const faceted = (over, x, y, cx, cy, rx, ry, low, high) => {
	const eye = ellipse(x, y, cx, cy, rx, ry);
	const c = mix3(low, high, smoothstep(cy - ry, cy + ry * 0.7, y));
	over(rounded(mix3(c, c.map((v) => v * 0.25), smoothstep(0.55, 0.2, Math.hypot((x - cx) / rx, (y - cy + ry * 0.25) / ry)) * 0.7), eye, 0, x, y, 7), smoothstep(0, 0.14, eye));
	over([0.88, 0.95, 0.98], smoothstep(0.3, 0.12, Math.hypot((x - cx + Math.sign(cx) * rx * -0.25) / rx, (y - cy - ry * 0.42) / ry)) * 0.75);
};

const FEELERS = [-1, 1].map((side) => curve([[side * 0.006, 0.13], [side * 0.022, 0.18], [side * 0.052, 0.25], [side * 0.078, 0.302]]));
const COMBS = [-1, 1].map((side) => curve([[side * 0.012, 0.165], [side * 0.05, 0.195], [side * 0.08, 0.235], [side * 0.095, 0.27]]));

const BODIES = {
	// A butterfly's : a small head, its long clubbed antennae, a shaggy thorax, a slender abdomen in rings
	butterfly: {
		size: [0.24, 0.64],
		paint: (x, y) => {
			const { over, done } = layers();
			FEELERS.forEach((line, k) => {
				over(hex('#211913'), thread(x, y, line, 0.0036, 0.0026));
				over(hex('#17100c'), smoothstep(0, 0.4, ellipse(x, y, (k * 2 - 1) * 0.0775, 0.3, 0.0072, 0.0135)));
				over(hex('#b98a4a'), smoothstep(0.2, 0.6, ellipse(x, y, (k * 2 - 1) * 0.079, 0.309, 0.005, 0.004)));
			});
			const { t, joint } = segments(y, 0.02, -0.235, 7);
			const abdomen = ellipse(x, y, 0, -0.1, 0.026 * (1.06 - t * 0.25), 0.135) + shaggy(x, y, 0, -0.1, 0.1, 2);
			let brown = mix3(hex('#4a3726'), hex('#2c2018'), smoothstep(0.1, 0.9, t));
			brown = mix3(brown, hex('#a08660'), joint * 0.55);
			over(rounded(brown, abdomen, 0.9, x, y, 3), smoothstep(0, 0.14, abdomen));
			const thorax = ellipse(x, y, 0, 0.048, 0.044, 0.078) + shaggy(x, y, 0, 0.048, 0.17, 5);
			// (long fawn hairs, parted along its back)
			const fawn = mix3(hex('#7a6040'), hex('#4a3826'), smoothstep(0.012, 0, Math.abs(x)) * 0.8 + noise(x * 300, y * 40, 6) * 0.4);
			over(rounded(fawn, thorax, 1.3, x, y, 5), smoothstep(0, 0.16, thorax));
			const head = ellipse(x, y, 0, 0.128, 0.022, 0.021) + shaggy(x, y, 0, 0.128, 0.2, 7);
			over(rounded(hex('#5a4630'), head, 1, x, y, 7), smoothstep(0, 0.18, head));
			for (const side of [-1, 1]) {
				const eye = ellipse(x, y, side * 0.0185, 0.133, 0.0095, 0.012);
				over(rounded(hex('#1c1210'), eye, 0, x, y, 9, 0.16), smoothstep(0, 0.25, eye));
			}
			return done();
		}
	},
	// A dragonfly's (an emperor) : two great eyes that meet, a green thorax, a long sky-blue abdomen, its dark uneven keel
	dragonfly: {
		size: [0.2, 0.98],
		paint: (x, y) => {
			const { over, done } = layers();
			for (const side of [-1, 1]) over(hex('#1a1c20'), smoothstep(0, 0.3, ellipse(x, y, side * 0.0085, -0.468, 0.0055, 0.02)));
			const { t, local, joint } = segments(y, 0.27, -0.455, 9);
			// (swollen at its start, waisted, then even, a little wider to its end)
			const width = 0.0165 + 0.009 * smoothstep(0.13, 0, t) - 0.004 * Math.exp(-(((t - 0.2) / 0.07) ** 2)) + 0.0035 * smoothstep(0.6, 0.85, t) - 0.004 * smoothstep(0.93, 1, t);
			const abdomen = y < 0.285 && y > -0.458 ? 1 - Math.abs(x) / width : -1;
			let blue = mix3(hex('#3f97d6'), hex('#2b6fb4'), smoothstep(0.55, 1, t) + (noise(x * 200, y * 30, 8) - 0.5) * 0.3);
			const keel = (0.16 + 0.3 * smoothstep(0.5, 1, local) + 0.12 * smoothstep(0.18, 0, local)) * width;
			blue = mix3(blue, hex('#101418'), smoothstep(keel + 0.002, keel - 0.0015, Math.abs(x)) * 0.92);
			blue = mix3(blue, hex('#121a22'), joint * 0.75);
			over(rounded(blue, abdomen, 0, x, y, 3, 0.07), smoothstep(0, 0.22, abdomen) * smoothstep(-0.462, -0.45, y));
			const thorax = ellipse(x, y, 0, 0.33, 0.045, 0.085) + shaggy(x, y, 0, 0.33, 0.08, 4);
			let green = mix3(hex('#6f9a3c'), hex('#4c7a34'), noise(x * 60, y * 60, 6));
			// (its sutures : dark seams aslant from the middle)
			const seam = Math.abs(Math.abs(x) - 0.018 - (y - 0.33) * 0.12);
			green = mix3(green, hex('#26331a'), Math.max(smoothstep(0.004, 0.001, seam) * 0.75, smoothstep(0.0045, 0.0015, Math.abs(x)) * 0.8));
			green = mix3(green, hex('#3b86b8'), smoothstep(0.285, 0.262, y) * 0.8);
			over(rounded(green, thorax, 0.35, x, y, 5, 0.05), smoothstep(0, 0.14, thorax));
			over(hex('#b9b04a'), smoothstep(0, 0.35, ellipse(x, y, 0, 0.462, 0.019, 0.013)));
			for (const side of [-1, 1]) faceted(over, x, y, side * 0.0235, 0.435, 0.0275, 0.03, hex('#6f9a4a'), hex('#2f6fae'));
			return done();
		}
	},
	// A darter's (pale, tinted by its kind) : great eyes, a furred stout thorax, a broad flat abdomen, its segments and
	// its dark keel
	darter: {
		size: [0.26, 0.9],
		paint: (x, y) => {
			const { over, done } = layers();
			const { t, local, joint } = segments(y, 0.2, -0.42, 8);
			const width = 0.024 + 0.021 * Math.sin(Math.PI * Math.min(1, t * 1.1)) ** 0.7 - 0.016 * smoothstep(0.72, 1, t);
			const abdomen = y < 0.21 && y > -0.42 ? 1 - Math.abs(x) / width : -1;
			let pale = mix3([0.9, 0.9, 0.9], [0.66, 0.66, 0.66], (noise(x * 120, y * 50, 8) - 0.3) * 0.8);
			pale = mix3(pale, [0.32, 0.32, 0.32], joint * 0.7);
			const keel = (0.05 + 0.13 * local) * width * 2;
			pale = mix3(pale, [0.08, 0.07, 0.06], smoothstep(keel + 0.003, keel - 0.002, Math.abs(x)) * 0.8);
			pale = mix3(pale, [0.1, 0.08, 0.06], smoothstep(0.86, 0.97, t));
			over(rounded(pale, abdomen, 0, x, y, 3, 0.06), smoothstep(0, 0.18, abdomen) * smoothstep(-0.425, -0.41, y));
			const thorax = ellipse(x, y, 0, 0.27, 0.052, 0.084) + shaggy(x, y, 0, 0.27, 0.12, 4);
			const olive = mix3([0.4, 0.33, 0.22], [0.56, 0.5, 0.38], smoothstep(0.012, 0.03, Math.abs(x)));
			over(rounded(olive, thorax, 1, x, y, 5), smoothstep(0, 0.14, thorax));
			for (const side of [-1, 1]) faceted(over, x, y, side * 0.0265, 0.374, 0.031, 0.031, [0.34, 0.26, 0.16], [0.26, 0.13, 0.08]);
			return done();
		}
	},
	// A damselfly's (pale, tinted by its kind) : eyes set apart, a slender thorax, a thread of an abdomen ringed black
	damsel: {
		size: [0.14, 1],
		paint: (x, y) => {
			const { over, done } = layers();
			const { t, local } = segments(y, 0.31, -0.48, 10);
			const width = 0.0082 + 0.0016 * smoothstep(0.88, 0.97, t) + 0.0012 * smoothstep(0.86, 1, Math.abs(local * 2 - 1));
			const abdomen = y < 0.31 && y > -0.48 ? 1 - Math.abs(x) / width : -1;
			let pale = mix3([0.9, 0.9, 0.9], [0.05, 0.05, 0.06], smoothstep(0.56, 0.62, local) * smoothstep(1, 0.93, local));
			pale = mix3(pale, [0.05, 0.05, 0.06], smoothstep(0.4, 0.15, Math.abs(x) / width) * smoothstep(0.25, 0.6, local) * 0.9);
			over(rounded(pale, abdomen, 0, x, y, 3, 0.06), smoothstep(0, 0.25, abdomen));
			const thorax = ellipse(x, y, 0, 0.352, 0.0235, 0.058);
			let chest = [0.84, 0.84, 0.84];
			chest = mix3(chest, [0.05, 0.05, 0.06], Math.max(smoothstep(0.0075, 0.005, Math.abs(x)), smoothstep(0.0028, 0.001, Math.abs(Math.abs(x) - 0.0165)) * 0.85));
			over(rounded(chest, thorax, 0.3, x, y, 5, 0.06), smoothstep(0, 0.14, thorax));
			const head = ellipse(x, y, 0, 0.418, 0.031, 0.0145);
			over(rounded([0.12, 0.12, 0.13], head, 0, x, y, 7), smoothstep(0, 0.2, head));
			for (const side of [-1, 1]) {
				over([0.86, 0.86, 0.86], smoothstep(0, 0.4, ellipse(x, y, side * 0.013, 0.415, 0.005, 0.005)));
				faceted(over, x, y, side * 0.031, 0.421, 0.0145, 0.0165, [0.82, 0.82, 0.82], [0.4, 0.4, 0.42]);
			}
			return done();
		}
	},
	// A moth's : stout, woolly, fawn ; feathered antennae
	moth: {
		size: [0.28, 0.56],
		paint: (x, y) => {
			const { over, done } = layers();
			for (const line of COMBS) {
				const [d, at] = nearest(line, x, y);
				const teeth = 0.5 + 0.5 * Math.cos(at * 40);
				over(hex('#6a5438'), smoothstep(0.003, 0, d - 0.013 * teeth * (1 - at / 3.4)));
				over(hex('#4a3a26'), thread(x, y, line, 0.004, 0.0025));
			}
			const { joint } = segments(y, 0.04, -0.24, 7);
			const abdomen = ellipse(x, y, 0, -0.085, 0.048 * (1 + clamp((y + 0.08) / 0.15) * 0.2), 0.165) + shaggy(x, y, 0, -0.085, 0.14, 3);
			over(rounded(mix3(hex('#a8946e'), hex('#75603f'), joint * 0.8), abdomen, 1.2, x, y, 3), smoothstep(0, 0.14, abdomen));
			const thorax = ellipse(x, y, 0, 0.075, 0.066, 0.085) + shaggy(x, y, 0, 0.075, 0.18, 5);
			const collar = smoothstep(0.012, 0.004, Math.abs(y - 0.118 + Math.abs(x) * 0.35));
			over(rounded(mix3(hex('#bfac86'), hex('#5e4a30'), collar * 0.7 + smoothstep(0.012, 0, Math.abs(x)) * 0.35), thorax, 1.5, x, y, 5), smoothstep(0, 0.14, thorax));
			const head = ellipse(x, y, 0, 0.158, 0.034, 0.028) + shaggy(x, y, 0, 0.158, 0.12, 7);
			over(rounded(hex('#a08a64'), head, 1.2, x, y, 7), smoothstep(0, 0.16, head));
			for (const side of [-1, 1]) {
				const eye = ellipse(x, y, side * 0.027, 0.166, 0.0085, 0.01);
				over(rounded(hex('#1c140f'), eye, 0, x, y, 9, 0.12), smoothstep(0, 0.3, eye));
			}
			return done();
		}
	}
};

// ---- Ladybirds (its shell an oval, its head up ; its legs and its antennae out of it, to the edge of the cell) ----

/** How much of its cell its shell takes : the ladybird's mesh in Fauna.ts is as much larger */
const SHELL = 0.84;
const LEGS = [
	[[0.6, 0.42], [0.82, 0.56], [0.94, 0.74]],
	[[0.78, 0.02], [1.0, 0.02], [1.13, -0.12]],
	[[0.62, -0.5], [0.84, -0.64], [0.92, -0.84]]
].map((points) => curve(points));
const HORNS = curve([[0.1, 0.92], [0.19, 1.03], [0.31, 1.06]]);

function ladybird(look, u, v) {
	const [x, y] = [u / SHELL, v / SHELL];
	const ax = Math.abs(x);
	const { over, done } = layers();
	const dark = hex('#0d0a0a');
	for (const line of LEGS) over(dark, thread(ax, y, line, 0.038, 0.019) * smoothstep(0, 0.02, ax));
	over(hex('#4a3018'), thread(ax, y, HORNS, 0.022, 0.03));
	const uneven = (noise(x * 9, y * 9, 21) - 0.5) * 0.05;
	const dot = (cx, cy, r) => smoothstep(r + 0.018, r - 0.018, Math.hypot(ax - cx, y - cy) + uneven * 0.7);
	// Its head, its eyes, two pale marks between them
	const head = ellipse(x, y, 0, 0.84, 0.25, 0.15);
	over(rounded(dark, head, 0, x, y, 1, 0.05), smoothstep(0, 0.12, head));
	over(hex('#d9cfb8'), smoothstep(0, 0.4, ellipse(ax, y, 0.1, 0.88, 0.045, 0.035)) * 0.9);
	// Its pronotum, narrower than its shell
	const shield = ellipse(x, y, 0, 0.6, 0.56, 0.26);
	let plate = look.pronotum;
	for (const [cx, cy, r] of look.marks) plate = mix3(plate, look.mark, dot(cx, cy, r));
	over(rounded(plate, shield, 0, x, y, 2).map((c, i) => c + [0.1, 0.12, 0.15][i] * smoothstep(0.2, 0, Math.hypot((x + 0.16) / 1.6, y - 0.68)) * 0.8), smoothstep(0, 0.05, shield));
	// Its wing cases : round, deeper toward their rim, their colour glowing where the light goes through
	const shell = 1 - Math.hypot(x / 0.84, (y + 0.17) / (y > -0.17 ? 0.76 : 0.79));
	const deep = look.shell.map((c, i) => c * [0.42, 0.26, 0.24][i]);
	let c = mix3(deep, look.shell, smoothstep(0, 0.42, shell));
	c = mix3(c, look.glow, smoothstep(0.75, 0.15, Math.hypot(x - 0.25, y + 0.5)) * 0.4);
	c = c.map((value) => value * (0.93 + noise(x * 60, y * 60, 23) * 0.14));
	if (look.patches) for (const [cx, cy, r] of look.patches) c = mix3(c, look.patch, dot(cx, cy, r));
	let ink = 0;
	for (const [cx, cy, r] of look.spots) ink = Math.max(ink, dot(cx, cy, r));
	c = mix3(c, look.ink, ink * 0.96);
	// (the pale marks on each side of the small plate its seam starts from)
	if (look.nape) c = mix3(c, hex('#e6d2b4'), smoothstep(0.02, -0.02, Math.hypot((ax - 0.13) / 1.5, y - 0.47) - 0.06) * 0.85);
	const seam = 0.012 + 0.05 * smoothstep(0.38, 0.56, y);
	c = mix3(c, look.ink, smoothstep(seam + 0.012, seam - 0.006, ax) * 0.85);
	c = c.map((value) => value * mix(0.5, 1, smoothstep(0, 0.2, shell)));
	// (varnished : the sky in it as a soft window, a rim of light on the far side)
	const window = smoothstep(1, 0.35, Math.hypot((x + 0.3) / 0.27, (y - 0.12 - x * 0.35) / 0.2)) * 0.16;
	const rim = smoothstep(0.05, 0.1, shell) * smoothstep(0.24, 0.12, shell) * smoothstep(-0.1, 0.7, x * 0.7 - y * 0.7) * 0.16;
	c = c.map((value, i) => value + (window + rim) * [0.82, 0.92, 1][i]);
	over(c, smoothstep(0, 0.035, shell));
	return done();
}

const LADYBIRDS = {
	// The seven-spot : red, three spots a side and one across the seam
	seven: {
		shell: hex('#b81a0e'),
		glow: hex('#e2431a'),
		ink: hex('#0f0b0b'),
		spots: [[0, 0.33, 0.115], [0.36, 0.1, 0.12], [0.55, -0.26, 0.115], [0.25, -0.52, 0.12]],
		nape: true,
		pronotum: hex('#0f0b0b'),
		mark: hex('#e6dcc6'),
		marks: [[0.42, 0.68, 0.115]]
	},
	// The harlequin, its common form : orange, nineteen spots, a pale pronotum with a black M
	harlequin: {
		shell: hex('#cf6212'),
		glow: hex('#ee9a34'),
		ink: hex('#120d0c'),
		spots: [[0, 0.35, 0.065], [0.2, 0.26, 0.065], [0.47, 0.2, 0.068], [0.29, 0.02, 0.075], [0.62, -0.06, 0.066], [0.15, -0.23, 0.072], [0.45, -0.3, 0.078], [0.67, -0.38, 0.05], [0.26, -0.56, 0.068], [0.49, -0.64, 0.056]],
		pronotum: hex('#ddd2ba'),
		mark: hex('#120d0c'),
		marks: [[0, 0.56, 0.08], [0.12, 0.66, 0.075], [0.24, 0.58, 0.07], [0.14, 0.76, 0.05]]
	},
	// The harlequin, its dark form : black, two red spots a side
	dark: {
		shell: hex('#1a1210'),
		glow: hex('#3a2018'),
		ink: hex('#0e0a0a'),
		patch: hex('#c62c12'),
		patches: [[0.4, 0.06, 0.2], [0.29, -0.48, 0.125]],
		spots: [],
		pronotum: hex('#120d0c'),
		mark: hex('#ddd2ba'),
		marks: [[0.44, 0.66, 0.12]]
	}
};

// ---- Bake ----

const body = (spec) => (u, v) => spec.paint((u * spec.size[0]) / 2, (v * spec.size[1]) / 2);
const pair = (spec, seed) => (u, v) => wings(spec, seed, ((u + 1) / 2) * 1.25, v * 1.25);
const glass = (spec, seed) => (u, v) => glassWings(spec, seed, ((u + 1) / 2) * 1.25, v * 1.25);

/** (u, v : -1..1 across and up the cell) */
const CELLS = [
	pair(WINGS.brimstone, 1),
	pair(WINGS.morpho, 2),
	pair(WINGS.peacock, 3),
	pair(WINGS.comma, 4),
	pair(WINGS.moth, 5),
	glass(GLASS.dragonfly, 6),
	pair(WINGS.morio, 7),
	glass(GLASS.damselfly, 8),
	body(BODIES.butterfly),
	body(BODIES.dragonfly),
	body(BODIES.darter),
	body(BODIES.moth),
	(u, v) => ladybird(LADYBIRDS.seven, u, v),
	(u, v) => ladybird(LADYBIRDS.harlequin, u, v),
	(u, v) => ladybird(LADYBIRDS.dark, u, v),
	body(BODIES.damsel)
];

const pixels = new Uint8Array(SIZE * SIZE * 4);
CELLS.forEach((paint, index) => {
	if (!paint) return;
	const cx = (index % 4) * CELL;
	const cy = Math.floor(index / 4) * CELL;
	const sum = [0, 0, 0];
	let weight = 0;
	for (let j = 0; j < CELL; j++) {
		const v = 1 - ((j + 0.5) / CELL) * 2;
		for (let i = 0; i < CELL; i++) {
			const u = ((i + 0.5) / CELL) * 2 - 1;
			const [r, g, b, a] = paint(u, v);
			const o = ((cy + j) * SIZE + cx + i) * 4;
			pixels[o] = Math.round(clamp(r) * 255);
			pixels[o + 1] = Math.round(clamp(g) * 255);
			pixels[o + 2] = Math.round(clamp(b) * 255);
			pixels[o + 3] = Math.round(clamp(a) * 255);
			sum[0] += clamp(r) * a;
			sum[1] += clamp(g) * a;
			sum[2] += clamp(b) * a;
			weight += a;
		}
	}
	// (its average colour under the transparent texels : no dark halo once filtered)
	const average = sum.map((value) => Math.round((value / Math.max(weight, 1)) * 255));
	for (let j = 0; j < CELL; j++) {
		for (let i = 0; i < CELL; i++) {
			const o = ((cy + j) * SIZE + cx + i) * 4;
			const a = pixels[o + 3] / 255;
			for (let k = 0; k < 3; k++) pixels[o + k] = Math.round(pixels[o + k] * a + average[k] * (1 - a));
		}
	}
});

const raw = { raw: { width: SIZE, height: SIZE, channels: 4 } };
if (PREVIEW) {
	await sharp(pixels, raw).flatten({ background: '#e9e4d8' }).resize(1200).png().toFile(process.argv[process.argv.indexOf('--preview') + 1]);
} else {
	await sharp(pixels, raw).webp({ quality: 92, alphaQuality: 100 }).toFile(`${OUT}/insects.webp`);
}
console.log('[insects] done');
