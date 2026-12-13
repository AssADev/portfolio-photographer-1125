import { abs, dot, float, floor, fract, max, mod, normalize, positionWorld, cameraPosition, pow, saturate, select, smoothstep, sqrt, vec2 } from 'three/tsl';

import type { Float, Vec2, Vec3 } from '../../garden/shared';
import { pu } from '../looks';
import { hash2 } from '../water';

/**
 * A coat of hair, drawn in shells : the body again and again, each a little farther out, only its locks kept. `layers` how
 * many, `long` the hair's length (in the body's own lengths), `rows` how many locks follow one another along a length
 */
export type Fur = { layers: number; long: number; rows: number };

/**
 * The locks at `cell` (around the body in locks, `around` of them ; along it, toward the tail) : how high the hair stands
 * there (0..1), and which side of its lock it lies on (-1..1). Laid like tiles, each lock narrowing to its tip over the next.
 */
export const locks = (cell: Vec2, around: Float) => {
	let height = float(0) as Float;
	let across = float(0) as Float;
	for (let k = 0; k < 3; k++) {
		const column = cell.x.add(k / 3);
		const id = mod(floor(column), around.max(1));
		const own = hash2(vec2(id, k * 7.3) as Vec2, 5);
		const y = cell.y.add(own).add(k * 0.37);
		const row = floor(y);
		const seed = vec2(id.add(k * 31), row) as Vec2;
		const t = fract(y);
		const x = fract(column).sub(0.5).add(hash2(seed, 8).sub(0.5).mul(0.3)).add(t.mul(hash2(seed, 9).sub(0.5)).mul(0.4));
		const wide = float(1).sub(t.mul(t)).mul(0.46).add(0.03);
		const side = x.div(wide);
		const rise = saturate(float(1).sub(side.mul(side)));
		const tall = sqrt(rise).mul(hash2(seed, 10).mul(0.5).add(0.5)).mul(smoothstep(0, 0.16, t)).mul(float(1).sub(t.mul(0.25)));
		across = select(tall.greaterThan(height), side, across) as Float;
		height = max(height, tall) as Float;
	}
	return { height, across };
};

/** The light drawn out along the hair, `along` its way : a long soft band, never a point (0..1) */
export const hairLight = (along: Vec3) => {
	const half = normalize(pu.sunDirection.add(normalize(cameraPosition.sub(positionWorld))));
	const lean = dot(along, half);
	return pow(sqrt(float(1).sub(lean.mul(lean)).max(0)), 26).mul(saturate(abs(pu.sunDirection.y).mul(1.4))) as Float;
};
