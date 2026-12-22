import { Fn, attribute, float, fract, mix, normalize, positionGeometry, sin, smoothstep, varying, vec3, vec4 } from 'three/tsl';
import { IcosahedronGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NodeMaterial } from 'three/webgpu';

import { between } from '#utils/math.ts';

import type { Float, Vec3, Vec4 } from '../../garden/shared';
import type { Ripples } from '../Ripples';
import type { PondMaps } from '../water';

import { overWater } from './light';

const MAX = 110;
/** Let go from this high (m), falling this fast (m/s²) ; soaked, it goes down after so long (s) */
const HIGH = 0.2;
const FALL = 7;
const SOAKS = [14, 24] as const;
/** Thrown, it glides on a little (m/s), held back by the water (1/s) ; then it only drifts, off the ones by it (m) */
const GLIDE = [0.03, 0.12] as const;
const DRAG = 1.5;
const APART = 0.013;

export type Crumb = { x: number; z: number; y: number; vx: number; vz: number; vy: number; size: number; seed: number; soaks: number; eaten: boolean };

/** Fish food, thrown by the pinch : small round grains, which fall, float a while and drift apart, are eaten, else go down */
export class Crumbs {
	public readonly mesh: Mesh;
	/** Those afloat, for the fish */
	public afloat: Crumb[] = [];
	private crumbs: Crumb[] = [];
	private readonly geometry = new InstancedBufferGeometry();
	private readonly at = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
	private readonly own = new InstancedBufferAttribute(new Float32Array(MAX), 1);

	constructor(maps: PondMaps) {
		const ball = new IcosahedronGeometry(1, 2);
		this.geometry.setAttribute('position', ball.getAttribute('position'));
		this.geometry.setAttribute('crumbAt', this.at);
		this.geometry.setAttribute('crumbOwn', this.own);
		this.geometry.instanceCount = 0;
		this.mesh = new Mesh(this.geometry, this.material(maps));
		this.mesh.name = 'Crumbs';
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 2;
	}

	public get size() {
		return this.crumbs.length;
	}

	/** One, thrown from (fromX, fromZ) */
	public drop(x: number, z: number, fromX: number, fromZ: number) {
		if (this.crumbs.length >= MAX) return;
		const far = Math.hypot(x - fromX, z - fromZ) || 1;
		const glide = between(...GLIDE);
		const [vx, vz] = [((x - fromX) / far) * glide, ((z - fromZ) / far) * glide];
		this.crumbs.push({ x, z, y: HIGH * between(0.6, 1.4), vx, vz, vy: 0, size: between(0.0024, 0.0038), seed: Math.random(), soaks: between(...SOAKS), eaten: false });
	}

	public update(delta: number, time: number, ripples: Ripples) {
		if (!this.crumbs.length) {
			if (this.geometry.instanceCount) this.geometry.instanceCount = 0;
			return;
		}
		const dt = Math.min(delta, 1 / 20);
		for (const crumb of this.crumbs) {
			if (crumb.y > 0) {
				crumb.vy -= FALL * dt;
				crumb.y += crumb.vy * dt;
				if (crumb.y > 0) continue;
				[crumb.y, crumb.vy] = [0, 0];
				ripples.push(crumb.x, crumb.z, 0.012, -0.0005);
				continue;
			}
			crumb.soaks -= dt;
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
			crumb.x += (crumb.vx + Math.sin(time * 0.31 + crumb.seed * 9) * 0.0022) * dt;
			crumb.z += (crumb.vz + Math.cos(time * 0.27 + crumb.seed * 13) * 0.0022) * dt;
			if (crumb.eaten || crumb.soaks < 0) crumb.y -= dt * (crumb.eaten ? 0.12 : 0.006);
		}
		this.crumbs = this.crumbs.filter(({ y, size }) => y > -size * 1.5);
		this.afloat = this.crumbs.filter(({ y, soaks, eaten }) => y === 0 && soaks > 0 && !eaten);
		this.crumbs.forEach(({ x, y, z, size, seed }, i) => {
			const bob = y === 0 ? Math.sin(time * 1.9 + seed * 40) * 0.0004 : 0;
			this.at.setXYZW(i, x, y + size * 0.1 + bob, z, size);
			this.own.setX(i, seed);
		});
		this.geometry.instanceCount = this.crumbs.length;
		this.at.needsUpdate = this.own.needsUpdate = true;
	}

	public clear() {
		this.crumbs = [];
		this.afloat = [];
	}

	private material(maps: PondMaps) {
		const material = new NodeMaterial();
		const at = attribute('crumbAt', 'vec4') as Vec4;
		const seed = attribute('crumbOwn', 'float') as Float;
		const p = positionGeometry as unknown as Vec3;
		// (round, no two quite alike)
		const s = seed.mul(60);
		const torn = sin(p.x.mul(3.1).add(s))
			.add(sin(p.y.mul(4.3).add(s.mul(1.7))))
			.add(sin(p.z.mul(3.7).sub(s.mul(0.6))))
			.mul(0.05)
			.add(1);
		material.positionNode = p.mul(torn).mul(vec3(1.06, 0.86, 1)).mul(at.w).add(at.xyz);
		const vNormal = varying(p) as Vec3;
		const vSeed = varying(seed) as Float;
		const vTorn = varying(torn) as Float;
		material.fragmentNode = Fn(() => {
			// (baked : golden, some darker, some redder ; wet, each a small light on it)
			const n = normalize(vNormal);
			const baked = mix(vec3(0.36, 0.17, 0.05), vec3(0.66, 0.4, 0.13), vSeed);
			const grain = mix(baked, vec3(0.46, 0.15, 0.06), smoothstep(0.72, 0.9, fract(vSeed.mul(7.3))).mul(0.6)).mul(vTorn);
			// (darker where it meets the water)
			return vec4(overWater(maps, grain.mul(smoothstep(-0.3, 0.75, n.y).mul(0.6).add(0.4)) as Vec3, n as Vec3, float(0.22) as Float), 1);
		})();
		return material;
	}

	public dispose() {
		this.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}
