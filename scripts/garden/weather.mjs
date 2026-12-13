/**
 * What time does to a painted leaf, to a petal : the fine net of its veins, its flesh unevenly dyed, its edge dried and
 * ragged, a few specks. Laid over a sheet's cell once painted, in its colours and in its relief (detail.r).
 */
import { clamp, hash2, mix, smoothstep, valueNoise } from './lib.mjs';

const fbm = (x, y, seed) => valueNoise(x, y, seed) * 0.55 + valueNoise(x * 2.1, y * 2.1, seed + 9) * 0.3 + valueNoise(x * 4.3, y * 4.3, seed + 18) * 0.15;

/** How near the border between two cells of a net (0 on it, 1 far) */
const net = (x, y, seed) => {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	let first = 9;
	let second = 9;
	for (let j = -1; j <= 1; j++)
		for (let i = -1; i <= 1; i++) {
			const dx = ix + i + 0.15 + hash2(ix + i, iy + j, seed) * 0.7 - x;
			const dy = iy + j + 0.15 + hash2(ix + i, iy + j, seed + 1) * 0.7 - y;
			const d = dx * dx + dy * dy;
			if (d < first) [first, second] = [d, first];
			else if (d < second) second = d;
		}
	return Math.sqrt(second) - Math.sqrt(first);
};

/** Round spots, few, each its own size (0..1) */
const spots = (x, y, seed, share) => {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	let cover = 0;
	for (let j = -1; j <= 1; j++)
		for (let i = -1; i <= 1; i++) {
			if (hash2(ix + i, iy + j, seed + 4) > share) continue;
			const size = 0.06 + hash2(ix + i, iy + j, seed + 5) ** 3 * 0.34;
			const d = Math.hypot(ix + i + hash2(ix + i, iy + j, seed) - x, iy + j + hash2(ix + i, iy + j, seed + 1) - y);
			cover = Math.max(cover, 1 - smoothstep(size * 0.55, size, d));
		}
	return cover;
};

/** Its cover averaged over a square (`by` texels each way) : 1 well within, less near its edge */
const within = (color, size, ox, oy, cell, by) => {
	const sum = new Float64Array((cell + 1) * (cell + 1));
	for (let y = 0; y < cell; y++) {
		let row = 0;
		for (let x = 0; x < cell; x++) {
			row += color[((oy + y) * size + ox + x) * 4 + 3] / 255;
			sum[(y + 1) * (cell + 1) + x + 1] = sum[y * (cell + 1) + x + 1] + row;
		}
	}
	return (x, y) => {
		const [x0, y0, x1, y1] = [Math.max(0, x - by), Math.max(0, y - by), Math.min(cell, x + by + 1), Math.min(cell, y + by + 1)];
		const at = (i, j) => sum[j * (cell + 1) + i];
		return (at(x1, y1) - at(x0, y1) - at(x1, y0) + at(x0, y0)) / ((x1 - x0) * (y1 - y0));
	};
};

/** `petal` : its fibres run up it, no net ; `dry` : how withered (0..1) */
export function weather(color, detail, size, cell, column, row, seed, { petal = false, dry = 0.35 } = {}) {
	const [ox, oy] = [column * cell, row * cell];
	const inner = within(color, size, ox, oy, cell, Math.round(cell * 0.028));
	for (let j = 0; j < cell; j++)
		for (let i = 0; i < cell; i++) {
			const o = ((oy + j) * size + ox + i) * 4;
			if (!color[o + 3]) continue;
			const x = (i / cell) * 2 - 1;
			const y = 1 - (j / cell) * 2;
			const broad = fbm(x * 3 + seed, y * 3, seed) - 0.5;
			const fine = valueNoise(x * 95, y * 95, seed + 3) - 0.5;
			// (from its foot up, parting toward its edge)
			const fan = Math.atan2(x, y + 1.25) * 7;
			const fibre = petal ? valueNoise(fan * 13, y * 3, seed + 5) * 0.6 + valueNoise(fan * 31, y * 7, seed + 6) * 0.4 - 0.5 : 0;
			// (askew, and warped : never a grid)
			const wx = x + (valueNoise(x * 9, y * 9, seed + 11) - 0.5) * 0.13;
			const wy = y + (valueNoise(x * 9, y * 9, seed + 12) - 0.5) * 0.13;
			const [tx, ty] = [wx * 0.82 - wy * 0.57, wx * 0.57 + wy * 0.82];
			const veins = petal ? Math.max(0, Math.cos(fan * 11 + broad * 2)) ** 14 * 0.6 : 0;
			const mesh = petal ? 1 : smoothstep(0, 0.2, net(tx * 21, ty * 21, seed)) * 0.5 + smoothstep(0, 0.28, net(ty * 46, tx * 46, seed + 2)) * 0.5;
			const edge = 1 - smoothstep(0.45, 0.98, inner(i, j) + broad * 0.35);
			const speck = petal ? 0 : spots(tx * 11, ty * 11, seed + 7, mix(0.12, 0.34, dry)) * 0.8;
			const shade = (1 + broad * (petal ? 0.16 : 0.34)) * (1 + fine * 0.08) * (1 + fibre * 0.22) * (1 - veins * 0.14) * mix(0.9, 1.03, mesh);
			const worn = clamp(edge * mix(0.25, 0.75, dry) + speck * mix(0.35, 0.7, dry));
			const brown = petal ? [0.62, 0.4, 0.26] : [0.3, 0.19, 0.09];
			for (let c = 0; c < 3; c++) {
				const v = (color[o + c] / 255) * shade * (1 + broad * [0.16, 0.02, -0.14][c] * (petal ? 0.3 : 1));
				color[o + c] = Math.round(clamp(mix(v, brown[c] * (0.8 + color[o + c] / 640), worn * (petal ? 0.45 : 0.7))) * 255);
			}
			detail[o] = Math.round(clamp(detail[o] / 255 + (1 - mesh) * 0.2 + veins * 0.3 - fibre * 0.25 - broad * 0.15) * 255);
			// (dried, it shines less)
			detail[o + 2] = Math.round(detail[o + 2] * (1 - worn * 0.8) * 0.8);
		}
}
