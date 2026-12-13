import { Fn, abs, exp, float, length, log, max, min, mix, pass, renderOutput, saturate, screenSize, screenUV, smoothstep, step, texture, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { type Camera, type RenderTarget, Vector2, RenderPipeline, type Scene, type WebGPURenderer } from 'three/webgpu';

import { Frost } from '../garden/post/Frost';
import type { Vec2, Vec3 } from '../garden/shared';

import { pu } from './looks';
import { SHORE } from './shore';
import type { PondMaps } from './water';

/** The winter frost on the lens, as the garden's (lengths in 1080p px) : ice creeping in from the edges, wiped by the pointer */
const FROST = {
	reach: 124,
	corners: 2.1,
	front: 0.7,
	waver: 0.3,
	waverTile: 900,
	waverMax: 0.6,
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

/** (no ice until the baked one is there) */

/**
 * The frost on the lens, drawn over the pond in winter only : the scene is then drawn into a target, and read back
 * bent and veiled at the edges. The rest of the year the pond is drawn straight to the screen, and this costs nothing.
 */
export class PondPost {
	private readonly pipeline: RenderPipeline;
	public readonly amount = uniform(0);
	public readonly frost = new Frost();
	private readonly iceLevel = uniform(0);
	/** 1 : shown inside the round, -1 : outside it, 0 : all of it */
	public readonly shoreMode = uniform(0);
	/** The round's middle (screen uv, y down) and its front (screen heights) */
	public readonly shoreCenter = uniform(new Vector2(0.5, 0.5));
	public readonly shoreFront = uniform(-1);

	/** The scene drawn into, when the frost or the shore's round is on */
	public readonly target: RenderTarget;

	constructor(renderer: WebGPURenderer, scene: Scene, camera: Camera, maps: PondMaps) {
		const scenePass = pass(scene, camera);
		this.target = scenePass.renderTarget;
		const source = scenePass.getTextureNode();

		this.pipeline = new RenderPipeline(
			renderer,
			Fn(() => {
				const screen = screenUV;
				const aspect = screenSize.x.div(screenSize.y);
				const size = vec2(aspect.mul(1080), 1080);
				const p = screen.mul(size);
				const edges = min(p, size.sub(p));
				// (upright, as a phone is : it keeps to the edges there too, and bends what is behind it less. As wide as on a
				// wide screen, it met in the middle and cut the title's letters to pieces)
				const narrow = min(aspect, 1);
				const reach = this.amount.mul(FROST.reach).mul(narrow);
				const k = max(reach.mul((FROST.corners - 1) / Math.LN2), 1);
				// (a soft minimum : lower than both where they are alike, along the corners)
				const distance = min(edges.x, edges.y).sub(log(exp(abs(edges.x.sub(edges.y)).div(k).negate()).add(1)).mul(k));
				const waver = texture(maps.noise, p.div(FROST.waverTile)).r.sub(0.5).mul(6);
				const front = reach.mul(waver.mul(FROST.waver).clamp(-FROST.waverMax, FROST.waverMax).add(1));
				const wiped = texture(this.frost.texture, screen).a;
				const depth = saturate(front.sub(distance).div(max(reach.mul(FROST.front), 1))).mul(wiped);
				const icy = step(1e-4, depth);
				const q = vec2(
					p.x.mul(Math.cos(FROST.angle)).sub(p.y.mul(Math.sin(FROST.angle))),
					p.x.mul(Math.sin(FROST.angle)).add(p.y.mul(Math.cos(FROST.angle)))
				)
					.div(FROST.tile)
					.add(vec2(FROST.offset[0], FROST.offset[1]));
				const ice = this.frost.ice.sample(q).level(this.iceLevel);
				const frozen = saturate(depth.sub(ice.g).div(FROST.edge).add(0.5)).mul(icy);
				const thick = saturate(depth.sub(this.frost.ice.sample(q).level(this.iceLevel.add(2)).g).div(FROST.thickness));
				const matte = smoothstep(FROST.matteFrom, 1, depth).mul(FROST.matte);
				const veil = saturate(frozen.mul(FROST.film).add(thick.mul(1 - FROST.film)).add(matte))
					.mul(FROST.white)
					.mul(icy);
				const scratches = ice.r.mul(frozen).mul(FROST.scratches);
				const slope = ice.zw.mul(2).sub(1);
				const bend = vec2(
					slope.x.mul(Math.cos(FROST.angle)).add(slope.y.mul(Math.sin(FROST.angle))),
					slope.y.mul(Math.cos(FROST.angle)).sub(slope.x.mul(Math.sin(FROST.angle)))
				);
				const shift = bend.mul(frozen.mul(thick.mul(1 - FROST.bendFilm).add(FROST.bendFilm)).mul(narrow.mul(narrow).mul(FROST.refraction))).div(size);
				// (mirrored at the edges : a read pushed past them shows the frame continued)
				const uv = vec2(1).sub(abs(vec2(1).sub(abs(screen.add(shift))))) as Vec2;
				const seen = source.sample(uv).rgb;
				const scattered = vec3(seen.dot(vec3(0.2126, 0.7152, 0.0722)))
					.mul(FROST.gain)
					.add(pu.skyHorizon.mul(FROST.light))
					.mul(vec3(...FROST.tint));
				const frosted = mix(seen, scattered, veil).add(scattered.mul(scratches)) as Vec3;
				// (two sizes of wandering : wide bays, and a finer fraying along them)
				const wander = texture(maps.noise, p.div(SHORE.wide))
					.r.sub(0.5)
					.mul(SHORE.ragged * 1.45)
					.add(texture(maps.noise, p.div(SHORE.fine).add(vec2(0.37, 0.61))).g.sub(0.5).mul(SHORE.ragged * 0.55));
				const place = length(screen.sub(this.shoreCenter).mul(vec2(aspect, 1))).add(wander);
				const inside = smoothstep(this.shoreFront.add(SHORE.soft), this.shoreFront.sub(SHORE.soft), place);
				const shown = mix(float(1), mix(inside.oneMinus(), inside, step(0, this.shoreMode)), abs(this.shoreMode));
				// (the canvas is see-through : its colour weighed by how much of it shows)
				const out = renderOutput(vec4(frosted, 1));
				return vec4(out.rgb.mul(shown), shown);
			})()
		);
		this.pipeline.outputColorTransform = false;
	}

	public get active() {
		return this.amount.value > 0.001 || this.shoreMode.value !== 0;
	}

	public setSize(width: number, height: number, pixelRatio: number) {
		this.iceLevel.value = Math.max(0, Math.log2((1080 / (height * pixelRatio)) * (512 / FROST.tile)));
		this.frost.setAspect(width / height);
	}

	/** A frame : the frost's reach, the pointer wiping it (screen uv, y down ; null when away) */
	public update(delta: number, amount: number, pointer: { x: number; y: number } | null) {
		this.amount.value = amount;
		// (only with some frost on the lens : in other seasons, it was sent to the GPU fifteen times a second, unseen)
		this.frost.update(delta, pointer, amount > 0.001);
	}

	public render() {
		this.pipeline.render();
	}

	public dispose() {
		this.pipeline.dispose();
		this.frost.dispose();
	}
}
