import { type Camera, HalfFloatType, Mesh, RenderTarget, Scene } from 'three/webgpu';

import type { Renderer } from '../garden/Renderer';

import { createDepthsMaterial, type PondMaps } from './water';
import type { Ripples } from './Ripples';

/** Their share of the pond's own resolution : a quarter of its pixels, all of it soft */
const SHARE = 0.5;

/**
 * What the water's face shows (its bottom, the sky in it) drawn first, coarser, for the GPUs the water is too much for :
 * whole in one shader it ran at seven frames a second on an Android phone (Mali), its parts together costing twice their
 * sum. The face, its ripples, its sparkles and the title stay as fine as the rest
 */
export class WaterDepths {
	public readonly scene = new Scene();
	public readonly target = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, count: 2 });
	private readonly mesh: Mesh;

	/** `water` : the same sheet, drawn with the same eye */
	constructor(
		ripples: Ripples,
		maps: PondMaps,
		private readonly water: Mesh
	) {
		this.target.textures.forEach((texture, i) => (texture.name = `Pond.Depths${i}`));
		const material = createDepthsMaterial(ripples, maps);
		material.depthTest = material.depthWrite = false;
		this.mesh = new Mesh(water.geometry, material);
		this.mesh.rotation.copy(water.rotation);
		this.mesh.frustumCulled = false;
		this.scene.add(this.mesh);
	}

	/** The pond's own size (device px) */
	public setSize(width: number, height: number) {
		this.target.setSize(Math.max(1, Math.round(width * SHARE)), Math.max(1, Math.round(height * SHARE)));
	}

	public render(renderer: Renderer, camera: Camera) {
		this.mesh.position.copy(this.water.position);
		const before = renderer.getRenderTarget();
		renderer.setRenderTarget(this.target);
		renderer.render(this.scene, camera);
		renderer.setRenderTarget(before);
	}

	public dispose() {
		this.target.dispose();
		(this.mesh.material as ReturnType<typeof createDepthsMaterial>).dispose();
	}
}
