import { Fn, abs, attribute, cameraPosition, cos, exp, float, max, mix, normalize, positionWorld, saturate, sin, smoothstep, sqrt, varying, vec3, vec4 } from 'three/tsl';
import { BufferAttribute, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NodeMaterial } from 'three/webgpu';

import { between } from '#utils/math.ts';
import { asked } from '#utils/secrets.ts';

import type { Season } from '../../garden/seasons';
import type { Float, Vec3, Vec4 } from '../../garden/shared';
import { depthAt } from '../field';
import { pu } from '../looks';

import { type Surroundings, apart, whirlPace, wrapAngle } from './common';
import { veiled } from './light';

/** How many in the shoal (on a narrow screen, on a wide one) */
const SIZE = [26, 46] as const;
/** Before the first, between two (s) */
const REST = { first: [7, 18], next: [16, 42] } as const;
/** How fast the shoal goes (m/s), how fast one of them darts off */
const PACE = { cruise: 0.105, dart: 0.62 } as const;
/** How far from its middle they keep, ahead and aside (m) ; the nearest to each other (m) */
const SPREAD = [0.3, 0.16] as const;
const APART = 0.036;
/** One is frightened by a neighbour that is, this near (m) */
const HEARD = 0.08;
/** How far beyond what frightens the larger fish they feel it (m) */
const WARY = 0.07;

type Small = { x: number; z: number; vx: number; vz: number; heading: number; depth: number; length: number; seed: number; phase: number; slot: [number, number]; fright: number; flash: number };
type Way = { x: number; z: number; heading: number; places: [number, number][]; side: number };

/** Its outline from above : how wide at each share of its length, the tail's fork last (× its half width) */
const OUTLINE = [
	[0, 0.12],
	[0.07, 0.62],
	[0.2, 0.96],
	[0.34, 1],
	[0.54, 0.74],
	[0.72, 0.36],
	[0.83, 0.17],
	[0.91, 0.42],
	[1, 0.78]
] as const;

/**
 * The fry : many tiny fish, one shoal, passing through now and then. They keep close, each in its own place that drifts, and
 * scatter all at once from the pointer, the fright running from one to the next, then gather again. Far lighter to draw
 * than the fish : a few points each.
 */
export class Fry {
	public readonly mesh: Mesh;
	private readonly geometry = new InstancedBufferGeometry();
	private readonly places = new InstancedBufferAttribute(new Float32Array(SIZE[1] * 4), 4);
	private readonly motions = new InstancedBufferAttribute(new Float32Array(SIZE[1] * 4), 4);
	private readonly small: Small[] = [];
	private way: Way | null = null;
	private wait: number = asked('fry') ? 2 : between(...REST.first);

	constructor() {
		const along: number[] = [];
		const side: number[] = [];
		const wide: number[] = [];
		const index: number[] = [];
		OUTLINE.forEach(([t, w], i) => {
			for (const s of [-1, 0, 1]) {
				// (the tail forked : its middle shorter than its tips)
				along.push(i === OUTLINE.length - 1 && s === 0 ? 0.93 : t);
				side.push(s);
				wide.push(w);
			}
			if (!i) return;
			const a = (i - 1) * 3;
			for (const k of [0, 1]) index.push(a + k, a + k + 1, a + k + 3, a + k + 3, a + k + 1, a + k + 4);
		});
		this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(along.length * 3), 3));
		this.geometry.setAttribute('along', new BufferAttribute(new Float32Array(along), 1));
		this.geometry.setAttribute('side', new BufferAttribute(new Float32Array(side), 1));
		this.geometry.setAttribute('wide', new BufferAttribute(new Float32Array(wide), 1));
		this.geometry.setIndex(index);
		for (const buffer of [this.places, this.motions]) buffer.setUsage(DynamicDrawUsage);
		this.geometry.setAttribute('fryPlace', this.places);
		this.geometry.setAttribute('fryMotion', this.motions);
		this.geometry.instanceCount = 0;
		this.mesh = new Mesh(this.geometry, this.material());
		this.mesh.frustumCulled = false;
		this.mesh.visible = false;
		this.mesh.name = 'PondFry';
		this.mesh.renderOrder = 1.8;
	}

	/** How many are in the water, for the tests */
	public get size() {
		return this.small.length;
	}

	/** Gone at once */
	public clear() {
		this.small.length = 0;
		this.way = null;
		this.wait = between(...REST.first);
		this.write();
	}

	/** `may` : they may come (never in winter, nor for those who ask for less motion) */
	public update(delta: number, around: Surroundings, season: Season, may: boolean) {
		const dt = Math.min(delta, 1 / 20);
		if (!this.way) {
			if (!may || season === 'winter' || (this.wait -= delta) > 0) return;
			this.come(around);
		}
		this.lead(dt, around, may && season !== 'winter');
		if (!this.way) return;
		for (const one of this.small) this.swim(one, dt, around);
		this.write();
	}

	private come(around: Surroundings) {
		const { view } = around;
		const angle = Math.random() * Math.PI * 2;
		const [x, z] = view.beyond(angle, 0.4);
		const me = {};
		// (across the open water, by a place or two, and out by the far side)
		const places = Array.from({ length: Math.random() < 0.5 ? 1 : 2 }, () => apart(around, me, () => view.somewhere()));
		const heading = Math.atan2(places[0][0] - x, places[0][1] - z);
		this.way = { x, z, heading, places, side: angle + Math.PI + between(-0.7, 0.7) };
		const count = SIZE[view.narrow ? 0 : 1];
		for (let i = 0; i < count; i++) {
			const turn = Math.random() * Math.PI * 2;
			const out = Math.sqrt(Math.random());
			const slot: [number, number] = [Math.cos(turn) * out, Math.sin(turn) * out];
			const [sx, sz] = this.slotAt(this.way, slot);
			this.small.push({
				x: sx,
				z: sz,
				vx: Math.sin(heading) * PACE.cruise,
				vz: Math.cos(heading) * PACE.cruise,
				heading,
				depth: between(0.06, 0.19),
				length: between(0.046, 0.072),
				seed: Math.random(),
				phase: Math.random() * 6,
				slot,
				fright: 0,
				flash: 0
			});
		}
	}

	private slotAt(way: Way, [ahead, aside]: [number, number]): [number, number] {
		const [s, c] = [Math.sin(way.heading), Math.cos(way.heading)];
		const [a, b] = [ahead * SPREAD[0], aside * SPREAD[1]];
		return [way.x + s * a + c * b, way.z + c * a - s * b];
	}

	/** The shoal's middle, on its way */
	private lead(dt: number, { view }: Surroundings, may: boolean) {
		const way = this.way!;
		if (!may) way.places.length = 0;
		// (once past its last place, out : the way chosen as it leaves, the page may have scrolled since)
		const [tx, tz] = way.places[0] ?? view.beyond(way.side, 1);
		if (way.places.length && Math.hypot(tx - way.x, tz - way.z) < 0.16) way.places.shift();
		const turn = wrapAngle(Math.atan2(tx - way.x, tz - way.z) - way.heading);
		way.heading += Math.max(-0.9 * dt, Math.min(0.9 * dt, turn));
		const pace = PACE.cruise * (may ? 1 : 2.2);
		way.x += Math.sin(way.heading) * pace * dt;
		way.z += Math.cos(way.heading) * pace * dt;
		const gone = this.small.every(({ x, z }) => view.outside(x, z, way.places.length ? 1.1 : 0.12));
		if (!gone || (way.places.length && !view.outside(way.x, way.z, 1.1))) return;
		this.small.length = 0;
		this.way = null;
		this.wait = asked('fry') ? 4 : between(...REST.next);
		this.write();
	}

	private swim(one: Small, dt: number, { fears, time, whirls }: Surroundings) {
		const way = this.way!;
		// (its place in the shoal drifts slowly : never a pattern carried along)
		const drift = time * 0.35 + one.seed * 40;
		const [sx, sz] = this.slotAt(way, [one.slot[0] + Math.sin(drift) * 0.28, one.slot[1] + Math.cos(drift * 0.8) * 0.32]);
		let wx = Math.sin(way.heading) * PACE.cruise + (sx - one.x) * 1.5;
		let wz = Math.cos(way.heading) * PACE.cruise + (sz - one.z) * 1.5;
		const eager = Math.hypot(wx, wz);
		// (left behind by a fright : it hurries back, not faster than it can)
		const most = PACE.cruise * 2.6;
		if (eager > most) [wx, wz] = [(wx / eager) * most, (wz / eager) * most];

		// (the water turning : it carries them round)
		for (const whirl of whirls) {
			const [dx, dz] = [one.x - whirl.x, one.z - whirl.z];
			const far = Math.hypot(dx, dz);
			const pace = far < 0.6 ? (whirlPace(far, whirl.power) * whirl.way * 0.7) / Math.max(far, 1e-3) : 0;
			wx -= dz * pace;
			wz += dx * pace;
		}
		one.fright = Math.max(0, one.fright - dt * 1.7);
		for (const fear of fears) {
			const dx = one.x - fear.x;
			const dz = one.z - fear.z;
			const far = Math.hypot(dx, dz);
			const felt = fear.reach + WARY;
			if (far > felt) continue;
			const hard = 1 - far / felt;
			if (hard > 0.12) one.fright = 1;
			const away = (PACE.dart * (0.45 + hard)) / Math.max(far, 0.01);
			wx += dx * away;
			wz += dz * away;
		}
		for (const other of this.small) {
			if (other === one) continue;
			const dx = one.x - other.x;
			const dz = one.z - other.z;
			const far = Math.hypot(dx, dz);
			if (far > HEARD) continue;
			if (other.fright > one.fright + 0.25) {
				one.fright = other.fright - 0.12;
				// (off the way its neighbour goes)
				wx += other.vx * 0.9;
				wz += other.vz * 0.9;
			}
			if (far < APART) {
				const push = ((APART - far) * 6) / Math.max(far, 0.002);
				wx += dx * push;
				wz += dz * push;
			}
		}
		const quick = 1 - Math.exp(-dt * (one.fright > 0.3 ? 11 : 3.2));
		one.vx += (wx - one.vx) * quick;
		one.vz += (wz - one.vz) * quick;
		one.x += one.vx * dt;
		one.z += one.vz * dt;
		const speed = Math.hypot(one.vx, one.vz);
		const turn = speed > 0.01 ? wrapAngle(Math.atan2(one.vx, one.vz) - one.heading) : 0;
		one.heading += turn * (1 - Math.exp(-dt * (one.fright > 0.3 ? 14 : 6)));
		one.phase += dt * (7 + speed * 75);
		// (as it turns, its silver flank catches the light a moment)
		const lit = Math.min(1, Math.abs(turn) * 1.1);
		one.flash += (lit - one.flash) * (1 - Math.exp(-dt * (lit > one.flash ? 14 : 4)));
	}

	private write() {
		this.small.forEach((one, i) => {
			// (never through the bed, in the shallows)
			const depth = Math.min(one.depth + Math.sin(one.phase * 0.02 + one.seed * 9) * 0.02, depthAt(one.x, one.z) * 0.6);
			this.places.setXYZW(i, one.x, depth, one.z, one.heading);
			this.motions.setXYZW(i, one.phase, one.length, one.seed, one.flash);
		});
		this.geometry.instanceCount = this.small.length;
		this.mesh.visible = this.small.length > 0;
		this.places.needsUpdate = true;
		this.motions.needsUpdate = true;
	}

	private material() {
		const material = veiled(new NodeMaterial());
		// (they never cut the page's title)
		material.depthWrite = false;
		material.side = DoubleSide;
		const place = attribute('fryPlace', 'vec4') as Vec4;
		const motion = attribute('fryMotion', 'vec4') as Vec4;
		const t = attribute('along', 'float') as Float;
		const side = attribute('side', 'float') as Float;
		const wide = attribute('wide', 'float') as Float;
		const ahead = vec3(sin(place.w), 0, cos(place.w)) as Vec3;
		const aside = vec3(cos(place.w), 0, sin(place.w).negate()) as Vec3;
		const sway = sin(motion.x.sub(t.mul(4.2)))
			.mul(t.mul(t).mul(0.085).add(0.012))
			.mul(motion.y);
		material.positionNode = vec3(place.x, place.y.negate(), place.z)
			.add(ahead.mul(float(0.42).sub(t).mul(motion.y)))
			.add(aside.mul(side.mul(wide).mul(motion.y).mul(0.078).add(sway)));
		const vAlong = varying(t);
		const vSide = varying(side);
		const vDepth = varying(place.y);
		const vSeed = varying(motion.z);
		const vFlash = varying(motion.w);
		const vAside = varying(aside);
		material.fragmentNode = Fn(() => {
			const toEye = normalize(cameraPosition.sub(positionWorld));
			const down = max(toEye.y, 0.2);
			const sunY = max(pu.sunDirection.y, 0.2);
			const across = abs(vSide);
			const n = normalize(vAside.mul(vSide).add(vec3(0, sqrt(float(1).sub(vSide.mul(vSide)).max(0.02)), 0)));
			const tail = smoothstep(0.8, 0.88, vAlong as unknown as Float);
			// (golden, warm against the water's blue ; a dark line down its back, the flanks a little paler)
			const body = mix(vec3(0.52, 0.42, 0.2), vec3(0.62, 0.55, 0.36), vSeed);
			const spine = smoothstep(0.5, 0.05, across).mul(float(1).sub(tail)).mul(0.62);
			const eyes = smoothstep(0.1, 0.04, abs(vAlong.sub(0.12))).mul(smoothstep(0.45, 0.8, across));
			const albedo = body.mul(float(1).sub(spine)).mul(float(1).sub(eyes.mul(0.75)));
			const light = pu.sunColor
				.mul(sunY.mul(0.5).mul(saturate(n.dot(pu.sunDirection).mul(0.7).add(0.3))))
				.add(pu.skyZenith.mul(0.34).add(pu.skyHorizon.mul(0.12)))
				.add(vec3(0.05, 0.07, 0.12).mul(pu.night));
			const glint = pu.sunColor.mul(0.34).add(pu.skyHorizon.mul(0.2)).mul(vFlash).mul(smoothstep(0.1, 0.6, across)).mul(float(1).sub(tail));
			const path = vDepth.div(down).add(vDepth.div(sunY));
			const through = exp(pu.absorb.mul(path).negate());
			const veil = float(1).sub(exp(vDepth.div(down).mul(-2.2)));
			const seen = exp(vDepth.mul(-1.3)).mul(mix(float(1), float(0.55), tail));
			return vec4(albedo.mul(light).add(glint).mul(through).add(pu.scatter.mul(veil).mul(1.3)), seen);
		})();
		return material;
	}

	public dispose() {
		this.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}
