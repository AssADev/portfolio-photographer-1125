import { texture } from 'three/tsl';
import { CanvasTexture, DataTexture, LinearFilter, NoColorSpace } from 'three/webgpu';

import { loadTiled } from '../textures';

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
	public setAspect(aspect: number) {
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
			void loadTiled('/assets/garden/frost.webp').then((map) => (this.ice.value = map));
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
