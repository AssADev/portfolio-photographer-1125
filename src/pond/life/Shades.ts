import { Discard, Fn, If, attribute, cos, exp, float, length, sin, smoothstep, varying, vec3, vec4 } from 'three/tsl';
import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NodeMaterial } from 'three/webgpu';

import type { Vec2, Vec4 } from '../../garden/shared';
import { depthAt, iceAt } from '../field';
import { pu } from '../looks';

const MAX = 56;

/** The creatures' shadows : a soft dark ellipse on the bed under each, sharper the nearer it swims to the bed */
export class Shades {
	public readonly mesh: Mesh;
	private readonly beds = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
	private readonly forms = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
	private readonly geometry = new InstancedBufferGeometry();
	private count = 0;

	constructor() {
		this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
		this.geometry.setAttribute('corner', new BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
		this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
		this.geometry.setAttribute('shadeBed', this.beds);
		this.geometry.setAttribute('shadeForm', this.forms);
		this.geometry.instanceCount = 0;
		const material = this.material();
		material.transparent = true;
		material.depthWrite = false;
		this.mesh = new Mesh(this.geometry, material);
		this.mesh.frustumCulled = false;
		this.mesh.name = 'PondShades';
		this.mesh.renderOrder = 1;
	}

	public begin() {
		this.count = 0;
	}

	/** One at (x, z), `depth` (m) down, its half length and half width (m) : laid where the sun through the water puts it */
	public lay(x: number, z: number, depth: number, heading: number, long: number, wide: number, threshold: number) {
		// (gone down past the light : its shadow lost with it)
		const firm = Math.max(0, 1 - depth / 1.5);
		// (nothing under the ice : its snow lets no sun through)
		if (this.count >= MAX || iceAt(x, z, threshold) > 0.5) return;
		const sun = pu.sunDirection.value;
		const sunY = Math.max(sun.y, 0.2);
		const below = Math.max(depthAt(x, z) - depth, 0);
		const sx = x - (sun.x / 1.333 / sunY) * below;
		const sz = z - (sun.z / 1.333 / sunY) * below;
		this.beds.setXYZW(this.count, sx, depthAt(sx, sz), sz, below);
		this.forms.setXYZW(this.count, heading, long, wide, firm);
		this.count++;
	}

	public end() {
		this.geometry.instanceCount = this.count;
		this.mesh.visible = this.count > 0;
		this.beds.needsUpdate = true;
		this.forms.needsUpdate = true;
	}

	private material() {
		const material = new NodeMaterial();
		const corner = attribute('corner', 'vec2') as Vec2;
		const bed = attribute('shadeBed', 'vec4') as Vec4;
		const form = attribute('shadeForm', 'vec4') as Vec4;
		const forward = vec3(sin(form.x), 0, cos(form.x));
		const right = vec3(cos(form.x), 0, sin(form.x).negate());
		const spread = bed.w.mul(0.25).add(0.02);
		material.positionNode = vec3(bed.x, bed.y.mul(-0.75).add(0.002), bed.z)
			.add(right.mul(corner.x.mul(spread.add(form.z))))
			.add(forward.mul(corner.y.mul(spread.add(form.y))));
		const vCorner = varying(corner);
		const vSoft = varying(spread);
		const vDepth = varying(bed.y);
		// (a small one far above the bed : its shadow all but gone, spread thin)
		const vFirm = varying(form.z.div(form.z.add(spread.mul(0.5))).mul(form.w));
		material.fragmentNode = Fn(() => {
			const r = length(vCorner);
			const dark = smoothstep(1, float(0.2), r).mul(float(0.3).div(vSoft.mul(6).add(1))).mul(vFirm).mul(exp(vDepth.mul(-1.4)));
			If(dark.lessThan(0.005), () => {
				Discard();
			});
			return vec4(vec3(0), dark);
		})();
		return material;
	}

	public dispose() {
		this.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}
