import { positionLocal, texture, uniform, vec4 } from 'three/tsl';
import {
	AddEquation,
	BufferGeometry,
	CanvasTexture,
	CustomBlending,
	DoubleSide,
	Float32BufferAttribute,
	LinearFilter,
	Matrix4,
	Mesh,
	NodeMaterial,
	OneFactor,
	OneMinusSrcAlphaFactor,
	SRGBColorSpace,
	SrcAlphaFactor,
	type Vector3
} from 'three/webgpu';

import { lawnWriting } from '../lawnWriting';

/** (nothing written yet : a shader made with it samples as the writing will) */
const blank = () => {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 1;
	// (without its context, there is nothing to send to the GPU, which warns)
	canvas.getContext('2d');
	return canvas;
};

/**
 * What the page writes on the first screen's lawn (`lawnWriting`) : laid on the ground under that screen's corners,
 * each of its points read where it showed on the screen then (exact, whatever the camera's tilt). Drawn with the lawn,
 * after its blades and its snow, before the leaves and the flowers : they lie over it
 */
export class Writing {
	public readonly mesh: Mesh;
	/** The camera's at rest on the first screen : where on it each point of the ground showed */
	private readonly view = uniform(new Matrix4());
	private readonly map;
	private readonly geometry = new BufferGeometry();
	private canvas: HTMLCanvasElement | null = null;
	private written: CanvasTexture | null = null;
	private readonly placeholder = new CanvasTexture(blank());
	private version = -1;
	/** (the size its texture was made with : the canvas is its image, its own size changes with it) */
	private size = '';

	constructor() {
		this.geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(12), 3));
		this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
		const clip = this.view.mul(vec4(positionLocal, 1));
		const uv = clip.xy.div(clip.w).mul(0.5).add(0.5);
		this.placeholder.colorSpace = SRGBColorSpace;
		this.map = texture(this.placeholder, uv);
		const material = new NodeMaterial();
		material.side = DoubleSide;
		material.depthTest = false;
		material.depthWrite = false;
		// (blended, though drawn with the lawn, not after everything as see-through things are)
		material.transparent = false;
		material.blending = CustomBlending;
		material.blendEquation = AddEquation;
		material.blendSrc = SrcAlphaFactor;
		material.blendDst = OneMinusSrcAlphaFactor;
		material.blendEquationAlpha = AddEquation;
		material.blendSrcAlpha = OneFactor;
		material.blendDstAlpha = OneMinusSrcAlphaFactor;
		const seen = vec4(this.map);
		material.colorNode = seen.rgb;
		material.opacityNode = seen.a;
		this.mesh = new Mesh(this.geometry, material);
		this.mesh.frustumCulled = false;
		this.mesh.name = 'Writing';
		this.mesh.renderOrder = 1.05;
		this.mesh.visible = false;
	}

	/** The first screen's corners on the ground (from its top left, clockwise), and the camera then */
	public lay(corners: readonly Vector3[], viewProjection: Matrix4) {
		const position = this.geometry.getAttribute('position');
		corners.forEach(({ x, y, z }, index) => position.setXYZ(index, x, y, z));
		position.needsUpdate = true;
		this.view.value.copy(viewProjection);
	}

	/** Each frame : where the first screen lies (`x`, `z`), and whether there is a lawn path to write on */
	public update(x: number, z: number, free: boolean) {
		const { canvas, version } = lawnWriting;
		this.mesh.visible = free && !!canvas;
		if (!canvas) return;
		this.mesh.position.set(x, 0, z);
		const size = `${canvas.width}×${canvas.height}`;
		if (canvas !== this.canvas || size !== this.size) {
			this.size = size;
			this.written?.dispose();
			this.canvas = canvas;
			// (a texture keeps the size it was made with : a new one for each)
			this.written = new CanvasTexture(canvas);
			this.written.colorSpace = SRGBColorSpace;
			this.written.generateMipmaps = false;
			this.written.minFilter = LinearFilter;
			this.map.value = this.written;
			this.version = version;
			return;
		}
		if (version === this.version) return;
		this.version = version;
		this.written!.needsUpdate = true;
	}

	public dispose() {
		this.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
		this.written?.dispose();
		this.placeholder.dispose();
	}
}
