import {
	Discard,
	Fn,
	If,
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

import { OCCLUSION, WIND } from '../config';
import { SEASON_LOOKS, type Season } from '../seasons';
import {
	type Float,
	type Vec2,
	type Vec3,
	type Vec4,
	bloomShare,
	cellRandom,
	dapple,
	fieldInside,
	fieldUV,
	foliageLight,
	lawnAt,
	multiplied,
	output,
	sampleNoise,
	seasonFall,
	seasonShare,
	seasonValue,
	snowAt,
	u,
	underHeld
} from '../shared';
import type { GroundInputs } from './Grass';
import { LITTER_GRID, MEADOW_GRID, atlases, cellUV, insideCell } from './atlases';
import { createFan } from './fan';
import { createStem, stemAt, stemColor } from './stem';

type LitterKind = 'leaves' | 'flowers';

const SETTINGS = {
	leaves: { cell: 0.34, spokes: 24, rings: [0.35, 0.7, 1] },
	flowers: { cell: 0.24, spokes: 40, rings: [0.18, 0.42, 0.72, 1] }
} as const;

/** The meadow's flowers, cells of `scripts/garden/meadow.mjs` : radius, height, cup, relief (`petals`, `inner`), `stand` for upright sprigs */
type Bloom = { size: number; height: number; cup: number; petals?: number; inner?: number; stand?: number };
const FLOWERS = {
	magnolia: { size: 0.145, height: 0.4, cup: 0.3, petals: 6, inner: 0.68 },
	tulip: { size: 0.085, height: 0.5, cup: 0.5, petals: 3 },
	cherry: { size: 0.07, height: 0.34, cup: 0.12, petals: 5 },
	daffodil: { size: 0.09, height: 0.46, cup: 0.1, petals: 3, inner: 0.4 },
	peony: { size: 0.15, height: 0.5, cup: 0.25, petals: 8, inner: 0.7 },
	wisteria: { size: 0.37, height: 0.4, cup: 0, stand: -1 },
	hydrangea: { size: 0.18, height: 0.56, cup: -0.62 },
	rose: { size: 0.105, height: 0.52, cup: 0.3, petals: 5, inner: 0.66 },
	lavender: { size: 0.4, height: 0.5, cup: 0, stand: 1 },
	dahlia: { size: 0.145, height: 0.6, cup: 0.08, petals: 13, inner: 0.62 },
	lotus: { size: 0.16, height: 0.36, cup: 0.35, petals: 8, inner: 0.6 },
	sunflower: { size: 0.2, height: 0.72, cup: -0.05, inner: 0.5 },
	chrysanthemum: { size: 0.115, height: 0.5, cup: -0.12, inner: 0.54 },
	cosmos: { size: 0.105, height: 0.58, cup: -0.06, petals: 8 },
	anemone: { size: 0.09, height: 0.56, cup: 0.08, petals: 5, inner: 0.25 },
	aster: { size: 0.075, height: 0.44, cup: -0.04, inner: 0.23 },
	nerine: { size: 0.12, height: 0.54, cup: 0.1 },
	hellebore: { size: 0.09, height: 0.3, cup: 0.2, petals: 5, inner: 0.33 },
	camellia: { size: 0.105, height: 0.42, cup: 0.22, petals: 8, inner: 0.57 },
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

/** An upright flower : faces the eye across the lawn, leaning back a little so its height still shows from above */
export const standing = (foot: Vec3, sheet: Vec2, size: Float, lean: Vec2) => {
	const toEye = normalize(
		cameraPosition
			.sub(foot)
			.mul(vec3(1, 0, 1))
			.add(vec3(0, 0, 1e-4))
	);
	const right = vec3(toEye.z, 0, toEye.x.negate());
	const up = normalize(vec3(0, 1, 0).sub(toEye.mul(0.6)));
	const tall = sheet.y.add(1);
	const position = foot
		.add(right.mul(sheet.x.mul(size)))
		.add(up.mul(tall.mul(size)))
		.add(vec3(lean.x, 0, lean.y).mul(tall.mul(tall).mul(size).mul(0.32))) as Vec3;
	return { position, normal: normalize(toEye.add(vec3(0, 0.8, 0))) as Vec3 };
};

/** Where a meadow flower is drawn at all : the same for itself and for its neighbours keeping clear of it */
const FLOWER_THRESHOLD = 0.1;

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

/** A flower's sheet, lit : its painting read as relief too, the sun through its petals, a sheen */
export const paintedFlower = (
	sheet: Float,
	inCell: Vec2,
	normal: Vec3,
	across: Vec3,
	along: Vec3,
	world: Vec3,
	sunlit: Float,
	shade: Float
) => {
	const uv = cellUV(sheet, inCell, MEADOW_GRID);
	const painted = atlases.meadow.sample(uv);
	If(insideCell(inCell).not().or(painted.a.lessThan(0.5)), () => {
		Discard();
	});
	// (modelled, then baked : each petal's own slope and grain, and how open it lies to the sky)
	const carved = atlases.meadowRelief.sample(uv);
	const slope = carved.rg.sub(0.5).mul(2);
	const facing = saturate(float(1).sub(dot(slope, slope)))
		.sqrt()
		.max(0.4);
	const n = normalize(normal.mul(facing).add(across.mul(slope.x)).add(along.mul(slope.y))) as Vec3;
	const toEye = normalize(cameraPosition.sub(world));
	const out = length(inCell.sub(0.5)).mul(2);
	const occlusion = carved.b.mul(0.96);
	const albedo = painted.rgb.mul(shade).mul(mix(float(0.72), float(1), carved.b)) as Vec3;
	const thin = smoothstep(0.35, 0.95, out);
	const lit = foliageLight(albedo, n, toEye, world, occlusion, sunlit, thin.mul(0.6).add(0.35));
	const through = albedo.mul(albedo).mul(u.sunColor).mul(sunlit.mul(thin).mul(0.2));
	const half = normalize(u.sunDirection.add(toEye));
	const sheen = pow(saturate(dot(n, half)), 9)
		.mul(0.045)
		.mul(thin.mul(0.7).add(0.3))
		.mul(sunlit);
	return lit.add(through).add(u.sunColor.mul(sheen)) as Vec3;
};

const cellOf = (name: Flower) => MEADOW.names.indexOf(name);

/** Eight shares : a species named twice is twice as common */
const SEASON_MEADOW: Record<Season, Flower[]> = {
	spring: ['magnolia', 'tulip', 'cherry', 'daffodil', 'peony', 'wisteria', 'tulip', 'daffodil'],
	summer: ['hydrangea', 'rose', 'lavender', 'dahlia', 'lotus', 'sunflower', 'lavender', 'rose'],
	autumn: ['chrysanthemum', 'cosmos', 'anemone', 'aster', 'dahlia', 'nerine', 'aster', 'cosmos'],
	winter: ['hellebore', 'camellia', 'snowdrop', 'cyclamen', 'jasmine', 'heather', 'snowdrop', 'heather']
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
		shadows = true
	) {
		this.settings = SETTINGS[kind];
		this.geometry = createFan(this.settings.spokes, [...this.settings.rings]);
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
			this.shadows.renderOrder = 2;
			if (kind === 'flowers') {
				// (drawn with the lawn, before the flower, not after everything as see-through things are)
				shade.transparent = false;
				this.shadows.renderOrder = 1.1;
				this.mesh.renderOrder = 1.2;
			}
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
		const root = // (a leaf has no spring in it : it lies where the gust left it)
			(this.kind === 'leaves' ? seed.add(swept) : seed.add(trail.xy.mul(0.18))) as Vec2;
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
		const breeze = u.windDirection
			.mul(gust.mul(0.13))
			.add(
				vec2(
					sin(u.time.mul(0.43).add(random(16).mul(6.28))),
					cos(u.time.mul(0.31).add(random(17).mul(6.28)))
				).mul(0.02)
			)
			.mul(u.windStrength.add(0.3))
			.mul(fallen);
		const tiltX = random(9).sub(0.5).mul(0.5).add(rocking.mul(0.9)).add(gust.mul(0.3).mul(fallen));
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
		const height = mix(float(0.3), float(0.46), random(11))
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
			const up = above.mul(drop).add(0.024);
			const cast = u.shadowCast.mul(up).negate();
			const under = vec3(world.x.add(cast.x), height.sub(up), world.z.add(cast.y)) as Vec3;
			material.positionNode = under;
			material.vertexNode = restingOn(under, 0.2);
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
				shadowOf(atlases.litter, floor(vLeaf.add(0.5)), vCell as Vec2, LITTER_GRID, vDark.mul(0.42))
			)();
			return;
		}
		material.positionNode = world;
		material.vertexNode = restingOn(world, 0.3);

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
	 * the ground), how it nods. Shared by the flower and its stem
	 */
	private meadowHead() {
		const { random, root, seed, cell, press, trail, inside, share } = this.place(900);

		const patches = smoothstep(0.42, 0.72, sampleNoise(seed.mul(0.11).add(3.1)).r);
		// (the last season's flowers, or the new one's, never a mix : the one switches to the other while both are closed,
		// none popping in or out as the front passes)
		const bloom = bloomShare(seed, random(23));
		const after = step(0.5, bloom);
		const chance = (seasonValue('flowers', after) as Float).mul(patches.mul(0.7).add(0.07));
		// (closing slowly as the season turns, the new ones opening as slowly)
		const turning = smoothstep(0.02, 0.9, bloom.sub(0.5).abs().mul(2));
		// (there or not, whole : any share kept for good, by its chance, a print near it or the snow's edge, left a sprig of
		// lavender the size of a daisy. The print's and the snow's are only as wide as it takes to close it as they come)
		const present = step(FLOWER_THRESHOLD, chance.sub(random(3).mul(0.85)))
			.mul(smoothstep(0.6, 0.57, press.r))
			.mul(smoothstep(0.12, 0.1, snowAt(seed, share)))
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
			const full = (meadowSize.element(which) as unknown as Float)
				.mul(mix(float(0.8), float(1.2), grown))
				.mul(winter.mul(0.7).add(1));
			return { species, which, full };
		};
		const { species, which, full } = flowerAt(seed, random(11), random(4));
		// No flower stands in another : of two neighbours within reach, the one drawn first keeps its place. A sprig
		// always gives way
		const sprig = (meadowStand.element(which) as unknown as Float).abs();
		// (as far apart as both their sizes need : a small one never sits under a large one)
		const roomWith = (other: Float) =>
			full
				.add(other)
				.mul(0.5)
				.mul(mix(float(1.15), float(0.45), sprig))
				.add(mix(float(0.085), float(0.2), sprig));
		const mine = random(21);
		const steady = chance;
		let crowded: Float = float(0);
		for (const [dx, dz] of [
			[-1, -1],
			[0, -1],
			[1, -1],
			[-1, 0],
			[1, 0],
			[-1, 1],
			[0, 1],
			[1, 1]
		]) {
			const other = cell.add(vec2(dx, dz));
			const otherRandom = (n: number) => cellRandom(other, 900 + n);
			const otherSeed = other.add(vec2(otherRandom(1), otherRandom(2))).mul(this.cell);
			const there = step(FLOWER_THRESHOLD, steady.sub(otherRandom(3).mul(0.85)));
			const near = step(
				otherSeed.sub(seed).length(),
				roomWith(flowerAt(otherSeed, otherRandom(11), otherRandom(4)).full)
			);
			const first = step(mine, otherRandom(21)).max(sprig);
			crowded = crowded.max(there.mul(near).mul(first)) as Float;
		}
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
		const nod = wind.add(trail.xy.mul(0.9)).add(vec2(random(7).sub(0.5), random(8).sub(0.5)).mul(0.6)) as Vec2;
		const lift = (meadowHeight.element(which) as unknown as Float)
			.mul(mix(float(0.85), float(1.15), random(9)))
			.mul(mix(float(0.6), float(1), seasonValue('length', share) as Float));
		// (its head carried aside as its stem bends the way it nods : the stem and the flower lean together)
		const swayed = nod.mul(lift).mul(0.28) as Vec2;
		return {
			random,
			root,
			seed,
			press,
			trail,
			share,
			species,
			which,
			size,
			stand,
			upright,
			layer,
			wind,
			swayed,
			nod,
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
			trail,
			share,
			species,
			which,
			size,
			stand,
			upright,
			layer,
			wind,
			swayed,
			nod,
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
		const local = flat.mul(size);

		const height = lift.add(local.x.mul(nod.x)).add(local.y.mul(nod.y)).add(rise.mul(size));
		const unturned = vec2(sin(angle), cos(angle))
			.mul(ring)
			.mul(mix(float(1), reach, float(1).sub(upright))) as Vec2;
		const stood = standing(
			vec3(root.x, 0.24, root.y) as Vec3,
			vec2(sin(angle), cos(angle)).mul(ring) as Vec2,
			size.mul(float(1).sub(layer)),
			wind.add(trail.xy.mul(0.9)) as Vec2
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
			const canopy = mix(top, height, 0.85);
			const cast = u.shadowCast.mul(height.sub(canopy).mul(0.5).add(0.035)).negate();
			const there = float(1).sub(layer.max(upright));
			const under = vec3(
				root.x.add(swayed.x).add(local.x.mul(there).mul(1.15)).add(cast.x),
				canopy,
				root.y.add(swayed.y).add(local.y.mul(there).mul(1.15)).add(cast.y)
			) as Vec3;
			material.positionNode = under;
			material.vertexNode = restingOn(under, 0.3);
			const vCell = varying(unturned.div(1.04).mul(0.5).add(0.5));
			const vFlower = varying(species);
			const vDark = varying(press.g.mul(float(1).sub(u.dusk.mul(0.5))));
			material.fragmentNode = Fn(() =>
				shadowOf(atlases.meadow, floor(vFlower.add(0.5)), vCell as Vec2, MEADOW_GRID, vDark.mul(0.46))
			)();
			return;
		}
		material.positionNode = world;

		const slope = mix(
			cup,
			mix(float(0.9), float(-0.9), step(meadowPetals.element(which) as unknown as Float, 0.5)),
			layer
		);
		const normal = mix(
			normalize(
				vec3(
					nod.x.negate().sub(dir.x.mul(radius).mul(slope)),
					1,
					nod.y.negate().sub(dir.y.mul(radius).mul(slope))
				)
			),
			stood.normal,
			upright
		);
		const inCell = unturned.div(1.04).mul(0.5).add(0.5);
		const vInCell = varying(vec2(inCell.x, mix(inCell.y, float(1).sub(inCell.y), step(stand, -0.5))));
		const vSheet = varying(species);
		const vNormal = varying(normal);
		const vSunlit = varying(press.g);
		const vShade = varying(shade);
		const vAcross = varying(mix(vec3(cos(spin), 0, sin(spin).negate()), vec3(1, 0, 0), upright));
		const vAlong = varying(mix(vec3(sin(spin), 0, cos(spin)), vec3(0, 1, 0), upright));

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
					vShade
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

/** Drawn where it is but as deep as if `lift` nearer : the blade tips it lies on never come through it */
export const restingOn = (world: Vec3, lift: number | Float) => {
	const project = cameraProjectionMatrix.mul(cameraViewMatrix);
	const clip = project.mul(vec4(world, 1));
	const nearer = project.mul(vec4(world.add(normalize(cameraPosition.sub(world)).mul(lift)), 1));
	return vec4(clip.xy, nearer.z.div(nearer.w).mul(clip.w), clip.w);
};
