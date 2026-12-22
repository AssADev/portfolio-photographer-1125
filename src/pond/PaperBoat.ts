import {
	Fn,
	abs,
	attribute,
	cameraPosition,
	dot,
	float,
	fract,
	fwidth,
	min,
	mix,
	modelWorldMatrix,
	normalize,
	positionWorld,
	smoothstep,
	step,
	texture,
	varying,
	vec3,
	vec4
} from 'three/tsl';
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, NodeMaterial } from 'three/webgpu';

import { between } from '#utils/math.ts';
import { asked } from '#utils/secrets.ts';

import type { Float, Vec2, Vec3 } from '../garden/shared';
import { casterMaterial } from './Shadows';
import type { Surroundings } from './life/common';
import { overWater } from './life/light';
import type { PondMaps } from './water';

/** How long before the first, between two (s) */
const LIFE = { first: [22, 50], next: [120, 240] } as const;
/** Its length is about a quarter of a metre at 1 ; how fast it drifts (m/s) */
const SIZE = 0.92;
const DRIFT = 0.052;
/** How far off the pointer, a leaf, an animal push it (m) */
const REACH = { pointer: 0.34, leaf: 0.075 } as const;

type Corner = [x: number, y: number, z: number];

/** Its folds, half a sheet on each side : its bow and its stern raised, its sail the fold in its middle (m) */
const BOW: Corner = [0, 0.062, 0.128];
const STERN: Corner = [0, 0.058, -0.128];
const KEEL: [Corner, Corner] = [
	[0, -0.012, 0.074],
	[0, -0.012, -0.074]
];
const SAIL: Corner = [0, 0.112, 0];

function fold() {
	const position: number[] = [];
	const normal: number[] = [];
	/** How far from each of the triangle's sides (m), a side that is no fold far off ; where on the sheet (m) */
	const sides: number[] = [];
	const sheet: number[] = [];
	const inside: number[] = [];
	const face = (corners: [Corner, Corner, Corner], folds: [boolean, boolean, boolean], within: number) => {
		const [a, b, c] = corners;
		const u = b.map((v, i) => v - a[i]);
		const v = c.map((w, i) => w - a[i]);
		const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
		const area = Math.hypot(...n);
		corners.forEach((corner, i) => {
			position.push(...corner);
			normal.push(...n.map((value) => value / area));
			// (`folds[i]` : the side facing that corner)
			for (let k = 0; k < 3; k++) {
				const [p, q] = [corners[(k + 1) % 3], corners[(k + 2) % 3]];
				const high = area / Math.hypot(...p.map((value, axis) => value - q[axis]));
				sides.push((k === i ? high : 0) + (folds[k] ? 0 : 1));
			}
			sheet.push(corner[2], corner[1] * 1.1 + Math.abs(corner[0]) * 0.8);
			inside.push(within);
		});
	};
	for (const side of [1, -1]) {
		const rim: Corner = [side * 0.056, 0.036, 0];
		const bilge: Corner = [side * 0.029, -0.012, 0];
		// (outside : from the water up to its rim)
		face([bilge, KEEL[0], BOW], [false, false, false], 0);
		face([bilge, BOW, rim], [true, false, false], 0);
		face([bilge, rim, STERN], [true, false, false], 0);
		face([bilge, STERN, KEEL[1]], [false, false, false], 0);
		// (inside : down to the foot of its sail)
		const foot: Corner = [side * 0.024, 0.006, 0];
		const [fore, aft]: Corner[] = [
			[0, 0.008, 0.07],
			[0, 0.008, -0.07]
		];
		face([foot, rim, BOW], [true, false, false], 1);
		face([foot, BOW, fore], [false, true, true], 1);
		face([foot, STERN, rim], [true, false, false], 1);
		face([foot, aft, STERN], [false, true, true], 1);
		// (its sail : two slopes, a crease down their middle)
		face([foot, fore, SAIL], [true, true, true], 0.35);
		face([foot, SAIL, aft], [true, true, true], 0.35);
	}
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
	geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
	geometry.setAttribute('foldSides', new BufferAttribute(new Float32Array(sides), 3));
	geometry.setAttribute('foldSheet', new BufferAttribute(new Float32Array(sheet), 2));
	geometry.setAttribute('foldInside', new BufferAttribute(new Float32Array(inside), 1));
	return geometry;
}

/**
 * Now and then, a boat folded from a page of a school notebook, drifting from one side of the screen to the other, rocked
 * by the water. The pointer's wash pushes it, it turns, it goes on its way.
 */
export class PaperBoat {
	public readonly mesh: Mesh;
	public readonly caster = casterMaterial();
	private wait = asked('boat') ? 5 : between(...LIFE.first);
	private sails = false;
	private x = 0;
	private z = 0;
	private vx = 0;
	private vz = 0;
	private heading = 0;
	private spin = 0;
	/** Which way it is bound (1 : right) ; how rough the water is under it (0..1) */
	private bound = 1;
	private rough = 0;
	private wake = 0;
	private age = 0;
	private readonly before = { x: 0, z: 0, there: false };

	constructor(maps: PondMaps) {
		this.mesh = new Mesh(fold(), this.material(maps));
		this.mesh.name = 'PaperBoat';
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 2;
		this.mesh.visible = false;
		this.mesh.rotation.order = 'YXZ';
		this.mesh.scale.setScalar(SIZE);
	}

	private material(maps: PondMaps) {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const vNormal = varying(modelWorldMatrix.mul(vec4(attribute('normal', 'vec3') as Vec3, 0)).xyz) as Vec3;
		const vSides = varying(attribute('foldSides', 'vec3') as Vec3);
		const vSheet = varying(attribute('foldSheet', 'vec2') as Vec2);
		const vInside = varying(attribute('foldInside', 'float') as Float);
		material.fragmentNode = Fn(() => {
			const toEye = normalize(cameraPosition.sub(positionWorld));
			const flat = normalize(vNormal);
			const facing = flat.mul(step(0, dot(flat, toEye)).mul(2).sub(1));
			// (never quite flat : the sheet was folded by hand)
			const grain = texture(maps.noise, vSheet.mul(4)).rgb.sub(0.5);
			const n = normalize(facing.add(vec3(grain.x, grain.y, grain.z).mul(0.22))) as Vec3;
			const off = min(vSides.x, min(vSides.y, vSides.z));
			const fibre = texture(maps.noise, vSheet.mul(31)).r.sub(0.5);
			const paper = vec3(0.9, 0.875, 0.81).mul(fibre.mul(0.07).add(1)).toVar();
			// (a page's faint blue lines, its red margin)
			const line = (at: Float, wide: number) => {
				const blur = fwidth(at).max(1e-5);
				return smoothstep(blur.add(wide), wide * 0.4, abs(at)) as Float;
			};
			const row = fract(vSheet.y.div(0.0095)).sub(0.5).mul(0.0095) as Float;
			paper.assign(mix(paper, vec3(0.33, 0.5, 0.78), line(row, 0.00045).mul(0.34)));
			paper.assign(mix(paper, vec3(0.85, 0.24, 0.26), line(vSheet.x.sub(0.052) as Float, 0.0005).mul(0.45)));
			// (each fold : its edge catches the light, a thin shade beside it)
			const crease = smoothstep(0.0034, 0.0008, off);
			const edge = smoothstep(0.0012, 0.0002, off);
			paper.mulAssign(float(1).sub(crease.mul(0.12)).add(edge.mul(0.16)));
			// (darker down in it, damp where it touches the water)
			const low = smoothstep(0.045, 0.004, positionWorld.y);
			paper.mulAssign(float(1).sub(low.mul(vInside).mul(0.42)));
			paper.mulAssign(
				mix(vec3(1), vec3(0.72, 0.76, 0.78), smoothstep(0.011, 0.002, positionWorld.y).mul(step(vInside, 0.1)))
			);
			const lit = overWater(maps, paper as unknown as Vec3, n, 0.12 as unknown as Float);
			// (thin : the light comes through it a little)
			return vec4(lit.add(paper.mul(0.05)), 1);
		})();
		return material;
	}

	/** What it is at, for the tests */
	public get census() {
		return { sails: this.sails, x: this.x, z: this.z, heading: this.heading };
	}

	/** Where it is while it sails, for what falls and what sprouts to go around it */
	public get at() {
		return this.sails ? { x: this.x, z: this.z } : null;
	}

	/** On its way, now */
	public launch({ view, flora }: Surroundings) {
		this.bound = Math.random() < 0.5 ? -1 : 1;
		// (the way with the fewest leaves on it)
		let best = Infinity;
		for (let i = 0; i < 9; i++) {
			const [x, z] = view.beyond(-this.bound * (Math.PI / 2) + between(-0.42, 0.42), 0.2);
			let crowded = Math.random();
			for (const [px, pz, size] of flora.pads)
				if (Math.abs(pz - z) < size + 0.08 && Math.abs(px - view.x) < Math.abs(x - view.x)) crowded++;
			if (crowded >= best) continue;
			best = crowded;
			[this.x, this.z] = [x, z];
		}
		this.heading = (this.bound * Math.PI) / 2 + between(-0.2, 0.2);
		[this.vx, this.vz] = [this.bound * DRIFT, 0];
		[this.spin, this.rough, this.age] = [0, 0, 0];
		this.before.there = false;
		this.sails = true;
	}

	/** `others` : those on the water it keeps clear of ; `may` : it may set sail now */
	public update(
		delta: number,
		around: Surroundings,
		others: { x: number; z: number; reach: number }[],
		may: boolean
	) {
		const { mesh, before } = this;
		if (!this.sails) {
			mesh.visible = false;
			if (!may || others.length || (this.wait -= delta) > 0) return;
			this.launch(around);
		}
		const { view, pointer, flora, ripples, time, fears } = around;
		const dt = Math.min(delta, 1 / 20);
		this.age += dt;
		const push = (fx: number, fz: number) => {
			this.vx += fx * dt;
			this.vz += fz * dt;
		};
		// (the wind veers a little ; it comes back to its way)
		const veer = Math.sin(time * 0.17) * 0.3 + Math.sin(time * 0.41 + 2) * 0.14;
		push((this.bound * DRIFT * Math.cos(veer) - this.vx) * 0.55, (DRIFT * Math.sin(veer) - this.vz) * 0.55);

		// (the pointer's wash : the faster it passes, the harder)
		const at = pointer ?? null;
		if (at) {
			const [dx, dz] = [this.x - at.x, this.z - at.z];
			const far = Math.hypot(dx, dz);
			const moved = before.there ? Math.min(2.5, Math.hypot(at.x - before.x, at.z - before.z) / dt) : 0;
			if (far < REACH.pointer && far > 1e-4 && moved > 0.02) {
				const near = (1 - far / REACH.pointer) ** 1.4;
				const hard = near * Math.min(1, moved * 1.1) * 1.25;
				push((dx / far) * hard, (dz / far) * hard);
				const nose = Math.sin(this.heading) * dz - Math.cos(this.heading) * dx;
				this.spin += Math.sign(nose || 1) * hard * 2.2 * dt;
				this.rough = Math.min(1, this.rough + near * moved * 2.4 * dt);
			}
			Object.assign(before, { x: at.x, z: at.z, there: true });
		} else before.there = false;
		for (const { x, z, reach, from } of fears) {
			if (from !== 'pointer' || (at && x === at.x && z === at.z)) continue;
			const far = Math.hypot(this.x - x, this.z - z);
			if (far > reach || far < 1e-4) continue;
			const hard = (1 - far / reach) * 0.5;
			push(((this.x - x) / far) * hard, ((this.z - z) / far) * hard);
			this.rough = Math.min(1, this.rough + dt * 2);
		}
		// (round the leaves, round whoever swims by)
		const round = (x: number, z: number, reach: number, hard: number) => {
			const [dx, dz] = [this.x - x, this.z - z];
			const far = Math.hypot(dx, dz);
			if (far >= reach || far < 1e-4) return;
			const near = (1 - far / reach) * hard;
			// (rather aside than back the way it came)
			push((dx / far) * near * 0.5, (Math.abs(dz) < 0.01 ? 0.7 : dz / far) * near * 1.3);
		};
		for (const [x, z, size] of flora.pads) round(x, z, size + REACH.leaf, 0.5);
		for (const { x, z, reach } of others) round(x, z, reach + 0.2, 0.8);

		const speed = Math.hypot(this.vx, this.vz);
		const most = 0.42;
		if (speed > most) {
			this.vx *= most / speed;
			this.vz *= most / speed;
		}
		this.x += this.vx * dt;
		this.z += this.vz * dt;
		// (its bow comes round to where it goes, slowly)
		const want = Math.atan2(this.vx, this.vz);
		const off = Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading));
		this.spin += (off * 0.5 - this.spin * 1.1) * dt;
		this.heading += this.spin * dt;
		this.rough *= Math.exp(-dt * 0.55);

		// (a faint wake)
		if ((this.wake -= dt) < 0) {
			this.wake = 0.42 - Math.min(0.24, speed);
			ripples.push(
				this.x + Math.sin(this.heading) * 0.06,
				this.z + Math.cos(this.heading) * 0.06,
				0.045,
				-0.0005 - speed * 0.0022
			);
		}

		const sway = 0.045 + this.rough * 0.2;
		mesh.position.set(this.x, Math.sin(time * 1.3) * 0.0016 + Math.sin(time * 2.9) * this.rough * 0.004, this.z);
		mesh.rotation.set(
			Math.sin(time * 1.07 + 1) * sway * 0.6,
			this.heading,
			Math.sin(time * 1.43) * sway + this.spin * 0.1
		);
		mesh.visible = true;
		if (this.age > 6 && view.outside(this.x, this.z, 0.22)) this.moor();
	}

	/** Gone from sight : another, much later */
	public moor() {
		this.sails = false;
		this.mesh.visible = false;
		this.wait = asked('boat') ? 12 : between(...LIFE.next);
	}

	public dispose() {
		this.mesh.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
		this.caster.dispose();
	}
}
