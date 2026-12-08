/**
 * Bakes the garden's insects (`public/assets/garden/insects.webp`, 2K) : a grid of 4 × 4 cells, seen from above.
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

import { sharp, OUT, hash2, smooth, clamp, mix, smoothstep, PREVIEW, hex, RADIANS } from './lib.mjs';
const SIZE = 2048;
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

/** A wing's reach by the angle around its root (degrees : 0 straight out from the body, 90 ahead), 0 outside it */
const outline = (points) => (degrees) => {
	if (degrees <= points[0][0] || degrees >= points[points.length - 1][0]) return 0;
	for (let i = 0; i < points.length - 1; i++) {
		if (degrees <= points[i + 1][0]) return mix(points[i][1], points[i + 1][1], smooth((degrees - points[i][0]) / (points[i + 1][0] - points[i][0])));
	}
	return 0;
};
/** A spot : 1 inside it, around a point of the wing given by its angle and its distance from the root */
const spot = (w, degrees, reach, radius, soft = 0.012) =>
	smoothstep(radius + soft, radius - soft, Math.hypot(w.x - Math.cos(degrees * RADIANS) * reach, w.y - Math.sin(degrees * RADIANS) * reach));

/**
 * The right pair of wings at a point of its cell (x 0..1.25 from the body out, y -1.25..1.25, ahead up) : the fore
 * wing over the hind one, each its outline ; painted by `look` from where the point is in its wing
 */
function wings(spec, seed, x, y) {
	const rho = Math.hypot(x, y);
	const degrees = Math.atan2(y, x) / RADIANS;
	const scallop = (count) => 1 - (spec.scallop ?? 0) * Math.abs(Math.sin(degrees * RADIANS * count)) ** 0.7;
	const foreReach = spec.fore(degrees) * scallop(13);
	const hindReach = spec.hind(degrees) * scallop(11);
	const foreIn = foreReach - rho;
	const hindIn = hindReach - rho;
	const fore = foreIn > 0;
	const reach = fore ? foreReach : hindReach;
	const inside = fore ? foreIn : hindIn;
	const alpha = smoothstep(0, PIXEL * 2, Math.max(foreIn, hindIn));
	if (alpha <= 0) return [0, 0, 0, 0];
	const vein = smoothstep(0.86, 1, Math.cos(degrees * RADIANS * (fore ? 30 : 24))) * smoothstep(0.1, 0.4, rho / reach) * smoothstep(0, 0.06, inside);
	const dust = fbm(x * 9, y * 9, seed);
	const color = spec.look({ x, y, rho, degrees, fore, reach, inside, rel: rho / Math.max(reach, 1e-3), vein, dust });
	// (the hind wing lies under the fore one : a little shade along its edge)
	const shade = !fore && foreIn > -0.07 ? mix(0.8, 1, smoothstep(0, -0.07, foreIn)) : 1;
	// (scales : a fine grain)
	const grain = 0.94 + noise(x * 90, y * 90, seed + 5) * 0.1;
	return [...color.map((v) => clamp(v * shade * grain)), alpha];
}

const WINGS = {
	// Brimstone : lemon, its fore wing hooked at its tip, a point on its hind wing, an orange dot on each
	brimstone: {
		fore: outline([[-4, 0], [0, 0.72], [12, 0.86], [28, 1.0], [39, 1.2], [43, 1.06], [48, 0.9], [52, 0]]),
		hind: outline([[-86, 0], [-78, 0.5], [-62, 0.78], [-47, 0.9], [-40, 0.99], [-33, 0.9], [-15, 0.84], [4, 0.72], [12, 0.5], [16, 0]]),
		look: (w) => {
			let c = mix3(hex('#e3df3e'), hex('#d5e05a'), w.fore ? w.dust * 0.5 : 0.5 + w.dust * 0.5);
			c = mix3(c, hex('#c5d34a'), smoothstep(0.4, 0.05, w.rel) * 0.6);
			c = mix3(c, hex('#f3ee7a'), smoothstep(0.5, 0.95, w.rel) * 0.35);
			c = mix3(c, hex('#e07a1c'), w.fore ? spot(w, 27, 0.55, 0.032) : spot(w, -38, 0.5, 0.03));
			c = mix3(c, hex('#9a8a3a'), smoothstep(0.02, 0.0, w.inside) * 0.5);
			return mix3(c, hex('#f4f0a0'), w.vein * 0.3);
		}
	},
	// Blue morpho : a metallic blue, lighter in bands as the light slides, a black border with white dots
	morpho: {
		scallop: 0.02,
		fore: outline([[-6, 0], [-2, 0.8], [10, 0.98], [25, 1.1], [38, 1.24], [44, 1.16], [50, 0.9], [54, 0]]),
		hind: outline([[-88, 0], [-80, 0.55], [-65, 0.84], [-45, 0.98], [-25, 0.98], [-8, 0.9], [6, 0.74], [14, 0.5], [18, 0]]),
		look: (w) => {
			let c = mix3(hex('#0f3fd2'), hex('#1e8dff'), smoothstep(0.1, 0.7, w.rel + (w.dust - 0.5) * 0.2));
			c = mix3(c, hex('#58c0ff'), smoothstep(0.5, 1, Math.cos(w.degrees * RADIANS * 5 + w.rel * 3)) * 0.45 * smoothstep(0.2, 0.6, w.rel));
			c = mix3(c, hex('#0a2a8a'), smoothstep(0.3, 0.02, w.rel) * 0.6);
			const border = 0.1 + (w.fore ? 0.12 * smoothstep(22, 44, w.degrees) : 0.02);
			const edge = smoothstep(border + 0.03, border - 0.02, w.inside + (w.dust - 0.5) * 0.03);
			c = mix3(c, hex('#0b0b16'), edge);
			// (white dots in the border, toward the tip of the fore wing and along the hind one)
			const along = w.degrees * (w.fore ? 0.19 : 0.13);
			const dot = smoothstep(0.3, 0.12, Math.hypot((along - Math.round(along)) * 1.6, (w.inside - border * 0.42) / 0.05));
			c = mix3(c, hex('#f2f4fa'), dot * edge * (w.fore ? smoothstep(8, 22, w.degrees) : 0.8));
			return mix3(c, hex('#0a1a5a'), w.vein * 0.4 * (1 - edge));
		}
	},
	// Peacock : rust red, a great eye at the tip of each wing, dark scalloped borders, bars on its leading edge
	peacock: {
		scallop: 0.035,
		fore: outline([[-5, 0], [0, 0.74], [12, 0.86], [28, 0.98], [40, 1.16], [46, 1.04], [51, 0.84], [55, 0]]),
		hind: outline([[-86, 0], [-76, 0.52], [-60, 0.8], [-42, 0.9], [-24, 0.9], [-8, 0.84], [6, 0.7], [13, 0.48], [17, 0]]),
		look: (w) => {
			let c = mix3(hex('#a8301c'), hex('#8e2618'), w.dust);
			c = mix3(c, hex('#5a1c14'), smoothstep(0.35, 0.05, w.rel) * 0.7);
			c = mix3(c, hex('#3a2a26'), smoothstep(0.11, 0.06, w.inside + (w.dust - 0.5) * 0.03));
			if (w.fore) {
				// (bars on the leading edge : black, cream, black)
				const lead = smoothstep(36, 44, w.degrees);
				c = mix3(c, hex('#141014'), lead * smoothstep(0.3, 0.36, w.rel) * smoothstep(0.52, 0.46, w.rel));
				c = mix3(c, hex('#e6c878'), lead * smoothstep(0.5, 0.54, w.rel) * smoothstep(0.64, 0.6, w.rel));
				// Its eye : a cream ring, a violet and blue crescent, a dark heart
				c = mix3(c, hex('#e9d08a'), spot(w, 37, 0.9, 0.2));
				c = mix3(c, hex('#1c1420'), spot(w, 37.5, 0.91, 0.155));
				c = mix3(c, hex('#8f9cf0'), spot(w, 34, 0.95, 0.11) * (1 - spot(w, 40, 0.84, 0.1)));
				c = mix3(c, hex('#7a2a24'), spot(w, 39.5, 0.86, 0.07));
			} else {
				c = mix3(c, hex('#d9c9a0'), spot(w, -27, 0.64, 0.155));
				c = mix3(c, hex('#141018'), spot(w, -27, 0.64, 0.125));
				c = mix3(c, hex('#8aa0f0'), spot(w, -24, 0.66, 0.05) + spot(w, -31, 0.61, 0.04));
			}
			return mix3(c, hex('#5a2018'), w.vein * 0.3);
		}
	},
	// Comma : bright orange, its wings deeply jagged, dark brown spots and borders
	comma: {
		scallop: 0.03,
		fore: outline([[-6, 0], [-2, 0.7], [6, 0.8], [14, 0.68], [24, 0.96], [32, 0.84], [40, 1.16], [46, 1.0], [51, 0.84], [55, 0]]),
		hind: outline([[-88, 0], [-80, 0.5], [-68, 0.72], [-58, 0.64], [-48, 0.96], [-40, 0.72], [-28, 0.84], [-16, 0.72], [-4, 0.8], [6, 0.68], [13, 0.46], [17, 0]]),
		look: (w) => {
			let c = mix3(hex('#f08a1e'), hex('#e56e14'), w.dust);
			c = mix3(c, hex('#f6aa3a'), smoothstep(0.45, 0.1, w.rel) * 0.5);
			const brown = hex('#3c2414');
			const spots = w.fore
				? spot(w, 30, 0.44, 0.06) + spot(w, 20, 0.6, 0.055) + spot(w, 36, 0.66, 0.06) + spot(w, 9, 0.56, 0.05) + spot(w, 45, 0.5, 0.05) + spot(w, 46, 0.76, 0.055)
				: spot(w, -30, 0.38, 0.06) + spot(w, -47, 0.5, 0.055) + spot(w, -14, 0.44, 0.05);
			c = mix3(c, brown, clamp(spots));
			// Its border : dark, a row of pale lunules inside it
			const edge = smoothstep(0.17, 0.05, w.inside + (w.dust - 0.5) * 0.05);
			c = mix3(c, hex('#6a3a18'), edge * 0.9);
			const along = w.degrees * 0.14;
			c = mix3(c, hex('#f2b04a'), smoothstep(0.4, 0.15, Math.hypot((along - Math.round(along)) * 1.5, (w.inside - 0.1) / 0.035)) * edge * 0.8);
			if (!w.fore) c = mix3(c, hex('#5a3418'), smoothstep(0.5, 0.95, w.rel) * 0.45);
			return mix3(c, hex('#8a4a14'), w.vein * 0.35);
		}
	},
	// Camberwell beauty : a deep velvet maroon, a cream border flecked with dark, a row of blue spots inside it
	morio: {
		scallop: 0.035,
		fore: outline([[-5, 0], [0, 0.74], [12, 0.86], [26, 0.98], [38, 1.16], [44, 1.08], [50, 0.86], [55, 0]]),
		hind: outline([[-86, 0], [-76, 0.52], [-60, 0.82], [-42, 0.92], [-24, 0.92], [-8, 0.86], [6, 0.7], [13, 0.48], [17, 0]]),
		look: (w) => {
			let c = mix3(hex('#4a1d1e'), hex('#3a1517'), w.dust);
			c = mix3(c, hex('#2a1214'), smoothstep(0.35, 0.05, w.rel) * 0.6);
			c = mix3(c, hex('#5e2a24'), smoothstep(0.4, 0.75, w.rel) * 0.3 * (1 - w.dust));
			const wobble = (w.dust - 0.5) * 0.025;
			// (along its outer edge only, not by the body where the wing narrows)
			const outer = smoothstep(0.3, 0.5, w.rel);
			// A black band, its blue spots, then the cream border
			const band = smoothstep(0.26, 0.22, w.inside + wobble) * outer;
			c = mix3(c, hex('#140d0e'), band);
			const along = w.degrees * (w.fore ? 0.2 : 0.15);
			const blue = smoothstep(0.4, 0.22, Math.hypot(along - Math.round(along), (w.inside - 0.19) / 0.05));
			c = mix3(c, hex('#5a7ee0'), blue * band * (w.fore ? smoothstep(4, 16, w.degrees) * smoothstep(48, 40, w.degrees) : 1));
			const border = smoothstep(0.14, 0.12, w.inside + wobble) * outer;
			const flecks = smoothstep(0.74, 0.84, noise(w.x * 120, w.y * 120, 13)) * 0.55;
			c = mix3(c, mix3(hex('#efe2b0'), hex('#6a5038'), flecks), border);
			c = mix3(c, hex('#d8c48e'), smoothstep(0.02, 0, w.inside) * 0.5);
			// (two pale marks on the fore wing's leading edge)
			if (w.fore) c = mix3(c, hex('#e6d6a4'), (spot(w, 41.5, 0.62, 0.035) + spot(w, 41, 0.8, 0.03)) * (1 - border));
			return mix3(c, hex('#24100f'), w.vein * 0.3 * (1 - border));
		}
	},
	// A pale moth : fawn and grey, waved bands across its fore wing, a paler hind one
	moth: {
		fore: outline([[-32, 0], [-26, 0.7], [-8, 0.9], [10, 1.0], [27, 1.14], [35, 1.0], [41, 0.7], [45, 0]]),
		hind: outline([[-86, 0], [-76, 0.5], [-60, 0.74], [-42, 0.8], [-27, 0.72], [-21, 0]]),
		look: (w) => {
			if (!w.fore) return mix3(mix3(hex('#d9cdb4'), hex('#b9a98a'), smoothstep(0.5, 1, w.rel)), hex('#8f7f64'), w.vein * 0.3);
			const bands = 0.5 + 0.5 * Math.sin(w.rel * 17 + fbm(w.x * 5, w.y * 5, 3) * 5);
			let c = mix3(hex('#cfc3aa'), hex('#8a7a5e'), smoothstep(0.35, 0.8, bands) * 0.75 + w.dust * 0.25);
			c = mix3(c, hex('#5a4c3a'), smoothstep(0.86, 0.98, bands) * 0.7);
			c = mix3(c, hex('#efe6d2'), spot(w, 12, 0.62, 0.06) * 0.9);
			c = mix3(c, hex('#4f4334'), spot(w, 12, 0.62, 0.025));
			c = mix3(c, hex('#6f6250'), smoothstep(0.04, 0, w.inside) * 0.6);
			return mix3(c, hex('#6f6250'), w.vein * 0.25);
		}
	}
};

/** A long glass wing : from the root out along a direction, as the tint it lays over what is under it */
function glassWings(spec, seed, x, y) {
	let alpha = 0;
	let color = [1, 1, 1];
	for (const wing of spec.wings) {
		const a = wing.angle * RADIANS;
		const along = (x * Math.cos(a) + y * Math.sin(a)) / wing.length;
		const across = -x * Math.sin(a) + y * Math.cos(a);
		if (along <= 0 || along >= 1) continue;
		// (narrow at its root, widest past its middle ; its leading edge straighter than its trailing one)
		const half = wing.width * Math.sin(Math.PI * along ** wing.bulge) ** 0.6 * (across > 0 ? 0.62 : 1.38);
		const inside = half - Math.abs(across);
		const cover = smoothstep(0, PIXEL * 2, inside);
		if (cover <= alpha) continue;
		alpha = cover;
		const v = across / Math.max(half, 1e-3);
		// Its veins : the leading edge, the long ones fanning from the root, the net of cells between them
		const lead = across > 0 ? smoothstep(0.03, 0.012, inside) : smoothstep(0.012, 0.004, inside);
		const long = smoothstep(0.9, 1, Math.cos(v * Math.PI * spec.longVeins + along * 2)) * smoothstep(0.02, 0.12, along);
		const net = smoothstep(0.1, 0.03, voronoi(along * wing.length * spec.cells * 1.7, across * spec.cells * 2.6, seed));
		const veins = clamp(Math.max(lead, long * 0.8, net * spec.net));
		color = mix3(spec.membrane, spec.vein, veins);
		// (a faint play of colours on the membrane)
		color = color.map((c, i) => c * (0.97 + 0.05 * Math.sin(along * 9 + v * 4 + i * 2.1)));
		// (the dark mark by the tip of its leading edge)
		if (spec.stigma) color = mix3(color, spec.vein, smoothstep(0.035, 0.02, Math.hypot((along - 0.86) * wing.length, across - half * 0.42) * 0.6));
	}
	return [...color, alpha];
}

const GLASS = {
	dragonfly: {
		wings: [
			{ angle: 9, length: 1.22, width: 0.115, bulge: 0.8 },
			{ angle: -13, length: 1.15, width: 0.14, bulge: 0.62 }
		],
		membrane: [0.84, 0.9, 0.93],
		vein: [0.3, 0.3, 0.3],
		longVeins: 3.5,
		cells: 15,
		net: 0.75,
		stigma: true
	},
	// A damselfly's : narrow, stalked at the root, both pairs alike
	damselfly: {
		wings: [
			{ angle: 14, length: 1.12, width: 0.068, bulge: 1.15 },
			{ angle: -6, length: 1.06, width: 0.07, bulge: 1.15 }
		],
		membrane: [0.9, 0.92, 0.95],
		vein: [0.24, 0.24, 0.26],
		longVeins: 2.5,
		cells: 18,
		net: 0.6,
		stigma: true
	}
};

// ---- Bodies (in their own sizes : the quads they are drawn on, in wingspans) ----

/** An ellipse : how far inside it (1 at its middle, 0 on its edge) */
const ellipse = (x, y, cx, cy, rx, ry) => 1 - Math.hypot((x - cx) / rx, (y - cy) / ry);
/** A thread from a point to another, bent aside ; 1 on it */
const thread = (x, y, [ax, ay], [bx, by], bend, width) => {
	let nearest = 9;
	for (let i = 0; i < 12; i++) {
		const t0 = i / 12;
		const t1 = (i + 1) / 12;
		const p = (t) => [mix(ax, bx, t) + bend * Math.sin(t * Math.PI) * (by - ay), mix(ay, by, t) - bend * Math.sin(t * Math.PI) * (bx - ax)];
		const [x0, y0] = p(t0);
		const [x1, y1] = p(t1);
		const dx = x1 - x0;
		const dy = y1 - y0;
		const t = clamp(((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy));
		nearest = Math.min(nearest, Math.hypot(x - x0 - dx * t, y - y0 - dy * t));
	}
	return smoothstep(width + 0.003, width - 0.002, nearest);
};
/** Round : lit along its middle, dark at its sides ; furred */
const rounded = (color, inside, fur, x, y, seed) => {
	const hairs = 0.8 + noise(x * 260, y * 40, seed) * 0.4 * fur;
	return color.map((v) => v * mix(0.5, 1.25, smoothstep(0, 0.75, inside)) * hairs);
};

const BODIES = {
	// A butterfly's : a small head, its clubbed antennae, a furred thorax, a slender abdomen in rings
	butterfly: {
		size: [0.24, 0.64],
		paint: (x, y) => {
			let c = [0, 0, 0];
			let alpha = 0;
			const over = (color, cover) => {
				c = mix3(c, color, clamp(cover));
				alpha = Math.max(alpha, clamp(cover));
			};
			for (const side of [-1, 1]) {
				over(hex('#2a221c'), thread(x, y, [side * 0.008, 0.13], [side * 0.075, 0.295], side * 0.16, 0.0035));
				over(hex('#1c1612'), smoothstep(0.012, 0.007, Math.hypot(x - side * 0.075, (y - 0.293) * 0.7)));
			}
			const abdomen = ellipse(x, y, 0, -0.085, 0.022 * (1 + clamp((y + 0.085) / 0.11) * 0.25), 0.115);
			const rings = 0.82 + 0.18 * smoothstep(0.3, 0.7, Math.abs(Math.sin(y * 150)));
			over(rounded(hex('#3a2e24'), abdomen, 0.6, x, y, 3).map((v) => v * rings), smoothstep(0, 0.12, abdomen));
			const thorax = ellipse(x, y, 0, 0.05, 0.034, 0.062);
			over(rounded(hex('#4a3c2e'), thorax, 1, x, y, 5), smoothstep(0, 0.14, thorax));
			const head = ellipse(x, y, 0, 0.123, 0.021, 0.02);
			over(rounded(hex('#2e261e'), head, 0.5, x, y, 7), smoothstep(0, 0.16, head));
			for (const side of [-1, 1]) over(hex('#0e0c0a'), smoothstep(0, 0.3, ellipse(x, y, side * 0.017, 0.128, 0.009, 0.011)));
			return [...c, alpha];
		}
	},
	// A dragonfly's : two great eyes, a green thorax, a long blue abdomen ringed with black
	dragonfly: {
		size: [0.2, 0.98],
		paint: (x, y) => {
			let c = [0, 0, 0];
			let alpha = 0;
			const over = (color, cover) => {
				c = mix3(c, color, clamp(cover));
				alpha = Math.max(alpha, clamp(cover));
			};
			const t = clamp((0.27 - y) / 0.73);
			const width = mix(0.021, 0.013, smoothstep(0, 0.25, t)) + 0.006 * smoothstep(0.78, 0.95, t);
			const abdomen = y < 0.28 && y > -0.46 ? 1 - Math.abs(x) / width : -1;
			const segment = (0.27 - y) / 0.077;
			const ring = smoothstep(0.12, 0.04, Math.abs(segment - Math.round(segment)));
			let blue = mix3(hex('#2f8ae0'), hex('#1f5aa8'), smoothstep(0.7, 1, t));
			blue = mix3(blue, hex('#0c1420'), Math.max(ring, smoothstep(0.25, 0.1, Math.abs(x) / width) * 0.8));
			over(rounded(blue, abdomen, 0, x, y, 3), smoothstep(0, 0.2, abdomen) * smoothstep(-0.47, -0.45, y));
			for (const side of [-1, 1]) over(hex('#141a22'), thread(x, y, [side * 0.006, -0.45], [side * 0.012, -0.482], 0, 0.004));
			const thorax = ellipse(x, y, 0, 0.33, 0.043, 0.082);
			let green = mix3(hex('#5f9c3a'), hex('#2a3a1c'), smoothstep(0.55, 0.9, Math.abs(Math.sin(x * 130))) * 0.7);
			green = mix3(green, hex('#3a7ac0'), smoothstep(0.3, 0.24, y) * 0.6);
			over(rounded(green, thorax, 0.4, x, y, 5), smoothstep(0, 0.14, thorax));
			for (const side of [-1, 1]) {
				const eye = ellipse(x, y, side * 0.024, 0.437, 0.027, 0.026);
				over(rounded(mix3(hex('#2f9aa8'), hex('#4a6ad0'), smoothstep(0.42, 0.46, y)), eye, 0, x, y, 7), smoothstep(0, 0.16, eye));
				over(hex('#d8f0f4'), smoothstep(0.006, 0.003, Math.hypot(x - side * 0.03, y - 0.447)) * 0.8);
			}
			over(hex('#c9d24a'), smoothstep(0, 0.3, ellipse(x, y, 0, 0.462, 0.016, 0.011)));
			return [...c, alpha];
		}
	},
	// A darter's (pale, tinted by its kind) : great eyes, a stout thorax, a broad flat abdomen, its segments and its
	// dark keel
	darter: {
		size: [0.26, 0.9],
		paint: (x, y) => {
			let c = [0, 0, 0];
			let alpha = 0;
			const over = (color, cover) => {
				c = mix3(c, color, clamp(cover));
				alpha = Math.max(alpha, clamp(cover));
			};
			const t = clamp((0.2 - y) / 0.62);
			const width = 0.024 + 0.02 * Math.sin(Math.PI * Math.min(1, t * 1.1)) ** 0.7 - 0.016 * smoothstep(0.75, 1, t);
			const abdomen = y < 0.21 && y > -0.42 ? 1 - Math.abs(x) / width : -1;
			const segment = (0.2 - y) / 0.075;
			const ring = smoothstep(0.1, 0.03, Math.abs(segment - Math.round(segment)));
			let pale = mix3([0.86, 0.86, 0.86], [0.7, 0.7, 0.7], ring);
			pale = mix3(pale, [0.08, 0.07, 0.06], smoothstep(0.18, 0.06, Math.abs(x) / width) * 0.85);
			pale = mix3(pale, [0.1, 0.08, 0.06], smoothstep(0.8, 0.95, t));
			over(rounded(pale, abdomen, 0, x, y, 3), smoothstep(0, 0.2, abdomen) * smoothstep(-0.43, -0.41, y));
			const thorax = ellipse(x, y, 0, 0.27, 0.05, 0.08);
			over(rounded(mix3([0.42, 0.36, 0.26], [0.75, 0.75, 0.75], smoothstep(0.24, 0.32, y)), thorax, 0.5, x, y, 5), smoothstep(0, 0.14, thorax));
			for (const side of [-1, 1]) {
				const eye = ellipse(x, y, side * 0.026, 0.375, 0.031, 0.03);
				over(rounded([0.36, 0.28, 0.2], eye, 0, x, y, 7), smoothstep(0, 0.16, eye));
				over([0.85, 0.82, 0.74], smoothstep(0.006, 0.003, Math.hypot(x - side * 0.032, y - 0.388)) * 0.8);
			}
			return [...c, alpha];
		}
	},
	// A damselfly's (pale, tinted by its kind) : eyes set apart, a slender thorax, a thread of an abdomen ringed black
	damsel: {
		size: [0.14, 1],
		paint: (x, y) => {
			let c = [0, 0, 0];
			let alpha = 0;
			const over = (color, cover) => {
				c = mix3(c, color, clamp(cover));
				alpha = Math.max(alpha, clamp(cover));
			};
			const width = 0.0085 + 0.002 * smoothstep(-0.38, -0.46, y);
			const abdomen = y < 0.3 && y > -0.48 ? 1 - Math.abs(x) / width : -1;
			const segment = (0.3 - y) / 0.078;
			const local = segment - Math.floor(segment);
			let pale = mix3([0.88, 0.88, 0.88], [0.06, 0.06, 0.07], smoothstep(0.55, 0.62, local) * smoothstep(0.98, 0.9, local));
			pale = mix3(pale, [0.06, 0.06, 0.07], smoothstep(0.35, 0.1, Math.abs(x) / width) * smoothstep(0.2, 0.3, local) * 0.6);
			over(rounded(pale, abdomen, 0, x, y, 3), smoothstep(0, 0.25, abdomen));
			const thorax = ellipse(x, y, 0, 0.35, 0.022, 0.055);
			let chest = [0.82, 0.82, 0.82];
			chest = mix3(chest, [0.06, 0.06, 0.07], smoothstep(0.3, 0.05, Math.abs(x) / 0.022));
			over(rounded(chest, thorax, 0.3, x, y, 5), smoothstep(0, 0.14, thorax));
			const head = ellipse(x, y, 0, 0.415, 0.03, 0.014);
			over(rounded([0.1, 0.1, 0.1], head, 0, x, y, 7), smoothstep(0, 0.2, head));
			for (const side of [-1, 1]) {
				const eye = ellipse(x, y, side * 0.03, 0.418, 0.014, 0.015);
				over(rounded([0.8, 0.8, 0.8], eye, 0, x, y, 9), smoothstep(0, 0.2, eye));
			}
			return [...c, alpha];
		}
	},
	// A moth's : stout, furred, fawn ; short feathered antennae
	moth: {
		size: [0.28, 0.56],
		paint: (x, y) => {
			let c = [0, 0, 0];
			let alpha = 0;
			const over = (color, cover) => {
				c = mix3(c, color, clamp(cover));
				alpha = Math.max(alpha, clamp(cover));
			};
			for (const side of [-1, 1]) {
				over(hex('#7a6a52'), thread(x, y, [side * 0.01, 0.15], [side * 0.085, 0.25], side * 0.2, 0.008 * (1 - clamp((y - 0.15) / 0.1) * 0.6)));
			}
			const ruffle = (noise(x * 130, y * 130, 4) - 0.5) * 0.14;
			const abdomen = ellipse(x, y, 0, -0.08, 0.045 * (1 + clamp((y + 0.08) / 0.15) * 0.25), 0.16) + ruffle;
			const rings = 0.85 + 0.15 * smoothstep(0.3, 0.7, Math.abs(Math.sin(y * 110)));
			over(rounded(hex('#b9a888'), abdomen, 1.2, x, y, 3).map((v) => v * rings), smoothstep(0, 0.14, abdomen));
			const thorax = ellipse(x, y, 0, 0.08, 0.062, 0.075) + ruffle;
			over(rounded(hex('#cdbfa2'), thorax, 1.4, x, y, 5), smoothstep(0, 0.14, thorax));
			const head = ellipse(x, y, 0, 0.158, 0.034, 0.028) + ruffle * 0.5;
			over(rounded(hex('#a89878'), head, 1, x, y, 7), smoothstep(0, 0.16, head));
			return [...c, alpha];
		}
	}
};

// ---- Ladybirds (the whole cell : its shell an oval, its head up) ----

function ladybird(look, x, y) {
	// (its shell : a little longer than wide ; its pronotum and its head ahead of it)
	const body = 1 - Math.hypot(x / 0.86, y / 0.96);
	const alpha = smoothstep(0, PIXEL * 3, body);
	if (alpha <= 0) return [0, 0, 0, 0];
	const dot = (cx, cy, r) => smoothstep(r + 0.02, r - 0.02, Math.hypot(Math.abs(x) - cx, y - cy));
	let c = look.shell;
	if (look.patches) for (const [cx, cy, r] of look.patches) c = mix3(c, look.patch, dot(cx, cy, r));
	let ink = 0;
	for (const [cx, cy, r] of look.spots) ink = Math.max(ink, dot(cx, cy, r));
	c = mix3(c, look.ink, ink);
	// The seam between its wing cases
	c = mix3(c, look.ink, smoothstep(0.022, 0.008, Math.abs(x)) * 0.8);
	// Its pronotum (dark or pale, its marks), its small head
	const fore = smoothstep(0.5, 0.55, y - x * x * 0.3);
	let shield = look.pronotum;
	for (const [cx, cy, r] of look.marks) shield = mix3(shield, look.mark, dot(cx, cy, r));
	c = mix3(c, shield, fore);
	const head = smoothstep(0.82, 0.86, y - x * x * 0.4);
	let face = hex('#121010');
	face = mix3(face, hex('#f2ead8'), dot(0.12, 0.91, 0.04));
	c = mix3(c, face, head);
	// (domed : darker toward its rim)
	c = c.map((v) => v * mix(0.62, 1.08, smoothstep(0, 0.5, body)));
	return [...c, alpha];
}

const LADYBIRDS = {
	// The seven-spot : red, three spots a side and one across the seam
	seven: {
		shell: hex('#cf2418'),
		ink: hex('#131010'),
		spots: [[0, 0.36, 0.115], [0.4, 0.16, 0.125], [0.52, -0.28, 0.125], [0.22, -0.56, 0.115]],
		pronotum: hex('#131010'),
		mark: hex('#f2ead8'),
		marks: [[0.4, 0.7, 0.12]]
	},
	// The harlequin, its common form : orange, nineteen spots, a pale pronotum with a black M
	harlequin: {
		shell: hex('#ea8a26'),
		ink: hex('#151110'),
		spots: [[0, 0.38, 0.07], [0.22, 0.32, 0.07], [0.5, 0.24, 0.07], [0.3, 0.06, 0.075], [0.62, -0.04, 0.07], [0.16, -0.2, 0.075], [0.46, -0.28, 0.075], [0.68, -0.36, 0.06], [0.28, -0.52, 0.07], [0.5, -0.64, 0.06]],
		pronotum: hex('#f2ead8'),
		mark: hex('#151110'),
		marks: [[0, 0.62, 0.09], [0.12, 0.7, 0.09], [0.25, 0.63, 0.075], [0.12, 0.82, 0.06]]
	},
	// The harlequin, its dark form : black, two red spots a side
	dark: {
		shell: hex('#141110'),
		ink: hex('#141110'),
		patch: hex('#d8321c'),
		patches: [[0.4, 0.1, 0.22], [0.3, -0.46, 0.13]],
		spots: [],
		pronotum: hex('#141110'),
		mark: hex('#f2ead8'),
		marks: [[0.44, 0.7, 0.13]]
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
