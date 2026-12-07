/**
 * Bakes the meadow's flowers (`public/assets/garden/meadow.webp`, 4K, and `meadow-2k.webp`) : the garden's flowers of
 * each season seen from above, painted petal by petal (their shape, their veins, their heart), in a grid of 5 × 5 cells :
 * - spring : magnolia, tulip, cherry blossom, daffodil, peony, wisteria ;
 * - summer : hydrangea, rose, lavender, dahlia, lotus, sunflower ;
 * - autumn : chrysanthemum, cosmos, Japanese anemone, aster, nerine (and the dahlia) ;
 * - winter : hellebore, camellia, snowdrop, cyclamen, winter jasmine, heather.
 * A single bloom fills its cell ; a head of many (hydrangea, nerine) or a sprig (wisteria, lavender, jasmine, heather)
 * is a cluster of small ones on its stems. The order of the cells is MEADOW in src/garden/world/Litter.ts.
 *
 * Usage : node scripts/garden/meadow.mjs [--preview]   (--preview : a quick one at a quarter of the size)
 */

import { sharp, OUT, hash2, valueNoise, clamp, mix, smoothstep, PREVIEW, hex } from './lib.mjs';
const SIZE = PREVIEW ? 1000 : 4000;
const GRID = 5;
const CELL = SIZE / GRID;
const fbm = (x, y, seed, octaves = 3) => {
	let sum = 0;
	let amplitude = 0.5;
	let total = 0;
	for (let i = 0; i < octaves; i++) {
		sum += valueNoise(x, y, seed + i * 17) * amplitude;
		total += amplitude;
		x *= 2.03;
		y *= 2.03;
		amplitude *= 0.5;
	}
	return sum / total;
};
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

// ---- A flower, ring by ring ----

/** The half width of a petal along its length (s, 0 at its base to 1 at its tip), for a unit width */
const PROFILES = {
	round: (s) => Math.sin(Math.PI * clamp(s) ** 0.8) ** 0.55,
	// Broad toward its tip (a heart, a rounded lobe)
	broad: (s) => Math.sin(Math.PI * clamp(s) ** 1.5) ** 0.45,
	oval: (s) => Math.sin(Math.PI * clamp(s)) ** 0.85,
	pointed: (s) => 1.75 * clamp(s) ** 0.6 * (1 - clamp(s)) ** 0.85,
	// A wedge, wide at its tip (the rays of a cosmos)
	wedge: (s) => 0.25 + 0.75 * clamp(s) ** 0.8,
	// A strap : the ray of a daisy
	strap: (s) => Math.min(1, s * 7) * (1 - 0.12 * s)
};

/**
 * Paints a flower at a point of its cell (-1..1) : rings of petals from the outer one in, its stamens, then its heart.
 * A ring : { count, length, width, shape, rotate, twist, base, tip, grade, tipCut (a notch : 'notch', teeth : 'teeth',
 * a rounded end : 'round'), veins, veinDark, jitter, blotch, speckle, crinkle, per (overrides by petal) }
 */
function flower(spec, x, y, pixel) {
	const r = Math.hypot(x, y);
	const angle = Math.atan2(x, y);
	let color = [0, 0, 0];
	let alpha = 0;

	for (const [ringIndex, ring] of spec.rings.entries()) {
		const count = ring.count;
		// (twisted : its petals swept round as they go out, a pinwheel)
		const sector = ((angle + (ring.rotate ?? 0) + (ring.twist ?? 0) * r) / (Math.PI * 2)) * count;
		const k = Math.round(sector);
		const petal = ((k % count) + count) % count;
		const own = { ...ring, ...(ring.per?.(petal) ?? {}) };
		const seed = spec.seed * 31 + ringIndex * 7;
		const jitter = own.jitter ?? 0.08;
		const length = own.length * (1 + (hash2(petal, seed, 1) - 0.5) * jitter * 2);
		const lean = (hash2(petal, seed, 2) - 0.5) * (own.lean ?? 0.06);
		const offset = ((sector - k) / count) * Math.PI * 2 + lean;
		const along = (r * Math.cos(offset)) / length;
		const across = r * Math.sin(offset);
		if (along <= 0) continue;
		const width = own.width * (1 + (hash2(petal, seed, 3) - 0.5) * jitter);
		const half = width * PROFILES[own.shape ?? 'oval'](along) + 0.002;
		const u = across / Math.max(half, 1e-4);

		// Its tip : rounded, notched in its middle, or toothed
		let tip = 1;
		if (own.tipCut === 'notch') tip = 1 - (own.notch ?? 0.14) * smoothstep(0.5, 0, Math.abs(u));
		else if (own.tipCut === 'teeth') tip = 1 - (own.notch ?? 0.1) * Math.abs(Math.sin(u * Math.PI * (own.teeth ?? 1.5)));
		else if (own.tipCut === 'round') tip = 1 - 0.1 * u * u;
		const crinkle = own.crinkle ? (fbm(x * 9 + seed, y * 9, seed, 3) - 0.5) * own.crinkle : 0;
		const inside = Math.min(half - Math.abs(across), (tip + crinkle * 0.4 - along) * length);
		const cover = smoothstep(-pixel, pixel, inside);
		if (cover <= 0) continue;

		// Its colour : from its base to its tip, veined, a groove along it, darker where the next one overlaps it
		const [g0, g1] = own.grade ?? [0.1, 0.9];
		let c = mix3(own.base, own.tip, smoothstep(g0, g1, along + (fbm(x * 6, y * 6, seed, 2) - 0.5) * 0.15));
		if (own.veins) {
			const vein = smoothstep(0.75, 1, Math.cos(u * Math.PI * own.veins)) * smoothstep(1, 0.25, along);
			c = mix3(c, own.veinColor ?? c.map((v) => v * 0.6), vein * (own.veinDark ?? 0.25));
		}
		const groove = smoothstep(0.16, 0, Math.abs(u)) * (own.groove ?? 0.08);
		const overlap = smoothstep(0.55, 1, Math.abs(u)) * (own.overlap ?? 0.14);
		const mottle = 0.94 + fbm(x * 28, y * 28, seed + 5, 2) * 0.1 + crinkle * 0.5;
		c = c.map((v) => clamp(v * (1 - groove) * (1 - overlap) * mottle));
		if (own.blotch) {
			// (around the heart : by its distance from the middle of the flower)
			const blotch = smoothstep(own.blotch.to, own.blotch.to * 0.55, r / length + (fbm(x * 8, y * 8, seed + 9, 2) - 0.5) * 0.08);
			c = mix3(c, own.blotch.color, blotch * (own.blotch.strength ?? 0.9));
		}
		if (own.speckle) {
			// (freckles toward its base)
			const s = own.speckle.scale ?? 30;
			const cellX = Math.floor(x * s);
			const cellY = Math.floor(y * s);
			const dot = Math.hypot(
				x * s - cellX - 0.2 - hash2(cellX, cellY, seed + 3) * 0.6,
				y * s - cellY - 0.2 - hash2(cellX, cellY, seed + 4) * 0.6
			);
			const there = smoothstep(own.speckle.to, own.speckle.to * 0.4, along) * (hash2(cellX, cellY, seed + 5) < 0.7 ? 1 : 0);
			c = mix3(c, own.speckle.color, smoothstep(0.26, 0.12, dot) * there * 0.85);
		}
		// (the inner rings lie over the outer ones)
		color = mix3(color, c, cover);
		alpha = Math.max(alpha, cover);
	}

	// Its stamens : fine filaments from its middle, an anther at the end of each
	const stamens = spec.stamens;
	if (stamens && r < stamens.length * 1.15) {
		const sector = (angle / (Math.PI * 2)) * stamens.count + 0.37;
		const k = Math.round(sector);
		const reach = stamens.length * (0.7 + hash2(k, spec.seed, 41) * 0.3);
		const off = ((sector - k) / stamens.count) * Math.PI * 2 + (hash2(k, spec.seed, 42) - 0.5) * 0.12;
		const across = Math.abs(r * Math.sin(off));
		const thread = smoothstep(0.012 + pixel, 0.012 - pixel, across) * (r < reach ? 1 : 0);
		const anther = smoothstep(0.034 + pixel, 0.034 - pixel, Math.hypot(r * Math.cos(off) - reach, across));
		color = mix3(color, stamens.color, thread * 0.8);
		color = mix3(color, stamens.tip, anther);
		alpha = Math.max(alpha, thread, anther);
	}

	// Its heart : a dome of florets or stamens
	const heart = spec.heart;
	if (heart) {
		const cover = smoothstep(heart.radius + pixel, heart.radius - pixel, r);
		if (cover > 0) {
			const dome = 1 - (r / heart.radius) ** 2;
			// (florets : dots on a spiral ; cheap : a hashed grid, turned)
			const scale = heart.dots ?? 34;
			const gx = x * scale + y * scale * 0.4;
			const gy = y * scale - x * scale * 0.4;
			const dx = gx - Math.floor(gx) - 0.5 + (hash2(Math.floor(gx), Math.floor(gy), 5) - 0.5) * 0.5;
			const dy = gy - Math.floor(gy) - 0.5 + (hash2(Math.floor(gx), Math.floor(gy), 6) - 0.5) * 0.5;
			const dot = smoothstep(0.42, 0.18, Math.hypot(dx, dy));
			let c = mix3(heart.dark, heart.light, dot * 0.75 + dome * 0.25);
			if (heart.middle) c = mix3(c, heart.middle, smoothstep(heart.radius * (heart.middleTo ?? 0.5), heart.radius * 0.15, r));
			if (heart.rim) c = mix3(c, heart.rim, smoothstep(heart.radius * 0.72, heart.radius * 0.96, r) * (0.5 + dot * 0.5));
			color = mix3(color, c, cover);
			alpha = Math.max(alpha, cover);
		} else if (alpha > 0) {
			// (a soft shade around it, on the petals)
			const shade = smoothstep(heart.radius * 1.9, heart.radius, r) * 0.22;
			color = color.map((v) => v * (1 - shade));
		}
	}
	return [color[0], color[1], color[2], alpha];
}

/**
 * A head of many flowers, or a sprig : its stems (polylines : { points, width, color }), then its small flowers
 * ({ spec, x, y, size, turn, tone }), each painted over the ones before
 */
function cluster(spec, x, y, pixel) {
	let color = [0, 0, 0];
	let alpha = 0;
	for (const stem of spec.stems ?? []) {
		let nearest = 9;
		for (let i = 0; i < stem.points.length - 1; i++) {
			const [ax, ay] = stem.points[i];
			const [bx, by] = stem.points[i + 1];
			const dx = bx - ax;
			const dy = by - ay;
			const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy));
			nearest = Math.min(nearest, Math.hypot(x - ax - dx * t, y - ay - dy * t));
		}
		const cover = smoothstep(stem.width + pixel, stem.width - pixel, nearest);
		if (cover > 0) {
			const shade = 0.82 + 0.3 * smoothstep(stem.width, 0, nearest);
			color = mix3(
				color,
				stem.color.map((v) => v * shade),
				cover
			);
			alpha = Math.max(alpha, cover);
		}
	}
	for (const part of spec.florets) {
		const dx = (x - part.x) / part.size;
		const dy = (y - part.y) / part.size;
		if (Math.abs(dx) > 1.05 || Math.abs(dy) > 1.05) continue;
		const c = Math.cos(part.turn ?? 0);
		const s = Math.sin(part.turn ?? 0);
		const [r, g, b, a] = flower(part.spec, dx * c - dy * s, dx * s + dy * c, pixel / part.size);
		if (a <= 0) {
			// (its shadow on the ones under it, just around it)
			if (spec.shade && alpha > 0) {
				const near = smoothstep(1.05, 0.8, Math.hypot(dx, dy));
				color = color.map((v) => v * (1 - near * spec.shade * 0.6));
			}
			continue;
		}
		const tone = part.tone ?? 1;
		// (a shade on what it lies over : each one stands out from those under it)
		color = mix3(
			color.map((v) => v * (1 - a * (spec.shade ?? 0.12))),
			[r * tone, g * tone, b * tone],
			a
		);
		alpha = Math.max(alpha, a);
	}
	return [color[0], color[1], color[2], alpha];
}

const paint = (spec, x, y, pixel) => (spec.florets ? cluster(spec, x, y, pixel) : flower(spec, x, y, pixel));

// ---- The flowers ----

const YELLOW_HEART = { radius: 0.2, dark: hex('#c98a0e'), light: hex('#f6cf3a'), middle: hex('#b9a12a') };
const GREEN = hex('#6f8f45');
const rnd = (i, salt) => hash2(i, salt, 77);
/** Points on a spiral of seeds, from the rim in (the middle ones lie on top) */
const spiral = (count, radius, each) =>
	Array.from({ length: count }, (_, k) => {
		const i = count - 1 - k;
		const r = Math.sqrt((i + 0.5) / count) * radius;
		const a = i * 2.39996;
		return each(Math.sin(a) * r, Math.cos(a) * r, i);
	});
/** A point along a polyline (0..1) */
const along = (points, t) => {
	const f = clamp(t) * (points.length - 1);
	const i = Math.min(points.length - 2, Math.floor(f));
	return [mix(points[i][0], points[i + 1][0], f - i), mix(points[i][1], points[i + 1][1], f - i)];
};

// (the small flowers of the clusters)
const hydrangeaFloret = (seed, base, tip) => ({
	seed,
	rings: [{ count: 4, length: 0.95, width: 0.62, shape: 'broad', tipCut: 'round', rotate: seed, base, tip, grade: [0.1, 0.7], veins: 3, veinDark: 0.1, overlap: 0.3 }],
	heart: { radius: 0.1, dark: hex('#6a7cc0'), light: hex('#eef1fa'), dots: 10 }
});
const peaFloret = (seed, pale, deep) => ({
	seed,
	rings: [
		{ count: 1, length: 0.95, width: 0.36, shape: 'oval', rotate: -(Math.PI - 0.55), base: deep, tip: deep.map((v) => v * 0.86), jitter: 0 },
		{ count: 1, length: 0.95, width: 0.36, shape: 'oval', rotate: -(Math.PI + 0.55), base: deep, tip: deep.map((v) => v * 0.86), jitter: 0 },
		{ count: 1, length: 0.92, width: 0.78, shape: 'round', tipCut: 'notch', notch: 0.1, base: hex('#fbf6d8'), tip: pale, grade: [0.05, 0.4], jitter: 0, veins: 5, veinDark: 0.08 }
	]
});
const budFloret = (seed, base, tip) => ({
	seed,
	rings: [{ count: 4, length: 0.95, width: 0.5, shape: 'oval', tipCut: 'round', rotate: seed * 1.7, base, tip, grade: [0.1, 0.8], overlap: 0.3, groove: 0.12 }],
	heart: { radius: 0.16, dark: base.map((v) => v * 0.55), light: base.map((v) => v * 0.8), dots: 8 }
});
const NERINE = {
	seed: 17,
	rings: [{ count: 6, length: 0.95, width: 0.15, shape: 'oval', base: hex('#f7a8c6'), tip: hex('#e63a80'), grade: [0, 0.7], veins: 1, veinDark: 0.55, veinColor: hex('#fde0ea'), crinkle: 0.5, jitter: 0.12, lean: 0.3, groove: 0 }],
	stamens: { count: 6, length: 0.7, color: hex('#f29abb'), tip: hex('#7a2a4a') },
	heart: { radius: 0.07, dark: hex('#c9366e'), light: hex('#f08ab0'), dots: 8 }
};
const JASMINE = {
	seed: 22,
	rings: [{ count: 6, length: 0.95, width: 0.3, shape: 'oval', tipCut: 'round', base: hex('#f2b90c'), tip: hex('#ffe457'), grade: [0.1, 0.7], veins: 1, veinDark: 0.12, overlap: 0.16, groove: 0.1 }],
	heart: { radius: 0.11, dark: hex('#c98c08'), light: hex('#f0c62e'), dots: 10 }
};

const WISTERIA_STEM = [
	[0.16, 0.98],
	[0.1, 0.6],
	[0.02, 0.1],
	[-0.03, -0.45],
	[-0.02, -0.92]
];
const LAVENDER_STEMS = [
	{ points: [[0, -0.98], [-0.06, -0.3], [-0.2, 0.3], [-0.4, 0.9]], from: 0.42 },
	{ points: [[0, -0.98], [0.04, -0.2], [0.1, 0.4], [0.14, 0.93]], from: 0.36 },
	{ points: [[0, -0.98], [0.12, -0.35], [0.36, 0.2], [0.62, 0.74]], from: 0.45 }
];
const JASMINE_STEMS = [
	[[-0.9, -0.5], [-0.4, -0.05], [0.15, 0.2], [0.7, 0.3]],
	[[-0.4, -0.05], [-0.2, 0.45], [0.05, 0.7]],
	[[0.15, 0.2], [0.45, -0.3], [0.6, -0.7]]
];
const HEATHER_STEMS = [
	[[0, -0.98], [-0.12, -0.3], [-0.34, 0.3], [-0.5, 0.9]],
	[[0, -0.98], [0.02, -0.2], [0.04, 0.4], [0.02, 0.93]],
	[[0, -0.98], [0.16, -0.3], [0.38, 0.26], [0.56, 0.86]],
	[[-0.12, -0.3], [-0.5, 0], [-0.82, 0.36]],
	[[0.16, -0.3], [0.56, -0.1], [0.86, 0.2]]
];

const FLOWERS = [
	// ----- Spring -----
	// Magnolia : broad pointed tepals in three whorls, white, flushed with pink toward their base
	{
		seed: 1,
		rings: [
			{ count: 6, length: 0.96, width: 0.37, shape: 'oval', base: hex('#e7a3c0'), tip: hex('#fdf8f4'), grade: [0.0, 0.62], veins: 5, veinDark: 0.08, veinColor: hex('#d98aae'), overlap: 0.22, groove: 0.07, jitter: 0.07 },
			{ count: 3, length: 0.66, width: 0.33, shape: 'oval', rotate: 0.52, base: hex('#eeb7cf'), tip: hex('#fffbf8'), grade: [0.0, 0.7], veins: 5, veinDark: 0.07, veinColor: hex('#d98aae'), overlap: 0.2 }
		],
		heart: { radius: 0.13, dark: hex('#b89a3a'), light: hex('#f0dfa0'), middle: hex('#9cab4c'), dots: 22 }
	},
	// Tulip, wide open : six tepals in two whorls, scarlet, a yellow base and a dark star around the stamens
	{
		seed: 2,
		rings: [
			{ count: 3, length: 0.95, width: 0.58, shape: 'round', base: hex('#f3c21c'), tip: hex('#e2372b'), grade: [0.2, 0.42], veins: 9, veinDark: 0.1, overlap: 0.3, groove: 0.1, blotch: { color: hex('#2a1420'), to: 0.3 } },
			{ count: 3, length: 0.86, width: 0.55, shape: 'round', rotate: Math.PI / 3, base: hex('#f5c824'), tip: hex('#ea4634'), grade: [0.2, 0.42], veins: 9, veinDark: 0.1, overlap: 0.3, groove: 0.1, blotch: { color: hex('#2a1420'), to: 0.3 } }
		],
		stamens: { count: 6, length: 0.26, color: hex('#3a2a20'), tip: hex('#2a1c16') },
		heart: { radius: 0.07, dark: hex('#8a9a3a'), light: hex('#d8dc7a'), dots: 8 }
	},
	// Cherry blossom : five notched petals, pale pink, deeper at the heart, long stamens
	{
		seed: 3,
		rings: [
			{ count: 5, length: 0.95, width: 0.46, shape: 'broad', tipCut: 'notch', notch: 0.2, base: hex('#ee86ab'), tip: hex('#fde6ee'), grade: [0.04, 0.5], veins: 5, veinDark: 0.06, veinColor: hex('#e58aa8'), overlap: 0.2, groove: 0.04 }
		],
		stamens: { count: 16, length: 0.36, color: hex('#f6c9d6'), tip: hex('#e9b62a') },
		heart: { radius: 0.07, dark: hex('#b83a66'), light: hex('#e88aa8'), dots: 8 }
	},
	// Daffodil : six pale yellow tepals around a frilled golden trumpet
	{
		seed: 4,
		rings: [
			{ count: 3, length: 0.96, width: 0.38, shape: 'oval', base: hex('#f1d44c'), tip: hex('#fbee9a'), grade: [0.1, 0.8], veins: 5, veinDark: 0.07, groove: 0.08, overlap: 0.18 },
			{ count: 3, length: 0.94, width: 0.38, shape: 'oval', rotate: Math.PI / 3, base: hex('#f3d852'), tip: hex('#fcf0a4'), grade: [0.1, 0.8], veins: 5, veinDark: 0.07, groove: 0.08, overlap: 0.18 },
			{ count: 13, length: 0.44, width: 0.13, shape: 'round', tipCut: 'round', rotate: 0.2, base: hex('#e88c0c'), tip: hex('#fbc02a'), grade: [0.45, 0.95], crinkle: 0.3, overlap: 0.3, groove: 0.15, jitter: 0.14 }
		],
		heart: { radius: 0.2, dark: hex('#b9660a'), light: hex('#e89a1a'), middle: hex('#f2d24a'), middleTo: 0.6, dots: 14 }
	},
	// Peony : ruffled petals in many rows, pink, a glimpse of gold at the heart
	{
		seed: 5,
		rings: [
			{ count: 8, length: 0.96, width: 0.42, shape: 'broad', tipCut: 'notch', notch: 0.06, base: hex('#e88bb0'), tip: hex('#f9cfdf'), grade: [0.1, 0.8], crinkle: 0.22, veins: 7, veinDark: 0.06, overlap: 0.34, jitter: 0.12 },
			{ count: 7, length: 0.82, width: 0.42, shape: 'broad', rotate: 0.32, base: hex('#e680a8'), tip: hex('#f7c5d8'), grade: [0.1, 0.8], crinkle: 0.24, veins: 7, veinDark: 0.06, overlap: 0.36, jitter: 0.14 },
			{ count: 7, length: 0.68, width: 0.4, shape: 'broad', rotate: 0.74, base: hex('#e375a0'), tip: hex('#f5bbd1'), grade: [0.1, 0.8], crinkle: 0.26, overlap: 0.38, jitter: 0.16 },
			{ count: 6, length: 0.54, width: 0.4, shape: 'broad', rotate: 0.2, base: hex('#df6a98'), tip: hex('#f2aec8'), grade: [0.1, 0.8], crinkle: 0.28, overlap: 0.4, jitter: 0.18 },
			{ count: 5, length: 0.4, width: 0.4, shape: 'broad', rotate: 0.6, base: hex('#da5f8f'), tip: hex('#efa0be'), grade: [0.1, 0.8], crinkle: 0.3, overlap: 0.4, jitter: 0.2 },
			{ count: 5, length: 0.27, width: 0.38, shape: 'broad', rotate: 1.0, base: hex('#d55688'), tip: hex('#ec94b6'), grade: [0.1, 0.8], crinkle: 0.3, overlap: 0.4, jitter: 0.2 }
		],
		heart: { radius: 0.09, dark: hex('#d9a31a'), light: hex('#f7d658'), dots: 24 }
	},
	// Wisteria : a raceme hanging from its stalk, pea flowers in mauve, opening from its top down to buds
	{
		seed: 6,
		stems: [{ points: WISTERIA_STEM, width: 0.016, color: GREEN }],
		florets: Array.from({ length: 34 }, (_, i) => {
			const t = i / 33;
			const [sx, sy] = along(WISTERIA_STEM, 0.08 + t * 0.92);
			const spread = mix(0.34, 0.03, t ** 0.8);
			const size = mix(0.2, 0.07, t ** 0.9);
			const side = (i % 2 ? 1 : -1) * (0.35 + rnd(i, 1) * 0.65);
			const violet = mix3(hex('#b7a2ee'), hex('#8468d6'), t * 0.8 + rnd(i, 3) * 0.2);
			return {
				spec:
					t > 0.82
						? budFloret(i, hex('#7b5fd0'), hex('#9b82e2'))
						: peaFloret(i, mix3(hex('#e9e0fb'), violet, 0.55), mix3(violet, hex('#6a4fc4'), 0.5)),
				x: sx + side * spread,
				y: Math.min(sy + (rnd(i, 2) - 0.5) * 0.05, 0.98 - size),
				size,
				turn: -side * 0.8 + (rnd(i, 4) - 0.5) * 0.5
			};
		})
	},
	// ----- Summer -----
	// Hydrangea : a round head of small four-petalled florets, blue turning to mauve across it ; darker between them
	// and toward its rim (a ball, seen from above)
	{
		seed: 7,
		shade: 0.3,
		florets: spiral(110, 0.8, (fx, fy, i) => {
			// (one colour sliding into the next across the head, each floret a touch its own)
			const across = clamp(0.5 + fx * 0.45 + fy * 0.25 + (rnd(i, 8) - 0.5) * 0.35);
			const base = mix3(hex('#c4d2f6'), hex('#dccdf2'), across);
			const tip = mix3(hex('#7397e6'), hex('#a488dc'), across);
			const rim = Math.hypot(fx, fy) / 0.8;
			return {
				spec: hydrangeaFloret(i * 1.37, base, tip),
				x: fx,
				y: fy,
				size: 0.125 + rnd(i, 5) * 0.025,
				tone: (1 - 0.34 * rim ** 2.2) * (0.9 + rnd(i, 6) * 0.14)
			};
		})
	},
	// Rose : a spiral of broad petals, each a little deeper toward the heart
	{
		seed: 8,
		rings: [
			{ count: 5, length: 0.96, width: 0.6, shape: 'broad', tipCut: 'round', base: hex('#f0a7b8'), tip: hex('#f8cdd6'), grade: [0.2, 0.95], veins: 9, veinDark: 0.05, overlap: 0.42, groove: 0, crinkle: 0.08 },
			{ count: 5, length: 0.8, width: 0.6, shape: 'broad', tipCut: 'round', rotate: 0.63, base: hex('#eb93a8'), tip: hex('#f5bcc8'), grade: [0.2, 0.95], overlap: 0.44, groove: 0, crinkle: 0.08 },
			{ count: 5, length: 0.64, width: 0.6, shape: 'broad', tipCut: 'round', rotate: 1.26, base: hex('#e57f98'), tip: hex('#f2a9b9'), grade: [0.2, 0.95], overlap: 0.46, groove: 0 },
			{ count: 5, length: 0.5, width: 0.56, shape: 'broad', tipCut: 'round', rotate: 1.89, base: hex('#df6c89'), tip: hex('#ee97aa'), grade: [0.2, 0.95], overlap: 0.48, groove: 0 },
			{ count: 5, length: 0.36, width: 0.54, shape: 'broad', tipCut: 'round', rotate: 2.52, base: hex('#d75a7a'), tip: hex('#e9859c'), grade: [0.2, 0.95], overlap: 0.5, groove: 0 },
			{ count: 5, length: 0.22, width: 0.5, shape: 'broad', tipCut: 'round', rotate: 3.15, base: hex('#cc4a6c'), tip: hex('#e2738d'), grade: [0.2, 0.95], overlap: 0.5, groove: 0 }
		],
		heart: { radius: 0.05, dark: hex('#b83a5c'), light: hex('#d9607e'), dots: 6 }
	},
	// Lavender : three stems, their spikes of small violet flowers in whorls
	{
		seed: 9,
		stems: LAVENDER_STEMS.map(({ points }) => ({ points, width: 0.013, color: hex('#8a9a78') })),
		florets: LAVENDER_STEMS.flatMap(({ points, from }, s) =>
			Array.from({ length: 22 }, (_, i) => {
				const t = from + (i / 21) * (1 - from);
				const [sx, sy] = along(points, t);
				const side = (i % 2 ? 1 : -1) * (0.3 + rnd(i + s * 40, 1) * 0.7);
				const taper = Math.sin(Math.PI * clamp((i + 2) / 25)) ** 0.6;
				return {
					spec: budFloret(
						i + s * 40,
						mix3(hex('#6f55b8'), hex('#8468cc'), rnd(i + s * 40, 2)),
						mix3(hex('#a78fe4'), hex('#c2b0f0'), rnd(i + s * 40, 3))
					),
					x: sx + side * 0.055 * taper,
					y: sy,
					size: 0.062 + 0.035 * taper,
					turn: rnd(i + s * 40, 4) * 6
				};
			})
		)
	},
	// Dahlia : rows upon rows of cupped, pointed petals, set like scales ; coral to gold
	{
		seed: 10,
		rings: [
			{ count: 13, length: 0.96, width: 0.19, shape: 'oval', base: hex('#ea5a3a'), tip: hex('#f8a94a'), grade: [0.2, 0.95], groove: 0.22, overlap: 0.3, jitter: 0.04 },
			{ count: 13, length: 0.84, width: 0.19, shape: 'oval', rotate: Math.PI / 13, base: hex('#e85238'), tip: hex('#f69e46'), grade: [0.2, 0.95], groove: 0.22, overlap: 0.32, jitter: 0.04 },
			{ count: 13, length: 0.72, width: 0.18, shape: 'oval', base: hex('#e44a38'), tip: hex('#f49242'), grade: [0.2, 0.95], groove: 0.22, overlap: 0.34, jitter: 0.04 },
			{ count: 11, length: 0.6, width: 0.18, shape: 'oval', rotate: Math.PI / 11, base: hex('#de4238'), tip: hex('#f0843e'), grade: [0.2, 0.95], groove: 0.22, overlap: 0.36, jitter: 0.04 },
			{ count: 9, length: 0.48, width: 0.18, shape: 'oval', base: hex('#d63a38'), tip: hex('#ea763c'), grade: [0.2, 0.95], groove: 0.22, overlap: 0.38, jitter: 0.04 },
			{ count: 8, length: 0.36, width: 0.17, shape: 'oval', rotate: Math.PI / 8, base: hex('#cc3238'), tip: hex('#e2683a'), grade: [0.2, 0.95], groove: 0.22, overlap: 0.4 },
			{ count: 6, length: 0.24, width: 0.17, shape: 'oval', base: hex('#c02c38'), tip: hex('#d85a38'), grade: [0.2, 0.95], groove: 0.22, overlap: 0.4 }
		],
		heart: { radius: 0.08, dark: hex('#a8242e'), light: hex('#d0503a'), dots: 12 }
	},
	// Lotus : pointed petals in three rows, white flushed with pink at their tips, the golden seed head
	{
		seed: 11,
		rings: [
			{ count: 8, length: 0.96, width: 0.3, shape: 'oval', base: hex('#fdf3f5'), tip: hex('#ec7aa4'), grade: [0.4, 1.02], veins: 7, veinDark: 0.12, veinColor: hex('#e88aae'), groove: 0.06, overlap: 0.2, jitter: 0.06 },
			{ count: 8, length: 0.78, width: 0.28, shape: 'oval', rotate: Math.PI / 8, base: hex('#fef6f6'), tip: hex('#f08fb2'), grade: [0.4, 1.02], veins: 7, veinDark: 0.12, veinColor: hex('#e88aae'), groove: 0.06, overlap: 0.22 },
			{ count: 6, length: 0.58, width: 0.26, shape: 'oval', rotate: 0.2, base: hex('#fff8f6'), tip: hex('#f4a4c0'), grade: [0.4, 1.02], veins: 5, veinDark: 0.1, veinColor: hex('#e88aae'), overlap: 0.24 }
		],
		stamens: { count: 30, length: 0.32, color: hex('#f3d868'), tip: hex('#f0b81e') },
		heart: { radius: 0.19, dark: hex('#9aa83a'), light: hex('#e9d75a'), middle: hex('#d6c84a'), rim: hex('#e8c02a'), dots: 12 }
	},
	// Sunflower : two rows of golden rays around a broad dark heart of florets, gold at its rim
	{
		seed: 12,
		rings: [
			{ count: 19, length: 0.97, width: 0.13, shape: 'oval', base: hex('#f0a000'), tip: hex('#ffd21e'), grade: [0.35, 0.95], veins: 3, veinDark: 0.1, groove: 0.1, jitter: 0.08, lean: 0.14 },
			{ count: 19, length: 0.88, width: 0.13, shape: 'oval', rotate: Math.PI / 19, base: hex('#eb9600'), tip: hex('#fcc81a'), grade: [0.35, 0.95], veins: 3, veinDark: 0.1, groove: 0.1, jitter: 0.08, lean: 0.14 }
		],
		heart: { radius: 0.47, dark: hex('#2a180a'), light: hex('#7c4c16'), middle: hex('#4a3410'), middleTo: 0.55, rim: hex('#b0781a'), dots: 62 }
	},
	// ----- Autumn -----
	// Chrysanthemum : a cushion of narrow incurved petals, rust to gold
	{
		seed: 13,
		rings: [
			{ count: 26, length: 0.96, width: 0.085, shape: 'strap', tipCut: 'round', base: hex('#9c3414'), tip: hex('#e2842a'), grade: [0.3, 1], groove: 0.2, jitter: 0.12, lean: 0.12 },
			{ count: 24, length: 0.82, width: 0.085, shape: 'strap', tipCut: 'round', rotate: 0.12, base: hex('#a63c16'), tip: hex('#e68e2c'), grade: [0.3, 1], groove: 0.2, jitter: 0.12, lean: 0.12 },
			{ count: 21, length: 0.67, width: 0.085, shape: 'strap', tipCut: 'round', rotate: 0.3, base: hex('#b04618'), tip: hex('#ea9a30'), grade: [0.3, 1], groove: 0.2, jitter: 0.14, lean: 0.14 },
			{ count: 17, length: 0.52, width: 0.085, shape: 'strap', tipCut: 'round', rotate: 0.05, base: hex('#cc6220'), tip: hex('#f4b83e'), grade: [0.3, 1], groove: 0.2, jitter: 0.16, lean: 0.16 },
			{ count: 13, length: 0.37, width: 0.08, shape: 'strap', tipCut: 'round', rotate: 0.4, base: hex('#d46e24'), tip: hex('#f6c248'), grade: [0.3, 1], groove: 0.2, jitter: 0.18, lean: 0.18 },
			{ count: 9, length: 0.22, width: 0.075, shape: 'strap', tipCut: 'round', rotate: 0.2, base: hex('#da7a28'), tip: hex('#f8cc52'), grade: [0.3, 1], groove: 0.2, jitter: 0.2, lean: 0.2 }
		],
		heart: { radius: 0.06, dark: hex('#a8a02a'), light: hex('#e0d04a'), dots: 14 }
	},
	// Cosmos : eight broad pink petals, toothed, grooved
	{
		seed: 14,
		rings: [
			{ count: 8, length: 0.95, width: 0.36, shape: 'wedge', tipCut: 'teeth', teeth: 1.5, notch: 0.09, base: hex('#f3c4dc'), tip: hex('#e0609a'), grade: [0.1, 0.75], veins: 4, veinDark: 0.1, groove: 0.06, overlap: 0.18 }
		],
		heart: { ...YELLOW_HEART, radius: 0.17 }
	},
	// Japanese anemone : rounded petals of a clear rose, deeper toward their tips and along their veins, each its own
	// (never a pale wash) ; a wide ring of golden stamens around a green button
	{
		seed: 15,
		rings: [
			{ count: 5, length: 0.96, width: 0.44, shape: 'broad', tipCut: 'notch', notch: 0.04, base: hex('#f3bcd0'), tip: hex('#d9689c'), grade: [0.05, 0.85], veins: 5, veinDark: 0.2, veinColor: hex('#b8457c'), overlap: 0.16, groove: 0.09, jitter: 0.12 },
			{ count: 3, length: 0.74, width: 0.42, shape: 'broad', tipCut: 'notch', notch: 0.04, rotate: 0.55, base: hex('#f7cfdd'), tip: hex('#e283ae'), grade: [0.05, 0.85], veins: 5, veinDark: 0.16, veinColor: hex('#c05488'), overlap: 0.1, groove: 0.08, jitter: 0.12 }
		],
		heart: { radius: 0.2, dark: hex('#c98a0c'), light: hex('#fbd338'), middle: hex('#7fae3c'), middleTo: 0.55, dots: 40 }
	},
	// Aster : two rows of fine violet rays around a golden heart
	{
		seed: 16,
		rings: [
			{ count: 34, length: 0.95, width: 0.05, shape: 'strap', tipCut: 'round', base: hex('#7f62d0'), tip: hex('#a88ce8'), grade: [0.2, 0.9], jitter: 0.12 },
			{ count: 28, length: 0.8, width: 0.05, shape: 'strap', tipCut: 'round', rotate: 0.1, base: hex('#8a6ed8'), tip: hex('#b49aee'), grade: [0.2, 0.9], jitter: 0.12 }
		],
		heart: { ...YELLOW_HEART, radius: 0.24, dots: 40 }
	},
	// Nerine : an umbel of spidery flowers, vivid pink, their petals narrow and waved, long stamens
	{
		seed: 17,
		florets: [
			...Array.from({ length: 6 }, (_, i) => {
				const a = (i / 6) * Math.PI * 2 + 0.3;
				return {
					spec: { ...NERINE, seed: 17 + i },
					x: Math.sin(a) * 0.48,
					y: Math.cos(a) * 0.48,
					size: 0.5,
					turn: a * 1.7,
					tone: 0.92 + rnd(i, 9) * 0.1
				};
			}),
			{ spec: { ...NERINE, seed: 29 }, x: 0.02, y: -0.03, size: 0.5, turn: 0.4 }
		]
	},
	// ----- Winter -----
	// Hellebore : five broad sepals, greenish white flushed with plum and freckled, a crown of pale stamens
	{
		seed: 18,
		rings: [
			{ count: 5, length: 0.95, width: 0.54, shape: 'broad', tipCut: 'round', base: hex('#b9c88a'), tip: hex('#f1ead9'), grade: [0.12, 0.5], veins: 7, veinDark: 0.12, veinColor: hex('#b0668a'), overlap: 0.32, groove: 0.03, jitter: 0.08, speckle: { color: hex('#8a2f5c'), to: 0.62, scale: 34 } }
		],
		stamens: { count: 26, length: 0.3, color: hex('#e9e2a8'), tip: hex('#f4ecc0') },
		heart: { radius: 0.13, dark: hex('#9ab04a'), light: hex('#d6dc8a'), middle: hex('#86a83e'), dots: 16 }
	},
	// Camellia : a formal double, its rounded petals laid like tiles to the very middle ; deep pink
	{
		seed: 19,
		rings: [
			{ count: 8, length: 0.96, width: 0.42, shape: 'broad', tipCut: 'notch', notch: 0.04, base: hex('#d53c62'), tip: hex('#ee7f97'), grade: [0.3, 1], veins: 7, veinDark: 0.05, overlap: 0.36, groove: 0, jitter: 0.04 },
			{ count: 8, length: 0.82, width: 0.42, shape: 'broad', rotate: Math.PI / 8, base: hex('#d23860'), tip: hex('#ec7892'), grade: [0.3, 1], overlap: 0.38, groove: 0, jitter: 0.04 },
			{ count: 7, length: 0.68, width: 0.42, shape: 'broad', rotate: 0.1, base: hex('#ce345c'), tip: hex('#e9708c'), grade: [0.3, 1], overlap: 0.4, groove: 0, jitter: 0.04 },
			{ count: 6, length: 0.55, width: 0.44, shape: 'broad', rotate: 0.5, base: hex('#c93058'), tip: hex('#e56886'), grade: [0.3, 1], overlap: 0.42, groove: 0 },
			{ count: 5, length: 0.42, width: 0.46, shape: 'broad', rotate: 0.2, base: hex('#c32c54'), tip: hex('#e06080'), grade: [0.3, 1], overlap: 0.44, groove: 0 },
			{ count: 6, length: 0.3, width: 0.44, shape: 'broad', rotate: 0.7, base: hex('#bc2850'), tip: hex('#da587a'), grade: [0.3, 1], overlap: 0.46, groove: 0 },
			{ count: 5, length: 0.18, width: 0.46, shape: 'broad', rotate: 0.3, base: hex('#b4244c'), tip: hex('#d25074'), grade: [0.3, 1], overlap: 0.46, groove: 0 }
		]
	},
	// Snowdrop : three long white outer tepals, three short inner ones tipped with green
	{
		seed: 20,
		rings: [
			{ count: 3, length: 0.96, width: 0.36, shape: 'oval', base: hex('#f2f4ea'), tip: hex('#fefefb'), grade: [0, 0.5], veins: 7, veinDark: 0.06, veinColor: hex('#c8d4b8'), groove: 0.06, jitter: 0.04 },
			{ count: 3, length: 0.38, width: 0.3, shape: 'round', tipCut: 'notch', notch: 0.2, rotate: Math.PI / 3, base: hex('#fbfcf6'), tip: hex('#74b052'), grade: [0.62, 0.9], veins: 5, veinDark: 0.12, veinColor: hex('#7ab05a'), jitter: 0.04 }
		],
		heart: { radius: 0.1, dark: hex('#d9a81c'), light: hex('#f6d954'), dots: 12 }
	},
	// Cyclamen : five petals swept back and twisted, magenta, a darker ring at their mouth
	{
		seed: 21,
		rings: [
			{ count: 5, length: 0.95, width: 0.3, shape: 'oval', twist: 0.75, base: hex('#e0559a'), tip: hex('#f6b4d2'), grade: [0.25, 1], veins: 3, veinDark: 0.1, veinColor: hex('#c0387e'), groove: 0.05, overlap: 0.16, jitter: 0.08, blotch: { color: hex('#7a1650'), to: 0.36 } }
		],
		heart: { radius: 0.1, dark: hex('#5a1040'), light: hex('#a83a78'), middle: hex('#f0d9a0'), dots: 10 }
	},
	// Winter jasmine : a bare green twig, arching, its small yellow stars
	{
		seed: 22,
		stems: JASMINE_STEMS.map((points, i) => ({ points, width: i ? 0.014 : 0.019, color: hex('#6b8a3c') })),
		florets: [
			[-0.4, -0.05, 0.3],
			[0.15, 0.2, 0.3],
			[0.7, 0.3, 0.26],
			[0.05, 0.7, 0.27],
			[0.6, -0.7, 0.27],
			[-0.2, 0.45, 0.2],
			[0.45, -0.3, 0.2],
			[-0.8, -0.42, 0.17]
		].map(([fx, fy, size], i) => ({ spec: { ...JASMINE, seed: 22 + i }, x: fx, y: fy, size, turn: i * 1.3 }))
	},
	// Heather : sprigs thick with tiny bells, pink to mauve
	{
		seed: 23,
		stems: HEATHER_STEMS.map((points) => ({ points, width: 0.012, color: hex('#6f7f4a') })),
		florets: HEATHER_STEMS.flatMap((points, s) =>
			Array.from({ length: s < 3 ? 26 : 13 }, (_, i) => {
				const t = 0.25 + (i / ((s < 3 ? 26 : 13) - 1)) * 0.75;
				const [sx, sy] = along(points, t);
				const side = (i % 2 ? 1 : -1) * (0.4 + rnd(i + s * 50, 1) * 0.6);
				const pink = mix3(hex('#d977b0'), hex('#b05aa6'), rnd(i + s * 50, 2));
				return {
					spec: budFloret(
						i + s * 50,
						pink.map((v) => v * 0.8),
						mix3(pink, hex('#f6d2e6'), 0.45)
					),
					x: clamp(sx + side * 0.05, -0.93, 0.93),
					y: clamp(sy, -0.93, 0.93),
					size: 0.07 - 0.02 * t,
					turn: rnd(i + s * 50, 3) * 6
				};
			})
		)
	}
];

// ---- Bake ----

const color = new Uint8Array(SIZE * SIZE * 4);
const pixel = 2 / CELL;
const started = performance.now();

FLOWERS.forEach((spec, index) => {
	const cx = (index % GRID) * CELL;
	const cy = Math.floor(index / GRID) * CELL;
	const sum = [0, 0, 0];
	let weight = 0;
	for (let j = 0; j < CELL; j++) {
		const y = (1 - ((j + 0.5) / CELL) * 2) * 1.04;
		for (let i = 0; i < CELL; i++) {
			const x = (((i + 0.5) / CELL) * 2 - 1) * 1.04;
			const [r, g, b, a] = paint(spec, x, y, pixel);
			const o = ((cy + j) * SIZE + cx + i) * 4;
			color[o] = Math.round(clamp(r) * 255);
			color[o + 1] = Math.round(clamp(g) * 255);
			color[o + 2] = Math.round(clamp(b) * 255);
			color[o + 3] = Math.round(clamp(a) * 255);
			sum[0] += r * a;
			sum[1] += g * a;
			sum[2] += b * a;
			weight += a;
		}
	}
	// (its average colour under the transparent texels : no dark halo once filtered)
	const average = sum.map((value) => Math.round((value / Math.max(weight, 1)) * 255));
	for (let j = 0; j < CELL; j++) {
		for (let i = 0; i < CELL; i++) {
			const o = ((cy + j) * SIZE + cx + i) * 4;
			const a = color[o + 3] / 255;
			for (let c = 0; c < 3; c++) color[o + c] = Math.round(color[o + c] * a + average[c] * (1 - a));
		}
	}
	if (!PREVIEW) console.log(`[meadow] ${index + 1}/${FLOWERS.length}`);
});

const raw = { raw: { width: SIZE, height: SIZE, channels: 4 } };
if (PREVIEW) {
	// (over the lawn's green, to judge them)
	await sharp(color, raw).flatten({ background: '#3c5a2a' }).png().toFile(process.argv[process.argv.indexOf('--preview') + 1]);
} else {
	await sharp(color, raw).webp({ quality: 90, alphaQuality: 100, effort: 6 }).toFile(`${OUT}/meadow.webp`);
	await sharp(color, raw)
		.resize(SIZE / 2, SIZE / 2, { kernel: 'lanczos3' })
		.webp({ quality: 90, alphaQuality: 100, effort: 6 })
		.toFile(`${OUT}/meadow-2k.webp`);
}
console.log(`[meadow] done in ${((performance.now() - started) / 1000).toFixed(1)} s`);
