import { Fn, attribute, cameraPosition, float, length, normalize, pow, saturate, smoothstep, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import {
	AddEquation,
	BufferAttribute,
	BufferGeometry,
	CustomBlending,
	DoubleSide,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	Mesh,
	NodeMaterial,
	OneFactor,
	ZeroFactor
} from 'three/webgpu';

import type { Vec2, Vec3 } from './shared';

/** Points of light facing the eye, each where it is set, as bright (0 : none) ; `size` : their halo's (units) */
export class Glows {
	public readonly mesh: Mesh<BufferGeometry, NodeMaterial>;
	private readonly data: Float32Array;
	private readonly attribute: InstancedBufferAttribute;
	public readonly size = uniform(1);

	/** `heart` : how bright its middle is, `core` how wide (shares of its halo) */
	constructor(count: number, size: number, colour: [number, number, number], heart: number, core = 0.075) {
		this.data = new Float32Array(count * 4);
		this.attribute = new InstancedBufferAttribute(this.data, 4);
		this.size.value = size;
		const geometry = new InstancedBufferGeometry();
		geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
		geometry.setAttribute('cornerX', new BufferAttribute(new Float32Array([-1, 1, 1, -1]), 1));
		geometry.setAttribute('cornerY', new BufferAttribute(new Float32Array([-1, -1, 1, 1]), 1));
		geometry.setIndex([0, 1, 2, 0, 2, 3]);
		geometry.setAttribute('glow', this.attribute);
		geometry.instanceCount = count;
		const material = new NodeMaterial();
		material.transparent = true;
		material.depthWrite = false;
		material.depthTest = false;
		// (added over what is there, whose alpha stays as it is : in the garden, how far it lies from the eye)
		material.blending = CustomBlending;
		material.blendEquation = AddEquation;
		material.blendSrc = OneFactor;
		material.blendDst = OneFactor;
		material.blendSrcAlpha = ZeroFactor;
		material.blendDstAlpha = OneFactor;
		material.side = DoubleSide;
		const corner = vec2(attribute('cornerX', 'float'), attribute('cornerY', 'float')) as Vec2;
		const glow = attribute('glow', 'vec4');
		const toEye = normalize(cameraPosition.sub(glow.xyz));
		const right = normalize(vec3(toEye.z, 0, toEye.x.negate()));
		const up = normalize(vec3(0, 1, 0).sub(toEye.mul(toEye.y)));
		material.positionNode = glow.xyz
			.add(right.mul(corner.x.mul(this.size)))
			.add(up.mul(corner.y.mul(this.size))) as Vec3;
		const vCorner = varying(corner) as Vec2;
		const vBright = varying(glow.w);
		material.fragmentNode = Fn(() => {
			const r = length(vCorner);
			const light = pow(saturate(float(1).sub(r)), 4).mul(0.35).add(smoothstep(core, core * 0.13, r).mul(heart));
			return vec4(vec3(...colour).mul(light.mul(vBright)), 1);
		})();
		this.mesh = new Mesh(geometry, material);
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 7;
		this.mesh.name = 'Glows';
	}

	public set(index: number, x: number, y: number, z: number, bright: number) {
		this.data.set([x, y, z, bright], index * 4);
		this.attribute.needsUpdate = true;
	}

	public dispose() {
		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
	}
}
