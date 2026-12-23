/**
 * The meadow's flowers, seen from above (the sprigs : from the side), modelled petal by petal and baked (`bloom.mjs`)
 * into two sheets of 5 × 5 cells :
 *   meadow.webp, meadow-2k.webp : their colours, the light lost between their petals counted in
 *   meadow-relief.webp : their relief (r, g : the way they face across and up the sheet ; b : how open to the sky)
 *
 *   node scripts/garden/meadow.mjs [--only rose,peony] [--preview out.png]
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { existsSync } from 'node:fs';
import { Model, bake, lay, plain, silk, tone } from './bloom.mjs';
import { OUT, PREVIEW, clamp, hash2, mix, sharp, smoothstep } from './lib.mjs';

const GRID = 5;
const SIZE = 4000;
const CELL = SIZE / GRID;
const RELIEF = 2000;
const TAU = Math.PI * 2;
const GOLDEN = 2.399963;

const rnd = (i, k) => hash2(i, k, 4099);
const around = (i, k, amount) => (rnd(i, k) - 0.5) * 2 * amount;
const between = (a, b, t) => a.map((v, k) => mix(v, b[k], t));

/** A row of petals : `count` of them, each a little its own (`loose`), its paint its own too */
const whorl = (m, seed, { count, rotate = 0, loose = 0.06, from = 0, z = 0, colors, thin = 0.5, ...petal }) => {
	for (let i = 0; i < count; i++) {
		const own = seed * 100 + i;
		const yaw = rotate + (i / count) * TAU + around(own, 1, loose * 1.2);
		const part = m.paint(silk({ ...colors, seed: own }), thin);
		m.petal({
			...petal,
			at: [Math.sin(yaw) * from, Math.cos(yaw) * from, z + (i % 2) * 0.006 + i * 0.0007],
			yaw,
			length: petal.length * (1 + around(own, 2, loose)),
			width: petal.width * (1 + around(own, 3, loose)),
			tilt: (petal.tilt ?? 0.2) + around(own, 4, loose * 1.6),
			settled: (petal.tilt ?? 0.2) < 0.6,
			twist: (petal.twist ?? 0) + around(own, 5, loose * 2.4),
			seed: own,
			part
		});
	}
};

/** Stamens : their filaments, bending out, each its anther */
const stamens = (m, seed, { count, reach, rise, width = 0.006, anther = 0.02, long = 1.8, filament, pollen, from = 0.02, z = 0, loose = 0.25, bend = 0.5 }) => {
	const thread = m.paint(plain(tone(filament), tone(filament), seed), 0.5);
	const dust = [0, 1, 2].map((k) => m.paint(plain(tone(pollen).map((v) => v * (0.75 + k * 0.22)), undefined, seed + k, 0.5), 0.1));
	for (let i = 0; i < count; i++) {
		const own = seed * 100 + i;
		const a = i * GOLDEN + around(own, 11, 0.2);
		const share = Math.sqrt((i + 0.5) / count);
		const r = reach * mix(0.35, 1, share) * (1 + around(own, 12, loose));
		const h = rise * (1 + around(own, 13, loose * 0.7)) * mix(1.1, 0.8, share);
		const [x, y] = [Math.sin(a), Math.cos(a)];
		const end = [x * r, y * r, z + h];
		m.tube([[x * from, y * from, z], [x * mix(from, r, bend * 0.6), y * mix(from, r, bend * 0.6), z + h * 0.6], end], width, width * 0.7, thread, 5);
		m.grain(end, anther * (0.85 + rnd(own, 14) * 0.3), dust[i % 3], long, [around(own, 15, 1), around(own, 16, 1), 0.3], 5);
	}
};

/** A heart of small florets packed in their spiral : domed (`rise`), their colour from its middle to its rim */
const heart = (m, seed, { count, radius, size, z = 0, rise = 0.06, inner, outer, long = 1.6, hollow = 0 }) => {
	const steps = 7;
	const tones = Array.from({ length: steps }, (_, k) => {
		const color = between(tone(inner), tone(outer), k / (steps - 1));
		return m.paint(plain(color.map((v) => v * 0.55), color.map((v) => v * 1.15), seed + k, 0.5), 0.1);
	});
	m.grain([0, 0, z - radius * 0.35], radius * 1.02, m.paint(plain(tone(inner).map((v) => v * 0.4)), 0), 0.45, [0, 0, 1], 12);
	for (let i = 0; i < count; i++) {
		const share = Math.sqrt((i + 0.5) / count);
		const a = i * GOLDEN;
		const r = share * radius;
		const h = z + rise * (1 - share ** 2) - hollow * (1 - share) ** 2;
		const own = seed * 100 + i;
		m.grain(
			[Math.sin(a) * r, Math.cos(a) * r, h + around(own, 21, size * 0.4)],
			size * mix(0.72, 1.05, share) * (0.85 + rnd(own, 22) * 0.3),
			tones[Math.round(clamp(share + around(own, 23, 0.12)) * (steps - 1))],
			long,
			[Math.sin(a) * share * 0.7, Math.cos(a) * share * 0.7, 1],
			4
		);
	}
};

/** A double flower : its petals one after the other on the golden spiral, the last ones closed over its middle */
const double = (m, seed, { count, length, width, tilt, z, turn = GOLDEN, colors, deep, loose = 0.08, ...petal }) => {
	for (let i = 0; i < count; i++) {
		const own = seed * 100 + i;
		const t = i / (count - 1);
		const at = (pair, power = 1) => mix(pair[0], pair[1], t ** power);
		const yaw = i * turn + around(own, 1, loose);
		const shade = (c, d) => between(c, d, t);
		const part = m.paint(
			silk({ ...colors, base: shade(colors.base, deep.base), tip: shade(colors.tip, deep.tip), seed: own }),
			0.45
		);
		m.petal({
			...petal,
			at: [0, 0, at(z)],
			yaw,
			length: at(length, petal.fall ?? 0.9) * (1 + around(own, 2, loose)),
			width: at(width, petal.fall ?? 0.9) * (1 + around(own, 3, loose)),
			tilt: at(tilt, petal.close ?? 0.8) + around(own, 4, loose),
			// (those standing around the heart are closed one inside the other, not laid)
			settled: at(tilt, petal.close ?? 0.8) < 0.5,
			curl: Array.isArray(petal.curl) ? at(petal.curl) : petal.curl,
			cup: Array.isArray(petal.cup) ? at(petal.cup) : petal.cup,
			cupTip: Array.isArray(petal.cupTip) ? at(petal.cupTip) : petal.cupTip,
			seed: own,
			part
		});
	}
};

/** A point along a polyline (0..1), and the way it runs there */
const along = (points, t) => {
	const f = clamp(t) * (points.length - 1);
	const i = Math.min(points.length - 2, Math.floor(f));
	const [a, b] = [points[i], points[i + 1]];
	return { x: mix(a[0], b[0], f - i), y: mix(a[1], b[1], f - i), way: Math.atan2(b[0] - a[0], b[1] - a[1]) };
};
const stalk = (m, points, from, to, color, seed = 1) =>
	m.tube(points.map(([x, y]) => [x, y, 0]), from, to, m.paint(plain(tone(color), tone(color).map((v) => v * 1.25), seed, 0.5), 0.1), 8);
/** A narrow leaf on a stalk */
const blade = (m, seed, at, yaw, length, width, color) =>
	m.petal({ at, yaw, length, width, tilt: 0.35, curl: -0.6, cup: 0.9, shape: 'pointed', wob: 0.05, seed, fine: 0.5, part: m.paint(silk({ base: tone(color).map((v) => v * 0.8), tip: tone(color), veins: 2, veined: 0.3, fibres: 0.2, seed }), 0.3) });

const YELLOW = { inner: '#a8780c', outer: '#f2b212' };

const FLOWERS = {
	// ----- Spring -----
	// Magnolia : thick tepals, spoon-like, in two whorls, flushed pink from their base ; its cone of carpels
	magnolia: (m) => {
		const colors = { base: tone('#c4587f'), middle: tone('#efc3d2'), tip: tone('#faf0ea'), grade: [0, 0.72], veins: 4, vein: tone('#cf7d9c'), veined: 0.2, age: 0.3, fibres: 0.1 };
		whorl(m, 1, { count: 6, length: 0.95, width: 0.3, tilt: 0.12, curl: 0.5, cup: 0.75, cupTip: 1.0, shape: 'oval', loose: 0.1, wob: 0.05, colors });
		whorl(m, 2, { count: 3, rotate: 0.5, length: 0.78, width: 0.28, tilt: 0.5, curl: 0.35, cup: 1.0, cupTip: 1.1, shape: 'oval', loose: 0.12, wob: 0.05, z: 0.03, colors });
		stamens(m, 3, { count: 34, reach: 0.13, rise: 0.12, width: 0.012, anther: 0.014, long: 3, filament: '#d98aa0', pollen: '#e8c88a' });
		for (let i = 0; i < 40; i++) {
			const t = i / 40;
			const r = 0.055 * Math.cos(t * 1.4);
			m.grain([Math.sin(i * GOLDEN) * r, Math.cos(i * GOLDEN) * r, 0.12 + t * 0.16], 0.016, m.paint(plain(tone('#7f9a3c'), tone('#d8d88c'), i), 0.1), 1.8, [Math.sin(i * GOLDEN), Math.cos(i * GOLDEN), 0.8], 4);
		}
	},
	// Tulip, wide open : six satin tepals, scarlet, yellow then black at their base
	tulip: (m) => {
		const colors = { base: tone('#e8a80c'), tip: tone('#cf2216'), grade: [0.2, 0.36], veins: 7, veined: 0.16, fibres: 0.3, blotch: { color: tone('#150a12'), to: 0.27 }, rim: tone('#e8502a'), rimmed: 0.4, age: 0.1 };
		whorl(m, 4, { count: 3, length: 0.94, width: 0.43, tilt: 0.2, curl: 0.75, cup: 0.8, cupTip: 0.9, shape: 'oval', loose: 0.06, wob: 0.05, ruffle: 0.008, colors });
		whorl(m, 5, { count: 3, rotate: Math.PI / 3, length: 0.9, width: 0.42, tilt: 0.36, curl: 0.6, cup: 0.9, cupTip: 1.0, shape: 'oval', loose: 0.06, wob: 0.05, ruffle: 0.008, z: 0.03, colors });
		stamens(m, 6, { count: 6, reach: 0.2, rise: 0.16, width: 0.014, anther: 0.026, long: 3.2, filament: '#241820', pollen: '#3a2638', loose: 0.1 });
		m.tube([[0, 0, 0], [0, 0, 0.12], [0, 0, 0.22]], 0.045, 0.04, m.paint(plain(tone('#7d8f3c'), tone('#b8bd62')), 0.1), 10);
		for (let i = 0; i < 3; i++) m.grain([Math.sin(i * 2.09) * 0.035, Math.cos(i * 2.09) * 0.035, 0.23], 0.034, m.paint(plain(tone('#cfc46a')), 0.1), 1.5, [Math.sin(i * 2.09), Math.cos(i * 2.09), 0.2], 6);
	},
	// Cherry : five petals notched at their tip, nearly white, pink at their base ; long fine stamens
	cherry: (m) => {
		whorl(m, 7, { count: 5, length: 0.95, width: 0.45, tilt: 0.1, curl: 0.3, cup: 0.45, cupTip: 0.6, shape: 'broad', notch: 0.13, loose: 0.07, wob: 0.07, ruffle: 0.014, colors: { base: tone('#dd7398'), tip: tone('#f8dbe3'), grade: [-0.05, 0.55], veins: 5, vein: tone('#dd8ba6'), veined: 0.22, rim: tone('#f2b9cb'), rimmed: 0.35, age: 0.15 } });
		const calyx = m.paint(plain(tone('#8c2c46'), tone('#b8566e')), 0.2);
		m.grain([0, 0, 0.0], 0.075, calyx, 0.6, [0, 0, 1], 8);
		stamens(m, 8, { count: 24, reach: 0.4, rise: 0.2, width: 0.0055, anther: 0.02, long: 1.4, filament: '#f3c6d2', pollen: '#dc9a2a' });
	},
	// Daffodil : six pointed tepals, their frilled trumpet opening toward the eye
	daffodil: (m) => {
		const colors = { base: tone('#dcb52a'), tip: tone('#f2df7e'), grade: [0, 0.7], veins: 5, veined: 0.14, fibres: 0.18, age: 0.25 };
		whorl(m, 9, { count: 3, length: 0.96, width: 0.31, tilt: 0.04, curl: 0.12, cup: 0.35, cupTip: 0.8, shape: 'oval', loose: 0.07, wob: 0.07, twist: 0.12, colors });
		whorl(m, 10, { count: 3, rotate: Math.PI / 3, length: 0.92, width: 0.29, tilt: 0.1, curl: 0.08, cup: 0.4, cupTip: 0.9, shape: 'oval', loose: 0.07, wob: 0.07, twist: 0.12, z: 0.02, colors });
		const frill = m.paint((u, v) => {
			const ridge = Math.cos(u * Math.PI * 22) * 0.5;
			const c = between(tone('#b5650a'), tone('#f39a10'), smoothstep(0.25, 1, v));
			return [...c.map((x) => x * (1 + ridge * 0.14 + (hash2(Math.floor(u * 80), Math.floor(v * 30), 3) - 0.5) * 0.06)), ridge * 0.6];
		}, 0.5);
		m.grid(160, 26, (i, j) => {
			const a = i * TAU;
			const wave = Math.sin(a * 11 + Math.sin(a * 3) * 1.2) * 0.045 + Math.sin(a * 23 + 2) * 0.016;
			const r = mix(0.11, 0.27, j ** 0.8) + smoothstep(0.75, 1, j) * 0.085 + wave * j ** 5;
			return [Math.sin(a) * r, Math.cos(a) * r, 0.02 + j * 0.36 - smoothstep(0.8, 1, j) * 0.02 + wave * j ** 4 * 0.7];
		}, frill, (i, j) => [i * 2 - 1, j]);
		m.grain([0, 0, 0], 0.13, m.paint(plain(tone('#8c7a14')), 0.1), 0.2, [0, 0, 1], 8);
		stamens(m, 11, { count: 6, reach: 0.06, rise: 0.2, width: 0.01, anther: 0.02, long: 2.4, filament: '#d8c24a', pollen: '#efc22a', loose: 0.1 });
		m.tube([[0, 0, 0], [0.01, 0, 0.15], [0, 0.01, 0.3]], 0.014, 0.022, m.paint(plain(tone('#d9d27a')), 0.2), 6);
	},
	// Peony : broad guard petals, then a ball of ruffled ones, gold between them
	peony: (m) => {
		const colors = { base: tone('#cc3f74'), tip: tone('#f6b3c6'), grade: [0, 0.9], veins: 6, vein: tone('#cf6b90'), veined: 0.16, fibres: 0.16, rim: tone('#fbe0e6'), rimmed: 0.55, age: 0.08 };
		whorl(m, 12, { count: 8, length: 0.95, width: 0.42, tilt: 0.06, curl: 0.5, cup: 0.6, cupTip: 0.8, shape: 'broad', notch: 0.06, loose: 0.1, wob: 0.06, ruffle: 0.026, waves: 1.8, colors });
		whorl(m, 13, { count: 7, rotate: 0.4, length: 0.8, width: 0.36, tilt: 0.3, curl: 0.6, cup: 0.8, cupTip: 1.0, shape: 'broad', notch: 0.08, loose: 0.12, wob: 0.07, ruffle: 0.034, waves: 1.8, z: 0.03, colors });
		double(m, 14, { count: 62, length: [0.68, 0.2], width: [0.24, 0.1], tilt: [0.55, 1.45], z: [0.05, 0.16], curl: [0.75, 0.35], cup: [1.0, 1.3], shape: 'wedge', notch: 0.16, toothed: 1.5, teeth: 0.06, ruffle: 0.06, waves: 3, wob: 0.14, loose: 0.2, fine: 0.9, colors, deep: { base: tone('#c23368'), tip: tone('#f29ab4') } });
		stamens(m, 15, { count: 26, reach: 0.22, rise: 0.3, width: 0.007, anther: 0.016, long: 2, filament: '#e6c86a', pollen: '#e8a81a' });
	},
	// Wisteria : a raceme hanging from its stalk, pea flowers opening from its top down to buds
	wisteria: (m) => {
		const stem = [[0.1, 0.99], [0.07, 0.6], [0.02, 0.1], [-0.03, -0.45], [-0.02, -0.96]];
		stalk(m, stem, 0.017, 0.007, '#76803e');
		const kinds = Array.from({ length: 5 }, (_, k) => pea(160 + k, ['#8f78d0', '#8069c8', '#9a86d8', '#7259bd', '#8a70cc'][k]));
		const bud = Array.from({ length: 3 }, (_, k) => {
			const b = new Model();
			b.grain([0, 0.5, 0], 0.3, b.paint(plain(tone('#4f3a96'), tone('#8670cc'), k), 0.3), 1.9, [0.2, 1, 0], 7);
			b.grain([0, 0.08, 0], 0.17, b.paint(plain(tone('#5d5a3c'), tone('#6d5a78'), k), 0.2), 1.2, [0, 1, 0], 5);
			return b;
		});
		const count = 92;
		for (let i = count - 1; i >= 0; i--) {
			const t = i / (count - 1);
			const p = along(stem, 0.05 + t * 0.94);
			const a = i * GOLDEN;
			const spread = mix(0.25, 0.018, t ** 0.85);
			const side = Math.sin(a);
			const front = Math.cos(a);
			const size = mix(0.15, 0.055, t ** 0.9) * (0.9 + rnd(i, 4) * 0.2);
			const at = [p.x + side * spread, Math.min(p.y - Math.abs(side) * spread * 0.12, 0.88), front * spread * 0.8];
			m.tube([[p.x, p.y + 0.03, 0], [p.x + side * spread * 0.5, at[1] + 0.035, at[2] * 0.6], at], 0.005, 0.004, m.paint(plain(tone('#8a7a8c')), 0.2), 4);
			m.add(t > 0.76 ? bud[i % 3] : kinds[i % 5], { at, size: t > 0.76 ? size * 0.8 : size, turn: t > 0.76 ? Math.PI - side * 0.9 : -side * 0.7 + around(i, 5, 0.3), lean: [side * 0.7, 0.1], tint: Array(3).fill(mix(1.12, 0.85, t)) });
		}
	},
	// ----- Summer -----
	// Cornflower : a crown of trumpets cut into pointed teeth, blue, round a violet tuft
	cornflower: (m) => {
		const colors = { base: tone('#3a49b8'), tip: tone('#4f7df0'), grade: [0, 0.8], veins: 4, vein: tone('#2f45b4'), veined: 0.26, fibres: 0.16, rim: tone('#7fa0f8'), rimmed: 0.25, age: 0.05 };
		const trumpets = (seed, count, size, tilt, rotate, z) => {
			for (let i = 0; i < count; i++) {
				const own = seed * 100 + i;
				const yaw = rotate + (i / count) * TAU + around(own, 1, 0.13);
				const long = size * (1 + around(own, 2, 0.1));
				const [x, y] = [Math.sin(yaw), Math.cos(yaw)];
				const throat = long * 0.46;
				m.tube([[x * 0.1, y * 0.1, z], [x * throat * 0.6, y * throat * 0.6, z + tilt * throat * 0.7], [x * throat, y * throat, z + tilt * throat]], 0.02, 0.045, m.paint(plain(tone('#5a4fb4'), tone('#4a64d8'), own), 0.4), 7);
				for (let k = 0; k < 6; k++) {
					const fan = (k / 5 - 0.5) * 1.5;
					m.petal({ at: [x * throat * 0.86, y * throat * 0.86, z + tilt * throat + 0.012 + Math.abs(fan) * 0.05 + k * 0.0012], yaw: yaw + fan + around(own * 7 + k, 3, 0.08), length: long * 0.56 * (1 - Math.abs(fan) * 0.16) * (1 + around(own * 7 + k, 4, 0.08)), width: 0.078, tilt: 0.16 + tilt + around(own * 7 + k, 5, 0.12), curl: 0.35, cup: 0.7, cupTip: 1.0, shape: 'pointed', wob: 0.06, seed: own * 7 + k, fine: 0.6, part: m.paint(silk({ ...colors, seed: own * 7 + k }), 0.5) });
				}
			}
		};
		trumpets(61, 9, 0.98, 0.08, 0.1, 0);
		trumpets(62, 6, 0.7, 0.42, 0.45, 0.04);
		stamens(m, 63, { count: 46, reach: 0.27, rise: 0.27, width: 0.014, anther: 0.021, long: 3.2, filament: '#7a3fae', pollen: '#38205e', loose: 0.3 });
	},
	// Scabious : a lilac pincushion, its outer florets larger and frilled, pale pins standing over it
	scabious: (m) => {
		const colors = { base: tone('#a99bdc'), tip: tone('#8f86dc'), grade: [0, 0.9], veins: 5, vein: tone('#7a6cc8'), veined: 0.24, fibres: 0.12, rim: tone('#c9c2f0'), rimmed: 0.4, age: 0.06 };
		whorl(m, 64, { count: 11, from: 0.3, length: 0.66, width: 0.2, tilt: 0.03, curl: 0.22, cup: 0.4, cupTip: 0.5, shape: 'broad', notch: 0.13, ruffle: 0.028, waves: 3, loose: 0.1, wob: 0.09, colors });
		whorl(m, 65, { count: 10, rotate: 0.3, from: 0.26, length: 0.46, width: 0.19, tilt: 0.24, curl: 0.2, cup: 0.5, cupTip: 0.6, shape: 'broad', notch: 0.13, ruffle: 0.028, waves: 3, loose: 0.14, wob: 0.09, z: 0.04, colors });
		m.grain([0, 0, -0.02], 0.4, m.paint(plain(tone('#6f66b4')), 0), 0.42, [0, 0, 1], 16);
		const kinds = Array.from({ length: 5 }, (_, k) => {
			const f = new Model();
			whorl(f, 660 + k, { count: 4, rotate: k, length: 0.95, width: 0.42, tilt: 0.45, curl: 0.2, cup: 0.6, shape: 'round', loose: 0.14, wob: 0.12, fine: 0.5, colors: { ...colors, base: tone('#8f84cc'), tip: tone(['#a79fe4', '#b4aae8', '#9c92dc', '#beb6ec', '#a49ae2'][k]) } });
			return f;
		});
		for (let i = 0; i < 52; i++) {
			const share = Math.sqrt((i + 0.5) / 52);
			const a = i * GOLDEN;
			const r = share * 0.38;
			m.add(kinds[i % 5], { at: [Math.sin(a) * r, Math.cos(a) * r, 0.17 - share * share * 0.09], size: 0.075 + rnd(i, 71) * 0.02, turn: rnd(i, 72) * TAU, lean: [Math.sin(a) * share * 0.6, Math.cos(a) * share * 0.6] });
		}
		stamens(m, 67, { count: 34, reach: 0.38, rise: 0.25, width: 0.006, anther: 0.013, long: 1.7, filament: '#cfc8ee', pollen: '#efeaf6', loose: 0.25, from: 0.1, z: 0.1, bend: 0.8 });
	},

	// Rose : its petals on their spiral, rolled back at their rim, closed over its heart
	rose: (m) => {
		const colors = { base: tone('#e9b0a0'), middle: tone('#e58fa0'), tip: tone('#f0b3bf'), grade: [0, 1], veins: 7, veined: 0.1, fibres: 0.12, rim: tone('#f9d6da'), rimmed: 0.5, age: 0.12 };
		double(m, 18, { count: 13, length: [0.9, 0.7], width: [0.52, 0.42], tilt: [0.1, 0.62], z: [0, 0.08], curl: [0.2, 0.42], cup: [0.45, 1.2], cupTip: [0.3, 0.8], shape: 'broad', round: 0.04, notch: 0.02, edge: -0.12, ruffle: 0.014, wob: 0.07, colors, deep: { base: tone('#d97a88'), tip: tone('#e890a4') } });
		double(m, 19, { count: 19, length: [0.66, 0.4], width: [0.38, 0.13], tilt: [0.75, 1.45], z: [0.1, 0.2], curl: [0.55, 0.3], cup: [1.6, 2.6], cupTip: [1.1, 2.4], shape: 'broad', round: 0.05, edge: -0.3, ruffle: 0.012, wob: 0.06, loose: 0.07, colors: { ...colors, base: tone('#cf5f74'), middle: tone('#dc7388'), tip: tone('#ea96a8') }, deep: { base: tone('#a83250'), tip: tone('#d4627c') } });
	},
	// Lavender : three spikes, whorl over whorl of grey-violet calyces, small lipped flowers open among them
	lavender: (m) => {
		const stems = [
			{ points: [[0, -0.99], [-0.06, -0.3], [-0.2, 0.3], [-0.4, 0.9]], from: 0.44 },
			{ points: [[0, -0.99], [0.04, -0.2], [0.1, 0.4], [0.14, 0.95]], from: 0.38 },
			{ points: [[0, -0.99], [0.12, -0.35], [0.36, 0.2], [0.62, 0.74]], from: 0.47 }
		];
		const { calyx, open } = labiate();
		stems.forEach(({ points, from }, s) => {
			stalk(m, points, 0.011, 0.006, '#7d8c62', s);
			for (const side of [-1, 1]) {
				const p = along(points, 0.2 + s * 0.04);
				blade(m, 200 + s * 2 + side, [p.x, p.y, 0.01], p.way + side * 0.35, 0.34, 0.016, '#8d9c78');
			}
			const rows = 11;
			for (let r = 0; r < rows; r++) {
				const t = r ? mix(from + 0.1, 0.99, (r - 1) / (rows - 2)) : from;
				const p = along(points, t);
				const full = Math.sin(Math.PI * clamp((r + 2.2) / (rows + 2.4))) ** 0.6;
				for (let k = 0; k < 11; k++) {
					const a = (k / 11) * TAU + r * 0.5;
					const own = s * 1000 + r * 20 + k;
					const way = p.way + Math.sin(a) * (0.85 - r * 0.03) + around(own, 41, 0.15);
					const at = [p.x + Math.cos(p.way) * Math.sin(a) * 0.016, p.y - Math.sin(p.way) * Math.sin(a) * 0.016 + around(own, 42, 0.012), Math.cos(a) * 0.02];
					m.add((rnd(own, 43) < 0.3 ? open : calyx)[own % 4], { at, size: 0.088 * full * (0.85 + rnd(own, 44) * 0.3), turn: -way, lean: [0, Math.cos(a) * 0.7], tint: Array(3).fill(0.85 + rnd(own, 45) * 0.35) });
				}
			}
		});
	},
	// Dahlia : rows of petals rolled into quills, on their spiral, coral to gold
	dahlia: (m) => {
		const colors = { base: tone('#c22c1c'), tip: tone('#f7a552'), grade: [0.05, 0.95], veins: 3, veined: 0.22, fibres: 0.2, rim: tone('#f6b460'), rimmed: 0.35, age: 0.08 };
		double(m, 21, { count: 110, length: [0.95, 0.16], width: [0.125, 0.06], tilt: [0.02, 1.35], z: [0, 0.3], curl: [0.22, 0.35], cup: [1.5, 2.1], cupTip: [0.7, 2.0], shape: 'oval', wob: 0.03, loose: 0.05, fine: 0.7, fall: 1, close: 1.15, colors, deep: { base: tone('#9e1a1e'), tip: tone('#e2603a') } });
	},
	// Poppy : four crumpled petals of thin silk, scarlet, black at their root ; its ribbed crown among dark stamens
	poppy: (m) => {
		const colors = { base: tone('#b3130a'), tip: tone('#e23a1c'), grade: [0.1, 0.9], veins: 9, vein: tone('#a80f0c'), veined: 0.2, fibres: 0.3, blotch: { color: tone('#170a10'), to: 0.3, strength: 0.92 }, rim: tone('#f0603a'), rimmed: 0.4, age: 0.06 };
		const petal = { shape: 'broad', cup: 0.4, cupTip: 0.3, round: 0.05, loose: 0.06, wob: 0.1, ruffle: 0.026, waves: 3.5, colors, thin: 0.8 };
		whorl(m, 45, { ...petal, count: 2, rotate: 0.35, length: 0.93, width: 0.7, tilt: 0.08, curl: 0.4 });
		whorl(m, 46, { ...petal, count: 2, rotate: 0.35 + Math.PI / 2, length: 0.86, width: 0.62, tilt: 0.3, curl: 0.3, z: 0.075 });
		stamens(m, 47, { count: 110, reach: 0.25, rise: 0.15, width: 0.0045, anther: 0.0165, long: 1.7, filament: '#2a1a2e', pollen: '#4a3f52', from: 0.05 });
		m.grain([0, 0, 0.1], 0.085, m.paint(plain(tone('#6f8250'), tone('#93a56c')), 0.1), 1.1, [0, 0, 1], 10);
		const crown = m.paint(plain(tone('#4a3a3c'), tone('#6d5a52')), 0.1);
		for (let i = 0; i < 9; i++) {
			const a = (i / 9) * TAU;
			m.tube([[0, 0, 0.2], [Math.sin(a) * 0.045, Math.cos(a) * 0.045, 0.198], [Math.sin(a) * 0.082, Math.cos(a) * 0.082, 0.18]], 0.009, 0.007, crown, 5);
		}
	},
	// Oxeye daisy : white rays, two-creased and nicked at their tip, around a flat golden heart
	daisy: (m) => {
		const colors = { base: tone('#dfe0c8'), tip: tone('#f7f6ef'), grade: [-0.05, 0.35], veins: 3, vein: tone('#c9ccbe'), veined: 0.35, fibres: 0.1, age: 0.12 };
		whorl(m, 22, { count: 17, from: 0.2, length: 0.76, width: 0.088, tilt: 0.02, curl: 0.12, cup: 0.5, cupTip: 0.35, shape: 'spoon', notch: 0.022, loose: 0.07, wob: 0.07, twist: 0.06, colors });
		whorl(m, 23, { count: 15, rotate: 0.2, from: 0.2, length: 0.71, width: 0.084, tilt: 0.09, curl: 0.1, cup: 0.55, cupTip: 0.35, shape: 'spoon', notch: 0.022, loose: 0.09, wob: 0.07, twist: 0.06, z: 0.02, colors });
		heart(m, 24, { count: 330, radius: 0.27, size: 0.0145, z: 0.05, rise: 0.07, hollow: 0.05, inner: '#b98a0c', outer: '#f4b814', long: 1.7 });
	},
	// ----- Autumn -----
	// Chrysanthemum : a cushion of long petals curling in over its heart, rust outside, gold within
	chrysanthemum: (m) => {
		const colors = { base: tone('#b5480c'), tip: tone('#f3ac2e'), grade: [0.0, 0.8], veins: 3, veined: 0.2, fibres: 0.2, rim: tone('#fbd987'), rimmed: 0.45, age: 0.04 };
		double(m, 25, { count: 150, length: [0.98, 0.3], width: [0.1, 0.062], tilt: [0.05, 1.15], z: [0, 0.3], curl: [0.9, 1.7], cup: [1.1, 1.6], cupTip: [1.0, 1.5], shape: 'spoon', wob: 0.07, loose: 0.13, fine: 0.7, fall: 0.95, close: 1.1, colors, deep: { base: tone('#b5480c'), tip: tone('#f7bd45') } });
	},
	// Cosmos : eight pleated petals, toothed, silky
	cosmos: (m) => {
		const colors = { base: tone('#a8386e'), middle: tone('#d978a6'), tip: tone('#dd85af'), grade: [0, 0.8], veins: 6, vein: tone('#a83a74'), veined: 0.3, fibres: 0.2, rim: tone('#efb6cf'), rimmed: 0.3, age: 0.1 };
		whorl(m, 26, { count: 8, from: 0.05, length: 0.9, width: 0.3, tilt: 0.06, curl: 0.06, cup: 0.35, cupTip: 0.25, shape: 'wedge', teeth: 0.06, toothed: 1.5, loose: 0.07, wob: 0.06, ruffle: 0.012, colors });
		heart(m, 27, { count: 90, radius: 0.12, size: 0.0125, z: 0.05, rise: 0.06, ...YELLOW, long: 2.2 });
	},
	// Japanese anemone : rounded petals, clear rose, around a wide ring of golden stamens and a green button
	anemone: (m) => {
		const colors = { base: tone('#c9608c'), tip: tone('#e6a3bf'), grade: [0, 0.8], veins: 5, vein: tone('#b04a7c'), veined: 0.3, fibres: 0.16, rim: tone('#f4cddb'), rimmed: 0.35, age: 0.15 };
		whorl(m, 28, { count: 5, length: 0.94, width: 0.42, tilt: 0.08, curl: 0.4, cup: 0.5, cupTip: 0.8, shape: 'broad', notch: 0.03, loose: 0.1, wob: 0.09, ruffle: 0.014, colors });
		whorl(m, 29, { count: 3, rotate: 0.55, length: 0.8, width: 0.36, tilt: 0.24, curl: 0.4, cup: 0.6, cupTip: 0.9, shape: 'broad', notch: 0.03, loose: 0.1, wob: 0.09, ruffle: 0.014, z: 0.025, colors });
		stamens(m, 30, { count: 90, reach: 0.24, rise: 0.14, width: 0.005, anther: 0.0165, long: 1.6, filament: '#e8dca0', pollen: '#eaa414', from: 0.07 });
		heart(m, 31, { count: 60, radius: 0.085, size: 0.012, z: 0.12, rise: 0.06, inner: '#6f8c2c', outer: '#a3b84a' });
	},
	// Aster : fine violet rays, each its own, around a golden heart
	aster: (m) => {
		const colors = { base: tone('#6a4cb4'), tip: tone('#a48bdc'), grade: [0, 0.85], veins: 3, veined: 0.24, fibres: 0.2, rim: tone('#c3b2ea'), rimmed: 0.3, age: 0.06 };
		whorl(m, 32, { count: 34, from: 0.12, length: 0.82, width: 0.062, tilt: 0.0, curl: 0.16, cup: 0.7, cupTip: 1.1, shape: 'oval', loose: 0.09, wob: 0.09, twist: 0.12, fine: 0.7, colors });
		whorl(m, 33, { count: 29, rotate: 0.1, from: 0.12, length: 0.7, width: 0.058, tilt: 0.14, curl: 0.14, cup: 0.8, cupTip: 1.2, shape: 'oval', loose: 0.12, wob: 0.09, twist: 0.12, z: 0.02, fine: 0.7, colors });
		heart(m, 34, { count: 150, radius: 0.19, size: 0.014, z: 0.05, rise: 0.07, ...YELLOW, long: 1.9 });
	},
	// Nerine : an umbel of flowers with narrow petals, waved and rolled back, long stamens
	nerine: (m) => {
		const one = (seed) => {
			const f = new Model();
			whorl(f, seed, { count: 6, length: 0.95, width: 0.085, tilt: 0.75, curl: -1.6, cup: 0.7, cupTip: 0.4, shape: 'strap', ruffle: 0.035, waves: 4, loose: 0.1, wob: 0.06, fine: 0.8, colors: { base: tone('#e88aae'), tip: tone('#d32a70'), grade: [0, 0.7], veins: 1, stripe: { color: tone('#a3164e'), width: 0.22, to: 0.85, strength: 0.5 }, veined: 0.1, rim: tone('#ee7aa8'), rimmed: 0.4 } });
			stamens(f, seed + 40, { count: 7, reach: 0.62, rise: 0.55, width: 0.011, anther: 0.03, long: 2, filament: '#ee8fb2', pollen: '#5c2038', loose: 0.2 });
			return f;
		};
		for (let i = 0; i < 8; i++) {
			const a = i ? (i / 7) * TAU + 0.3 : 0;
			const r = i ? 0.46 : 0.02;
			const at = [Math.sin(a) * r, Math.cos(a) * r, i ? 0.1 + (i % 2) * 0.05 : 0.22];
			m.tube([[0, 0, -0.12], [at[0] * 0.6, at[1] * 0.6, at[2] * 0.4], at], 0.014, 0.011, m.paint(plain(tone('#7d7a3c'), tone('#a8744e'), i), 0.1), 6);
			m.add(one(350 + i), { at, size: 0.46, turn: rnd(i, 61) * TAU, lean: [Math.sin(a) * (i ? 0.75 : 0), Math.cos(a) * (i ? 0.75 : 0)] });
		}
	},
	// ----- Winter -----
	// Hellebore : five broad sepals, greenish cream, freckled with plum ; its crown of nectaries and stamens
	hellebore: (m) => {
		const colors = { base: tone('#8f9e56'), tip: tone('#e9dfc8'), grade: [0, 0.45], veins: 6, vein: tone('#a8627c'), veined: 0.32, freckles: { color: tone('#75203f'), to: 0.72, scale: 24 }, rim: tone('#d3a3ac'), rimmed: 0.45, age: 0.25, fibres: 0.1 };
		whorl(m, 36, { count: 5, length: 0.94, width: 0.5, tilt: 0.1, curl: 0.4, cup: 0.5, cupTip: 0.75, shape: 'broad', loose: 0.08, wob: 0.08, ruffle: 0.01, colors });
		whorl(m, 37, { count: 12, length: 0.17, width: 0.035, tilt: 0.4, curl: 0.5, cup: 2, shape: 'spoon', loose: 0.1, z: 0.02, fine: 0.4, colors: { base: tone('#6f8c2c'), tip: tone('#b5bf5a'), veins: 1 } });
		stamens(m, 38, { count: 60, reach: 0.25, rise: 0.17, width: 0.006, anther: 0.017, long: 1.7, filament: '#e2dfae', pollen: '#e9dc98' });
		for (let i = 0; i < 4; i++) m.tube([[0, 0, 0], [Math.sin(i * 1.57) * 0.03, Math.cos(i * 1.57) * 0.03, 0.14], [Math.sin(i * 1.57) * 0.06, Math.cos(i * 1.57) * 0.06, 0.25]], 0.022, 0.008, m.paint(plain(tone('#7d9a3c'), tone('#b06a80')), 0.2), 6);
	},
	// Crocus : a goblet of six satin tepals, lilac with finer violet veins, its orange style in the middle
	crocus: (m) => {
		const colors = { base: tone('#7a55b4'), middle: tone('#a48ad4'), tip: tone('#cdbcec'), grade: [0, 0.9], veins: 7, vein: tone('#6f4cae'), veined: 0.34, fibres: 0.14, rim: tone('#e2d8f6'), rimmed: 0.4, age: 0.05 };
		whorl(m, 73, { count: 3, length: 0.96, width: 0.36, tilt: 0.24, curl: 0.4, cup: 0.8, cupTip: 1.0, shape: 'oval', loose: 0.06, wob: 0.05, colors });
		whorl(m, 74, { count: 3, rotate: Math.PI / 3, length: 0.86, width: 0.34, tilt: 0.42, curl: 0.4, cup: 0.95, cupTip: 1.1, shape: 'oval', loose: 0.06, wob: 0.05, z: 0.03, colors });
		stamens(m, 75, { count: 3, reach: 0.17, rise: 0.2, width: 0.016, anther: 0.034, long: 3.2, filament: '#e8dcc0', pollen: '#eec04a', loose: 0.1, z: 0.03 });
		stamens(m, 76, { count: 9, reach: 0.13, rise: 0.33, width: 0.02, anther: 0.032, long: 2, filament: '#e8731a', pollen: '#f0821e', loose: 0.3, z: 0.05 });
	},

	// Snowdrop : three long outer tepals, spoon-like, three short inner ones marked with green
	snowdrop: (m) => {
		whorl(m, 40, { count: 3, length: 0.95, width: 0.33, tilt: 0.14, curl: 0.45, cup: 1.0, cupTip: 1.3, shape: 'spoon', loose: 0.06, wob: 0.05, colors: { base: tone('#c9d2b4'), tip: tone('#f1f2ea'), grade: [0, 0.4], veins: 5, vein: tone('#bcc9a8'), veined: 0.3, fibres: 0.08, age: 0.1 } });
		whorl(m, 41, { count: 3, rotate: Math.PI / 3, length: 0.42, width: 0.18, tilt: 0.6, curl: 0.4, cup: 1.1, shape: 'broad', notch: 0.24, loose: 0.04, z: 0.03, colors: { base: tone('#e4e9d8'), tip: tone('#4d8a2c'), grade: [0.5, 0.82], veins: 4, vein: tone('#6f9a48'), veined: 0.3, rim: tone('#eef2e4'), rimmed: 0.75 } });
		stamens(m, 42, { count: 6, reach: 0.05, rise: 0.2, width: 0.01, anther: 0.022, long: 2.8, filament: '#e2d88a', pollen: '#e09a14', loose: 0.1 });
	},
	// Cyclamen : five petals swept back and twisted, magenta, darker at their mouth
	cyclamen: (m) => {
		whorl(m, 43, { count: 5, from: 0.07, length: 0.92, width: 0.25, tilt: 0.75, curl: -0.95, cup: 0.6, cupTip: 0.8, twist: 0.95, shape: 'oval', loose: 0.1, wob: 0.07, ruffle: 0.014, colors: { base: tone('#b42a70'), tip: tone('#e794bd'), grade: [0.1, 0.95], veins: 4, vein: tone('#b03878'), veined: 0.26, fibres: 0.16, blotch: { color: tone('#5c0c36'), to: 0.26 } } });
		const mouth = m.paint(plain(tone('#8c1c54'), tone('#c94a8c')), 0.3);
		m.grid(60, 8, (i, j) => {
			const a = i * TAU;
			const r = mix(0.11, 0.085, j) + Math.sin(a * 5) * 0.012;
			return [Math.sin(a) * r, Math.cos(a) * r, 0.04 + j * 0.1];
		}, mouth, (i, j) => [i * 2 - 1, j]);
		m.grain([0, 0, 0.02], 0.1, m.paint(plain(tone('#3c0824')), 0), 0.3, [0, 0, 1], 8);
		m.tube([[0, 0, 0], [0, 0, 0.1], [0.01, 0, 0.18]], 0.014, 0.01, m.paint(plain(tone('#e6c08a')), 0.2), 5);
	},
	// Winter jasmine : bare green twigs, arching, their small yellow stars, buds flushed red
	jasmine: (m) => {
		const stems = [
			[[-0.94, -0.52], [-0.4, -0.05], [0.15, 0.2], [0.76, 0.32]],
			[[-0.4, -0.05], [-0.2, 0.45], [0.05, 0.74]],
			[[0.15, 0.2], [0.45, -0.3], [0.62, -0.74]]
		];
		stems.forEach((points, i) => stalk(m, points, i ? 0.013 : 0.018, 0.007, '#5d7a2e', i));
		const star = Array.from({ length: 4 }, (_, k) => {
			const f = new Model();
			whorl(f, 440 + k, { count: 6, from: 0.06, length: 0.9, width: 0.26, tilt: 0.14, curl: 0.1 - k * 0.08, cup: 0.6, cupTip: 0.9, shape: 'oval', loose: 0.1, wob: 0.1, ruffle: 0.012, fine: 0.7, colors: { base: tone('#d29404'), tip: tone('#f3cf1e'), grade: [0, 0.6], veins: 3, veined: 0.2, fibres: 0.16, age: 0.2 } });
			f.tube([[0, 0, -0.35], [0, 0, -0.1], [0, 0, 0.04]], 0.07, 0.1, f.paint(plain(tone('#a8841a'), tone('#e0ac10')), 0.2), 8);
			f.grain([0, 0, 0.07], 0.05, f.paint(plain(tone('#dfe08a')), 0.1), 1.3, [0, 0, 1], 5);
			return f;
		});
		const bud = new Model();
		bud.grain([0, 0.5, 0], 0.22, bud.paint(plain(tone('#a83a1e'), tone('#e2b020')), 0.2), 2.1, [0, 1, 0], 7);
		bud.grain([0, 0.08, 0], 0.17, bud.paint(plain(tone('#4d6a24')), 0.1), 1.4, [0, 1, 0], 6);
		const sprig = (x, y, size, i) => {
			m.grain([x, y, 0], 0.022, m.paint(plain(tone('#6f7f34')), 0.1), 1.3, [0, 1, 0], 5);
			m.add(star[i % 4], { at: [x + around(i, 71, 0.03), y + around(i, 72, 0.03), 0.09], size, turn: i * 1.3, lean: [around(i, 73, 0.5), around(i, 74, 0.5)] });
		};
		[[-0.4, -0.05, 0.25], [0.15, 0.2, 0.26], [0.72, 0.31, 0.23], [0.05, 0.72, 0.24], [0.61, -0.72, 0.23], [-0.22, 0.42, 0.2], [0.44, -0.28, 0.2], [-0.72, -0.34, 0.21]].forEach(([x, y, size], i) => sprig(x, y, size, i));
		stems.forEach((points, s) => {
			for (let i = 0; i < 9; i++) {
				const p = along(points, 0.08 + i * 0.1);
				const side = i % 2 ? 1 : -1;
				m.add(bud, { at: [p.x, p.y, 0.015], size: 0.07 + rnd(s * 9 + i, 75) * 0.05, turn: -(p.way + side * 0.8) });
			}
		});
	},
	// Heather : sprigs thick with hanging bells, pink to mauve, over their needles
	heather: (m) => {
		const stems = [
			[[0, -0.99], [-0.12, -0.3], [-0.34, 0.3], [-0.5, 0.92]],
			[[0, -0.99], [0.02, -0.2], [0.04, 0.4], [0.02, 0.96]],
			[[0, -0.99], [0.16, -0.3], [0.38, 0.26], [0.56, 0.88]],
			[[-0.12, -0.3], [-0.4, 0], [-0.8, 0.4]],
			[[0.16, -0.3], [0.5, -0.1], [0.84, 0.24]]
		];
		const bell = Array.from({ length: 5 }, (_, k) => {
			const b = new Model();
			const color = tone(['#b24a86', '#c46a9c', '#a04a8c', '#cc7cab', '#b8588c'][k]);
			const skin = b.paint(plain(color.map((v) => v * 0.8), between(color, tone('#f0c4d8'), 0.35), k, 0.3), 0.5);
			b.grid(16, 10, (i, j) => {
				const a = i * TAU;
				const r = 0.3 * Math.sin(Math.PI * clamp(j * 0.78 + 0.06)) ** 0.6 + smoothstep(0.85, 1, j) * 0.07 * (1 + Math.sin(a * 4));
				return [Math.sin(a) * r, j * 0.95, Math.cos(a) * r];
			}, skin, (i, j) => [i * 2 - 1, j]);
			b.grain([0, 1.02, 0], 0.07, b.paint(plain(tone('#5a2440')), 0), 1.6, [0, 1, 0], 4);
			b.grain([0, 0.02, 0], 0.16, b.paint(plain(tone('#7a8a4a'), tone('#a86a80')), 0.2), 1, [0, 1, 0], 5);
			return b;
		});
		const needles = Array.from({ length: 4 }, (_, k) => m.paint(plain(tone(['#3f5426', '#4d6430', '#5d7238', '#48602c'][k]), tone(['#5d7438', '#6f8444', '#7d8c4a', '#647c3c'][k]), k), 0.2));
		stems.forEach((points, s) => {
			stalk(m, points, 0.01, 0.005, '#6a5436', s);
			const long = s < 3 ? 1 : 0.6;
			for (let i = 0; i < 190 * long; i++) {
				const own = s * 1000 + i;
				const t = 0.08 + (i / (190 * long)) * 0.92;
				const p = along(points, t);
				const a = i * GOLDEN;
				const way = p.way + Math.sin(a) * 0.9;
				const l = 0.055 * (0.7 + rnd(own, 81) * 0.5);
				m.tube([[p.x, p.y, Math.cos(a) * 0.006], [p.x + Math.sin(way) * l * 0.5, p.y + Math.cos(way) * l * 0.5, Math.cos(a) * 0.02], [p.x + Math.sin(way) * l, p.y + Math.cos(way) * l, Math.cos(a) * 0.028]], 0.0048, 0.002, needles[i % 4], 4);
			}
			const count = Math.round(92 * long);
			for (let i = 0; i < count; i++) {
				const own = s * 1000 + i + 500;
				const t = mix(s < 3 ? 0.34 : 0.22, 0.995, i / (count - 1));
				const p = along(points, t);
				const a = i * GOLDEN;
				const out = 0.022 + 0.018 * Math.sin(Math.PI * clamp((i + 8) / (count + 10)));
				const way = p.way + Math.sin(a) * 1.9 + around(own, 82, 0.25);
				m.add(bell[own % 5], { at: [p.x + Math.sin(way) * out * 0.8, p.y + Math.cos(way) * out * 0.6, Math.cos(a) * 0.035 + 0.012], size: mix(0.062, 0.036, (i / count) ** 2) * (0.85 + rnd(own, 83) * 0.3), turn: -way, lean: [0, Math.cos(a) * 0.35], tint: Array(3).fill(0.82 + rnd(own, 84) * 0.36) });
			}
		});
	}
};

/** A pea flower, seen from the front : its standard thrown back, pale with a yellow eye, its wings over its keel */
function pea(seed, color) {
	const f = new Model();
	const deep = tone(color);
	const pale = between(deep, tone('#e4d8f2'), 0.55);
	const standard = { tilt: 0.5, curl: -0.6, cup: 0.35, cupTip: 0.2, shape: 'broad', notch: 0.07, wob: 0.08, ruffle: 0.012, fine: 0.5 };
	f.petal({ ...standard, yaw: 0, length: 0.95, width: 0.55, seed, part: f.paint(silk({ base: tone('#e9dc8c'), tip: pale, grade: [0.12, 0.34], veins: 5, vein: deep, veined: 0.35, rim: between(pale, deep, 0.4), rimmed: 0.5, seed }), 0.5) });
	for (const side of [-1, 1])
		f.petal({ at: [side * 0.04, 0.05, 0.06], yaw: Math.PI - side * 0.22, length: 0.72, width: 0.24, tilt: 0.75, curl: -0.5, cup: 1.1, shape: 'spoon', wob: 0.06, fine: 0.5, seed: seed + side + 5, part: f.paint(silk({ base: deep.map((v) => v * 0.9), tip: deep.map((v) => v * 0.8), veins: 3, veined: 0.2, rim: pale, rimmed: 0.25, seed: seed + side }), 0.4) });
	f.grain([0, 0.02, -0.06], 0.14, f.paint(plain(tone('#6d5a78')), 0.1), 1.1, [0, 0, 1], 6);
	return f;
}

/** Lavender's calyces, ribbed, and its flowers, lipped */
function labiate() {
	const calyx = [0, 1, 2, 3].map((k) => {
		const c = new Model();
		const skin = c.paint((u, v) => {
			const rib = Math.cos(u * Math.PI * 7);
			const color = between(tone('#75709a'), tone(['#4b3688', '#54409a', '#43307c', '#5d48a0'][k]), smoothstep(0.05, 0.6, v));
			return [...color.map((x) => x * (1 + rib * 0.22)), rib];
		}, 0.2);
		c.grid(16, 8, (i, j) => [Math.sin(i * TAU) * 0.2 * Math.sin(Math.PI * clamp(j * 0.8 + 0.14)) ** 0.5, j * 0.85, Math.cos(i * TAU) * 0.2 * Math.sin(Math.PI * clamp(j * 0.8 + 0.14)) ** 0.5], skin, (i, j) => [i * 2 - 1, j]);
		return c;
	});
	const open = [0, 1, 2, 3].map((k) => {
		const f = new Model();
		f.add(calyx[k], {});
		const colors = { base: tone('#5f48ac'), tip: tone(['#8c76d0', '#7d66c4', '#9a86da', '#866ecc'][k]), grade: [0, 0.6], veins: 2, veined: 0.2 };
		for (const [yaw, length] of [[-0.45, 0.6], [0.45, 0.6], [-1.5, 0.45], [1.5, 0.45], [Math.PI, 0.45]])
			f.petal({ at: [0, 0.95, 0.06], yaw: yaw + around(k, 91, 0.2), length, width: 0.24, tilt: 0.5, curl: -0.5, cup: 0.4, shape: 'round', wob: 0.1, seed: 900 + k * 7 + Math.round(yaw * 3), fine: 0.35, part: f.paint(silk({ ...colors, seed: 900 + k }), 0.5) });
		f.grain([0, 0.95, 0.08], 0.09, f.paint(plain(tone('#2c1c58')), 0), 0.8, [0, 0, 1], 5);
		return f;
	});
	return { calyx, open };
}

const names = Object.keys(FLOWERS);

if (!isMainThread) {
	parentPort.on('message', (name) => {
		const model = new Model();
		FLOWERS[name](model);
		model.fit();
		const { color, relief } = bake(model, CELL);
		parentPort.postMessage({ name, color, relief, triangles: model.index.length / 3 }, [color.buffer, relief.buffer]);
	});
} else {
	const argument = (flag) => (process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag) + 1] : null);
	const only = argument('--only')?.split(',');
	const started = performance.now();
	const sheet = new Uint8Array(SIZE * SIZE * 4);
	const relief = Buffer.alloc(SIZE * SIZE * 3, 128);
	for (let i = 2; i < relief.length; i += 3) relief[i] = 255;

	// The cells kept as they are : all but `only`
	const before = await sharp(argument('--from') ?? `${OUT}/meadow.webp`).ensureAlpha().raw().toBuffer();
	const keep = (index) => {
		for (let y = 0; y < CELL; y++) {
			const from = ((Math.floor(index / GRID) * CELL + y) * SIZE + (index % GRID) * CELL) * 4;
			before.copy(sheet, from, from, from + CELL * 4);
		}
		// (its relief read from its painting, as the garden used to)
		const [ox, oy] = [(index % GRID) * CELL, Math.floor(index / GRID) * CELL];
		const grey = (x, y) => {
			const o = ((oy + clamp(y, 0, CELL - 1)) * SIZE + ox + clamp(x, 0, CELL - 1)) * 4;
			return (before[o] * 0.3 + before[o + 1] * 0.55 + before[o + 2] * 0.15) / 255;
		};
		for (let y = 0; y < CELL; y++)
			for (let x = 0; x < CELL; x++) {
				const o = ((oy + y) * SIZE + ox + x) * 3;
				relief[o] = clamp(0.5 - (grey(x + 2, y) - grey(x - 2, y)) * 1.3) * 255;
				relief[o + 1] = clamp(0.5 + (grey(x, y + 2) - grey(x, y - 2)) * 1.3) * 255;
				// (its heart deep among its petals' bases : the others' shade is baked)
				relief[o + 2] = mix(0.42, 1, smoothstep(0.04, 0.6, Math.hypot(x / CELL - 0.5, y / CELL - 0.5) * 2)) * 255;
			}
	};
	const jobs = names.filter((name) => FLOWERS[name] && (!only || only.includes(name)));
	names.forEach((name, i) => !jobs.includes(name) && keep(i));

	let done = 0;
	const queue = [...jobs];
	await Promise.all(
		Array.from({ length: Math.min(queue.length, Math.max(1, availableParallelism() - 3)) }, () => {
			const worker = new Worker(new URL(import.meta.url), { workerData });
			return new Promise((resolve, reject) => {
				const next = () => {
					const name = queue.shift();
					if (name) worker.postMessage(name);
					else worker.terminate().then(resolve);
				};
				worker.on('error', reject);
				worker.on('message', (baked) => {
					const index = names.indexOf(baked.name);
					lay(sheet, SIZE, CELL, index % GRID, Math.floor(index / GRID), baked.color);
					lay(relief, SIZE, CELL, index % GRID, Math.floor(index / GRID), baked.relief, true);
					console.log(`[meadow] ${++done}/${jobs.length} ${baked.name} (${baked.triangles} triangles)`);
					next();
				});
				next();
			});
		})
	);

	const raw = { raw: { width: SIZE, height: SIZE, channels: 4 }, limitInputPixels: false };
	if (PREVIEW) {
		await sharp(sheet, raw).flatten({ background: '#3c5a2a' }).png().toFile(argument('--preview'));
	} else {
		const paper = { quality: 88, alphaQuality: 100, effort: 6, exact: true };
		await sharp(sheet, raw).webp(paper).toFile(`${OUT}/meadow.webp`);
		await sharp(sheet, raw).resize(SIZE / 2, SIZE / 2, { kernel: 'lanczos3' }).webp(paper).toFile(`${OUT}/meadow-2k.webp`);
		await sharp(relief, { raw: { width: SIZE, height: SIZE, channels: 3 }, limitInputPixels: false })
			.resize(RELIEF, RELIEF, { kernel: 'lanczos3' })
			.webp({ quality: 88, effort: 6 })
			.toFile(`${OUT}/meadow-relief.webp`);
	}
	console.log(`[meadow] done in ${((performance.now() - started) / 1000).toFixed(1)} s`, existsSync(OUT) ? '' : '(no folder)');
}
