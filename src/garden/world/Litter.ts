import {
	Break,
	Discard,
	Fn,
	If,
	Loop,
	attribute,
	cameraPosition,
	cameraProjectionMatrix,
	cameraViewMatrix,
	cos,
	dot,
	float,
	floor,
	fract,
	instanceIndex,
	int,
	length,
	mix,
	normalize,
	positionWorld,
	pow,
	saturate,
	sin,
	smoothstep,
	step,
	texture,
	uniform,
	uniformArray,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import { DoubleSide, Mesh, NodeMaterial, Vector2 } from 'three/webgpu';

import { CAMERA, OCCLUSION, WIND } from '../config';
import { SEASON_LOOKS, type Season } from '../seasons';
import {
	type Float,
	type Vec2,
	type Vec3,
	type Vec4,
	bloomShare,
	cellRandom,
	cellRandomAt,
	clearOfSnow,
	dapple,
	fieldInside,
	fieldUV,
	foliageLight,
	lawnAt,
	multiplied,
	noiseReader,
	output,
	sampleNoise,
	seasonFall,
	seasonShare,
	seasonValue,
	snowAt,
	snowCover,
	u,
	underHeld
} from '../shared';
import type { GroundInputs } from './Grass';
import { LITTER_GRID, MEADOW_GRID, atlases, cellUV, insideCell } from './atlases';
import { createFan } from './fan';
import { partedAt } from './passers';
import { bending, createStem, laidUnder, stemAt, stemColor } from './stem';

type LitterKind = 'leaves' | 'flowers';

const SETTINGS = {
	leaves: { cell: 0.34, spokes: 24, rings: [0.35, 0.7, 1] },
	flowers: { cell: 0.24, spokes: 40, rings: [0.18, 0.42, 0.72, 1] }
} as const;
/** Their fans where the GPU is small : a few millimetres wide on a phone, each corner of a flower looking at all those around it */
const MODEST = {
	leaves: { spokes: 14, rings: [0.55, 1] },
	flowers: { spokes: 26, rings: [0.42, 1] }
} as const;

/** The meadow's flowers, cells of `scripts/garden/meadow.mjs` : radius, height, cup, relief (`petals`, `inner`), `stand` for upright sprigs */
type Bloom = { size: number; height: number; cup: number; petals?: number; inner?: number; stand?: number };
const FLOWERS = {
	magnolia: { size: 0.145, height: 0.4, cup: 0.3, petals: 6, inner: 0.68 },
	tulip: { size: 0.085, height: 0.5, cup: 0.5, petals: 3 },
	cherry: { size: 0.07, height: 0.34, cup: 0.12, petals: 5 },
	daffodil: { size: 0.09, height: 0.46, cup: 0.1, petals: 3, inner: 0.4 },
	peony: { size: 0.15, height: 0.5, cup: 0.25, petals: 8, inner: 0.7 },
	wisteria: { size: 0.3, height: 0.4, cup: 0, stand: -1 },
	cornflower: { size: 0.092, height: 0.56, cup: 0.05 },
	scabious: { size: 0.1, height: 0.58, cup: -0.05 },
	rose: { size: 0.105, height: 0.52, cup: 0.3, petals: 5, inner: 0.66 },
	lavender: { size: 0.3, height: 0.5, cup: 0, stand: 1 },
	dahlia: { size: 0.145, height: 0.6, cup: 0.08, petals: 13, inner: 0.62 },
	poppy: { size: 0.105, height: 0.6, cup: 0.3, petals: 4, inner: 0.3 },
	daisy: { size: 0.085, height: 0.56, cup: 0.02, inner: 0.28 },
	chrysanthemum: { size: 0.115, height: 0.5, cup: -0.12, inner: 0.54 },
	cosmos: { size: 0.105, height: 0.58, cup: -0.06, petals: 8 },
	anemone: { size: 0.09, height: 0.56, cup: 0.08, petals: 5, inner: 0.25 },
	aster: { size: 0.075, height: 0.44, cup: -0.04, inner: 0.23 },
	nerine: { size: 0.12, height: 0.54, cup: 0.1 },
	hellebore: { size: 0.09, height: 0.3, cup: 0.2, petals: 5, inner: 0.33 },
	crocus: { size: 0.068, height: 0.4, cup: 0.1 },
	snowdrop: { size: 0.062, height: 0.26, cup: 0.15, petals: 3, inner: 0.4 },
	cyclamen: { size: 0.07, height: 0.26, cup: 0.2 },
	jasmine: { size: 0.29, height: 0.34, cup: 0, stand: 1 },
	heather: { size: 0.29, height: 0.3, cup: 0, stand: 1 }
} satisfies Record<string, Bloom>;
type Flower = keyof typeof FLOWERS;
const blooms: Bloom[] = Object.values(FLOWERS);

export const MEADOW = {
	names: Object.keys(FLOWERS) as Flower[],
	size: blooms.map((flower) => flower.size),
	height: blooms.map((flower) => flower.height),
	cup: blooms.map((flower) => flower.cup),
	stand: blooms.map((flower) => flower.stand ?? 0),
	petals: blooms.map((flower) => flower.petals ?? 0),
	inner: blooms.map((flower) => flower.inner ?? 0)
};

/**
 * An upright flower's foot : down among the blades (higher, winter's shorter ones left it bare, as if laid on them) ; how
 * much light reaches it `tall` up it (0..2) : little at its foot, all of it once out of them
 */
export const SPRIG_FOOT = 0.03;
export const sprigShade = (tall: Float) => mix(float(0.22), float(1), smoothstep(0.06, 0.62, tall)) as Float;

/** An upright flower : faces the eye across the lawn, leaning back a little so its height still shows from above. It bends up to `most` (rad) ; `laid` by a sheet, it lies back at full length, under the paper */
export const standing = (foot: Vec3, sheet: Vec2, size: Float, lean: Vec2, most: Float = float(0.6), laid: Float = float(0)) => {
	const toEye = normalize(
		cameraPosition
			.sub(foot)
			.mul(vec3(1, 0, 1))
			.add(vec3(0, 0, 1e-4))
	);
	const right = vec3(toEye.z, 0, toEye.x.negate());
	const up = normalize(vec3(0, mix(float(1), float(0.16), laid), 0).sub(toEye.mul(mix(float(0.6), float(1), laid))));
	const tall = sheet.y.add(1);
	const { aside, up: high } = bending(lean, most).at(size.mul(2).max(1e-4) as Float, tall.mul(0.5) as Float);
	const position = foot
		.add(right.mul(sheet.x.mul(size)))
		.add(up.mul(high))
		.add(vec3(aside.x, 0, aside.y)) as Vec3;
	return { position, normal: normalize(toEye.add(vec3(0, 0.8, 0))) as Vec3 };
};

/** Where a meadow flower is drawn at all : the same for itself and for its neighbours keeping clear of it */
const FLOWER_THRESHOLD = 0.1;
/** Salt of the flowers' own randoms */
const FLOWER_SALT = 900;

/**
 * How far the nearest flower of the lawn's own is from (x, z), 1 at most, as the shader sows them (`Litter.meadowHead`,
 * in the season with the most) : one that never opened, crowded out, counts too. An upright sprig leans away from the
 * eye : one standing in front counts for nearer than it is
 */
export const flowersAround = () => {
	const read = noiseReader();
	const { cell } = SETTINGS.flowers;
	const most = Math.max(...Object.values(SEASON_LOOKS).map(({ flowers }) => flowers));
	return (x: number, z: number) => {
		let nearest = 1;
		const [column, row] = [Math.floor(x / cell), Math.floor(z / cell)];
		for (let i = column - 5; i <= column + 5; i++)
			for (let j = row - 5; j <= row + 8; j++) {
				const own = (n: number) => cellRandomAt(i, j, FLOWER_SALT + n);
				const [fx, fz] = [(i + own(1)) * cell, (j + own(2)) * cell];
				const patch = read ? Math.min(1, Math.max(0, (read(fx * 0.11 + 3.1, fz * 0.11 + 3.1, 0) - 0.4) / 0.3)) : 1;
				const chance = most * (patch * patch * (3 - 2 * patch) * 0.7 + 0.07);
				if (chance - own(3) * 0.85 < FLOWER_THRESHOLD - 0.02) continue;
				nearest = Math.min(nearest, Math.hypot(fx - x, (fz - z) * (fz > z ? 0.6 : 1)));
			}
		return nearest;
	};
};

/** How far up the lawn, on the screen, something stands for each unit it is above the ground */
const SLANT = 1 / Math.tan((CAMERA.pitch * Math.PI) / 180);
/**
 * What a flower covers of the lawn as the eye sees it : a round where its head is, or, for a sprig leaning back from its
 * foot, a band (from, to, half its width : shares of its size)
 */
const COVERS = { head: 1, from: 0.55, to: 1.55, wide: 0.6 } as const;
/** (toward the screen's edges, the higher one goes further out : room kept for each unit between their heights) */
const PARALLAX = 0.36;
/** (domed florets fall lower than their heart, and show their side) */
const DOME = { low: 0.5, wide: 0.16 } as const;
/** Up the lawn from `from` to `to`, `wide` around, `high` above it */
export type Span = { x: number; from: number; to: number; wide: number; high: number };
export const spanOf = (sheet: number, x: number, z: number, size: number, height: number): Span => {
	if (MEADOW.stand[sheet])
		return { x, from: z - COVERS.to * size, to: z - COVERS.from * size, wide: COVERS.wide * size, high: size };
	const dome = Math.max(0, -MEADOW.cup[sheet]);
	const high = height - dome * DOME.low * size;
	return { x, from: z - SLANT * high, to: z - SLANT * high, wide: (COVERS.head + dome * DOME.wide) * size, high };
};
/** Neither covers any of the other */
export const apart = (a: Span, b: Span) =>
	Math.hypot(a.x - b.x, Math.max(0, a.from - b.to, b.from - a.to)) >
	a.wide + b.wide + Math.abs(a.high - b.high) * PARALLAX;

/** What the lawn's own flowers cover, those that are drawn, around (x, z), as the shader sows them (`Litter.meadowHead`) */
export const lawnFlowers = () => {
	const side = 512;
	const nearest = noiseReader(side);
	const { cell } = SETTINGS.flowers;
	// (between its texels, as the shader reads it)
	const read = (x: number, y: number, channel: number) => {
		if (!nearest) return 0.5;
		const [px, py] = [x * side - 0.5, y * side - 0.5];
		const [i, j] = [Math.floor(px), Math.floor(py)];
		const at = (a: number, b: number) => nearest((i + a + 0.5) / side, (j + b + 0.5) / side, channel);
		const row = (b: number) => at(0, b) + (at(1, b) - at(0, b)) * (px - i);
		return row(0) + (row(1) - row(0)) * (py - j);
	};
	return (x: number, z: number, reach: number, season: Season) => {
		const look = SEASON_LOOKS[season];
		const sown = SEASON_MEADOW[season].map(cellOf);
		const known = new Map<string, { sheet: number; span: Span; there: number; chance: number; order: number }>();
		const at = (i: number, j: number) => {
			const key = `${i},${j}`;
			const before = known.get(key);
			if (before) return before;
			const own = (n: number) => cellRandomAt(i, j, FLOWER_SALT + n);
			const [fx, fz] = [(i + own(1)) * cell, (j + own(2)) * cell];
			const patch = Math.min(1, Math.max(0, (read(fx * 0.11 + 3.1, fz * 0.11 + 3.1, 0) - 0.42) / 0.3));
			const chance = look.flowers * (patch * patch * (3 - 2 * patch) * 0.7 + 0.07);
			const drift = read(fx * 0.05 + 7.7, fz * 0.05 + 7.7, 2) * 2.6 + own(11) * 0.4;
			const sheet = sown[Math.floor((drift - Math.floor(drift)) * 7.999)];
			const size = MEADOW.size[sheet] * (0.8 + own(4) * 0.4) * (1 + look.snow * (MEADOW.stand[sheet] ? 0.2 : 0.7));
			const height = MEADOW.height[sheet] * (0.85 + own(9) * 0.3) * (0.6 + 0.4 * look.length * (u.grassHeight.value as number));
			const one = { sheet, span: spanOf(sheet, fx, fz, size, height), there: own(3) * 0.85, chance, order: own(21) };
			known.set(key, one);
			return one;
		};
		const spans: Span[] = [];
		const [column, row, far] = [Math.floor(x / cell), Math.floor(z / cell), Math.ceil(reach / cell)];
		for (let i = column - far; i <= column + far; i++)
			for (let j = row - far; j <= row + far; j++) {
				const one = at(i, j);
				if (one.chance - one.there < FLOWER_THRESHOLD) continue;
				const sprig = !!MEADOW.stand[one.sheet];
				let clear = true;
				for (let di = -2; di <= 2 && clear; di++)
					for (let dj = sprig ? -4 : -2; dj <= (sprig ? 4 : 2) && clear; dj++) {
						if (!di && !dj) continue;
						const other = at(i + di, j + dj);
						const same = sprig === !!MEADOW.stand[other.sheet];
						if (one.chance - other.there < FLOWER_THRESHOLD || (same ? other.order < one.order : !sprig)) continue;
						clear = apart(one.span, other.span);
					}
				if (clear) spans.push(one.span);
			}
		return spans;
	};
};

/** A flower's relief from above : its outer whorl a fluted bowl, its inner one lying in it (domed for florets) */
export const flowerRelief = (ring: Float, angle: Float, layer: Float, cup: Float, petals: Float, inner: Float) => {
	const radius = ring.mul(mix(float(1), inner, layer));
	const fluted = cos(angle.mul(petals))
		.mul(step(0.5, petals))
		.mul(smoothstep(0.22, 1, radius))
		.mul(0.085);
	const outer = radius.mul(radius).mul(cup).add(fluted);
	const heart = step(petals, 0.5);
	// (petals : its inner whorl lies in the bowl of the outer one, just over it, a little domed : held up as a cup over
	// it, it read as a second flower ; florets : a dome raised in the middle)
	const nestled = radius
		.mul(radius)
		.mul(cup)
		.add(inner.mul(0.05))
		.add(float(1).sub(ring.mul(ring)).mul(inner).mul(0.1));
	const domed = inner.mul(0.52).sub(ring.mul(ring).mul(inner).mul(0.5));
	const held = mix(nestled, domed, heart);
	const rise = mix(outer, held, layer) as Float;
	const under = smoothstep(inner.mul(0.45), inner.mul(1.2), radius);
	const shade = mix(mix(float(1), under.mul(0.42).add(0.58), step(0.01, inner)), float(1.06), layer) as Float;
	return { radius, rise, shade };
};

/**
 * How a flower's face is turned at a point of it (its own frame, `dir` : where that point is from its heart), as the light
 * reads it : its bowl, each petal a rounded blade of its own, its rim curling down. A little more than its real relief,
 * too shallow at that size to show any
 */
const CARVED = 1.5;
export const flowerFace = (dir: Vec2, radius: Float, angle: Float, layer: Float, cup: Float, petals: Float) => {
	const heart = step(petals, 0.5).mul(layer);
	const bowl = radius.mul(mix(cup.mul(2), float(-1.5), heart));
	const curled = smoothstep(0.55, 1, radius).mul(-0.45).mul(float(1).sub(layer));
	const petal = sin(angle.mul(petals))
		.mul(petals.min(6))
		.mul(smoothstep(0.15, 0.6, radius))
		.mul(-0.1);
	const across = vec2(dir.y, dir.x.negate());
	const slope = dir.mul(bowl.add(curled)).add(across.mul(petal)).mul(CARVED);
	return normalize(vec3(slope.x.negate(), 1, slope.y.negate())) as Vec3;
};

/** How much the sun faces a flower as a whole : one lying open, an upright one (its `normal`). Its petals' own light turns about it */
export const faceLight = (normal: Vec3, upright: Float) => mix(u.sunDirection.y, dot(normal, u.sunDirection), upright) as Float;

/** A flower's sheet, lit : its painting read as relief too, the sun through its petals, a sheen (`level` : `faceLight`) */
export const paintedFlower = (
	sheet: Float,
	inCell: Vec2,
	normal: Vec3,
	across: Vec3,
	along: Vec3,
	world: Vec3,
	sunlit: Float,
	shade: Float,
	level: Float
) => {
	const uv = cellUV(sheet, inCell, MEADOW_GRID);
	const painted = atlases.meadow.sample(uv);
	If(insideCell(inCell).not().or(painted.a.lessThan(0.5)), () => {
		Discard();
	});
	// (modelled, then baked : each petal's own slope and grain, and how open it lies to the sky)
	const carved = atlases.meadowRelief.sample(uv);
	const slope = carved.rg.sub(0.5).mul(2.6);
	const facing = saturate(float(1).sub(dot(slope, slope)))
		.sqrt()
		.max(0.4);
	const n = normalize(normal.mul(facing).add(across.mul(slope.x)).add(along.mul(slope.y))) as Vec3;
	const toEye = normalize(cameraPosition.sub(world));
	const out = length(inCell.sub(0.5)).mul(2);
	const occlusion = carved.b.mul(0.96);
	const thin = smoothstep(0.35, 0.95, out);
	// (its colour full, deeper down in its heart where light goes from petal to petal ; never chalky)
	const grey = dot(painted.rgb, vec3(0.3, 0.59, 0.11));
	const rich = mix(vec3(grey), painted.rgb, 1.22).max(0) as Vec3;
	const deep = mix(rich.mul(rich).mul(0.9).add(rich.mul(0.22)), rich, smoothstep(0, 0.55, out.mul(0.6).add(carved.b.mul(0.5)))) as Vec3;
	const albedo = deep.mul(shade).mul(mix(float(0.62), float(1.04), carved.b)) as Vec3;
	const lit = foliageLight(albedo, n, toEye, world, occlusion, sunlit, thin.mul(0.6).add(0.35));
	// Its side toward the sun, its side away from it (its face as a whole between the two) : as it leans, blown or pushed,
	// the light goes round its petals
	const toSun = dot(n, u.sunDirection).sub(level);
	const lee = smoothstep(0.02, 0.75, toSun.negate());
	const turnedTo = smoothstep(-0.12, 0.42, toSun);
	const lightness = mix(float(0.55), float(1), sunlit).mul(mix(float(1), float(0.8), u.dusk)).toVar();
	// (its shade goes deep in its own colour, never grey)
	const modelled = mix(vec3(1), albedo.mul(0.5).add(0.3).min(1), lee.mul(lightness).mul(0.85)).mul(turnedTo.mul(lightness).mul(0.62).add(1));
	// (the sun through its petals, warmer and stronger toward their thin edges)
	const through = albedo.mul(albedo.add(0.25)).mul(u.sunColor).mul(sunlit.mul(thin).mul(0.34));
	// (velvet : a pale down at what turns away)
	const velvet = pow(float(1).sub(saturate(dot(n, toEye))), 3)
		.mul(sunlit.mul(0.5).add(0.5))
		.mul(0.5);
	const half = normalize(u.sunDirection.add(toEye));
	// (a satin over each petal, and where it faces just so, a small bright glint that slides along it)
	const spec = saturate(dot(n, half));
	const sheen = pow(spec, 10)
		.mul(0.07)
		.add(pow(spec, 60).mul(0.2))
		.mul(thin.mul(0.7).add(0.3))
		.mul(carved.b)
		.mul(sunlit);
	return lit.add(through).mul(modelled).add(u.sunColor.mul(sheen)).add(albedo.add(0.08).mul(u.skyColor).mul(velvet)) as Vec3;
};

const cellOf = (name: Flower) => MEADOW.names.indexOf(name);

/** Eight shares : a species named twice is twice as common */
const SEASON_MEADOW: Record<Season, Flower[]> = {
	spring: ['magnolia', 'tulip', 'cherry', 'daffodil', 'peony', 'wisteria', 'tulip', 'daffodil'],
	summer: ['cornflower', 'rose', 'lavender', 'dahlia', 'poppy', 'daisy', 'scabious', 'daisy'],
	autumn: ['chrysanthemum', 'cosmos', 'anemone', 'aster', 'dahlia', 'nerine', 'aster', 'cosmos'],
	winter: ['hellebore', 'crocus', 'snowdrop', 'cyclamen', 'jasmine', 'heather', 'snowdrop', 'heather']
};

/** Cells of `scripts/garden/leaves.mjs` : their half size (units) */
const LEAVES = {
	ginkgoGreen: 0.17,
	mapleGreen: 0.21,
	hosta: 0.25,
	fern: 0.3,
	heucheraCaramel: 0.18,
	alocasia: 0.27,
	monstera: 0.29,
	caladium: 0.23,
	colocasia: 0.27,
	palm: 0.32,
	canna: 0.28,
	aralia: 0.27,
	mapleRed: 0.21,
	sweetgum: 0.21,
	creeper: 0.22,
	ginkgoGold: 0.17,
	parrotia: 0.2,
	fernBronze: 0.28,
	holly: 0.17,
	eucalyptus: 0.15,
	mahonia: 0.26,
	skimmia: 0.17,
	heucheraPlum: 0.18,
	bergenia: 0.2,
	mapleOrange: 0.21
} as const;
type Leaf = keyof typeof LEAVES;
const leafOf = (name: Leaf) => Object.keys(LEAVES).indexOf(name);

const SEASON_LEAVES: Record<Season, Leaf[]> = {
	spring: ['ginkgoGreen', 'mapleGreen', 'hosta', 'fern', 'heucheraCaramel', 'alocasia', 'mapleGreen', 'ginkgoGreen'],
	summer: ['monstera', 'caladium', 'colocasia', 'palm', 'canna', 'aralia', 'monstera', 'caladium'],
	autumn: ['mapleRed', 'sweetgum', 'creeper', 'ginkgoGold', 'parrotia', 'fernBronze', 'mapleOrange', 'ginkgoGold'],
	winter: ['holly', 'eucalyptus', 'mahonia', 'skimmia', 'heucheraPlum', 'bergenia', 'holly', 'eucalyptus']
};

const leaves = {
	from: uniformArray(SEASON_LEAVES.autumn.map(leafOf), 'float'),
	to: uniformArray(SEASON_LEAVES.autumn.map(leafOf), 'float')
};
const leafSize = uniformArray(Object.values(LEAVES), 'float');
const leafAmount = { from: uniform(0), to: uniform(0) };

const meadow = {
	from: uniformArray(SEASON_MEADOW.spring.map(cellOf), 'float'),
	to: uniformArray(SEASON_MEADOW.spring.map(cellOf), 'float')
};
const meadowSize = uniformArray([...MEADOW.size], 'float');
const meadowHeight = uniformArray([...MEADOW.height], 'float');
const meadowCup = uniformArray([...MEADOW.cup], 'float');
const meadowStand = uniformArray([...MEADOW.stand], 'float');
const meadowPetals = uniformArray([...MEADOW.petals], 'float');
const meadowInner = uniformArray([...MEADOW.inner], 'float');

export const meadowOf = (season: Season) => [...new Set(SEASON_MEADOW[season].map(cellOf))];

export function setMeadow(side: 'from' | 'to', season: Season) {
	SEASON_MEADOW[season].forEach((name, index) => ((meadow[side].array as number[])[index] = cellOf(name)));
}

/** Leaves turn after the season's front, in their own time */
export function setLeaves(side: 'from' | 'to', season: Season) {
	SEASON_LEAVES[season].forEach((name, index) => ((leaves[side].array as number[])[index] = leafOf(name)));
	leafAmount[side].value = SEASON_LOOKS[season].leaves;
}

/** About -0.45 in a lull, 0.55 in a gust */
const gustAt = (ground: Vec2) =>
	sampleNoise(
		vec2(
			dot(ground, u.windDirection).sub(u.windTravel),
			ground.x.mul(u.windDirection.y).sub(ground.y.mul(u.windDirection.x)).mul(0.45)
		).div(WIND.waveScale * 3)
	).r.sub(0.45);

/** What lies on the lawn : each season's leaves and meadow flowers, at most one per cell of a grid fixed on the ground. The pointer sweeps the leaves ; the flowers only lean. */
export class Litter {
	public readonly mesh: Mesh;
	public readonly shadows: Mesh | null = null;
	private readonly settings: (typeof SETTINGS)[LitterKind];
	private readonly geometry;
	/** The flowers' stems (none for the leaves) */
	private readonly stemGeometry = createStem();
	private readonly columns = uniform(1);
	private readonly originCell = uniform(new Vector2());
	private readonly trailNode;
	private readonly trackNode;

	constructor(
		private readonly kind: LitterKind,
		private readonly inputs: GroundInputs,
		scale = 1,
		shadows = true,
		modest = false
	) {
		this.settings = SETTINGS[kind];
		const { spokes, rings } = modest ? MODEST[kind] : this.settings;
		this.geometry = createFan(spokes, [...rings]);
		this.trailNode = texture(inputs.trail());
		this.trackNode = texture(inputs.track());
		this.cell = this.settings.cell / Math.sqrt(scale);
		const material = new NodeMaterial();
		material.side = DoubleSide;
		if (kind === 'leaves') this.buildLeaves(material);
		else this.buildFlowers(material);
		this.mesh = new Mesh(this.geometry, material);
		this.mesh.frustumCulled = false;
		this.mesh.name = kind === 'leaves' ? 'Leaves' : 'Flowers';
		// (after what the page writes on the lawn : they lie over it)
		this.mesh.renderOrder = 1.2;
		if (kind === 'flowers') {
			const stemMaterial = new NodeMaterial();
			stemMaterial.side = DoubleSide;
			this.buildStems(stemMaterial);
			const stems = new Mesh(this.stemGeometry, stemMaterial);
			stems.frustumCulled = false;
			stems.name = 'Stems';
			stems.renderOrder = 1;
			// (its child : shown and hidden with it)
			this.mesh.add(stems);
		}
		if (shadows) {
			// Its shadow on the blades just under it : neither leaf nor flower floats
			const shade = new NodeMaterial();
			shade.side = DoubleSide;
			multiplied(shade);
			if (kind === 'leaves') this.buildLeaves(shade, true);
			else this.buildFlowers(shade, true);
			this.shadows = new Mesh(this.geometry, shade);
			this.shadows.frustumCulled = false;
			this.shadows.name = kind === 'leaves' ? 'LeafShadows' : 'FlowerShadows';
			// (drawn with the lawn, before what casts it, not after everything as see-through things are)
			shade.transparent = false;
			this.shadows.renderOrder = 1.1;
		}
	}

	private readonly cell: number;

	public update() {
		const origin = u.fieldOrigin.value;
		const extent = u.fieldSize.value;
		const columns = Math.ceil(extent.x / this.cell);
		const rows = Math.ceil(extent.y / this.cell);
		this.columns.value = columns;
		this.originCell.value.set(Math.floor(origin.x / this.cell), Math.floor(origin.y / this.cell));
		// (a flower is two sheets : its outer whorl, and its inner one held up above it)
		this.geometry.instanceCount = columns * rows * (this.kind === 'flowers' ? 2 : 1);
		this.stemGeometry.instanceCount = this.kind === 'flowers' ? this.geometry.instanceCount : 0;
	}

	/** After `Field.update`, which turns the fields' buffers over */
	public read() {
		this.trailNode.value = this.inputs.trail();
		this.trackNode.value = this.inputs.track();
	}

	public dispose() {
		this.geometry.dispose();
		this.stemGeometry.dispose();
		this.mesh.children.forEach((child) => ((child as Mesh).material as NodeMaterial).dispose());
		(this.mesh.material as NodeMaterial).dispose();
		(this.shadows?.material as NodeMaterial | undefined)?.dispose();
	}

	private place(salt: number) {
		const index = this.kind === 'flowers' ? floor(instanceIndex.toFloat().div(2)) : instanceIndex.toFloat();
		const row = floor(index.div(this.columns));
		const column = index.sub(row.mul(this.columns));
		const cell = this.originCell.add(vec2(column, row));
		const random = (n: number) => cellRandom(cell, salt + n);
		const seed = cell.add(vec2(random(1), random(2))).mul(this.cell) as Vec2;
		const press = texture(this.inputs.press.texture, fieldUV(seed));
		const trail = this.trailNode.sample(fieldUV(seed)) as unknown as Vec4;
		// (never pushed by the prints : nothing jumps as they move)
		const swept = (this.trackNode.sample(fieldUV(seed)) as unknown as Vec4).yz as Vec2;
		// (a leaf lies where the gust left it ; a flower's foot never moves)
		const root = (this.kind === 'leaves' ? seed.add(swept) : seed) as Vec2;
		// (what it is and whether it is there come from its fixed place, not where the pointer pushed it)
		const inside = fieldInside(fieldUV(seed));
		const share = seasonShare(seed);
		return { random, root, seed, cell, press, trail, swept, inside: inside.mul(lawnAt(seed)), share };
	}

	private buildLeaves(material: NodeMaterial, shadow = false) {
		const angle = attribute('angle', 'float') as Float;
		const ring = attribute('ring', 'float') as Float;
		const { random, root, seed, press, swept, inside, share, trail } = this.place(400);

		const drift = smoothstep(0.35, 0.8, sampleNoise(seed.mul(0.07)).g);
		// A new season's leaves never appear where they lie : the old ones wither, then each new one falls, in its own
		// time
		const falling = seasonFall(seed).min(u.lawnLife);
		const starts = random(13).mul(0.5).add(0.04);
		const isNew = step(starts, falling);
		// The last season's : those already coming down as the lawn opened when the leaves turned go on down, the
		// others never come (gone at once, or popping back once it has opened, would show)
		const arrived = saturate(u.lawnLife.sub(starts).div(0.45));
		const fallen = mix(arrived, saturate(falling.sub(starts).div(0.45)), isNew);
		// Under a held sheet it falls from just under it : from higher it would pass through, at once it would pop out
		// by the sheet's edge
		const low = mix(float(1), float(0.2), underHeld(seed));
		const drop = random(15).mul(0.9).add(1.9).mul(low);
		const amount = mix(leafAmount.from, leafAmount.to, isNew);
		const winter = seasonValue('snow', share) as Float;
		const chance = amount.mul(drift.mul(0.5).add(0.06));
		// (none by a print : seen from above, what stands by its edge would lie over it)
		const present = saturate(chance.mul(1.7).sub(random(3).mul(0.8)).div(0.3))
			.mul(
				mix(
					// (the last season's : gone just before its new one starts down)
					smoothstep(starts, starts.sub(0.18).max(0), falling)
						.mul(step(starts, u.fallLife))
						.mul(smoothstep(0, 0.12, arrived)),
					smoothstep(0, 0.12, fallen),
					isNew
				)
			)
			.mul(smoothstep(0.8, 0.5, press.r))
			// (nor where it was swept to, should a print come to lie there)
			.mul(smoothstep(0.9, 0.7, texture(this.inputs.press.texture, fieldUV(root)).r))
			.mul(inside);

		const slot = int(floor(random(4).mul(7.999)));
		const sheet = mix(
			leaves.from.element(slot) as unknown as Float,
			leaves.to.element(slot) as unknown as Float,
			isNew
		);
		const size = (leafSize.element(int(sheet.add(0.5))) as unknown as Float)
			.mul(mix(float(0.78), float(1.12), random(5)))
			.mul(present);
		const yaw = random(6)
			.mul(Math.PI * 2)
			.add(swept.x.mul(2.6))
			.add(swept.y.mul(1.7))
			.add(float(1).sub(fallen).mul(random(14).sub(0.5).mul(9)));
		const flat = vec2(sin(angle), cos(angle)).mul(ring).mul(1.42) as Vec2;

		const cup = flat.x.mul(flat.x).mul(mix(float(0.25), float(0.7), random(7)));
		const curl = smoothstep(0.2, 1, flat.y).mul(random(8).mul(0.2));
		const above = float(1).sub(fallen).pow(1.35);
		const rocking = sin(fallen.mul(11).add(random(14).mul(6.28))).mul(above);
		const gust = gustAt(seed);
		// (held by the blades it lies in : it quivers, it never slides over them)
		const breeze = u.windDirection
			.mul(gust.mul(0.02))
			.add(
				vec2(
					sin(u.time.mul(0.43).add(random(16).mul(6.28))),
					cos(u.time.mul(0.31).add(random(17).mul(6.28)))
				).mul(0.004)
			)
			.mul(u.windStrength.add(0.3))
			.mul(fallen);
		const tiltX = random(9).sub(0.5).mul(0.5).add(rocking.mul(0.9)).add(gust.mul(0.12).mul(fallen));
		const tiltZ = random(10)
			.sub(0.5)
			.mul(0.5)
			.add(above.mul(random(15).sub(0.5)).mul(1.2));
		const local = flat.mul(size);
		const c = cos(yaw);
		const s = sin(yaw);
		const turned = vec2(local.x.mul(c).sub(local.y.mul(s)), local.x.mul(s).add(local.y.mul(c)));
		// Never stiff on the ground : a gust gets under its edge on the wind's side and lifts it a little, letting it down
		// as it passes (the lawn's spring : smooth, never a flutter) ; the pointer passing curls its edges up
		const gusted = this.inputs.wind.bendAt(root);
		const blown = smoothstep(0.1, 0.9, length(gusted)).mul(fallen);
		const windward = saturate(dot(turned, u.windDirection).div(size.max(1e-4)).negate());
		const stirred = smoothstep(0.05, 0.6, length(trail.xy)).mul(fallen);
		const edgeward = flat.y.mul(flat.y).add(flat.x.mul(flat.x));
		// (and never a stiff plate as it moves : pushed along, its leading edge rides up and a soft wave runs through it ;
		// a gust ripples it ; falling, it flexes about its spine, its sides beating)
		const pushed = trail.xy.add(u.windDirection.mul(blown.mul(0.35))) as Vec2;
		const pushing = smoothstep(0.03, 0.5, length(pushed)).mul(fallen);
		const along = dot(turned, normalize(pushed.add(vec2(1e-4, 0)))).div(size.max(1e-4));
		const wave = sin(along.mul(4.5).sub(u.time.mul(7)).add(random(18).mul(6.28)));
		const flexed = smoothstep(-0.2, 1, along)
			.mul(pushing.mul(0.2))
			.add(wave.mul(pushing.add(blown.mul(0.5)).mul(0.045)).mul(edgeward.add(0.2)))
			.add(
				flat.x
					.mul(flat.x)
					.mul(sin(fallen.mul(15).add(random(19).mul(6.28))))
					.mul(above.mul(0.35))
			);
		const lifted = windward
			.mul(windward)
			.mul(blown.mul(0.22))
			.add(edgeward.mul(stirred.mul(0.18)))
			.add(flexed)
			.mul(size);
		// (down among the blades, some of them over it : laid on their very tips, it floated)
		const height = mix(float(0.2), float(0.31), random(11))
			.add(lifted)
			.mul(mix(float(0.3), float(1), seasonValue('length', share) as Float))
			.add(cup.add(curl).mul(size))
			.add(turned.x.mul(tiltX))
			.add(turned.y.mul(tiltZ))
			.mul(float(1).sub(winter.mul(0.7)))
			.add(above.mul(drop));
		const adrift = u.windDirection
			.mul(above.mul(0.7))
			.add(
				vec2(
					rocking.mul(0.22),
					cos(fallen.mul(9).add(random(15).mul(6.28)))
						.mul(above)
						.mul(0.16)
				)
			)
			.mul(low);
		const world = vec3(
			root.x.add(adrift.x).add(breeze.x).add(turned.x),
			height,
			root.y.add(adrift.y).add(breeze.y).add(turned.y)
		);
		if (shadow) {
			// Its shadow : away from the sun by as much as it is above the blades, far and faint while it falls
			const up = above.mul(drop).add(0.05);
			const cast = u.shadowCast.mul(up).negate();
			// (a little wider than it : the blades it lies in close round it, dark)
			const under = vec3(
				world.x.add(cast.x).add(turned.x.mul(0.16)),
				height.sub(up),
				world.z.add(cast.y).add(turned.y.mul(0.16))
			) as Vec3;
			material.positionNode = under;
			material.vertexNode = restingOn(under, 0.16);
			const vCell = varying(flat.mul(0.5).add(0.5));
			const vLeaf = varying(sheet);
			const vDark = varying(
				float(1)
					.sub(above)
					.pow(4)
					.mul(press.g)
					.mul(float(1).sub(u.dusk.mul(0.5)))
			);
			material.fragmentNode = Fn(() =>
				shadowOf(atlases.litter, floor(vLeaf.add(0.5)), vCell as Vec2, LITTER_GRID, vDark.mul(0.62))
			)();
			return;
		}
		material.positionNode = world;
		material.vertexNode = restingOn(world, mix(float(0.05), float(0.3), above.mul(4).min(1)) as Float);

		const normal = normalize(vec3(tiltX.negate().sub(turned.x.mul(2)), 1, tiltZ.negate()));
		const vInCell = varying(flat.mul(0.5).add(0.5));
		const vSheet = varying(sheet);
		const vWinter = varying(winter);
		const vNormal = varying(normal);
		const vAcross = varying(vec3(c, 0, s));
		const vAlong = varying(vec3(s.negate(), 0, c));
		const vSunlit = varying(press.g);
		// (how far each bit stands up off the blades : its cupped and curled edges catch more sky than its middle)
		const vRaised = varying(saturate(cup.add(curl).mul(3)));
		// (how marked this leaf is : most a little, a few much)
		const vMarked = varying(pow(random(19), 1.3));
		const vSpotSeed = varying(vec2(random(20), random(21)).mul(10));

		material.fragmentNode = Fn(() => {
			const inCell = vInCell as Vec2;
			const uv = cellUV(floor(vSheet.add(0.5)), inCell, LITTER_GRID);
			const painted = atlases.litter.sample(uv);
			If(insideCell(inCell).not().or(painted.a.lessThan(0.5)), () => {
				Discard();
			});
			const detail = atlases.litterDetail.sample(uv);
			const texel = float(1 / 1000);
			const slopeX = atlases.litterDetail.sample(uv.add(vec2(texel, 0))).r.sub(detail.r);
			const slopeY = atlases.litterDetail.sample(uv.add(vec2(0, texel))).r.sub(detail.r);
			const n = normalize(
				normalize(vNormal)
					.sub(normalize(vAcross).mul(slopeX.mul(2.2)))
					.sub(normalize(vAlong).mul(slopeY.mul(2.2)))
			);
			const toEye = normalize(cameraPosition.sub(positionOf()));
			const around = (x: number, y: number) => atlases.litter.sample(uv.add(vec2(x, y).mul(0.0045))).a;
			const outline = around(1, 0.4).add(around(-0.4, 1)).add(around(-1, -0.4)).add(around(0.4, -1)).mul(0.25);
			const edge = smoothstep(0.98, 0.45, outline);
			const veins = smoothstep(0.52, 0.8, detail.r);
			// Its life on it : veins a little paler than the blade between them, a few spots (each a dark heart in a
			// yellowed halo), its rim browned where it has dried first
			let fallen = painted.rgb.mul(0.94) as Vec3;
			fallen = mix(fallen, fallen.mul(vec3(1.16, 1.12, 0.86)).add(0.015), veins.mul(0.45)) as Vec3;
			const blotch = sampleNoise(inCell.mul(4.2).add(vSpotSeed as Vec2)).r.add(
				sampleNoise(inCell.mul(11).add(vSpotSeed as Vec2)).g.mul(0.18)
			);
			const spotted = vMarked.mul(0.18);
			const spot = smoothstep(float(0.8).sub(spotted), float(0.86).sub(spotted), blotch);
			const halo = smoothstep(float(0.7).sub(spotted), float(0.8).sub(spotted), blotch).sub(spot);
			fallen = mix(fallen, fallen.mul(vec3(1.12, 1.04, 0.62)), halo.mul(vMarked).mul(0.7)) as Vec3;
			fallen = mix(fallen, fallen.mul(vec3(0.42, 0.3, 0.18)), spot.mul(vMarked).mul(0.85)) as Vec3;
			fallen = mix(fallen, fallen.mul(vec3(0.72, 0.56, 0.38)), edge.mul(vMarked.mul(0.5).add(0.15))) as Vec3;
			const cold = mix(fallen, fallen.mul(vec3(0.7, 0.7, 0.72)), vWinter) as Vec3;
			const crystals = sampleNoise(inCell.mul(9).add(vSheet.mul(0.37)));
			const rime = saturate(
				edge
					.mul(1.5)
					.add(veins.mul(0.5))
					.add(smoothstep(0.42, 0.8, crystals.b).mul(0.75))
					.add(smoothstep(0.5, 0.75, crystals.r).mul(0.3))
			).mul(vWinter);
			const albedo = mix(cold, vec3(0.84, 0.89, 0.95), rime.mul(0.86)) as Vec3;
			const sunlit = vSunlit.mul(dapple(positionOf()));
			// (the sky reaches its raised edges more than its middle, its ridges more than the grooves between them)
			const occlusion = mix(float(0.54), float(1), vRaised).mul(detail.r.mul(0.45).add(0.7)).min(1);
			const lit = foliageLight(albedo, n, toEye, positionOf(), occlusion, sunlit, detail.g.mul(0.6));
			// A little light through it, whatever the eye : warm in its thin blade, never through its veins
			const through = albedo
				.mul(albedo)
				.mul(u.sunColor)
				.mul(
					sunlit
						.mul(detail.g.mul(0.7).add(0.3))
						.mul(float(1).sub(veins.mul(0.6)))
						.mul(float(1).sub(rime))
						.mul(0.22)
				);
			const half = normalize(u.sunDirection.add(toEye));
			// (a dry leaf : a broad satin, hardly a point of sun on its ribs ; never one hard shine)
			const spec = saturate(dot(n, half));
			const gloss = pow(spec, 10)
				.mul(0.35)
				.add(pow(spec, 48).mul(0.5))
				.mul(detail.b.mul(0.5))
				.mul(float(1).sub(rime))
				.mul(sunlit)
				.mul(0.35);
			const glint = smoothstep(0.9, 0.98, sampleNoise(inCell.mul(31).add(toEye.xz.mul(0.6))).b)
				.mul(rime)
				.mul(sunlit)
				.mul(float(1).sub(u.dusk))
				.mul(0.6);
			return output(lit.add(through).add(u.sunColor.mul(gloss.add(glint))) as Vec3);
		})();
	}

	/**
	 * A meadow flower's head : which, how large (0 : none here), where its heart is (`root`, `swayed`, `lift` above
	 * the ground), how its face is turned (`face`). Shared by the flower and its stem
	 */
	private meadowHead() {
		const { random, root, seed, cell, press, trail, inside, share } = this.place(FLOWER_SALT);

		const patches = smoothstep(0.42, 0.72, sampleNoise(seed.mul(0.11).add(3.1)).r);
		// (the last season's flowers, or the new one's, never a mix : the one switches to the other while both are closed,
		// none popping in or out as the front passes)
		const bloom = bloomShare(seed, random(23));
		const after = step(0.5, bloom);
		const chance = (seasonValue('flowers', after) as Float).mul(patches.mul(0.7).add(0.07));
		// (closing slowly as the season turns, the new ones opening as slowly)
		const turning = smoothstep(0.02, 0.9, bloom.sub(0.5).abs().mul(2));
		// (there or not, whole : any share kept for good, by its chance or the snow's edge, left a sprig of lavender the size
		// of a daisy. A print lays it over : `laidUnder`)
		const cover = snowCover(seed);
		const present = step(FLOWER_THRESHOLD, chance.sub(random(3).mul(0.85)))
			.mul(clearOfSnow(seed, cover))
			// (the last season's, where its own snow lay, stay buried as it melts)
			.mul(step(snowAt(seed, after, cover), 0.11))
			.mul(inside)
			.mul(turning)
			.mul(smoothstep(0, 0.22, u.lawnLife.mul(1.5).sub(random(19).mul(0.7))));

		// (winter's few are small : a little larger, they show against the snow)
		const winter = seasonValue('snow', after) as Float;
		/** Which flower grows at `at` (its random's own `pick`), and how large */
		const flowerAt = (at: Vec2, pick: Float, grown: Float) => {
			const drift = sampleNoise(at.mul(0.05).add(7.7)).b;
			const slot = int(floor(fract(drift.mul(2.6).add(pick.mul(0.4))).mul(7.999)));
			const species = mix(
				meadow.from.element(slot) as unknown as Float,
				meadow.to.element(slot) as unknown as Float,
				after
			);
			const which = int(species.add(0.5));
			const sprig = (meadowStand.element(which) as unknown as Float).abs() as Float;
			const full = (meadowSize.element(which) as unknown as Float)
				.mul(mix(float(0.8), float(1.2), grown))
				.mul(winter.mul(mix(float(0.7), float(0.2), sprig)).add(1));
			return { species, which, full, sprig };
		};
		const { species, which, full, sprig } = flowerAt(seed, random(11), random(4));
		const tall = (at: typeof which, own: Float) =>
			(meadowHeight.element(at) as unknown as Float)
				.mul(mix(float(0.85), float(1.15), own))
				.mul(mix(float(0.6), float(1), seasonValue('length', share) as Float)) as Float;
		// No flower stands in another, as the eye sees them (`spanOf`) : of two whose heads would touch, the one drawn first
		// keeps its place ; a sprig always gives way to a flower. Looked for only where one is
		const crowded = Fn(() => {
			const hit = float(0).toVar();
			const [place, own, mine, reach, slender] = [
				seed.toVar(),
				cell.toVar(),
				random(21).toVar(),
				full.toVar(),
				sprig.toVar()
			];
			const [lawn, high] = [chance.toVar(), tall(which, random(9)).toVar()];
			const spans = (z: Float, size: Float, height: Float, leans: Float, sheet: typeof which) => {
				const dome = (meadowCup.element(sheet) as unknown as Float).negate().max(0) as Float;
				const rise = height.sub(dome.mul(size).mul(DOME.low)) as Float;
				return {
					from: z.sub(mix(rise.mul(SLANT), size.mul(COVERS.to), leans)).toVar(),
					to: z.sub(mix(rise.mul(SLANT), size.mul(COVERS.from), leans)).toVar(),
					wide: size.mul(mix(dome.mul(DOME.wide).add(COVERS.head), float(COVERS.wide), leans)) as Float,
					high: mix(rise, size, leans) as Float
				};
			};
			const here = spans(place.y as Float, reach as Float, high as Float, slender as Float, which);
			const [wide, level] = [here.wide.toVar(), here.high.toVar()];
			const rows = int(mix(float(2), float(4), slender)).toVar();
			If(present.greaterThan(0), () => {
				Loop({ start: rows.negate(), end: rows, type: 'int', condition: '<=' }, ({ i: down }) => {
					// (kept : the loop within has the same name for its own)
					const dj = float(down).toVar();
					Loop({ start: int(-2), end: int(2), type: 'int', condition: '<=' }, ({ i: across }) => {
						const away = vec2(float(across), dj).toVar();
						const other = own.add(away) as Vec2;
						const otherRandom = (n: number) => cellRandom(other, FLOWER_SALT + n);
						const itself = away.x.abs().add(away.y.abs()).lessThan(0.5);
						If(itself.not().and(lawn.sub(otherRandom(3).mul(0.85)).greaterThanEqual(FLOWER_THRESHOLD)), () => {
							const at = other.add(vec2(otherRandom(1), otherRandom(2))).mul(this.cell).toVar() as Vec2;
							const its = flowerAt(at, otherRandom(11), otherRandom(4));
							const there = spans(at.y as Float, its.full, tall(its.which, otherRandom(9)), its.sprig, its.which);
							const same = its.sprig.sub(slender).abs().lessThan(0.5);
							const first = same.select(step(mine, otherRandom(21)), slender);
							const gap = here.from.sub(there.to).max(there.from.sub(here.to)).max(0);
							const near = step(length(vec2(at.x.sub(place.x), gap)), wide.add(there.wide).add(level.sub(there.high).abs().mul(PARALLAX)));
							hit.assign(hit.max(first.mul(near)));
						});
						If(hit.greaterThan(0.5), () => {
							Break();
						});
					});
					If(hit.greaterThan(0.5), () => {
						Break();
					});
				});
			});
			return hit;
		})() as unknown as Float;
		const size = full.mul(present).mul(float(1).sub(crowded));
		const stand = meadowStand.element(which) as unknown as Float;
		const upright = stand.abs();
		const layer = instanceIndex.toFloat().mod(2) as Float;
		// The wind : the lawn's own gusts (as its blades bend, the flower nods with them), a slow sway of its own
		const gusted = this.inputs.wind.bendAt(seed);
		const wind = gusted.mul(0.32).add(
			u.windDirection.mul(
				sin(u.time.mul(0.55).add(random(6).mul(6.28)))
					.mul(0.025)
					.mul(u.windStrength)
			)
		) as Vec2;
		// (a stem is stiffer than a blade : the pointer bends it less, and it stands back up)
		// (a beast goes by : it lies over, out of its way)
		const parted = partedAt(seed, full.mul(mix(float(1), float(0.6), sprig)) as Float).toVar() as Vec3;
		const sheet = laidUnder(press as unknown as Vec4);
		const pushed = wind.add(trail.xy.mul(0.5)).add(parted.xy.mul(2.4)) as Vec2;
		const gives = mix(float(0.55), float(1.3), parted.z) as Float;
		// (its face stays up as a sheet lays it over : turned with its stem, it stood on its edge through the paper)
		const face = bending(
			pushed
				.mul(1.2)
				.add(vec2(random(7).sub(0.5), random(8).sub(0.5)).mul(0.6))
				.mul(sheet.relief) as Vec2,
			gives.add(0.15) as Float
		);
		const bend = pushed.mul(sheet.relief).add(sheet.bend) as Vec2;
		const most = gives.max(sheet.laid.mul(1.2)) as Float;
		const long = tall(which, random(9));
		const { aside: swayed, up } = bending(bend, most).at(long as Float);
		const lift = sheet.heart(up);
		return {
			random,
			root,
			seed,
			press,
			sheet,
			share,
			species,
			which,
			size,
			stand,
			upright,
			layer,
			bend,
			most,
			swayed,
			face,
			lift
		};
	}

	/** Each flower's stem, out of the ground among the blades up to its heart (none for the upright sprigs, painted whole) */
	private buildStems(material: NodeMaterial) {
		const { random, root, seed, press, size, upright, layer, swayed, lift } = this.meadowHead();
		// (as the flower opens, so its stem : never a bare stalk under a bud too small to see)
		const shown = smoothstep(0.015, 0.05, size).mul(float(1).sub(layer)).mul(float(1).sub(upright));
		const foot = vec3(seed.x, 0, seed.y) as Vec3;
		const heart = vec3(root.x.add(swayed.x), lift.sub(0.01), root.y.add(swayed.y)) as Vec3;
		const head = mix(foot, heart, shown) as Vec3;
		const bow = vec2(random(31).sub(0.5), random(32).sub(0.5)).mul(0.06) as Vec2;
		// (as thick as its flower is large : a peony's stem is no thread)
		const width = size
			.mul(0.05)
			.clamp(0.003, 0.0075)
			.mul(smoothstep(0, 0.3, shown));
		const { position, normal, t, side } = stemAt(foot, head, bow, width);
		material.positionNode = position;
		const vT = varying(t);
		const vSide = varying(side);
		const vNormal = varying(normal);
		const vSunlit = varying(press.g);
		material.fragmentNode = Fn(() =>
			output(stemColor(vT, vSide, positionOf(), normalize(vNormal) as Vec3, vSunlit.mul(dapple(positionOf()))))
		)();
	}

	private buildFlowers(material: NodeMaterial, shadow = false) {
		const angle = attribute('angle', 'float') as Float;
		const ring = attribute('ring', 'float') as Float;
		const {
			random,
			root,
			press,
			sheet,
			share,
			species,
			which,
			size,
			stand,
			upright,
			layer,
			bend,
			most,
			swayed,
			face,
			lift
		} = this.meadowHead();
		const cup = meadowCup.element(which) as unknown as Float;
		const inner = (meadowInner.element(which) as unknown as Float).mul(float(1).sub(upright));
		const { radius, rise, shade } = flowerRelief(
			ring,
			angle,
			layer,
			cup,
			meadowPetals.element(which) as unknown as Float,
			inner
		);
		const reach = mix(float(1), inner, layer).mul(mix(float(1), step(0.01, inner), layer));
		const spin = random(5).mul(Math.PI * 2);
		const dir = vec2(sin(angle.add(spin)), cos(angle.add(spin)));
		const flat = dir.mul(ring).mul(reach) as Vec2;
		const turned = face.turn(vec3(flat.x.mul(size), rise.mul(size), flat.y.mul(size)) as Vec3);
		const local = turned.xz as Vec2;

		const height = lift.add(turned.y.mul(sheet.relief));
		const unturned = vec2(sin(angle), cos(angle))
			.mul(ring)
			.mul(mix(float(1), reach, float(1).sub(upright))) as Vec2;
		const stood = standing(
			vec3(root.x, SPRIG_FOOT, root.y) as Vec3,
			vec2(sin(angle), cos(angle)).mul(ring) as Vec2,
			size.mul(float(1).sub(layer)),
			bend,
			most,
			sheet.laid
		);
		const world = mix(
			vec3(root.x.add(swayed.x).add(local.x), height, root.y.add(swayed.y).add(local.y)),
			stood.position,
			upright
		);
		/** Where the blades end under it */
		const top = height.min(float(0.34).mul(mix(float(0.6), float(1), seasonValue('length', share) as Float)));
		if (shadow) {
			// (on the blades nearest under it, not down on the lawn's top : seen from above at a slant, the gap between a
			// flower and a shadow low beneath it reads as a stain far off it)
			const heart = root.add(swayed) as Vec2;
			const there = float(1).sub(layer.max(upright)) as Float;
			// (none once it lies flat : drawn nearer than it is, it would come through the paper)
			flowerShadow(material, heart, local.mul(there) as Vec2, height, top, unturned, species, press.g.mul(float(1).sub(sheet.laid)) as Float);
			return;
		}
		material.positionNode = world;

		const petals = meadowPetals.element(which) as unknown as Float;
		const normal = mix(
			face.turn(flowerFace(dir as Vec2, radius, angle, layer, cup, petals)),
			stood.normal,
			upright
		);
		const inCell = unturned.div(1.04).mul(0.5).add(0.5);
		const vInCell = varying(vec2(inCell.x, mix(inCell.y, float(1).sub(inCell.y), step(stand, -0.5))));
		const vSheet = varying(species);
		const vNormal = varying(normal);
		const vSunlit = varying(press.g);
		const vLevel = varying(faceLight(stood.normal, upright as Float));
		const vShade = varying(mix(shade, sprigShade(cos(angle).mul(ring).add(1) as Float), upright));
		const vAcross = varying(mix(face.turn(vec3(cos(spin), 0, sin(spin).negate()) as Vec3), vec3(1, 0, 0), upright));
		const vAlong = varying(mix(face.turn(vec3(sin(spin), 0, cos(spin)) as Vec3), vec3(0, 1, 0), upright));

		// (its distance given as well under the lawn, which the contact shade leaves out : it took the flower for a tall
		// tuft, and spread a grey, blotched ring three times as wide around it. Its own shadow is enough)
		const vAbove = varying(world.y.sub(top).max(0).add(OCCLUSION.aside));

		material.fragmentNode = Fn(() => {
			const painted = output(
				paintedFlower(
					floor(vSheet.add(0.5)),
					vInCell as Vec2,
					normalize(vNormal) as Vec3,
					normalize(vAcross) as Vec3,
					normalize(vAlong) as Vec3,
					positionOf(),
					vSunlit.mul(dapple(positionOf())),
					vShade,
					vLevel
				)
			);
			return vec4(painted.rgb, painted.a.add(vAbove));
		})();
	}
}

const positionOf = () => positionWorld as Vec3;

/** A sheet's shadow from its atlas shape, larger and blurred : never as sharp as the sheet */
const shadowOf = (atlas: typeof atlases.litter, cell: Float, inCell: Vec2, grid: number, dark: Float) => {
	const at = (x: number, y: number) => {
		const point = inCell.sub(0.5).mul(0.94).add(0.5).add(vec2(x, y).mul(0.1)) as Vec2;
		return atlas.sample(cellUV(cell, point, grid)).a.mul(insideCell(point).select(1, 0));
	};
	const shape = at(0, 0)
		.mul(2)
		.add(at(1, 0).add(at(-1, 0)).add(at(0, 1)).add(at(0, -1)))
		.add(at(0.5, 0.5).add(at(-0.5, 0.5)).add(at(0.5, -0.5)).add(at(-0.5, -0.5)))
		.add(at(0.72, 0.72).add(at(-0.72, 0.72)).add(at(0.72, -0.72)).add(at(-0.72, -0.72)))
		.div(14);
	If(shape.lessThan(0.02), () => {
		Discard();
	});
	return vec4(vec3(float(1).sub(dark.mul(smoothstep(0.02, 1, shape)))), 1);
};

/**
 * A flower's shadow (`multiplied`), cast from its `heart` on the ground, `local` what lies around it, `height` above the
 * lawn : on the blades nearest under it, not down on their `top` : seen from above at a slant, the gap between a flower
 * and a shadow low beneath it reads as a stain far off it
 */
export const flowerShadow = (
	material: NodeMaterial,
	heart: Vec2,
	local: Vec2,
	height: Float,
	top: Float,
	inSheet: Vec2,
	sheet: Float,
	open: Float
) => {
	const canopy = mix(top, height, 0.85);
	const cast = u.shadowCast.mul(height.sub(canopy).mul(0.7).add(0.045)).negate();
	const at = heart.add(local.mul(1.18)).add(cast);
	const under = vec3(at.x, canopy, at.y) as Vec3;
	material.positionNode = under;
	material.vertexNode = restingOn(under, 0.3);
	const vCell = varying(inSheet.div(1.04).mul(0.5).add(0.5));
	const vFlower = varying(sheet);
	const vDark = varying(open.mul(float(1).sub(u.dusk.mul(0.5))));
	material.fragmentNode = Fn(() =>
		shadowOf(atlases.meadow, floor(vFlower.add(0.5)), vCell as Vec2, MEADOW_GRID, vDark.mul(0.64) as Float)
	)();
};

/** Drawn where it is but as deep as if `lift` nearer : the blade tips it lies on never come through it */
export const restingOn = (world: Vec3, lift: number | Float) => {
	const project = cameraProjectionMatrix.mul(cameraViewMatrix);
	const clip = project.mul(vec4(world, 1));
	const nearer = project.mul(vec4(world.add(normalize(cameraPosition.sub(world)).mul(lift)), 1));
	return vec4(clip.xy, nearer.z.div(nearer.w).mul(clip.w), clip.w);
};
