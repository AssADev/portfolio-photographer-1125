import {
	Fn,
	If,
	Loop,
	abs,
	atan,
	cameraPosition,
	cos,
	cross,
	dot,
	exp,
	float,
	floor,
	fract,
	fwidth,
	length,
	max,
	min,
	mix,
	normalize,
	outputStruct,
	positionWorld,
	pow,
	property,
	reflect,
	refract,
	saturate,
	screenUV,
	sin,
	smoothstep,
	step,
	texture,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import { NodeMaterial, type Texture } from 'three/webgpu';

import { glowsOf, graded } from '../garden/dusk';
import { drawnBySoftware } from '../garden/gpu';
import { type Float, type Vec2, type Vec3, type Vec4, atCorners } from '../garden/shared';
import type { Ripples } from './Ripples';
import { sunlightAt } from './Shadows';
import type { WaterTitle } from './WaterTitle';
import { SNOW_INSET, depthNode, iceFieldNode, iceNode } from './field';
import { FIRES, MAX_GLOWS, MAX_STRIDERS, STARS, WHIRLS, pu } from './looks';

export type PondMaps = { noise: Texture; canopy: Texture };

/** A random 0..1 per cell */
export const hash2 = (cell: Vec2, salt = 0) =>
	fract(sin(dot(cell, vec2(127.1 + salt * 17.3, 311.7 + salt * 7.1))).mul(43758.5453)) as Float;

/**
 * How far round a point the sun's disc spreads the shadow of leaves some ten metres up (m), and the canopy's level read
 * there : as wide, whatever the screen
 */
const PENUMBRA = 0.05;
const PENUMBRA_LEVEL = 5;
const sunDisc = (taps: number) =>
	Array.from({ length: taps }, (_, k) => {
		const turn = (k / taps) * Math.PI * 2 + 0.4;
		return vec2(Math.cos(turn) * PENUMBRA, Math.sin(turn) * PENUMBRA);
	});
const SUN_DISC = sunDisc(5);
const MODEST_SUN_DISC = sunDisc(2);

/** The sun through the trees, on the water (or under it) at `ground` : 1 in the light, `canopyShade` in the shade */
export const shadeAt = (maps: PondMaps, ground: Vec2, modest = false) => {
	const disc = modest ? MODEST_SUN_DISC : SUN_DISC;
	const sway = vec2(sin(pu.time.mul(0.5)), cos(pu.time.mul(0.37)))
		.mul(0.006)
		.mul(pu.wind.add(0.4));
	// (the leaves far up : no edge to their shadows, each gap between them a round, soft spot of sun. Two boughs swaying
	// each its own way : the spots open, slide and close)
	const under = (across: number, moved: Vec2) =>
		disc
			.map((off) => texture(maps.canopy, ground.add(off).add(moved).div(across)).level(float(PENUMBRA_LEVEL)).r)
			.reduce((sum, each) => sum.add(each) as Float)
			.div(disc.length);
	const low = under(0.66, sway.mul(2.4) as Vec2);
	const high = texture(maps.canopy, ground.sub(sway.mul(1.8)).div(2.1).add(vec2(0.37, 0.61))).level(float(4)).g;
	const leaves = smoothstep(0.22, 0.8, low.mul(0.68).add(high.mul(0.32)));
	// (the bare boughs far up : their shadows broad and soft, never a scribble of thin lines)
	const lowBlur = texture(maps.canopy, ground.add(sway).div(0.62)).bias(float(3.5));
	const highBlur = texture(maps.canopy, ground.sub(sway.mul(0.6)).div(1.05).add(vec2(0.37, 0.61))).bias(float(3.5));
	const boughs = mix(lowBlur.b.mul(0.7).add(0.3).mul(highBlur.b.mul(0.35).add(0.65)), float(1), 0.35);
	// (the trees' cover : whole stretches in their shade, others in the open)
	const masses = smoothstep(
		0.36,
		0.68,
		texture(maps.noise, ground.div(9).add(vec2(0.13, 0.71)))
			.bias(float(3))
			.g.add(pu.canopyCover.mul(0.5).sub(0.25))
	);
	const light = mix(leaves, boughs, pu.canopyBare);
	return mix(float(1), mix(pu.canopyShade, float(1), light), masses) as Float;
};

/** The finest of the ice's fraying */
const frayAt = (maps: PondMaps, p: Vec2) =>
	texture(maps.noise, p.mul(3.3).add(0.71)).level(float(0)).g.sub(0.5).mul(0.035) as Float;

/** The ice's field, its edge frayed : lobed, never a clean curve (`noise` sampled at level 0 : in a vertex too) */
export const frayedIceField = (maps: PondMaps, p: Vec2, depth: Float, frayed = true) => {
	const broad = texture(maps.noise, p.mul(0.7).add(0.13)).level(float(0)).r.sub(0.5).mul(0.11);
	return (
		frayed ? iceFieldNode(p, depth).add(broad).add(frayAt(maps, p)) : iceFieldNode(p, depth).add(broad)
	) as Float;
};

/**
 * A glint on the snow at p : a few crystals, each a round point, catching the light now and then as the eye moves
 * (never a grid nor rows of squares)
 */
export const glint = (p: Vec2, toEye: Vec3, salt: number) => {
	const cell = floor(p.mul(170));
	const within = fract(p.mul(170)).sub(0.5);
	const present = step(0.993, hash2(cell, salt));
	const round = smoothstep(0.32, 0.1, length(within));
	const turn = vec2(hash2(cell, salt + 1), hash2(cell, salt + 2)).sub(0.5);
	const twinkle = smoothstep(
		0.6,
		1,
		sin(
			dot(toEye.xz, turn)
				.mul(120)
				.add(hash2(cell, salt + 3).mul(6.283))
		)
	);
	return present.mul(round).mul(twinkle) as Float;
};

/** How far round a hole in the snow its edge is worked out (m) : past the widest bank beside it */
const HOLE_REACH = 0.14;

/**
 * The holes kicked in the snow, as one : how far outside the nearest edge (below 0 : in it), the way out of it (x, z),
 * how wide its bank. Those that meet make one clean hole, with no bank nor wall left between them
 */
export const holesAt = (maps: PondMaps, p: Vec2) =>
	Fn(() => {
		const outside = float(1).toVar();
		const side = vec2(1, 0).toVar();
		const bankWidth = float(0.01).toVar();
		// (its grain fixed on the ice, never swimming as the hole widens ; at level 0 : in a vertex too)
		const grain = texture(maps.noise, p.mul(14)).level(float(0)).r.sub(0.5).mul(0.25).toVar();
		Loop(pu.holeCount, ({ i }) => {
			const hole = pu.holes.element(i) as unknown as Vec4;
			const d = p.sub(hole.xy);
			const away = length(d);
			If(away.lessThan(hole.z.mul(1.3).add(HOLE_REACH)), () => {
				const age = pu.time.sub(hole.w);
				const grown = hole.z.mul(float(1).sub(exp(age.mul(-22))));
				const angle = atan(d.y, d.x);
				const seed = hash2(vec2(hole.w, hole.w.mul(1.7)), 21).mul(6.283);
				// (an uneven edge, never a star)
				const edge = grown.mul(
					sin(angle.mul(3).add(seed))
						.mul(0.1)
						.add(sin(angle.mul(5).add(seed.mul(1.7))).mul(0.06))
						.add(grain)
						.add(1)
				);
				const gap = away.sub(edge).add(step(grown, 0.001));
				If(gap.lessThan(outside), () => {
					outside.assign(gap);
					side.assign(normalize(d.add(0.0001)));
					bankWidth.assign(max(edge.mul(0.45), 0.006));
				});
			});
		});
		return vec4(outside, side, bankWidth);
	})() as unknown as Vec4;

/** The fireflies' light at a world point : the garden's, a fifth of its size, as the pond is seen nearer */
export const glowsAt = (world: Vec3) => glowsOf(pu.glows, MAX_GLOWS, world, 0.2, 1.3, true);

/** The sky above the pond in direction `dir` (up), seen from `from` : its gradient, its clouds, the trees around */
const skyAt = (maps: PondMaps, dir: Vec3, from: Vec2) => {
	const up = max(dir.y, 0.04);
	const gradient = mix(pu.skyHorizon, pu.skyZenith, pow(up, 0.55));
	// Clouds on a plane far above, drifting with the wind
	const far = from.add(dir.xz.mul(float(380).div(up))).add(pu.windDirection.mul(pu.time.mul(1.6)));
	const broad = texture(maps.noise, far.div(1400)).bias(float(2.5)).g;
	// (soft-edged, as the ripples blur them : a crisp fringe would crumble to grain)
	const fine = texture(maps.noise, far.div(380).add(vec2(0.31, 0.17))).bias(float(4)).r;
	const cloud = smoothstep(float(0.9).sub(pu.clouds), float(1.44).sub(pu.clouds), broad.mul(0.86).add(fine.mul(0.2)));
	const lit = mix(pu.cloudColor.mul(0.78), pu.cloudColor.mul(1.08), fine);
	const sky = mix(gradient.mul(2.3), lit.mul(2.8), cloud);
	// The trees : masses of leaves around the pond, the sky through them ; in winter their bare boughs
	const near = from.add(dir.xz.mul(float(8.5).div(up)));
	// (whole crowns, their edges broken by the leaves ; the bare boughs a lace)
	const mass = texture(maps.noise, near.div(22).add(vec2(0.52, 0.08)))
		.bias(float(2.5))
		.g.add(pu.canopyCover.mul(0.55).sub(0.3));
	// (blurred : the ripples break the mirror, a crisp lace of leaves would turn to grain in it)
	const leaves = texture(maps.canopy, near.div(5)).bias(float(4));
	const gaps = mix(leaves.r, leaves.b, pu.canopyBare);
	const crownCover = smoothstep(0.26, 0.76, mass.add(gaps.sub(0.5).mul(0.1)));
	// (the bare boughs mirrored : soft, a faint lace, the ripples blur them)
	const twigs = texture(maps.canopy, near.div(3.4)).bias(float(2.5)).b;
	const boughs = smoothstep(0.26, 0.86, mass)
		.mul(float(1).sub(smoothstep(0.25, 0.8, twigs)))
		.mul(0.55);
	const sunThrough = pow(saturate(dot(dir, pu.sunDirection)), 8).mul(0.12);
	// (the far trees face the sun behind the eye : their leaves lit, some crowns brighter than others)
	const crownLight = pu.sunColor.mul(leaves.g.mul(0.3).add(0.18)).add(pu.skyHorizon.mul(0.32)).add(sunThrough);
	const crown = crownLight.mul(pu.canopyColor);
	const cover = mix(crownCover, boughs, pu.canopyBare);
	// (by night the stars, where neither cloud nor leaf hides them)
	const starAt = from.add(dir.xz.mul(float(900).div(up))).div(2.1);
	const star = step(0.9982, hash2(floor(starAt), 41))
		.mul(smoothstep(0.5, 0.1, length(fract(starAt).sub(0.5))))
		.mul(
			pow(hash2(floor(starAt), 43), 3)
				.mul(16)
				.add(4)
		);
	const twinkle = sin(pu.time.mul(hash2(floor(starAt), 47).mul(3).add(2)))
		.mul(0.3)
		.add(0.7);
	const stars = vec3(0.9, 0.93, 1).mul(star.mul(twinkle).mul(pu.night).mul(float(1).sub(cloud)));
	return { color: mix(sky.add(stars), crown, cover) as Vec3, cover: cover as Float, cloud: cloud as Float };
};

/** Fine ripples raised by the wind : slopes (x, z), stronger where a gust passes */
const windSlope = (maps: PondMaps, p: Vec2, modest: boolean) => {
	const drift = pu.windDirection.mul(pu.time.mul(0.045));
	const passing = p.mul(0.09).sub(drift.mul(0.6));
	const software = drawnBySoftware();
	const gust = atCorners(
		smoothstep(
			0.38,
			0.78,
			(software ? texture(maps.noise, passing).level(float(0)) : texture(maps.noise, passing)).g
		)
			.mul(0.85)
			.add(0.15)
			.mul(pu.wind) as Float
	);
	// (where the processor draws, one look at the noise for all the waves, each its own channel)
	const bends = software ? texture(maps.noise, p.mul(1.7)) : null;
	let slope = vec2(0) as Vec2;
	// (capillary waves : the short ones run faster than the long)
	const waves: [number, number, number][] = [
		[0.11, 0, 0.5],
		[0.075, 0.6, 0.42],
		[0.052, -0.5, 0.36],
		[0.038, 1.1, 0.3],
		[0.029, -1.25, 0.24],
		[0.021, 0.3, 0.2]
	];
	// (on a small GPU, the three longest : on a phone's screen, the finest are hardly a pixel)
	(modest ? waves.slice(0, 3) : waves).forEach(([length, turn, steep], i) => {
		const k = (Math.PI * 2) / length;
		const omega = Math.sqrt(9.81 * k + (0.074 / 1000) * k * k * k);
		const c = Math.cos(turn);
		const s = Math.sin(turn);
		const dir = vec2(
			pu.windDirection.x.mul(c).sub(pu.windDirection.y.mul(s)),
			pu.windDirection.x.mul(s).add(pu.windDirection.y.mul(c))
		);
		// (slowed : true to life they flicker, too quick for the eye at this scale)
		const phase = atCorners(
			dot(dir, p)
				.mul(k)
				.sub(pu.time.mul(omega * 0.3))
				.add(i * 1.7) as Float
		);
		const bend = bends
			? [bends.b, bends.r, bends.g][i % 3]!
			: texture(maps.noise, p.mul(1.3 + i * 0.4).add(i * 0.17)).b;
		const warp = bend.sub(0.5).mul(2.5);
		// (faded where a wave would span too few pixels : finer than the screen shows, it turns to a moiré, a grain)
		// (the three longest, all the processor draws, never are)
		const perPixel = fwidth(dot(dir, p).mul(k)).div(Math.PI * 2);
		const seen = software ? float(1) : smoothstep(0.22, 0.08, perPixel);
		slope = slope.add(
			dir.mul(
				cos(phase.add(warp))
					.mul(steep * 0.07)
					.mul(seen)
			)
		) as Vec2;
	});
	return slope.mul(gust) as Vec2;
};

/** Where a pond skater's feet press the water : six dimples, the slope they make (x, z) and their shadow under them */
/** A skater's feet (x right, y ahead, m ; how much each presses), life-size : small beside the pads */
export const STRIDER_SCALE = 1;
export const STRIDER_LEGS: [number, number, number][] = (
	[
		[0.008, 0.017, 0.6],
		[-0.008, 0.017, 0.6],
		[0.04, 0.008, 1],
		[-0.04, 0.008, 1],
		[0.03, -0.039, 0.9],
		[-0.03, -0.039, 0.9]
	] as [number, number, number][]
).map(([x, y, w]) => [x * STRIDER_SCALE, y * STRIDER_SCALE, w]);
const LEGS = STRIDER_LEGS;
const DIMPLE = 0.0065;

/** Each foot of each skater near p (only those within reach : the others cost nothing) */
const striderFeet = (p: Vec2, each: (d: Vec2, press: Float) => void) => {
	Loop(MAX_STRIDERS, ({ i }) => {
		const s = pu.striders.element(i) as unknown as Vec4;
		If(s.w.greaterThan(0).and(length(p.sub(s.xy)).lessThan(0.12)), () => {
			const c = cos(s.z);
			const n = sin(s.z);
			LEGS.forEach(([x, y, weight]) => {
				// (turned as its body is drawn : x' = c·x + n·y, z' = c·y − n·x)
				const tip = s.xy.add(vec2(c.mul(x).add(n.mul(y)), c.mul(y).sub(n.mul(x))));
				each(p.sub(tip) as Vec2, s.w.mul(weight) as Float);
			});
		});
	});
};

const dimpleSlope = (p: Vec2) => {
	const slope = vec2(0).toVar();
	striderFeet(p, (d, press) => {
		const fall = exp(dot(d, d).div(-DIMPLE * DIMPLE));
		slope.addAssign(d.mul(fall.mul(press).mul((2 * 0.0016) / (DIMPLE * DIMPLE))));
	});
	return slope as unknown as Vec2;
};

/** On the bottom : each dimple a soft dark round shadow with a faint bright ring (the water's lens), blurred the deeper */
// (drawn near under the skater, not where the sun would truly cast them : far off, they read as someone else's)
const dimpleShadows = (p: Vec2, depth: Float) => {
	const light = float(0).toVar();
	const blur = depth.mul(0.6).add(0.35);
	striderFeet(p, (d, press) => {
		const r = length(d).div(DIMPLE * 2.2);
		const core = smoothstep(blur.add(0.75), float(0.75).sub(blur), r);
		const ring = smoothstep(0.7, 1, r).mul(smoothstep(blur.add(1.4), float(1), r));
		light.addAssign(core.mul(-0.55).add(ring.mul(0.35)).mul(press));
	});
	return light as unknown as Float;
};

/** Caustics : the light gathered by the ripples on the bottom, a faint broken web, softer the deeper */
/**
 * How close p lies to the edge between two cells (Worley's F2 − F1) : a net of thin lines, its points wandering slowly.
 * A caustic's very shape : light gathered along lines by the waves' lenses, never the contours of a noise (an oily sheen)
 */
const cellEdges = (q: Vec2, time: Float, salt: number) => {
	const base = floor(q);
	const first = float(9).toVar();
	const second = float(9).toVar();
	for (let j = -1; j <= 1; j++) {
		for (let i = -1; i <= 1; i++) {
			const id = base.add(vec2(i, j));
			const a = hash2(id, salt).mul(6.283);
			const b = hash2(id, salt + 1).mul(6.283);
			const point = id.add(0.5).add(vec2(sin(time.mul(0.7).add(a)), cos(time.mul(0.55).add(b))).mul(0.36));
			const d = length(q.sub(point));
			second.assign(mix(min(second, d), first, step(d, first)));
			first.assign(min(first, d));
		}
	}
	return second.sub(first) as Float;
};

/** The sun's light gathered on the bed by the ripples : two nets of bright lines, finer and fainter the deeper */
export const caustics = (maps: PondMaps, p: Vec2, depth: Float, modest = false) => {
	const t = pu.time.mul(0.6);
	const blur = saturate(depth.div(1.2)).mul(0.12).add(0.16);
	// (its lines bent by a slow, broad warp : curves, never the straight sides of tiles)
	const bend = (q: Vec2, salt: number) => {
		const warp = texture(maps.noise, q.mul(0.06).add(salt).add(pu.time.mul(0.003))).bias(float(3));
		return q.add(vec2(warp.r, warp.g).sub(0.5).mul(1.1)) as Vec2;
	};
	const large = smoothstep(blur, 0, cellEdges(bend(p.mul(3.2), 0.13), t, 61));
	const small = modest
		? large
		: smoothstep(blur, 0, cellEdges(bend(p.mul(5).add(vec2(3.1, 1.7)), 0.57), t.mul(1.25), 67));
	const web = pow(large.mul(0.62).add(small.mul(0.38)), float(1.6));
	const patches = smoothstep(0.25, 0.75, texture(maps.noise, p.mul(0.4).add(pu.time.mul(0.004))).bias(float(2)).g);
	return web
		.mul(patches.mul(0.6).add(0.4))
		.mul(float(1).sub(saturate(depth.div(1.6)).mul(0.6)))
		.mul(0.62) as Float;
};

/**
 * Twigs sunk in the mud : a thin dark stroke per cell or none, bent a little (how much of one covers p)
 */
const twigsAt = (p: Vec2) => {
	const twigSize = 0.32;
	const twigBase = floor(p.div(twigSize).sub(0.5));
	const twig = float(0).toVar();
	for (let j = 0; j <= 1; j++) {
		for (let i = 0; i <= 1; i++) {
			const id = twigBase.add(vec2(i, j));
			const center = id.add(vec2(hash2(id, 41), hash2(id, 42))).mul(twigSize);
			const angle = hash2(id, 43).mul(6.283);
			const d = p.sub(center);
			const along = d.x.mul(cos(angle)).add(d.y.mul(sin(angle)));
			const length_ = hash2(id, 44).mul(0.12).add(0.06);
			// (bent a little)
			const across = d.y
				.mul(cos(angle))
				.sub(d.x.mul(sin(angle)))
				.sub(along.mul(along).mul(hash2(id, 45).sub(0.5).mul(6)));
			const width = hash2(id, 46).mul(0.003).add(0.0025);
			const stroke = smoothstep(width.mul(1.8), width.mul(0.2), abs(across)).mul(
				smoothstep(length_, length_.mul(0.85), abs(along))
			);
			twig.assign(max(twig, stroke.mul(step(hash2(id, 47), pu.litter.mul(0.45).add(0.06)))));
		}
	}
	// (half sunk in the silt, softened by the water over them : never drawn lines)
	return twig.mul(0.4) as unknown as Float;
};

/** Dead leaves sunk in the mud : one per cell or none, its own size and turn */
const sunkLeaves = (p: Vec2) => {
	const cellSize = 0.14;
	// (the four cells nearest : a leaf reaches out of its own)
	const base = floor(p.div(cellSize).sub(0.5));
	let cover = float(0) as Float;
	let tone = float(0) as Float;
	for (let j = 0; j <= 1; j++) {
		for (let i = 0; i <= 1; i++) {
			const id = base.add(vec2(i, j));
			const center = id.add(vec2(hash2(id, 1), hash2(id, 2))).mul(cellSize);
			const angle = hash2(id, 3).mul(6.283);
			const d = p.sub(center);
			const u = d.x.mul(cos(angle)).add(d.y.mul(sin(angle)));
			const v = d.y.mul(cos(angle)).sub(d.x.mul(sin(angle)));
			const size = hash2(id, 4).mul(0.025).add(0.03);
			const shape = u
				.div(size)
				.pow(2)
				.add(v.div(size.mul(0.55).mul(float(1).sub(abs(u.div(size)).mul(0.5)))).pow(2));
			const here = smoothstep(1, 0.8, shape).mul(smoothstep(hash2(id, 5), hash2(id, 5).add(0.12), pu.litter));
			cover = max(cover, here) as Float;
			tone = mix(tone, hash2(id, 6), here) as Float;
		}
	}
	return { cover, tone };
};

/** Cracks in the ice : the edges of its cells */
const iceCells = (p: Vec2) => {
	const base = floor(p);
	let first = float(9) as Float;
	let second = float(9) as Float;
	for (let j = -1; j <= 1; j++) {
		for (let i = -1; i <= 1; i++) {
			const id = base.add(vec2(i, j));
			const d = length(p.sub(id.add(vec2(hash2(id, 7), hash2(id, 8)))));
			second = min(second, max(first, d)) as Float;
			first = min(first, d) as Float;
		}
	}
	return second.sub(first) as Float;
};

export const grade = (color: Vec3) =>
	graded(color, {
		exposure: pu.exposure as unknown as Float,
		night: pu.night as unknown as Float,
		saturation: 1.16,
		curve: 0.25,
		split: false
	});

/** The pointer's track in the snow (the drifts keep it) : how packed at a point, how it slopes */
type Tracks = { trackAt: (p: Vec2) => Float; trackSlope: (p: Vec2) => Vec2 };

/** What lies under the face (fish, stems…) hides the page's title where it passes ; off, the title shows through it */
const HIDES_TITLE = true;

/** The water turning on itself : hollowed at its heart, long arms winding round it */
const whirlSlope = (p: Vec2) => {
	const slope = vec2(0).toVar();
	Loop(WHIRLS, ({ i }) => {
		const whirl = pu.whirls.element(i) as unknown as Vec4;
		const d = p.sub(whirl.xy);
		If(abs(whirl.z).greaterThan(0.002).and(dot(d, d).lessThan(0.36)), () => {
			const far = length(d).max(1e-4);
			const out = d.div(far);
			const power = abs(whirl.z);
			const way = whirl.z.div(power);
			const a = 0.1;
			const hollow = far.mul((2 * 0.034) / (a * a)).mul(exp(far.mul(far).div(-a * a)));
			const turn = atan(d.y, d.x)
				.mul(3)
				.add(way.mul(far.mul(30)))
				.sub(whirl.w.mul(3));
			const reach = exp(far.mul(far).div(-0.062))
				.mul(smoothstep(0.025, 0.1, far))
				.mul(0.0062);
			const wave = sin(turn).negate().mul(reach);
			slope.addAssign(
				out
					.mul(hollow.add(wave.mul(way).mul(30)))
					.add(vec2(out.y.negate(), out.x).mul(wave.mul(3).div(far)))
					.mul(power)
			);
		});
	});
	return slope as unknown as Vec2;
};

/** The water's face at this pixel : where it is, how deep, its ice, how its ripples turn it, the eye */
const faceOf = (ripples: Ripples, maps: PondMaps, modest: boolean) => {
	const world = positionWorld;
	const p = world.xz as Vec2;
	const depth = atCorners(depthNode(p));
	const field = drawnBySoftware()
		? (atCorners(frayedIceField(maps, p, depthNode(p), false)).add(frayAt(maps, p)) as Float)
		: frayedIceField(maps, p, depth);
	const ice = iceNode(field, pu.iceThreshold);
	const open = float(1).sub(ice);
	const surface = vec3(p.x, 0, p.y) as Vec3;
	// Its surface : the ripples (the pointer, the skaters), the wind's, the skaters' dimples
	const rings = ripples.slopeAt(p);
	const windy = windSlope(maps, p, modest).mul(open);
	const turning = whirlSlope(p);
	const slope = rings.add(windy).add(dimpleSlope(p).add(turning).mul(open));
	const n = normalize(vec3(slope.x.negate(), 1, slope.y.negate()));
	const toEye = normalize(cameraPosition.sub(world));
	const facing = saturate(dot(n, toEye));
	// (a little above the strict law, which from this high leaves the mirror unseen : the sky grows in it up the screen)
	const fresnel = float(0.03).add(float(0.97).mul(pow(float(1).sub(facing), 3.2)));
	return { world, p, depth, field, ice, open, surface, rings, windy, turning, slope, n, toEye, fresnel };
};

/**
 * What its face shows, all of it soft : the bottom through the water (`clearBody`), the sky and the trees in it, what of
 * the sun they let sparkle, the sun on the face. Most of the water's cost
 */
const depthsOf = (
	maps: PondMaps,
	{ p, depth, surface, slope, n, toEye }: ReturnType<typeof faceOf>,
	modest: boolean
) => {
	// (tested a little under the face : what floats on it, a few millimetres up, shades it too ; the water casts none)
	const sunOnSurface = sunlightAt(surface, 0.014, -0.004).mul(shadeAt(maps, p, modest));

	// Under it : the bottom through the water, lit by the sun through the leaves, the plants' shadows and the ripples
	const ray = refract(toEye.negate(), n, 1 / 1.333);
	const down = max(ray.y.negate(), 0.2);
	const bottom = p.add(ray.xz.mul(depth.div(down)));
	const sunIn = normalize(vec3(pu.sunDirection.x.div(1.333), pu.sunDirection.y, pu.sunDirection.z.div(1.333)));
	// (where the light that reaches this bit of the bottom came in : the shadows there, softer the deeper)
	const lightFoot = bottom.add(sunIn.xz.mul(depth.div(max(sunIn.y, 0.2))));
	// (the deeper, the softer and fainter : the light scattered on its way down fills them in)
	const castOnBottom = mix(
		sunlightAt(vec3(lightFoot.x, 0, lightFoot.y) as Vec3, depth.mul(0.16).add(0.02), -0.004),
		float(1),
		smoothstep(0.1, 1.4, depth).mul(0.55)
	);
	// (the trees' shade read through a calmer face : no edge of its own, the finest ripples only tore one into it)
	const calm = normalize(vec3(slope.x.negate().mul(0.34), 1, slope.y.negate().mul(0.34)));
	const still = refract(toEye.negate(), calm, 1 / 1.333);
	const shadeFoot = lightFoot.add(still.xz.sub(ray.xz).mul(depth.div(down)));
	const sunlit = shadeAt(maps, shadeFoot as Vec2, modest).mul(castOnBottom);
	const glow = caustics(maps, bottom, depth, modest)
		.mul(sunlit.sub(0.3).max(0))
		.add(dimpleShadows(p.sub(pu.sunDirection.xz.mul(0.012)) as Vec2, depth));
	const mud = texture(maps.noise, bottom.mul(0.8)).bias(float(2.5)).r;
	const silt = texture(maps.noise, bottom.mul(3.1).add(0.3)).bias(float(2.5)).b;
	// (a smooth bed : its tone wanders gently, no blotches ; paler sand in the shallows, darker silt down deep)
	const sand = smoothstep(0.55, 0.2, depth);
	let ground = pu.bottom.mul(mud.mul(0.22).add(0.86)).mul(silt.mul(0.08).add(0.96)) as Vec3;
	ground = mix(ground.mul(0.72), ground.mul(vec3(1.32, 1.26, 1.1)), sand) as Vec3;
	ground = mix(ground, ground.mul(vec3(0.55, 0.5, 0.42)), twigsAt(bottom).mul(smoothstep(1.4, 0.2, depth))) as Vec3;
	// (in the shallows, the sand drawn into faint ripples by the water, here and there : a bare, quiet bed, no stones)
	const lie = texture(maps.noise, bottom.mul(0.42).add(0.19)).bias(float(3)).rg;
	const ridge = sin(bottom.x.mul(38).add(bottom.y.mul(71)).add(lie.x.mul(26)).add(lie.y.mul(17)));
	const rippled = smoothstep(0.95, 0.35, depth).mul(smoothstep(0.3, 0.62, lie.y));
	ground = ground.mul(ridge.mul(ridge.mul(0.35).add(0.65)).mul(rippled).mul(0.085).add(1)) as Vec3;
	// (the deeper, the more the silt has them)
	const leaves = sunkLeaves(bottom);
	ground = mix(
		ground,
		pu.litterColor.mul(leaves.tone.mul(0.7).add(0.55)),
		leaves.cover.mul(smoothstep(1.15, 0.35, depth)).mul(0.72)
	) as Vec3;
	const fireflies = drawnBySoftware()
		? atCorners(glowsAt(vec3(p.x, depth.negate(), p.y) as Vec3))
		: glowsAt(vec3(bottom.x, depth.negate(), bottom.y) as Vec3);
	const onBottom = pu.sunColor
		.mul(pu.sunDirection.y.mul(sunlit).mul(float(1).add(glow)))
		.add(pu.skyZenith.mul(0.62).add(pu.skyHorizon.mul(0.18)))
		.add(fireflies);
	const path = depth.div(down).add(depth.div(max(sunIn.y, 0.2)));
	const through = exp(pu.absorb.mul(path).negate());
	// (clear in the shallows, the bed seen sharp ; down deep the water's own colour fills it)
	const deep = float(1).sub(exp(depth.mul(depth).div(down).mul(-2.1)));
	// (what floats shades the water just under it, some 4 cm off along the sun : a light shadow by each pad, each
	// leaf, as on the lawn ; the bottom's, deeper, is too soft to read under them)
	const underFoot = p.add(sunIn.xz.mul(float(0.045).div(max(sunIn.y, 0.2))));
	const underFace = sunlightAt(vec3(underFoot.x, 0, underFoot.y) as Vec3, 0.011, -0.004);
	const clearBody = ground
		.mul(onBottom)
		.mul(through)
		.add(pu.scatter.mul(deep).mul(sunOnSurface.mul(0.8).add(1.05)))
		.mul(underFace.mul(0.45).add(0.55))
		// (round what floats, less sky comes down to the water : a wide, soft darkness hugging it)
		.mul(
			sunlightAt(vec3(p.x.add(sunIn.x.mul(0.02)), 0, p.y.add(sunIn.z.mul(0.02))) as Vec3, 0.075, -0.004)
				.mul(0.4)
				.add(0.6)
		);
	// (the sky and the trees read along a calmer face : the ripples bend the mirror, they do not scatter it to grain)
	const sky = skyAt(maps, reflect(toEye.negate(), calm), p);
	const clear = float(1).sub(sky.cloud.mul(0.85)).mul(float(1).sub(sky.cover)) as Float;
	return { clearBody: clearBody as Vec3, sunOnSurface: sunOnSurface as Float, sky: sky.color, clear };
};

/**
 * The same drawn beforehand, coarser (`WaterDepths`) : two textures, the bottom
 * and the sun on the face, the sky and how clear it is
 */
export function createDepthsMaterial(ripples: Ripples, maps: PondMaps, modest = false) {
	const material = new NodeMaterial();
	const above = property('vec4', 'pondSky');
	const below = Fn(() => {
		const { clearBody, sunOnSurface, sky, clear } = depthsOf(maps, faceOf(ripples, maps, modest), modest);
		above.assign(vec4(sky, clear));
		return vec4(clearBody, sunOnSurface);
	})();
	material.fragmentNode = outputStruct(below, above);
	return material;
}

/** Read back where the water is drawn */
const depthsFrom = ([bottom, sky]: Texture[]): ReturnType<typeof depthsOf> => {
	const below = texture(bottom, screenUV);
	const above = texture(sky, screenUV);
	return {
		clearBody: below.rgb as Vec3,
		sunOnSurface: below.a as Float,
		sky: above.rgb as Vec3,
		clear: above.a as Float
	};
};

/** How far apart the ripples are read to bend the title (cells) : the tightest rings folded its strokes, cut them in two */
export const TITLE_REACH = 4.5;
/** How much lighter the title's letters are by night than the moon would have them (a share of it) */
const TITLE_BY_NIGHT = 1;

export function createWaterMaterial(
	ripples: Ripples,
	maps: PondMaps,
	under: Texture,
	underDepth: Texture,
	tracks: Tracks,
	title: WaterTitle,
	depths: Texture[],
	/** With what is seen in it only now and then (an eclipse, shooting stars, fireworks, the northern lights) */
	rare: boolean,
	/**
	 * For a small GPU (Mali), shorter : its length is what costs there, not its pixels. Less of what a phone's screen hardly
	 * shows (the ice's cracks, its bubbles, its crumbs) ; up to ten more frames a second as it scrolls
	 */
	modest = false
) {
	const material = new NodeMaterial();
	// (left out, not only passed over : a shader as long as all of them ran twice slower on an Android phone (Mali), not one
	// of them there)
	const rarely = (there: Parameters<typeof If>[0], draw: () => void) => {
		if (rare) If(there, draw);
	};
	material.fragmentNode = Fn(() => {
		const face = faceOf(ripples, maps, modest);
		const { p, field, ice, open, surface, windy, slope, rings, n, toEye, fresnel } = face;
		const { clearBody, sunOnSurface, sky, clear } = depthsFrom(depths);
		// (the fireflies' light on the surface, once : on the water and on the snow)
		const glowHere = atCorners(glowsAt(surface));

		// (the page's title, written a little under the face : lit as what lies there is, its soft shade under it, the
		// stems and all that swims over it)
		// (the stems and the fish, seen through the face : bent a little by its ripples)
		// (and a little blurred by it : what swims under the face is never as crisp as what floats on it)
		const bent = screenUV.add(slope.mul(vec2(-0.011, 0.011)));
		const taps = (modest ? [vec2(0)] : [vec2(0.0007, 0.0004), vec2(-0.0007, 0.0004), vec2(0, -0.0009)]).map(
			(tap) => bent.add(tap) as Vec2
		);
		const beneath = taps
			.map((at) => texture(under, at) as unknown as Vec4)
			.reduce((sum, each) => sum.add(each) as Vec4)
			.div(taps.length);
		const letter = float(0).toVar();
		const letterShade = float(0).toVar();
		const called = title.amount.greaterThan(0.002);
		// (where the processor draws, only about its words)
		If(drawnBySoftware() ? called.and(title.about()) : called, () => {
			const { cover, shade } = title.at(maps, p, ripples.slopeAt(p, false, TITLE_REACH), windy);
			letter.assign(cover);
			letterShade.assign(shade);
			if (HIDES_TITLE) {
				// (told by their depth, which their shadows on the bed do not write : those never cut the letters. What the
				// water has all but swallowed, a stem's foot, leaves them whole)
				const there = taps
					.map((at) => step(texture(underDepth, at).level(float(0)).r, 0.99999) as unknown as Float)
					.reduce((sum, each) => sum.add(each) as Float)
					.div(taps.length);
				const bare = float(1).sub(there.mul(smoothstep(0.04, 0.16, beneath.a)));
				letter.mulAssign(bare);
				letterShade.mulAssign(bare);
			}
		});
		const letterLight = pu.skyZenith
			.mul(0.5)
			.add(pu.skyHorizon.mul(0.5))
			.add(pu.sunColor.mul(sunOnSurface.mul(0.3).add(0.25)))
			.mul(pu.night.mul(TITLE_BY_NIGHT).add(1))
			.add(glowHere.mul(0.5));
		const written = mix(
			clearBody.mul(float(1).sub(letterShade.mul(0.6))),
			vec3(0.76, 0.92, 0.93).mul(letterLight),
			letter.mul(0.84)
		) as Vec3;
		// (its colours come weighed by their own alpha)
		// (what cuts no letter, the weeds, the fry, passes behind them : they stay as readable)
		const behind = float(1).sub(letter.mul(0.8));
		const around = vec3(0).toVar();
		If(pu.gleam.w.greaterThan(0.001), () => {
			// (seen where the fish is, not on the face over it)
			const off = length(p.sub(toEye.xz.div(max(toEye.y, 0.2)).mul(pu.gleam.z.mul(0.75))).sub(pu.gleam.xy));
			const halo = exp(off.mul(-13))
				.mul(0.17)
				.add(exp(off.mul(off).mul(-260)).mul(0.1));
			around.assign(vec3(1, 0.68, 0.06).mul(halo.mul(pu.gleam.w).mul(mix(float(1), float(0.6), pu.night))));
		});
		const body = written
			.add(around)
			.mul(float(1).sub(beneath.a.mul(behind)))
			.add(beneath.rgb.mul(behind)) as Vec3;

		// Over it : the sky, the trees, a sparkle where a ripple turns the sun toward the eye
		const mirror = reflect(toEye.negate(), n);
		const toSun = saturate(dot(mirror, pu.sunDirection));
		// (a wide soft sheen, the sun's path on the water, and the sparkles of the ripples turned right at it)
		const sheen = pow(toSun, 70).mul(0.11).add(pow(toSun, 700).mul(0.9));
		const shine = pow(toSun, 2400).mul(45).add(sheen);
		const glints = pu.sunColor
			.mul(shine)
			.mul(sunOnSurface.sub(pu.canopyShade).div(float(1).sub(pu.canopyShade).max(0.01)).max(0))
			.mul(clear);
		// (by night the moon in it : one soft disc, rocked by slow, long swells of its own and by the pointer's rings. The
		// wind's fine ripples left out : they broke it into grains. Then its halo, drawn out a little toward the eye)
		const rock = (length: number, x: number, z: number, pace: number) =>
			vec2(x, z).mul(
				sin(
					p.x
						.mul(x)
						.add(p.y.mul(z))
						.mul((Math.PI * 2) / length)
						.add(pu.time.mul(pace))
				)
			);
		const swell = rock(0.31, 0.35, 0.94, 0.9)
			.add(rock(0.19, -0.5, 0.87, -1.25).mul(0.55))
			.add(rock(0.47, 0.96, 0.28, 0.6).mul(0.6))
			.mul(pu.wind.mul(0.0006).add(0.0009))
			.add(rings.clamp(-0.06, 0.06).mul(0.3))
			.toVar();
		const moonMirror = reflect(toEye.negate(), normalize(vec3(swell.x.negate(), 1, swell.y.negate()))).toVar();
		const aside = moonMirror.sub(pu.moon);
		const off = length(aside);
		const seas = texture(maps.noise, aside.xz.mul(9).add(0.31)).level(float(2)).r;
		const disc = smoothstep(0.0235, 0.0175, off).mul(smoothstep(0.3, 0.7, seas).mul(0.22).add(0.78));
		const path = exp(aside.x.mul(aside.x).mul(-700).sub(aside.z.mul(aside.z).mul(75)));
		const moonSeen = pu.moonlit.mul(clear.mul(0.6).add(0.4));
		const moonHalo = exp(off.mul(-26))
			.mul(0.2)
			.add(exp(off.mul(-7)).mul(0.05))
			.add(path.mul(0.06));
		// (an eclipse. The sun's : its disc, seen in the water that once, the moon biting into it, then black before it, its
		// pale crown all round, a last bead of sun on its edge. The moon's : the earth's shadow over it, copper)
		const crown = vec3(0).toVar();
		const eaten = float(0).toVar();
		const copper = vec3(1).toVar();
		const dimmed = vec3(1).toVar();
		rarely(pu.eclipse.y.add(pu.eclipse.w).greaterThan(0.001), () => {
			const across = normalize(cross(pu.moon, vec3(0, 1, 0)));
			const upward = cross(across, pu.moon);
			// (rocked less than the moon : its black disc stays round)
			const calm = swell.mul(0.42);
			const mirrored = reflect(toEye.negate(), normalize(vec3(calm.x.negate(), 1, calm.y.negate()))).sub(pu.moon);
			const q = vec2(dot(mirrored, across), dot(mirrored, upward));
			const way = vec2(0.86, -0.51);
			const R = 0.0205;
			const far = length(q);
			const from = length(q.sub(way.mul(pu.eclipse.x.mul(R * 2.08))));
			const soft = R * 0.09;
			const sun = smoothstep(R + soft, R - soft, far);
			const moon = smoothstep(R * 1.07 + soft, R * 1.07 - soft, from);
			const dark = pu.eclipse.z;
			const day = float(1).sub(dark);
			const turn = atan(q.y, q.x);
			const rays = sin(turn.mul(2).add(0.7))
				.mul(0.26)
				.add(sin(turn.mul(5).add(2.1)).mul(0.13))
				.add(sin(turn.mul(9).add(4.4)).mul(0.07))
				.add(0.85);
			const out = far.sub(R).max(0).div(R);
			const whole = smoothstep(0.86, 0.995, dark);
			const pearl = exp(out.div(rays).mul(-1.5))
				.mul(0.5)
				.add(exp(out.mul(-0.42)).mul(0.1));
			const thread = smoothstep(0.2, 0, out).mul(0.34);
			// (where the last of it goes, the first comes back : on the side the moon comes to last, then on the other)
			const beadAt = way.mul(R * 1.02).mul(step(pu.eclipse.x, 0).mul(2).sub(1));
			const bead = exp(length(q.sub(beadAt)).div(R).mul(-3.4))
				.mul(smoothstep(0.8, 0.97, dark))
				.mul(smoothstep(0.014, 0.05, abs(pu.eclipse.x)));
			crown.assign(
				vec3(1, 0.95, 0.84)
					.mul(sun.mul(1.5))
					.add(vec3(0.84, 0.91, 1).mul(pearl.mul(whole)))
					.add(vec3(1, 0.7, 0.56).mul(thread.mul(whole)))
					.mul(float(1).sub(moon))
					// (its glare lies over the sky before the moon too : by day, that one shows only where it bites)
					.add(
						vec3(1, 0.95, 0.84).mul(
							exp(out.mul(-1.6))
								.mul(0.36)
								.add(exp(out.mul(-0.4)).mul(0.16))
								.mul(day)
						)
					)
					.add(vec3(1, 0.94, 0.84).mul(bead))
					.mul(pu.eclipse.y)
					.mul(clear.mul(0.4).add(0.6))
			);
			eaten.assign(moon.mul(whole.mul(0.72)).mul(pu.eclipse.y));
			const shadow = smoothstep(R * 3, R * 2.35, length(q.sub(way.mul(pu.eclipse.x.mul(R * 3.8)))));
			copper.assign(mix(vec3(1), vec3(0.74, 0.23, 0.1), shadow.mul(pu.eclipse.w)));
			dimmed.assign(mix(vec3(1), vec3(0.62, 0.26, 0.16), pu.eclipse.z));
		});
		const moonlight = vec3(0).toVar();
		// (by day there is none : not worked out for nothing)
		If(pu.moonlit.greaterThan(0.001), () => {
			moonlight.assign(
				vec3(0.86, 0.93, 1)
					.mul(disc.mul(0.92).mul(copper).add(moonHalo.mul(dimmed)))
					.mul(moonSeen)
			);
		});
		// (now and then a shooting star, or a whole shower : a thin line of light, brightest at its head. A reflection : pale,
		// no glare round it, its line rocked and frayed by the same swell)
		const falling = float(0).toVar();
		rarely(pu.starLight.greaterThan(0.001), () => {
			const here = moonMirror.add(vec3(swell.x, 0, swell.y).mul(1.6));
			for (let i = 0; i < STARS; i++) {
				const head = pu.stars.element(i) as unknown as Vec4;
				const way = (pu.starTails.element(i) as unknown as Vec4).xyz.sub(head.xyz);
				const from = here.sub(head.xyz);
				const along = saturate(dot(from, way).div(dot(way, way).max(1e-6)));
				const far = length(from.sub(way.mul(along)));
				const thin = float(1).sub(along);
				falling.addAssign(
					smoothstep(thin.mul(0.0024).add(0.0008), 0, far)
						.mul(thin.pow(1.25))
						.mul(0.62)
						.add(exp(far.mul(-260)).mul(thin.pow(3)).mul(0.09))
						.add(exp(length(from).mul(-520)).mul(0.2))
						.mul(head.w)
				);
			}
		});
		// (fireworks, in the water only : each a ball of fine sparks opening fast, then slowing down, drooping, turning from white
		// to its colour, going out one by one. Their light is drawn out toward the eye and winds with each small wave, as any
		// lamp's in water ; a soft glow of their colour lies about them)
		const fires = vec3(0).toVar();
		rarely(pu.fireLight.greaterThan(0.001), () => {
			const here = moonMirror.add(vec3(swell.x, 0, swell.y).mul(2.4));
			// (the small waves, across the way to the eye, never in step from one side to the other)
			const drift = texture(maps.noise, p.mul(0.55).add(vec2(0.011, -0.017).mul(pu.time))).level(float(2));
			const wave = (length: number, pace: number, bends: number) =>
				sin(
					p.y
						.mul((Math.PI * 2) / length)
						.add(drift.r.mul(bends))
						.add(pu.time.mul(pace))
				);
			const winds = wave(0.17, 1.7, 5)
				.mul(0.6)
				.add(wave(0.092, -2.4, 7).mul(0.4))
				.mul(drift.g.mul(1.1).add(0.45))
				.toVar();
			for (let i = 0; i < FIRES; i++) {
				const place = pu.fires.element(i) as unknown as Vec4;
				const how = pu.fireHow.element(i) as unknown as Vec4;
				const color = pu.fireColors.element(i) as unknown as Vec4;
				const from = here.sub(place.xyz);
				const R = place.w;
				If(how.w.greaterThan(0.001).and(dot(from, from).lessThan(R.mul(R).mul(5))), () => {
					const across = normalize(cross(place.xyz, vec3(0, 1, 0)));
					const still = vec2(dot(from, across), dot(from, cross(across, place.xyz))).div(R);
					const flat = still.add(vec2(winds.mul(0.021), winds.mul(0.009))).toVar();
					const t = how.x;
					// (still rising : a spark, its tail under it)
					const under = flat.y.sub(t.mul(t).mul(-1.35));
					const rising = exp(abs(flat.x).mul(-75))
						.mul(smoothstep(-0.6, 0, under))
						.mul(smoothstep(0.04, -0.01, under))
						.mul(smoothstep(-1, -0.6, t))
						.mul(0.22);
					const age = max(t, 0);
					const willow = color.w;
					const open = float(1).sub(exp(age.mul(mix(float(-5), float(-3.4), willow))));
					const droop = age.mul(age).mul(mix(float(0.34), float(0.85), willow));
					const trail = mix(float(0.3), float(0.75), willow).mul(float(1).sub(age.mul(0.35)));
					const sparks = float(0).toVar();
					const cores = float(0).toVar();
					// (then it crackles, as it is heard to : tiny flashes about its sparks, here, there, never twice in a place)
					const crackles = float(0).toVar();
					const crackling = smoothstep(0.2, 0.36, age).mul(smoothstep(1, 0.72, age));
					for (const [layer, [count, far]] of [
						[15, 0.36],
						[26, 0.68],
						[38, 1]
					].entries()) {
						// (the farther along its trail, the longer it has been falling)
						const d = flat.add(vec2(0, droop.mul(far)));
						const r = length(d).max(1e-4);
						const turn = atan(d.y, d.x)
							.div(Math.PI * 2)
							.add(how.y.mul(3.7).add(layer * 0.31))
							.fract()
							.mul(count);
						const own = floor(turn);
						const seed = hash2(vec2(own, how.y.mul(91).add(layer * 7)));
						const other = hash2(vec2(own.add(3.3), how.y.mul(57).add(layer * 5)));
						const within = fract(turn).sub(0.5);
						const off = within.sub(seed.sub(0.5).mul(0.42)).mul((Math.PI * 2) / count);
						const aside = off.mul(r);
						const tip = open.mul(far).mul(other.mul(0.42).add(0.7));
						const behind = tip.sub(r);
						// (its trail thins to nothing behind it)
						const line = exp(aside.mul(aside).mul(exp(max(behind, 0).div(trail).mul(1.5)).mul(-5200)));
						const tail = smoothstep(-0.01, 0.02, behind)
							.mul(exp(behind.div(trail).mul(-3)))
							.mul(0.5);
						// (the spark itself : from its own place, longer toward the eye than across)
						const ahead = d.div(r);
						const gap = ahead.mul(behind.negate()).add(vec2(ahead.y.negate(), ahead.x).mul(aside));
						const [gx, gy] = [gap.x.mul(gap.x), gap.y.mul(gap.y)];
						const core = exp(gx.mul(-6500).sub(gy.mul(1300)));
						const bloom = exp(gx.mul(-900).sub(gy.mul(230))).mul(0.3);
						// (nothing of it over the next one's share of the round : cut there)
						const kept = smoothstep(0.5, 0.3, abs(within));
						// (each goes out in its own time, twinkling before it does)
						const lasts = seed.mul(0.45).add(0.55).add(willow.mul(0.2));
						const lives = sin(pu.time.mul(other.mul(9).add(7)).add(seed.mul(90)))
							.mul(0.45)
							.mul(smoothstep(0.3, 0.6, age))
							.add(1)
							.mul(smoothstep(lasts, lasts.sub(0.3), age))
							.mul(kept);
						sparks.addAssign(line.mul(tail).add(bloom).mul(lives));
						cores.addAssign(core.mul(lives));
						const beat = pu.time.mul(15).add(seed.mul(7)).mod(64).floor();
						const chance = hash2(vec2(own.mul(1.7).add(beat), how.y.mul(33).add(layer * 11)));
						const place = hash2(vec2(beat.add(own.mul(2.3)), how.y.mul(17).add(layer * 3)));
						// (from the spark's own place, straight : measured round the burst, a flash curled into a ring)
						const toward = own
							.add(seed.sub(0.5).mul(0.42).add(0.5))
							.div(count)
							.sub(how.y.mul(3.7).add(layer * 0.31))
							.mul(Math.PI * 2);
						const aloof = d.sub(vec2(cos(toward), sin(toward)).mul(tip)).add(
							vec2(place, fract(place.mul(7.3)))
								.sub(0.5)
								.mul(0.2)
						);
						const [px, py] = [aloof.x.mul(aloof.x), aloof.y.mul(aloof.y)];
						crackles.addAssign(
							exp(px.mul(-6000).sub(py.mul(2600)))
								.mul(step(0.8, chance))
								.mul(kept)
						);
					}
					const burst = step(0, t).mul(how.w);
					const white = exp(age.mul(-13));
					// (the glow about it, longer than wide)
					const about = still.mul(vec2(1, 0.62));
					const glow = exp(dot(about, about).mul(-3.2))
						.mul(open.mul(0.6).add(0.4))
						.mul(exp(age.mul(-1.6)));
					const flash = exp(length(about).mul(-9)).mul(exp(age.mul(-20)));
					fires.addAssign(
						mix(color.xyz, vec3(1, 0.96, 0.88), white.mul(0.65))
							.mul(sparks.add(cores.mul(0.7)).add(glow.mul(0.13)))
							.add(vec3(1, 0.95, 0.88).mul(cores.mul(0.42)))
							.add(vec3(1, 0.93, 0.8).mul(flash.mul(0.7)))
							.mul(burst)
							.add(
								vec3(1, 0.94, 0.82).mul(
									crackles.mul(crackling).mul(how.w.pow(0.4)).mul(step(0, t)).mul(1.9)
								)
							)
							.add(vec3(1, 0.82, 0.55).mul(rising.mul(step(t, 0))))
					);
				});
			}
			// (never whole : the clouds and the trees mirrored there veil some of it, and the back of each small wave turns away from
			// the sky)
			const patches = texture(maps.noise, p.mul(0.8).add(vec2(-0.013, 0.017).mul(pu.time))).level(float(2)).g;
			const kept = winds
				.mul(0.5)
				.add(0.72)
				.clamp(0.16, 1)
				.mul(smoothstep(0.33, 0.64, patches).mul(0.86).add(0.14));
			fires.mulAssign(kept.mul(clear.mul(0.75).add(0.25)));
		});
		// (some winter nights the northern lights : two long ribbons hung across the sky, never broken, their foot winding
		// slowly, green, fading to violet as they rise. Only ever seen in the water, never straight : upside down, pale, blurred,
		// broken by the swell)
		const lights = vec3(0).toVar();
		rarely(pu.aurora.greaterThan(0.001), () => {
			const q = moonMirror.xz.add(swell.mul(2.6)).div(max(moonMirror.y, 0.2)) as Vec2;
			for (const [base, seed, much, pace] of [
				[-0.72, 0.13, 1, 0.011],
				[-0.3, 0.57, 0.42, -0.008]
			] as const) {
				const slow = pu.time.mul(pace);
				const wave = (often: number, speed: number) =>
					sin(
						q.x
							.mul(often)
							.add(pu.time.mul(speed))
							.add(seed * often * 9)
					);
				// (long bends only : any steeper, against its upright rays it reads as cut into points)
				const foot = wave(1.9, 0.045)
					.mul(0.17)
					.add(wave(3.7, -0.06).mul(0.05))
					.add(wave(7.1, 0.08).mul(0.012))
					.add(base);
				const rise = q.y.sub(foot);
				// (its rays lean one way, then the other, as it bends)
				const x = q.x.add(rise.mul(wave(1.4, 0.03)).mul(0.35));
				// (brighter here than there along it, its rays drifting in it : never down to nothing)
				const noiseAt = (often: number, drift: number, row: number, blur: number) =>
					texture(maps.noise, vec2(x.mul(often).add(slow.mul(drift)), slow.add(seed + row))).level(
						float(blur)
					);
				const glow = smoothstep(0.28, 0.72, noiseAt(0.34, -1.7, 0, 3).r)
					.mul(0.75)
					.add(0.25);
				const rays = noiseAt(0.9, 2.6, 0.3, 3)
					.b.sub(0.5)
					.mul(0.9)
					.add(noiseAt(2.6, 3.4, 0.6, 3).g.sub(0.5).mul(0.4))
					.add(0.85)
					.clamp(0.4, 1.3);
				const height = glow.mul(0.12).add(rays.mul(0.07)).add(0.03);
				const curtain = smoothstep(-0.16, 0.09, rise).mul(exp(rise.max(0).div(height).mul(-1.25)));
				const tint = mix(vec3(0.1, 0.92, 0.46), vec3(0.46, 0.2, 0.88), smoothstep(0.04, 0.3, rise));
				// (the air alight all round it)
				const halo = exp(rise.sub(0.06).abs().mul(-4.5)).mul(0.1);
				lights.addAssign(tint.mul(curtain.mul(rays).add(halo)).mul(glow).mul(much).mul(1.25));
			}
			lights.mulAssign(pu.aurora);
		});
		// (all that is mirrored lies on its very face : over the fish and the stems, never hidden by them)
		// (the water turning : its long arms catch the light on one side, lie in their own shade on the other)
		const lit = dot(face.turning, vec2(-0.75, -0.66)).mul(1.5).clamp(-0.42, 0.6).mul(open).add(1);
		const water = mix(body.mul(lit), sky, fresnel)
			.add(lights.mul(0.17).mul(open))
			.add(vec3(0.84, 0.93, 1).mul(falling.mul(open)))
			.add(glints.mul(open))
			.mul(float(1).sub(eaten.mul(open)))
			.add(moonlight.mul(open))
			.add(crown.mul(open))
			.add(fires.mul(open).mul(0.8))
			.add(glowHere.mul(0.05));

		const color = water.toVar();
		// (the ice, and the snow on it, only where there is ice : the rest of the year, not one cycle spent on them —
		// on a phone, the water's dearest part)
		If(ice.greaterThan(1e-4), () => {
			// The ice : clear and dark over the deep, the sky in it ; frost on it, bubbles caught in it, a few cracks, a
			// whiter rim where it is thin
			const inside = field.sub(pu.iceThreshold);
			const iceTilt = vec2(
				texture(maps.noise, p.mul(1.4)).r.sub(0.5),
				texture(maps.noise, p.mul(1.4).add(0.5)).g.sub(0.5)
			).mul(0.05);
			const iceNormal = normalize(vec3(iceTilt.x, 1, iceTilt.y));
			const iceFresnel = float(0.03).add(float(0.97).mul(pow(float(1).sub(saturate(dot(iceNormal, toEye))), 5)));
			// (the sky in it dimmed, its clouds soft : bright, they read as patches of snow that took no track)
			const iceSky = (
				modest
					? sky
					: skyAt(
							maps,
							reflect(toEye.negate(), normalize(vec3(iceTilt.x.mul(0.4), 1, iceTilt.y.mul(0.4)))),
							p
						).color
			).mul(0.75);
			const thin = smoothstep(0.05, 0.0, inside);
			// (frost : fine feathers grown on it, in patches)
			const frostPatch = smoothstep(0.45, 0.75, texture(maps.noise, p.mul(0.45).add(0.27)).g);
			const feather = smoothstep(
				0.62,
				0.9,
				texture(maps.noise, p.mul(9))
					.b.mul(0.6)
					.add(texture(maps.noise, p.mul(23).add(0.4)).r.mul(0.4))
			);
			const frost = frostPatch.mul(feather).mul(0.75).add(thin.mul(0.25));
			const warp = texture(maps.noise, p.mul(0.5)).rg.sub(0.5).mul(0.9);
			const cracks = modest
				? float(0)
				: smoothstep(0.012, 0.002, iceCells(p.mul(0.9).add(warp))).mul(
						smoothstep(0.35, 0.6, texture(maps.noise, p.mul(0.3).add(0.8)).b)
					);
			// (bubbles : strings of them, small and round, white)
			const bubbleCell = floor(p.mul(55));
			const bubbleAt = bubbleCell.add(vec2(hash2(bubbleCell, 11), hash2(bubbleCell, 12)).mul(0.8).add(0.1));
			const bubbleSize = hash2(bubbleCell, 14).mul(0.22).add(0.08);
			const bubbleZone = smoothstep(0.55, 0.8, texture(maps.noise, p.mul(vec2(0.8, 2.6)).add(0.33)).r);
			// (one cell in three or so : scattered, never rows)
			const bubbles = modest
				? float(0)
				: smoothstep(bubbleSize, bubbleSize.mul(0.6), length(p.mul(55).sub(bubbleAt)))
						.mul(step(hash2(bubbleCell, 13), bubbleZone))
						.mul(step(0.62, hash2(bubbleCell, 15)));
			const pale = pu.skyHorizon.mul(0.72).add(pu.sunColor.mul(sunOnSurface).mul(0.12));
			// (clear : the bottom seen through it, darker and colder than through the water)
			// (the title's letters as pale as in the water, the frost and the bubbles drawn back from them : as white as they
			// are, they broke them up)
			const dark = body.mul(mix(vec3(0.72, 0.82, 0.92), vec3(1.06), letter));
			const bared = float(1).sub(max(letter, smoothstep(0, 0.45, letterShade)).mul(0.85));
			let iceColor = mix(dark, iceSky, iceFresnel.mul(0.7).add(0.03)) as Vec3;
			iceColor = mix(
				iceColor,
				pale,
				saturate(frost.mul(0.8).add(bubbles.mul(0.85)).add(cracks.mul(0.6))).mul(bared)
			) as Vec3;
			// (its very edge : a thin bright lip, and a dark line on the water against it)
			const lip = smoothstep(0.004, 0.012, inside).mul(smoothstep(0.024, 0.012, inside));
			iceColor = iceColor.add(pale.mul(lip.mul(0.3))) as Vec3;
			// (so thin at its very edge it is clear : the water seen through it, no dark slivers)
			iceColor = mix(water.mul(0.92), iceColor, smoothstep(0.0, 0.012, inside)) as Vec3;

			// (the northern lights, dimmer in the ice)
			iceColor = iceColor.add(lights.mul(0.1)).add(fires.mul(0.45)) as Vec3;

			// The snow on it, away from its edges, swept by the wind ; where it was kicked, pushed aside, the ice bare
			const hole = holesAt(maps, p).toVar();
			const outside = hole.x;
			const holeSide = hole.yz;
			const bankWidth = hole.w;
			const cleared = smoothstep(0, -0.008, outside);
			// (the snow pushed out banks up just outside, lit on its sun side)
			const bank = smoothstep(-0.004, 0.006, outside).mul(smoothstep(bankWidth, 0.004, outside));
			const sunSide = dot(holeSide, normalize(pu.sunDirection.xz.add(0.0001)));
			const banked = bank;
			// (its rim lit on the sun's side, in shade on the other ; the wall inside shades the ice by it)
			const relief = bank.mul(sunSide);
			const walled = smoothstep(-0.012, 0, outside)
				.mul(smoothstep(-0.2, -0.8, sunSide))
				.mul(float(1).sub(smoothstep(0, 0.002, outside)));
			// (a few crumbs left on the bare ice, fixed on it)
			const crumbCell = floor(p.mul(90));
			const crumb = smoothstep(0.32, 0.22, length(p.mul(90).sub(crumbCell).sub(0.5))).mul(
				step(0.86, hash2(crumbCell, 23))
			);
			const crumbs = modest ? float(0) : crumb.mul(smoothstep(-0.004, -0.04, outside));
			const along = vec2(dot(p, pu.windDirection), dot(p, vec2(pu.windDirection.y.negate(), pu.windDirection.x)));
			const swept = texture(maps.noise, along.mul(vec2(0.5, 2.4)).add(0.4))
				.g.sub(0.5)
				.mul(0.08);
			const drift = texture(maps.noise, p.mul(1.6)).r.sub(0.5).mul(0.08).add(swept);
			// (patches with a clean edge : white or bare, never a grey veil)
			const lying = smoothstep(SNOW_INSET[0], SNOW_INSET[0] + 0.03, inside.add(drift).sub(0.02))
				.mul(pu.snow)
				.mul(ice);
			const snow = lying.mul(float(1).sub(cleared)).max(crumbs.mul(lying).mul(0.9));
			// (soft swells of the wind, not a crinkle : by the low moon a strong relief turns to grain)
			const bump = vec2(
				texture(maps.noise, p.mul(1.2).add(vec2(0.02, 0))).r.sub(
					texture(maps.noise, p.mul(1.2).sub(vec2(0.02, 0))).r
				),
				texture(maps.noise, p.mul(1.2).add(vec2(0, 0.02))).r.sub(
					texture(maps.noise, p.mul(1.2).sub(vec2(0, 0.02))).r
				)
			).mul(1.2);
			// (the pointer's track, as on the drifts and in the garden : a soft hollow, modelled by the light, a little shaded
			// down in it ; never a drawn line)
			const track = tracks.trackAt(p).mul(lying);
			const trackSlope = tracks.trackSlope(p).mul(lying.mul(-0.022));
			const snowNormal = normalize(vec3(bump.x.negate().sub(trackSlope.x), 1, bump.y.negate().sub(trackSlope.y)));
			const thinSnow = smoothstep(0.25, 0.9, lying);
			// (lit as the drifts are, as the garden's snow : the sun models it, the sky fills its shade, bluer)
			const snowLight = pu.sunColor
				.mul(saturate(dot(snowNormal, pu.sunDirection).mul(0.85).add(0.15)).mul(sunOnSurface).mul(0.36))
				.add(
					pu.skyZenith
						.mul(0.34)
						.add(pu.skyHorizon.mul(0.22))
						.add(vec3(0.1, 0.13, 0.21).mul(pu.night))
						.mul(snowNormal.y.mul(0.4).add(0.6))
						.mul(float(1).sub(track.mul(0.18)))
				)
				.add(glowHere.mul(0.3));
			const packed = smoothstep(0, 1, track).mul(0.14);
			const albedo = mix(
				mix(vec3(0.66, 0.76, 0.94), vec3(0.93, 0.95, 0.99), thinSnow.mul(sunOnSurface.mul(0.4).add(0.6))),
				vec3(0.78, 0.84, 0.94),
				packed
			);
			const sparkle = modest
				? float(0)
				: glint(p, toEye, 31).mul(sunOnSurface).mul(float(1).sub(pu.night)).mul(1.2);
			const snowColor = albedo
				.mul(snowLight)
				.mul(float(1).add(relief.mul(0.3)))
				.mul(title.carved(maps, p))
				.add(sparkle);
			iceColor = iceColor.mul(float(1).sub(walled.mul(0.35))) as Vec3;

			const iced = mix(water, iceColor, ice) as Vec3;
			color.assign(mix(iced, snowColor, saturate(snow.add(banked.mul(lying).mul(0.6)))));
		});
		return vec4(grade(color), 1);
	})();
	return material;
}
