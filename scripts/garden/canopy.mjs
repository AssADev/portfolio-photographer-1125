/**
 * Bakes the canopy's shadow (`public/assets/garden/canopy.webp`) : the sun through the leaves of a tree we never see,
 * tileable. Leaves in clusters along boughs, stamped dark on light, then the penumbra : R a crisp shadow (a low
 * canopy), G a soft one (a high one), B the boughs alone (winter's bare tree).
 *
 * Usage : node scripts/garden/canopy.mjs
 */

import { sharp, OUT } from './lib.mjs';

const SIZE = 1024;

let seed = 20261205;
const random = () => {
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** A layer : 1 in the light, 0 in the shade */
const layer = () => new Float32Array(SIZE * SIZE).fill(1);

/** Stamps a dark ellipse (a leaf seen against the sun), wrapping around the tile */
const stamp = (target, cx, cy, a, b, angle, darkness) => {
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	const reach = Math.ceil(Math.max(a, b)) + 1;
	for (let dy = -reach; dy <= reach; dy++) {
		for (let dx = -reach; dx <= reach; dx++) {
			const u = (dx * cos + dy * sin) / a;
			const v = (-dx * sin + dy * cos) / b;
			// (a leaf : pointed at both ends)
			const d = u * u + (v * v) / Math.max(0.05, 1 - Math.abs(u) * 0.75);
			if (d > 1) continue;
			const x = (((Math.round(cx) + dx) % SIZE) + SIZE) % SIZE;
			const y = (((Math.round(cy) + dy) % SIZE) + SIZE) % SIZE;
			const index = y * SIZE + x;
			target[index] = Math.min(target[index], 1 - darkness * Math.min(1, (1 - d) * 4));
		}
	}
};

const leaves = layer();
const boughs = layer();

// Boughs across the tile, twigs off them, leaves in clusters along the twigs
for (let b = 0; b < 9; b++) {
	let x = random() * SIZE;
	let y = random() * SIZE;
	let heading = random() * Math.PI * 2;
	const steps = 60 + Math.floor(random() * 50);
	for (let i = 0; i < steps; i++) {
		heading += (random() - 0.5) * 0.35;
		x += Math.cos(heading) * 9;
		y += Math.sin(heading) * 9;
		stamp(boughs, x, y, 7, 3.2 - (i / steps) * 1.8, heading, 1);
		stamp(leaves, x, y, 7, 2.4 - (i / steps) * 1.4, heading, 1);
		if (random() < 0.42) {
			// A twig, its cluster of leaves
			let tx = x;
			let ty = y;
			let twig = heading + (random() < 0.5 ? 1 : -1) * (0.5 + random() * 0.8);
			const length = 8 + Math.floor(random() * 12);
			for (let k = 0; k < length; k++) {
				twig += (random() - 0.5) * 0.4;
				tx += Math.cos(twig) * 6;
				ty += Math.sin(twig) * 6;
				stamp(boughs, tx, ty, 5, 1.1, twig, 0.9);
				const count = 2 + Math.floor(random() * 3);
				for (let l = 0; l < count; l++) {
					const size = 9 + random() * 11;
					stamp(
						leaves,
						tx + (random() - 0.5) * 34,
						ty + (random() - 0.5) * 34,
						size,
						size * (0.42 + random() * 0.2),
						random() * Math.PI,
						0.82 + random() * 0.18
					);
				}
			}
		}
	}
}

/** Blurs a layer (its penumbra), wrapping : the tile repeated, blurred, its middle kept */
const blur = async (source, sigma) => {
	const bytes = Buffer.from(Uint8Array.from(source, (value) => Math.round(value * 255)));
	const tile = await sharp(bytes, { raw: { width: SIZE, height: SIZE, channels: 1 } })
		.png()
		.toBuffer();
	const tiled = await sharp({ create: { width: SIZE * 3, height: SIZE * 3, channels: 3, background: '#000' } })
		.composite([{ input: tile, tile: true }])
		.png()
		.toBuffer();
	return sharp(tiled)
		.extractChannel(0)
		.blur(sigma)
		.extract({ left: SIZE, top: SIZE, width: SIZE, height: SIZE })
		.raw()
		.toBuffer();
};

const [crisp, soft, bare] = await Promise.all([blur(leaves, 2.2), blur(leaves, 9), blur(boughs, 3.5)]);
const pixels = Buffer.alloc(SIZE * SIZE * 3);
let lit = 0;
for (let i = 0; i < SIZE * SIZE; i++) {
	pixels[i * 3] = crisp[i];
	pixels[i * 3 + 1] = soft[i];
	pixels[i * 3 + 2] = bare[i];
	lit += crisp[i] / 255;
}
await sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 3 } })
	.webp({ quality: 92 })
	.toFile(`${OUT}/canopy.webp`);
console.log(`[canopy] ${((lit / (SIZE * SIZE)) * 100).toFixed(0)} % in the light`);
