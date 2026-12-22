import {
	Fn,
	attribute,
	cos,
	float,
	mix,
	normalize,
	positionGeometry,
	sin,
	smoothstep,
	uniform,
	varying,
	vec3,
	vec4
} from 'three/tsl';
import {
	BufferAttribute,
	DoubleSide,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	Mesh,
	NodeMaterial,
	Vector3,
	type Vector4
} from 'three/webgpu';

import { between } from '#utils/math.ts';

import type { Season } from '../garden/seasons';
import type { Float, Vec3, Vec4 } from '../garden/shared';
import { iceAt } from './field';
import { whirlPace, wrapAngle } from './life/common';
import { overWater } from './life/light';
import { WHIRLS, pu } from './looks';
import type { PondMaps } from './water';

/** The pointer's way kept this long (s), a point every so far (m) */
const KEPT = 3.4;
const STEP = 0.012;
/** So many turns the same way within it, this wide (m), and the water turns ; then it does as long as this fast (rad/s) */
const TURNS = 2;
const WIDE = [0.025, 0.42] as const;
const FAST = 2.6;
const TAU = Math.PI * 2;

/** Drawn this far from one that turns (m), it is another ; one never strays farther than this from where it began (m) */
const APART = 0.24;
const STRAYS = 0.07;
/** As many petals as it draws in, over how long, one after the other (s) ; how long each is (m) */
const PETALS = [9, 16] as const;
const COME = 6.5;
const LONG = [0.021, 0.032] as const;
const COLORS: Record<Season, [Vector3, Vector3] | null> = {
	spring: [new Vector3(0.95, 0.68, 0.76), new Vector3(0.98, 0.89, 0.91)],
	summer: [new Vector3(0.86, 0.42, 0.66), new Vector3(0.97, 0.91, 0.9)],
	autumn: [new Vector3(0.78, 0.36, 0.1), new Vector3(0.88, 0.64, 0.2)],
	winter: null
};

type Petal = {
	x: number;
	z: number;
	vx: number;
	vz: number;
	angle: number;
	spin: number;
	long: number;
	born: number;
	grown: number;
	seed: number;
};

/** A petal : longer than wide, narrow at its foot, cupped */
const petalGeometry = () => {
	const [rows, columns] = [6, 4];
	const positions: number[] = [];
	const index: number[] = [];
	for (let i = 0; i <= rows; i++) {
		const t = i / rows;
		const wide = 0.36 * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.07)) ** 0.7 * (0.45 + t * 0.7);
		for (let j = 0; j <= columns; j++) {
			const s = (j / columns) * 2 - 1;
			positions.push(s * wide, s * s * 0.1 + (t - 0.4) ** 2 * 0.24, t - 0.5);
			if (i === rows || j === columns) continue;
			const a = i * (columns + 1) + j;
			index.push(a, a + columns + 1, a + 1, a + 1, a + columns + 1, a + columns + 2);
		}
	}
	const geometry = new InstancedBufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
	geometry.setIndex(index);
	return geometry;
};

/** One of them : where (and where it began), which way (1, -1), how strong (0..1), how far round it has gone, its petals */
export type Spin = {
	x: number;
	z: number;
	home: [number, number];
	way: number;
	power: number;
	round: number;
	/** Its strength the frame before */
	was: number;
	petals: Petal[];
};

/**
 * Circles drawn on the water, again and again : it begins to turn under them, and carries round what floats there. It
 * goes on as long as they do, then slowly dies away where it is, another beginning elsewhere meanwhile
 */
export class Whirl {
	public readonly mesh: Mesh;
	private readonly spins: Spin[] = Array.from({ length: WHIRLS }, () => ({
		x: 0,
		z: 0,
		home: [0, 0],
		way: 1,
		power: 0,
		round: 0,
		was: 0,
		petals: []
	}));
	private readonly points: { x: number; z: number; at: number; heading: number; turn: number }[] = [];
	private readonly geometry = petalGeometry();
	private readonly at = new InstancedBufferAttribute(new Float32Array(PETALS[1] * WHIRLS * 4), 4);
	private readonly own = new InstancedBufferAttribute(new Float32Array(PETALS[1] * WHIRLS * 4), 4);
	private readonly colors = { from: uniform(new Vector3()), to: uniform(new Vector3()) };

	constructor(maps: PondMaps) {
		this.geometry.setAttribute('petalAt', this.at);
		this.geometry.setAttribute('petalOwn', this.own);
		this.geometry.instanceCount = 0;
		this.mesh = new Mesh(this.geometry, this.material(maps));
		this.mesh.name = 'Whirl';
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 2;
	}

	/** Those that turn, now */
	public get turning(): readonly Spin[] {
		return this.spins.filter(({ power }) => power > 0.01);
	}

	/** A frame ; `pointer` where it lies on the water, if it does (and may turn it) */
	public update(
		delta: number,
		time: number,
		pointer: { x: number; z: number } | null,
		season: Season,
		narrow: boolean
	) {
		const dt = Math.min(delta, 1 / 20);
		const drawn = this.follow(pointer, time);
		const slots = pu.whirls.array as Vector4[];
		this.spins.forEach((spin, i) => {
			const turning = spin === drawn;
			if (turning && spin.power < 0.02 && !spin.petals.length) this.gather(spin, season, narrow, time);
			spin.power += ((turning ? 1 : 0) - spin.power) * (1 - Math.exp(-dt * (turning ? 1.3 : 0.42)));
			if (!turning && spin.power < 0.004) spin.power = spin.round = 0;
			spin.round += spin.way * spin.power * 4.2 * dt;
			slots[i].set(spin.x, spin.z, spin.way * spin.power, spin.round);
			if (spin.petals.length) this.carry(spin, dt, time);
		});
		this.write();
	}

	/** The one the pointer turns, going round and round now ; the first time, one begun there */
	private follow(pointer: { x: number; z: number } | null, time: number) {
		const { points } = this;
		if (!pointer) points.length = 0;
		while (points.length && time - points[0].at > KEPT) points.shift();
		const last = points[points.length - 1];
		if (pointer && (!last || Math.hypot(pointer.x - last.x, pointer.z - last.z) > STEP)) {
			const heading = last ? Math.atan2(pointer.z - last.z, pointer.x - last.x) : 0;
			const turn = points.length > 1 ? wrapAngle(heading - last.heading) : 0;
			// (a sharp turn back is no circle)
			points.push({
				x: pointer.x,
				z: pointer.z,
				at: time,
				heading,
				turn: Math.abs(turn) < 1.7 ? turn : -Math.sign(this.sum()) * 3
			});
		}
		if (points.length < 12) return null;
		const recent = this.sum(time - 0.6) / 0.6;
		if (Math.abs(recent) < FAST) return null;
		// (its last whole turn : its middle, how wide)
		let [round, from] = [0, points.length];
		while (from > 0 && Math.abs(round) < TAU) round += points[--from].turn;
		if (Math.abs(round) < TAU || Math.sign(recent) !== Math.sign(round)) return null;
		const loop = points.slice(from);
		const x = loop.reduce((sum, point) => sum + point.x, 0) / loop.length;
		const z = loop.reduce((sum, point) => sum + point.z, 0) / loop.length;
		const wide = loop.reduce((sum, point) => sum + Math.hypot(point.x - x, point.z - z), 0) / loop.length;
		if (wide < WIDE[0] || wide > WIDE[1] || iceAt(x, z, pu.iceThreshold.value) > 0.2) return null;

		const way = Math.sign(round);
		const near = this.spins.find(
			(spin) => spin.power > 0 && Math.hypot(spin.home[0] - x, spin.home[1] - z) < APART
		);
		if (near?.way === way) {
			// (it follows the pointer a little, never carried off by it)
			const [ox, oz] = [x - near.home[0], z - near.home[1]];
			const held = Math.min(1, STRAYS / Math.max(Math.hypot(ox, oz), 1e-4));
			near.x += (near.home[0] + ox * held - near.x) * 0.03;
			near.z += (near.home[1] + oz * held - near.z) * 0.03;
			return near;
		}
		// (turning the other way : it stops first)
		if (near && near.power > 0.12) return null;
		// (as many turns, all of them there : none of those drawn elsewhere just before)
		let [turned, i] = [0, points.length];
		while (i > 0 && Math.hypot(points[i - 1].x - x, points[i - 1].z - z) < wide * 2 + 0.05)
			turned += points[--i].turn;
		if (Math.sign(turned) !== way || Math.abs(turned) < TURNS * TAU) return null;
		const free = near ?? this.spins.find(({ power, petals }) => !power && !petals.length);
		if (!free) return null;
		Object.assign(free, { x, z, home: [x, z], way, round: 0 });
		return free;
	}

	private sum(since = -Infinity) {
		return this.points.reduce((sum, { at, turn }) => (at > since ? sum + turn : sum), 0);
	}

	/** Petals, one after the other, each from its own side of it */
	private gather(spin: Spin, season: Season, narrow: boolean, time: number) {
		const colors = COLORS[season];
		if (!colors) return;
		this.colors.from.value.copy(colors[0]);
		this.colors.to.value.copy(colors[1]);
		const count = PETALS[narrow ? 0 : 1];
		const first = Math.random() * TAU;
		for (let i = 0; i < count; i++) {
			// (the golden angle : the next one never beside the last)
			const angle = first + i * 2.39996 + between(-0.3, 0.3);
			const far = between(0.2, 0.5);
			const x = spin.x + Math.cos(angle) * far;
			const z = spin.z + Math.sin(angle) * far;
			if (iceAt(x, z, pu.iceThreshold.value) > 0.2) continue;
			spin.petals.push({
				x,
				z,
				vx: 0,
				vz: 0,
				angle: Math.random() * TAU,
				spin: 0,
				long: between(...LONG),
				born: time + (i + Math.random()) * (COME / count),
				grown: 0,
				seed: Math.random()
			});
		}
	}

	private carry(spin: Spin, dt: number, time: number) {
		const { petals, power, way } = spin;
		for (const petal of petals) {
			// (still to come)
			if (time < petal.born) continue;
			const dx = petal.x - spin.x;
			const dz = petal.z - spin.z;
			const far = Math.max(Math.hypot(dx, dz), 1e-3);
			const pace = whirlPace(far, power) * way;
			// (round it, and slowly in, each to its own ring, never quite to its heart)
			const inward = -(far - 0.05 - petal.seed * 0.24) * 0.5 * power;
			const hold = 1 - Math.exp(-dt * (0.5 + power * 2.6));
			petal.vx += ((-dz / far) * pace + (dx / far) * inward - petal.vx) * hold;
			petal.vz += ((dx / far) * pace + (dz / far) * inward - petal.vz) * hold;
			for (const other of petals) {
				if (other === petal || time < other.born) continue;
				const [ax, az] = [petal.x - other.x, petal.z - other.z];
				const apart = Math.hypot(ax, az);
				// (never one on another, and loosely spread : no raft of them)
				const room = (petal.long + other.long) * 0.52;
				if (apart > room * 3 || apart < 1e-5) continue;
				const push = (Math.max(0, 1 - apart / room) * 3 + (1 - apart / (room * 3)) * 0.22) * dt;
				petal.vx += (ax / apart) * push;
				petal.vz += (az / apart) * push;
			}
			petal.x += petal.vx * dt;
			petal.z += petal.vz * dt;
			petal.spin +=
				((pace / far) * 0.8 + way * power * (petal.seed - 0.3) - petal.spin) * (1 - Math.exp(-dt * 1.6));
			petal.angle -= petal.spin * dt;
			// (come up as it begins, gone under once the water is still again, each in its own time)
			const kept = power > 0.05 + petal.seed * 0.2;
			petal.grown += ((kept ? 1 : 0) - petal.grown) * (1 - Math.exp(-dt * (kept ? 2 : 0.9)));
		}
		// (it died away before they had all come : the others never do)
		const dies = power < spin.was;
		spin.was = power;
		spin.petals = petals.filter(
			({ grown, born }) => grown > 0.02 || (dies && power < 0.3 ? false : time < born + 1)
		);
	}

	private write() {
		let count = 0;
		for (const { petals } of this.spins)
			for (const { x, z, long, angle, seed, grown } of petals) {
				this.at.setXYZW(count, x, z, long * grown, angle);
				this.own.setXYZW(count, seed, grown, 0, 0);
				count++;
			}
		if (!count && !this.geometry.instanceCount) return;
		this.geometry.instanceCount = count;
		this.at.needsUpdate = this.own.needsUpdate = true;
	}

	private material(maps: PondMaps) {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const at = attribute('petalAt', 'vec4') as Vec4;
		const own = attribute('petalOwn', 'vec4') as Vec4;
		const p = positionGeometry as unknown as Vec3;
		const [c, s] = [cos(at.w), sin(at.w)];
		const turned = (v: Vec3) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s))) as Vec3;
		material.positionNode = turned(p)
			.mul(at.z)
			.add(vec3(at.x, float(0.0022).sub(float(1).sub(own.y).mul(0.004)), at.y));
		const vRest = varying(p) as Vec3;
		const vNormal = varying(turned(vec3(p.x.mul(-0.9), 1, p.z.add(0.1).mul(-0.48)) as Vec3)) as Vec3;
		const vSeed = varying(own.x) as Float;
		material.fragmentNode = Fn(() => {
			// (deeper at its foot, paler to its tip, faint veins along it)
			const up = vRest.z.add(0.5);
			const veins = sin(vRest.x.div(up.mul(0.5).add(0.3)).mul(46))
				.mul(0.035)
				.add(1);
			const petal = mix(
				this.colors.from,
				this.colors.to,
				smoothstep(-0.1, 0.9, up.add(vSeed.sub(0.5).mul(0.7)))
			).mul(veins);
			return vec4(overWater(maps, petal.mul(0.8) as Vec3, normalize(vNormal) as Vec3, float(0.5) as Float), 1);
		})();
		return material;
	}

	public dispose() {
		this.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}
