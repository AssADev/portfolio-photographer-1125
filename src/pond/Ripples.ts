import {
	Fn,
	If,
	Loop,
	Return,
	computeKernel,
	exp,
	float,
	floor,
	int,
	globalId,
	ivec2,
	max,
	mod,
	smoothstep,
	texture,
	textureLoad,
	textureStore,
	uniform,
	uniformArray,
	uvec2,
	vec2,
	vec4
} from 'three/tsl';
import {
	HalfFloatType,
	LinearFilter,
	RepeatWrapping,
	StorageTexture,
	Vector2,
	Vector4,
	type ComputeNode,
	type Renderer
} from 'three/webgpu';

import type { Float, Vec2, Vec4 } from '../garden/shared';

export const MAX_IMPULSES = 24;
const STEP = 1 / 120;
const MAX_STEPS = 4;
/** Speed of the ripples (m/s) and how long they last (per step) */
const SPEED = 0.32;
const DAMPING = 0.9935;

/**
 * The ripples : the damped wave equation on a square of the pond that follows the camera (R the height, G the step
 * before). The square tiles the plane (each texel is a fixed place, modulo the square) : moving it copies nothing, the
 * waves die out before its edges so the texels coming in are at rest. Where the pond is frozen nothing moves.
 */
export class Ripples {
	public readonly size: number;
	public readonly center = uniform(new Vector2());
	public readonly cellSize = uniform(0.02);
	private readonly targets: [StorageTexture, StorageTexture];
	private readonly kernels: [ComputeNode, ComputeNode];

	/** Its kernels compiled beforehand, off the GPU's own thread */
	public compile(renderer: Renderer) {
		return renderer.compileComputeAsync(this.kernels);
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
		const make = () => {
			const target = new StorageTexture(size, size);
			target.type = HalfFloatType;
			target.wrapS = target.wrapT = RepeatWrapping;
			target.minFilter = target.magFilter = LinearFilter;
			target.generateMipmaps = false;
			return target;
		};
		this.targets = [make(), make()];
		this.kernels = [this.kernel(this.targets[0], this.targets[1], frozen), this.kernel(this.targets[1], this.targets[0], frozen)];
		this.readNode = texture(this.targets[0]);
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
		let first = true;
		while (this.elapsed >= STEP && this.restless > 0) {
			this.elapsed -= STEP;
			const slots = this.impulses.array as Vector4[];
			const count = first ? this.queued.length : 0;
			for (let i = 0; i < MAX_IMPULSES; i++) {
				if (i < count) slots[i].copy(this.queued[i]);
				else slots[i].set(0, 0, 1, 0);
			}
			this.impulseCount.value = count;
			if (first) this.queued.length = 0;
			first = false;
			renderer.compute(this.kernels[this.flip]);
			this.flip = 1 - this.flip;
			this.readNode.value = this.targets[this.flip];
			this.restless--;
		}
	}

	/** Height (m) at a world point (x, z), 0 outside the square */
	public heightAt(p: Vec2, level = false) {
		const uv = p.div(this.cellSize.mul(this.size));
		const state = level ? this.readNode.sample(uv).level(float(0)) : this.readNode.sample(uv);
		return state.r.mul(this.inside(p)) as Float;
	}

	/** Its slope (dh/dx, dh/dz) */
	public slopeAt(p: Vec2, level = false) {
		const e = this.cellSize;
		const h = (dx: number, dz: number) => this.heightAt(p.add(vec2(e.mul(dx), e.mul(dz))) as Vec2, level);
		return vec2(h(1, 0).sub(h(-1, 0)), h(0, 1).sub(h(0, -1))).div(e.mul(2)) as Vec2;
	}

	private inside(p: Vec2) {
		const away = p.sub(this.center).abs().div(this.cellSize.mul(this.size / 2));
		return float(1).sub(smoothstep(0.82, 0.96, max(away.x, away.y))) as Float;
	}

	private kernel(read: StorageTexture, write: StorageTexture, frozen: (world: Vec2) => Float) {
		const size = this.size;
		const body = Fn(() => {
			const id = uvec2(globalId.xy);
			If(id.x.greaterThanEqual(size).or(id.y.greaterThanEqual(size)), () => {
				Return();
			});
			const load = (dx: number, dy: number) => textureLoad(read, ivec2(mod(vec2(id).add(vec2(dx + size, dy + size)), size)));
			const now = load(0, 0);
			const laplacian = load(1, 0).r.add(load(-1, 0).r).add(load(0, 1).r).add(load(0, -1).r).sub(now.r.mul(4));
			const next = now.r.mul(2).sub(now.g).add(laplacian.mul(this.speed.mul(this.speed))).mul(DAMPING).toVar();

			// (the world place of this texel, in the square around the centre)
			const cell = this.cellSize;
			const origin = this.center.sub(cell.mul(size / 2));
			const offset = mod(vec2(id).sub(floor(origin.div(cell))).add(size * 4), size).toVar();
			const world = origin.add(offset.add(0.5).mul(cell)).toVar();

			// (as many as were queued, a count the GPU reads : never unrolled, the kernel compiles at once)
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
			textureStore(write, ivec2(id), vec4(next, now.r, 0, 1)).toWriteOnly();
		});
		const kernel = computeKernel(body(), [8, 8, 1]);
		(kernel as unknown as { dispatchSize: number[] }).dispatchSize = [Math.ceil(size / 8), Math.ceil(size / 8), 1];
		return kernel;
	}

	public dispose() {
		this.targets.forEach((target) => target.dispose());
	}
}
