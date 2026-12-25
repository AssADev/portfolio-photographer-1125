import {
	Fn,
	attribute,
	cameraPosition,
	cos,
	dot,
	float,
	floor,
	fract,
	max,
	mix,
	normalize,
	positionGeometry,
	positionWorld,
	select,
	sin,
	smoothstep,
	texture,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import {
	BufferAttribute,
	DoubleSide,
	DynamicDrawUsage,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	Mesh,
	NodeMaterial
} from 'three/webgpu';

import { between, ease } from '#utils/math.ts';

import type { Float, Vec2, Vec3, Vec4 } from '../../garden/shared';
import type { Ripples } from '../Ripples';
import { depthAt } from '../field';
import type { PondMaps } from '../water';
import { overWater, underWater, veiled } from './light';

/** So many at most, those going down with them */
const MAX = 150;
/** How many points round one */
const SIDES = 11;
/** Half its breadth (m) */
const SIZE = [0.0046, 0.0082] as const;
/**
 * Sprinkled from the hand : let go one after the other for so long (s), from this high (m), each falls as a leaf does, at
 * this pace (m/s), swaying this far (m) ; it comes into sight in as long as `shows` (s)
 */
const FALL = { over: 0.42, from: [0.15, 0.24], pace: [0.26, 0.36], sway: 0.011, shows: 0.22 } as const;
/** Landed, it glides on a little (m/s), held back by the water (1/s) ; then it only drifts, off the ones by it (m) */
const GLIDE = [0.02, 0.07] as const;
const DRAG = 1.5;
const APART = 0.019;
/** Afloat for so long (s), it darkens over its last moments (s) */
const SOAKS = [14, 24] as const;
const SODDEN = 5;
/** Then it goes down, rocking (m/s), and is lost to sight between these depths (m) */
const SINKS = { pace: 0.03, sway: 0.016, fades: [0.1, 0.26] } as const;
/** Taken : drawn into the mouth in as long (s), this far under (m) */
const TAKEN = { lasts: 0.3, under: 0.035 } as const;

type Course = 'falls' | 'floats' | 'sinks' | 'eaten';
export type Crumb = {
	x: number;
	z: number;
	y: number;
	vx: number;
	vz: number;
	size: number;
	seed: number;
	/** What becomes of it, since when (s) ; below 0, still in the hand */
	course: Course;
	since: number;
	/** Falling : where from, how high, how fast */
	fromX: number;
	fromZ: number;
	high: number;
	pace: number;
	/** How long it still floats (s) */
	soaks: number;
	/** Which way round it lies, how far it leans (rad) */
	turn: number;
	lean: number;
	/** The mouth that takes it */
	mouthX: number;
	mouthZ: number;
};

/**
 * Fish food, sprinkled by the pinch : thin flakes, no two alike, that flutter down, lie on the water and drift apart. A
 * fish draws them under into its mouth ; those left soak, darken, and go down rocking until the water hides them.
 */
export class Crumbs {
	/** Those over the water, those under it : the same flakes, each drawn where it is seen */
	public readonly mesh: Mesh;
	public readonly under: Mesh;
	/** Those afloat, for the fish */
	public afloat: Crumb[] = [];
	private crumbs: Crumb[] = [];
	private readonly geometry = new InstancedBufferGeometry();
	private readonly at = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
	private readonly own = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);

	constructor(maps: PondMaps) {
		// (a fan of thin slices round its middle, its rim marked by its angle)
		const points = [0, 0, 0];
		const index: number[] = [];
		for (let i = 0; i < SIDES; i++) {
			const angle = (i / SIDES) * Math.PI * 2;
			points.push(Math.sin(angle), 0, Math.cos(angle));
			index.push(0, i + 1, ((i + 1) % SIDES) + 1);
		}
		this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
		this.geometry.setIndex(index);
		for (const buffer of [this.at, this.own]) buffer.setUsage(DynamicDrawUsage);
		this.geometry.setAttribute('crumbAt', this.at);
		this.geometry.setAttribute('crumbOwn', this.own);
		this.geometry.instanceCount = 0;
		this.mesh = new Mesh(this.geometry, this.material(maps, false));
		this.mesh.name = 'Crumbs';
		this.mesh.renderOrder = 2;
		this.under = new Mesh(this.geometry, this.material(maps, true));
		this.under.name = 'CrumbsUnder';
		this.under.renderOrder = 2.1;
		this.mesh.frustumCulled = this.under.frustumCulled = false;
	}

	/** Those a fish may still have */
	public get size() {
		return this.crumbs.filter(({ course }) => course === 'falls' || course === 'floats').length;
	}

	/** One, thrown from (fromX, fromZ) */
	public drop(x: number, z: number, fromX: number, fromZ: number) {
		if (this.crumbs.length >= MAX) return;
		const far = Math.hypot(x - fromX, z - fromZ) || 1;
		const glide = between(...GLIDE);
		this.crumbs.push({
			x,
			z,
			y: 1,
			vx: ((x - fromX) / far) * glide,
			vz: ((z - fromZ) / far) * glide,
			size: between(...SIZE),
			seed: Math.random(),
			course: 'falls',
			since: -Math.random() * FALL.over,
			// (from the fingers, already a little apart)
			fromX: fromX + (x - fromX) * 0.35,
			fromZ: fromZ + (z - fromZ) * 0.35,
			high: between(...FALL.from),
			pace: between(...FALL.pace),
			soaks: between(...SOAKS),
			turn: Math.random() * Math.PI * 2,
			lean: 0,
			mouthX: x,
			mouthZ: z
		});
	}

	/** A fish takes it, its mouth at (x, z) */
	public static take(crumb: Crumb, x: number, z: number) {
		Object.assign(crumb, { course: 'eaten', since: 0, mouthX: x, mouthZ: z });
	}

	public update(delta: number, time: number, ripples: Ripples) {
		if (!this.crumbs.length) {
			if (this.geometry.instanceCount) this.geometry.instanceCount = 0;
			return;
		}
		const dt = Math.min(delta, 1 / 20);
		this.crumbs = this.crumbs.filter((crumb) => this.move(crumb, dt, time, ripples));
		this.afloat = this.crumbs.filter(({ course }) => course === 'floats');
		let count = 0;
		for (const crumb of this.crumbs) {
			const { course, since, seed, size, turn, lean } = crumb;
			if (since < 0) continue;
			const { y } = crumb;
			let { x, z } = crumb;
			let scale = 1;
			if (course === 'falls') {
				// (from the hand to its place, swaying less and less)
				const left = y / crumb.high;
				const sway = Math.sin(since * 9 + seed * 40) * FALL.sway * Math.min(1, left * 2);
				x += (crumb.fromX - x) * left + Math.cos(turn) * sway;
				z += (crumb.fromZ - z) * left - Math.sin(turn) * sway;
				scale = ease(since / FALL.shows);
			} else if (course === 'eaten') {
				const drawn = ease(since / TAKEN.lasts);
				x += (crumb.mouthX - x) * drawn;
				z += (crumb.mouthZ - z) * drawn;
				scale = 1 - drawn * 0.75;
			}
			this.at.setXYZW(count, x, y, z, size * scale);
			const wet = course === 'falls' ? 0 : course === 'sinks' ? 1 : 0.25 + 0.75 * ease(1 - crumb.soaks / SODDEN);
			this.own.setXYZW(count, seed, turn, lean, wet);
			count++;
		}
		this.geometry.instanceCount = count;
		this.at.needsUpdate = this.own.needsUpdate = true;
	}

	/** On its course ; whether it is still there */
	private move(crumb: Crumb, dt: number, time: number, ripples: Ripples) {
		const { seed } = crumb;
		crumb.since += dt;
		const { since } = crumb;
		if (since < 0) return true;
		if (crumb.course === 'falls') {
			crumb.y = crumb.high - since * crumb.pace;
			crumb.turn += dt * (seed - 0.5) * 7;
			crumb.lean = Math.sin(since * 9 + seed * 40 + 1.2) * 0.85;
			if (crumb.y > 0) return true;
			crumb.course = 'floats';
			ripples.push(crumb.x, crumb.z, 0.012, -0.0003);
		}
		if (crumb.course === 'eaten') {
			crumb.y = -TAKEN.under * ease(since / TAKEN.lasts);
			crumb.lean += dt * 5;
			return since < TAKEN.lasts;
		}
		if (crumb.course === 'sinks') {
			// (rocking from side to side, as a leaf does in still water)
			const rock = since * 2.1 + seed * 20;
			const slowly = Math.min(1, since * 0.8);
			crumb.y -= dt * SINKS.pace * slowly * (0.7 + 0.6 * Math.sin(rock) ** 2);
			crumb.x += Math.cos(crumb.turn) * Math.cos(rock) * SINKS.sway * slowly * dt;
			crumb.z -= Math.sin(crumb.turn) * Math.cos(rock) * SINKS.sway * slowly * dt;
			crumb.lean = Math.sin(rock) * 0.55 * slowly;
			crumb.turn += dt * (seed - 0.5) * 0.8;
			return crumb.y > -Math.min(SINKS.fades[1], depthAt(crumb.x, crumb.z));
		}
		for (const other of this.afloat) {
			const [dx, dz] = [crumb.x - other.x, crumb.z - other.z];
			if (Math.abs(dx) > APART || Math.abs(dz) > APART || other === crumb) continue;
			const near = Math.hypot(dx, dz);
			if (near > APART || near < 1e-5) continue;
			const push = ((1 - near / APART) * 0.09 * dt) / near;
			crumb.vx += dx * push;
			crumb.vz += dz * push;
		}
		const drag = Math.exp(-dt * DRAG);
		crumb.vx *= drag;
		crumb.vz *= drag;
		// (the breeze, never the same for two of them)
		crumb.x += (crumb.vx + Math.sin(time * 0.31 + seed * 9) * 0.0022) * dt;
		crumb.z += (crumb.vz + Math.cos(time * 0.27 + seed * 13) * 0.0022) * dt;
		crumb.y = 0.0006 + Math.sin(time * 1.9 + seed * 40) * 0.0003;
		crumb.turn += dt * (seed - 0.5) * 0.35;
		crumb.lean *= Math.exp(-dt * 7);
		crumb.soaks -= dt;
		if (crumb.soaks < 0) Object.assign(crumb, { course: 'sinks', since: 0 });
		return true;
	}

	public clear() {
		this.crumbs = [];
		this.afloat = [];
	}

	/** `below` : as seen under the water */
	private material(maps: PondMaps, below: boolean) {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const at = attribute('crumbAt', 'vec4') as Vec4;
		const own = attribute('crumbOwn', 'vec4') as Vec4;
		const [seed, turn, lean] = [own.x, own.y, own.z];
		const p = positionGeometry as unknown as Vec3;
		// (its rim torn, longer than wide, one side of it curling up)
		const s = seed.mul(60);
		const torn = sin(p.x.mul(3.3).add(s))
			.add(sin(p.z.mul(4.1).add(s.mul(1.7))))
			.add(sin(p.x.sub(p.z).mul(5.2).sub(s.mul(0.6))).mul(0.7))
			.mul(0.13)
			.add(1);
		const long = fract(seed.mul(17.3)).mul(0.42).add(0.58);
		const [fx, fz] = [p.x.mul(torn), p.z.mul(torn).mul(long)];
		const curl = fract(seed.mul(31.7)).mul(0.3).add(0.08);
		const flat = vec3(fx, fx.mul(fx).add(fx.mul(0.35)).mul(curl), fz);
		const slope = normalize(vec3(fx.mul(2).add(0.35).mul(curl).negate(), 1, 0));
		// (leaning on its own length, then turned as it lies)
		const laid = (v: Vec3) => {
			const [c, d] = [cos(lean), sin(lean)];
			const tilted = vec3(v.x.mul(c).sub(v.y.mul(d)), v.x.mul(d).add(v.y.mul(c)), v.z);
			const [e, f] = [cos(turn), sin(turn)];
			return vec3(tilted.x.mul(e).add(tilted.z.mul(f)), tilted.y, tilted.z.mul(e).sub(tilted.x.mul(f))) as Vec3;
		};
		material.positionNode = laid(flat as Vec3)
			.mul(at.w)
			.add(at.xyz);
		const vNormal = varying(laid(slope as Vec3)) as Vec3;
		const vOwn = varying(own) as Vec4;
		const vFlat = varying(vec2(fx, fz)) as Vec2;
		material.fragmentNode = Fn(() => {
			const facing = normalize(vNormal);
			const toEye = normalize(cameraPosition.sub(positionWorld));
			const n = select(dot(facing, toEye).lessThan(0), facing.negate(), facing) as Vec3;
			// (as they come out of the tin : straw, amber, brick, a few of a dull green)
			const kind = floor(fract(vOwn.x.mul(7.3)).mul(7));
			const shade = fract(vOwn.x.mul(23.1)).mul(0.3).add(0.85);
			const tone = select(
				kind.lessThan(3),
				vec3(0.76, 0.52, 0.24),
				select(
					kind.lessThan(5),
					vec3(0.66, 0.31, 0.07),
					select(kind.lessThan(6), vec3(0.52, 0.13, 0.055), vec3(0.3, 0.34, 0.12))
				)
			);
			// (pressed from a powder : mottled, paler where it is torn)
			const speck = texture(maps.noise, vFlat.mul(0.35).add(vOwn.x.mul(9))).level(float(0)).r;
			const rim = smoothstep(0.55, 1, vFlat.length());
			const dry = tone.mul(shade).mul(speck.mul(0.7).add(0.66)).mul(rim.mul(0.22).add(1));
			const albedo = dry.mul(mix(float(1), float(0.52), vOwn.w)) as Vec3;
			if (!below) return vec4(overWater(maps, albedo, n, vOwn.w.mul(0.28).add(0.05) as Float), 1);
			const depth = max(positionWorld.y.negate(), 0) as Float;
			const { color, seen } = underWater(maps, albedo, n, depth, float(0.15) as Float);
			const lost = smoothstep(SINKS.fades[1], SINKS.fades[0], depth);
			return vec4(color, seen.mul(lost).mul(smoothstep(0, 0.002, positionWorld.y.negate())));
		})();
		return below ? veiled(material) : material;
	}

	public dispose() {
		this.geometry.dispose();
		for (const { material } of [this.mesh, this.under]) (material as NodeMaterial).dispose();
	}
}
