import { Discard, Fn, If, attribute, cameraPosition, cross, exp, float, length, normalize, smoothstep, varying, vec2, vec3, vec4 } from 'three/tsl';
import { BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NodeMaterial } from 'three/webgpu';

import { between } from '#utils/math.ts';
import { asked } from '#utils/secrets.ts';

import type { Vec2, Vec3, Vec4 } from '../../garden/shared';
import { depthAt, iceAt } from '../field';
import { pu } from '../looks';

import type { Surroundings } from './common';
import { veiled } from './light';

const MAX = 14;
/** Before the first string of them, between two (s) ; how many in one, how far apart (s) */
const STRING = { first: [6, 16], next: [13, 34], count: [3, 8], apart: [0.16, 0.55] } as const;
/** How fast they rise (m/s) ; their radius (m) */
const RISE = [0.13, 0.19] as const;
const RADIUS = [0.0019, 0.0042] as const;

type Bubble = { x: number; z: number; depth: number; bed: number; rise: number; radius: number; phase: number };

/** Now and then, a string of bubbles let go by the silt : they wobble up, and each makes its small ring at the face */
export class Bubbles {
	public readonly mesh: Mesh;
	private readonly geometry = new InstancedBufferGeometry();
	private readonly places = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
	private readonly up: Bubble[] = [];
	private wait: number = asked('fry') ? 3 : between(...STRING.first);
	/** The string being let go : where, how many more, when the next (s) */
	private string: { x: number; z: number; left: number; next: number } | null = null;

	constructor() {
		this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
		this.geometry.setAttribute('corner', new BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
		this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
		this.places.setUsage(DynamicDrawUsage);
		this.geometry.setAttribute('bubble', this.places);
		this.geometry.instanceCount = 0;
		this.mesh = new Mesh(this.geometry, this.material());
		this.mesh.frustumCulled = false;
		this.mesh.visible = false;
		this.mesh.name = 'PondBubbles';
		this.mesh.renderOrder = 3;
	}

	/** `may` : new ones may leave the bed */
	public update(delta: number, { view, ripples, threshold, time }: Surroundings, may: boolean) {
		if (may && !this.string && (this.wait -= delta) < 0) {
			const [x, z] = view.somewhere();
			const good = depthAt(x, z) > 0.28 && iceAt(x, z, threshold) < 0.01 && !view.onTitle(x, z);
			// (no good place this time : again in a moment)
			this.wait = good ? (asked('fry') ? 5 : between(...STRING.next)) : 0.5;
			if (good) this.string = { x, z, left: Math.round(between(...STRING.count)), next: 0 };
		}
		const { string, up } = this;
		if (string && (string.next -= delta) < 0) {
			string.next = between(...STRING.apart);
			const bed = depthAt(string.x, string.z) * 0.75;
			if (up.length < MAX)
				up.push({
					x: string.x + between(-0.006, 0.006),
					z: string.z + between(-0.006, 0.006),
					depth: bed,
					bed,
					rise: between(...RISE),
					radius: between(...RADIUS),
					phase: Math.random() * 6
				});
			if (--string.left <= 0) this.string = null;
		}
		if (!up.length && !this.mesh.visible) return;
		for (let i = up.length - 1; i >= 0; i--) {
			const one = up[i];
			// (from the silt it starts slowly)
			one.depth -= one.rise * Math.min(1, 0.25 + (one.bed - one.depth) * 9) * delta;
			if (one.depth > 0.004) continue;
			up.splice(i, 1);
			if (iceAt(one.x, one.z, threshold) < 0.5) ripples.push(...this.at(one, time), 0.012, -0.00042 * (one.radius / RADIUS[1]));
		}
		up.forEach((one, i) => {
			const [x, z] = this.at(one, time);
			// (the less water over it, the larger ; let go by the silt, it swells out of it)
			const born = Math.min(1, (one.bed - one.depth) / 0.02);
			this.places.setXYZW(i, x, one.depth, z, one.radius * born * (1.25 - one.depth * 0.4));
		});
		this.geometry.instanceCount = up.length;
		this.mesh.visible = up.length > 0;
		this.places.needsUpdate = true;
	}

	/** Where it is, wobbling as it goes up */
	private at({ x, z, depth, bed, phase }: Bubble, time: number): [number, number] {
		const loose = Math.min(1, (bed - depth) * 6) * 0.0045;
		return [x + Math.sin(time * 6.5 + phase) * loose, z + Math.cos(time * 5.3 + phase * 1.4) * loose];
	}

	private material() {
		const material = veiled(new NodeMaterial());
		material.depthWrite = false;
		const place = attribute('bubble', 'vec4') as Vec4;
		const corner = attribute('corner', 'vec2') as Vec2;
		const middle = vec3(place.x, place.y.negate(), place.z) as Vec3;
		const toEye = normalize(cameraPosition.sub(middle));
		const right = normalize(cross(vec3(0, 1, 0), toEye));
		const top = cross(toEye, right);
		material.positionNode = middle.add(right.mul(corner.x).add(top.mul(corner.y)).mul(place.w));
		const vCorner = varying(corner);
		const vDepth = varying(place.y);
		material.fragmentNode = Fn(() => {
			const r = length(vCorner);
			If(r.greaterThan(1), () => {
				Discard();
			});
			// (a clear bead of air : its rim bright, the sky a point of light on it)
			const rim = smoothstep(0.45, 0.88, r).mul(smoothstep(1, 0.92, r));
			const spot = smoothstep(0.42, 0.1, length(vCorner.sub(vec2(-0.3, 0.38))));
			const light = pu.skyHorizon.mul(0.75).add(pu.skyZenith.mul(0.45)).add(pu.sunColor.mul(0.2)).add(vec3(0.08, 0.1, 0.15).mul(pu.night));
			const through = exp(pu.absorb.mul(vDepth.mul(1.2)).negate());
			return vec4(light.mul(spot.mul(0.9).add(0.75)).mul(through), float(0.1).add(rim.mul(0.6)).add(spot.mul(0.7)).min(0.92).mul(exp(vDepth.mul(-1.5))));
		})();
		return material;
	}

	public dispose() {
		this.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}
