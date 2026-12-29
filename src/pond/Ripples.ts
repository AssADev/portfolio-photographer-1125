import { Fn, Loop, clamp, exp, float, floor, int, ivec2, max, mod, screenCoordinate, smoothstep, step, texture, textureLoad, uniform, uniformArray, vec2, vec4 } from 'three/tsl';
import { HalfFloatType, LinearFilter, NodeMaterial, QuadMesh, RGFormat, RenderTarget, RepeatWrapping, Vector2, Vector4 } from 'three/webgpu';

import { drawnInBackground } from '../garden/background';
import type { Renderer } from '../garden/Renderer';
import { drawnBySoftware } from '../garden/gpu';
import type { Float, Vec2, Vec4 } from '../garden/shared';

export const MAX_IMPULSES = 24;
const STEP = 1 / 120;
const MAX_STEPS = 4;
/** Speed of the ripples (m/s) and how long they last (per step) */
const SPEED = 0.32;
const DAMPING = 0.9935;
/** No wave higher (m), whatever stirs the water : a drop makes one of half a centimetre, the frog's dive the highest */
const HIGHEST = 0.016;

/**
 * The ripples : the damped wave equation on a square of the pond that follows the camera (R the height, G the step
 * before). The square tiles the plane (each texel is a fixed place, modulo the square) : moving it copies nothing, the
 * waves die out before its edges so the texels coming in are at rest (and are put at rest, should the camera leap). Where the pond is frozen nothing moves.
 *
 * Drawn, each step a pass over the square, as the garden's own fields are (no compute pass : see `Grass`)
 */
export class Ripples {
	public readonly size: number;
	public readonly center = uniform(new Vector2());
	/** Where the square was at the last step : what comes into it since is still water */
	private readonly was = uniform(new Vector2());
	public readonly cellSize = uniform(0.02);
	private readonly targets: [RenderTarget, RenderTarget];
	private readonly quad: QuadMesh;
	/** The step before, read by the next */
	private readonly before;

	/** Its shader compiled beforehand, off the GPU's own thread (a step of still water) */
	public compile(renderer: Renderer) {
		return drawnInBackground(renderer, () => this.step(renderer, 0));
	}
	private readonly impulses = uniformArray(
		Array.from({ length: MAX_IMPULSES }, () => new Vector4()),
		'vec4'
	);
	private readonly impulseCount = uniform(0);
	private readonly speed = uniform(0.25);
	private readonly queued: Vector4[] = [];
	private flip = 0;
	private elapsed = 0;
	private restless = 0;
	public readonly readNode;

	constructor(frozen: (world: Vec2) => Float, size = 512) {
		this.size = size;
		const make = (name: string) => {
			const target = new RenderTarget(size, size, {
				type: HalfFloatType,
				format: RGFormat,
				wrapS: RepeatWrapping,
				wrapT: RepeatWrapping,
				minFilter: LinearFilter,
				magFilter: LinearFilter,
				generateMipmaps: false,
				depthBuffer: false
			});
			target.texture.name = name;
			return target;
		};
		this.targets = [make('Pond.Ripples'), make('Pond.RipplesNext')];
		this.before = texture(this.targets[0].texture);
		this.readNode = texture(this.targets[0].texture);
		const material = new NodeMaterial();
		material.depthTest = material.depthWrite = false;
		material.fragmentNode = this.stepped(frozen);
		this.quad = new QuadMesh(material);
	}

	/** The square's side (m) : the camera's view and a margin */
	public get extent() {
		return this.size * this.cellSize.value;
	}

	public resize(extent: number) {
		this.cellSize.value = extent / this.size;
		this.speed.value = Math.min(0.45, SPEED / (this.cellSize.value / STEP));
	}

	/** A drop (or a stroke's step) at (x, z) : its radius (m) and height (m, negative pushes down) */
	public push(x: number, z: number, radius: number, strength: number) {
		if (this.queued.length >= MAX_IMPULSES) this.queued.shift();
		this.queued.push(new Vector4(x, z, radius, strength));
		this.restless = Math.ceil(Math.log(1e-3) / Math.log(DAMPING));
	}

	public update(renderer: Renderer, delta: number, focusX: number, focusZ: number) {
		const cell = this.cellSize.value;
		// (moved by whole texels only : each texel keeps its place)
		this.center.value.set(Math.round(focusX / cell) * cell, Math.round(focusZ / cell) * cell);
		if (this.restless <= 0) return;
		this.elapsed = Math.min(this.elapsed + delta, STEP * MAX_STEPS);
		const slots = this.impulses.array as Vector4[];
		while (this.elapsed >= STEP && this.restless > 0) {
			this.elapsed -= STEP;
			this.restless--;
			// (what is dropped on the water : once, at the frame's first step)
			const dropped = this.queued.length;
			this.queued.forEach((each, i) => slots[i].copy(each));
			this.queued.length = 0;
			this.step(renderer, dropped);
		}
	}

	private step(renderer: Renderer, dropped: number) {
		this.impulseCount.value = dropped;
		this.before.value = this.targets[this.flip].texture;
		const target = renderer.getRenderTarget();
		renderer.setRenderTarget(this.targets[1 - this.flip]);
		this.quad.render(renderer);
		renderer.setRenderTarget(target);
		this.flip = 1 - this.flip;
		this.was.value.copy(this.center.value);
		this.readNode.value = this.targets[this.flip].texture;
	}

	/** Height (m) at a world point (x, z), 0 outside the square */
	public heightAt(p: Vec2, level = false, inside = this.inside(p)) {
		const uv = p.div(this.cellSize.mul(this.size));
		const state = level ? this.readNode.sample(uv).level(float(0)) : this.readNode.sample(uv);
		return state.r.mul(inside) as Float;
	}

	/** Its slope (dh/dx, dh/dz) */
	public slopeAt(p: Vec2, level = false, reach = 1) {
		const e = this.cellSize.mul(reach);
		// (where the processor draws, how far inside its square it is : told once, not at each of the four)
		const once = drawnBySoftware() && !level;
		const h = (dx: number, dz: number) =>
			this.heightAt(p.add(vec2(e.mul(dx), e.mul(dz))) as Vec2, level, once ? float(1) : undefined);
		const slope = vec2(h(1, 0).sub(h(-1, 0)), h(0, 1).sub(h(0, -1))).div(e.mul(2)) as Vec2;
		return once ? (slope.mul(this.inside(p)) as Vec2) : slope;
	}

	private inside(p: Vec2) {
		const away = p.sub(this.center).abs().div(this.cellSize.mul(this.size / 2));
		return float(1).sub(smoothstep(0.82, 0.96, max(away.x, away.y))) as Float;
	}

	/** The next step of a texel : its height, and the one it had */
	private stepped(frozen: (world: Vec2) => Float) {
		const size = this.size;
		return Fn(() => {
			const id = floor(screenCoordinate.xy).toVar();
			const load = (dx: number, dy: number) => textureLoad(this.before, ivec2(mod(id.add(vec2(dx + size, dy + size)), size)));
			const now = load(0, 0);
			const laplacian = load(1, 0).r.add(load(-1, 0).r).add(load(0, 1).r).add(load(0, -1).r).sub(now.r.mul(4));
			const next = now.r.mul(2).sub(now.g).add(laplacian.mul(this.speed.mul(this.speed))).mul(DAMPING).toVar();

			// (the world place of this texel, in the square around the centre)
			const cell = this.cellSize;
			const origin = this.center.sub(cell.mul(size / 2));
			const offset = mod(id.sub(floor(origin.div(cell))).add(size * 4), size).toVar();
			const world = origin.add(offset.add(0.5).mul(cell)).toVar();

			// (as many as were dropped, a count the GPU reads : never unrolled, the shader compiles at once)
			Loop({ start: int(0), end: int(this.impulseCount), type: 'int', condition: '<' }, ({ i }) => {
				const impulse = this.impulses.element(i) as unknown as Vec4;
				const d = world.sub(impulse.xy);
				const d2 = d.dot(d).div(impulse.z.mul(impulse.z));
				// (no water raised nor lost : a push sends rings out instead of leaving a mound)
				next.addAssign(impulse.w.mul(exp(d2.negate()).sub(exp(d2.mul(-0.25)).mul(0.25))));
			});

			const edge = offset.sub(size / 2).abs().div(size / 2);
			next.mulAssign(float(1).sub(smoothstep(0.86, 0.97, max(edge.x, edge.y))));
			next.mulAssign(float(1).sub(frozen(world as unknown as Vec2)));
			// (a leap down the page : its texels hold the waves of where they were, elsewhere on the pond, cut straight across)
			const from = world.sub(this.was).abs().div(cell.mul(size / 2));
			const known = step(max(from.x, from.y), 1).toVar();
			return vec4(clamp(next, -HIGHEST, HIGHEST).mul(known), now.r.mul(known), 0, 1);
		})();
	}

	public dispose() {
		this.targets.forEach((target) => target.dispose());
		(this.quad.material as NodeMaterial).dispose();
	}
}
