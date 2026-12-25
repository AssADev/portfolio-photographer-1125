import { BufferAttribute, BufferGeometry } from 'three/webgpu';

/** An insect's wing or body, a flat sheet from `x0` to `x1` across, one unit long */
export const sheet = (x0: number, x1: number) => {
	const geometry = new BufferGeometry();
	geometry.setAttribute(
		'position',
		new BufferAttribute(new Float32Array([x0, -0.5, 0, x1, -0.5, 0, x1, 0.5, 0, x0, 0.5, 0]), 3)
	);
	geometry.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
	geometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
	geometry.setIndex([0, 1, 2, 0, 2, 3]);
	return geometry;
};
