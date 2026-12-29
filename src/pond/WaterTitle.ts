import {
	If,
	float,
	mix,
	saturate,
	max,
	screenSize,
	screenUV,
	sin,
	smoothstep,
	texture,
	uniform,
	vec2,
	vec3
} from 'three/tsl';
import {
	DataTexture,
	LinearFilter,
	LinearMipmapLinearFilter,
	MathUtils,
	NoColorSpace,
	RedFormat,
	Vector4
} from 'three/webgpu';

import type { WaterTitle as Title, TitleInk } from '#stores/pond.ts';

import type { Float, Vec2, Vec3 } from '../garden/shared';
import { pu } from './looks';
import type { PondMaps } from './water';

/** (no title yet ; filtered as the titles are : a shader made with it has their sampler) */
const NOTHING = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
NOTHING.minFilter = NOTHING.magFilter = LinearFilter;
NOTHING.needsUpdate = true;

/**
 * How much the water moves its letters (screen heights) : the rings of the pointer and of what is laid on it (per slope,
 * and at most), the wind's short waves (per slope : barely, they would fray the thin strokes), the swell, the slow
 * wandering of the whole, the stir as a title comes
 */
const BEND = { rings: 0.07, most: 0.013, wind: 0.002, swell: 0.0026, wander: 0.0042, stir: 0.017 };
/** How far its letters spread, stirred (screen heights) : soft, as seen through troubled water */
const SPREAD = 0.013;
/** How quickly it follows what the page asks for (per second) */
const FOLLOW = 5;
/**
 * The page scrolled, the pond runs under the letters and the still pointer draws a wake through them : what is left of
 * the ripples' bend then, from which pace on (screens per second), and how quickly it comes back (per second)
 */
const SCROLLED = { least: 0.12, pace: 0.5, back: 1.6 };

/** Where the letters are read around a point, softened : a turned square, then a wider one (shares of `SPREAD`) */
const AROUND = [
	[0.38, 0.16],
	[-0.16, 0.38],
	[-0.38, -0.16],
	[0.16, -0.38],
	[0.35, 0.94],
	[-0.94, 0.35],
	[-0.35, -0.94],
	[0.94, -0.35]
] as const;

/**
 * The slow flow the letters lie in, at `p` (m), about -1..1 : smooth everywhere, so that a stroke bends and never
 * breaks (read from a coarse noise, its squares folded the letters along straight lines)
 */
const wandering = (p: Vec2, t: Float = pu.time as unknown as Float) =>
	vec2(
		sin(
			p.y
				.mul(4.3)
				.add(sin(p.x.mul(2.1).add(t.mul(0.11))).mul(1.1))
				.add(t.mul(0.17))
		),
		sin(
			p.x
				.mul(3.7)
				.add(sin(p.y.mul(2.9).sub(t.mul(0.09))).mul(1.2))
				.sub(t.mul(0.13))
		)
	) as Vec2;
/** The same, tighter and quicker : the water stirred, as a title comes or goes */
const stirring = (p: Vec2) => {
	const t = pu.time;
	return vec2(
		sin(
			p.y
				.mul(10.5)
				.add(sin(p.x.mul(6.1).add(t.mul(0.5))).mul(1.1))
				.add(t.mul(0.9))
		).add(sin(p.y.mul(19).sub(p.x.mul(7)).sub(t.mul(1.3))).mul(0.3)),
		sin(
			p.x
				.mul(9.2)
				.add(sin(p.y.mul(6.7).sub(t.mul(0.6))).mul(1.1))
				.sub(t.mul(0.8))
		).add(sin(p.x.mul(17).add(p.y.mul(8)).add(t.mul(1.2))).mul(0.3))
	) as Vec2;
};

/**
 * The page's titles, written in the water, a little under its face : at the screen's middle wherever the pond is
 * scrolled to, bent by the ripples and a slow swell, under the fish and the pads. One comes up out of the troubled
 * water (stirred, blurred), and goes back to it ; the next waits until the one before is gone.
 */
export class WaterTitle {
	private readonly map = texture(NOTHING);
	/** Its middle and its size on screen (uv, y down) */
	private readonly box = uniform(new Vector4(0.5, 0.5, 1, 1));
	public readonly amount = uniform(0);
	/** How much it is moved : small letters less (a few words lost in a wave are not read) */
	private readonly give = uniform(1);
	/** How far the pond is scrolled (m) : the swell keeps to the screen, as the words do, it does not run through them */
	private readonly along = uniform(0);
	/** How much the ripples bend them (less while the page is scrolled) */
	private readonly steady = uniform(1);
	private scrolled: number | null = null;
	private readonly textures = new Map<TitleInk, DataTexture>();
	private shown: Title | null = null;
	private wanted: Title | null = null;
	private goal = 0;

	public ask(title: Title | null, amount: number) {
		this.wanted = title;
		this.goal = title ? amount : 0;
	}

	/** `width`, `height` : the canvas's (CSS px) ; `screens` : how far it is scrolled, each `metres` of water high */
	public update(delta: number, width: number, height: number, screens: number, metres: number) {
		const pace = Math.abs(screens - (this.scrolled ?? screens)) / Math.max(delta, 1e-3);
		this.scrolled = screens;
		this.along.value = screens * metres;
		const steady = MathUtils.lerp(1, SCROLLED.least, MathUtils.clamp(pace / SCROLLED.pace, 0, 1));
		this.steady.value = MathUtils.damp(
			this.steady.value,
			steady,
			steady < this.steady.value ? 14 : SCROLLED.back,
			delta
		);
		const same = this.wanted?.ink === this.shown?.ink;
		// (one that goes by with the page goes on with it as it fades, and is gone once off the screen : the page scrolled
		// fast, it stayed there, over what came next)
		if (!same && this.shown?.now) {
			const top = this.shown.now() ?? this.shown.top;
			this.shown = { ...this.shown, top };
			if (top > height || top + this.shown.height < 0) this.amount.value = 0;
		}
		const goal = same ? this.goal : 0;
		this.amount.value = MathUtils.damp(this.amount.value, goal, FOLLOW, delta);
		if (Math.abs(this.amount.value - goal) < 0.002) this.amount.value = goal;
		if (!same && this.amount.value < 0.01) {
			this.shown = this.wanted;
			this.map.value = this.shown ? this.textureOf(this.shown.ink) : NOTHING;
		}
		// (the same words, elsewhere on screen : the window resized)
		if (same) this.shown = this.wanted;
		const title = this.shown;
		if (!title) return;
		this.give.value = MathUtils.clamp(title.size / height / 0.2, 0.3, 1);
		this.box.value.set(
			(title.left + title.width / 2) / width,
			(title.top + title.height / 2) / height,
			title.width / width,
			title.height / height
		);
	}

	/** A point of the water as if the pond were not scrolled */
	private onScreen(ground: Vec2) {
		return vec2(ground.x, ground.y.sub(this.along)) as unknown as Vec2;
	}

	private textureOf(ink: TitleInk) {
		const known = this.textures.get(ink);
		if (known) return known;
		// (those of another layout, the window resized : let go)
		if (this.textures.size > 12) {
			for (const [key, old] of this.textures) {
				if (key === this.shown?.ink) continue;
				old.dispose();
				this.textures.delete(key);
			}
		}
		const made = new DataTexture(ink.pixels, ink.width, ink.height, RedFormat);
		made.needsUpdate = true;
		made.colorSpace = NoColorSpace;
		made.generateMipmaps = true;
		made.minFilter = LinearMipmapLinearFilter;
		made.magFilter = LinearFilter;
		made.anisotropy = 4;
		this.textures.set(ink, made);
		return made;
	}

	/** About the title on screen, as far as its letters are ever moved and their shade falls */
	public about() {
		const away = screenUV.sub(this.box.xy).abs().sub(this.box.zw.mul(0.5)).mul(vec2(screenSize.x.div(screenSize.y), 1));
		return max(away.x, away.y).lessThan(0.08);
	}

	/** How much of a title is there at `p`, as it comes or goes : in wide soft patches, its letters never in crumbs */
	private coming(maps: PondMaps, p: Vec2) {
		const patch = texture(maps.noise, p.mul(0.9).add(0.37)).level(float(4)).g.mul(0.4);
		return smoothstep(patch, patch.add(0.6), saturate(this.amount)) as Float;
	}

	/**
	 * At a point of the water (`p`, the slope of its rings and its wind's) : how much of a letter there is, and the soft shade the letters
	 * cast under them
	 */
	public at(maps: PondMaps, ground: Vec2, rings: Vec2, wind: Vec2) {
		const p = this.onScreen(ground);
		const still = saturate(this.amount) as Float;
		const stirred = float(1).sub(still);
		// (a slow swell, wide as a word, always passing ; over it a wandering flow, strong as the title comes or goes)
		const t = pu.time;
		const swell = vec2(
			sin(p.y.mul(8).add(p.x.mul(2.2)).add(t.mul(0.75))).add(
				sin(p.y.mul(15).sub(t.mul(0.95)).add(p.x.mul(4))).mul(0.3)
			),
			sin(p.x.mul(9).sub(t.mul(0.6))).add(sin(p.x.mul(16).add(t.mul(0.85)).add(p.y.mul(4))).mul(0.35))
		)
			.mul(BEND.swell)
			.mul(this.give);
		const pushed = rings.mul(BEND.rings);
		// (held back little by little, never cut short : a stroke would break there)
		const held = pushed.div(pushed.length().div(BEND.most).add(1));
		const ripple = held.add(wind.mul(BEND.wind)).mul(this.steady);
		const moved = swell
			.add(wandering(p).mul(this.give.mul(BEND.wander)))
			.add(stirring(p).mul(stirred.mul(BEND.stir)))
			.add(vec2(ripple.x.negate(), ripple.y));
		// (screen heights to uv : as far across as down)
		const aspect = screenSize.x.div(screenSize.y);
		const uv = screenUV
			.sub(this.box.xy)
			.add(moved.div(vec2(aspect, 1)))
			.div(this.box.zw)
			.add(0.5);
		const crisp = texture(this.map, uv).bias(stirred.mul(2.5)).r;
		// (stirred, read all around and softened : a coarser mip alone showed its own squares)
		const letter = crisp.toVar();
		If(this.amount.lessThan(0.998), () => {
			const spread = vec2(SPREAD).div(vec2(aspect, 1)).div(this.box.zw).mul(stirred);
			const around = AROUND.map(
				([x, y]) => texture(this.map, uv.add(spread.mul(vec2(x, y)))).bias(stirred.mul(2.5)).r as Float
			);
			letter.assign(
				around.reduce((sum, each) => sum.add(each) as Float, crisp as unknown as Float).div(AROUND.length + 1)
			);
		});
		const come = this.coming(maps, p);
		// (the sun is up the screen to the right : the shade falls down to the left, as the plants')
		const soft = texture(this.map, uv.sub(vec2(-0.0055, 0.026))).bias(stirred.mul(2).add(3.2)).r;
		// (the shade goes in the same patches as the letters, a little ahead of them : none is left where no white is)
		return { cover: letter.mul(come) as Float, shade: soft.mul(come).mul(come).mul(still) as Float };
	}

	/**
	 * The same on the snow (the ice under it, nothing moves) : the letters dug into it. What the snow's colour is
	 * multiplied by there : bluer and darker down in them, their far edge catching the light
	 */
	public carved(maps: PondMaps, ground: Vec2) {
		const p = this.onScreen(ground);
		const dug = vec3(1).toVar();
		If(this.amount.greaterThan(0.002), () => {
			const warp = wandering(p, float(0)).mul(this.give.mul(BEND.wander));
			// (an edge broken a little, as snow breaks)
			const crumble = texture(maps.noise, ground.mul(9)).level(float(1)).rg.sub(0.5).mul(0.0035);
			const aspect = screenSize.x.div(screenSize.y);
			const uv = screenUV
				.sub(this.box.xy)
				.add(warp.add(crumble).div(vec2(aspect, 1)))
				.div(this.box.zw)
				.add(0.5);
			const letter = texture(this.map, uv).level(float(1)).r;
			const lit = texture(this.map, uv.sub(vec2(0.004, 0.005).div(this.box.zw))).level(float(1)).r;
			const come = this.coming(maps, p);
			const wall = letter.sub(lit);
			// (the snow hollowed around the words, in a soft blue shade : where a letter goes on over the bare ice, pale, it
			// still stands out from the white beside it)
			const around = smoothstep(0.02, 0.4, texture(this.map, uv).level(float(4)).r).mul(come);
			const hollow = mix(vec3(1), vec3(0.6, 0.7, 0.82), around);
			dug.assign(
				mix(hollow, vec3(0.03, 0.09, 0.17), letter.mul(come).mul(0.97)).mul(
					float(1).sub(wall.mul(come).mul(0.3))
				)
			);
		});
		return dug as unknown as Vec3;
	}

	public dispose() {
		this.textures.forEach((each) => each.dispose());
		this.textures.clear();
	}
}
