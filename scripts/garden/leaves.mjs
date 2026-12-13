/**
 * Bakes the leaves that lie on the lawn, season by season (`public/assets/garden/litter.webp`, 4K, `litter-2k.webp`
 * and `litter-detail.webp`) : a grid of 5 × 5 cells, each one leaf seen from above, its stalk at the bottom of the cell :
 * - spring : ginkgo (green), Japanese maple (green), hosta, fern, heuchera (caramel), alocasia ;
 * - summer : monstera, caladium, colocasia, palm, canna, aralia ;
 * - autumn : Japanese maple (red), sweetgum, Virginia creeper, ginkgo (gold), parrotia, autumn fern ;
 * - winter : holly, eucalyptus, mahonia, skimmia, heuchera (silvered plum), bergenia ;
 * - and a second Japanese maple of autumn (orange).
 * The order of the cells is LEAVES in src/garden/world/Litter.ts.
 *
 * The colour (sRGB) and the outline (alpha) ; the detail : R the veins' relief, G how thin the sheet is (the light
 * through it), B a gloss.
 *
 * Usage : node scripts/garden/leaves.mjs [--preview out.png]   (--preview : a quick one at a quarter of the size)
 */

import { sharp, OUT, hash2, smooth, valueNoise, clamp, mix, smoothstep, PREVIEW, hex, RADIANS } from './lib.mjs';
import { weather } from './weather.mjs';
const SIZE = PREVIEW ? 1000 : 4000;
const GRID = 5;
const CELL = SIZE / GRID;
const DETAIL = 2000;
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
/** A tooth leaning forward (0 at its foot to 1 at its point), `count` of them along the blade */
const saw = (t, count) => (t * count - Math.floor(t * count)) ** 1.6;
/** A spine : a sharp point between two hollows */
const spine = (t, count, phase = 0) => 1 - Math.abs(Math.sin(Math.PI * (t * count + phase))) ** 0.55;

// ---- A blade : one leaf, or a leaflet, a lobe ----

/**
 * The half width of a blade along its length (t, 0 at its stem to 1 at its tip ; in the units of its own frame, where
 * it is 1.72 long), its teeth, and its side veins (how many, how steep, how they bend)
 */
const SHAPES = {
	eucalyptus: { width: (t) => 0.5 * Math.sin(Math.PI * t ** 0.9) ** 0.6 * (1 - 0.06 * t), teeth: () => 1, veins: 7, slope: 0.6, bend: 0.3 },
	hosta: {
		width: (t) => 0.56 * Math.sin(Math.PI * t ** 0.6) ** 0.8 * (1 - 0.3 * t) + 0.01,
		teeth: (t) => 1 + 0.012 * Math.sin(t * 40),
		veins: 13,
		slope: 0.2,
		bend: 1.9
	},
	canna: { width: (t) => 0.42 * Math.sin(Math.PI * t ** 0.85) ** 0.7, teeth: () => 1, veins: 22, slope: 1.1, bend: -0.5 },
	skimmia: { width: (t) => 0.33 * Math.sin(Math.PI * t ** 1.1) ** 0.75, teeth: () => 1, veins: 9, slope: 0.9, bend: 0.3 },
	bergenia: {
		width: (t) => 0.6 * Math.sin(Math.PI * t ** 0.92) ** 0.5 * (1 - 0.04 * t),
		teeth: (t) => 1 + 0.018 * Math.cos(t * Math.PI * 2 * 12),
		veins: 7,
		slope: 0.8,
		bend: 0.5
	},
	parrotia: {
		width: (t) => 0.5 * Math.sin(Math.PI * t ** 1.3) ** 0.7,
		teeth: (t) => 1 + 0.04 * Math.cos(t * Math.PI * 2 * 5.5) * smoothstep(0.35, 0.6, t),
		veins: 7,
		slope: 0.85,
		bend: 0.3
	},
	holly: {
		width: (t) => 0.37 * Math.sin(Math.PI * t) ** 0.55,
		teeth: (t) => 0.7 + 0.46 * spine(t, 4.5, 0.25) * smoothstep(0, 0.1, t),
		veins: 4.5,
		slope: 0.8,
		bend: 0.2
	},
	mahonia: {
		width: (t) => 0.4 * Math.sin(Math.PI * t ** 0.85) ** 0.55,
		teeth: (t) => 0.68 + 0.5 * spine(t, 3.5, 0.3) * smoothstep(0, 0.12, t),
		veins: 3.5,
		slope: 0.8,
		bend: 0.2
	},
	monstera: {
		width: (t) => 0.78 * Math.sin(Math.PI * t ** 0.52) ** 0.62 * (1 - 0.22 * t),
		teeth: () => 1,
		veins: 7,
		slope: 0.62,
		bend: 0.35,
		slits: { from: 0.4, width: 0.036, holes: 0.2 }
	},
	// An arrowhead : widest by its foot, a long point, its edge scalloped between the veins
	alocasia: {
		width: (t) => 0.5 * t ** 0.3 * (1 - t) ** 0.8 * 1.5 + 0.01,
		teeth: (t) => 1 + 0.07 * Math.cos(t * Math.PI * 2 * 6) * smoothstep(0.05, 0.2, t),
		veins: 6,
		slope: 0.8,
		bend: 0.5
	},
	// (the parts of the compound leaves)
	pinna: {
		width: (t) => 0.3 * (1 - t) ** 0.55 * Math.min(1, t * 9 + 0.55),
		teeth: (t) => 1 - 0.34 * Math.abs(Math.sin(Math.PI * t * 8.5)) ** 0.8,
		veins: 8.5,
		slope: 0.9,
		bend: 0
	},
	palm: { width: (t) => 0.085 * Math.sin(Math.PI * t ** 0.6) ** 0.45 * (1 - 0.25 * t) + 0.004, teeth: () => 1, veins: 0, slope: 1, bend: 0 },
	creeper: {
		width: (t) => 0.5 * Math.sin(Math.PI * t ** 0.95) ** 0.8 * (1 - 0.22 * t),
		teeth: (t) => 1 + 0.13 * saw(t, 7) * smoothstep(0.22, 0.4, t),
		veins: 7,
		slope: 1,
		bend: 0.2
	},
	maple: {
		width: (t) => 0.27 * Math.sin(Math.PI * t ** 0.66) ** 0.85 + 0.014,
		teeth: (t) => 1 + 0.22 * saw(t, 10) * smoothstep(0.2, 0.36, t),
		veins: 10,
		slope: 1.3,
		bend: 0
	},
	sweetgum: {
		width: (t) => 0.52 * t ** 0.5 * (1 - t) ** 0.85 * 1.5 + 0.02,
		teeth: (t) => 1 + 0.05 * saw(t, 16),
		veins: 8,
		slope: 1.1,
		bend: 0.1
	},
	aralia: { width: (t) => 0.4 * Math.sin(Math.PI * t ** 0.95) ** 0.7 + 0.02, teeth: (t) => 1 + 0.03 * saw(t, 9) * smoothstep(0.5, 0.7, t), veins: 9, slope: 1.1, bend: 0.2 }
};

/**
 * A look : the body, its blotches, its rim (and how much of it : `dry`), its veins (a multiplier, or a colour), its
 * spots ; stripes along its side veins (a canna) ; `gloss`
 */
const paintBlade = (shape, look, seed, x, y, pixel, t, ax, side, half) => {
	const y0 = -0.78;
	const y1 = 0.94;
	const inside = (half - ax) / Math.max(half, 1e-4);
	// The colour : the body, blotched ; another tone toward the rim and the tip ; a few spots
	const n = fbm(x * 3.2 + seed, y * 3.2, seed, 5);
	const fine = fbm(x * 22 + seed, y * 22, seed + 3, 3);
	let color = mix3(look.body, look.blotch, smoothstep(0.38, 0.75, n));
	const dry = (smoothstep(look.rimWidth ?? 0.22, 0, inside + (fine - 0.5) * 0.18) * 0.85 + smoothstep(0.82, 1, t) * 0.3) * (look.dry ?? 1);
	color = mix3(color, look.rim, clamp(dry));
	if (look.spots !== 0) {
		const { point } = voronoi(x * 26 + seed, y * 26, seed + 11);
		const spots = smoothstep(0.16, 0.08, point) * (hash2(Math.floor(x * 26 + seed), Math.floor(y * 26), seed) > 0.82 ? 1 : 0);
		color = mix3(color, look.rim, spots * (look.spots ?? 0.7));
	}
	color = color.map((c) => c * (0.92 + fine * 0.16));

	// The veins : the midrib, the side veins curving to the edge, a fine network between them
	const midWidth = (0.012 * (1.3 - t) + 0.002) * (look.midrib ?? 1);
	const midrib = smoothstep(midWidth + pixel, midWidth - pixel * 0.5, ax) * smoothstep(1, 0.9, t);
	let sideVeins = 0;
	let band = 0;
	if (shape.veins > 0) {
		const along = y - shape.slope * ax - shape.bend * ax * ax;
		const spacing = (y1 - y0) / shape.veins;
		const phase = (along - y0) / spacing + (side ? 0.5 : 0) * 0.35;
		const nearest = Math.abs(phase - Math.round(phase)) * spacing * Math.cos(Math.atan(shape.slope));
		const sideWidth = 0.006 * (1 - ax / Math.max(half, 1e-3)) + 0.0015;
		sideVeins =
			smoothstep(sideWidth + pixel, sideWidth - pixel * 0.5, nearest) *
			smoothstep(0.98, 0.7, ax / Math.max(half, 1e-3)) *
			smoothstep(0.02, 0.1, t) *
			smoothstep(1, 0.85, t);
		// (stripes between the veins)
		band = 0.5 + 0.5 * Math.cos(phase * Math.PI * 2);
	}
	const { edge } = voronoi(x * 38 + seed, y * 38, seed + 7);
	const network = smoothstep(0.07, 0.02, edge) * 0.35 * smoothstep(0.95, 0.6, ax / Math.max(half, 1e-3));
	if (look.stripe) color = mix3(color, look.stripe.color, smoothstep(0.35, 0.8, band + (fine - 0.5) * 0.3) * look.stripe.strength);
	const veins = Math.max(midrib, sideVeins * 0.85, network * (look.network ?? 1));
	color = Array.isArray(look.vein)
		? mix3(color, look.vein, Math.max(midrib, sideVeins * 0.8) * (look.veinStrength ?? 0.75))
		: color.map((c) => Math.min(1, c * mix(1, look.vein ?? 1.1, veins)));

	return {
		color,
		relief: Math.max(midrib, sideVeins * 0.75, network * 0.5),
		thin: (1 - Math.max(midrib, sideVeins * 0.6) * 0.7) * (1 - dry * 0.35),
		gloss: (look.gloss ?? 0.35) + fine * 0.3 - dry * 0.2
	};
};

/**
 * Paints one blade at a point of its own frame (x across ; y along, -0.78 at its stem's end to 0.94 at its tip) :
 * [r, g, b, alpha, relief, thin, gloss]
 */
function blade(shapeName, look, seed, x, y, pixel, { stalk: withStalk = true } = {}) {
	const shape = SHAPES[shapeName];
	const y0 = -0.78;
	const y1 = 0.94;
	const t = (y - y0) / (y1 - y0);
	const lean = 0.035 * Math.sin(t * Math.PI) * (hash2(seed, 3, 9) - 0.5) * 2;
	const sx = x - lean;
	const ax = Math.abs(sx);
	const side = sx < 0 ? 0 : 1;

	// The petiole : a thin stalk below the blade
	const stalkWidth = 0.014 * (1 - clamp((y + 1) / 0.3) * 0.3);
	const stalk = withStalk && y < y0 + 0.02 && y > -0.97 ? smoothstep(stalkWidth + pixel, stalkWidth - pixel, Math.abs(x)) : 0;
	let alpha = stalk;
	let relief = stalk * 0.8;
	let color = mix3(look.rim, look.body, 0.5);
	let thin = 0.2;
	let gloss = 0.3;

	if (t > 0 && t < 1) {
		const asym = 1 + (side ? 0.04 : -0.04) * Math.sin(t * Math.PI);
		const ragged = 1 + (fbm(t * 9, side * 7.3, seed + 5, 3) - 0.5) * 0.06;
		const half = shape.width(t) * shape.teeth(t) * asym * ragged;
		let cover = smoothstep(-pixel, pixel, half - ax);
		if (shape.slits && cover > 0) {
			// Slit between its side veins, from its edge in ; a hole by its midrib in each band
			const along = y - shape.slope * ax - shape.bend * ax * ax;
			const spacing = (y1 - y0) / shape.veins;
			const phase = (along - y0) / spacing + (side ? 0.5 : 0) * 0.35 + 0.5;
			const across = Math.abs(phase - Math.round(phase)) * spacing * Math.cos(Math.atan(shape.slope));
			const band = Math.round(phase);
			const inner = half * (shape.slits.from + hash2(band, side, seed) * 0.12);
			const d = ax >= inner ? across : Math.hypot(across, ax - inner);
			const width = shape.slits.width * (0.6 + 0.7 * clamp((ax - inner) / Math.max(half - inner, 1e-3)));
			const within = smoothstep(0.1, 0.2, t) * smoothstep(0.93, 0.84, t);
			cover *= mix(1, smoothstep(width - pixel, width + pixel, d), within);
			const hole = Math.hypot((ax - half * shape.slits.holes) / 0.05, across / 0.022);
			if (hash2(band, side + 2, seed) > 0.35) cover *= mix(1, smoothstep(1 - pixel * 30, 1 + pixel * 30, hole), within);
		}
		alpha = Math.max(alpha, cover);
		if (cover > 0) {
			const painted = paintBlade(shape, look, seed, x, y, pixel, t, ax, side, half);
			color = stalk > 0 && cover < 1 ? mix3(look.rim, painted.color, cover) : painted.color;
			relief = Math.max(relief, painted.relief * cover);
			thin = painted.thin * cover;
			gloss = painted.gloss;
		}
	}
	return [color[0], color[1], color[2], alpha, relief, thin, gloss];
}

/**
 * A leaf of several blades (leaflets on a rachis, lobes from one point) : its stems ({ points, width }), a web between
 * the feet of its lobes ({ x, y, radius }), then its parts ({ x, y, angle (degrees, 0 up), length, shape, look, seed }),
 * each painted over the ones before
 */
function compound(spec, look, seed, x, y, pixel) {
	let out = [...look.body, 0, 0, 0.2, 0.3];
	const over = (next) => {
		const a = next[3];
		if (a <= 0) return;
		out = [mix(out[0], next[0], a), mix(out[1], next[1], a), mix(out[2], next[2], a), Math.max(out[3], a), mix(out[4], next[4], a), mix(out[5], next[5], a), mix(out[6], next[6], a)];
	};
	if (spec.web) {
		const r = Math.hypot(x - spec.web.x, y - spec.web.y);
		const cover = smoothstep(spec.web.radius + pixel, spec.web.radius - pixel, r);
		const fine = fbm(x * 22 + seed, y * 22, seed + 3, 3);
		over([...look.body.map((c) => c * (0.92 + fine * 0.16)), cover, 0.1, 0.8, look.gloss ?? 0.35]);
	}
	for (const part of spec.parts) {
		const a = part.angle * RADIANS;
		const dx = x - part.x;
		const dy = y - part.y;
		const scale = 1.72 / part.length;
		const ly = -0.78 + (dx * Math.sin(a) + dy * Math.cos(a)) * scale;
		const lx = (dx * Math.cos(a) - dy * Math.sin(a)) * scale;
		if (ly < -0.8 || ly > 0.96 || Math.abs(lx) > 0.95) continue;
		over(blade(part.shape, part.look ?? look, seed + (part.seed ?? 0), lx, ly, pixel * scale, { stalk: false }));
	}
	for (const stem of spec.stems ?? []) {
		let nearest = 9;
		let at = 0;
		for (let i = 0; i < stem.points.length - 1; i++) {
			const [ax, ay] = stem.points[i];
			const [bx, by] = stem.points[i + 1];
			const dx = bx - ax;
			const dy = by - ay;
			const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy));
			const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
			if (d < nearest) {
				nearest = d;
				at = (i + t) / (stem.points.length - 1);
			}
		}
		const width = stem.width * (1 - at * (stem.taper ?? 0.6));
		const cover = smoothstep(width + pixel, width - pixel, nearest);
		over([...(stem.color ?? look.rim), cover, 0.9, 0.2, 0.3]);
	}
	return out;
}

/** Lobes fanned from one point : [angle, length] each, their web, the petiole below */
const palmate = (shape, lobes, { x = 0, y = -0.42, web = 0.16 } = {}) => ({
	web: { x, y: y + web * 0.5, radius: web },
	parts: lobes.map(([angle, length], i) => ({ x, y, angle, length, shape, seed: i * 5 })),
	stems: [{ points: [[x, y + 0.02], [x + 0.02, -0.97]], width: 0.016, taper: 0.2 }]
});

/** Leaflets in pairs along a rachis, from its foot to its tip (and one at its tip) */
const pinnate = (shape, pairs, { from = -0.62, to = 0.72, length, angle, lean = 0, tip = true }) => {
	const parts = [];
	const rachis = (t) => [lean * Math.sin(t * Math.PI * 0.5) * (to - from), mix(from, to, t)];
	for (let i = 0; i < pairs; i++) {
		const t = i / (pairs - 1 + (tip ? 0.6 : 0));
		const [x, y] = rachis(t);
		for (const side of [-1, 1]) parts.push({ x, y, angle: side * angle(t) + lean * 30 * t, length: length(t), shape, seed: i * 2 + (side > 0 ? 1 : 0) });
	}
	if (tip) {
		const [x, y] = rachis(1);
		parts.push({ x, y: y - length(1) * 0.2, angle: lean * 30, length: length(1) * 1.25, shape, seed: 99 });
	}
	return {
		parts,
		stems: [{ points: Array.from({ length: 9 }, (_, i) => (i === 0 ? [0.01, -0.97] : rachis((i - 1) / 7))), width: 0.017, taper: 0.7 }]
	};
};

// ---- A leaf around its stalk : a heart, an arrow, a shield ----

/** A radius by the angle from the tip (degrees, 0..180), smoothly through its points */
const profile = (points) => (degrees) => {
	for (let i = 0; i < points.length - 1; i++) {
		if (degrees <= points[i + 1][0]) return mix(points[i][1], points[i + 1][1], smooth(clamp((degrees - points[i][0]) / (points[i + 1][0] - points[i][0]))));
	}
	return points[points.length - 1][1];
};

/**
 * A leaf drawn around the point its ribs fan from : { cy, scale, radius (a profile), wave, waves, ragged, ribs (degrees
 * from the tip, each side), ribWidth, slits ({ at, depth, width }), holes ({ at, reach, long, wide }) } ; its look as a
 * blade's, plus `center` ({ color, to, strength }), `speck` ({ color, amount }) and its ribs' own colour (`vein`)
 */
function polar(spec, look, seed, x, y, pixel) {
	const dx = x;
	const dy = y - spec.cy;
	const r = Math.hypot(dx, dy);
	const theta = Math.atan2(dx, dy);
	const degrees = Math.abs(theta) / RADIANS;
	const side = theta < 0 ? -1 : 1;
	const wave =
		1 +
		(spec.wave ?? 0) * Math.sin(degrees * RADIANS * (spec.waves ?? 9) + seed * side) +
		(fbm(degrees * 0.07, side * 3 + seed, seed, 2) - 0.5) * (spec.ragged ?? 0.04);
	const R = spec.radius(degrees) * wave * spec.scale;
	let alpha = smoothstep(-pixel, pixel, R - r);

	/** Along and across a ray from the centre, on this side */
	const ray = (at) => {
		const phi = at * RADIANS * side;
		const ux = Math.sin(phi);
		const uy = Math.cos(phi);
		return { along: dx * ux + dy * uy, across: Math.abs(dx * uy - dy * ux) };
	};
	for (const slit of spec.slits ?? []) {
		const { along, across } = ray(slit.at);
		const reach = spec.radius(slit.at) * spec.scale;
		const start = reach * (1 - slit.depth);
		const d = along >= start ? across : Math.hypot(along - start, across);
		const width = slit.width * (0.55 + 0.75 * clamp((along - start) / (reach - start)));
		alpha *= smoothstep(width - pixel, width + pixel, d);
	}
	for (const hole of spec.holes ?? []) {
		const { along, across } = ray(hole.at);
		const reach = spec.radius(hole.at) * spec.scale * hole.reach;
		const e = Math.hypot((along - reach) / hole.long, across / hole.wide);
		alpha *= smoothstep(1 - pixel / hole.wide, 1 + pixel / hole.wide, e);
	}

	// Its stalk, from the notch down
	const foot = spec.cy - spec.radius(180) * spec.scale;
	const stalk = y < foot + 0.04 && y > -0.97 ? smoothstep(0.016 + pixel, 0.016 - pixel, Math.abs(x)) : 0;
	if (alpha <= 0 && stalk <= 0) return [...look.body, 0, 0, 0.2, 0.3];

	// Its ribs, fanning from the centre, thinner as they go ; a fine network between them
	let rib = 0;
	for (const at of spec.ribs) {
		const { along, across } = ray(at);
		if (along <= 0) continue;
		const reach = spec.radius(at) * spec.scale;
		const width = (spec.ribWidth ?? 0.016) * (1.15 - along / reach) + 0.002;
		rib = Math.max(rib, smoothstep(width + pixel, width - pixel * 0.5, across) * smoothstep(reach * 0.99, reach * 0.82, along));
		// (and their side veins, feathering off them)
		const feather = Math.abs(Math.sin((along / reach) * Math.PI * (spec.feathers ?? 7) - across * 9));
		const fine = smoothstep(0.1, 0, feather) * smoothstep(0.3, 0.04, across / reach) * smoothstep(0.06, 0.2, along / reach) * 0.45;
		rib = Math.max(rib, fine * smoothstep(R * 0.96, R * 0.75, r));
	}
	const n = fbm(x * 3.2 + seed, y * 3.2, seed, 5);
	const fine = fbm(x * 22 + seed, y * 22, seed + 3, 3);
	const rel = r / Math.max(R, 1e-3);
	let color = mix3(look.body, look.blotch, smoothstep(0.38, 0.75, n));
	if (look.center) {
		const centre = smoothstep(look.center.to, look.center.to * 0.5, rel + (fbm(x * 7 + seed, y * 7, seed + 9, 3) - 0.5) * 0.3);
		color = mix3(color, look.center.color, centre * (look.center.strength ?? 1));
	}
	if (look.speck) {
		const { point } = voronoi(x * 15 + seed, y * 15, seed + 21);
		const there = hash2(Math.floor(x * 15 + seed), Math.floor(y * 15), seed + 22) < look.speck.amount ? 1 : 0;
		color = mix3(color, look.speck.color, smoothstep(0.3, 0.16, point) * there * smoothstep(0.95, 0.7, rel));
	}
	const rim = smoothstep(look.rimWidth ?? 0.1, 0, (R - r) / spec.scale + (fine - 0.5) * 0.05) * (look.dry ?? 0.6);
	color = mix3(color, look.rim, clamp(rim));
	color = color.map((c) => c * (0.92 + fine * 0.16));
	const { edge } = voronoi(x * 38 + seed, y * 38, seed + 7);
	const network = smoothstep(0.07, 0.02, edge) * 0.3 * (look.network ?? 1);
	color = Array.isArray(look.vein)
		? mix3(color, look.vein, rib * (look.veinStrength ?? 0.8))
		: color.map((c) => Math.min(1, c * mix(1, look.vein ?? 1.1, Math.max(rib, network))));
	if (Array.isArray(look.vein)) color = color.map((c) => c * (1 - network * 0.12));
	if (stalk > alpha) color = look.stalk ?? look.rim;
	const a = Math.max(alpha, stalk);
	return [color[0], color[1], color[2], a, Math.max(rib, network * 0.5, stalk * 0.8) * a, alpha * (1 - rib * 0.6), (look.gloss ?? 0.4) + fine * 0.3];
}

const HEART = {
	cy: -0.06,
	scale: 0.88,
	radius: profile([[0, 1.12], [10, 0.98], [28, 0.88], [55, 0.82], [90, 0.82], [125, 0.88], [150, 0.92], [166, 0.74], [180, 0.3]]),
	ribs: [0, 38, 78, 118, 152],
	ragged: 0.03
};
const SHIELD = {
	cy: -0.1,
	scale: 0.86,
	radius: (degrees) => 0.88 * (1 + 0.08 * Math.cos(degrees * RADIANS * 7)) * (1 + 0.02 * Math.cos(degrees * RADIANS * 35)) * mix(1, 0.34, smoothstep(152, 180, degrees)),
	ribs: [0, 26, 51, 77, 103, 129, 154],
	ragged: 0.02,
	feathers: 5
};
/** A ginkgo leaf : a fan from its stalk, notched in its middle, its edge softly waved, fine veins fanning out */
function ginkgo(seed, x, y, pixel, look) {
	const bx = x;
	const by = y + 0.78;
	const r = Math.hypot(bx, by);
	const a = Math.atan2(bx, by);
	const spread = 0.68 * smoothstep(0, 0.45, r);
	const notch = smoothstep(0.1, 0, Math.abs(a)) * 0.16;
	const reach = 1.4 * (1 - notch) * (1 + Math.sin(a * 13 + seed) * 0.018 + (fbm(a * 4, seed, seed, 2) - 0.5) * 0.04);
	const cover = smoothstep(-pixel, pixel, Math.min(reach - r, (spread - Math.abs(a)) * r)) * (r > 0.02 ? 1 : 0);
	const stalkWidth = 0.016;
	const stalk = y < -0.76 && y > -0.98 ? smoothstep(stalkWidth + pixel, stalkWidth - pixel, Math.abs(x)) : 0;
	const alpha = Math.max(cover, stalk);
	let color = mix3(look.base, look.body, smoothstep(0.2, 1.3, r));
	color = mix3(color, look.rim, smoothstep(1.15, 1.4, r + (fbm(a * 9, r * 3, seed + 1, 3) - 0.5) * 0.2) * 0.6);
	const veins = smoothstep(0.86, 1, Math.cos(a * 46 + fbm(a * 2, r * 2, seed, 2) * 2)) * smoothstep(0.15, 0.4, r);
	color = color.map((c) => c * (1 - veins * 0.12) * (0.94 + fbm(x * 24, y * 24, seed + 2, 2) * 0.1));
	if (stalk > cover) color = look.rim;
	return [...color, alpha, veins * 0.7, cover * 0.9, 0.3];
}

// ---- The looks ----

const GREEN_VEIN = 1.16;
const LOOKS = {
	ginkgoGreen: { base: hex('#7fa23c'), body: hex('#a9c552'), rim: hex('#8fb040') },
	ginkgoGold: { base: hex('#b9a83a'), body: hex('#f4d044'), rim: hex('#c98c22') },
	mapleGreen: { body: hex('#8fb844'), blotch: hex('#a6c954'), rim: hex('#c0723a'), dry: 0.35, vein: GREEN_VEIN, spots: 0, gloss: 0.4 },
	mapleRed: { body: hex('#c42a1e'), blotch: hex('#e0522a'), rim: hex('#7e1418'), dry: 0.6, vein: 1.2, spots: 0.3 },
	mapleOrange: { body: hex('#ea7a1c'), blotch: hex('#f4a82c'), rim: hex('#b8401a'), dry: 0.6, vein: 1.15, spots: 0.3 },
	hosta: { body: hex('#5f8f58'), blotch: hex('#74a468'), rim: hex('#e8e6b8'), rimWidth: 0.2, dry: 1, vein: 0.82, spots: 0, gloss: 0.3, network: 0.3 },
	fern: { body: hex('#5f9a3c'), blotch: hex('#7ab04a'), rim: hex('#4a7a30'), dry: 0.3, vein: 1.1, spots: 0, network: 0.4 },
	fernBronze: { body: hex('#b0662a'), blotch: hex('#d08a3a'), rim: hex('#7a3a1a'), dry: 0.5, vein: 1.15, spots: 0.3, network: 0.4 },
	heucheraCaramel: { body: hex('#c98a4a'), blotch: hex('#e0a860'), rim: hex('#a85a3a'), vein: hex('#8a3a34'), veinStrength: 0.6, center: { color: hex('#d9785a'), to: 0.5, strength: 0.5 }, gloss: 0.35 },
	heucheraPlum: { body: hex('#5a2f52'), blotch: hex('#8a6a8a'), rim: hex('#3c1c38'), vein: hex('#2a1228'), veinStrength: 0.8, center: { color: hex('#b9b2c2'), to: 0.8, strength: 0.42 }, speck: { color: hex('#c8c2d0'), amount: 0.35 }, gloss: 0.5 },
	alocasia: { body: hex('#24553a'), blotch: hex('#2f6644'), rim: hex('#1a4230'), dry: 0.5, vein: hex('#cfe0c4'), veinStrength: 0.75, midrib: 1.5, spots: 0, gloss: 0.75, network: 0.25 },
	monstera: { body: hex('#2f6a36'), blotch: hex('#3f7f40'), rim: hex('#24542c'), dry: 0.4, vein: hex('#8fbf6a'), veinStrength: 0.55, spots: 0, gloss: 0.8, network: 0.4 },
	caladium: { body: hex('#3f8a48'), blotch: hex('#56a054'), rim: hex('#2f7038'), dry: 0.5, vein: hex('#d6304e'), veinStrength: 0.9, center: { color: hex('#f08aa6'), to: 0.78, strength: 0.95 }, speck: { color: hex('#fbe6ea'), amount: 0.3 }, gloss: 0.4 },
	colocasia: { body: hex('#2a2030'), blotch: hex('#3c2c44'), rim: hex('#1c1622'), dry: 0.4, vein: hex('#6f5a78'), veinStrength: 0.55, center: { color: hex('#46384e'), to: 0.6, strength: 0.6 }, gloss: 0.6, network: 0.5 },
	palm: { body: hex('#4f8f3c'), blotch: hex('#66a54a'), rim: hex('#3c7030'), dry: 0.3, vein: 0.85, spots: 0, midrib: 0.7, network: 0, gloss: 0.6 },
	canna: { body: hex('#5a2a38'), blotch: hex('#7a3440'), rim: hex('#3c1c28'), dry: 0.4, vein: hex('#e8964a'), veinStrength: 0.5, stripe: { color: hex('#d9704a'), strength: 0.55 }, spots: 0, gloss: 0.55, network: 0.2 },
	aralia: { body: hex('#2c6a34'), blotch: hex('#3c7f40'), rim: hex('#22542a'), dry: 0.4, vein: hex('#a8cf7a'), veinStrength: 0.6, spots: 0, gloss: 0.8, network: 0.4 },
	sweetgum: { body: hex('#d8421c'), blotch: hex('#f0a020'), rim: hex('#6a1c3a'), dry: 0.75, rimWidth: 0.3, vein: 1.2, spots: 0.4 },
	creeper: { body: hex('#b01c24'), blotch: hex('#d83a28'), rim: hex('#6a101c'), dry: 0.5, vein: hex('#f0a060'), veinStrength: 0.4, spots: 0.3, gloss: 0.4 },
	parrotia: { body: hex('#d8762a'), blotch: hex('#b02a3a'), rim: hex('#5a1c4a'), dry: 0.7, rimWidth: 0.3, vein: 1.2, spots: 0.5 },
	holly: { body: hex('#1f5a2c'), blotch: hex('#2c6c36'), rim: hex('#184824'), dry: 0.5, vein: hex('#7fb060'), veinStrength: 0.45, spots: 0, gloss: 0.9, network: 0.3 },
	eucalyptus: { body: hex('#7fa39a'), blotch: hex('#9cb8b0'), rim: hex('#6a867c'), dry: 0.5, vein: 1.12, spots: 0.15, gloss: 0.25 },
	mahonia: { body: hex('#2a5e30'), blotch: hex('#3c6e34'), rim: hex('#8a2a24'), dry: 0.5, rimWidth: 0.26, vein: hex('#9abf6a'), veinStrength: 0.4, spots: 0, gloss: 0.85, network: 0.3 },
	skimmia: { body: hex('#2f6a38'), blotch: hex('#3f7c44'), rim: hex('#7a3a34'), dry: 0.35, rimWidth: 0.12, vein: hex('#9ac470'), veinStrength: 0.45, spots: 0, gloss: 0.8, network: 0.3 },
	bergenia: { body: hex('#8a2a34'), blotch: hex('#5a6a34'), rim: hex('#5a1626'), dry: 0.6, vein: hex('#d9806a'), veinStrength: 0.45, spots: 0.2, gloss: 0.75 }
};

const MAPLE = palmate('maple', [[-108, 0.46], [108, 0.46], [-70, 0.84], [70, 0.84], [-35, 1.1], [35, 1.1], [0, 1.28]], { y: -0.38, web: 0.24 });
const SWEETGUM = palmate('sweetgum', [[-122, 0.62], [122, 0.62], [-62, 1.02], [62, 1.02], [0, 1.24]], { y: -0.3, web: 0.26 });
const CREEPER = palmate('creeper', [[-108, 0.66], [108, 0.66], [-52, 1.0], [52, 1.0], [0, 1.18]], { y: -0.28, web: 0.05 });
const ARALIA = palmate('aralia', [[-118, 0.6], [118, 0.6], [-80, 0.9], [80, 0.9], [-40, 1.1], [40, 1.1], [0, 1.2]], { y: -0.3, web: 0.44 });
const FERN = pinnate('pinna', 15, { from: -0.66, to: 0.74, lean: 0.06, length: (t) => 0.66 * (1 - t) ** 0.72 * Math.min(1, 0.5 + t * 4) + 0.06, angle: (t) => 72 - 24 * t });
const PALM = pinnate('palm', 19, { from: -0.6, to: 0.78, lean: -0.05, length: (t) => 0.86 * (1 - t * 0.55) * Math.min(1, 0.6 + t * 3), angle: (t) => 62 - 30 * t });
const MAHONIA = pinnate('mahonia', 5, { from: -0.5, to: 0.42, length: () => 0.6, angle: (t) => 72 - 14 * t });

// ---- Bake ----

const CELLS = [
	// Spring
	(x, y, p) => ginkgo(5, x, y, p, LOOKS.ginkgoGreen),
	(x, y, p) => compound(MAPLE, LOOKS.mapleGreen, 11, x, y, p),
	(x, y, p) => blade('hosta', LOOKS.hosta, 17, x, y, p),
	(x, y, p) => compound(FERN, LOOKS.fern, 23, x, y, p),
	(x, y, p) => polar(SHIELD, LOOKS.heucheraCaramel, 29, x, y, p),
	(x, y, p) => blade('alocasia', LOOKS.alocasia, 31, x, y, p),
	// Summer
	(x, y, p) => blade('monstera', LOOKS.monstera, 37, x, y, p),
	(x, y, p) => polar(HEART, LOOKS.caladium, 41, x, y, p),
	(x, y, p) => polar({ ...HEART, wave: 0.02, waves: 11 }, LOOKS.colocasia, 43, x, y, p),
	(x, y, p) => compound(PALM, LOOKS.palm, 47, x, y, p),
	(x, y, p) => blade('canna', LOOKS.canna, 53, x, y, p),
	(x, y, p) => compound(ARALIA, LOOKS.aralia, 59, x, y, p),
	// Autumn
	(x, y, p) => compound(MAPLE, LOOKS.mapleRed, 61, x, y, p),
	(x, y, p) => compound(SWEETGUM, LOOKS.sweetgum, 67, x, y, p),
	(x, y, p) => compound(CREEPER, LOOKS.creeper, 71, x, y, p),
	(x, y, p) => ginkgo(9, x, y, p, LOOKS.ginkgoGold),
	(x, y, p) => blade('parrotia', LOOKS.parrotia, 73, x, y, p),
	(x, y, p) => compound(FERN, LOOKS.fernBronze, 79, x, y, p),
	// Winter
	(x, y, p) => blade('holly', LOOKS.holly, 83, x, y, p),
	(x, y, p) => blade('eucalyptus', LOOKS.eucalyptus, 89, x, y, p),
	(x, y, p) => compound(MAHONIA, LOOKS.mahonia, 97, x, y, p),
	(x, y, p) => blade('skimmia', LOOKS.skimmia, 101, x, y, p),
	(x, y, p) => polar(SHIELD, LOOKS.heucheraPlum, 103, x, y, p),
	(x, y, p) => blade('bergenia', LOOKS.bergenia, 107, x, y, p),
	// (and a second maple of autumn)
	(x, y, p) => compound(MAPLE, LOOKS.mapleOrange, 109, x, y, p)
];

const color = new Uint8Array(SIZE * SIZE * 4);
const detail = new Uint8Array(SIZE * SIZE * 4);
const pixel = 2 / CELL;
const started = performance.now();

CELLS.forEach((paint, index) => {
	const cx = (index % GRID) * CELL;
	const cy = Math.floor(index / GRID) * CELL;
	const sum = [0, 0, 0];
	let weight = 0;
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
			sum[0] += clamp(r) * a;
			sum[1] += clamp(g) * a;
			sum[2] += clamp(b) * a;
			weight += a;
		}
	}
	// (a net of veins, its edge dried ; autumn's the driest : `foliage` holds their order)
	weather(color, detail, SIZE, CELL, index % GRID, Math.floor(index / GRID), 60 + index * 7, { dry: index >= 12 && index <= 17 || index === 24 ? 0.75 : 0.25 });
	// Its average colour under the transparent texels : no dark halo once filtered
	const average = sum.map((value) => Math.round((value / Math.max(weight, 1)) * 255));
	for (let j = 0; j < CELL; j++) {
		for (let i = 0; i < CELL; i++) {
			const o = ((cy + j) * SIZE + cx + i) * 4;
			const a = color[o + 3] / 255;
			for (let c = 0; c < 3; c++) color[o + c] = Math.round(color[o + c] * a + average[c] * (1 - a));
		}
	}
	if (!PREVIEW) console.log(`[leaves] ${index + 1}/${CELLS.length}`);
});

const raw = { raw: { width: SIZE, height: SIZE, channels: 4 } };
if (PREVIEW) {
	// (over the lawn's green, to judge them)
	await sharp(color, raw).flatten({ background: '#6f8a4a' }).png().toFile(process.argv[process.argv.indexOf('--preview') + 1]);
} else {
	await sharp(color, raw).webp({ quality: 90, alphaQuality: 100, effort: 6 }).toFile(`${OUT}/litter.webp`);
	await sharp(color, raw)
		.resize(SIZE / 2, SIZE / 2, { kernel: 'lanczos3' })
		.webp({ quality: 90, alphaQuality: 100, effort: 6 })
		.toFile(`${OUT}/litter-2k.webp`);
	await sharp(detail, raw)
		.resize(DETAIL, DETAIL, { kernel: 'lanczos3' })
		.webp({ quality: 88, alphaQuality: 100, effort: 6 })
		.toFile(`${OUT}/litter-detail.webp`);
}
console.log(`[leaves] done in ${((performance.now() - started) / 1000).toFixed(1)} s`);
