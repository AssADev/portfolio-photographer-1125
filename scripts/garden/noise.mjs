/**
 * Bakes the tileable noise read by every shader of the garden (`public/assets/garden/noise.webp`) :
 * R and G two independent fbm, B a finer one, each stretched to the whole range.
 *
 * Usage : node scripts/garden/noise.mjs
 */
import { dirname } from 'node:path';

import { sharp } from './lib.mjs';

const SIZE = 512;

const random = (seed) => () => {
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Periodic gradient noise of `period` cells, over the whole tile */
const gradientNoise = (period, seed) => {
	const next = random(seed);
	const gradients = Array.from({ length: period * period }, () => {
		const angle = next() * Math.PI * 2;
		return [Math.cos(angle), Math.sin(angle)];
	});

	return (x, y) => {
		const px = x * period;
		const py = y * period;
		const ix = Math.floor(px);
		const iy = Math.floor(py);
		const fx = px - ix;
		const fy = py - iy;

		const corner = (cx, cy) => {
			const [gx, gy] = gradients[(((iy + cy) % period) * period + ((ix + cx) % period)) | 0];
			return gx * (fx - cx) + gy * (fy - cy);
		};

		const top = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * fade(fx);
		const bottom = corner(0, 1) + (corner(1, 1) - corner(0, 1)) * fade(fx);
		return top + (bottom - top) * fade(fy);
	};
};

const fbm = (period, octaves, gain, seed) => {
	const layers = Array.from({ length: octaves }, (_, i) => gradientNoise(period * 2 ** i, seed + i * 101));
	const values = new Float32Array(SIZE * SIZE);

	for (let y = 0; y < SIZE; y++) {
		for (let x = 0; x < SIZE; x++) {
			let sum = 0;
			let amplitude = 1;
			for (const layer of layers) {
				sum += layer(x / SIZE, y / SIZE) * amplitude;
				amplitude *= gain;
			}
			values[y * SIZE + x] = sum;
		}
	}

	// Rank mapped : every value is as frequent as any other, so a threshold is a share of the surface :
	const order = Array.from(values.keys()).sort((a, b) => values[a] - values[b]);
	const ranks = new Float32Array(values.length);
	order.forEach((index, rank) => (ranks[index] = rank / (values.length - 1)));
	return ranks;
};

const channels = [fbm(4, 6, 0.5, 11), fbm(5, 6, 0.5, 57), fbm(24, 4, 0.6, 93)];
const pixels = Buffer.alloc(SIZE * SIZE * 3);

for (let i = 0; i < SIZE * SIZE; i++) {
	channels.forEach((channel, c) => (pixels[i * 3 + c] = Math.round(channel[i] * 255)));
}

const output = 'public/assets/garden/noise.webp';
const { size } = await sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 3 } })
	.webp({ quality: 88, smartSubsample: true })
	.toFile(output);

console.log(`${output} (${dirname(output)}) : ${Math.round(size / 1024)} kB`);
