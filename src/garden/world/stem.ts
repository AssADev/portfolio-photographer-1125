import { attribute, cameraPosition, cos, cross, dot, float, fract, length, mix, normalize, pow, saturate, sin, smoothstep, vec3 } from 'three/tsl';
import { BufferAttribute, InstancedBufferGeometry } from 'three/webgpu';

import { type Float, type Vec2, type Vec3, type Vec4, foliageLight } from '../shared';

/** A stem's ribbon : `segments` pairs of vertices from its foot (t 0) to its head (t 1), one on each side */
export function createStem(segments = 6) {
	const along: number[] = [];
	const side: number[] = [];
	const index: number[] = [];
	for (let i = 0; i <= segments; i++) {
		along.push(i / segments, i / segments);
		side.push(-1, 1);
		if (i < segments) {
			const k = i * 2;
			index.push(k, k + 1, k + 3, k, k + 3, k + 2);
		}
	}
	const geometry = new InstancedBufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(new Float32Array(along.length * 3), 3));
	geometry.setAttribute('stemT', new BufferAttribute(new Float32Array(along), 1));
	geometry.setAttribute('stemSide', new BufferAttribute(new Float32Array(side), 1));
	geometry.setIndex(index);
	return geometry;
}

/**
 * Bent by `bend` (which way over the ground, how much) : its foot fixed, as long as ever, an arc of a circle ; what it
 * bears turns with its end. However hard it is pushed, it gives way up to `most` (rad) and no further
 */
export const bending = (bend: Vec2, most: number | Float) => {
	const much = length(bend).max(1e-4) as Float;
	const angle = much.div(much.mul(much).div(typeof most === 'number' ? most * most : most.mul(most)).add(1).sqrt()).max(1e-4) as Float;
	const way = bend.div(much) as Vec2;
	const [c, s] = [cos(angle), sin(angle)];
	return {
		/** `share` of the way along one `long` : how far aside it is there, how high */
		at: (long: Float, share: Float = float(1)) => {
			const [turned, radius] = [angle.mul(share), long.div(angle)];
			return { aside: way.mul(float(1).sub(cos(turned)).mul(radius)) as Vec2, up: sin(turned).mul(radius) as Float };
		},
		/** What stands at its end, turned as it is */
		turn: (v: Vec3) => {
			const ahead = dot(v.xz, way);
			const xz = v.xz.add(way.mul(ahead.mul(c.sub(1)).add(v.y.mul(s))));
			return vec3(xz.x, v.y.mul(c).sub(ahead.mul(s)), xz.y) as Vec3;
		}
	};
};

/** Pressed by a sheet : how high a flower's heart is then (under the lowest print), how flat its petals, how far it leans (rad) */
const PRESSED = { high: 0.15, flat: 0.22, leans: 1.5 } as const;

/**
 * A sheet lying by a flower, or on it (`press` : the field there, `from`..`to` : how near it begins, how near it is all of
 * it) : the flower lies over away from it as the blades do, its head flat under the paper, and stands up again as the sheet
 * is lifted. It is never closed for it : one gone in a blink, back in another, read as a bug
 */
export const laidUnder = (press: Vec4, from = 0.5, to = 0.92) => {
	const laid = smoothstep(from, to, press.r) as Float;
	// (right under it, straight down : nothing to lean away from)
	const under = saturate(press.r.sub(1)) as Float;
	return {
		laid,
		bend: press.ba.mul(laid.mul(float(1).sub(under)).mul(PRESSED.leans)) as Vec2,
		/** How high its heart is, `lift` standing */
		heart: (lift: Float) => mix(lift, lift.min(PRESSED.high), laid) as Float,
		/** How much is left of its petals' relief */
		relief: mix(float(1), float(PRESSED.flat), laid) as Float
	};
};

/**
 * Where a stem's vertex lies : out of the ground upright, then bending over to its flower's heart (a curve, never a
 * straight stick), its ribbon turned to the eye. `bow` leans its middle a little aside ; `width` its half width at the
 * foot (it thins to the head)
 */
export const stemAt = (foot: Vec3, head: Vec3, bow: Vec2, width: Float) => {
	const t = attribute('stemT', 'float') as Float;
	const side = attribute('stemSide', 'float') as Float;
	const control = vec3(foot.x.add(bow.x), mix(foot.y, head.y, 0.6), foot.z.add(bow.y)) as Vec3;
	const rest = float(1).sub(t);
	const point = foot
		.mul(rest.mul(rest))
		.add(control.mul(rest.mul(t).mul(2)))
		.add(head.mul(t.mul(t))) as Vec3;
	const tangent = normalize(control.sub(foot).mul(rest).add(head.sub(control).mul(t)).add(vec3(0, 1e-4, 0))) as Vec3;
	const toEye = normalize(cameraPosition.sub(point));
	const sideways = normalize(cross(tangent, toEye)) as Vec3;
	const position = point.add(sideways.mul(side.mul(width).mul(mix(float(1), float(0.55), t)))) as Vec3;
	// (round : its normal turns from one edge to the other, facing the eye in the middle)
	const facing = normalize(cross(sideways, tangent)) as Vec3;
	const normal = normalize(facing.add(sideways.mul(side.mul(0.8)))) as Vec3;
	return { position, normal, t, side };
};

/** A stem's colour, lit : darker and in the shade of the blades low down, paler and warmer up to the flower */
export const stemColor = (t: Float, side: Float, world: Vec3, normal: Vec3, sunlit: Float) => {
	// (finely grooved along, its green uneven, reddened here and there)
	const own = fract(world.x.mul(3.1).add(world.z.mul(2.3)).floor().mul(0.618)) as Float;
	const groove = sin(side.mul(8).add(own.mul(6))).mul(0.1).add(1);
	const patch = sin(t.mul(9).add(own.mul(12))).mul(sin(t.mul(23).add(side.mul(1.4)))).mul(0.5).add(0.5);
	const green = mix(vec3(0.07, 0.13, 0.035), vec3(0.2, 0.3, 0.07), smoothstep(0, 1, t));
	const albedo = mix(green.mul(0.86), mix(green, vec3(0.24, 0.17, 0.07), 0.35), patch.mul(patch)).mul(groove) as Vec3;
	// (the blades close round its foot : little sky reaches it there)
	const occlusion = mix(float(0.35), float(1), pow(t, 0.7)).mul(float(1).sub(side.mul(side).mul(0.25)));
	const toEye = normalize(cameraPosition.sub(world)) as Vec3;
	return foliageLight(albedo, normal, toEye, world, occlusion, sunlit.mul(smoothstep(0.1, 0.7, t)), float(0.5)) as Vec3;
};
