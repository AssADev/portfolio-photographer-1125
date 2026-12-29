import {
	Fn,
	If,
	Loop,
	abs,
	clamp,
	cos,
	dot,
	exp,
	float,
	floor,
	fract,
	int,
	interleavedGradientNoise,
	length,
	max,
	min,
	mix,
	pass,
	pow,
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
	sqrt,
	textureSize,
	uniform,
	uniformArray,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import {
	type Camera,
	Color,
	RenderPipeline,
	type RenderTarget,
	type Scene,
	Vector2,
	Vector4,
	type WebGPURenderer
} from 'three/webgpu';

import { CAMERA, OCCLUSION } from '../config';
import { FIREFLY } from '../dusk';
import { type Float, MAX_GLOWS, type Vec2, type Vec3, sampleNoise, u } from '../shared';
import { FROST, Frost } from './Frost';

/** sRGB's curve by square roots, within a hundredth of it : a power, for each colour of each pixel, is slow on a processor */
const quickSRGB = (color: Vec3) => {
	const root = sqrt(color).toVar();
	const fourth = sqrt(root).toVar();
	return max(root.mul(0.585122).add(fourth.mul(0.78314)).sub(sqrt(fourth).mul(0.368263)), vec3(0)) as Vec3;
};

/** `plain` : no blur nor shade of its own, nothing read more than once per pixel (the processor draws : half its time went there) */
type PostSettings = { taps: number; occlusionTaps: number; samples: number; plain?: boolean };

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
	/** uv, radius, intensity */
	public readonly glows = uniformArray<'vec4'>(
		Array.from({ length: MAX_GLOWS }, () => new Vector4(0, 0, 0, 0)),
		'vec4'
	);
	public readonly frostAmount = uniform(0);
	public readonly golden = uniform(0);
	/** 1 while some of the loader's paper lies bare (its own colour kept there), 0 once the lawn is over all of it */
	public readonly papered = uniform(1);
	public readonly frost = new Frost();
	/** Its mip level on this screen (about one texel per 1080p px) */
	private readonly texel = uniform(new Vector2(1, 1));
	/** Screen px a unit spans one unit from the eye */
	private readonly unitPixels = uniform(1000);
	private readonly frame = uniform(0);
	/** The site's own paper, as the screen shows it */
	private readonly paper = uniform(new Color());
	public stages?: Record<string, unknown>;

	/** What the scene is drawn into */
	public readonly target: RenderTarget;

	constructor(
		renderer: WebGPURenderer,
		scene: Scene,
		camera: Camera,
		{ taps, occlusionTaps, samples, plain = false }: PostSettings
	) {
		const scenePass = pass(scene, camera, { samples });
		this.target = scenePass.renderTarget;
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

		// (0..1, another for each of sixteen pixels side by side, four by four)
		const inTurn = () => {
			const half = (at: Vec2) => fract(at.x.mul(0.5).add(at.y.mul(at.y).mul(0.75)));
			const at = floor(screenCoordinate.xy) as Vec2;
			return half(floor(at.mul(0.5)) as Vec2)
				.mul(0.25)
				.add(half(at));
		};

		// Ambient occlusion : around each pixel, how much of what is near stands a little nearer the eye (half resolution).
		// Each pixel looks at other points of the same spiral than those around it, sixteen of them read together
		// (`occludedAt`) : all at the same ones, a sheet's edge came out again and again beside it, squares within squares
		const touching = (step: Float) =>
			smoothstep(OCCLUSION.touching[0], OCCLUSION.touching[1], step).mul(
				smoothstep(OCCLUSION.apart[1], OCCLUSION.apart[0], step)
			);
		const occlusion = rtt(
			Fn(() => {
				const uv = screenUV;
				const here = source.sample(uv).a;
				const radius = this.unitPixels.mul(OCCLUSION.reach).div(here.max(0.5));
				const covered = float(0).toVar();
				const counted = float(0).toVar();
				const phase = inTurn().toVar();
				Loop({ start: int(0), end: int(occlusionTaps), type: 'int', condition: '<' }, ({ i }) => {
					const k = float(i).add(phase);
					// (closer together near it : dark right where things touch, fading out wide)
					const r = pow(k.div(occlusionTaps), 0.72).mul(radius).add(1.5);
					const theta = k.mul(2.39996323);
					const aside = vec2(cos(theta), sin(theta)).mul(r).mul(this.texel);
					const step = here.sub(source.sample(uv.add(aside)).a);
					counted.addAssign(step.greaterThan(OCCLUSION.aside * -0.7).select(1, 0));
					covered.addAssign(touching(step));
					// (a sheet held well over the ground hides what lies there : taken to go on as it comes, from the other
					// side of here. Left out, the ground was paler all around a print, a light that went and came at once
					// with it, as its picture flew off to its project and back)
					If(step.greaterThan(OCCLUSION.apart[0]), () => {
						const across = source.sample(uv.sub(aside)).level(int(0)).a;
						covered.addAssign(
							touching(across.sub(here)).mul(smoothstep(OCCLUSION.apart[0], OCCLUSION.apart[1], step))
						);
					});
				});
				const shade = float(1).sub(
					covered.div(counted.max(4)).mul(OCCLUSION.strength).mul(1.6).min(OCCLUSION.strength)
				);
				return vec4(shade, here, 0, 1);
			})(),
			null,
			null,
			{ resolutionScale: 0.5 }
		);
		// (read twice as large as it is drawn, only from what lies as far from the eye as here : the ground's shade spilt over
		// the prints' edges, in black dashes along them)
		const occludedAt = (uv: Vec2, here: Float) => {
			// (from the corner between its texels nearest to here : four taps, each four texels, the sixteen once each)
			const size = vec2(textureSize(occlusion, int(0)) as unknown as Vec2);
			const corner = floor(uv.mul(size).add(0.5));
			const total = vec2(0, 0).toVar();
			for (const [x, y] of [
				[1, 1],
				[-1, -1],
				[1, -1],
				[-1, 1]
			]) {
				const tap = occlusion.sample(corner.add(vec2(x, y)).div(size) as Vec2);
				const weight = float(1).div(abs(tap.g.sub(here)).mul(60).add(0.05));
				total.addAssign(vec2(tap.r.mul(weight), weight));
			}
			return total.x.div(total.y);
		};

		const prefilter = rtt(
			Fn(() => {
				const uv = screenUV;
				const o = this.texel.mul(0.5);
				const shade = occludedAt(uv, source.sample(uv).a);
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
				const chosen = mix(farthest, nearest, float(nearest.lessThan(0)));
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
				// (upright, as a phone is : it keeps to the edges there too, and bends what is behind it less, as over the pond.
				// As wide as on a wide screen, it met in the middle and cut the prints to pieces)
				const narrow = min(aspect, 1);
				const reach = this.frostAmount.mul(this.reveal).mul(FROST.reach).mul(narrow);
				const ice = plain
					? null
					: this.frost.look(
							screen,
							p,
							size,
							reach,
							sampleNoise(p.div(FROST.waverTile)).r,
							narrow.mul(narrow)
						);
				const uv = ice?.uv ?? screen;

				const sharp = source.sample(uv);
				const focus = () => {
					const cocHere = coc(sharp.a);
					const contact = occludedAt(uv, sharp.a);
					const t = this.texel.mul(1);
					const blurred = gather
						.sample(uv.add(vec2(t.x, t.y)))
						.add(gather.sample(uv.add(vec2(t.x.negate(), t.y))))
						.add(gather.sample(uv.add(vec2(t.x, t.y.negate()))))
						.add(gather.sample(uv.add(vec2(t.x.negate(), t.y.negate()))))
						.mul(0.25);
					const amount = max(smoothstep(0.6, 2.2, abs(cocHere)), blurred.a);
					return mix(sharp.rgb.mul(contact), blurred.rgb, amount) as Vec3;
				};
				const focused = plain ? (sharp.rgb as Vec3) : focus();

				let halo: Vec3 = vec3(0);
				for (let i = 0; i < MAX_GLOWS; i++) {
					const glow = this.glows.element(i);
					const d = uv.sub(glow.xy).mul(vec2(aspect, 1));
					const away = dot(d, d).div(glow.z.mul(glow.z).max(1e-6));
					const near = saturate(float(1).sub(away.mul(0.3)));
					const fall = plain ? near.mul(near).mul(near) : exp(away.negate());
					halo = halo.add(vec3(...FIREFLY.halo).mul(fall.mul(glow.w)));
				}
				// (their halos one over another : never much more than one)
				const gathered = halo.div(sqrt(halo.r.mul(halo.r).add(1)));
				const lit = focused.add(gathered.mul(FIREFLY.haze)).min(vec3(4)) as Vec3;

				const frosted = ice ? this.frost.over(lit, u.skyColor, ice.veil, ice.scratches) : lit;

				const centered = uv.sub(0.5).mul(vec2(aspect, 1).mul(0.85));
				const vignette = float(1).sub(smoothstep(0.25, 0.95, length(centered)).mul(this.vignette));
				const around = () => {
					const o = this.texel.mul(9);
					return gather
						.sample(uv.add(o))
						.add(gather.sample(uv.sub(o)))
						.add(gather.sample(uv.add(vec2(o.x, o.y.negate()))))
						.add(gather.sample(uv.add(vec2(o.x.negate(), o.y))))
						.rgb.mul(0.25);
				};
				const wide = plain ? (sharp.rgb as Vec3) : around();
				const bloom = max(wide.sub(0.88), vec3(0)).mul(0.18);
				// (a warm tint rather than a veil : it never pales the lawn)
				const fromSun = uv.sub(vec2(0.02, -0.12)).mul(vec2(aspect, 1));
				const wash = exp(dot(fromSun, fromSun).mul(-2.2))
					.mul(float(1).sub(u.dusk))
					.mul(this.golden.mul(0.12).add(0.1));
				const aired = frosted.mul(mix(vec3(1), vec3(1.05, 1.0, 0.92), wash.mul(4))).add(bloom) as Vec3;
				// A photographer's Orton : a screen-blended blur of the image over itself
				const glow = wide.mul(smoothstep(0.5, 0.95, dot(wide, vec3(0.3, 0.59, 0.11)))).mul(0.12);
				const dreamy = vec3(1).sub(vec3(1).sub(aired).mul(vec3(1).sub(glow))) as Vec3;
				const shown = clamp(dreamy.mul(vignette), 0, 1);
				// (the bare paper, where the lawn has not grown, comes out as the site's own paper colour : not
				// lightened
				// by the dream nor darkened by the vignette)
				const sitePaper = u.paper as unknown as Vec3;
				const bare = float(1)
					.sub(smoothstep(0.004, 0.03, length(sharp.rgb.sub(sitePaper))))
					.mul(this.papered);
				const encode = plain ? quickSRGB : (color: Vec3) => sRGBTransferOETF(color) as Vec3;
				const paper = this.paper as unknown as Vec3;
				const encoded = mix(encode(shown as Vec3), paper, bare) as Vec3;
				const ragged = interleavedGradientNoise(screenCoordinate.xy.mul(0.25)).mul(0.12);
				const revealed = mix(paper, encoded, smoothstep(0, 1, this.reveal.mul(1.12).sub(ragged)));

				if (plain) return vec4(revealed, 1);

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
		this.frost.setSize(width, height, pixelRatio);
	}

	public render() {
		this.paper.value.copy(u.paper.value).convertLinearToSRGB();
		this.frame.value = (this.frame.value + 1) % 1000;
		this.pipeline.render();
	}

	public dispose() {
		this.pipeline.dispose();
		this.frost.dispose();
	}
}
