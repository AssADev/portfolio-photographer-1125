import { Fn, Loop, clamp, dot, float, length, smoothstep, uniform, uniformArray, vec2, vec3 } from 'three/tsl';
import { Vector4 } from 'three/webgpu';

import type { Float, Vec2, Vec3 } from '../shared';

/** The beasts in the lawn at once, at most */
const MAX_PASSERS = 5;
const empty = () => Array.from({ length: MAX_PASSERS }, () => new Vector4());
/** Each : its middle (x, z) and from there to an end of its body (x, z) ; how wide it is, how much it parts the flowers (0..1) */
const bodies = uniformArray<'vec4'>(empty(), 'vec4');
const girths = uniformArray<'vec4'>(empty(), 'vec4');
const count = uniform(0, 'int');

export type Passer = { x: number; z: number; heading: number; long: number; wide: number; parts: number };

/** Who goes through the lawn, this frame */
export const passing = (passers: readonly Passer[]) => {
	const all = passers.filter(({ parts }) => parts > 0.001).slice(0, MAX_PASSERS);
	all.forEach(({ x, z, heading, long, wide, parts }, i) => {
		(bodies.array[i] as Vector4).set(x, z, Math.sin(heading) * long, Math.cos(heading) * long);
		(girths.array[i] as Vector4).set(wide, parts, 0, 0);
	});
	count.value = all.length;
};

/** Whether one of them is there, or about to be */
export const passed = (x: number, z: number, margin: number) => {
	for (let i = 0; i < count.value; i++) {
		const { x: bx, y: bz, z: hx, w: hz } = bodies.array[i] as Vector4;
		const along = Math.max(-1, Math.min(1, ((x - bx) * hx + (z - bz) * hz) / Math.max(1e-5, hx * hx + hz * hz)));
		if (Math.hypot(x - bx - hx * along, z - bz - hz * along) < (girths.array[i] as Vector4).x + margin) return true;
	}
	return false;
};

/**
 * A flower standing `at`, its head so `wide`, as a beast goes by : it leans aside from its flank, the more the nearer, and
 * stands up again behind it. Which way and how much (x, z), then how far over it may lie (0..1)
 */
export const partedAt = (at: Vec2, wide: Float) =>
	Fn(() => {
		const push = vec2(0).toVar();
		const most = float(0).toVar();
		Loop({ start: 0, end: count, type: 'int', condition: '<' }, ({ i }) => {
			const body = bodies.element(i);
			const girth = girths.element(i);
			const from = at.sub(body.xy).toVar();
			const along = clamp(dot(from, body.zw).div(dot(body.zw, body.zw).max(1e-5)), -1, 1);
			const away = from.sub(body.zw.mul(along)).toVar();
			const far = length(away).max(1e-3).toVar();
			const reach = girth.x.add(wide.mul(1.3)).add(0.04);
			const near = smoothstep(reach.mul(1.6), reach.mul(0.75), far).mul(girth.y).toVar();
			push.addAssign(away.div(far).mul(near));
			most.assign(most.max(near));
		});
		return vec3(push, most);
	})() as unknown as Vec3;
