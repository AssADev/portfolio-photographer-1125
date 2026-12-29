import { type Camera, HalfFloatType, Mesh, RenderTarget, Scene } from 'three/webgpu';

import type { Renderer } from '../garden/Renderer';
import { drawnBySoftware } from '../garden/gpu';
import type { Ripples } from './Ripples';
import { type PondMaps, createDepthsMaterial } from './water';

/** Their share of the pond's own resolution : a quarter of its pixels, all of it soft */
const SHARE = 0.5;
/** The same where the processor draws : half as many again */
const SOFTWARE_SHARE = 0.36;

/**
 * What the water's face shows (its bottom, the sky in it) drawn first, coarser : whole in one shader
 * it ran at seven frames a second on an Android phone (Mali), at thirty-four on a Mac Studio's 5K screen (M1 Max), its
 * parts together costing twice their sum ; and that shader, the longest of the site, held a PC up as it compiled. The face, its ripples, its sparkles and the title stay as fine as the rest
 */
export class WaterDepths {
	public readonly scene = new Scene();
	public readonly target = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, count: 2 });
	private readonly mesh: Mesh;

	/** `water` : the same sheet, drawn with the same eye ; `modest`, for a small GPU (`createWaterMaterial`) */
	constructor(
		ripples: Ripples,
		maps: PondMaps,
		private readonly water: Mesh,
		modest: boolean
	) {
		this.target.textures.forEach((texture, i) => (texture.name = `Pond.Depths${i}`));
		const material = createDepthsMaterial(ripples, maps, modest);
		material.depthTest = material.depthWrite = false;
		this.mesh = new Mesh(water.geometry, material);
		this.mesh.rotation.copy(water.rotation);
		this.mesh.frustumCulled = false;
		this.scene.add(this.mesh);
	}

	/** The pond's own size (device px) */
	public setSize(width: number, height: number) {
		const share = drawnBySoftware() ? SOFTWARE_SHARE : SHARE;
		this.target.setSize(Math.max(1, Math.round(width * share)), Math.max(1, Math.round(height * share)));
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
