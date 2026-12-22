/**
 * What the flowers are modelled and baked with : petals as true surfaces (curved, cupped, ruffled, veined), stamens,
 * florets, stems ; then seen from above, the light of the whole sky reaching each point of them through the others
 * (`DIRECTIONS` ways), and bounced from petal to petal. Everything runs here, once : the site only reads the sheets.
 */
import { clamp, hash2, hex, mix, smoothstep, valueNoise } from './lib.mjs';

export const fbm = (x, y, seed, octaves = 3) => {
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

const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encoded = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
/** A colour, linear */
export const tone = (value) => hex(value).map(linear);
const blend = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

const rise = (v, at, power) => Math.sin((Math.PI / 2) * clamp(v / at)) ** power;
/**
 * The half width of a petal along it (0 its root, 1 its tip), for a unit width. `cap` : it keeps its width up to its end,
 * rounded off across by so much (else it draws in to its point)
 */
export const SHAPES = {
	round: Object.assign((v) => rise(v, 0.6, 0.7) * (1 - 0.06 * smoothstep(0.6, 1, v)), { cap: 0.5 }),
	broad: Object.assign((v) => rise(v, 0.78, 0.85), { cap: 0.4 }),
	wedge: Object.assign((v) => 0.18 + 0.82 * rise(v, 0.95, 1), { cap: 0.16 }),
	strap: Object.assign((v) => 0.4 + 0.6 * rise(v, 0.55, 1), { cap: 0.07 }),
	spoon: Object.assign((v) => 0.28 + 0.72 * smoothstep(0.08, 0.75, v), { cap: 0.4 }),
	oval: (v) => Math.sin(Math.PI * clamp(v)) ** 0.75,
	pointed: (v) => Math.min(1, 1.72 * clamp(v) ** 0.62 * (1 - clamp(v)) ** 0.72)
};
/** Rows closer together toward the tip, where the outline turns */
const toTip = (j) => 1 - (1 - j) ** 1.55;

/** The petals laid so far, seen from above : how high they lie, over a square of `SPAN` each way, in `CELLS` a side */
const SPAN = 1.4;
const CELLS = 640;
/** How far over the others a petal comes to rest ; the more ruffled, the farther (× `ruffle`) */
const REST = 0.006;
const RUFFLED = 0.7;
/** How softly it rises over their edges (points of its grid) */
const ROUNDED = 4;

export class Model {
	laid = null;

	position = [];
	normal = [];
	uv = [];
	part = [];
	index = [];
	/** How each part is painted : its colour (linear) and its grain (its relief) by (u, v) ; how thin it is */
	parts = [];

	paint(paint, thin = 0.5) {
		this.parts.push({ paint, thin });
		return this.parts.length - 1;
	}

	/** A surface from a grid of points `at(i, j)`, its normals from its neighbours */
	grid(columns, rows, at, part, uvOf, settled = 0) {
		const start = this.position.length / 3;
		const points = [];
		for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) points.push(at(i / columns, j / rows));
		if (settled) this.settle(points, columns, rows, settled);
		else if (this.laid) points.forEach((point) => (point[2] += this.middle));
		const p = (i, j) => points[clamp(j, 0, rows) * (columns + 1) + clamp(i, 0, columns)];
		for (let j = 0; j <= rows; j++)
			for (let i = 0; i <= columns; i++) {
				const [a, b, c, d] = [p(i - 1, j), p(i + 1, j), p(i, j - 1), p(i, j + 1)];
				const s = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
				const t = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
				const n = [s[1] * t[2] - s[2] * t[1], s[2] * t[0] - s[0] * t[2], s[0] * t[1] - s[1] * t[0]];
				const l = Math.hypot(...n) || 1;
				this.position.push(...p(i, j));
				this.normal.push(n[0] / l, n[1] / l, n[2] / l);
				this.uv.push(...uvOf(i / columns, j / rows));
				this.part.push(part);
				if (i < columns && j < rows) {
					const k = start + j * (columns + 1) + i;
					this.index.push(k, k + 1, k + columns + 2, k, k + columns + 2, k + columns + 1);
				}
			}
	}

	/** How high the petals laid there have come at its middle : all that is not laid (a heart, stamens) stands on it */
	get middle() {
		return this.laid ? Math.max(0, this.laid[(CELLS / 2) * CELLS + CELLS / 2]) : 0;
	}

	/**
	 * A petal laid over those already there : wherever it would pass through one, it is lifted to rest on it, the rest of
	 * it following softly (each at its own slant, neighbours ran into each other)
	 */
	settle(points, columns, rows, rest) {
		this.laid ??= new Float32Array(CELLS * CELLS).fill(-1e9);
		const { laid } = this;
		const wide = columns + 1;
		const cell = (v) => ((v / SPAN) * 0.5 + 0.5) * CELLS;
		const under = points.map(([x, y, z]) => {
			const [a, b] = [Math.floor(cell(x) - 0.5), Math.floor(cell(y) - 0.5)];
			let top = -1e9;
			for (let j = b; j <= b + 1; j++) for (let i = a; i <= a + 1; i++) if (i >= 0 && j >= 0 && i < CELLS && j < CELLS) top = Math.max(top, laid[j * CELLS + i]);
			return Math.max(0, top + rest - z);
		});
		// (over the edge of the one below, a rounded rise, never a step : the highest around, then their mean, as wide)
		const around = (values, of) =>
			values.map((_, k) => {
				const [i, j] = [k % wide, Math.floor(k / wide)];
				const near = [];
				for (let b = Math.max(0, j - ROUNDED); b <= Math.min(rows, j + ROUNDED); b++)
					for (let a = Math.max(0, i - ROUNDED); a <= Math.min(columns, i + ROUNDED); a++) near.push(values[b * wide + a]);
				return of(near);
			});
		const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
		const need = around(around(under, (near) => Math.max(...near)), mean);
		let lift = need;
		for (let pass = 0; pass < 90; pass++) {
			const from = lift;
			lift = need.map((least, k) => {
				const [i, j] = [k % wide, Math.floor(k / wide)];
				const flat = (from[i ? k - 1 : k] + from[i < columns ? k + 1 : k] + from[j ? k - wide : k] + from[j < rows ? k + wide : k]) / 4;
				return Math.max(least, flat * 0.985);
			});
		}
		points.forEach((point, k) => (points[k] = [point[0], point[1], point[2] + lift[k]]));
		const flat = new Float32Array(points.length * 3);
		points.forEach(([x, y, z], k) => flat.set([cell(x), cell(y), z], k * 3));
		const index = [];
		for (let j = 0; j < rows; j++)
			for (let i = 0; i < columns; i++) {
				const k = j * wide + i;
				index.push(k, k + 1, k + wide + 1, k, k + wide + 1, k + wide);
			}
		const { depth } = raster(flat, index, CELLS, false);
		for (let k = 0; k < laid.length; k++) laid[k] = Math.max(laid[k], depth[k]);
	}

	/**
	 * A petal from `at` toward `yaw` (0 up the sheet), `length` and `width` (half) ; it leaves at `tilt` (rad over the
	 * sheet) and turns by `curl` up to its tip ; `cup` folds it across ; `ruffle` waves its edges ; `notch`, `teeth` cut
	 * its tip ; `wob` its own unevenness ; `twist` turns it about itself
	 */
	petal(o) {
		const { at = [0, 0, 0], yaw, length, width, tilt = 0.3, curl = 0, curlPow = 1.4, cup = 0.5, cupTip = cup, shape = 'oval', notch = 0, teeth = 0, toothed = 1.5, round = 0, ruffle = 0, waves = 2.5, wob = 0.03, twist = 0, edge = 0, seed, part, fine = 1, settled = false } = o;
		const steps = 48;
		const line = [[0, 0, tilt]];
		for (let i = 1; i <= steps; i++) {
			const v = (i - 0.5) / steps;
			const a = tilt + curl * v ** curlPow;
			const [x, h] = line[i - 1];
			line.push([x + (Math.cos(a) * length) / steps, h + (Math.sin(a) * length) / steps, tilt + curl * (i / steps) ** curlPow]);
		}
		const along = (v) => {
			const x = clamp(v) * steps;
			const i = Math.min(Math.floor(x), steps - 1);
			return [0, 1, 2].map((k) => mix(line[i][k], line[i + 1][k], x - i));
		};
		const [sx, sy] = [Math.sin(yaw), Math.cos(yaw)];
		const phase = hash2(seed, 3, 7) * 6.28;
		const { cap = 0 } = SHAPES[shape];
		// (laid on others, it follows them closely : between points too far apart, their edges showed through)
		const mesh = settled ? fine * 2 : fine;
		const columns = Math.max(6, Math.round((teeth || notch ? 26 : 18) * mesh));
		const rows = Math.max(6, Math.round(22 * mesh));
		this.grid(
			columns,
			rows,
			(i, j) => {
				const u = i * 2 - 1;
				const v = toTip(j);
				const cut = 1 - cap * (1 - Math.sqrt(Math.max(0, 1 - Math.abs(u) ** 2.3))) - notch * Math.exp(-((u / 0.2) ** 2)) - teeth * Math.abs(Math.sin((u + 1) * Math.PI * toothed)) - round * u * u;
				const [out, rise, angle] = along(v * mix(1, Math.max(0.5, cut), v));
				const half = Math.max(1e-4, width * SHAPES[shape](v));
				const c = mix(cup, cupTip, v) + 1e-4;
				const fold = u * c + (u * Math.abs(u) ** 3) * edge * v;
				let lateral = (half * Math.sin(fold)) / c;
				let lift = (half * (1 - Math.cos(fold))) / c;
				lift += ruffle * length * Math.abs(u) ** 2.5 * v ** 0.8 * Math.sin(v * waves * 6.28 + phase + Math.sign(u) * 1.3);
				lift += ruffle * 0.7 * length * v ** 5 * Math.sin(u * 5 + phase * 2);
				lift += (fbm(u * 1.4 + seed * 3.1, v * 2.4, seed, 2) - 0.5) * wob * length * smoothstep(0, 0.4, v);
				const t = twist * v;
				[lateral, lift] = [lateral * Math.cos(t) - lift * Math.sin(t), lateral * Math.sin(t) + lift * Math.cos(t)];
				const o = out - Math.sin(angle) * lift;
				return [at[0] + sx * o + sy * lateral, at[1] + sy * o - sx * lateral, at[2] + rise + Math.cos(angle) * lift];
			},
			part,
			(i, j) => [i * 2 - 1, toTip(j)],
			settled ? REST + ruffle * RUFFLED : 0
		);
	}

	/** A round grain (an anther, a floret's bud), `way` the axis it is drawn out along */
	grain(at, radius, part, long = 1, way = [0, 0, 1], detail = 6) {
		const l = Math.hypot(...way) || 1;
		const w = way.map((v) => v / l);
		this.grid(
			detail * 2,
			detail,
			(i, j) => {
				const a = i * Math.PI * 2;
				const b = (j - 0.5) * Math.PI;
				const n = [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)];
				const d = (n[0] * w[0] + n[1] * w[1] + n[2] * w[2]) * (long - 1);
				return [0, 1, 2].map((k) => at[k] + radius * (n[k] + w[k] * d));
			},
			part,
			(i, j) => [i * 2 - 1, j]
		);
	}

	/** A stem, a filament : a tube through `points` */
	tube(points, from, to, part, around = 6) {
		this.grid(
			around,
			(points.length - 1) * 5,
			(i, j) => {
				const x = j * (points.length - 1);
				const k = Math.min(Math.floor(x), points.length - 2);
				const f = x - k;
				const [a, b, c, d] = [points[Math.max(0, k - 1)], points[k], points[k + 1], points[Math.min(points.length - 1, k + 2)]];
				const spline = (n) => 0.5 * (2 * b[n] + (c[n] - a[n]) * f + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * f * f + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * f ** 3);
				const way = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
				const l = Math.hypot(...way) || 1;
				const w = way.map((v) => v / l);
				const up = Math.abs(w[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
				let s = [w[1] * up[2] - w[2] * up[1], w[2] * up[0] - w[0] * up[2], w[0] * up[1] - w[1] * up[0]];
				const sl = Math.hypot(...s);
				s = s.map((v) => v / sl);
				const t = [s[1] * w[2] - s[2] * w[1], s[2] * w[0] - s[0] * w[2], s[0] * w[1] - s[1] * w[0]];
				const angle = i * Math.PI * 2;
				const r = mix(from, to, j);
				return [0, 1, 2].map((n) => spline(n) + (s[n] * Math.cos(angle) + t[n] * Math.sin(angle)) * r);
			},
			part,
			(i, j) => [i * 2 - 1, j]
		);
	}

	/** Another model laid in this one : turned about the eye's axis, then leaning toward `lean` [x, y], `size`, at `at` */
	add(other, { at = [0, 0, 0], size = 1, turn = 0, lean = [0, 0], tint = null }) {
		const start = this.position.length / 3;
		const first = this.parts.length;
		other.parts.forEach(({ paint, thin }) =>
			this.parts.push({
				thin,
				paint: tint
					? (...p) => {
							const [r, g, b, grain] = paint(...p);
							return [r * tint[0], g * tint[1], b * tint[2], grain];
						}
					: paint
			})
		);
		const [c, s] = [Math.cos(turn), Math.sin(turn)];
		const amount = Math.hypot(...lean);
		const [ax, ay] = amount ? [lean[0] / amount, lean[1] / amount] : [1, 0];
		const [lc, ls] = [Math.cos(amount), Math.sin(amount)];
		const turned = (x, y, z) => {
			const [px, py] = [x * c - y * s, x * s + y * c];
			const along = px * ax + py * ay;
			const gain = along * lc + z * ls - along;
			return [px + ax * gain, py + ay * gain, z * lc - along * ls];
		};
		for (let i = 0; i < other.position.length; i += 3) {
			const p = turned(other.position[i] * size, other.position[i + 1] * size, other.position[i + 2] * size);
			this.position.push(p[0] + at[0], p[1] + at[1], p[2] + at[2]);
			this.normal.push(...turned(other.normal[i], other.normal[i + 1], other.normal[i + 2]));
		}
		for (const v of other.uv) this.uv.push(v);
		for (const v of other.part) this.part.push(v + first);
		for (const v of other.index) this.index.push(v + start);
	}

	/** Scaled to fill its cell : its farthest point at `reach` */
	fit(reach = 0.97) {
		let far = 0;
		for (let i = 0; i < this.position.length; i += 3) far = Math.max(far, Math.hypot(this.position[i], this.position[i + 1]));
		for (let i = 0; i < this.position.length; i++) this.position[i] *= reach / far;
		return this;
	}
}

/**
 * A petal's paint : `base` to `tip` (over `grade`), its veins (`veins` of them, `vein` their colour), its silky fibres,
 * its blotch at the heart, its freckles, its rim
 */
export const silk = (o) => {
	const { base, tip, grade = [0.1, 0.85], middle, veins = 5, vein, veined = 0.22, fibres = 0.16, blotch, freckles, rim, rimmed = 0.35, seed = 1, stripe, age = 0.1 } = o;
	const dye = 1 + (hash2(seed, 5, 11) - 0.5) * 0.14;
	const warm = (hash2(seed, 6, 12) - 0.5) * 0.07;
	const veinTone = vein ?? null;
	return (u, v) => {
		const drift = fbm(u * 2 + seed * 1.7, v * 3, seed, 3) - 0.5;
		const t = smoothstep(grade[0], grade[1], v + drift * 0.28);
		let c = middle ? (t < 0.5 ? blend(base, middle, t * 2) : blend(middle, tip, t * 2 - 1)) : blend(base, tip, t);
		// (the fibres run from its root and part toward its edge ; the veins among them fork halfway)
		const bend = u + (fbm(v * 4 + seed, u * 1.5, seed + 2, 2) - 0.5) * 0.12;
		const fibre = valueNoise(bend * 26 + seed * 9, v * 3.2, seed + 3) * 0.55 + valueNoise(bend * 58 + seed * 5, v * 7, seed + 4) * 0.45 - 0.5;
		const line = (n, sharp) => Math.max(0, Math.cos(bend * Math.PI * n)) ** sharp;
		const main = line(veins, 26) * smoothstep(0, 0.1, v) * smoothstep(1.02, 0.55, v);
		const forked = line(veins * 2, 22) * smoothstep(0.35, 0.6, v) * smoothstep(1.02, 0.7, v) * 0.7;
		const rib = Math.exp(-((u / 0.05) ** 2)) * smoothstep(1, 0.5, v) * 0.6;
		const net = Math.max(main, forked, rib);
		c = veinTone ? blend(c, veinTone, net * veined) : c.map((x) => x * (1 - net * veined));
		if (stripe) c = blend(c, stripe.color, Math.exp(-((u / stripe.width) ** 2)) * smoothstep(stripe.to, stripe.to * 0.6, v) * (stripe.strength ?? 0.8));
		if (blotch) c = blend(c, blotch.color, smoothstep(blotch.to, blotch.to * 0.5, v + drift * 0.16 + Math.abs(fibre) * 0.1) * (blotch.strength ?? 0.95));
		if (freckles) {
			const [x, y] = [u * freckles.scale * 0.6, v * freckles.scale];
			const [i, j] = [Math.floor(x), Math.floor(y)];
			const d = Math.hypot(x - i - 0.25 - hash2(i, j, seed + 3) * 0.5, (y - j - 0.25 - hash2(i, j, seed + 4) * 0.5) * 0.7);
			c = blend(c, freckles.color, smoothstep(0.3, 0.14, d) * (hash2(i, j, seed + 5) < 0.6 ? 1 : 0) * smoothstep(freckles.to, freckles.to * 0.35, v) * 0.8);
		}
		const edge = smoothstep(0.72, 1, Math.max(Math.abs(u) * smoothstep(0.1, 0.4, v), v));
		if (rim) c = blend(c, rim, edge * rimmed);
		// (a little withered here and there, at its very edge)
		const worn = edge * smoothstep(0.55, 0.8, fbm(u * 5 + seed, v * 6, seed + 8, 3)) * age;
		c = blend(c, [0.24, 0.13, 0.05], worn);
		const mottle = 1 + drift * 0.16 + fibre * fibres + (valueNoise(u * 90, v * 130, seed + 6) - 0.5) * 0.05;
		c = [c[0] * dye * (1 + warm) * mottle, c[1] * dye * mottle, c[2] * dye * (1 - warm) * mottle];
		return [...c, fibre * 0.55 - net * 0.9 + drift * 0.5];
	};
};

/** A plain matter : a stem, an anther, its tone uneven */
export const plain = (color, end = color, seed = 1, rough = 0.3) => (u, v) => {
	const n = fbm(u * 6 + seed, v * 9, seed, 3) - 0.5;
	return [...blend(color, end, v).map((x) => x * (1 + n * rough)), n];
};

/** The triangles of a model drawn from one way : what lies nearest the eye (depth, and which triangle where) */
function raster(points, index, size, keep) {
	const depth = new Float32Array(size * size).fill(-1e9);
	const which = keep ? new Int32Array(size * size).fill(-1) : null;
	const b1 = keep ? new Float32Array(size * size) : null;
	const b2 = keep ? new Float32Array(size * size) : null;
	for (let t = 0; t < index.length; t += 3) {
		const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
		const [ax, ay, az, bx, by, bz, cx, cy, cz] = [points[a], points[a + 1], points[a + 2], points[b], points[b + 1], points[b + 2], points[c], points[c + 1], points[c + 2]];
		const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
		if (Math.abs(area) < 1e-9) continue;
		const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
		const x1 = Math.min(size - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
		const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
		const y1 = Math.min(size - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
		for (let y = y0; y <= y1; y++)
			for (let x = x0; x <= x1; x++) {
				const [px, py] = [x + 0.5 - ax, y + 0.5 - ay];
				const v = (px * (cy - ay) - py * (cx - ax)) / area;
				const w = ((bx - ax) * py - (by - ay) * px) / area;
				if (v < -1e-5 || w < -1e-5 || v + w > 1.00001) continue;
				const z = az + (bz - az) * v + (cz - az) * w;
				const k = y * size + x;
				if (z <= depth[k]) continue;
				depth[k] = z;
				if (!keep) continue;
				which[k] = t;
				b1[k] = v;
				b2[k] = w;
			}
	}
	return { depth, which, b1, b2 };
}

const DIRECTIONS = 160;
const REACH = 1.04;

/**
 * A model seen from above, baked : its colours (sRGB, the sky's light on it counted in), and its relief (its normal
 * across and up the sheet, how open it lies to the sky), `size` pixels a side, `fine` samples a pixel each way
 */
export function bake(model, size, fine = 2, light = {}) {
	const { translucent = 0.5, floor = 0.1 } = light;
	const wide = size * fine;
	const { position, normal, uv, part, index } = model;
	const screen = new Float32Array(position.length);
	for (let i = 0; i < position.length; i += 3) {
		screen[i] = ((position[i] / REACH) * 0.5 + 0.5) * wide;
		screen[i + 1] = (0.5 - (position[i + 1] / REACH) * 0.5) * wide;
		screen[i + 2] = position[i + 2];
	}
	const seen = raster(screen, index, wide, true);
	const pixels = [];
	for (let k = 0; k < wide * wide; k++) if (seen.which[k] >= 0) pixels.push(k);
	const n = pixels.length;
	const P = new Float32Array(n * 3);
	const N = new Float32Array(n * 3);
	const UV = new Float32Array(n * 2);
	const of = new Int32Array(n);
	for (let i = 0; i < n; i++) {
		const k = pixels[i];
		const t = seen.which[k];
		const [v, w] = [seen.b1[k], seen.b2[k]];
		const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
		const at = (list, wideness, j) => list[a * wideness + j] * (1 - v - w) + list[b * wideness + j] * v + list[c * wideness + j] * w;
		let [nx, ny, nz] = [at(normal, 3, 0), at(normal, 3, 1), at(normal, 3, 2)];
		const l = (Math.hypot(nx, ny, nz) || 1) * (nz < 0 ? -1 : 1);
		[nx, ny, nz] = [nx / l, ny / l, nz / l];
		P.set([at(position, 3, 0), at(position, 3, 1), at(position, 3, 2)], i * 3);
		N.set([nx, ny, nz], i * 3);
		UV.set([at(uv, 2, 0), at(uv, 2, 1)], i * 2);
		of[i] = part[a];
	}
	// The light of the sky from each way, what stands between hidden ; some of it through the petals
	const sky = new Float32Array(n);
	const behind = new Float32Array(n);
	const map = 640;
	const span = 1.45;
	let whole = 0;
	const turned = new Float32Array(position.length);
	for (let d = 0; d < DIRECTIONS; d++) {
		const z = 0.06 + (0.94 * (d + 0.5)) / DIRECTIONS;
		const a = d * 2.399963;
		const r = Math.sqrt(1 - z * z);
		const D = [r * Math.cos(a), r * Math.sin(a), z];
		const A = [-Math.sin(a), Math.cos(a), 0];
		const B = [D[1] * A[2] - D[2] * A[1], D[2] * A[0] - D[0] * A[2], D[0] * A[1] - D[1] * A[0]];
		const onto = (list, i, axis) => list[i] * axis[0] + list[i + 1] * axis[1] + list[i + 2] * axis[2];
		const to = (x) => ((x / span) * 0.5 + 0.5) * map;
		for (let i = 0; i < position.length; i += 3) {
			turned[i] = to(onto(position, i, A));
			turned[i + 1] = to(onto(position, i, B));
			turned[i + 2] = onto(position, i, D);
		}
		const { depth } = raster(turned, index, map, false);
		whole += z;
		for (let i = 0; i < n; i++) {
			const j = i * 3;
			const facing = onto(N, j, D);
			const x = Math.floor(to(onto(P, j, A) + onto(N, j, A) * 0.006));
			const y = Math.floor(to(onto(P, j, B) + onto(N, j, B) * 0.006));
			const open = x < 0 || y < 0 || x >= map || y >= map || depth[y * map + x] <= onto(P, j, D) + 0.011;
			if (!open) continue;
			if (facing > 0) sky[i] += facing;
			else behind[i] -= facing;
		}
	}
	const color = new Float32Array(wide * wide * 4);
	const relief = new Float32Array(wide * wide * 4);
	const grain = new Float32Array(wide * wide);
	const owner = new Int32Array(wide * wide).fill(-1);
	for (let i = 0; i < n; i++) {
		const k = pixels[i];
		const { paint, thin } = model.parts[of[i]];
		const [r, g, b, height] = paint(UV[i * 2], UV[i * 2 + 1]);
		const open = clamp((sky[i] + behind[i] * thin * translucent) / whole, 0, 1.08);
		// (the light lost between the petals comes back in their own colour : deep, never grey)
		const lit = [r, g, b].map((x) => {
			const bounced = Math.min(0.85, x * 0.95 + 0.06);
			return (Math.max(0, x) * (floor + (1 - floor) * open)) / (1 - bounced * 0.72 * (1 - Math.min(1, open)));
		});
		color.set([...lit, 1], k * 4);
		grain[k] = height;
		owner[k] = of[i];
		// (half of it : the colours already hold the light lost there)
		relief.set([N[i * 3], N[i * 3 + 1], mix(1, Math.min(1, open), 0.5), 1], k * 4);
	}
	// (the grain of their skin, on their relief)
	const bump = 0.16 * (size / 800);
	for (const k of pixels) {
		const same = (other) => owner[other] === owner[k];
		const dx = (same(k + 1) ? grain[k + 1] : grain[k]) - (same(k - 1) ? grain[k - 1] : grain[k]);
		const dy = (same(k - wide) ? grain[k - wide] : grain[k]) - (same(k + wide) ? grain[k + wide] : grain[k]);
		relief[k * 4] -= clamp(dx * bump * fine, -0.3, 0.3);
		relief[k * 4 + 1] -= clamp(dy * bump * fine, -0.3, 0.3);
	}
	return { color: spread(shrink(color, wide, fine), size), relief: spread(shrink(relief, wide, fine), size) };
}

/** Averaged down, weighed by what covers */
const shrink = (list, wide, by) => {
	const size = wide / by;
	const out = new Float32Array(size * size * 4);
	for (let y = 0; y < wide; y++)
		for (let x = 0; x < wide; x++) {
			const from = (y * wide + x) * 4;
			const to = (Math.floor(y / by) * size + Math.floor(x / by)) * 4;
			const a = list[from + 3];
			for (let c = 0; c < 3; c++) out[to + c] += list[from + c] * a;
			out[to + 3] += a;
		}
	for (let i = 0; i < out.length; i += 4) {
		const a = out[i + 3];
		if (a) for (let c = 0; c < 3; c++) out[i + c] /= a;
		out[i + 3] = a / (by * by);
	}
	return out;
};

/** Its colours carried out past its edge : seen from afar, no dark rim creeps in */
const spread = (list, size) => {
	const levels = [{ size, list: Float32Array.from(list) }];
	while (levels.at(-1).size > 1) {
		const { size: w, list: from } = levels.at(-1);
		const half = Math.ceil(w / 2);
		const to = new Float32Array(half * half * 4);
		for (let y = 0; y < w; y++)
			for (let x = 0; x < w; x++) {
				const a = from[(y * w + x) * 4 + 3];
				const k = ((y >> 1) * half + (x >> 1)) * 4;
				for (let c = 0; c < 3; c++) to[k + c] += from[(y * w + x) * 4 + c] * a;
				to[k + 3] += a;
			}
		for (let i = 0; i < to.length; i += 4) if (to[i + 3]) {
			for (let c = 0; c < 3; c++) to[i + c] /= to[i + 3];
			to[i + 3] = Math.min(1, to[i + 3]);
		}
		levels.push({ size: half, list: to });
	}
	for (let i = 0; i < size * size; i++) {
		if (list[i * 4 + 3] > 0) continue;
		const [x, y] = [i % size, Math.floor(i / size)];
		for (let l = 1; l < levels.length; l++) {
			const { size: w, list: from } = levels[l];
			const k = ((y >> l) * w + (x >> l)) * 4;
			if (!from[k + 3]) continue;
			for (let c = 0; c < 3; c++) list[i * 4 + c] = from[k + c];
			break;
		}
	}
	return list;
};

/** A cell laid in its sheet ; `values` : as they are (a relief), else as colours */
export const lay = (sheet, width, cell, column, row, list, values = false) => {
	const channels = values ? 3 : 4;
	for (let y = 0; y < cell; y++)
		for (let x = 0; x < cell; x++) {
			const from = (y * cell + x) * 4;
			const to = ((row * cell + y) * width + column * cell + x) * channels;
			if (values) {
				const on = list[from + 3] > 0 ? 1 : 0.5;
				sheet[to] = clamp(list[from] * on * 0.5 + 0.5) * 255;
				sheet[to + 1] = clamp(list[from + 1] * on * 0.5 + 0.5) * 255;
				sheet[to + 2] = clamp(list[from + 2]) * 255;
			} else {
				for (let c = 0; c < 3; c++) sheet[to + c] = clamp(encoded(clamp(list[from + c]))) * 255;
				// (never wholly clear : its colour there would be thrown away)
				sheet[to + 3] = Math.max(1, Math.round(list[from + 3] * 255));
			}
		}
};
