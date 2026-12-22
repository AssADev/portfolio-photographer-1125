import {
	Discard,
	Fn,
	If,
	abs,
	atan,
	attribute,
	cameraPosition,
	cos,
	cross,
	float,
	floor,
	fract,
	hash,
	instanceIndex,
	max,
	min,
	mix,
	mod,
	normalize,
	pow,
	saturate,
	select,
	sin,
	smoothstep,
	sqrt,
	step,
	texture,
	uniform,
	uniformArray,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import { fireflyGlow } from '../dusk';
import {
	AddEquation,
	CustomBlending,
	DoubleSide,
	MaxEquation,
	Mesh,
	NodeMaterial,
	OneFactor,
	type PerspectiveCamera,
	Vector2,
	Vector3,
	Vector4,
	ZeroFactor
} from 'three/webgpu';

import { between, ease } from '#utils/math.ts';

import { SPECIES, SPECIES_INDEX as S } from '../seasons';
import {
	RESTING,
	type Float,
	MAX_GLOWS,
	type Vec2,
	type Vec3,
	fieldInside,
	fieldUV,
	dapple,
	foliageLight,
	output,
	restingSpot,
	u,
	underHeld,
} from '../shared';
import type { GroundInputs } from './Grass';
import { atlases, cellUV, insideCell } from './atlases';
import { createFan } from './fan';

/** Across (camera-relative, its middle kept clear), the fall, along the path */
const BOX = new Vector3(7.4, 3.4, 7);

const _seen = new Vector3();

/** A snow crystal at `p` : six branched arms around a hexagonal plate. Returns (inside 0/1, how near its rim) */
const snowCrystal = (p: Vec2, variety: Float) => {
	const radius = p.length();
	const sector = Math.PI / 3;
	// (folded into one half of one arm's sector : the arm along x, its side y >= 0)
	const turned = mod(atan(p.y, p.x).add(sector / 2), sector).sub(sector / 2);
	const q = vec2(cos(turned), abs(sin(turned))).mul(radius);
	const width = mix(float(0.075), float(0.03), q.x);
	const arm = step(q.y, width).mul(step(q.x, 0.97));
	let rim = q.y.div(width);
	let inside: Float = arm;
	const lean = vec2(0.5, 0.866);
	const across = vec2(-0.866, 0.5);
	[
		[0.3, 0.3],
		[0.52, 0.24],
		[0.72, 0.15]
	].forEach(([at, length], index) => {
		const from = q.sub(vec2(mix(float(at), float(at + 0.06), variety), 0));
		const along = from.dot(lean);
		const reach = float(length).mul(mix(float(0.55), float(1.15), fract(variety.mul(3.7 + index * 2.3))));
		const thick = mix(float(0.034), float(0.018), along.div(reach).clamp(0, 1));
		const off = abs(from.dot(across));
		const branch = step(off, thick).mul(step(0, along)).mul(step(along, reach));
		rim = select(branch.greaterThan(inside), off.div(thick), rim);
		inside = inside.max(branch);
	});
	const hexagon = q.x.mul(0.866).add(q.y.mul(0.5));
	const plateSize = mix(float(0.13), float(0.22), variety);
	const plate = step(hexagon, plateSize);
	rim = select(plate.greaterThan(0.5), smoothstep(plateSize.mul(0.55), plateSize, hexagon), rim);
	inside = inside.max(plate);
	return { inside, rim: rim.clamp(0, 1) };
};
const N = SPECIES.length;

/** A value per species, in the order of SPECIES */
type PerSpecies = readonly number[];
const MOTION = {
	/** Falling speed (units/s), sway (units) and its pace, tumbling (rad/s) */
	speed: [0.26, 0.38, 0.22, 0.05, 0.3, 0.17, 0.2, 0.19, 0.14],
	sway: [0.35, 0.12, 0.3, 0.28, 0.05, 0.42, 0.28, 0.32, 0.22],
	swayPace: [1.3, 0.8, 1, 0.6, 0.5, 0.9, 1.1, 1, 1.2],
	tumble: [2.2, 0.8, 1.8, 1, 9, 1.2, 1.6, 1.3, 1],
	/** Size (units), how far the pointer's wind carries it, the light through it, how cupped it is */
	size: [0.06, 0.075, 0.09, 0.011, 0.09, 0.09, 0.11, 0.085, 0.03],
	light: [1, 0.5, 0.9, 1.4, 0.4, 0.6, 0.6, 0.6, 1],
	through: [0.85, 0.7, 0.95, 0.4, 0.5, 0.6, 0.35, 0.3, 0.2],
	cup: [0.25, 0.6, 0.35, 0, 0.05, 0.1, 0.1, 0.08, 0]
} satisfies Record<string, PerSpecies>;

/** Cells of the foliage atlas (`scripts/garden/foliage.mjs`) : first cell and count per species (-1 : drawn here) */
const ATLAS = {
	first: [0, 3, 5, -1, 15, 8, 10, 12, -1],
	count: [3, 2, 1, 0, 1, 2, 2, 2, 0]
} satisfies Record<string, PerSpecies>;

/** Linear colours, two tones each, mixed per element */
const TONES: [number, number, number][][] = [
	[
		[0.83, 0.55, 0.6],
		[0.9, 0.7, 0.74]
	],
	[
		[0.88, 0.5, 0.34],
		[0.82, 0.38, 0.28]
	],
	[
		[0.68, 0.15, 0.11],
		[0.74, 0.2, 0.14]
	],
	[
		[0.56, 0.46, 0.7],
		[0.62, 0.52, 0.74]
	],
	[
		[0.6, 0.48, 0.27],
		[0.5, 0.42, 0.22]
	],
	[
		[0.82, 0.66, 0.2],
		[0.76, 0.6, 0.16]
	],
	[
		[0.36, 0.43, 0.31],
		[0.5, 0.55, 0.45]
	],
	[
		[0.3, 0.43, 0.4],
		[0.36, 0.48, 0.45]
	],
	[
		[0.9, 0.93, 0.98],
		[0.86, 0.9, 0.96]
	]
];

/** What the air carries by season : petals, leaves, samaras, snow, and the fireflies at dusk. Each path is a function of time, nothing simulated. */
export class Air {
	public readonly mesh: Mesh;
	public readonly fireflies: Mesh;
	public readonly resting: Mesh;
	private readonly restingGeometry = createFan(10, [1]);
	private readonly restingColumns = uniform(1);
	private readonly restingOrigin = uniform(new Vector2());
	public readonly motes: Mesh;
	public readonly winter = uniform(0);
	/** Snow nearer than the lens's sharp range would blur into white balls : it melts away before */
	public readonly sharpFrom = uniform(5);
	private readonly moteGeometry = createFan(10, [1]);
	public readonly weights = uniformArray(Array.from({ length: N }, () => 0), 'float');
	public readonly airTime = uniform(0);
	public readonly center = uniform(new Vector3());
	private readonly viewRight = uniform(new Vector3(1, 0, 0));
	private readonly viewUp = uniform(new Vector3(0, 1, 0));
	/** x, y in uv, size, intensity : given to the post */
	public readonly glowPositions: Vector3[] = Array.from({ length: MAX_GLOWS }, () => new Vector3(0, -10, 0));
	private readonly geometry = createFan(40, [0.22, 0.6, 1]);
	private readonly glowGeometry = createFan(10, [1]);
	private readonly trailNode;

	/** `groups` : how many may be in the air at once (each one or a little cluster) ; `motes` : the dust */
	constructor(
		groups: number,
		motes: number,
		private readonly inputs: GroundInputs
	) {
		this.geometry.instanceCount = groups * 3;
		this.trailNode = texture(inputs.trail());
		this.mesh = new Mesh(this.geometry, this.buildFalling());
		this.mesh.frustumCulled = false;
		this.mesh.name = 'Air';
		this.mesh.renderOrder = 3;

		this.glowGeometry.instanceCount = MAX_GLOWS;
		this.fireflies = new Mesh(this.glowGeometry, this.buildFireflies());
		this.fireflies.frustumCulled = false;
		this.fireflies.name = 'Fireflies';
		this.fireflies.renderOrder = 3;

		this.resting = new Mesh(this.restingGeometry, this.buildResting());
		this.resting.frustumCulled = false;
		this.resting.name = 'Resting';
		this.resting.renderOrder = 3;

		this.moteGeometry.instanceCount = motes;
		this.motes = new Mesh(this.moteGeometry, this.buildMotes());
		this.motes.frustumCulled = false;
		this.motes.name = 'Motes';
		this.motes.renderOrder = 3;
	}

	/** The fireflies in the air, each about a place of its own on the lawn ; `lit` : its light coming and going (0..1) */
	private readonly flies = Array.from({ length: MAX_GLOWS }, () => ({ home: new Vector3(), placed: false, leaving: false, lit: 0 }));

	public setWeights(values: readonly number[]) {
		values.forEach((value, index) => {
			(this.weights.array as number[])[index] = value;
		});
	}

	/** After `Field.update`, which turns the fields' buffers over */
	public read() {
		this.trailNode.value = this.inputs.trail();
	}

	/**
	 * CPU side : their light is read by every material. `standing` : how much of the lawn is there (none of them over the
	 * loader's paper)
	 */
	public update(time: number, delta: number, calm: number, center: Vector3, camera: PerspectiveCamera, standing: number) {
		this.airTime.value += delta * (1 - calm * 0.65);
		this.center.value.copy(center);
		this.viewRight.value.setFromMatrixColumn(camera.matrixWorld, 0);
		this.viewUp.value.setFromMatrixColumn(camera.matrixWorld, 1);
		const dusk = u.dusk.value * standing;
		this.fireflies.visible = dusk > 0.02;
		u.resting.value = dusk;
		this.resting.visible = dusk > 0.02;
		const origin = u.fieldOrigin.value;
		const extent = u.fieldSize.value;
		const columns = Math.ceil(extent.x / RESTING.cell) + 1;
		this.restingColumns.value = columns;
		this.restingOrigin.value.set(Math.floor(origin.x / RESTING.cell), Math.floor(origin.y / RESTING.cell));
		this.restingGeometry.instanceCount = columns * (Math.ceil(extent.y / RESTING.cell) + 1);
		for (let i = 0; i < MAX_GLOWS; i++) {
			const seed = i * 7.31;
			const t = time * (0.11 + (i % 3) * 0.03) + seed;
			const glow = u.glows.array[i] as Vector4;
			// (its place is on the lawn, whatever the page scrolls ; gone from sight, it dims there, and only once dark does it
			// light elsewhere : never one that vanishes, appears at once or follows the screen)
			const fly = this.flies[i];
			const { x: sx, y: sy } = _seen.copy(fly.home).project(camera);
			if (fly.placed && (Math.abs(sx) > 1.35 || Math.abs(sy) > 1.35)) fly.leaving = true;
			if (!fly.placed || (fly.leaving && fly.lit < 0.01)) {
				_seen.set(between(-1, 1), between(-0.95, 0.95), 0.5).unproject(camera).sub(camera.position);
				fly.home.copy(camera.position).addScaledVector(_seen, (0.5 - camera.position.y) / Math.min(_seen.y, -1e-3));
				Object.assign(fly, { placed: true, leaving: false, lit: 0 });
			}
			fly.lit = Math.max(0, Math.min(1, fly.lit + (fly.leaving ? -delta / 0.8 : delta / 1.6)));
			const x = fly.home.x + Math.sin(t * 1.3 + seed) * 0.62 + Math.sin(t * 2.9) * 0.24;
			const z = fly.home.z + Math.cos(t * 0.9 + seed * 1.7) * 0.55 + Math.sin(t * 2.3 + 1) * 0.2;
			const y = 0.5 + Math.sin(t * 1.7 + seed) * 0.1 + Math.sin(t * 4.1) * 0.04;
			glow.set(x, y, z, dusk * fireflyGlow(time, i, seed) * ease(fly.lit));
			this.glowPositions[i].set(x, y, z);
		}
	}

	public dispose() {
		this.geometry.dispose();
		this.glowGeometry.dispose();
		this.restingGeometry.dispose();
		(this.resting.material as NodeMaterial).dispose();
		(this.mesh.material as NodeMaterial).dispose();
		(this.fireflies.material as NodeMaterial).dispose();
		this.moteGeometry.dispose();
		(this.motes.material as NodeMaterial).dispose();
	}

	private buildFalling() {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const angle = attribute('angle', 'float') as Float;
		const ring = attribute('ring', 'float') as Float;
		const id = instanceIndex.toFloat();
		const group = floor(id.div(3));
		const sub = id.sub(group.mul(3));
		const random = (salt: number) => hash(group.mul(17.13).add(salt * 31.7));
		const own = (salt: number) => hash(id.mul(13.71).add(salt * 7.3));

		// (chosen against the season's weights : about 2 in all)
		const pick = random(1).mul(2.2);
		let total: Float = float(0);
		let kind: Float = float(99);
		let lower: Float = float(0);
		let upper: Float = float(0);
		for (let i = 0; i < N; i++) {
			const next = total.add(this.weights.element(i) as unknown as Float);
			const here = pick.greaterThanEqual(total).and(pick.lessThan(next)).and(kind.greaterThan(98));
			kind = select(here, float(i), kind);
			lower = select(here, total, lower);
			upper = select(here, next, upper);
			total = next;
		}
		const is = (name: keyof typeof S) => abs(kind.sub(S[name])).lessThan(0.5);
		const byKind = (values: PerSpecies) => {
			let result: Float = float(values[N - 1]);
			for (let i = N - 2; i >= 0; i--) result = select(kind.lessThan(i + 0.5), float(values[i]), result);
			return result;
		};
		const byKindVec3 = (values: Vec3[]) => {
			let result: Vec3 = values[N - 1];
			for (let i = N - 2; i >= 0; i--) result = select(kind.lessThan(i + 0.5), values[i], result) as Vec3;
			return result;
		};
		const byKindVec2 = (values: Vec2[]) => {
			let result: Vec2 = values[N - 1];
			for (let i = N - 2; i >= 0; i--) result = select(kind.lessThan(i + 0.5), values[i], result) as Vec2;
			return result;
		};
		const cluster = is('lavender');
		// (fading as its species' share closes : nothing turns into something else in sight)
		const shown = kind
			.lessThan(98)
			.select(1, 0)
			.mul(saturate(min(pick.sub(lower), upper.sub(pick)).div(0.08)))
			.mul(select(cluster, float(1), step(sub, 0.5)));

		const time = this.airTime;
		const speed = byKind(MOTION.speed).mul(mix(float(0.8), float(1.25), random(2)));
		const period = float(BOX.y).div(speed);
		const age = fract(time.div(period).add(random(3)));
		const height = float(BOX.y).mul(float(1).sub(age)).add(0.05);
		const travel = age.mul(period);
		const sway = sin(
			travel
				.mul(byKind(MOTION.swayPace))
				.mul(mix(float(0.8), float(1.25), random(4)))
				.add(random(5).mul(6.28))
		).mul(byKind(MOTION.sway));
		const drift = u.windDirection.mul(travel.mul(0.1).mul(u.windStrength.add(0.2)));
		// (across : either side, the middle kept clear for the photos)
		const side = select(random(6).lessThan(0.5), float(-1), float(1));
		const across = side.mul(mix(float(0.95), float(BOX.x / 2), sqrt(random(7))));
		const clusterSpread = float(0.22).mul(select(cluster, float(1), float(0)));
		const clustered = vec2(own(1).sub(0.5), own(2).sub(0.5)).mul(clusterSpread);
		const box = float(BOX.z);
		const alongWorld = random(8).mul(BOX.z).add(drift.y).add(sway.mul(0.4)).add(clustered.y);
		const along = mod(alongWorld.sub(this.center.z).add(box.mul(0.5)), box)
			.sub(box.mul(0.5))
			.add(this.center.z);
		let ground: Vec2 = vec2(this.center.x.add(across).add(drift.x).add(sway).add(clustered.x), along);
		const coord = fieldUV(ground);
		const trail = this.trailNode.sample(coord);
		ground = ground.add(trail.xy.mul(byKind(MOTION.light)).mul(0.4).mul(fieldInside(coord))) as Vec2;
		const center = vec3(ground.x, height.add(own(3).sub(0.5).mul(select(cluster, float(0.08), float(0)))), ground.y);

		// (its size never changes but as it comes and goes)
		const size = byKind(MOTION.size)
			.mul(mix(float(0.8), float(1.2), own(4)))
			.mul(shown)
			.mul(smoothstep(0, 0.04, age))
			.mul(smoothstep(1, 0.93, age))
			// (none through a held sheet)
			.mul(float(1).sub(underHeld(ground)))
			// (no snow in the lens's blur before the print : a crystal there would read as a ball)
			.mul(select(is('snow'), this.sharpness(center), float(1)));

		const a = angle;
		const dir = vec2(sin(a), cos(a));
		const flakeAngle = a.add(time.mul(own(5).sub(0.5).mul(1.4))).add(own(6).mul(6.28));
		const fan = smoothstep(Math.cos(0.98), Math.cos(0.86), cos(a));
		const shape = byKindVec2([
			vec2(sin(a).mul(0.62).mul(mix(float(0.75), float(1), step(0, cos(a)))), cos(a)).mul(
				float(1).sub(smoothstep(0.975, 1, cos(a)).mul(0.38))
			) as Vec2,
			vec2(sin(a).mul(0.92), cos(a).mul(0.78)).mul(float(1).add(sin(a.mul(5)).mul(0.035))) as Vec2,
			vec2(sin(a).mul(mix(float(0.7), float(1.05), smoothstep(-0.8, 0.3, cos(a)))), cos(a).mul(0.9)).mul(
				float(1).add(sin(a.mul(9)).mul(0.04))
			) as Vec2,
			vec2(sin(a).mul(0.42), cos(a)) as Vec2,
			vec2(sin(a).mul(0.3).mul(float(1).sub(cos(a).mul(0.3))), cos(a).add(1).mul(0.5)) as Vec2,
			dir.mul(mix(float(0.12), float(1).sub(smoothstep(0.992, 1, cos(a)).mul(0.22)), fan)).sub(vec2(0, 0.3)) as Vec2,
			vec2(sin(a).mul(0.17).mul(float(1).sub(abs(cos(a)).mul(0.25))), cos(a)) as Vec2,
			dir.mul(float(0.82).add(pow(max(cos(a), 0), 10).mul(0.15))) as Vec2,
			dir
		]).mul(ring) as Vec2;
		// (most from the atlas, a disc over its cell ; else its drawn outline)
		const first = byKind(ATLAS.first);
		const atlased = first.greaterThanEqual(0);
		const cell = first.add(floor(random(17).mul(byKind(ATLAS.count).max(1))));
		const outline = select(atlased, dir.mul(ring).mul(1.42), shape) as Vec2;

		const rate = byKind(MOTION.tumble).mul(mix(float(0.7), float(1.3), random(10)));
		const spin = time.mul(rate).add(random(11).mul(6.28));
		const axisA = normalize(vec3(random(12).sub(0.5), random(13).sub(0.5), random(14).sub(0.5)));
		const axisB = normalize(cross(axisA, vec3(0, 1, 0.01)));
		const tumbleU = axisA.mul(cos(spin)).add(axisB.mul(sin(spin)));
		const tumbleV = normalize(cross(tumbleU, axisA.mul(0.4).add(vec3(0.2, 1, 0.1))));
		const tilt = select(is('samara'), float(0.35), sin(time.mul(0.7).add(random(15).mul(6.28))).mul(0.25));
		const flatU = vec3(cos(spin), tilt.mul(0.5), sin(spin));
		const flatV = vec3(sin(spin).negate(), tilt, cos(spin));
		const facing = is('snow').or(is('lavender'));
		const flat = is('samara');
		const right = select(facing, this.viewRight, select(flat, flatU, tumbleU)) as Vec3;
		const up = select(facing, this.viewUp, select(flat, flatV, tumbleV)) as Vec3;
		const normal = normalize(cross(right, up));
		const local = outline.mul(size);
		const cupped = normal.mul(local.x.mul(local.x).div(size.max(1e-4)).mul(byKind(MOTION.cup)));
		const world = center.add(right.mul(local.x)).add(up.mul(local.y)).add(cupped);
		material.positionNode = world;

		const tones = TONES.map(([first, second]) => mix(vec3(...first), vec3(...second), random(16)) as Vec3);
		const seedEnd = select(is('samara'), mix(float(0.6), float(1), smoothstep(0.1, 0.3, outline.y.div(size.max(1e-4)))), float(1));
		const albedo = byKindVec3(tones).mul(seedEnd) as Vec3;
		const vAlbedo = varying(albedo);
		const vNormal = varying(normal);
		const vWorld = varying(world);
		const vThrough = varying(byKind(MOTION.through));
		const vFacing = varying(facing.select(1, 0));
		const vRing = varying(ring);
		const vShape = varying(shape);
		const vCellUV = varying(dir.mul(ring).mul(1.42).mul(0.5).add(0.5) as Vec2);
		const vCell = varying(select(atlased, cell, float(-1)));
		const vKind = varying(kind);
		const vFlake = varying(vec2(sin(flakeAngle), cos(flakeAngle)).mul(ring) as Vec2);
		const vVariety = varying(own(7));
		const vGlint = varying(pow(sin(time.mul(mix(float(0.9), float(1.8), own(8))).add(own(9).mul(6.28))).mul(0.5).add(0.5), 6));

		material.fragmentNode = Fn(() => {
			const toEye = normalize(cameraPosition.sub(vWorld));
			const through = vThrough.add(u.dusk.mul(0.3));
			const crease = mix(float(0.86), float(1), smoothstep(0.2, 0.7, vRing));

			const p = vShape as Vec2;
			const isKind = (name: keyof typeof S) => abs(vKind.sub(S[name])).lessThan(0.5);
			const midrib = smoothstep(0.035, 0.01, abs(p.x)).mul(smoothstep(0.95, 0.4, p.y));
			const sidePhase = fract(p.y.sub(abs(p.x).mul(0.8)).mul(7));
			const sides = smoothstep(0.12, 0.03, min(sidePhase, float(1).sub(sidePhase)))
				.mul(smoothstep(0.5, 0.05, abs(p.x)))
				.mul(0.6);
			const veins = max(midrib, sides);
			const fromBase = p.add(vec2(0, 0.3));
			const fanStripe = abs(fract(atan(fromBase.x, fromBase.y).mul(30 / Math.PI)).sub(0.5));
			const fanVeins = smoothstep(0.14, 0.03, fanStripe).mul(smoothstep(0.08, 0.35, fromBase.length()));
			const petalStripe = abs(fract(atan(p.x, p.y.add(1)).mul(18 / Math.PI)).sub(0.5));
			const striations = smoothstep(0.22, 0.05, petalStripe).mul(smoothstep(-1, 0.4, p.y));
			const leafy = isKind('olive').or(isKind('eucalyptus')).or(isKind('samara'));
			const petal = isKind('cherry').or(isKind('rose')).or(isKind('poppy'));
			const rim = float(1).sub(smoothstep(0.78, 1, vRing).mul(0.16));
			let drawn: Vec3 = vAlbedo.mul(rim) as Vec3;
			drawn = select(leafy, drawn.mul(veins.mul(0.32).add(1)), drawn) as Vec3;
			drawn = select(
				isKind('ginkgo'),
				mix(drawn.mul(fanVeins.mul(-0.16).add(1)), vec3(0.66, 0.42, 0.1), smoothstep(0.75, 1, vRing).mul(0.35)),
				drawn
			) as Vec3;
			drawn = select(
				petal,
				mix(drawn.mul(striations.mul(-0.1).add(1)), drawn.mul(1.15).add(0.04), smoothstep(-0.2, -0.9, p.y).mul(0.6)),
				drawn
			) as Vec3;
			drawn = select(isKind('eucalyptus'), mix(drawn, vec3(0.5, 0.6, 0.6), float(1).sub(vRing).mul(0.28)), drawn) as Vec3;
			const inCell = insideCell(vCellUV as Vec2);
			const atlasUV = cellUV(vCell.max(0), vCellUV as Vec2);
			const painted = atlases.foliage.sample(atlasUV);
			const detail = atlases.foliageDetail.sample(atlasUV);
			const fromAtlas = vCell.greaterThanEqual(0);
			If(fromAtlas.and(inCell.not().or(painted.a.lessThan(0.5))), () => {
				Discard();
			});
			const sheet = select(fromAtlas, painted.rgb.mul(detail.r.mul(0.12).add(0.94)), drawn.mul(crease)) as Vec3;
			const thinness = select(fromAtlas, through.mul(detail.g.mul(0.8).add(0.4)), through);
			const lit = foliageLight(sheet, normalize(vNormal), toEye, vWorld, float(0.95), float(1), thinness);
			// (never above 1 : no balls of light)
			const isSnow = isKind('snow');
			const crystal = snowCrystal(vFlake as Vec2, vVariety);
			If(isSnow.and(crystal.inside.lessThan(0.5)), () => {
				Discard();
			});
			const ice = mix(vec3(0.7, 0.78, 0.88), vec3(0.97, 0.98, 1), crystal.rim.mul(0.7).add(0.3))
				.add(vGlint.mul(0.12))
				.min(vec3(1))
				.mul(mix(float(1), float(0.62), u.dusk));
			const matte = select(isSnow, ice, vAlbedo.mul(float(1).sub(vRing).mul(0.1).add(0.9)));
			return output(select(vFacing.greaterThan(0.5), matte, lit) as Vec3);
		})();
		return material;
	}

	/** The dust of light at every depth, golden in the sun, cool at night ; in winter a fine snow */
	private buildMotes() {
		const material = new NodeMaterial();
		// (the lighter of the two, it or what lies behind it : by night they came out as dark specks over the lit snow)
		material.transparent = true;
		material.depthWrite = false;
		material.blending = CustomBlending;
		material.blendEquation = material.blendEquationAlpha = MaxEquation;
		material.blendSrc = material.blendDst = material.blendSrcAlpha = material.blendDstAlpha = OneFactor;
		material.side = DoubleSide;
		const angle = attribute('angle', 'float') as Float;
		const ring = attribute('ring', 'float') as Float;
		const id = instanceIndex.toFloat();
		const random = (salt: number) => hash(id.mul(23.17).add(salt * 13.3));
		const time = this.airTime;
		const box = vec3(7.4, 3.8, 7);

		const bob = sin(time.mul(mix(float(0.15), float(0.35), random(1))).add(random(2).mul(6.28))).mul(0.25);
		const wander = vec2(
			sin(time.mul(0.07).add(random(3).mul(6.28))),
			cos(time.mul(0.05).add(random(4).mul(6.28)))
		).mul(0.6);
		const dustHeight = random(5).mul(box.y).add(0.1).add(bob);
		const speed = mix(float(0.12), float(0.28), random(6));
		const period = box.y.div(speed);
		const age = fract(time.div(period).add(random(7)));
		const snowHeight = box.y.mul(float(1).sub(age)).add(0.02);
		const sway = sin(time.mul(mix(float(0.8), float(1.4), random(8))).add(random(9).mul(6.28))).mul(0.18);
		const snowy = saturate(this.winter.mul(0.9).sub(random(10)).div(0.08));
		const height = mix(dustHeight, snowHeight, snowy);
		const drift = u.windDirection.mul(time.mul(0.05).add(age.mul(period).mul(0.08).mul(snowy)));

		const across = random(11).sub(0.5).mul(box.x);
		const alongWorld = random(12).mul(box.z).add(wander.y).add(drift.y);
		const along = mod(alongWorld.sub(this.center.z).add(box.z.mul(0.5)), box.z)
			.sub(box.z.mul(0.5))
			.add(this.center.z);
		let ground: Vec2 = vec2(
			mod(this.center.x.add(across).add(wander.x).add(drift.x).add(sway.mul(snowy)).sub(this.center.x).add(box.x.mul(0.5)), box.x)
				.sub(box.x.mul(0.5))
				.add(this.center.x),
			along
		);
		const coord = fieldUV(ground);
		ground = ground.add(this.trailNode.sample(coord).xy.mul(0.5).mul(fieldInside(coord))) as Vec2;
		const center = vec3(ground.x, height, ground.y);

		const dustSize = mix(float(0.0022), float(0.0055), random(13).mul(random(13)));
		const snowSize = mix(float(0.0035), float(0.008), random(14).mul(random(14)));
		const fade = select(snowy.greaterThan(0.5), smoothstep(0, 0.05, age).mul(smoothstep(1, 0.95, age)), float(1));
		const twinkle = sin(time.mul(mix(float(0.6), float(1.6), random(15))).add(random(16).mul(6.28))).mul(0.25).add(0.75);
		const size = mix(dustSize.mul(twinkle), snowSize.mul(this.sharpness(vec3(ground.x, height, ground.y) as Vec3)), snowy).mul(fade);
		material.positionNode = center
			.add(this.viewRight.mul(sin(angle).mul(ring).mul(size)))
			.add(this.viewUp.mul(cos(angle).mul(ring).mul(size)));

		const vCenter = varying(center);
		const vSnowy = varying(snowy);
		const vGlint = varying(pow(sin(time.mul(mix(float(1.2), float(2.4), random(18))).add(random(19).mul(6.28))).mul(0.5).add(0.5), 8));
		material.fragmentNode = Fn(() => {
			const sunlit = dapple(vCenter);
			const day = float(1).sub(u.dusk);
			const dust = vec3(1, 0.93, 0.78)
				.mul(sunlit.mul(0.55).add(0.35).mul(day.mul(0.85).add(0.15)))
				.add(vec3(0.5, 0.6, 0.85).mul(u.dusk.mul(0.18)));
			const snow = mix(vec3(0.8, 0.85, 0.92), vec3(1, 1, 1), vGlint).mul(mix(float(0.95), float(0.62), u.dusk));
			return output(mix(dust, snow, vSnowy) as Vec3);
		})();
		return material;
	}

	/** 1 where the lens is sharp, down to 0 nearer the eye : what is there shrinks away, never a blurred ball */
	private sharpness(world: Vec3) {
		const distance = cameraPosition.sub(world).length();
		return smoothstep(this.sharpFrom.sub(0.7), this.sharpFrom.sub(0.1), distance);
	}

	/** Light over what is there, whose alpha (how far it lies from the eye) stays as it is : no contact shade round it */
	private added(material: NodeMaterial) {
		material.transparent = true;
		material.depthWrite = false;
		material.blending = CustomBlending;
		material.blendEquation = AddEquation;
		material.blendSrc = OneFactor;
		material.blendDst = OneFactor;
		material.blendEquationAlpha = AddEquation;
		material.blendSrcAlpha = ZeroFactor;
		material.blendDstAlpha = OneFactor;
	}

	private buildResting() {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const angle = attribute('angle', 'float') as Float;
		const ring = attribute('ring', 'float') as Float;
		const index = instanceIndex.toFloat();
		const row = floor(index.div(this.restingColumns));
		const cell = this.restingOrigin.add(vec2(index.sub(row.mul(this.restingColumns)), row)) as Vec2;
		const { ground, glow } = restingSpot(cell);
		this.added(material);
		const size = glow.mul(0.09).add(0.03).mul(step(0.01, glow));
		material.positionNode = vec3(ground.x, RESTING.height, ground.y)
			.add(this.viewRight.mul(sin(angle).mul(ring).mul(size)))
			.add(this.viewUp.mul(cos(angle).mul(ring).mul(size)));
		const vGlow = varying(glow);
		const vRing = varying(ring);
		material.fragmentNode = Fn(() => {
			const fall = float(1).sub(vRing).max(0);
			const halo = fall.mul(fall).mul(0.5);
			const core = smoothstep(0.2, 0.06, vRing).mul(2.2);
			return vec4(vec3(1, 0.86, 0.36).mul(halo.add(core)).mul(vGlow), 1);
		})();
		return material;
	}

	private buildFireflies() {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const angle = attribute('angle', 'float') as Float;
		const ring = attribute('ring', 'float') as Float;
		const glow = u.glows.element(instanceIndex);
		const viewRight = this.viewRight;
		const viewUp = this.viewUp;
		this.added(material);
		const size = glow.w.mul(0.014).add(smoothstep(0, 0.2, glow.w).mul(0.004));
		material.positionNode = glow.xyz
			.add(viewRight.mul(sin(angle).mul(ring).mul(size)))
			.add(viewUp.mul(cos(angle).mul(ring).mul(size)));
		const vGlow = varying(glow.w);
		material.fragmentNode = Fn(() => {
			// (above 1 : the post's bloom finds it)
			return vec4(vec3(2.6, 2.2, 0.9).mul(vGlow.mul(1.5).add(smoothstep(0, 0.2, vGlow).mul(0.3))), 1);
		})();
		return material;
	}
}
