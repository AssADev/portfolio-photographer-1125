import { Fn, clamp, float, floor, ivec2, max, mix, positionWorld, smoothstep, textureLoad, uniform, vec2, vec4 } from 'three/tsl';
import {
	Color,
	DataTexture,
	DoubleSide,
	FloatType,
	Matrix4,
	type Mesh,
	NearestFilter,
	type Node,
	NodeMaterial,
	type Object3D,
	OrthographicCamera,
	RedFormat,
	RenderTarget,
	type Renderer,
	type Scene,
	type Texture,
	Vector3
} from 'three/webgpu';

import { drawnBySoftware } from '../garden/gpu';
import type { Float, Vec3 } from '../garden/shared';

/** The sun's shadow map : its side (texels) */
const SIZE = 1536;
/** How far the sun's camera stands back from the pond (m) ; it sees twice as deep */
const BACK = 6;
const FAR = BACK * 2;

const EMPTY = new DataTexture(new Float32Array([1e4]), 1, 1, RedFormat, FloatType);
EMPTY.needsUpdate = true;

/** The sun's view (projection × view), the side of the square it sees (m) */
const sunMatrix = uniform(new Matrix4());
const sunExtent = uniform(4);
/** The map the materials read : set before any is built (`Shadows` is made first) */
let shadowMap: Texture = EMPTY;

/** How far from the sun a world point is, as the casters write it (m) */
const sunDistance = (world: Vec3) => sunMatrix.mul(vec4(world, 1)).z.mul(FAR) as Float;

/** A ring of taps around the point : a soft edge, the sun a disc */
const TAPS: [number, number][] = [
	[0, 0],
	[0.71, 0.21],
	[-0.33, 0.65],
	[-0.58, -0.46],
	[0.26, -0.75],
	[1, -0.15],
	[-0.95, 0.1],
	[0.1, 1],
	[-0.2, -1]
];

/**
 * How much of the sun reaches `world` (0 in the shade of a plant, an insect, a drift ; 1 in the open), soft at its
 * edges : `soft` the penumbra's reach (m). The surfaces that cast keep off their own shadow by `bias` (m).
 */
export const sunlightAt = (world: Vec3, soft: number | Float = 0.012, bias: number | Float = 0.006) => {
	const clip = sunMatrix.mul(vec4(world, 1));
	const at = vec2(clip.x.mul(0.5).add(0.5), float(0.5).sub(clip.y.mul(0.5))).mul(SIZE);
	const depth = clip.z.mul(FAR).sub(bias);
	const reach = (typeof soft === 'number' ? float(soft) : soft).div(sunExtent).mul(SIZE);
	let lit = float(0) as Float;
	// (where the processor draws, the nearest only)
	const taps = drawnBySoftware() ? TAPS.slice(0, 5) : TAPS;
	taps.forEach(([x, y]) => {
		const texel = clamp(floor(at.add(vec2(x, y).mul(reach))), 0, SIZE - 1);
		const stored = textureLoad(shadowMap, ivec2(texel)).r;
		lit = lit.add(stored.greaterThan(depth).select(float(1), float(0))) as Float;
	});
	// (past the map's edge, nothing known : full light, reached smoothly ; never its last texels streaked on, nor a line)
	const centred = clip.xy.abs();
	const known = smoothstep(1, 0.8, max(centred.x, centred.y));
	return mix(float(1), lit.div(taps.length), known) as Float;
};

/** A caster's material : its own shape (`position`, world ; none : its geometry's), drawn as its distance from the sun */
export const casterMaterial = (position?: Node, cut?: () => void) => {
	const material = new NodeMaterial();
	material.side = DoubleSide;
	if (position) material.positionNode = position;
	material.fragmentNode = Fn(() => {
		cut?.();
		return vec4(sunDistance(positionWorld as unknown as Vec3), 0, 0, 1);
	})();
	return material;
};

/**
 * The sun's shadows : the scene drawn once more from the sun, each caster in its own plain material, its distance from
 * the sun kept where it is nearest. The water draws none ; it and the casters read it back.
 */
export class Shadows {
	private readonly target = new RenderTarget(SIZE, SIZE, { type: FloatType, format: RedFormat, depthBuffer: true });
	private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, FAR);
	private readonly casters: [Mesh, NodeMaterial | null][] = [];
	private readonly swapped: Mesh['material'][] = [];
	private readonly clear = new Color();
	private readonly far = new Color(1e4, 0, 0);
	private readonly local = new Vector3();

	constructor() {
		this.target.texture.minFilter = this.target.texture.magFilter = NearestFilter;
		this.target.texture.generateMipmaps = false;
		this.target.texture.name = 'Pond.Shadows';
		shadowMap = this.target.texture;
	}

	/** A mesh that casts : `material` drawn in its stead (null : left out of the sun's pass) */
	public cast(mesh: Mesh, material: NodeMaterial | null) {
		this.casters.push([mesh, material]);
	}

	/**
	 * Its casters drawn into its target one at a time (each of these draws one of them, alone) : their shaders made one
	 * by one beforehand, never all at once in a frame. `among` : those wanted now
	 */
	public primers(renderer: Renderer, scene: Scene, hidden: Object3D[], among: (mesh: Mesh) => boolean) {
		const wanted = this.casters.filter(([mesh, material]) => material && among(mesh));
		return wanted.map(([mesh]) => () => {
			const restore = this.swap(hidden);
			const others = this.casters.filter(([other]) => other !== mesh && other.visible).map(([other]) => other);
			others.forEach((other) => (other.visible = false));
			const was = [mesh.visible, mesh.frustumCulled] as const;
			mesh.visible = true;
			mesh.frustumCulled = false;
			const before = renderer.getRenderTarget();
			renderer.setRenderTarget(this.target);
			renderer.render(scene, this.camera);
			renderer.setRenderTarget(before);
			[mesh.visible, mesh.frustumCulled] = was;
			others.forEach((other) => (other.visible = true));
			restore();
		});
	}

	/** The casters in their own materials, the others out of the pass : returns what puts them back */
	private swap(hidden: Object3D[]) {
		const shown = hidden.map((object) => object.visible);
		hidden.forEach((object) => (object.visible = false));
		const skipped: Mesh[] = [];
		this.swapped.length = 0;
		this.casters.forEach(([mesh, material]) => {
			this.swapped.push(mesh.material);
			if (material) mesh.material = material;
			else if (mesh.visible) {
				mesh.visible = false;
				skipped.push(mesh);
			}
		});
		return () => {
			this.casters.forEach(([mesh], i) => {
				mesh.material = this.swapped[i];
			});
			skipped.forEach((mesh) => (mesh.visible = true));
			hidden.forEach((object, i) => (object.visible = shown[i]));
		};
	}

	/** The square around `focus` the sun sees (m) : what the camera sees and what casts into it */
	public update(renderer: Renderer, scene: Scene, focus: Vector3, extent: number, sun: Vector3, hidden: Object3D[]) {
		sunExtent.value = extent;
		const texel = extent / SIZE;
		this.camera.position.copy(focus).addScaledVector(sun, BACK);
		this.camera.lookAt(focus);
		this.camera.updateMatrixWorld();
		// (moved by whole texels across the sun's view : the shadows hold still as the page scrolls)
		this.local.copy(focus).applyMatrix4(this.camera.matrixWorldInverse);
		const snapX = Math.round(this.local.x / texel) * texel - this.local.x;
		const snapY = Math.round(this.local.y / texel) * texel - this.local.y;
		this.camera.left = -extent / 2 + snapX;
		this.camera.right = extent / 2 + snapX;
		this.camera.top = extent / 2 + snapY;
		this.camera.bottom = -extent / 2 + snapY;
		this.camera.updateProjectionMatrix();
		sunMatrix.value.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);

		const restore = this.swap(hidden);
		const before = renderer.getRenderTarget();
		renderer.getClearColor(this.clear);
		const alpha = renderer.getClearAlpha();
		renderer.setClearColor(this.far, 1);
		renderer.setRenderTarget(this.target);
		renderer.clear();
		renderer.render(scene, this.camera);
		renderer.setRenderTarget(before);
		renderer.setClearColor(this.clear, alpha);
		restore();
	}

	public dispose() {
		this.target.dispose();
	}
}
