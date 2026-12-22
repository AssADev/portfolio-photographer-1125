import { Fn, If, Discard, attribute, cos, normalize, positionGeometry, sin, varying, vec3, vec4 } from 'three/tsl';
import { InstancedBufferAttribute, Mesh, NodeMaterial } from 'three/webgpu';

import { createEgg, eggNormal, eggPaint } from '../garden/eggs';
import type { Float, Vec3, Vec4 } from '../garden/shared';
import { casterMaterial } from './Shadows';
import { overWater } from './life/light';
import type { PondMaps } from './water';

type Pad = [x: number, z: number, size: number, y: number, cup: number];

const MOST = 90;
/** One pad in so many carries one, if it is this wide (m) at least ; an egg's half width (m) */
const EVERY = 3;
const WIDE = 0.075;
const EGG = 0.019;

/** At Easter, a few painted eggs, each lying on a lily pad */
export class PadEggs {
	public readonly mesh: Mesh;
	public readonly caster: NodeMaterial;
	private readonly at = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
	private readonly lie = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
	private pads: Pad[] | null = null;
	private readonly geometry = createEgg();

	constructor(maps: PondMaps) {
		const { geometry } = this;
		geometry.setAttribute('eggAt', this.at);
		geometry.setAttribute('eggLie', this.lie);
		geometry.instanceCount = 0;
		const at = attribute('eggAt', 'vec4') as Vec4;
		const lie = attribute('eggLie', 'vec4') as Vec4;
		const p = positionGeometry as unknown as Vec3;
		// (laid on its side, turned its own way)
		const turned = (v: Vec3) => {
			const [c, s] = [cos(lie.y), sin(lie.y)];
			const down = vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c)));
			const [d, r] = [cos(lie.x), sin(lie.x)];
			return vec3(down.x.mul(d).add(down.z.mul(r)), down.y, down.z.mul(d).sub(down.x.mul(r))) as Vec3;
		};
		const placed = at.xyz.add(turned(p).mul(at.w)) as Vec3;
		const material = new NodeMaterial();
		material.positionNode = placed;
		const vRest = varying(p) as Vec3;
		const vNormal = varying(turned(eggNormal(p))) as Vec3;
		const vSeed = varying(lie.z) as Float;
		material.fragmentNode = Fn(() => vec4(overWater(maps, eggPaint(vRest, vSeed).mul(0.8) as Vec3, normalize(vNormal) as Vec3, 0.7 as unknown as Float), 1))();
		this.mesh = new Mesh(geometry, material);
		this.mesh.name = 'PadEggs';
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 2;
		this.caster = casterMaterial(placed, () => {
			If(at.w.lessThan(1e-5), () => {
				Discard();
			});
		});
	}

	/** On the pads there now, laid anew as the season changes them */
	public update(_delta: number, pads: Pad[]) {
		if (pads === this.pads) return;
		this.pads = pads;
		const chosen = pads.filter(([, , size]) => size > WIDE).filter((_, i) => i % EVERY === 1).slice(0, MOST);
		chosen.forEach(([x, z, , y], i) => {
			const size = EGG * (0.9 + Math.random() * 0.25);
			this.at.setXYZW(i, x + (Math.random() - 0.5) * 0.02, y + size * 0.92, z + (Math.random() - 0.5) * 0.02, size);
			this.lie.setXYZW(i, Math.random() * Math.PI * 2, 1.25 + Math.random() * 0.25, (i * 0.37 + Math.random() * 0.2) % 1, 0);
		});
		this.at.needsUpdate = this.lie.needsUpdate = true;
		this.geometry.instanceCount = chosen.length;
	}

	public dispose() {
		this.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
		this.caster.dispose();
	}
}
