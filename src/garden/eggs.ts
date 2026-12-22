import { abs, atan, floor, fract, length, mix, sin, smoothstep, step, vec2, vec3 } from 'three/tsl';
import { BufferAttribute, InstancedBufferGeometry } from 'three/webgpu';

import type { Float, Vec2, Vec3 } from './shared';

/** An egg, its point up, 2 across : `rows` by `around` */
export const createEgg = (rows = 14, around = 22) => {
	const geometry = new InstancedBufferGeometry();
	const position: number[] = [];
	const index: number[] = [];
	for (let i = 0; i <= rows; i++) {
		const lat = (i / rows - 0.5) * Math.PI;
		const y = Math.sin(lat) * 1.3;
		// (narrower toward its point)
		const r = Math.cos(lat) * (1 - 0.13 * Math.sin(lat));
		for (let j = 0; j <= around; j++) {
			const a = (j / around) * Math.PI * 2;
			position.push(Math.cos(a) * r, y, Math.sin(a) * r);
			if (i < rows && j < around) {
				const k = i * (around + 1) + j;
				index.push(k, k + around + 1, k + 1, k + 1, k + around + 1, k + around + 2);
			}
		}
	}
	geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
	geometry.setIndex(index);
	return geometry;
};

/** Which way it faces at `p`, a point of it */
export const eggNormal = (p: Vec3) => vec3(p.x, p.y.div(1.69).add(p.y.mul(p.y).mul(0.05)), p.z).normalize() as Vec3;

const pick = (seed: Float, salt: number) => fract(sin(seed.mul(91.7).add(salt * 17.3)).mul(4371.3)) as Float;

/** Hand painted, soft colours of spring : bands, waves, dots, or only speckled as a quail's. `seed` 0..1, its own */
export const eggPaint = (p: Vec3, seed: Float) => {
	const tones = [
		vec3(0.86, 0.42, 0.47),
		vec3(0.93, 0.68, 0.2),
		vec3(0.35, 0.62, 0.74),
		vec3(0.5, 0.68, 0.32),
		vec3(0.62, 0.45, 0.72),
		vec3(0.92, 0.5, 0.28)
	];
	const tone = (at: Float) => tones.reduce((colour, next, i) => mix(colour, next, step(i / tones.length, at)) as Vec3, tones[0] as Vec3);
	const cream = vec3(0.93, 0.88, 0.77);
	const own = tone(pick(seed, 1));
	const other = tone(fract(pick(seed, 1).add(0.25).add(pick(seed, 2).mul(0.5))) as Float);
	const kind = pick(seed, 3);
	const round = atan(p.z, p.x).div(Math.PI * 2);
	const y = p.y;
	const line = (at: Float, wide: number) => smoothstep(wide, wide * 0.72, abs(at)) as Float;
	// Bands round it, a row of dots on the widest
	const dot = (rows: Float, count: number, r: number) => {
		const cell = fract(round.mul(count)).sub(0.5).mul(6.2 / count);
		return smoothstep(r, r * 0.8, length(vec2(cell, rows))) as Float;
	};
	const banded = mix(mix(mix(own, cream, line(y, 0.34)), other, dot(y as Float, 11, 0.13)), other, line(abs(y).sub(0.52) as Float, 0.07).max(line(abs(y).sub(0.86) as Float, 0.05)));
	// Waves
	const wave = abs(fract(round.mul(9)).sub(0.5)).mul(0.62).sub(0.15);
	const waved = mix(mix(mix(cream, own, step(0.5, y.sub(wave))), own, step(y.sub(wave), -0.5)), other, line(y.sub(wave) as Float, 0.085).max(line(abs(y.sub(wave)).sub(0.3) as Float, 0.045)));
	// Dots all over
	const grid = vec2(round.mul(10), y.mul(2.6)) as Vec2;
	const shifted = vec2(grid.x.add(step(0.5, fract(floor(grid.y).mul(0.5))).mul(0.5)), grid.y);
	const spot = fract(shifted).sub(0.5);
	const dotted = mix(own, cream, smoothstep(0.27, 0.22, length(vec2(spot.x.mul(1.2), spot.y))));
	// Speckled
	const speck = (scale: number, much: number) => {
		const q = p.mul(scale);
		const cell = floor(q);
		const h = fract(sin(cell.x.mul(127.1).add(cell.y.mul(311.7)).add(cell.z.mul(74.7)).add(seed.mul(50))).mul(43758.5));
		return smoothstep(0.42, 0.24, length(fract(q).sub(0.5))).mul(step(1 - much, h)) as Float;
	};
	const speckled = mix(mix(mix(cream, vec3(0.5, 0.72, 0.7), 0.5), vec3(0.2, 0.12, 0.08), speck(7, 0.3).mul(0.8)), vec3(0.25, 0.15, 0.1), speck(13, 0.22).mul(0.7));
	return mix(mix(mix(banded, waved, step(0.32, kind)), dotted, step(0.62, kind)), speckled, step(0.84, kind)) as Vec3;
};
