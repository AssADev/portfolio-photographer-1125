import {
	Fn,
	cos,
	float,
	floor,
	ivec2,
	max,
	mix,
	mod,
	screenCoordinate,
	sin,
	smoothstep,
	texture,
	textureLoad,
	uniform,
	vec2,
	vec4
} from 'three/tsl';
import { HalfFloatType, LinearFilter, NodeMaterial, QuadMesh, RenderTarget, RepeatWrapping, Vector2, type Renderer } from 'three/webgpu';

import { WIND } from '../config';
import { type Vec2, type Vec4, noise, u } from '../shared';

/** The wind's grid : its texels, how many across the fields' window (the rest of it wraps round) */
const SIZE = 160;
const ACROSS = 140;

/**
 * The wind over the lawn : gusts, broad patches of stronger wind, travelling down the wind across the grass, a slow
 * swirl turning them a little. Each texel holds how far the grass there is bent and how fast it moves : a spring,
 * pushed down by a gust, rising back when it has passed, a little past upright, never flapping to and fro. Drawn,
 * a pass a frame (no compute pass : WebGL has none), read by the blades (and what stands among them).
 */
export class Wind {
	private readonly targets: [RenderTarget, RenderTarget];
	private readonly quad: QuadMesh;
	/** The frame before, read by the next */
	private readonly before;
	private readonly state;
	private readonly cell = uniform(0.2);
	private readonly center = uniform(new Vector2());
	private readonly delta = uniform(0);
	/** 1 : from rest, every texel set to the wind's push at once (the first frame, a new window size) */
	private readonly settle = uniform(1);
	private flip = 0;

	constructor() {
		const make = () =>
			new RenderTarget(SIZE, SIZE, {
				type: HalfFloatType,
				wrapS: RepeatWrapping,
				wrapT: RepeatWrapping,
				minFilter: LinearFilter,
				magFilter: LinearFilter,
				generateMipmaps: false,
				depthBuffer: false
			});
		this.targets = [make(), make()];
		this.before = texture(this.targets[0].texture);
		this.state = texture(this.targets[0].texture);
		const material = new NodeMaterial();
		material.depthTest = material.depthWrite = false;
		material.fragmentNode = this.stepped();
		this.quad = new QuadMesh(material);
	}

	/** A frame : the window it follows (the fields'), how long since the last */
	public update(renderer: Renderer, delta: number) {
		const size = u.fieldSize.value;
		const cell = Math.max(size.x, size.y) / ACROSS;
		if (Math.abs(cell - this.cell.value) > 1e-4) this.settle.value = 1;
		this.cell.value = cell;
		const middleX = u.fieldOrigin.value.x + size.x / 2;
		const middleZ = u.fieldOrigin.value.y + size.y / 2;
		this.center.value.set(Math.round(middleX / cell) * cell, Math.round(middleZ / cell) * cell);
		this.delta.value = Math.min(delta, 1 / 30);
		this.before.value = this.targets[this.flip].texture;
		const target = renderer.getRenderTarget();
		renderer.setRenderTarget(this.targets[1 - this.flip]);
		this.quad.render(renderer);
		renderer.setRenderTarget(target);
		this.flip = 1 - this.flip;
		this.state.value = this.targets[this.flip].texture;
		this.settle.value = 0;
	}

	/** How far the grass is bent at a ground point, and which way (x, z ; about 0..1) */
	public bendAt(p: Vec2) {
		return this.state.sample(p.div(this.cell.mul(SIZE))).level(float(0)).xy as unknown as Vec2;
	}

	/** The wind's push at a point : the gusts, down the wind, turned a little by a slow swirl */
	private push(p: Vec2) {
		const along = p.dot(u.windDirection);
		const across = p.x.mul(u.windDirection.y).sub(p.y.mul(u.windDirection.x));
		const travelled = vec2(along.sub(u.windTravel), across.mul(0.5));
		const sample = (at: Vec2) => texture(noise.texture, at).level(float(0));
		// (broad gusts, each a patch of a few metres ; a finer stir within them)
		const broad = sample(travelled.div(WIND.waveScale * 3.2) as Vec2).r;
		const fine = sample(travelled.div(WIND.waveScale).add(vec2(0.31, 0.77)) as Vec2).g;
		const gust = smoothstep(0.42, 0.78, broad).mul(0.85).add(smoothstep(0.35, 0.75, fine).mul(0.25));
		// (the swirl : slow, broad, the gusts' way a little this side or that)
		const swirl = sample(p.div(WIND.waveScale * 5).add(u.windDirection.mul(u.time.mul(0.02))) as Vec2).b.sub(0.5).mul(1.1);
		const way = vec2(
			u.windDirection.x.mul(cos(swirl)).sub(u.windDirection.y.mul(sin(swirl))),
			u.windDirection.x.mul(sin(swirl)).add(u.windDirection.y.mul(cos(swirl)))
		);
		return way.mul(gust.add(0.12).mul(u.windStrength)) as Vec2;
	}

	private stepped() {
		const omega = Math.PI * 2 * WIND.gustSpring;
		return Fn(() => {
			const id = floor(screenCoordinate.xy).toVar();
			// (each texel keeps its place on the ground : the grid wraps round as the window moves)
			const origin = this.center.sub(this.cell.mul(SIZE / 2));
			const offset = mod(id.sub(floor(origin.div(this.cell))).add(SIZE * 4), SIZE);
			const world = origin.add(offset.add(0.5).mul(this.cell)) as Vec2;
			const target = this.push(world);
			const now = textureLoad(this.before, ivec2(id)) as unknown as Vec4;
			const bend = now.xy;
			const speed = now.zw;
			// A spring, damped : bent by the gust, rising back once it has passed
			const dt = this.delta;
			const pull = target.sub(bend).mul(omega * omega).sub(speed.mul(2 * WIND.gustDamping * omega));
			const nextSpeed = speed.add(pull.mul(dt));
			const nextBend = bend.add(nextSpeed.mul(dt));
			// (texels coming in at the far side, and all of them from rest, start as the wind pushes them)
			const edge = offset.sub(SIZE / 2).abs().div(SIZE / 2);
			const fresh = max(smoothstep(0.86, 0.97, max(edge.x, edge.y)), this.settle);
			const outBend = mix(nextBend, target, fresh);
			const outSpeed = mix(nextSpeed, vec2(0), fresh);
			return vec4(outBend, outSpeed);
		})();
	}

	public dispose() {
		this.targets.forEach((target) => target.dispose());
		(this.quad.material as NodeMaterial).dispose();
	}
}
