import { Discard, Fn, dot, positionLocal, texture, uniform, vec3, vec4 } from 'three/tsl';
import {
	AddEquation,
	BufferGeometry,
	CanvasTexture,
	CustomBlending,
	DoubleSide,
	Float32BufferAttribute,
	LinearFilter,
	MathUtils,
	Matrix4,
	Mesh,
	NodeMaterial,
	OneFactor,
	OneMinusSrcAlphaFactor,
	SRGBColorSpace,
	SrcAlphaFactor,
	Vector3,
	ZeroFactor
} from 'three/webgpu';

import { OCCLUSION } from '../config';
import { lawnWriting } from '../lawnWriting';
import { lawnWords, u, viewDistance } from '../shared';

const _from = new Vector3();
const _to = new Vector3();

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
	private readonly materials: NodeMaterial[];
	private readonly geometry = new BufferGeometry();
	private canvas: HTMLCanvasElement | null = null;
	private written: CanvasTexture | null = null;
	private readonly placeholder = new CanvasTexture(blank());
	private version = -1;
	/** From the screen back to the ground (each frame's `x`, `z` added) */
	private readonly back = new Matrix4();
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
		// (the lawn's distance to the eye, kept in its alpha, left as it is : taken for things held against the lens, the
		// letters came out blurred, a halo round them)
		material.blendSrcAlpha = ZeroFactor;
		material.blendDstAlpha = OneFactor;
		const seen = vec4(this.map);
		material.colorNode = seen.rgb;
		material.opacityNode = seen.a;
		this.mesh = new Mesh(this.geometry, material);
		this.mesh.frustumCulled = false;
		this.mesh.name = 'Writing';
		this.mesh.renderOrder = 1.05;
		this.mesh.visible = false;

		// (then its letters alone, their distance : flat, and as the flowers' put `aside`. Left the blades' under them, each
		// blade's own shade showed through the letters)
		const flat = new NodeMaterial();
		flat.side = DoubleSide;
		flat.depthTest = flat.depthWrite = flat.transparent = false;
		flat.blending = CustomBlending;
		flat.blendEquation = flat.blendEquationAlpha = AddEquation;
		flat.blendSrc = ZeroFactor;
		flat.blendDst = OneFactor;
		flat.blendSrcAlpha = OneFactor;
		flat.blendDstAlpha = ZeroFactor;
		flat.fragmentNode = Fn(() => {
			// (their shadow is dark : only what is pale, and there, is a letter)
			Discard(
				dot(seen.rgb, vec3(1 / 3))
					.mul(seen.a)
					.lessThan(0.4)
			);
			return vec4(0, 0, 0, viewDistance().add(OCCLUSION.aside));
		})();
		const letters = new Mesh(this.geometry, flat);
		letters.frustumCulled = false;
		letters.name = 'WritingDepth';
		letters.renderOrder = this.mesh.renderOrder + 0.01;
		this.mesh.add(letters);
		this.materials = [material, flat];
	}

	/** The first screen's corners on the ground (from its top left, clockwise), and the camera then */
	public lay(corners: readonly Vector3[], viewProjection: Matrix4) {
		const position = this.geometry.getAttribute('position');
		corners.forEach(({ x, y, z }, index) => position.setXYZ(index, x, y, z));
		position.needsUpdate = true;
		this.view.value.copy(viewProjection);
		this.back.copy(viewProjection).invert();
	}

	/** A point of the canvas (shares of it, from its top left) on the ground under the first screen */
	private groundAt(across: number, down: number) {
		const [x, y] = [across * 2 - 1, 1 - down * 2];
		_from.set(x, y, 0).applyMatrix4(this.back);
		_to.set(x, y, 1).applyMatrix4(this.back);
		return _from.lerp(_to, _from.y / (_from.y - _to.y));
	}

	/** The snow thinner under the words, little by little as they come or go */
	private bare(delta: number, there: boolean) {
		if (there)
			lawnWords.forEach(({ value: at }, i) => {
				const word = lawnWriting.words[i];
				if (!word) {
					at.set(0, -1000, 1, 1);
					return;
				}
				// (its letters stand a little lower than their own box)
				const [left, box, width, height] = word;
				const top = box + height * 0.22;
				const { x, z } = this.groundAt(left, top + height / 2);
				const right = this.groundAt(left + width, top + height / 2).x;
				const [far, near] = [top, top + height].map((down) => this.groundAt(left + width / 2, down).z);
				const { x: startX, z: startZ } = this.mesh.position;
				at.set((x + right) / 2 + startX, z + startZ, (right - x) * 0.62, (near - far) * 0.72);
			});
		u.wordsBare.value = MathUtils.damp(u.wordsBare.value, there ? 1 : 0, 2.4, delta);
		if (!there && u.wordsBare.value < 0.002) u.wordsBare.value = 0;
	}

	/** Each frame : where the first screen lies (`x`, `z`), and whether there is a lawn path to write on */
	public update(delta: number, x: number, z: number, free: boolean) {
		const { canvas, version } = lawnWriting;
		this.mesh.visible = free && !!canvas;
		if (canvas) this.mesh.position.set(x, 0, z);
		this.bare(delta, this.mesh.visible && lawnWriting.words.length > 0);
		if (!canvas) return;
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
		this.materials.forEach((material) => material.dispose());
		this.written?.dispose();
		this.placeholder.dispose();
	}
}
