/**
 * What the garden's baking scripts share : the noises, the small maths, where they write.
 */
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// sharp is a dependency of Astro, not of the site :
const require = createRequire(import.meta.resolve('astro'));
export const sharp = require('sharp');

export const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../../public/assets/garden');

// ---- Noise ----

export const hash2 = (x, y, seed) => {
	let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 2246822519);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

export const smooth = (t) => t * t * (3 - 2 * t);

export const valueNoise = (x, y, seed) => {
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

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

export const mix = (a, b, t) => a + (b - a) * t;

export const smoothstep = (a, b, v) => {
	const t = clamp((v - a) / (b - a));
	return t * t * (3 - 2 * t);
};

export const PREVIEW = process.argv.includes('--preview');

export const hex = (value) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);

export const RADIANS = Math.PI / 180;
