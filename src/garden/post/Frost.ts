import {
	abs,
	exp,
	float,
	log,
	max,
	min,
	mix,
	saturate,
	smoothstep,
	step,
	texture,
	uniform,
	vec2,
	vec3
} from 'three/tsl';
import { CanvasTexture, type Color, DataTexture, LinearFilter, NoColorSpace, type UniformNode } from 'three/webgpu';

import type { Float, Vec2, Vec3 } from '../shared';
import { gardenImage, loadTiled } from '../textures';

/** The winter frost on the lens (the garden's and the pond's) : lengths in 1080p px. Ice creeps in from the edges, breaking and veiling the image along its cracks */
export const FROST = {
	/** Reach (px), how much deeper in the corners (×), its front's depth and wavering (× reach) */
	reach: 124,
	corners: 2.1,
	front: 0.7,
	waver: 0.3,
	waverTile: 900,
	waverMax: 0.6,
	/** Turned (rad), a tile per this many px, offset (tiles) */
	angle: 0.35,
	tile: 540,
	offset: [0.37, 0.71],
	edge: 0.08,
	thickness: 0.5,
	film: 0.25,
	bendFilm: 0.4,
	matteFrom: 0.5,
	matte: 0.3,
	white: 0.25,
	scratches: 0.42,
	refraction: 7,
	gain: 1.25,
	light: 0.12,
	tint: [0.93, 0.953, 0.973]
} as const;

/** Until the ice is there : nothing frozen */
const NO_ICE = new DataTexture(new Uint8Array([0, 255, 128, 128]), 1, 1);
NO_ICE.needsUpdate = true;

/** The mask's size (texels, its width ; its height follows the screen) */
const WIDTH = 192;
/** How fast the frost comes back where it was wiped (share per second), the wipe's radius (share of the width) */
const REFREEZE = 0.22;
/** Coming back by steps of this (of 255) : each is the canvas sent to the GPU, a third of a frame on a phone */
const STEP = 3;
/** Wiped, how long until it is all back, to the eye (s) : then whole, and nothing more to send */
const WHOLE_AFTER = 25;
const RADIUS = 0.11;

/**
 * Where the frost on the screen's edges has been wiped by the pointer : a small canvas, white where the frost lies,
 * cleared along the pointer's way, slowly freezing over again. Read by the post (its alpha ; screen uv, y down).
 */
export class Frost {
	public readonly texture: CanvasTexture;
	/**
	 * R scratches and cracks, G when each texel freezes, B A the slope of its shards : loaded at the first frost only (a
	 * large one, the rest of the year for nothing)
	 */
	public readonly ice = texture(NO_ICE);
	private iceAsked = false;
	private readonly canvas = document.createElement('canvas');
	private readonly context: CanvasRenderingContext2D;
	private last: { x: number; y: number } | null = null;
	private refrozen = 0;
	/** No frost for a while : it has all come back by the next time */
	private asleep = false;
	/** Since it was last wiped (s) ; whole : not wiped anywhere */
	private sinceWiped = Infinity;

	constructor() {
		this.canvas.width = WIDTH;
		this.canvas.height = Math.round(WIDTH * 0.5625);
		// (kept by the processor : it is read at each change, and a canvas of the GPU's is slow to give itself back)
		this.context = this.canvas.getContext('2d', { willReadFrequently: true })!;
		this.context.fillStyle = '#fff';
		this.context.fillRect(0, 0, this.canvas.width, this.canvas.height);
		this.texture = new CanvasTexture(this.canvas);
		this.texture.flipY = false;
		this.texture.colorSpace = NoColorSpace;
		this.texture.minFilter = this.texture.magFilter = LinearFilter;
		this.texture.generateMipmaps = false;
	}

	/** The screen's aspect : the mask keeps it (its texels square) */
	/** How far down its mipmaps the ice is read, for the screen's size : as sharp as it is drawn, never finer */
	private readonly iceLevel = uniform(0);

	public setSize(width: number, height: number, pixelRatio: number) {
		this.iceLevel.value = Math.max(0, Math.log2((1080 / (height * pixelRatio)) * (512 / FROST.tile)));
		this.setAspect(width / height);
	}

	/**
	 * The screen seen through it (inside a post's `Fn`) : `p` the screen in 1080p px, `size` its size, `reach` how far
	 * in it creeps (px), `waver` a noise at `p` its front wavers by (0 to 1), `bending` how much of its bending is
	 * kept. Where to read the scene (bent by the ice, mirrored at the edges), how veiled it is there, its scratches
	 */
	public look(screen: Vec2, p: Vec2, size: Vec2, reach: Float, waver: Float, bending: Float = float(1)) {
		const edges = min(p, size.sub(p));
		const k = max(reach.mul((FROST.corners - 1) / Math.LN2), 1);
		// (a soft minimum : lower than both where they are alike, along the corners)
		const distance = min(edges.x, edges.y).sub(log(exp(abs(edges.x.sub(edges.y)).div(k).negate()).add(1)).mul(k));
		const wavering = waver.sub(0.5).mul(6);
		const front = reach.mul(wavering.mul(FROST.waver).clamp(-FROST.waverMax, FROST.waverMax).add(1));
		const wiped = texture(this.texture, screen).a;
		const depth = saturate(front.sub(distance).div(max(reach.mul(FROST.front), 1))).mul(wiped);
		const icy = step(1e-4, depth);
		const [cos, sin] = [Math.cos(FROST.angle), Math.sin(FROST.angle)];
		const q = vec2(p.x.mul(cos).sub(p.y.mul(sin)), p.x.mul(sin).add(p.y.mul(cos)))
			.div(FROST.tile)
			.add(vec2(FROST.offset[0], FROST.offset[1]));
		const ice = this.ice.sample(q).level(this.iceLevel);
		const frozen = saturate(depth.sub(ice.g).div(FROST.edge).add(0.5)).mul(icy);
		const thick = saturate(depth.sub(this.ice.sample(q).level(this.iceLevel.add(2)).g).div(FROST.thickness));
		const matte = smoothstep(FROST.matteFrom, 1, depth).mul(FROST.matte);
		const veil = saturate(
			frozen
				.mul(FROST.film)
				.add(thick.mul(1 - FROST.film))
				.add(matte)
		)
			.mul(FROST.white)
			.mul(icy);
		const scratches = ice.r.mul(frozen).mul(FROST.scratches);
		const slope = ice.zw.mul(2).sub(1);
		const bend = vec2(slope.x.mul(cos).add(slope.y.mul(sin)), slope.y.mul(cos).sub(slope.x.mul(sin)));
		const shift = bend
			.mul(frozen.mul(thick.mul(1 - FROST.bendFilm).add(FROST.bendFilm)).mul(bending.mul(FROST.refraction)))
			.div(size);
		// (mirrored at the edges : a read pushed past them shows the frame continued)
		const uv = vec2(1).sub(abs(vec2(1).sub(abs(screen.add(shift))))) as Vec2;
		return { uv, veil, scratches };
	}

	/** `seen` under the frost : its light scattered in the ice, with the sky's (`sky`) */
	public over(seen: Vec3, sky: UniformNode<'color', Color>, veil: Float, scratches: Float) {
		const scattered = vec3(seen.dot(vec3(0.2126, 0.7152, 0.0722)))
			.mul(FROST.gain)
			.add(sky.mul(FROST.light))
			.mul(vec3(...FROST.tint));
		return mix(seen, scattered, veil).add(scattered.mul(scratches)) as Vec3;
	}

	private setAspect(aspect: number) {
		const height = Math.max(8, Math.round(WIDTH / Math.max(aspect, 0.2)));
		if (height === this.canvas.height) return;
		this.canvas.height = height;
		this.context.fillStyle = '#fff';
		this.context.fillRect(0, 0, WIDTH, height);
		this.sinceWiped = Infinity;
		this.texture.dispose();
		this.texture.needsUpdate = true;
	}

	/**
	 * A frame : the frost comes back a little everywhere, and the pointer (screen uv, 0..1, y down ; null when away)
	 * wipes it along its way
	 */
	public update(delta: number, pointer: { x: number; y: number } | null, active = true) {
		const { context, canvas } = this;
		// (no frost on the lens : nothing to draw, nothing to send to the GPU)
		if (!active) {
			this.asleep = true;
			this.last = null;
			return;
		}
		if (!this.iceAsked) {
			this.iceAsked = true;
			void loadTiled(gardenImage('frost')).then((map) => (this.ice.value = map));
		}
		let changed = false;
		if (this.asleep) {
			this.asleep = false;
			if (this.sinceWiped < Infinity) this.sinceWiped = WHOLE_AFTER;
		}
		// (whole, it stays as it is : sent again and again all winter, it took a phone a third of each frame for nothing)
		if (this.sinceWiped < Infinity) {
			this.sinceWiped += delta;
			const whole = this.sinceWiped >= WHOLE_AFTER;
			// (in whole steps of 1/255 : a canvas keeps 8 bits, smaller ones would be lost)
			this.refrozen = whole ? 1 : this.refrozen + delta * REFREEZE;
			if (this.refrozen >= STEP / 255) {
				context.globalCompositeOperation = 'source-over';
				context.fillStyle = `rgba(255, 255, 255, ${Math.min(1, this.refrozen).toFixed(4)})`;
				context.fillRect(0, 0, canvas.width, canvas.height);
				this.refrozen = 0;
				changed = true;
			}
			if (whole) this.sinceWiped = Infinity;
		}

		if (pointer) {
			const x = pointer.x * canvas.width;
			const y = pointer.y * canvas.height;
			const from = this.last ?? { x, y };
			const radius = RADIUS * canvas.width;
			const steps = Math.max(1, Math.ceil(Math.hypot(x - from.x, y - from.y) / (radius * 0.35)));
			context.globalCompositeOperation = 'destination-out';
			for (let i = 1; i <= steps; i++) {
				const px = from.x + ((x - from.x) * i) / steps;
				const py = from.y + ((y - from.y) * i) / steps;
				const gradient = context.createRadialGradient(px, py, 0, px, py, radius);
				gradient.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
				gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
				context.fillStyle = gradient;
				context.fillRect(px - radius, py - radius, radius * 2, radius * 2);
			}
			context.globalCompositeOperation = 'source-over';
			// (held still, it stays wiped there : sent only as it moves, or as the frost comes back around)
			if (!this.last || this.last.x !== x || this.last.y !== y) changed = true;
			this.last = { x, y };
			this.sinceWiped = 0;
		} else this.last = null;

		if (changed) this.texture.needsUpdate = true;
	}

	public dispose() {
		this.texture.dispose();
	}
}
