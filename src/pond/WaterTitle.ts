import {
	If,
	float,
	mix,
	saturate,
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

import type { TitleInk, WaterTitle as Title } from '#stores/pond.ts';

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
const BEND = { rings: 0.07, most: 0.028, wind: 0.002, swell: 0.0026, wander: 0.009, stir: 0.075 };
/** How quickly it follows what the page asks for (per second) */
const FOLLOW = 5;
/**
 * The page scrolled, the pond runs under the letters and the still pointer draws a wake through them : what is left of
 * the ripples' bend then, from which pace on (screens per second), and how quickly it comes back (per second)
 */
const SCROLLED = { least: 0.12, pace: 0.5, back: 1.6 };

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

	/**
	 * At a point of the water (`p`, the slope of its rings and its wind's) : how much of a letter there is, and the soft shade the letters
	 * cast under them
	 */
	public at(maps: PondMaps, ground: Vec2, rings: Vec2, wind: Vec2) {
		const p = this.onScreen(ground);
		const still = saturate(this.amount) as Float;
		const stirred = float(1).sub(still);
		// (a slow swell, wide as a word, always passing ; over it a wandering warp, strong as the title comes or goes)
		const t = pu.time;
		const swell = vec2(
			sin(p.y.mul(8).add(p.x.mul(2.2)).add(t.mul(0.75))).add(
				sin(p.y.mul(15).sub(t.mul(0.95)).add(p.x.mul(4))).mul(0.3)
			),
			sin(p.x.mul(9).sub(t.mul(0.6))).add(sin(p.x.mul(16).add(t.mul(0.85)).add(p.y.mul(4))).mul(0.35))
		)
			.mul(BEND.swell)
			.mul(this.give);
		const warp = texture(maps.noise, p.mul(0.85).add(vec2(t.mul(0.012), t.mul(-0.008))))
			.level(float(5))
			.rg.sub(0.5);
		const ripple = rings.mul(BEND.rings).clamp(-BEND.most, BEND.most).add(wind.mul(BEND.wind)).mul(this.steady);
		const moved = swell
			.add(warp.mul(stirred.mul(BEND.stir).add(this.give.mul(BEND.wander))))
			.add(vec2(ripple.x.negate(), ripple.y));
		// (screen heights to uv : as far across as down)
		const aspect = screenSize.x.div(screenSize.y);
		const uv = screenUV
			.sub(this.box.xy)
			.add(moved.div(vec2(aspect, 1)))
			.div(this.box.zw)
			.add(0.5);
		const sharp = texture(this.map, uv).bias(stirred.mul(4.5)).r;
		const grain = texture(maps.noise, p.mul(2.1).add(0.37)).level(float(1)).g;
		const come = smoothstep(grain.mul(0.55), grain.mul(0.55).add(0.45), still);
		const soft = texture(this.map, uv.sub(vec2(0.006, 0.02))).bias(stirred.mul(2).add(3.2)).r;
		// (the shade goes in the same patches as the letters, a little ahead of them : none is left where no white is)
		return { cover: sharp.mul(come) as Float, shade: soft.mul(come).mul(come).mul(still) as Float };
	}

	/**
	 * The same on the snow (the ice under it, nothing moves) : the letters dug into it. What the snow's colour is
	 * multiplied by there : bluer and darker down in them, their far edge catching the light
	 */
	public carved(maps: PondMaps, ground: Vec2) {
		const p = this.onScreen(ground);
		const dug = vec3(1).toVar();
		If(this.amount.greaterThan(0.002), () => {
			const warp = texture(maps.noise, p.mul(0.85)).level(float(5)).rg.sub(0.5).mul(this.give.mul(BEND.wander));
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
			const grain = texture(maps.noise, p.mul(2.1).add(0.37)).level(float(1)).g;
			const come = smoothstep(grain.mul(0.55), grain.mul(0.55).add(0.45), saturate(this.amount));
			const wall = letter.sub(lit);
			dug.assign(
				mix(vec3(1), vec3(0.22, 0.42, 0.6), letter.mul(come).mul(0.92)).mul(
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
