import type { Camera, Line, Material, Mesh, Object3D, Points, RenderTarget, Scene } from 'three/webgpu';

import { isStirring } from '../utils/stillness';
import type { Renderer } from './Renderer';

type Pipelines = Record<string, (...args: unknown[]) => unknown>;

/** What three.js keeps to itself, and draws an object with */
type Inner = {
	_pipelines: Pipelines;
	_renderObjectDirect: (...args: unknown[]) => void;
	_currentRenderContext: unknown;
	_objects: { get(...args: unknown[]): { drawRange: unknown; group: unknown } };
	_nodes: { getForRenderAsync(renderObject: unknown, pause: () => Promise<void>): Promise<unknown> };
	_beginPreCompile(state: object): void;
	_finishPreCompile(): void;
};

/** An object as it was about to be drawn */
type Item = {
	object: Object3D & { geometry: { drawRange: unknown } };
	material: Material;
	side: Material['side'];
	args: unknown[];
	group: unknown;
	clippingContext: unknown;
	passId: unknown;
	context: unknown;
	target: RenderTarget | null;
};

/** How long shaders are written for before the page has its frame (ms) : a third of a frame at the most, unfelt */
const SLICE = 4;

/** The next frame shown (a page hidden shows none : a moment, then) */
export const nextFrame = () =>
	new Promise<void>((resolve) => {
		const wait = setTimeout(resolve, 100);
		requestAnimationFrame(() => {
			clearTimeout(wait);
			setTimeout(resolve, 0);
		});
	});

/** The visitor scrolling, or moving the pointer : as many frames of the page between two slices */
const APART = 4;

/** Works for `slice` ms at a time, a frame of the page between two (`APART` as it is being scrolled) */
export class Slices {
	private since = performance.now();

	constructor(
		private readonly slice = SLICE,
		private readonly apart = APART
	) {}

	public readonly rest = async () => {
		if (performance.now() - this.since < this.slice) return;
		for (let frames = 0; frames < (isStirring() ? this.apart : 1); frames++) await nextFrame();
		this.since = performance.now();
	};
}

/**
 * The shaders of what `draw` draws written beforehand, a slice at a time (`slices`) : three.js writes one in a single
 * go as it first draws an object, tens of milliseconds on a slow machine, a frame or more dropped each. `draw` runs
 * once here, nothing drawn : it tells what it would draw, and with what. Drawn again after, its shaders are there
 */
export async function writtenInSlices(renderer: Renderer, draw: () => void, slices: Slices) {
	const inner = renderer as unknown as Inner;
	const items: Item[] = [];
	const own = inner._renderObjectDirect;
	inner._renderObjectDirect = (...args) => {
		const [object, material, scene, camera, lights, group, clippingContext, passId] = args;
		items.push({
			object: object as Item['object'],
			material: material as Material,
			side: (material as Material).side,
			args: [object, material, scene as Scene, camera as Camera, lights],
			group,
			clippingContext,
			passId,
			context: inner._currentRenderContext,
			target: renderer.getRenderTarget()
		});
	};
	try {
		draw();
	} finally {
		// (the prototype's own again)
		delete (inner as Partial<Inner>)._renderObjectDirect;
		if (inner._renderObjectDirect !== own) inner._renderObjectDirect = own;
	}
	for (const { object, material, side, args, group, clippingContext, passId, context, target } of items) {
		// (the renderer as it was for this object, only while it is being written : frames are drawn in between)
		const begin = () =>
			inner._beginPreCompile({
				useFrameBufferTarget: true,
				renderTarget: target,
				outputRenderTarget: renderer.getRenderTarget(),
				activeCubeFace: 0,
				activeMipmapLevel: 0,
				mrt: renderer.getMRT(),
				outputMRT: renderer.getMRT(),
				renderContext: context,
				item: { material, side },
				materialSide: null
			});
		begin();
		try {
			const renderObject = inner._objects.get(...args, context, clippingContext, passId);
			renderObject.drawRange = object.geometry.drawRange;
			renderObject.group = group;
			await inner._nodes.getForRenderAsync(renderObject, async () => {
				inner._finishPreCompile();
				await slices.rest();
				begin();
			});
		} finally {
			inner._finishPreCompile();
		}
		await slices.rest();
	}
}

/**
 * Draws as `draw` does, its pipelines made off the GPU's own thread (`createRenderPipelineAsync`) : nothing is held up
 * while their shaders compile, and what has no pipeline yet is not drawn. Resolves once they are all there : drawn
 * again, it draws at once. (Three makes them so only for `compileAsync`, which builds its own render context : into a
 * render target, the pipelines it made did not fit the ones drawn later, and broke them.)
 */
export async function drawnInBackground(renderer: Renderer, draw: () => void) {
	const pipelines = (renderer as unknown as Inner)._pipelines;
	const made: Promise<unknown>[] = [];
	const own = pipelines._getRenderPipeline;
	const ownProperty = Object.hasOwn(pipelines, '_getRenderPipeline');
	// (`_getRenderPipeline(renderObject, vertex, fragment, cacheKey, promises)` : given a list, it makes it asynchronously)
	pipelines._getRenderPipeline = function (this: unknown, ...args: unknown[]) {
		args[4] ??= made;
		return own.apply(this, args);
	};
	try {
		draw();
	} finally {
		if (ownProperty) pipelines._getRenderPipeline = own;
		else delete pipelines._getRenderPipeline;
	}
	await Promise.all(made);
}

/** All that is drawn under `root` */
export const drawables = (root: Object3D) => {
	const list: Object3D[] = [];
	root.traverse((object) => {
		if ((object as Mesh).isMesh || (object as Points).isPoints || (object as Line).isLine) list.push(object);
	});
	return list;
};

/**
 * Draws `object` into `target`, alone of `all` its scene holds, then all of them as they were : frames come in between.
 * (The others by their layers : hidden, one of them would hide what it carries)
 */
export const drawnAlone = (
	renderer: Renderer,
	scene: Scene,
	camera: Camera,
	target: RenderTarget,
	object: Object3D,
	all: Object3D[]
) => {
	const layers = all.map((other) => [other, other.layers.mask] as const);
	const lifted: Object3D[] = [];
	for (let up: Object3D | null = object; up && up !== scene; up = up.parent)
		if (!up.visible) {
			up.visible = true;
			lifted.push(up);
		}
	const { frustumCulled } = object;
	all.forEach((other) => (other.layers.mask = other === object ? 1 : 0));
	object.frustumCulled = false;
	const before = renderer.getRenderTarget();
	renderer.setRenderTarget(target);
	renderer.render(scene, camera);
	renderer.setRenderTarget(before);
	object.frustumCulled = frustumCulled;
	layers.forEach(([other, mask]) => (other.layers.mask = mask));
	lifted.forEach((up) => (up.visible = false));
};
