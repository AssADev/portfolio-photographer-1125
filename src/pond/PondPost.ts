import {
	Fn,
	abs,
	float,
	length,
	min,
	mix,
	pass,
	renderOutput,
	screenSize,
	screenUV,
	smoothstep,
	step,
	texture,
	uniform,
	vec2,
	vec4
} from 'three/tsl';
import { type Camera, RenderPipeline, type RenderTarget, type Scene, Vector2, type WebGPURenderer } from 'three/webgpu';

import { drawnBySoftware } from '../garden/gpu';
import { FROST, Frost } from '../garden/post/Frost';
import { pu } from './looks';
import { SHORE } from './shore';
import type { PondMaps } from './water';

/** (no ice until the baked one is there) */

/**
 * The frost on the lens, drawn over the pond in winter only : the scene is then drawn into a target, and read back
 * bent and veiled at the edges. The rest of the year the pond is drawn straight to the screen, and this costs nothing.
 */
export class PondPost {
	private readonly pipeline: RenderPipeline;
	public readonly amount = uniform(0);
	public readonly frost = new Frost();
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
				// (upright, as a phone is : it keeps to the edges there too, and bends what is behind it less. As wide as on a
				// wide screen, it met in the middle and cut the title's letters to pieces)
				const narrow = min(aspect, 1);
				const reach = this.amount.mul(FROST.reach).mul(narrow);
				const waver = texture(maps.noise, p.div(FROST.waverTile)).r;
				const { uv, veil, scratches } = this.frost.look(screen, p, size, reach, waver, narrow.mul(narrow));
				const seen = source.sample(uv).rgb;
				const frosted = this.frost.over(seen, pu.skyHorizon, veil, scratches);
				// (two sizes of wandering : wide bays, and a finer fraying along them)
				const wander = texture(maps.noise, p.div(SHORE.wide))
					.r.sub(0.5)
					.mul(SHORE.ragged * 1.45)
					.add(
						texture(maps.noise, p.div(SHORE.fine).add(vec2(0.37, 0.61)))
							.g.sub(0.5)
							.mul(SHORE.ragged * 0.55)
					);
				const place = length(screen.sub(this.shoreCenter).mul(vec2(aspect, 1))).add(wander);
				const inside = smoothstep(this.shoreFront.add(SHORE.soft), this.shoreFront.sub(SHORE.soft), place);
				const shown = mix(
					float(1),
					mix(inside.oneMinus(), inside, step(0, this.shoreMode)),
					abs(this.shoreMode)
				);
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
		this.frost.setSize(width, height, pixelRatio);
	}

	/** A frame : the frost's reach, the pointer wiping it (screen uv, y down ; null when away) */
	public update(delta: number, amount: number, pointer: { x: number; y: number } | null) {
		// (none where the processor draws, as on the garden : the whole image read twice more for it)
		if (drawnBySoftware()) amount = 0;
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
