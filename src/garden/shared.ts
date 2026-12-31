import {
	Fn,
	If,
	cameraPosition,
	cos,
	dot,
	exp,
	float,
	floor,
	hash,
	int,
	length,
	max,
	mix,
	normalize,
	positionView,
	pow,
	saturate,
	select,
	sin,
	smoothstep,
	sqrt,
	step,
	texture,
	uint,
	uniform,
	uniformArray,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import {
	AddEquation,
	Color,
	CustomBlending,
	Matrix4,
	type Node,
	type NodeMaterial,
	OneFactor,
	SrcAlphaFactor,
	SrcColorFactor,
	type Texture,
	Vector2,
	Vector3,
	Vector4,
	ZeroFactor
} from 'three/webgpu';

import { readPixels } from '#utils/readPixels.ts';
import { SITE_PAPER } from '#utils/sitePaper.ts';

import { GRASS } from './config';
import { FIREFLY, RESTING_RHYTHM, glowsOf, graded } from './dusk';
import { drawnBySoftware } from './gpu';
import { SEASON_LOOKS, type SeasonLook } from './seasons';

export type Float = Node<'float'>;
export type Vec2 = Node<'vec2'>;
export type Vec3 = Node<'vec3'>;
export type Vec4 = Node<'vec4'>;

/** A print and its label, two prints while the path goes from one to the next */
const MAX_HELD = 4;
export const MAX_RECTS = 48;
export const MAX_GLOWS = 8;
export const SEASON_BAND = 4.5;

export const u = {
	time: uniform(0),
	/** The lawn's height, a share of `GRASS.length` (what lies on it follows) */
	grassHeight: uniform(GRASS.height),
	windTravel: uniform(0),
	windStrength: uniform(1),
	windDirection: uniform(new Vector2(1, 0)),

	sunDirection: uniform(new Vector3(-0.45, 0.75, -0.5).normalize()),
	/** Its length is the same whatever the season : a low winter sun would throw shadows far off what casts them */
	shadowCast: uniform(new Vector2(-0.52, -0.855)),
	sunColor: uniform(new Color(1, 0.93, 0.82)),
	skyColor: uniform(new Color(0.5, 0.6, 0.7)),
	bounceColor: uniform(new Color(0.25, 0.28, 0.12)),
	dusk: uniform(0),
	canopyShade: uniform(0.45),
	canopyBare: uniform(0),
	exposure: uniform(1),

	/** The camera's, for the passes drawn without it */
	viewProjection: uniform(new Matrix4()),
	eye: uniform(new Vector3()),

	fieldOrigin: uniform(new Vector2()),
	fieldSize: uniform(new Vector2(10, 10)),

	/** (x, z, half width, half depth), (cos, sin, lift, shadow) */
	rects: uniformArray<'vec4'>(
		Array.from({ length: MAX_RECTS }, () => new Vector4(0, 0, 0, 0)),
		'vec4'
	),
	rectsMore: uniformArray<'vec4'>(
		Array.from({ length: MAX_RECTS }, () => new Vector4(1, 0, 0, 0)),
		'vec4'
	),
	/** How many of them are there (the first ones) */
	rectCount: uniform(0, 'int'),

	/** How much of the snow is off the words written on the lawn (`lawnWords`) */
	wordsBare: uniform(0),

	lamp: uniform(new Vector4(0, 2, 0, 0)),

	glows: uniformArray<'vec4'>(
		Array.from({ length: MAX_GLOWS }, () => new Vector4(0, -10, 0, 0)),
		'vec4'
	),

	/** 0 until the lawn has spread to the screen's edges, then up to 1 : the leaves fall, the flowers open */
	lawnLife: uniform(1),
	/** `lawnLife` as the leaves last turned : the last season's leaves are the ones already coming down by then */
	fallLife: uniform(1),

	resting: uniform(0),

	front: uniform(-1000),
	fallFront: uniform(-1000),
	/** The sheets held up in the air : centre (x, z) and half sizes on the ground. Nothing falls through them */
	held: uniformArray<'vec4'>(
		Array.from({ length: MAX_HELD }, () => new Vector4()),
		'vec4'
	),
	fallOrigin: uniform(new Vector2()),
	frontOrigin: uniform(new Vector2()),

	/** The lawn as a ring on screen : inner front (leaving) and outer front (arriving), its centre (NDC), aspect, reach */
	growth: uniform(-0.65),
	growthOuter: uniform(1.6),
	/** Thin for the 404 meadow's clean round edge */
	growthBand: uniform(0.42),
	growthCenter: uniform(new Vector2()),
	growthAspect: uniform(1),
	growthReach: uniform(2),
	paper: uniform(new Color(SITE_PAPER))
};

const seasonUniform = <K extends keyof SeasonLook>(key: K) => {
	const value = SEASON_LOOKS.autumn[key];
	const make = () =>
		(typeof value === 'string' ? uniform(new Color(value)) : uniform(value as number)) as unknown as Float & {
			value: unknown;
		};
	return { from: make(), to: make() };
};

export const seasonUniforms = {
	root: seasonUniform('root'),
	mid: seasonUniform('mid'),
	tip: seasonUniform('tip'),
	dry: seasonUniform('dry'),
	dryShare: seasonUniform('dryShare'),
	length: seasonUniform('length'),
	soil: seasonUniform('soil'),
	leaves: seasonUniform('leaves'),
	flowers: seasonUniform('flowers'),
	frost: seasonUniform('frost'),
	snow: seasonUniform('snow')
};

type SeasonKey = keyof typeof seasonUniforms;

export function setSeasonUniforms(side: 'from' | 'to', look: SeasonLook) {
	for (const key of Object.keys(seasonUniforms) as SeasonKey[]) {
		const target = seasonUniforms[key][side];
		const value = look[key];
		if (typeof value === 'string') (target.value as unknown as Color).set(value);
		else target.value = value;
	}
}

/** R and G two fbm, B a finer one (scripts/garden/noise.mjs) */
export const noise = { texture: null as unknown as Texture };

export const sampleNoise = (coord: Vec2) => texture(noise.texture, coord);

/** The same on the CPU, its channel `channel` (0..1), read `side` across (512 : its own texels). Null if the image can't be read */
export const noiseReader = (side = 256) => readPixels(noise.texture.image as ImageBitmap, side);

/** R crisp shadow, G soft shadow, B bare boughs (scripts/garden/canopy.mjs) */
export const canopy = { texture: null as unknown as Texture };

/** How much of the new season has reached `ground` : 1 beyond the front's radius, ragged edge */
export const seasonShare = (ground: Vec2) => {
	const ragged = sampleNoise(ground.mul(0.09)).r.sub(0.5).mul(3);
	const distance = length(ground.sub(u.frontOrigin)).add(ragged);
	return smoothstep(u.front, u.front.add(SEASON_BAND), distance);
};

/** Wider than the season's front, so each leaf has time to come down (× SEASON_BAND) */
export const FALL_BAND = 2.2;

/**
 * The season's front as the flowers see it : on the same front, but as wide as the leaves' fall, each flower a little
 * early or late (`jitter`, 0 to 1) : they close slowly, one here, one there, and the new ones open as slowly
 */
export const bloomShare = (ground: Vec2, jitter: Float) => {
	const ragged = sampleNoise(ground.mul(0.09)).r.sub(0.5).mul(3);
	const distance = length(ground.sub(u.frontOrigin))
		.add(ragged)
		.add(jitter.sub(0.5).mul(SEASON_BAND * 0.8));
	return smoothstep(u.front, u.front.add(SEASON_BAND * FALL_BAND), distance);
};

export const seasonFall = (ground: Vec2) => {
	const ragged = sampleNoise(ground.mul(0.09)).r.sub(0.5).mul(3);
	const distance = length(ground.sub(u.fallOrigin)).add(ragged);
	return smoothstep(u.fallFront, u.fallFront.add(SEASON_BAND * FALL_BAND), distance);
};

export const seasonValue = <K extends SeasonKey>(key: K, share: Float) => {
	const { from, to } = seasonUniforms[key];
	const value = mix(from, to, share);
	return (key === 'length' ? value.mul(u.grassHeight) : value) as unknown as K extends
		'root' | 'mid' | 'tip' | 'dry' | 'soil'
		? Vec3
		: Float;
};

/**
 * The words written on the lawn : centre (x, z), half sizes. (Never an array : one more buffer in the vertices of all
 * that asks for the snow, more than a GPU gives them)
 */
export const lawnWords = [uniform(new Vector4(0, 0, 1, 1)), uniform(new Vector4(0, 0, 1, 1))];
/** How far the drifts come down under the words written on the lawn */
const WORDS_BARE = 0.5;

/** Where the snow lies once winter is there (0..1) */
export const snowCover = (ground: Vec2) => {
	const drifts = sampleNoise(ground.mul(0.075).add(vec2(0.31, 0.77)))
		.g.mul(0.72)
		.add(sampleNoise(ground.mul(0.29)).r.mul(0.28));
	// (thinner where words are written, white on white : what is left of it lies in patches, its edges as everywhere)
	const written = lawnWords
		.map((word) => {
			const off = ground.sub(word.xy).div(word.zw);
			return exp(dot(off, off).negate()) as Float;
		})
		.reduce((most, each) => max(most, each) as Float);
	return smoothstep(0.4, 0.62, drifts.sub(written.mul(u.wordsBare).mul(WORDS_BARE))) as Float;
};

export const snowAt = (ground: Vec2, share: Float, cover = snowCover(ground)) =>
	(seasonValue('snow', share) as Float).mul(cover);

/**
 * How much of a flower the snow leaves (0 : none, buried). There or not, whole, by where the snow of a season lies ; from
 * one season to the next it closes, or opens, all along the front's passing (by how deep the snow is, it went out at once)
 */
export const clearOfSnow = (ground: Vec2, cover = snowCover(ground)) => {
	const clear = (share: number) => smoothstep(0.12, 0.1, snowAt(ground, float(share), cover));
	return mix(clear(0), clear(1), smoothstep(0.05, 0.75, seasonShare(ground))) as Float;
};

export const GROWTH_BAND = 0.42;
/** How far, in all, its noise pushes that front in and out, the band at its widest */
export const GROWTH_RAGGED = 0.14;

export const lawnAt = (ground: Vec2) => {
	const clip = u.viewProjection.mul(vec4(ground.x, 0, ground.y, 1));
	const ndc = clip.xy.div(clip.w.max(1e-3));
	const offset = ndc.sub(u.growthCenter).mul(vec2(u.growthAspect, 1));
	const round = length(offset).div(u.growthReach);
	// (a thin front, a small round, is a clean edge)
	const ragged = sampleNoise(ground.mul(0.45)).r.sub(0.5).mul(u.growthBand.div(GROWTH_BAND).mul(GROWTH_RAGGED));
	const place = select(clip.w.greaterThan(0), round.add(ragged), float(9));
	return smoothstep(u.growth, u.growth.add(GROWTH_BAND), place).mul(
		smoothstep(u.growthOuter, u.growthOuter.sub(u.growthBand), place)
	);
};

/** How much of the lawn is there where the eye sees `at`, a point over it : what stands on it ends where it ends */
export const lawnBehind = (at: Vec3) => {
	const beyond = cameraPosition.y.div(cameraPosition.y.sub(at.y).max(0.1));
	return lawnAt(mix(cameraPosition.xz, at.xz, beyond) as unknown as Vec2);
};

export const cellRandom = (cell: Vec2, salt: number) => {
	const ix = uint(int(cell.x).add(65536));
	const iz = uint(int(cell.y).add(65536));
	return hash(
		ix
			.mul(uint(73856093))
			.bitXor(iz.mul(uint(19349663)))
			.add(uint(Math.imul(salt, 83492791) >>> 0))
	);
};

/** The same on the CPU */
export const cellRandomAt = (x: number, z: number, salt: number) => {
	const seed = ((Math.imul(x + 65536, 73856093) ^ Math.imul(z + 65536, 19349663)) + Math.imul(salt, 83492791)) >>> 0;
	const state = (Math.imul(seed, 747796405) + 2891336453) >>> 0;
	const word = Math.imul((state >>> ((state >>> 28) + 4)) ^ state, 277803737);
	return (((word >>> 22) ^ word) >>> 0) / 2 ** 32;
};

export const RESTING = { cell: 1.9, height: 0.36 } as const;

export const restingSpot = (cell: Vec2) => {
	const random = (salt: number) => cellRandom(cell, 700 + salt);
	const ground = cell.add(vec2(random(1), random(2)).mul(0.8).add(0.1)).mul(RESTING.cell) as Vec2;
	const { pace, from, to, breath: breathing, depth } = RESTING_RHYTHM;
	const stay = sin(u.time.mul(random(4).mul(pace[1]).add(pace[0])).add(random(5).mul(40)));
	const breath = sin(u.time.mul(random(4).mul(breathing[1]).add(breathing[0])).add(random(3).mul(20)))
		.mul(depth)
		.add(1 - depth);
	const glow = smoothstep(from, to, stay)
		.mul(breath)
		.mul(step(0.5, random(3)))
		.mul(u.resting) as Float;
	return { ground, glow };
};

const restingAt = Fn(([world]: [Vec3]) => {
	const total = float(0).toVar();
	If(u.resting.greaterThan(0.002), () => {
		const base = floor(world.xz.div(RESTING.cell).sub(0.5));
		for (let j = 0; j < 2; j++) {
			for (let i = 0; i < 2; i++) {
				const { ground, glow } = restingSpot(base.add(vec2(i, j)) as Vec2);
				const offset = world.sub(vec3(ground.x, RESTING.height, ground.y));
				const squared = dot(offset, offset);
				total.addAssign(
					glow.mul(float(1).div(squared.mul(9).add(1))).mul(smoothstep(0.92, 0.3, sqrt(squared)))
				);
			}
		}
	});
	return vec3(1, 0.8, 0.36).mul(total.mul(3.4));
});

export const fieldUV = (ground: Vec2) => ground.sub(u.fieldOrigin).div(u.fieldSize);

export const fieldInside = (uv: Vec2) => {
	const edge = vec2(0.5).sub(uv.sub(0.5).abs());
	return smoothstep(0, 0.06, edge.x).mul(smoothstep(0, 0.06, edge.y));
};

export const viewDistance = () => positionView.z.negate();

export const dapple = (world: Vec3) => {
	const along = u.sunDirection.xz.div(max(u.sunDirection.y, 0.2));
	const ground = world.xz.add(along.mul(world.y));
	const sway = vec2(sin(u.time.mul(0.55)), cos(u.time.mul(0.41)))
		.mul(0.03)
		.mul(u.windStrength.add(0.3));
	const low = texture(canopy.texture, ground.add(sway).div(6.5));
	const high = texture(canopy.texture, ground.sub(sway.mul(0.6)).div(11).add(vec2(0.37, 0.61)));
	const leaves = smoothstep(0.12, 0.8, low.r.mul(0.62).add(high.g.mul(0.38)));
	const boughs = low.b.mul(0.7).add(0.3).mul(high.b.mul(0.35).add(0.65));
	const light = mix(leaves, boughs, u.canopyBare);
	const drift = u.windDirection.mul(u.time.mul(0.012));
	// (clouds passing far above, carried by the wind : the light a little lower for a while, wider than the screen, never a
	// patch with an edge ; fainter still by moonlight and on the snow)
	const cover = sampleNoise(ground.mul(0.022).add(drift.mul(0.8))).g;
	const clouds = smoothstep(0.3, 0.68, cover);
	const depth = mix(mix(float(0.78), float(0.88), u.dusk), float(0.92), u.canopyBare);
	return mix(u.canopyShade, float(1), light).mul(mix(depth, float(1), clouds));
};

export const foliageLight = Fn(
	([albedo, n, toEye, world, occlusion, sunlit, through]: [Vec3, Vec3, Vec3, Vec3, Float, Float, Float]) => {
		const L = u.sunDirection;
		const wrap = saturate(dot(n, L).add(0.14).div(1.14));
		// (light bounced from leaf to leaf : what is hidden from the sky goes deep in its own colour, never to a flat grey)
		const bounced = albedo.mul(1.6).add(0.62).min(1) as Vec3;
		const hidden = vec3(1)
			.sub(vec3(1).sub(bounced).mul(float(1).sub(occlusion)))
			.mul(occlusion) as Vec3;
		const skyAmount = hidden.mul(n.y.mul(0.45).add(0.55));
		const sky = (u.skyColor as unknown as Vec3).mul(skyAmount);
		const bounce = u.bounceColor.mul(n.y.negate().mul(0.5).add(0.5)).mul(occlusion);
		const sun = u.sunColor.mul(wrap.mul(sunlit));
		const diffuse = albedo.mul(
			sky
				.add(bounce)
				.add(sun)
				.add(glowsAt(world).add(restingAt(world)).mul(occlusion.mul(0.5).add(0.5)))
				.add(lampAt(world, n).mul(occlusion.mul(0.6).add(0.4)))
		);
		const view = toEye.negate();
		const ahead = saturate(dot(normalize(view.xz.add(vec2(0, 1e-4))), normalize(L.xz.add(vec2(0, 1e-4)))));
		const forward = pow(ahead, 2)
			.mul(0.55)
			.add(pow(saturate(dot(view, L)), 3));
		const transmitted = albedo
			.mul(vec3(1.08, 1.15, 0.5))
			.mul(u.sunColor)
			.mul(forward.mul(through).mul(sunlit).mul(1.65));
		return diffuse.add(transmitted);
	}
);

/**
 * What changes slowly over a surface : worked out at its corners where the processor draws, at each pixel elsewhere (a
 * million of them, each looking at the fireflies, the boughs, the lamp : half its frame)
 */
export const atCorners = <T extends Float | Vec2 | Vec3>(node: T) =>
	(drawnBySoftware() ? varying(node as unknown as Vec3) : node) as unknown as T;

/** `foliageLight` for any colour, at a surface's corners : what the sky and the lamps give it, what the sun does */
export const lightAtCorners = (n: Vec3, toEye: Vec3, world: Vec3, occlusion: Float, sunlit: Float, through: Float) => {
	const under = (sun: Float) => foliageLight(vec3(0.5), n, toEye, world, occlusion, sun, through).mul(2) as Vec3;
	const sky = under(float(0));
	return { sky: varying(sky) as unknown as Vec3, sun: varying(under(sunlit).sub(sky)) as unknown as Vec3 };
};

const lampAt = (world: Vec3, n: Vec3) => {
	const offset = u.lamp.xyz.sub(world);
	const distanceSq = dot(offset, offset);
	const facing = saturate(dot(n, normalize(offset)).mul(0.6).add(0.4));
	const pool = float(1).div(distanceSq.mul(0.55).add(1)).pow(2);
	return vec3(1, 0.78, 0.52).mul(u.lamp.w.mul(pool).mul(facing));
};

export const glowsAt = (world: Vec3) => glowsOf(u.glows, MAX_GLOWS, world, 1, FIREFLY.strength);

export const grade = (color: Vec3) =>
	graded(color, {
		exposure: u.exposure as unknown as Float,
		night: u.dusk as unknown as Float,
		saturation: 1.24,
		curve: 0.35,
		split: true
	});

export const output = (color: Vec3) => {
	const distance = viewDistance();
	const hazed = mix(color, u.skyColor.mul(1.6), smoothstep(8, 22, distance).mul(0.2));
	return vec4(grade(hazed), distance);
};

/** Multiplies over what is drawn (a shadow, a glass wing), leaving the scene's alpha (view distance) as it is */
export const multiplied = <T extends NodeMaterial>(material: T) => {
	material.transparent = true;
	material.depthWrite = false;
	material.blending = CustomBlending;
	material.blendEquation = AddEquation;
	material.blendSrc = ZeroFactor;
	material.blendDst = SrcColorFactor;
	material.blendEquationAlpha = AddEquation;
	material.blendSrcAlpha = ZeroFactor;
	material.blendDstAlpha = OneFactor;
	return material;
};

/** A pane over what is drawn (an insect's glass wing) : its own light added, what is behind let through by its alpha */
export const glazed = <T extends NodeMaterial>(material: T) => {
	multiplied(material);
	material.blendSrc = OneFactor;
	material.blendDst = SrcAlphaFactor;
	return material;
};

/** A glass wing as painted (its veins dark, its membrane clear), `lit` as a white sheet would be there */
export const glassWing = (painted: Vec3, lit: Vec3) => {
	const clear = painted.r.add(painted.g).add(painted.b).div(3);
	return vec4(lit.mul(painted).mul(clear.mul(0.26).add(0.07)), clear.mul(0.6).add(0.34)) as Vec4;
};

/** What falls there would pass through a held sheet : the air keeps clear of it */
export const underHeld = (ground: Vec2) => {
	let under: Float = float(0);
	for (let i = 0; i < MAX_HELD; i++) {
		const sheet = u.held.element(i);
		const away = ground.sub(sheet.xy).abs();
		const inside = smoothstep(sheet.z.add(0.3), sheet.z, away.x)
			.mul(smoothstep(sheet.w.add(0.3), sheet.w, away.y))
			.mul(step(0.001, sheet.z));
		under = under.max(inside) as Float;
	}
	return under;
};
