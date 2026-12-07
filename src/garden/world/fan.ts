import { abs, cos, float, pow, sin, vec2 } from 'three/tsl';
import { BufferAttribute, InstancedBufferGeometry } from 'three/webgpu';

import type { Float } from '../shared';

/**
 * A flat shape around its centre : rings of `spokes` vertices (angle, ring) the vertex shader pushes out to the
 * outline of a leaf, a petal or a flower, so one buffer draws them all
 */
export function createFan(spokes: number, rings: number[] = [0.45, 1]) {
	const angle: number[] = [0];
	const ring: number[] = [0];
	const index: number[] = [];

	rings.forEach((r) => {
		for (let i = 0; i < spokes; i++) {
			angle.push((i / spokes) * Math.PI * 2);
			ring.push(r);
		}
	});

	for (let i = 0; i < spokes; i++) {
		const next = (i + 1) % spokes;
		index.push(0, 1 + i, 1 + next);
	}
	for (let k = 1; k < rings.length; k++) {
		const inner = 1 + (k - 1) * spokes;
		const outer = 1 + k * spokes;
		for (let i = 0; i < spokes; i++) {
			const next = (i + 1) % spokes;
			index.push(inner + i, outer + i, outer + next, inner + i, outer + next, inner + next);
		}
	}

	const geometry = new InstancedBufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(new Float32Array(angle.length * 3), 3));
	geometry.setAttribute('angle', new BufferAttribute(new Float32Array(angle), 1));
	geometry.setAttribute('ring', new BufferAttribute(new Float32Array(ring), 1));
	geometry.setIndex(index);
	return geometry;
}

/** A daisy's petals at `angle` : `count` long rounded petals around a small heart */
export const flowerOutline = (angle: Float, count: number, roundness = 0.55) => {
	const petal = pow(abs(cos(angle.mul(count / 2))), roundness);
	return vec2(sin(angle), cos(angle)).mul(float(0.22).add(petal.mul(0.78)));
};

