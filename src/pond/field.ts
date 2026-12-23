import { clamp, dot, exp, float, sin, smoothstep, vec2 } from 'three/tsl';
import { MathUtils } from 'three/webgpu';

import type { Float, Vec2 } from '../garden/shared';

/**
 * The pond's shape, the same on the CPU (where the plants grow, where the ice is under a click) and on the GPU : a sum
 * of a few slanted waves, so both read it alike. One unit is a metre ; the water lies at y = 0.
 */
type Wave = [amplitude: number, kx: number, kz: number, phase: number];

/** Depth of the bottom (m) : shallows by patches, where the reeds and the irises grow */
const DEPTH: Wave[] = [
	[0.3, 0.53, 0, 0.9],
	[0.3, 0, 0.41, 0.2],
	[0.18, 0.97, -0.71, 2.1],
	[0.1, 1.9, 1.3, 0.5],
	[0.06, 3.1, -2.4, 1.3]
];
const DEPTH_BASE = 0.66;
const DEPTH_RANGE = [0.1, 1.35] as const;

/** Where the ice sets first : its own patches, the shallows sooner */
const ICE: Wave[] = [
	[0.26, 0.8, 0.12, 0.3],
	[0.2, -0.2, 0.65, 1.1],
	[0.16, 1.7, 1.2, 0.7],
	[0.09, 3.3, -2.1, 1.9],
	[0.05, 6.1, 4.7, 0.4]
];

/**
 * Less of it where a page's name is written, at the pond's start (his under his portrait, a service's higher up) : some
 * ice left there, hardly any snow to lose it in
 */
const NAMES = [
	{ x: 0.45, z: -0.05, wide: 1.05, high: 0.5, less: 0.24 },
	{ x: 0.5, z: -0.62, wide: 0.55, high: 0.3, less: 0.17 }
];

const sum = (waves: Wave[], x: number, z: number) =>
	waves.reduce((total, [a, kx, kz, p]) => total + a * Math.sin(kx * x + kz * z + p), 0);
const sumNode = (waves: Wave[], p: Vec2) =>
	waves.reduce<Float>(
		(total, [a, kx, kz, ph]) => total.add(sin(p.x.mul(kx).add(p.y.mul(kz)).add(ph)).mul(a)) as Float,
		float(0)
	);

/** The first depth wave is the product of the first two : broad basins, not stripes */
export function depthAt(x: number, z: number) {
	const basins = 0.3 * Math.sin(DEPTH[0][1] * x + DEPTH[0][3]) * Math.sin(DEPTH[1][2] * z + DEPTH[1][3]) * 2;
	return MathUtils.clamp(DEPTH_BASE + basins + sum(DEPTH.slice(2), x, z), DEPTH_RANGE[0], DEPTH_RANGE[1]);
}

export const depthNode = (p: Vec2) => {
	const basins = sin(p.x.mul(DEPTH[0][1]).add(DEPTH[0][3]))
		.mul(sin(p.y.mul(DEPTH[1][2]).add(DEPTH[1][3])))
		.mul(0.6);
	return clamp(sumNode(DEPTH.slice(2), p).add(basins).add(DEPTH_BASE), DEPTH_RANGE[0], DEPTH_RANGE[1]) as Float;
};

/**
 * The ice's field : above the threshold, frozen. `freeze` 0 none, 1 all of winter's (about half the pond). It starts
 * above the field's highest (about 1.53 with its fraying), so the ice sets from nothing and thaws to nothing, never
 * all at once
 */
export const iceThreshold = (freeze: number) => MathUtils.lerp(1.56, 0.68, freeze);

function iceFieldAt(x: number, z: number) {
	const names = NAMES.reduce(
		(total, at) => total + at.less * Math.exp(-(((x - at.x) / at.wide) ** 2) - ((z - at.z) / at.high) ** 2),
		0
	);
	return 0.5 + sum(ICE, x, z) + (0.5 - depthAt(x, z)) * 0.45 - names;
}

export const iceFieldNode = (p: Vec2, depth: Float) => {
	const names = NAMES.map(({ x, z, wide, high, less }) => {
		const off = p.sub(vec2(x, z)).div(vec2(wide, high));
		return exp(dot(off, off).negate()).mul(less) as Float;
	}).reduce((total, each) => total.add(each) as Float);
	return sumNode(ICE, p).add(0.5).add(float(0.5).sub(depth).mul(0.45)).sub(names) as Float;
};

/** 0 open water, 1 ice ; a thin margin where it is still setting */
export function iceAt(x: number, z: number, threshold: number) {
	return MathUtils.smoothstep(iceFieldAt(x, z), threshold - 0.012, threshold + 0.012);
}

export const iceNode = (field: Float, threshold: Float) =>
	smoothstep(threshold.sub(0.012), threshold.add(0.012), field) as Float;

/** How far inside the ice (field units) : the snow lies away from its edges */
export const SNOW_INSET = [0.035, 0.12] as const;

/** Where the wind heaped the snow into drifts on the ice : its own long waves, across the wind */
const DRIFT: Wave[] = [
	[0.32, 2.3, 1.1, 0.6],
	[0.24, -1.2, 2.9, 2.2],
	[0.14, 5.3, -3.7, 1.4],
	[0.08, 9.1, 6.2, 0.3]
];

/** How deep a drift lies (0..1 of its height) : well inside the ice, where the waves heap up */
export function driftAt(x: number, z: number, threshold: number) {
	const inside = iceFieldAt(x, z) - threshold;
	return MathUtils.smoothstep(inside, 0.05, 0.36) * MathUtils.smoothstep(0.5 + sum(DRIFT, x, z), 0.55, 0.95);
}

export const driftNode = (p: Vec2, field: Float, threshold: Float) =>
	smoothstep(0.05, 0.36, field.sub(threshold)).mul(smoothstep(0.55, 0.95, sumNode(DRIFT, p).add(0.5))) as Float;
