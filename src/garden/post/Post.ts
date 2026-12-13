import {
	Fn,
	Loop,
	abs,
	clamp,
	cos,
	dot,
	exp,
	float,
	fract,
	int,
	interleavedGradientNoise,
	length,
	log,
	max,
	min,
	mix,
	pass,
	rtt,
	sRGBTransferOETF,
	saturate,
	screenCoordinate,
	screenSize,
	screenUV,
	select,
	sign,
	sin,
	smoothstep,
	pow,
	sqrt,
	step,
	texture,
	uniform,
	uniformArray,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import {
	type Camera,
	RenderPipeline,
	type Scene,
	Vector2,
	Vector3,
	Vector4,
	type WebGPURenderer
} from 'three/webgpu';

import { CAMERA, OCCLUSION, TUNING } from '../config';
import { type Float, MAX_GLOWS, type Vec2, type Vec3, sampleNoise, u } from '../shared';
import { Frost } from './Frost';

export type PostSettings = { taps: number; samples: number };

/** The winter frost on the lens : lengths in 1080p px. Ice creeps in from the edges, breaking and veiling the image along its cracks */
const FROST = {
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
/** How blurred the lawn is under a project's page (half-resolution px : the depth of field's own limit) */
const VEIL_BLUR = 3.6;

/** (ice that never freezes, until the baked one is there) */

/** After the scene : depth of field (the scene's alpha is its view distance), firefly halos, vignette, frost, grain, dither */
export class Post {
	public readonly pipeline: RenderPipeline;
	public readonly focus = uniform(6);
	/** Px of the half-resolution image per unit from the focus, and its limit */
	public readonly aperture = uniform(4);
	public readonly maxRadius = uniform(4);
	/** Kept sharp before (x) and behind (y) the focus (units) */
	public readonly range = uniform(new Vector2(0.5, 3));
	public readonly grain = uniform(0.045);
	public readonly vignette = uniform(0.42);
	/** 0 the loader's paper, 1 the garden */
	public readonly reveal = uniform(1);
	public readonly paper = uniform(new Vector3(0.929, 0.906, 0.859));
	/** uv, radius, intensity */
	public readonly glows = uniformArray<'vec4'>(
		Array.from({ length: MAX_GLOWS }, () => new Vector4(0, 0, 0, 0)),
		'vec4'
	);
	public readonly frostAmount = uniform(0);
	/** A project's page over the lawn : how much (0..1), and its band (screen uv, down : soft in, whole, whole, soft out) */
	public readonly veil = uniform(0);
	public readonly veilBand = uniform(new Vector4(0, 0, 1, 1));
	public readonly frost = new Frost();
	/** Its mip level on this screen (about one texel per 1080p px) */
	private readonly iceLevel = uniform(0);
	private readonly texel = uniform(new Vector2(1, 1));
	/** Screen px a unit spans one unit from the eye */
	private readonly unitPixels = uniform(1000);
	private readonly frame = uniform(0);
	public stages?: Record<string, unknown>;

	constructor(renderer: WebGPURenderer, scene: Scene, camera: Camera, { taps, samples }: PostSettings) {
		const scenePass = pass(scene, camera, { samples });
		const source = scenePass.getTextureNode();

		// Circle of confusion (px), signed : < 0 before the focus, > 0 behind it
		const coc = (distance: Float) => {
			const offset = distance.sub(this.focus);
			const outside = max(offset.sub(this.range.y), 0).add(min(offset.add(this.range.x), 0));
			return clamp(
				outside.div(distance.max(0.01)).mul(this.aperture).mul(this.focus.div(4)),
				this.maxRadius.negate(),
				this.maxRadius
			);
		};

		// (the page's band : blurred as far out of focus, however near ; half-resolution px)
		const veiled = (uv: Vec2) =>
			smoothstep(this.veilBand.x, this.veilBand.y, uv.y)
				.mul(smoothstep(this.veilBand.w, this.veilBand.z, uv.y))
				.mul(this.veil)
				.mul(VEIL_BLUR);

		// Ambient occlusion : around each pixel, how much of what is near stands a little nearer the eye (half resolution,
		// a fixed spiral : smooth, never grainy)
		const occlusion = rtt(
			Fn(() => {
				const uv = screenUV;
				const here = source.sample(uv).a;
				const radius = this.unitPixels.mul(OCCLUSION.reach).div(here.max(0.5));
				const covered = float(0).toVar();
				Loop({ start: int(0), end: int((TUNING.occlusionTaps ?? OCCLUSION.taps)), type: 'int', condition: '<' }, ({ i }) => {
					const k = float(i).add(0.5);
					// (closer together near it : dark right where things touch, fading out wide)
					const r = pow(k.div((TUNING.occlusionTaps ?? OCCLUSION.taps)), 0.72).mul(radius).add(1.5);
					const theta = k.mul(2.39996323);
					const tap = source.sample(uv.add(vec2(cos(theta), sin(theta)).mul(r).mul(this.texel))).a;
					const step = here.sub(tap);
					covered.addAssign(
						smoothstep(OCCLUSION.touching[0], OCCLUSION.touching[1], step).mul(
							smoothstep(OCCLUSION.apart[1], OCCLUSION.apart[0], step)
						)
					);
				});
				const shade = float(1).sub(covered.div((TUNING.occlusionTaps ?? OCCLUSION.taps)).mul(OCCLUSION.strength).mul(1.6).min(OCCLUSION.strength));
				return vec4(shade, shade, shade, 1);
			})(),
			null,
			null,
			{ resolutionScale: 0.5 }
		);
		const occludedAt = (uv: Vec2) => {
			const o = this.texel.mul(1.5);
			return occlusion
				.sample(uv.add(o))
				.r.add(occlusion.sample(uv.sub(o)).r)
				.add(occlusion.sample(uv.add(vec2(o.x, o.y.negate()))).r)
				.add(occlusion.sample(uv.add(vec2(o.x.negate(), o.y))).r)
				.mul(0.25);
		};

		const prefilter = rtt(
			Fn(() => {
				const uv = screenUV;
				const o = this.texel.mul(0.5);
				const shade = occludedAt(uv);
				const a = source.sample(uv.add(vec2(o.x.negate(), o.y.negate())));
				const b = source.sample(uv.add(vec2(o.x, o.y.negate())));
				const c = source.sample(uv.add(vec2(o.x.negate(), o.y)));
				const d = source.sample(uv.add(vec2(o.x, o.y)));
				const ca = coc(a.a);
				const cb = coc(b.a);
				const cc = coc(c.a);
				const cd = coc(d.a);
				const nearest = min(min(ca, cb), min(cc, cd));
				const farthest = max(max(ca, cb), max(cc, cd));
				const chosen = max(mix(farthest, nearest, float(nearest.lessThan(0))), veiled(uv));
				// (weighted by their own blur : sharp pixels don't darken the bokeh around them)
				const w = (cocValue: Float) => float(1).div(abs(cocValue.sub(chosen)).add(1));
				const wa = w(ca);
				const wb = w(cb);
				const wc = w(cc);
				const wd = w(cd);
				const color = a.rgb
					.mul(wa)
					.add(b.rgb.mul(wb))
					.add(c.rgb.mul(wc))
					.add(d.rgb.mul(wd))
					.div(wa.add(wb).add(wc).add(wd))
					.mul(shade);
				return vec4(color, chosen);
			})(),
			null,
			null,
			{ resolutionScale: 0.5 }
		);

		// Behind the focus a tap counts only as far as both blurs reach ; in front it spills over everything
		const gather = rtt(
			Fn(() => {
				const uv = screenUV;
				const center = prefilter.sample(uv);
				const halfTexel = this.texel.mul(2);
				const background = vec4(0).toVar();
				const foreground = vec4(0).toVar();
				const count = float(taps);
				Loop({ start: int(0), end: int(taps), type: 'int', condition: '<' }, ({ i }) => {
					const k = float(i).add(0.5);
					const radius = sqrt(k.div(count)).mul(this.maxRadius);
					const theta = k.mul(2.39996323);
					const offset = vec2(radius.mul(cos(theta)), radius.mul(sin(theta)));
					const tap = prefilter.sample(uv.add(offset.mul(halfTexel)));
					const margin = float(1.25);
					const bgCoc = max(min(tap.a, center.a), 0);
					const bgWeight = saturate(bgCoc.sub(radius).add(margin).div(margin));
					const fgWeight = saturate(tap.a.negate().sub(radius).add(margin).div(margin));
					background.addAssign(vec4(tap.rgb, 1).mul(bgWeight));
					foreground.addAssign(vec4(tap.rgb, 1).mul(fgWeight));
				});
				const bg = background.rgb.div(max(background.a, 1e-4));
				const fg = foreground.rgb.div(max(foreground.a, 1e-4));
				const fgAlpha = saturate(foreground.a.mul(Math.PI).div(count));
				const color = mix(select(background.a.greaterThan(1e-4), bg, center.rgb), fg, fgAlpha);
				return vec4(color, fgAlpha);
			})(),
			null,
			null,
			{ resolutionScale: 0.5 }
		);

		// (in development : its stages, to measure them one by one)
		if (import.meta.env.DEV) this.stages = { source, occlusion, prefilter, gather };

		this.pipeline = new RenderPipeline(
			renderer,
			Fn(() => {
				const screen = screenUV;
				const aspect = screenSize.x.div(screenSize.y);

				const size = vec2(aspect.mul(1080), 1080);
				const p = screen.mul(size);
				const edges = min(p, size.sub(p));
				const reach = this.frostAmount.mul(this.reveal).mul(FROST.reach);
				const k = max(reach.mul((FROST.corners - 1) / Math.LN2), 1);
				// (a soft minimum : lower than both where they are alike, along the corners)
				const distance = min(edges.x, edges.y).sub(
					log(
						exp(abs(edges.x.sub(edges.y)).div(k).negate()).add(1)
					).mul(k)
				);
				const waver = sampleNoise(p.div(FROST.waverTile)).r.sub(0.5).mul(6);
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
				const bend = vec2(
					slope.x.mul(Math.cos(FROST.angle)).add(slope.y.mul(Math.sin(FROST.angle))),
					slope.y.mul(Math.cos(FROST.angle)).sub(slope.x.mul(Math.sin(FROST.angle)))
				);
				const shift = bend.mul(frozen.mul(thick.mul(1 - FROST.bendFilm).add(FROST.bendFilm)).mul(FROST.refraction)).div(size);
				// (mirrored at the edges : a read pushed past them shows the frame continued)
				const uv = vec2(1).sub(abs(vec2(1).sub(abs(screen.add(shift))))) as Vec2;

				const sharp = source.sample(uv);
				const cocHere = max(coc(sharp.a), veiled(uv));
				const contact = occludedAt(uv);

				const t = this.texel.mul(1);
				const blurred = gather
					.sample(uv.add(vec2(t.x, t.y)))
					.add(gather.sample(uv.add(vec2(t.x.negate(), t.y))))
					.add(gather.sample(uv.add(vec2(t.x, t.y.negate()))))
					.add(gather.sample(uv.add(vec2(t.x.negate(), t.y.negate()))))
					.mul(0.25);
				const amount = max(smoothstep(0.6, 2.2, abs(cocHere)), blurred.a);
				const focused = mix(sharp.rgb.mul(contact), blurred.rgb, amount) as Vec3;

				let halo: Vec3 = vec3(0);
				for (let i = 0; i < MAX_GLOWS; i++) {
					const glow = this.glows.element(i);
					const d = uv.sub(glow.xy).mul(vec2(aspect, 1));
					const fall = exp(dot(d, d).div(glow.z.mul(glow.z).max(1e-6)).negate());
					halo = halo.add(vec3(1, 0.72, 0.26).mul(fall.mul(glow.w)));
				}
				const lit = focused.add(halo.mul(0.55)).min(vec3(4));

				const scattered = vec3(dot(lit, vec3(0.2126, 0.7152, 0.0722)))
					.mul(FROST.gain)
					.add(u.skyColor.mul(FROST.light))
					.mul(vec3(...FROST.tint));
				const frosted = mix(lit, scattered, veil).add(scattered.mul(scratches)) as Vec3;

				const centered = uv.sub(0.5).mul(vec2(aspect, 1).mul(0.85));
				const vignette = float(1).sub(smoothstep(0.25, 0.95, length(centered)).mul(this.vignette));
				const o = this.texel.mul(9);
				const wide = gather
					.sample(uv.add(o))
					.add(gather.sample(uv.sub(o)))
					.add(gather.sample(uv.add(vec2(o.x, o.y.negate()))))
					.add(gather.sample(uv.add(vec2(o.x.negate(), o.y))))
					.rgb.mul(0.25);
				const bloom = max(wide.sub(0.88), vec3(0)).mul(0.18);
				// (a warm tint rather than a veil : it never pales the lawn)
				const fromSun = uv.sub(vec2(0.02, -0.12)).mul(vec2(aspect, 1));
				const wash = exp(dot(fromSun, fromSun).mul(-2.2)).mul(float(1).sub(u.dusk)).mul(0.1);
				const aired = frosted.mul(mix(vec3(1), vec3(1.05, 1.0, 0.92), wash.mul(4))).add(bloom) as Vec3;
				// A photographer's Orton : a screen-blended blur of the image over itself
				const glow = wide.mul(smoothstep(0.5, 0.95, dot(wide, vec3(0.3, 0.59, 0.11)))).mul(0.12);
				const dreamy = vec3(1).sub(vec3(1).sub(aired).mul(vec3(1).sub(glow))) as Vec3;
				const shown = clamp(dreamy.mul(vignette), 0, 1);
				// (the bare paper, where the lawn has not grown, comes out as the site's own paper colour : not
				// lightened
				// by the dream nor darkened by the vignette)
				const sitePaper = u.paper as unknown as Vec3;
				const bare = float(1).sub(smoothstep(0.004, 0.03, length(sharp.rgb.sub(sitePaper))));
				const encoded = mix(sRGBTransferOETF(shown) as Vec3, sRGBTransferOETF(sitePaper) as Vec3, bare) as Vec3;
				const paper = this.paper;
				const ragged = interleavedGradientNoise(screenCoordinate.xy.mul(0.25)).mul(0.12);
				const revealed = mix(paper, encoded, smoothstep(0, 1, this.reveal.mul(1.12).sub(ragged)));

				const lum = dot(revealed, vec3(0.299, 0.587, 0.114));
				const grainNoise = interleavedGradientNoise(
					screenCoordinate.xy.add(fract(this.frame.mul(0.618)).mul(97))
				).sub(0.5);
				const grained = revealed.add(grainNoise.mul(this.grain).mul(float(1).sub(abs(lum.sub(0.5)).mul(1.4))));
				const n = interleavedGradientNoise(screenCoordinate.xy.add(41.3)).mul(2).sub(1);
				const dither = sign(n)
					.mul(float(1).sub(sqrt(float(1).sub(abs(n)))))
					.div(255);
				return vec4(grained.add(dither), 1);
			})()
		);
		this.pipeline.outputColorTransform = false;
	}

	public setSize(width: number, height: number, pixelRatio: number, fov: number = CAMERA.fov) {
		this.texel.value.set(1 / (width * pixelRatio), 1 / (height * pixelRatio));
		this.unitPixels.value = (height * pixelRatio) / (2 * Math.tan(((fov / 2) * Math.PI) / 180));
		this.iceLevel.value = Math.max(0, Math.log2((1080 / (height * pixelRatio)) * (512 / FROST.tile)));
		this.frost.setAspect(width / height);
	}

	public render() {
		this.frame.value = (this.frame.value + 1) % 1000;
		this.pipeline.render();
	}

	public dispose() {
		this.pipeline.dispose();
		this.frost.dispose();
	}
}
