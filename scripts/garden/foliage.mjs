/**
 * Bakes the foliage atlas of the garden : what the air carries, a soft botany painted at 4K.
 * A grid of 4 × 4 cells, each one sheet seen from above, its base (or stem) at the bottom of the cell :
 * - row 0 : three cherry petals (powder pink), a rose petal (peach) ;
 * - row 1 : a rose petal (coral), a poppy petal (soft red, its dark base), a cosmos, a daisy ;
 * - row 2 : two ginkgo fans (soft yellow), two olive leaves (sage, silvery) ;
 * - row 3 : two eucalyptus leaves (blue-green, waxy), forget-me-nots, a samara.
 * The order of the cells is ATLAS in src/garden/world/Air.ts.
 *
 * Writes, in public/assets/garden :
 * - foliage.webp (4096) and foliage-2k.webp : the colour (sRGB) and the outline (alpha) ;
 * - foliage-detail.webp (2048) : R the veins' relief, G how thin the sheet is (the light through it), B a gloss.
 *
 * Usage : node scripts/garden/foliage.mjs
 */

import { sharp, OUT, hash2, valueNoise, clamp, mix, smoothstep } from './lib.mjs';
import { weather } from './weather.mjs';

const SIZE = 4096;
const GRID = 4;
const CELL = SIZE / GRID;
const DETAIL = 2048;

const fbm = (x, y, seed, octaves = 4) => {
	let total = 0;
	let amplitude = 0.5;
	let frequency = 1;
	for (let i = 0; i < octaves; i++) {
		total += valueNoise(x * frequency, y * frequency, seed + i * 17) * amplitude;
		frequency *= 2.03;
		amplitude *= 0.5;
	}
	return total / (1 - 0.5 ** octaves);
};

/** Distance to the nearest cell edge of a jittered grid (a vein network), and to the nearest cell's point */
const voronoi = (x, y, seed) => {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	let first = 9;
	let second = 9;
	for (let j = -1; j <= 1; j++) {
		for (let i = -1; i <= 1; i++) {
			const px = ix + i + hash2(ix + i, iy + j, seed);
			const py = iy + j + hash2(ix + i, iy + j, seed + 1);
			const d = Math.hypot(x - px, y - py);
			if (d < first) {
				second = first;
				first = d;
			} else if (d < second) second = d;
		}
	}
	return { edge: second - first, point: first };
};
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const step = (edge, v) => (v < edge ? 0 : 1);

// ---- Leaves ----

/**
 * The half width of a leaf along its length (t, 0 at its stem to 1 at its tip), in units of its length, and how far
 * apart its side veins are (for the teeth at their ends)
 */
const SHAPES = {
	olive: {
		width: (t) => 0.12 * Math.sin(Math.PI * t) ** 0.75 * (1 - 0.1 * t) + 0.004,
		teeth: () => 1,
		veins: 11,
		slope: 1.3,
		bend: 0.4
	},
	eucalyptus: {
		width: (t) => 0.47 * Math.sin(Math.PI * t ** 0.9) ** 0.62 * (1 - 0.08 * t),
		teeth: () => 1,
		veins: 6,
		slope: 0.55,
		bend: 0.3
	},
	beech: {
		width: (t) => 0.31 * Math.sin(Math.PI * t) ** 0.85 * (1 - 0.18 * t) + 0.02 * Math.sin(Math.PI * t),
		teeth: (t) => 1 + 0.035 * (0.5 + 0.5 * Math.cos(t * Math.PI * 2 * 9)) * Math.sin(Math.PI * t),
		veins: 9,
		slope: 0.9,
		bend: 0.6
	},
	oak: {
		width: (t) => 0.27 * Math.sin(Math.PI * t ** 0.85) ** 0.6 * (1 - 0.1 * t),
		teeth: (t) => {
			const lobes = Math.abs(Math.sin(t * Math.PI * 4.6 + 0.35));
			return (0.5 + 0.5 * lobes ** 0.55) * (t < 0.08 ? smoothstep(0, 0.08, t) * 0.6 + 0.4 : 1);
		},
		veins: 4.6,
		slope: 0.55,
		bend: 0.25
	},
	birch: {
		width: (t) => 0.36 * t ** 0.45 * (1 - t) ** 0.95 * 1.45,
		teeth: (t) => {
			const big = 0.5 + 0.5 * Math.cos(t * Math.PI * 2 * 7);
			const small = 0.5 + 0.5 * Math.cos(t * Math.PI * 2 * 21);
			return 1 + (0.045 * big + 0.02 * small) * smoothstep(0.05, 0.3, t) * smoothstep(1, 0.8, t);
		},
		veins: 7,
		slope: 0.75,
		bend: 0.4
	}
};

/** Colours (sRGB, 0..1) : the body, the blotches, the dry rim, the veins */
const LEAF_LOOKS = {
	olive: [
		{ body: [0.5, 0.57, 0.42], blotch: [0.64, 0.68, 0.58], rim: [0.4, 0.42, 0.3], vein: 1.1 },
		{ body: [0.56, 0.6, 0.46], blotch: [0.7, 0.72, 0.62], rim: [0.44, 0.44, 0.32], vein: 1.08 }
	],
	eucalyptus: [
		{ body: [0.5, 0.63, 0.6], blotch: [0.62, 0.7, 0.68], rim: [0.42, 0.48, 0.42], vein: 1.1 },
		{ body: [0.56, 0.66, 0.6], blotch: [0.68, 0.73, 0.68], rim: [0.5, 0.5, 0.4], vein: 1.1 }
	],
	beech: [
		{ body: [0.86, 0.56, 0.13], blotch: [0.68, 0.3, 0.07], rim: [0.42, 0.2, 0.07], vein: 1.18 },
		{ body: [0.72, 0.31, 0.08], blotch: [0.5, 0.17, 0.05], rim: [0.33, 0.14, 0.05], vein: 1.22 },
		{ body: [0.5, 0.29, 0.12], blotch: [0.36, 0.19, 0.08], rim: [0.25, 0.13, 0.06], vein: 1.15 },
		{ body: [0.62, 0.62, 0.2], blotch: [0.8, 0.6, 0.15], rim: [0.5, 0.33, 0.1], vein: 1.12 }
	],
	oak: [
		{ body: [0.6, 0.3, 0.1], blotch: [0.45, 0.2, 0.08], rim: [0.3, 0.15, 0.06], vein: 1.2 },
		{ body: [0.66, 0.48, 0.22], blotch: [0.5, 0.33, 0.14], rim: [0.36, 0.22, 0.1], vein: 1.15 },
		{ body: [0.42, 0.24, 0.1], blotch: [0.3, 0.16, 0.07], rim: [0.22, 0.12, 0.05], vein: 1.18 },
		{ body: [0.42, 0.45, 0.15], blotch: [0.6, 0.48, 0.16], rim: [0.38, 0.26, 0.1], vein: 1.12 }
	],
	birch: [
		{ body: [0.96, 0.78, 0.2], blotch: [0.88, 0.62, 0.14], rim: [0.6, 0.38, 0.1], vein: 1.1 },
		{ body: [0.9, 0.8, 0.28], blotch: [0.75, 0.7, 0.22], rim: [0.55, 0.42, 0.14], vein: 1.1 },
		{ body: [0.84, 0.56, 0.14], blotch: [0.7, 0.4, 0.1], rim: [0.45, 0.26, 0.08], vein: 1.15 },
		{ body: [0.66, 0.7, 0.22], blotch: [0.85, 0.75, 0.2], rim: [0.5, 0.42, 0.14], vein: 1.1 }
	]
};

/**
 * Paints one leaf at a point of its cell (x across, -1..1 ; y along, -1 at the bottom of the cell to 1 at its top) :
 * [r, g, b, alpha, relief, thin, gloss]
 */
function leaf(shapeName, look, seed, x, y, pixel) {
	const shape = SHAPES[shapeName];
	// The blade from y0 (its stem's end) to y1 (its tip), a little asymmetric
	const y0 = -0.78;
	const y1 = 0.94;
	const t = (y - y0) / (y1 - y0);
	const lean = 0.035 * Math.sin(t * Math.PI) * (hash2(seed, 3, 9) - 0.5) * 2;
	const sx = x - lean;
	const ax = Math.abs(sx);
	const side = sx < 0 ? 0 : 1;

	// The petiole : a thin stalk below the blade
	const stalkWidth = 0.014 * (1 - clamp((y + 1) / 0.3) * 0.3);
	const stalk = y < y0 + 0.02 && y > -0.97 ? smoothstep(stalkWidth + pixel, stalkWidth - pixel, Math.abs(x)) : 0;

	let alpha = stalk;
	let relief = stalk * 0.8;
	let color = mix3(look.rim, look.blotch, 0.5);
	let thin = 0.2;
	let gloss = 0.3;

	if (t > 0 && t < 1) {
		const asym = 1 + (side ? 0.04 : -0.04) * Math.sin(t * Math.PI);
		const ragged = 1 + (fbm(t * 9, side * 7.3, seed + 5, 3) - 0.5) * 0.06;
		const half = shape.width(t) * shape.teeth(t) * asym * ragged;
		const inside = (half - ax) / Math.max(half, 1e-4);
		const edgeDistance = half - ax;
		const blade = smoothstep(-pixel, pixel, edgeDistance);
		alpha = Math.max(alpha, blade);

		// The colour : the body, blotched ; drier toward the rim and the tip ; a few spots
		const n = fbm(x * 3.2 + seed, y * 3.2, seed, 5);
		const fine = fbm(x * 22 + seed, y * 22, seed + 3, 3);
		color = mix3(look.body, look.blotch, smoothstep(0.38, 0.75, n));
		const dry = smoothstep(0.22, 0, inside + (fine - 0.5) * 0.18) * 0.85 + smoothstep(0.82, 1, t) * 0.3;
		color = mix3(color, look.rim, clamp(dry));
		const { point } = voronoi(x * 26 + seed, y * 26, seed + 11);
		const spots =
			smoothstep(0.16, 0.08, point) * step(0.82, hash2(Math.floor(x * 26 + seed), Math.floor(y * 26), seed));
		color = mix3(color, look.rim, spots * 0.7);
		// A paler midrib side, a little sheen of the upper face
		color = color.map((c) => c * (0.92 + fine * 0.16));

		// The veins : the midrib, the side veins curving to the edge, a fine network between them
		const midWidth = 0.012 * (1.3 - t) + 0.002;
		const midrib = smoothstep(midWidth + pixel, midWidth - pixel * 0.5, ax) * smoothstep(1, 0.9, t);
		const along = y - shape.slope * ax - shape.bend * ax * ax;
		const spacing = (y1 - y0) / shape.veins;
		const phase = (along - y0) / spacing + (side ? 0.5 : 0) * 0.35;
		const nearest = Math.abs(phase - Math.round(phase)) * spacing * Math.cos(Math.atan(shape.slope));
		const sideWidth = 0.006 * (1 - ax / Math.max(half, 1e-3)) + 0.0015;
		const sideVeins =
			smoothstep(sideWidth + pixel, sideWidth - pixel * 0.5, nearest) *
			smoothstep(0.98, 0.7, ax / Math.max(half, 1e-3)) *
			smoothstep(0.02, 0.1, t) *
			smoothstep(1, 0.85, t);
		const { edge } = voronoi(x * 38 + seed, y * 38, seed + 7);
		const network = smoothstep(0.07, 0.02, edge) * 0.35 * smoothstep(0.95, 0.6, ax / Math.max(half, 1e-3));
		const veins = Math.max(midrib, sideVeins * 0.85, network);
		color = color.map((c) => Math.min(1, c * mix(1, look.vein, veins)));

		relief = Math.max(relief, midrib, sideVeins * 0.75, network * 0.5) * blade;
		thin = blade * (1 - Math.max(midrib, sideVeins * 0.6) * 0.7) * (1 - dry * 0.35);
		gloss = 0.35 + fine * 0.3 - dry * 0.2;
		if (stalk > 0 && blade < 1) color = mix3(look.rim, color, blade);
	} else if (stalk > 0) {
		color = mix3(look.rim, look.blotch, 0.4);
	}

	return [color[0], color[1], color[2], alpha, relief, thin, gloss];
}

// ---- Flowers and petals ----

/** A daisy seen from above : its white petals (pink at their tips) around a golden heart of florets */
function daisy(seed, x, y, pixel) {
	const r = Math.hypot(x, y);
	const a = Math.atan2(y, x);
	const count = 21 + Math.floor(hash2(seed, 1, 1) * 6);
	const sector = (a / (Math.PI * 2)) * count;
	const k = Math.round(sector);
	const offset = (sector - k) / count; // turns, from the petal's middle
	const length = 0.82 + (hash2(k, seed, 2) - 0.5) * 0.16;
	const turn = (hash2(k, seed, 3) - 0.5) * 0.012;
	const across = Math.abs(Math.sin((offset + turn) * Math.PI * 2)) * r;
	const tipRound = smoothstep(length, length - 0.12, r);
	const petalWidth = 0.075 * Math.sqrt(clamp(r / length)) * (0.4 + tipRound * 0.6) + 0.004;
	const petal =
		smoothstep(petalWidth + pixel, petalWidth - pixel, across) * smoothstep(length + pixel, length - pixel * 2, r);
	const heartRadius = 0.21;
	const heart = smoothstep(heartRadius + pixel, heartRadius - pixel, r);
	const alpha = Math.max(petal, heart);

	// Petals : white, a groove along each, pink toward the tips, shaded where they overlap the heart
	const groove = smoothstep(petalWidth * 0.3, 0, across) * 0.12;
	const pink = smoothstep(0.55, 0.85, r / length) * (0.25 + hash2(seed, 5, 5) * 0.5);
	let color = mix3([0.97, 0.96, 0.92], [0.93, 0.62, 0.72], pink);
	color = color.map((c) => c * (1 - groove) * (0.9 + fbm(x * 30, y * 30, seed, 2) * 0.1));
	color = color.map((c) => c * mix(0.72, 1, smoothstep(heartRadius, heartRadius + 0.12, r)));

	// The heart : florets in a phyllotaxis, domed (lighter on top), green at the very centre
	if (heart > 0) {
		const golden = Math.PI * (3 - Math.sqrt(5));
		let nearest = 9;
		const n = Math.floor((r / heartRadius) ** 2 * 300);
		for (let i = Math.max(0, n - 30); i < Math.min(300, n + 30); i++) {
			const fr = Math.sqrt(i / 300) * heartRadius;
			const fa = i * golden;
			nearest = Math.min(nearest, Math.hypot(x - Math.cos(fa) * fr, y - Math.sin(fa) * fr));
		}
		const floret = smoothstep(0.009, 0.002, nearest);
		const dome = 1 - (r / heartRadius) ** 2;
		const gold = mix3([0.78, 0.47, 0.03], [0.98, 0.78, 0.12], floret * 0.7 + dome * 0.3);
		const centre = mix3(gold, [0.62, 0.6, 0.12], smoothstep(0.06, 0, r) * 0.6);
		color = mix3(color, centre, heart);
	}
	const relief = Math.max(heart * 0.6, petal * (0.3 + groove * 3));
	return [...color, alpha, relief, petal * 0.85 * (1 - heart), 0.2];
}

/** A cherry petal : rounded, notched at its tip, pink fading to white at its base, fine veins from the base */
function blossom(seed, x, y, pixel) {
	const py = (y + 0.85) / 1.75; // 0 at its base to 1 at its tip
	const a = Math.atan2(x, Math.max(py, 1e-3));
	const notch = smoothstep(0.08, 0, Math.abs(x)) * smoothstep(0.75, 1, py) * 0.12;
	// (narrow at its base, widest near its tip)
	const half = 0.5 * Math.sin(Math.PI * clamp(py) ** 1.45) ** 0.6 * (1 - 0.1 * py) + 0.01;
	const tip = 1 - notch;
	const inside = Math.min(half - Math.abs(x), (tip - py) * 1.2, py * 2);
	const alpha = smoothstep(-pixel, pixel, inside) * (py > 0 && py < 1.02 ? 1 : 0);
	const ragged = (fbm(x * 8, y * 8, seed, 3) - 0.5) * 0.15;
	const pink = smoothstep(0.05, 0.9, py + ragged) * (0.6 + hash2(seed, 9, 9) * 0.4);
	let color = mix3([0.99, 0.96, 0.95], [0.94, 0.6, 0.7], pink);
	const veins =
		smoothstep(0.92, 1, Math.cos(a * 34 + fbm(x * 4, y * 4, seed, 2) * 3)) * 0.5 * smoothstep(0.95, 0.2, py);
	color = color.map((c) => c * (1 - veins * 0.08) * (0.94 + fbm(x * 25, y * 25, seed + 1, 2) * 0.08));
	const base = smoothstep(0.12, 0, py) * 0.25;
	color = mix3(color, [0.85, 0.75, 0.45], base);
	return [...color, alpha, veins * 0.6, alpha * 0.95, 0.35];
}

/**
 * A broad petal (a rose's, a poppy's) : rounded, its top edge softly waved, from a cream base to its colour, fine
 * veins fanning from the base ; a poppy's with its dark blotch at the base, crumpled
 */
function broadPetal(seed, x, y, pixel, look) {
	const py = (y + 0.9) / 1.82;
	const a = Math.atan2(x, Math.max(py + 0.05, 1e-3));
	const wave = 1 + Math.sin(a * 7 + seed) * 0.025 + (fbm(a * 3, seed, seed, 2) - 0.5) * 0.05;
	// (a narrow base, widening, its top rounded and softly waved)
	const half = look.width * clamp(py) ** 0.55 * (1 - 0.08 * py) + 0.01;
	const tip = wave - (x / Math.max(half, 0.05)) ** 2 * 0.22;
	const inside = Math.min(half - Math.abs(x), (tip - py) * 1.3, py * 2.4);
	const alpha = smoothstep(-pixel, pixel, inside) * (py > 0 ? 1 : 0);
	const crumple = (fbm(x * 6 + seed, y * 9, seed, 4) - 0.5) * look.crumple;
	const grade = smoothstep(0.02, 0.7, py + (fbm(x * 5, y * 5, seed + 2, 3) - 0.5) * 0.2);
	let color = mix3(look.base, look.body, grade);
	color = mix3(color, look.edge, smoothstep(0.75, 1.05, py + Math.abs(x) * 0.3) * 0.5);
	const veins = smoothstep(0.9, 1, Math.cos(a * look.veins + fbm(x * 4, y * 4, seed, 2) * 3)) * smoothstep(1, 0.1, py);
	color = color.map((c) => c * (1 - veins * 0.07) * (0.95 + crumple + fbm(x * 30, y * 30, seed + 1, 2) * 0.07));
	if (look.blotch) {
		const blotch = smoothstep(0.24, 0.1, py + (fbm(x * 7, y * 7, seed + 4, 3) - 0.5) * 0.12) * smoothstep(0.55, 0.2, Math.abs(x));
		color = mix3(color, look.blotch, blotch * 0.85);
	}
	return [...color, alpha, veins * 0.5 + Math.abs(crumple) * 2, alpha * 0.95, 0.3];
}

/** A cosmos seen from above : eight broad petals, toothed at their tips, around a small golden heart */
function cosmos(seed, x, y, pixel) {
	const r = Math.hypot(x, y);
	const a = Math.atan2(y, x) + seed;
	const sector = (a / (Math.PI * 2)) * 8;
	const offset = sector - Math.round(sector);
	const across = Math.abs(Math.sin(offset * (Math.PI / 4))) * r;
	const teeth = 0.03 * Math.abs(Math.sin(offset * Math.PI * 3));
	const length = 0.9 - teeth;
	const petalWidth = 0.27 * Math.sqrt(clamp(r / length)) + 0.01;
	const petal = smoothstep(petalWidth + pixel, petalWidth - pixel, across) * smoothstep(length + pixel, length - pixel, r);
	const heartRadius = 0.16;
	const heart = smoothstep(heartRadius + pixel, heartRadius - pixel, r);
	const alpha = Math.max(petal, heart);
	const groove = smoothstep(0.3, 0, Math.abs(offset)) * 0.06;
	let color = mix3([0.96, 0.78, 0.86], [0.9, 0.5, 0.68], smoothstep(0.2, 0.85, r));
	color = color.map((c) => c * (1 - groove) * (0.93 + fbm(x * 26, y * 26, seed, 2) * 0.1));
	color = mix3(color, [0.98, 0.94, 0.9], smoothstep(0.35, 0.18, r) * 0.6);
	if (heart > 0) {
		const grain = fbm(x * 60, y * 60, seed + 3, 2);
		color = mix3(color, mix3([0.8, 0.52, 0.06], [0.98, 0.8, 0.2], grain), heart);
	}
	return [...color, alpha, Math.max(heart * 0.6, groove * 3), petal * 0.9 * (1 - heart), 0.2];
}

/** Forget-me-nots : a little cluster, five round sky-blue petals each, a white ring and a yellow eye */
function forgetMeNots(seed, x, y, pixel) {
	const flowers = [
		[-0.32, 0.28, 0.42],
		[0.36, 0.2, 0.36],
		[0.02, -0.38, 0.4],
		[0.52, -0.48, 0.24]
	];
	let best = [0, 0, 0, 0, 0, 0, 0];
	for (const [fx, fy, size] of flowers) {
		const dx = (x - fx) / size;
		const dy = (y - fy) / size;
		const r = Math.hypot(dx, dy);
		const a = Math.atan2(dy, dx) + fx * 3;
		const petal = 0.62 + 0.38 * Math.abs(Math.cos(a * 2.5)) ** 0.6;
		const alpha = smoothstep(petal + pixel / size, petal - pixel / size, r);
		if (alpha <= best[3]) continue;
		let color = mix3([0.5, 0.68, 0.92], [0.62, 0.78, 0.96], fbm(dx * 3, dy * 3, seed, 2));
		color = mix3(color, [0.97, 0.96, 0.92], smoothstep(0.34, 0.24, r));
		color = mix3(color, [0.96, 0.82, 0.3], smoothstep(0.16, 0.1, r));
		const vein = smoothstep(0.92, 1, Math.cos(a * 10)) * 0.08;
		color = color.map((c) => c * (1 - vein));
		best = [...color, alpha, vein * 3, alpha * 0.85, 0.2];
	}
	return best;
}

/** A ginkgo leaf : a fan from its stalk, notched in its middle, its edge softly waved, fine veins fanning out */
function ginkgo(seed, x, y, pixel, look) {
	const bx = x;
	const by = y + 0.78;
	const r = Math.hypot(bx, by);
	const a = Math.atan2(bx, by);
	const spread = 0.68 * smoothstep(0, 0.45, r);
	const notch = smoothstep(0.1, 0, Math.abs(a)) * 0.16;
	const reach = 1.4 * (1 - notch) * (1 + Math.sin(a * 13 + seed) * 0.018 + (fbm(a * 4, seed, seed, 2) - 0.5) * 0.04);
	const blade = smoothstep(-pixel, pixel, Math.min(reach - r, (spread - Math.abs(a)) * r)) * (r > 0.02 ? 1 : 0);
	const stalkWidth = 0.016;
	const stalk = y < -0.76 && y > -0.98 ? smoothstep(stalkWidth + pixel, stalkWidth - pixel, Math.abs(x)) : 0;
	const alpha = Math.max(blade, stalk);
	const grade = smoothstep(0.2, 1.3, r);
	let color = mix3(look.base, look.body, grade);
	color = mix3(color, look.rim, smoothstep(1.15, 1.4, r + (fbm(a * 9, r * 3, seed + 1, 3) - 0.5) * 0.2) * 0.6);
	const veins = smoothstep(0.86, 1, Math.cos(a * 46 + fbm(a * 2, r * 2, seed, 2) * 2)) * smoothstep(0.15, 0.4, r);
	color = color.map((c) => c * (1 - veins * 0.12) * (0.94 + fbm(x * 24, y * 24, seed + 2, 2) * 0.1));
	if (stalk > blade) color = look.rim;
	return [...color, alpha, veins * 0.7, blade * 0.9, 0.3];
}

/** A maple samara : its seed, round and brown, its wing a tan blade with veins curving out from it */
function samara(seed, x, y, pixel) {
	const sx = x + 0.05;
	const sy = y + 0.62;
	const seedBody = Math.hypot(sx / 0.17, sy / 0.21);
	const t = (y + 0.55) / 1.5;
	const half = 0.24 * Math.sin(Math.PI * clamp(t) ** 0.7) * (t < 1 ? 1 : 0) * (1 + (x > 0 ? 0.25 : -0.1) * Math.sin(Math.PI * clamp(t)));
	const wing = smoothstep(-pixel, pixel, half - Math.abs(x - 0.06 * t)) * (t > 0 && t < 1 ? 1 : 0);
	const body = smoothstep(1 + pixel * 5, 1 - pixel * 5, seedBody);
	const alpha = Math.max(wing, body);
	let color = mix3([0.72, 0.58, 0.36], [0.82, 0.7, 0.48], fbm(x * 8, y * 8, seed, 3));
	const veins = smoothstep(0.88, 1, Math.cos((x - 0.06 * t) * 70 + t * 9)) * 0.5;
	color = color.map((c) => c * (1 - veins * 0.16));
	color = mix3(color, [0.42, 0.3, 0.18], body);
	return [...color, alpha, Math.max(body * 0.8, veins), wing * 0.8, 0.25];
}

const ROSE = [
	{ width: 0.62, base: [0.98, 0.9, 0.72], body: [0.96, 0.7, 0.55], edge: [0.92, 0.6, 0.48], veins: 30, crumple: 0.06 },
	{ width: 0.6, base: [0.98, 0.86, 0.7], body: [0.93, 0.56, 0.46], edge: [0.88, 0.46, 0.4], veins: 30, crumple: 0.07 }
];
const POPPY = {
	width: 0.7,
	base: [0.9, 0.42, 0.34],
	body: [0.88, 0.34, 0.28],
	edge: [0.92, 0.44, 0.36],
	veins: 40,
	crumple: 0.12,
	blotch: [0.22, 0.12, 0.16]
};
const GINKGO = [
	{ base: [0.7, 0.68, 0.26], body: [0.96, 0.82, 0.32], rim: [0.78, 0.55, 0.16] },
	{ base: [0.78, 0.7, 0.24], body: [0.98, 0.86, 0.42], rim: [0.84, 0.62, 0.22] }
];

// ---- Bake ----

const CELLS = [
	{ paint: (x, y, p) => blossom(5, x, y, p) },
	{ paint: (x, y, p) => blossom(12, x * 1.05, y, p) },
	{ paint: (x, y, p) => blossom(19, x * 0.95, y, p) },
	{ paint: (x, y, p) => broadPetal(3, x, y, p, ROSE[0]) },
	{ paint: (x, y, p) => broadPetal(7, x, y, p, ROSE[1]) },
	{ paint: (x, y, p) => broadPetal(11, x, y, p, POPPY) },
	{ paint: (x, y, p) => cosmos(0.3, x * 1.05, y * 1.05, p * 1.05) },
	{ paint: (x, y, p) => daisy(3, x * 1.08, y * 1.08, p * 1.08) },
	{ paint: (x, y, p) => ginkgo(5, x, y, p, GINKGO[0]) },
	{ paint: (x, y, p) => ginkgo(9, x, y, p, GINKGO[1]) },
	...LEAF_LOOKS.olive.map((look, i) => ({ paint: (x, y, p) => leaf('olive', look, 21 + i * 7, x, y, p) })),
	...LEAF_LOOKS.eucalyptus.map((look, i) => ({ paint: (x, y, p) => leaf('eucalyptus', look, 51 + i * 7, x, y, p) })),
	{ paint: (x, y, p) => forgetMeNots(13, x, y, p) },
	{ paint: (x, y, p) => samara(17, x, y, p) }
];

/** Bakes a grid of 4 × 4 sheets : `name`.webp (4K), `name`-2k.webp, `name`-detail.webp */
async function bake(name, CELLS) {
	const color = new Uint8Array(SIZE * SIZE * 4);
	const detail = new Uint8Array(SIZE * SIZE * 4);
	const pixel = 2 / CELL;
	const started = performance.now();

	CELLS.forEach(({ paint }, index) => {
		const cx = (index % GRID) * CELL;
		const cy = Math.floor(index / GRID) * CELL;
		for (let j = 0; j < CELL; j++) {
			// (texture rows from the top : the top of the cell is its leaf's tip)
			const y = 1 - ((j + 0.5) / CELL) * 2;
			for (let i = 0; i < CELL; i++) {
				const x = ((i + 0.5) / CELL) * 2 - 1;
				const [r, g, b, a, relief, thin, gloss] = paint(x, y, pixel);
				const o = ((cy + j) * SIZE + cx + i) * 4;
				color[o] = Math.round(clamp(r) * 255);
				color[o + 1] = Math.round(clamp(g) * 255);
				color[o + 2] = Math.round(clamp(b) * 255);
				color[o + 3] = Math.round(clamp(a) * 255);
				detail[o] = Math.round(clamp(relief) * 255);
				detail[o + 1] = Math.round(clamp(thin) * 255);
				detail[o + 2] = Math.round(clamp(gloss) * 255);
				detail[o + 3] = Math.round(clamp(a) * 255);
			}
		}
		weather(color, detail, SIZE, CELL, index % GRID, Math.floor(index / GRID), 300 + index * 7, { petal: index < 8 || index === 14, dry: index < 8 ? 0.15 : 0.4 });
		console.log(`[${name}] cell ${index + 1}/${CELLS.length}`);
	});

	// Bleed the colour under the transparent texels (no dark halo once filtered) : the colour of the sheet's average
	for (let index = 0; index < CELLS.length; index++) {
		const cx = (index % GRID) * CELL;
		const cy = Math.floor(index / GRID) * CELL;
		const sum = [0, 0, 0];
		let weight = 0;
		for (let j = 0; j < CELL; j += 4) {
			for (let i = 0; i < CELL; i += 4) {
				const o = ((cy + j) * SIZE + cx + i) * 4;
				const a = color[o + 3] / 255;
				sum[0] += color[o] * a;
				sum[1] += color[o + 1] * a;
				sum[2] += color[o + 2] * a;
				weight += a;
			}
		}
		const average = sum.map((value) => Math.round(value / Math.max(weight, 1)));
		for (let j = 0; j < CELL; j++) {
			for (let i = 0; i < CELL; i++) {
				const o = ((cy + j) * SIZE + cx + i) * 4;
				const a = color[o + 3] / 255;
				for (let c = 0; c < 3; c++) color[o + c] = Math.round(color[o + c] * a + average[c] * (1 - a));
			}
		}
	}

	const raw = { raw: { width: SIZE, height: SIZE, channels: 4 } };
	await sharp(color, raw).webp({ quality: 90, alphaQuality: 100, effort: 6 }).toFile(`${OUT}/${name}.webp`);
	await sharp(color, raw)
		.resize(SIZE / 2, SIZE / 2, { kernel: 'lanczos3' })
		.webp({ quality: 90, alphaQuality: 100, effort: 6 })
		.toFile(`${OUT}/${name}-2k.webp`);
	await sharp(detail, raw)
		.resize(DETAIL, DETAIL, { kernel: 'lanczos3' })
		.webp({ quality: 88, alphaQuality: 100, effort: 6 })
		.toFile(`${OUT}/${name}-detail.webp`);
	console.log(`[${name}] done in ${((performance.now() - started) / 1000).toFixed(1)} s`);
}

// (the leaves lying on the lawn have their own atlas : scripts/garden/leaves.mjs)
await bake('foliage', CELLS);
