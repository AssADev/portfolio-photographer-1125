import gsap from 'gsap';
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
	dot,
	exp,
	float,
	fract,
	max,
	min,
	mix,
	mod,
	normalize,
	positionWorld,
	pow,
	reflect,
	saturate,
	select,
	sin,
	smoothstep,
	step,
	texture,
	uniform,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import {
	BufferAttribute,
	Color,
	DoubleSide,
	Group,
	InstancedInterleavedBuffer,
	InterleavedBufferAttribute,
	InstancedBufferGeometry,
	MathUtils,
	Mesh,
	NodeMaterial,
	type Scene
} from 'three/webgpu';

import type { Season } from '../garden/seasons';
import type { Float, Vec2, Vec3, Vec4 } from '../garden/shared';
import { SOWN } from '../garden/sowing';
import { createFan } from '../garden/world/fan';

import { depthAt } from './field';
import { TRAIL, TRAIL_LIFE, pu } from './looks';
import type { Ripples } from './Ripples';
import { casterMaterial, sunlightAt, type Shadows } from './Shadows';
import { glowsAt, grade, shadeAt, type PondMaps } from './water';

/** Where the plants grow : across the pond, and along it as far as the page goes (metres) */
export const STRIP = { x: [-7, 7], z: [-3, 30] } as const;

type V4 = [number, number, number, number];

// ---- A seeded random ----
let seed = 1;
const random = () => {
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/** Floats per instance : a0, a1, a2, a3, anchor (4 each), born */
const STRIDE = 22;
/** When a part withers that never does (by itself : the season takes it) */
const NEVER = 1e9;
/** A part on no stalk */
const NO_ANCHOR: V4 = [0, 0, 0, 0];
/** How wide a flat leaf is where it leaves the water, of its width : its sheath, under the water, as wide */
const SHEATH = 0.6;
/** How dark a clump is at its foot, where it leaves the water (and its stems just under it) */
const BASE_SHADE = 0.6;
/** The layer of the stems under the water */
const STEMS = 4;
/**
 * The layer of the leaves fallen on the water : drawn just after the water and before all the plants, none of its depth
 * kept, so every pad, flower and leaf lies over them (they glide under, as the skaters)
 */
const FALLEN = 5;
const FALLEN_MOST = 1200;
/** The pointer's plants : at most so many in a season, so far apart (m) ; one in `lilies` not a lily */
const SPROUT = { most: 90, apart: 0.2, lilies: 4 };
/**
 * A plant the pointer made sprout : its parts in each layer (from, to), from when it withers (its flowers first, its
 * stems last) and when it is gone ; what of it the others keep clear of (its pads, its raised leaves and flowers, its
 * perches), given back as it starts withering
 */
type Sprout = { x: number; z: number; from: number[]; to: number[]; dies: number; gone: number; pads: unknown[]; crowns: unknown[]; perches: unknown[] };
/** How long a sprouted plant's stems take to rise from the bottom to the face, before the rest of it comes out (s) */
const SPROUT_STEMS = 0.55;
/** How far a pad lying over another clears its cupped rim (m) */
const PAD_STACK = 0.002;
/**
 * The leaves fallen on the water, swept by the pointer as on the lawn : how far from its way it reaches them (m), how
 * fast it sends them at most (m/s), how soon the water stops them (1/s), how much of a leaf's length keeps the others off
 */
const SWEEP = { reach: 0.08, fastest: 0.32, drag: 1.05, body: 0.42, ease: 0.3 };
/** A fallen leaf afloat : which part it is in the leaves' layer, where, how fast it glides, how far it keeps the others */
type Loose = { index: number; x: number; z: number; vx: number; vz: number; r: number };
const between = (a: number, b: number) => a + (b - a) * random();
const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
const rgb = (hex: string, jitter = 0): [number, number, number] => {
	const c = new Color(hex);
	const k = 1 + (random() - 0.5) * jitter;
	return [c.r * k, c.g * k, c.b * k];
};

/**
 * A kind of part, drawn by one instanced mesh : each instance four vec4 (`a0`…`a3`), what they mean the part's own ;
 * `born`, 0 for those grown with the season, else the time it sprouted (a held click) ; `dies`, when it starts
 * withering (a sprouted plant's life over)
 */
class Layer {
	public readonly mesh: Mesh;
	public count = 0;
	private committed = 0;
	/** All its attributes in one buffer, one after the other per instance (a pipeline takes 8 buffers at most) */
	private readonly array: Float32Array;
	private readonly buffer: InstancedInterleavedBuffer;

	constructor(
		private readonly geometry: InstancedBufferGeometry,
		private readonly capacity: number,
		material: NodeMaterial,
		name: string
	) {
		this.array = new Float32Array(capacity * STRIDE);
		this.buffer = new InstancedInterleavedBuffer(this.array, STRIDE);
		(['a0', 'a1', 'a2', 'a3', 'anchor'] as const).forEach((name, i) => geometry.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, i * 4)));
		geometry.setAttribute('born', new InterleavedBufferAttribute(this.buffer, 1, 20));
		geometry.setAttribute('dies', new InterleavedBufferAttribute(this.buffer, 1, 21));
		geometry.instanceCount = 0;
		this.mesh = new Mesh(geometry, material);
		this.mesh.frustumCulled = false;
		this.mesh.name = name;
	}

	/** Back to `count` parts, those after it never sent */
	public rollback(count: number) {
		this.count = count;
		this.full = false;
	}

	public clear() {
		this.full = false;
		this.count = 0;
		this.committed = 0;
		this.geometry.instanceCount = 0;
	}

	/** A part was refused, the layer full (a plant laid then is taken back whole : never a flower's heart alone) */
	public full = false;

	public push(a0: V4, a1: V4, a2: V4, a3: V4, born: number, anchor: V4 = NO_ANCHOR) {
		if (this.count >= this.capacity) {
			this.full = true;
			return;
		}
		const o = this.count * STRIDE;
		[a0, a1, a2, a3, anchor].forEach((values, i) => this.array.set(values, o + i * 4));
		this.array[o + 20] = born;
		this.array[o + 21] = NEVER;
		this.count++;
	}

	/** Its parts from `from` to `to` wither from `time` on */
	public dies(from: number, to: number, time: number) {
		if (to <= from) return;
		for (let i = from; i < to; i++) this.array[i * STRIDE + 21] = time;
		this.buffer.addUpdateRange(from * STRIDE, (to - from) * STRIDE);
		this.buffer.needsUpdate = true;
	}

	/** Its parts from `from` to `to` taken out (withered away) : those after them move down into their room */
	public cut(from: number, to: number) {
		const n = to - from;
		if (n <= 0) return;
		this.array.copyWithin(from * STRIDE, to * STRIDE, this.count * STRIDE);
		this.count -= n;
		this.committed = Math.min(this.committed, this.count);
		this.geometry.instanceCount = this.committed;
		if (this.count > from) this.buffer.addUpdateRange(from * STRIDE, (this.committed - from) * STRIDE);
		this.buffer.needsUpdate = true;
		this.full = false;
	}

	/** Where a part lies now (x, z) : sent with the next `flush` */
	public move(index: number, x: number, z: number) {
		const o = index * STRIDE;
		this.array[o] = x;
		this.array[o + 2] = z;
		this.movedFrom = Math.min(this.movedFrom, index);
		this.movedTo = Math.max(this.movedTo, index + 1);
	}

	private movedFrom = Infinity;
	private movedTo = -Infinity;

	/** Sends the parts moved since the last time */
	public flush() {
		if (this.movedTo < 0) return;
		this.buffer.addUpdateRange(this.movedFrom * STRIDE, (this.movedTo - this.movedFrom) * STRIDE);
		this.buffer.needsUpdate = true;
		this.movedFrom = Infinity;
		this.movedTo = -Infinity;
	}

	/** Sends what was added since the last time (only that) */
	public commit() {
		if (this.count === this.committed) return;
		const from = this.committed;
		const added = this.count - from;
		this.geometry.instanceCount = this.count;
		// (added to those not sent yet, never in their stead : several plants laid in one frame all go ; sent, the renderer
		// clears them)
		this.buffer.addUpdateRange(from * STRIDE, added * STRIDE);
		this.buffer.needsUpdate = true;
		this.committed = this.count;
	}

	public dispose() {
		this.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}

const strip = (count: number, attributes: Record<string, number[]>, index: number[]) => {
	const geometry = new InstancedBufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
	for (const [name, values] of Object.entries(attributes)) geometry.setAttribute(name, new BufferAttribute(new Float32Array(values), 1));
	geometry.setIndex(index);
	return geometry;
};

/** A ribbon along a blade : `along` 0..1, `side` -1 or 1 */
const bladeGeometry = (segments: number) => {
	const along: number[] = [];
	const side: number[] = [];
	const index: number[] = [];
	for (let i = 0; i <= segments; i++) {
		along.push(i / segments, i / segments);
		side.push(-1, 1);
		if (i < segments) index.push(i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2);
	}
	return strip(along.length, { along, side }, index);
};

/** A grid over a petal : `across` -1..1, `along` 0..1 */
const petalGeometry = (columns: number, rows: number) => {
	const across: number[] = [];
	const along: number[] = [];
	const index: number[] = [];
	for (let j = 0; j <= rows; j++) {
		for (let i = 0; i <= columns; i++) {
			across.push((i / columns) * 2 - 1);
			along.push(j / rows);
			if (i < columns && j < rows) {
				const a = j * (columns + 1) + i;
				const b = a + columns + 1;
				index.push(a, a + 1, b + 1, a, b + 1, b);
			}
		}
	}
	return strip(across.length, { across, along }, index);
};

const dotGeometry = () => strip(4, { cornerX: [-1, 1, 1, -1], cornerY: [-1, -1, 1, 1] }, [0, 1, 2, 0, 2, 3]);

const growUniform = () => uniform(0);
type GrowNode = ReturnType<typeof growUniform>;

/** One season's plants : its parts, how grown they are (0..1) */
class Generation {
	public readonly grow = growUniform();
	public readonly growth = { value: 0 };
	public readonly layers: Layer[];
	public perches: [number, number, number][] = [];
	/** The floating pads : where, how wide, how high (those that overlap stacked one above the other) */
	public pads: [number, number, number, number, number][] = [];
	/** The plants the pointer made sprout, the oldest first : one clump to a place */
	public sprouts: Sprout[] = [];
	/** The raised leaves (the lotus') and the flowers afloat : where, how wide (no pad laid over them) */
	public crowns: [number, number, number][] = [];
	/** The leaves fallen on the water, the pointer sweeps them */
	public loose: Loose[] = [];
	public season: Season | null = null;

	constructor(make: (grow: GrowNode) => Layer[]) {
		this.layers = make(this.grow);
	}

	public setGrowth(value: number) {
		this.growth.value = value;
		this.grow.value = value;
	}

	public clear() {
		this.layers.forEach((layer) => layer.clear());
		this.perches = [];
		this.pads = [];
		this.sprouts = [];
		this.crowns = [];
		this.loose = [];
		this.season = null;
	}
}

export class Flora {
	public readonly group = new Group();
	private readonly generations: [Generation, Generation];
	private current = 0;
	/** The generation the parts go to, and when they were born (0 : with the season) */
	private target: Generation;
	private born = 0;
	/** The plant being built : its own random, so its parts grow and wither together ; its stalks so far */
	private plantRandom = 0;
	private stalks: { x: number; z: number; height: number; lean: number; yaw: number }[] = [];

	constructor(
		private readonly ripples: Ripples,
		private readonly maps: PondMaps,
		private readonly shadows: Shadows,
		under: Scene
	) {
		const make = (grow: GrowNode) => [
			new Layer(createFan(48, [0.34, 0.68, 1]), 2800, this.leafMaterial(grow), 'Leaves'),
			new Layer(bladeGeometry(10), 9000, this.bladeMaterial(grow), 'Blades'),
			// (a summer's flowers fill some 7 200 ; room left for the most sprouts the pointer grows, each up to 70 petals)
			new Layer(petalGeometry(4, 6), 14000, this.petalMaterial(grow), 'Petals'),
			new Layer(dotGeometry(), 9000, this.dotMaterial(grow), 'Dots'),
			new Layer(bladeGeometry(1), 9000, this.stemMaterial(grow), 'Stems'),
			new Layer(createFan(48, [0.34, 0.68, 1]), FALLEN_MOST, this.leafMaterial(grow), 'Fallen')
		];
		this.generations = [new Generation(make), new Generation(make)];
		this.target = this.generations[0];
		// (the stems under the water : drawn apart, the water shows them through itself)
		this.generations.forEach((generation) => generation.layers.forEach((layer, i) => (i === STEMS ? under : this.group).add(layer.mesh)));
		// (the water first, then the fallen leaves, then the plants over them)
		this.generations.forEach((generation) =>
			generation.layers.forEach((layer, i) => {
				layer.mesh.renderOrder = i === FALLEN ? 0.5 : 1;
				if (i === FALLEN) (layer.mesh.material as NodeMaterial).depthWrite = false;
			})
		);
	}

	/** Where the dragonflies may perch : the tips of the tall ones, the flowers, the pads */
	public get perches() {
		return this.generations[this.current].perches;
	}

	public get pads() {
		return this.generations[this.current].pads;
	}

	/**
	 * A new season : its plants grow in, one here, one there, as the last season's wither (the two at once : never a
	 * bare pond between)
	 */
	public setSeason(season: Season, animate = true) {
		const old = this.generations[this.current];
		if (old.season === season) return;
		this.sown = 0;
		const next = this.generations[1 - this.current];
		gsap.killTweensOf(old.growth);
		gsap.killTweensOf(next.growth);
		next.clear();
		this.build(next, season);
		this.current = 1 - this.current;
		this.crowding = true;
		if (!animate || old.season === null) {
			old.clear();
			old.setGrowth(0);
			next.setGrowth(1);
			return;
		}
		gsap.to(old.growth, {
			value: 0,
			duration: 3.2,
			ease: 'sine.inOut',
			onUpdate: () => old.setGrowth(old.growth.value),
			onComplete: () => old.clear()
		});
		next.setGrowth(0);
		gsap.to(next.growth, {
			value: 1,
			duration: 5,
			delay: 0.6,
			ease: 'sine.out',
			onUpdate: () => next.setGrowth(next.growth.value)
		});
	}

	/** As `setSeason(season, false)`, in steps (see `building`) : on a slow machine, short tasks in place of a long one */
	public *sowing(season: Season) {
		const old = this.generations[this.current];
		if (old.season === season) return;
		this.sown = 0;
		const next = this.generations[1 - this.current];
		gsap.killTweensOf(old.growth);
		gsap.killTweensOf(next.growth);
		next.clear();
		yield* this.building(next, season);
		this.current = 1 - this.current;
		this.crowding = true;
		old.clear();
		old.setGrowth(0);
		next.setGrowth(1);
	}

	/** The pond coming to be : its plants not there yet */
	public hold() {
		const generation = this.generations[this.current];
		gsap.killTweensOf(generation.growth);
		generation.setGrowth(0);
	}

	/** Its plants come up, one here, one there : their stems first, then their leaves, their flowers */
	public unfold(delay: number) {
		const generation = this.generations[this.current];
		gsap.killTweensOf(generation.growth);
		gsap.to(generation.growth, {
			value: 1,
			duration: 6,
			delay,
			ease: 'sine.out',
			onUpdate: () => generation.setGrowth(generation.growth.value)
		});
	}

	/** A held click : a plant of the season grows there (none where one already floats) */
	public sprout(season: Season, x: number, z: number, time: number) {
		const generation = this.generations[this.current];
		// (as in the garden : the withering hold their place no more ; so many, the oldest withers sooner)
		const living = generation.sprouts.filter((plant) => plant.dies > time);
		if (living.length >= SPROUT.most) this.wither(generation, living[0], time);
		if (living.some((plant) => Math.hypot(plant.x - x, plant.z - z) < SPROUT.apart)) return false;
		if (generation.pads.some(([px, pz, size]) => Math.hypot(px - x, pz - z) < size * 1.2)) return false;
		this.target = generation;
		// (mostly lilies, the pond kept readable ; every fourth, the next of the season's other plants, in turn : all of them
		// come up, as the lawn's flowers do)
		const [lily, ...others] = sproutsOf(season);
		const n = this.sown++;
		const recipe = n % SPROUT.lilies === SPROUT.lilies - 1 && others.length ? others[Math.floor(n / SPROUT.lilies) % others.length] : lily;
		const room = FOOTPRINTS.get(recipe) ?? 0;
		if (room && this.crowded(x, z, room)) {
			this.sown--;
			return false;
		}
		this.born = Math.max(time, 0.001);
		this.stalks = [];
		seed = (Math.random() * 1e9) | 0;
		// (whole or not at all : a layer full, the plant is taken back, none of its parts left alone on the water)
		const counts = generation.layers.map((layer) => layer.count);
		const laid = [generation.perches.length, generation.pads.length, generation.crowns.length];
		recipe(this, x, z);
		if (room) generation.crowns.push([x, z, room]);
		this.born = 0;
		// (whole or not at all ; and something of it seen, never a stem alone where no leaf found room)
		const bare = generation.layers[0].count === counts[0] && generation.layers[1].count === counts[1];
		if (bare || generation.layers.some((layer) => layer.full)) {
			generation.layers.forEach((layer, i) => layer.rollback(counts[i]));
			generation.perches.length = laid[0];
			generation.pads.length = laid[1];
			generation.crowns.length = laid[2];
			if (bare) this.sown--;
			return false;
		}
		const born = Math.max(time, 0.001);
		const life = SOWN.life[0] + (SOWN.life[1] - SOWN.life[0]) * Math.random();
		const dies = born + life - SOWN.closing;
		generation.sprouts.push({
			x,
			z,
			from: counts,
			to: generation.layers.map((layer) => layer.count),
			dies,
			gone: dies + SOWN.closing,
			pads: generation.pads.slice(laid[1]),
			crowns: generation.crowns.slice(laid[2]),
			perches: generation.perches.slice(laid[0])
		});
		generation.layers.forEach((layer, i) => {
			layer.commit();
			layer.dies(counts[i], layer.count, dies);
		});
		return true;
	}

	/** How many plants the pointer made sprout this season : every fourth one not a lily */
	private sown = 0;

	/** A sprouted plant starts withering at `time` (if not sooner) : its place is free at once */
	private wither(generation: Generation, plant: Sprout, time: number) {
		if (plant.dies > time) {
			plant.dies = time;
			plant.gone = time + SOWN.closing;
			generation.layers.forEach((layer, i) => layer.dies(plant.from[i], plant.to[i], time));
		}
		generation.pads = generation.pads.filter((pad) => !plant.pads.includes(pad));
		generation.crowns = generation.crowns.filter((crown) => !plant.crowns.includes(crown));
		generation.perches = generation.perches.filter((perch) => !plant.perches.includes(perch));
	}

	/** The sprouted plants : those whose life is over wither, those withered away are taken out of the layers */
	private age(time: number) {
		for (const generation of this.generations) {
			for (const plant of [...generation.sprouts]) {
				if (plant.dies <= time && (plant.pads.length || plant.crowns.length || plant.perches.length)) {
					this.wither(generation, plant, time);
					plant.pads = plant.crowns = plant.perches = [];
				}
				if (plant.gone > time) continue;
				const index = generation.sprouts.indexOf(plant);
				generation.layers.forEach((layer, i) => {
					const n = plant.to[i] - plant.from[i];
					layer.cut(plant.from[i], plant.to[i]);
					for (const later of generation.sprouts.slice(index + 1)) {
						later.from[i] -= n;
						later.to[i] -= n;
					}
				});
				generation.sprouts.splice(index, 1);
			}
		}
	}

	/** Lets the sun's pass draw them */
	public castShadows() {
		this.generations.forEach((generation) =>
			generation.layers.forEach((layer, i) => {
				if (i === STEMS) return;
				const material = layer.mesh.material as NodeMaterial & { cut?: () => void };
				this.shadows.cast(layer.mesh, casterMaterial(material.positionNode ?? undefined, material.cut));
			})
		);
	}

	// ---- Building a season's plants ----

	private build(generation: Generation, season: Season) {
		const steps = this.building(generation, season);
		while (!steps.next().done);
	}

	/** Its plants grown, kind after kind, then its fallen leaves laid : a step at each `yield` */
	private *building(generation: Generation, season: Season) {
		seed = { spring: 11, summer: 23, autumn: 37, winter: 53 }[season];
		this.target = generation;
		this.born = 0;
		generation.clear();
		generation.season = season;
		const area = (STRIP.x[1] - STRIP.x[0]) * (STRIP.z[1] - STRIP.z[0]);
		// (each kind where it grows : the floating ones in the deep, the others in the shallows)
		const place = (perSquareMetre: number, deep: boolean, plant: (x: number, z: number) => boolean) => {
			const count = Math.round(area * perSquareMetre);
			let tries = 0;
			let made = 0;
			while (made < count && tries < count * 30) {
				tries++;
				const x = between(STRIP.x[0], STRIP.x[1]);
				const z = between(STRIP.z[0], STRIP.z[1]);
				const depth = depthAt(x, z);
				if (deep ? depth < 0.5 : depth > 0.42) continue;
				// (never in another plant : a clump where pads float, a pad where a clump stands)
				if (!plant(x, z)) continue;
				made++;
			}
		};
		for (const [density, deep, recipe] of SEASON_RECIPES[season]) {
			place(density, deep, (x, z) => {
				const room = FOOTPRINTS.get(recipe) ?? 0;
				if (room && this.crowded(x, z, room)) return false;
				this.plantRandom = random();
				this.stalks = [];
				recipe(this, x, z);
				if (room) this.target.crowns.push([x, z, room]);
				return true;
			});
			yield;
		}
		// (the fallen leaves laid apart from the start : none lies over another or a pad, nothing drifts as it opens)
		for (let i = 0; i < 40; i++) this.part(generation);
		generation.loose.forEach((leaf) => generation.layers[FALLEN].move(leaf.index, leaf.x, leaf.z));
		generation.layers.forEach((layer) => layer.commit());
	}

	// Parts : a leaf (shape : 0 lily pad, 1 lotus, 2 heart, 3 arrow, 4 hyacinth, 5 lance, 6 stone)
	public leaf(x: number, y: number, z: number, yaw: number, size: number, length: number, tilt: number, shape: number, base: [number, number, number], vein: [number, number, number], floating: boolean, cup = 0, loose = false) {
		const pad = floating && shape <= 1;
		const layer = this.target.layers[loose ? FALLEN : 0];
		if (loose && layer.count < FALLEN_MOST) this.target.loose.push({ index: layer.count, x, z, vx: 0, vz: 0, r: Math.max(size, length) * SWEEP.body });
		// (a pad over another lies above it, cup and all : they never cut through each other)
		if (pad) for (const [px, pz, ps, py, pc] of this.target.pads) if (Math.hypot(px - x, pz - z) < (ps + size) * 1.02) y = Math.max(y, py + pc + PAD_STACK);
		layer.push([x, y, z, yaw], [size, length, tilt, random()], [...base, shape + (floating ? 10 : 0)], [...vein, cup], this.birth, this.anchorOf(x, y, z, floating));
		if (!floating && shape <= 1) this.target.crowns.push([x, z, size]);
		if (pad) {
			this.target.pads.push([x, z, size, y, cup]);
			this.stem(x, z, 0.0022, vein, true, true);
		}
	}

	/**
	 * The stalk of this plant a part sits on (the nearest, its spine passing within a few cm) : its foot, its height, how
	 * far up it the part is. None for those afloat or low
	 */
	private anchorOf(x: number, y: number, z: number, floating: boolean): V4 {
		if (floating || y < 0.03) return NO_ANCHOR;
		let best = 0.07;
		let anchor = NO_ANCHOR;
		for (const stalk of this.stalks) {
			for (let t = 0.1; t <= 1.001; t += 0.05) {
				const up = stalk.height * t * (1 - stalk.lean * stalk.lean * 0.35 * t);
				const out = stalk.height * stalk.lean * t * t;
				const distance = Math.hypot(stalk.x + Math.sin(stalk.yaw) * out - x, up - y, stalk.z + Math.cos(stalk.yaw) * out - z);
				if (distance < best) {
					best = distance;
					anchor = [stalk.x, stalk.z, stalk.height, t];
				}
			}
		}
		return anchor;
	}

	/** When a part was born : the time it sprouted, or (grown with the season) minus its plant's random */
	private get birth() {
		return this.born > 0 ? this.born : -(0.001 + this.plantRandom * 0.998);
	}

	/** Its stem, from the bottom up to the water's face (seen through the water) */
	private stem(x: number, z: number, radius: number, color: [number, number, number], floating = false, round = false, yaw = 0) {
		this.target.layers[STEMS].push([x, depthAt(x, z), z, radius], [floating ? 1 : 0, round ? 1 : 0, yaw, random()], [color[0], color[1], color[2], 0], [0, 0, 0, 0], this.birth);
	}

	/** A flower afloat at (x, z), `reach` wide : no other plant's pad is laid through it */
	public bloomed(x: number, z: number, reach: number) {
		this.target.crowns.push([x, z, reach]);
	}

	/** Whether a pad of `size` at (x, z) would lie mostly over others already there (a light overlap is fine) */
	/** Whether (x, z) lies within `margin` of a pad's rim, or inside it */
	public onPad(x: number, z: number, margin = 0) {
		return this.target.pads.some(([px, pz, ps]) => Math.hypot(px - x, pz - z) < ps + margin);
	}

	/** (`ownFrom` : the pads from there on are the plant's own, not counted) */
	public crowded(x: number, z: number, size: number, ownFrom = Infinity) {
		const near = ([px, pz, ps]: number[]) => Math.hypot(px - x, pz - z) < (ps + size) * 0.85;
		return this.target.pads.some((pad, i) => i < ownFrom && near(pad)) || this.target.crowns.some(near);
	}

	/** How many pads are laid so far */
	public get padCount() {
		return this.target.pads.length;
	}

	/** A blade (shape : 0 sword, 1 round stem, 2 grass, 3 stalk) leaning toward `yaw` by `lean` */
	public blade(x: number, z: number, yaw: number, height: number, width: number, lean: number, shape: number, root: [number, number, number], tip: [number, number, number], twist = 0, floating = false) {
		if (!floating) {
			// (under the water it goes on as it comes out of it : a round stem whole, a flat leaf as wide as its base, which
			// narrows into its sheath ; the same width either side of the face)
			this.stem(x, z, Math.max(width * (shape === 1 || shape === 3 ? 0.5 : SHEATH * 0.5), 0.0022), root, false, shape === 1 || shape === 3, yaw);
			this.stalks.push({ x, z, height, lean, yaw });
		}
		this.target.layers[1].push([x, floating ? 0.004 : 0, z, yaw], [height, width, lean, random()], [...root, shape + (floating ? 10 : 0)], [...tip, twist], this.birth);
	}

	/** A petal from a flower's heart, toward `yaw`, raised by `tilt` (shape : 0 pointed, 1 round, 2 fall, 3 broad, 4 feather) */
	public petal(x: number, y: number, z: number, yaw: number, length: number, width: number, tilt: number, shape: number, base: [number, number, number], tip: [number, number, number], curl = 0, floating = false) {
		this.target.layers[2].push([x, y, z, yaw], [length, width, tilt, random()], [...base, shape + (floating ? 10 : 0)], [...tip, curl], this.birth, this.anchorOf(x, y, z, floating));
	}

	/** A small flower or a tuft facing the eye (shape : 0 five petals, 1 plume, 2 disc, 3 six petals) */
	public dot(x: number, y: number, z: number, size: number, shape: number, color: [number, number, number], eye: [number, number, number], floating = false, stretch = 1) {
		this.target.layers[3].push([x, y, z, size], [...color, shape + (floating ? 10 : 0)], [...eye, random()], [stretch, 0, 0, 0], this.birth, this.anchorOf(x, y, z, floating));
	}

	public perch(x: number, y: number, z: number) {
		this.target.perches.push([x, y, z]);
	}

	// ---- Materials ----

	/** Wind on the tall ones : more the higher, each place its own beat */
	/**
	 * Where a part is and how it moves : on a stalk (`anchor`), grown with it and swayed, pushed, rocked as the stalk is
	 * where it sits ; else by itself, where it is
	 */
	private held(centre: Vec3, floating: Float, grow: GrowNode, swayed: boolean) {
		const anchor = attribute('anchor', 'vec4') as Vec4;
		const on = step(0.001, anchor.w);
		const foot = vec2(anchor.x, anchor.y) as Vec2;
		const stalkGrown = this.growOf(grow, 0);
		const height = anchor.z.mul(stalkGrown);
		const bend = anchor.w.mul(anchor.w);
		const root = vec3(foot.x, 0, foot.y);
		const placed = root.add(centre.sub(root).mul(stalkGrown));
		const onStalk = this.sway(foot, placed.y)
			.add(this.push(foot, height, float(0)).mul(bend))
			.add(this.carried(this.ride(foot).slope, height, float(0)).mul(bend));
		const ride = this.ride(centre.xz as Vec2);
		let own = this.push(centre.xz as Vec2, centre.y, floating).add(this.carried(ride.slope, centre.y, floating)) as Vec2;
		if (swayed) own = own.add(this.sway(centre.xz as Vec2, centre.y)) as Vec2;
		return { centre: mix(centre, placed, on) as Vec3, moved: mix(own, onStalk, on) as Vec2, ride };
	}

	private sway(base: Vec2, height: Float) {
		const beat = sin(pu.time.mul(1.1).add(base.x.mul(2.1)).add(base.y.mul(1.7)))
			.mul(0.6)
			.add(sin(pu.time.mul(2.3).add(base.x.mul(5.3))).mul(0.12))
			.add(0.35);
		return pu.windDirection.mul(beat.mul(pu.wind).mul(height.mul(height)).mul(0.08)) as Vec2;
	}

	/**
	 * Pushed by the pointer passing : each mark of its way strikes the plants near it like a spring, which gives way
	 * along the stroke (and a little away from it), swings back past where it stood, and settles. More the higher
	 * (`height`, m) ; the floating ones a little.
	 */
	private push(base: Vec2, height: Float, floating: Float) {
		let total = vec2(0) as Vec2;
		for (let i = 0; i < TRAIL; i++) {
			const mark = pu.trail.element(i) as unknown as Vec4;
			const way = (pu.trailWay.element(i) as unknown as Vec4).xy;
			const age = pu.time.sub(mark.z).max(0);
			const away = base.sub(mark.xy);
			const distance = away.length().max(0.001);
			const near = smoothstep(0.22, 0, distance).pow(1.5);
			// (eased in, slow, a soft swing back : the water's drag, never a jolt ; gone before its slot is taken again)
			const response = float(1)
				.sub(exp(age.mul(-5)))
				.mul(exp(age.mul(-1.3)))
				.mul(sin(age.mul(2.4).add(0.35)))
				.mul(smoothstep(TRAIL_LIFE, TRAIL_LIFE * 0.6, age));
			const toward = way.mul(0.65).add(away.div(distance).mul(0.35));
			total = total.add(toward.mul(near.mul(response).mul(mark.w))) as Vec2;
		}
		// (however hard, it bends so far and no further)
		const bent = total.length();
		const held = total.mul(float(1.1).div(bent.max(1.1)));
		return held.mul(height.min(0.6).mul(0.2).add(floating.mul(0.022))) as Vec2;
	}

	/** On the water : its height and its slope where the part floats */
	private ride(at: Vec2) {
		return {
			height: this.ripples.heightAt(at, true).add(sin(pu.time.mul(0.7).add(at.x.mul(1.3)).add(at.y)).mul(0.0012)) as Float,
			slope: this.ripples.slopeAt(at, true)
		};
	}

	/** The ripples passing : the floating ones carried a little to and fro, the tall ones rocked at their foot */
	private carried(slope: Vec2, height: Float, floating: Float) {
		return slope.mul(floating.mul(-0.03).add(height.min(0.6).mul(-0.2).mul(float(1).sub(floating)))) as Vec2;
	}

	/** How grown a part is : with its season (each its own moment), or since it sprouted */
	/** A stem : a ribbon from the bottom to the face, turned to the eye ; the deeper, the more the water veils it */
	private stemMaterial(grow: GrowNode) {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const a0 = attribute('a0', 'vec4') as Vec4;
		const a1 = attribute('a1', 'vec4') as Vec4;
		const a2 = attribute('a2', 'vec4') as Vec4;
		const side = attribute('side', 'float') as Float;
		const grown = this.growOf(grow, -1);
		// (it rises from the bottom as it grows, and sinks back into it as it withers : the top first, as the plant above)
		const along = (attribute('along', 'float') as Float).mul(grown);
		const depth = a0.y;
		const foot = vec3(a0.x, 0, a0.z);
		const toEye = cameraPosition.sub(foot);
		// (a round stem faces the eye ; a flat leaf's sheath turned as its blade is where it leaves the water)
		const right = normalize(mix(vec3(cos(a1.z), 0, sin(a1.z).negate()), vec3(toEye.z, 0, toEye.x.negate()), a1.y));
		// (swayed a little by the slow water, the more the higher)
		const phase = pu.time.mul(0.55).add(a1.w.mul(6.28));
		// (held at both ends : at the bottom by its root, at the face by the plant it bears, so it meets it there)
		const sway = vec3(sin(phase), 0, cos(phase.mul(0.8))).mul(along.mul(float(1).sub(along)).mul(depth).mul(0.1));
		// (its top goes where the pointer and the ripples take the plant : the pad drifts, the stalk bends)
		const floating = a1.x;
		// (only a pad drifts : a plant standing out of the water keeps its foot where it is, and the stem meets it there)
		const top = this.push(foot.xz as Vec2, float(0.15), floating).add(this.carried(this.ride(foot.xz as Vec2).slope, float(0.15), floating)).mul(floating);
		const bent = vec3(top.x, 0, top.y).mul(along.mul(along));
		material.positionNode = foot
			.add(bent)
			// (narrowing down to its root : never a flat-ended ribbon)
			.add(right.mul(side.mul(a0.w).mul(along.mul(0.65).add(0.35)).mul(step(0.001, grown))))
			// (seen through the face, the bottom looks nearer than it is : a quarter higher)
			.add(vec3(0, depth.negate().mul(float(1).sub(along)).mul(0.75), 0))
			.add(sway);
		const vDepth = varying(depth.mul(float(1).sub(along)));
		// (how high up the water this point is, as it stands now : sinking, what is left of it fades into the silt too)
		const vAlong = varying(along);
		const vSide = varying(side);
		const vColor = varying(a2.xyz);
		const vRound = varying(a1.y);
		material.fragmentNode = Fn(() => {
			const toEyeHere = normalize(cameraPosition.sub(positionWorld));
			const down = max(toEyeHere.y, 0.2);
			const sunY = max(pu.sunDirection.y, 0.2);
			const path = vDepth.div(down).add(vDepth.div(sunY));
			const through = exp(pu.absorb.mul(path).negate());
			// (the water's own colour over it only as it goes down : just under the face, the stem as it is above it)
			const deep = float(1).sub(exp(vDepth.div(down).mul(-1.6))).mul(smoothstep(0, 0.2, vDepth as unknown as Float));
			const round = float(1).sub(vSide.mul(vSide)).mul(0.45).add(0.55);
			// (lit as the part out of the water is where it leaves it, as dark at its foot : one stem across the face)
			const foot = mix(float(BASE_SHADE), float(1), vRound);
			const light = pu.sunColor
				.mul(sunY.mul(0.24))
				.add(pu.skyZenith.mul(0.45).add(pu.skyHorizon.mul(0.45)).add(vec3(0.1, 0.13, 0.2).mul(pu.night)).mul(0.8).mul(foot));
			// (how much of it the water lets through : whole at the face, as the part above it ; lost into the water deeper
			// down, and its root lost in the silt : it fades out near the bottom, never cut off there)
			const seen = exp(vDepth.mul(-1.5))
				.mul(mix(float(0.85), float(1), smoothstep(0.85, 1, vAlong as unknown as Float)))
				.mul(smoothstep(0, 0.45, vAlong as unknown as Float));
			// (the sky the face mirrors over it lightens it : darker here, it reads as the same green as above)
			return vec4(vColor.mul(light).mul(round).mul(through).mul(0.62).add(pu.scatter.mul(deep).mul(2.2)), seen);
		})();
		return material;
	}

	/**
	 * How grown a part is. A plant grows and withers whole, at its own moment (`born` below 0 : minus its own random) :
	 * by `stage`, its stems first (-1), its leaves (0), its flowers last (1) ; they wither the other way round
	 */
	private growOf(grow: GrowNode, stage: number) {
		const born = attribute('born', 'float') as Float;
		// (a sprouted plant's own moment from when it sprouted, the same for all its parts : withering with the season, its
		// flowers go first and its stems last, as the others', never in a jumble)
		const plant = select(born.lessThan(0), born.negate(), fract(born.mul(7.31)));
		// (with the season too, its stems up first, then its leaves, its flowers ; withering, the other way round : the stems
		// sink back last)
		// (its stems overlap its leaves : withering, they sink as the plant goes, never left alone under the water after it)
		const start = plant.mul(0.34).add(stage < 0 ? 0.15 : 0.18 + stage * 0.12);
		const season = smoothstep(start, start.add(stage < 0 ? 0.1 : 0.36), grow);
		// (one motion, never a pause : its stems speed up from the bottom to the face, and the plant comes out of it at that
		// pace, opening in under a second and easing to rest ; its flowers on the way, as its leaves open)
		const delay = stage < 0 ? 0 : SPROUT_STEMS * 0.9 + stage * 0.4;
		const t = saturate(pu.time.sub(born).sub(delay).div(stage < 0 ? SPROUT_STEMS : 0.9));
		const sprouted = stage < 0 ? t.mul(t) : float(1).sub(float(1).sub(t).mul(float(1).sub(t)));
		// (its life over, it withers the other way round, in one motion : its flowers, its leaves, its stems sinking last,
		// all gone within the closing)
		const dies = attribute('dies', 'float') as Float;
		const after = saturate(pu.time.sub(dies).sub(stage < 0 ? 1.2 : stage === 0 ? 0.5 : 0).div(stage < 0 ? 0.8 : 0.9));
		const kept = float(1).sub(after.mul(after).mul(float(3).sub(after.mul(2))));
		return season.mul(select(born.greaterThan(0), sprouted.mul(kept), float(1))) as Float;
	}

	/** Lit like a leaf : the sun through the trees and past the other plants, the sky, the light through it, a gloss, the fireflies */
	private light(albedo: Vec3, normal: Vec3, world: Vec3, through: Float, gloss: Float, open: Float = float(1)) {
		const toEye = normalize(cameraPosition.sub(world));
		const n = select(dot(normal, toEye).lessThan(0), normal.negate(), normal) as unknown as Vec3;
		const sun = pu.sunDirection;
		const lifted = world.xz.add(sun.xz.div(max(sun.y, 0.25)).mul(world.y));
		// (kept off its own shade over a flower's height : the petals bobbing on the water never swim with their own shadow's
		// grain)
		const sunlit = shadeAt(this.maps, lifted as Vec2).mul(sunlightAt(world, 0.012, 0.022));
		const lit = pu.sunColor.mul(saturate(dot(n, sun)).mul(sunlit).mul(0.3));
		// (by night, as in the garden's dusk : the moonlit sky still shows the green of the leaves)
		const sky = pu.skyZenith.mul(0.45).add(pu.skyHorizon.mul(0.45)).add(vec3(0.1, 0.13, 0.2).mul(pu.night)).mul(n.y.mul(0.35).add(0.65)).mul(open);
		const behind = pu.sunColor.mul(saturate(dot(n.negate(), sun)).mul(through).mul(sunlit).mul(0.3));
		const shine = pow(saturate(dot(reflect(toEye.negate(), n), sun)), 140).mul(gloss).mul(sunlit).mul(pu.sunColor).mul(0.4);
		return albedo.mul(lit.add(sky).add(behind).add(glowsAt(world))).add(shine) as Vec3;
	}

	private leafMaterial(grow: GrowNode) {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const angle = attribute('angle', 'float') as Float;
		const ring = attribute('ring', 'float') as Float;
		const a0 = attribute('a0', 'vec4');
		const a1 = attribute('a1', 'vec4');
		const a2 = attribute('a2', 'vec4');
		const a3 = attribute('a3', 'vec4');
		const shape = mod(a2.w, 10);
		const floating = step(9.5, a2.w);
		const is = (id: number) => step(abs(shape.sub(id)), 0.5);

		// Its outline : how far out along `angle` (0 ahead, toward its tip)
		const c = cos(angle);
		// (`away` : how far from its tip, 0..π ; the lily pad's slit there, the heart's and the arrow's base behind)
		const away = abs(mod(angle.add(Math.PI), Math.PI * 2).sub(Math.PI));
		const lily = smoothstep(0.08, 0.2, away);
		const behindCut = smoothstep(0.12, 0.3, abs(away.sub(Math.PI)));
		const heart = float(0.62).add(c.mul(0.38)).mul(behindCut).add(pow(max(c, 0), 8).mul(0.15));
		const arrow = float(0.2)
			.add(pow(max(c, 0), 3).mul(0.8))
			.add(pow(max(cos(away.sub(Math.PI - 0.45)), 0), 20).mul(0.7));
		const hyacinth = float(0.55).add(c.mul(0.45)).mul(float(1).sub(pow(max(c.negate(), 0), 2).mul(0.6)));
		const lance = pow(max(c, 0.0), 0.7).mul(0.95).add(0.06);
		const wavy = float(1).add(sin(angle.mul(9).add(a1.w.mul(20))).mul(0.03));
		const stoneOutline = float(1).add(sin(angle.mul(2).add(a1.w.mul(9))).mul(0.1)).add(sin(angle.mul(5).add(a1.w.mul(4))).mul(0.04));
		const outline = is(0)
			.mul(lily.mul(wavy))
			.add(is(1).mul(wavy))
			.add(is(2).mul(heart))
			.add(is(3).mul(arrow))
			.add(is(4).mul(hyacinth))
			.add(is(5).mul(lance))
			.add(is(6).mul(stoneOutline));
		const local = vec2(sin(angle), c).mul(ring.mul(outline));
		const grown = this.growOf(grow, 0);
		const size = vec2(a1.x, a1.y).mul(grown);

		const yaw = a0.w;
		const tilt = a1.z;
		const forward = vec3(sin(yaw).mul(cos(tilt)), sin(tilt), cos(yaw).mul(cos(tilt)));
		const right = vec3(cos(yaw), 0, sin(yaw).negate());
		const up = cross(right, forward).negate();
		// (cupped : its rim rises ; the lotus dished, the stone a dome)
		const dome = float(1).sub(pow(ring, 2.4)).mul(0.55).mul(a1.x);
		const rise = ring.mul(ring).mul(a3.w).add(is(6).mul(dome));
		const holding = this.held(vec3(a0.x, a0.y, a0.z) as Vec3, floating, grow, false);
		const centre = holding.centre.toVar();
		const offset = right.mul(local.x.mul(size.x)).add(forward.mul(local.y.mul(size.y))).add(up.mul(rise.mul(grown)));
		const stone = is(6);
		const pushed = holding.moved.mul(float(1).sub(stone));
		// (afloat, each point rides the water under it : two pads overlapping bend alike, the one above stays above)
		// (never under the water's face : it lies flat, only its light ripples ; never below where it was laid either, or
		// two lying one over the other would sink to the same height in a trough and cut through each other)
		const bob = this.ride(centre.xz.add(offset.xz).add(pushed) as Vec2)
			.height.max(0)
			.mul(floating);
		const world = centre.add(offset).add(vec3(pushed.x, bob, pushed.y));
		material.positionNode = world;
		const vLocal = varying(local);
		const vRing = varying(ring);
		const vAngle = varying(angle);
		const domeNormal = normalize(vec3(local.x.mul(stone).mul(1.4), 1, local.y.mul(stone).mul(1.4)));
		const vNormal = varying(normalize(mix(up.add(right.mul(local.x.mul(a3.w).mul(-2))).add(forward.mul(local.y.mul(a3.w).mul(-2))), domeNormal, stone)));

		material.fragmentNode = Fn(() => {
			const p = vLocal as unknown as Vec2;
			const r = vRing as unknown as Float;
			const base = vec3(a2.x, a2.y, a2.z);
			const vein = vec3(a3.x, a3.y, a3.z);
			// Its veins from the heart, its rim, the blotches of age
			const veins = smoothstep(0.85, 1, abs(sin((vAngle as unknown as Float).mul(12)))).mul(smoothstep(0.1, 0.4, r)).mul(0.5);
			const mid = smoothstep(0.03, 0.0, abs(p.x)).mul(step(0, p.y)).mul(0.6);
			const rim = smoothstep(0.82, 1, r);
			const blotch = smoothstep(0.6, 0.8, texture(this.maps.noise, p.mul(2.6).add(a1.w.mul(7))).r);
			let color = mix(base, vein, veins.mul(0.35).add(mid.mul(0.4)).add(rim.mul(0.3)).add(blotch.mul(0.3)).min(1)) as Vec3;
			// (a stone : grey, mottled, a few pale lichens, dark and mossy where the water wets it ; snow on its top)
			const stone = is(6);
			const grain = texture(this.maps.noise, p.mul(3.1).add(a1.w.mul(3))).r;
			const fine = texture(this.maps.noise, p.mul(11).add(a1.w)).b;
			let rock = base.mul(grain.mul(0.35).add(0.8)).mul(fine.mul(0.16).add(0.92)) as Vec3;
			const lichen = smoothstep(0.7, 0.78, texture(this.maps.noise, p.mul(5.3).add(a1.w.mul(5))).g);
			rock = mix(rock, vec3(0.58, 0.6, 0.5), lichen.mul(0.5)) as Vec3;
			const wet = smoothstep(0.7, 0.98, r.add(fine.mul(0.08)));
			rock = mix(rock, vein.mul(0.6), wet.mul(0.7)) as Vec3;
			color = mix(color, rock, stone) as Vec3;
			const capped = smoothstep(0.68, 0.48, r.add(grain.sub(0.5).mul(0.25))).mul(pu.snow).mul(stone);
			color = mix(color, vec3(0.9, 0.93, 0.98), capped) as Vec3;
			const gloss = mix(float(0.22), wet.mul(0.4).add(0.02), stone);
			const lit = this.light(color, normalize(vNormal as unknown as Vec3), positionWorld as unknown as Vec3, float(0.25).mul(float(1).sub(stone)), gloss);
			return vec4(grade(lit), 1);
		})();
		return material;
	}

	private bladeMaterial(grow: GrowNode) {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const along = attribute('along', 'float') as Float;
		const side = attribute('side', 'float') as Float;
		const a0 = attribute('a0', 'vec4');
		const a1 = attribute('a1', 'vec4');
		const a2 = attribute('a2', 'vec4');
		const a3 = attribute('a3', 'vec4');
		const shape = mod(a2.w, 10);
		const floating = step(9.5, a2.w);
		const is = (id: number) => step(abs(shape.sub(id)), 0.5);
		const grown = this.growOf(grow, 0);
		const height = a1.x.mul(grown);
		const lean = a1.z;
		const yaw = a0.w;
		const base = vec3(a0.x, a0.y, a0.z);
		const toward = vec2(sin(yaw), cos(yaw));
		const t = along;
		const y = height.mul(t).mul(float(1).sub(lean.mul(lean).mul(0.35).mul(t)));
		const out = toward.mul(height.mul(lean).mul(t.mul(t)));
		const ride = this.ride(base.xz as Vec2);
		const bend = t.mul(t);
		const swayed = this.sway(base.xz as Vec2, y)
			.add(this.push(base.xz as Vec2, height, floating).mul(bend))
			.add(this.carried(ride.slope, height, floating).mul(bend));
		const spine = vec3(base.x.add(out.x).add(swayed.x), base.y.add(y).add(ride.height.mul(floating)), base.z.add(out.y).add(swayed.y));
		// Its width along it : a sword's, a stem's, a blade of grass'
		// (out of the water a sword leaf starts as wide as its sheath under it, never from a point)
		const sword = float(1).sub(pow(t, 3)).mul(mix(float(SHEATH), float(1), min(t.mul(10), 1)));
		const stem = float(1).sub(t.mul(0.35));
		const grass = pow(float(1).sub(t), 0.8);
		// (thin while it is short : coming up or going back into the water, never a stub as wide as the grown blade)
		const width = a1.y.mul(is(0).mul(sword).add(is(1).add(is(3)).mul(stem)).add(is(2).mul(grass))).mul(smoothstep(0, 0.6, grown));
		// (flat ones turn about their spine ; round stems always face the eye)
		const twist = yaw.add(a3.w.mul(t)).add(1.5708);
		const flatSide = vec3(sin(twist), 0, cos(twist));
		const tangent = normalize(vec3(toward.x.mul(lean).mul(t.mul(2)), float(1), toward.y.mul(lean).mul(t.mul(2))));
		const toEye = normalize(cameraPosition.sub(spine));
		const roundSide = normalize(cross(tangent, toEye));
		const across = mix(flatSide, roundSide, is(1).add(is(3)));
		const world = spine.add(across.mul(width.mul(side).mul(0.5)));
		material.positionNode = world;
		const vT = varying(t);
		const vSide = varying(side);
		const vNormal = varying(normalize(cross(across, tangent)));

		material.fragmentNode = Fn(() => {
			const tt = vT as unknown as Float;
			const root = vec3(a2.x, a2.y, a2.z);
			const tip = vec3(a3.x, a3.y, a3.z);
			let color = mix(root, tip, smoothstep(0, 1, tt)) as Vec3;
			// (fine streaks along it, a darker midrib on the flat ones)
			const streak = sin((vSide as unknown as Float).mul(9).add(a1.w.mul(40)).add(tt.mul(3))).mul(0.06).add(1);
			color = color.mul(streak).mul(mix(float(1), float(0.85), smoothstep(0.25, 0, abs(vSide as unknown as Float)).mul(is(0).add(is(2))))) as Vec3;
			// (round stems shaded round)
			color = color.mul(mix(float(1), float(1).sub(abs(vSide as unknown as Float)).mul(0.5).add(0.6), is(1).add(is(3)))) as Vec3;
			// (darker down in the clump : less sky reaches there)
			// (a round stem standing alone not so : where it leaves the water, as dark as it is just under it)
			const open = mix(mix(float(BASE_SHADE), float(1), smoothstep(0, 0.6, tt)), float(1), is(1).add(is(3)).mul(smoothstep(0, 0.3, tt).mul(0.5).add(0.5)));
			const lit = this.light(color, normalize(vNormal as unknown as Vec3), positionWorld as unknown as Vec3, float(0.45), float(0.12), open);
			return vec4(grade(lit), 1);
		})();
		return material;
	}

	private petalMaterial(grow: GrowNode) {
		const material = new NodeMaterial() as NodeMaterial & { cut?: () => void };
		material.side = DoubleSide;
		const across = attribute('across', 'float') as Float;
		const along = attribute('along', 'float') as Float;
		const a0 = attribute('a0', 'vec4');
		const a1 = attribute('a1', 'vec4');
		const a2 = attribute('a2', 'vec4');
		const a3 = attribute('a3', 'vec4');
		const shape = mod(a2.w, 10);
		const floating = step(9.5, a2.w);
		const is = (id: number) => step(abs(shape.sub(id)), 0.5);
		const grown = this.growOf(grow, 1);
		const length = a1.x.mul(grown);
		const yaw = a0.w;
		const v = along;
		// Its width along it
		const pointed = pow(sin(v.mul(Math.PI)), 0.75).mul(float(1).sub(pow(v, 4).mul(0.3)));
		const round = pow(sin(v.mul(Math.PI * 0.82).add(0.15)), 0.45);
		const fall = smoothstep(0.1, 0.45, v).mul(0.8).add(0.2).mul(pow(sin(v.mul(Math.PI)), 0.5));
		const broad = pow(sin(v.mul(Math.PI * 0.9).add(0.1)), 0.55);
		const feather = pow(sin(v.mul(Math.PI)), 0.6).mul(float(1).sub(v.mul(0.25)));
		const profile = is(0).mul(pointed).add(is(1).mul(round)).add(is(2).mul(fall)).add(is(3).mul(broad)).add(is(4).mul(feather));
		const width = a1.y.mul(grown).mul(profile);
		// Raised by `tilt`, curling by a3.w along it
		const rise = a1.z.add(a3.w.mul(v));
		const outward = vec2(sin(yaw), cos(yaw));
		const reach = length.mul(v);
		const lift = rise.mul(0.5).add(a1.z.mul(0.5));
		const holding = this.held(vec3(a0.x, a0.y, a0.z) as Vec3, floating, grow, true);
		const centre = holding.centre;
		const ride = holding.ride;
		const pushed = holding.moved;
		const spine = centre.add(vec3(outward.x.mul(reach.mul(cos(lift))).add(pushed.x), reach.mul(sin(lift)).add(ride.height.mul(floating)), outward.y.mul(reach.mul(cos(lift))).add(pushed.y)));
		const side = vec3(cos(yaw), 0, sin(yaw).negate());
		const dir = vec3(outward.x.mul(cos(rise)), sin(rise), outward.y.mul(cos(rise)));
		const normal = normalize(cross(side, dir)).negate();
		// (cupped : the edges rise)
		const world = spine.add(side.mul(across.mul(width).mul(0.5))).add(normal.mul(across.mul(across).mul(width).mul(0.18)));
		material.positionNode = world;
		const vV = varying(v);
		const vU = varying(across);
		const vNormal = varying(normal);
		// (a feather's edge : barbs, the light through them)
		const barbs = () => {
			const uu = vU as unknown as Float;
			const vv = vV as unknown as Float;
			const fringe = abs(sin(vv.mul(70).add(abs(uu).mul(5)).add(a1.w.mul(30)))).mul(0.45).add(0.5);
			If(is(4).greaterThan(0.5).and(abs(uu).greaterThan(fringe)), () => {
				Discard();
			});
		};
		material.cut = barbs;

		material.fragmentNode = Fn(() => {
			barbs();
			const vv = vV as unknown as Float;
			const uu = vU as unknown as Float;
			const base = vec3(a2.x, a2.y, a2.z);
			const tip = vec3(a3.x, a3.y, a3.z);
			let color = mix(base, tip, smoothstep(0.1, 0.9, vv)) as Vec3;
			// (fine veins along it ; the iris' fall its dark veined throat)
			const veins = smoothstep(0.7, 1, abs(sin(uu.mul(7)))).mul(0.08).mul(float(1).sub(is(4)));
			color = color.mul(float(1).sub(veins)) as Vec3;
			color = mix(color, vec3(0.35, 0.2, 0.08), is(2).mul(smoothstep(0.55, 0.2, vv)).mul(smoothstep(0.6, 0.9, abs(sin(uu.mul(10))))).mul(0.7)) as Vec3;
			const lit = this.light(color, normalize(vNormal as unknown as Vec3), positionWorld as unknown as Vec3, mix(float(0.7), float(1.2), is(4)), mix(float(0.15), float(0.3), is(4)));
			return vec4(grade(lit), 1);
		})();
		return material;
	}

	private dotMaterial(grow: GrowNode) {
		const material = new NodeMaterial() as NodeMaterial & { cut?: () => void };
		material.side = DoubleSide;
		const corner = vec2(attribute('cornerX', 'float'), attribute('cornerY', 'float'));
		const a0 = attribute('a0', 'vec4');
		const a1 = attribute('a1', 'vec4');
		const a2 = attribute('a2', 'vec4');
		const a3 = attribute('a3', 'vec4');
		const shape = mod(a1.w, 10);
		const floating = step(9.5, a1.w);
		const is = (id: number) => step(abs(shape.sub(id)), 0.5);
		const grown = this.growOf(grow, 1);
		const holding = this.held(vec3(a0.x, a0.y, a0.z) as Vec3, floating, grow, true);
		const centre = holding.centre;
		const ride = holding.ride;
		const swayed = holding.moved;
		const at = centre.add(vec3(swayed.x, ride.height.mul(floating), swayed.y));
		// (facing the eye ; the plumes stand up the screen)
		const toEye = normalize(cameraPosition.sub(at));
		const right = normalize(cross(vec3(0, 1, 0), toEye));
		const up = cross(toEye, right);
		const size = a0.w.mul(grown);
		const world = at.add(right.mul(corner.x.mul(size))).add(up.mul(corner.y.mul(size).mul(a3.x)));
		material.positionNode = world;
		const vCorner = varying(corner);
		const inside = () => {
			const p = vCorner as unknown as Vec2;
			const r = p.length();
			const angle = atan(p.x, p.y).add(a2.w.mul(6.283));
			const five = float(0.55).add(pow(abs(cos(angle.mul(2.5))), 0.6).mul(0.45));
			const six = float(0.5).add(pow(abs(cos(angle.mul(3))), 0.8).mul(0.5));
			const reach = is(0).mul(five).add(is(3).mul(six)).add(is(2)).add(is(1).mul(float(0.85).add(sin(p.y.mul(9).add(a2.w.mul(30))).mul(0.12))));
			return smoothstep(reach, reach.sub(0.08), r);
		};
		material.cut = () => {
			If(inside().lessThan(0.5), () => {
				Discard();
			});
		};

		material.fragmentNode = Fn(() => {
			const p = vCorner as unknown as Vec2;
			const r = p.length();
			const color = vec3(a1.x, a1.y, a1.z);
			const eye = vec3(a2.x, a2.y, a2.z);
			const centreSize = mix(float(0.28), float(0), is(1));
			let albedo = mix(color, eye, smoothstep(centreSize, centreSize.sub(0.08), r).mul(float(1).sub(is(2)))) as Vec3;
			// (the plumes soft and paler at their edge)
			albedo = mix(albedo, albedo.mul(1.25), is(1).mul(smoothstep(0.4, 0.9, r))) as Vec3;
			inside().lessThan(0.5).discard();
			const lit = this.light(albedo, vec3(0, 1, 0), positionWorld as unknown as Vec3, float(0.6), float(0.05));
			return vec4(grade(lit), 1);
		})();
		return material;
	}

	/**
	 * The pointer passing from (x0, z0) to (x1, z1) at `speed` (m/s) : the fallen leaves near its way are sent along it
	 * (and a little aside), the faster the farther ; as on the lawn, they stay where they come to rest
	 */
	public sweep(x0: number, z0: number, x1: number, z1: number, speed: number) {
		const dx = x1 - x0;
		const dz = z1 - z0;
		const length = Math.hypot(dx, dz);
		if (length < 1e-5) return;
		const [wx, wz] = [dx / length, dz / length];
		const push = Math.min(speed * 0.7, SWEEP.fastest);
		for (const leaf of this.generations[this.current].loose) {
			const t = MathUtils.clamp(((leaf.x - x0) * dx + (leaf.z - z0) * dz) / (length * length), 0, 1);
			const ax = leaf.x - (x0 + dx * t);
			const az = leaf.z - (z0 + dz * t);
			const away = Math.hypot(ax, az);
			const near = 1 - away / (SWEEP.reach + leaf.r);
			if (near <= 0) continue;
			const [sx, sz] = away > 1e-5 ? [ax / away, az / away] : [0, 0];
			const kick = push * Math.min(1, near * 1.6);
			// (eased toward the pointer's pace, never set to it at once : the water holds it back, it sets off smoothly ; a
			// leaf already gliding faster keeps its pace)
			const vx = (wx * 0.75 + sx * 0.4) * kick;
			const vz = (wz * 0.75 + sz * 0.4) * kick;
			if (Math.hypot(vx, vz) > Math.hypot(leaf.vx, leaf.vz)) {
				leaf.vx += (vx - leaf.vx) * SWEEP.ease;
				leaf.vz += (vz - leaf.vz) * SWEEP.ease;
			}
		}
	}

	public update(delta: number, time: number) {
		this.age(time);
		const generation = this.generations[this.current];
		if (!generation.loose.length) return;
		const drag = Math.exp(-delta * SWEEP.drag);
		const dt = Math.min(delta, 1 / 30);
		const moving = generation.loose.some((leaf) => leaf.vx !== 0 || leaf.vz !== 0);
		if (!moving && !this.crowding) return;
		for (const leaf of generation.loose) {
			leaf.x += leaf.vx * dt;
			leaf.z += leaf.vz * dt;
			leaf.vx *= drag;
			leaf.vz *= drag;
			if (Math.hypot(leaf.vx, leaf.vz) < 0.002) leaf.vx = leaf.vz = 0;
		}
		this.crowding = this.part(generation);
		generation.loose.forEach((leaf) => generation.layers[FALLEN].move(leaf.index, leaf.x, leaf.z));
		generation.layers[FALLEN].flush();
	}

	/** Whether some fallen leaves still lie over one another, after they were moved apart a little */
	private crowding = true;

	/** The fallen leaves moved apart a step, off one another (under the plants they glide on, as the skaters) */
	private part(generation: Generation) {
		const loose = generation.loose;
		let crowded = false;
		for (let i = 0; i < loose.length; i++) {
			const a = loose[i];
			for (let j = i + 1; j < loose.length; j++) {
				const b = loose[j];
				const dx = b.x - a.x;
				const dz = b.z - a.z;
				const reach = a.r + b.r;
				if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue;
				const d = Math.hypot(dx, dz);
				if (d >= reach) continue;
				crowded = true;
				const [nx, nz] = d > 1e-5 ? [dx / d, dz / d] : [1, 0];
				const overlap = (reach - d) * 0.5;
				a.x -= nx * overlap;
				a.z -= nz * overlap;
				b.x += nx * overlap;
				b.z += nz * overlap;
				// (one bumping another hands it some of its glide)
				const along = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
				if (along > 0) {
					a.vx -= nx * along * 0.5;
					a.vz -= nz * along * 0.5;
					b.vx += nx * along * 0.5;
					b.vz += nz * along * 0.5;
				}
			}
		}
		return crowded;
	}

	public dispose() {
		this.generations.forEach((generation) => {
			gsap.killTweensOf(generation.growth);
			generation.layers.forEach((layer) => layer.dispose());
		});
	}
}

// ---- The species ----

type Recipe = (flora: Flora, x: number, z: number) => void;

const GREEN = {
	pad: '#3d6a2a',
	padVein: '#26451b',
	young: '#4c6a2a',
	youngVein: '#5e4126'
};

/** A water lily : pads around a point, flowers among them */
const lily =
	(options: { pads: [number, number]; size: [number, number]; flowers: [number, number]; colors: string[]; base: string; vein: string; bronze?: number }): Recipe =>
	(flora, x, z) => {
		const count = Math.round(between(...options.pads));
		const reach = Math.sqrt(count) * 0.13;
		const laid: [number, number, number][] = [];
		const ownFrom = flora.padCount;
		for (let i = 0, tries = 0; i < count && tries < count * 8; tries++) {
			const a = random() * Math.PI * 2;
			const d = Math.sqrt(random()) * reach;
			const px = x + Math.sin(a) * d;
			const pz = z + Math.cos(a) * d;
			const size = between(...options.size);
			// (they touch, they barely overlap)
			if (laid.some(([lx, lz, ls]) => Math.hypot(lx - px, lz - pz) < (ls + size) * 0.92) || flora.crowded(px, pz, size)) continue;
			laid.push([px, pz, size]);
			i++;
			const turned = (options.bronze ?? 0) > random();
			flora.leaf(px, 0.003, pz, random() * Math.PI * 2, size, size, 0, 0, rgb(turned ? pick(['#6b5a2a', '#74572a', '#5f5a2c']) : options.base, 0.25), rgb(turned ? '#4a2a16' : options.vein, 0.2), true, 0.006);
		}
		// (no more flowers than pads laid : where there was no room for a pad, none blooms either)
		const flowers = Math.min(Math.round(between(...options.flowers)), Math.ceil(laid.length / 2));
		// (each against a pad of its own, half over its rim : never alone on the open water)
		const bloomed: [number, number][] = [];
		for (let f = 0, tries = 0; f < flowers && tries < flowers * 8; tries++) {
			const own = laid[Math.floor(random() * laid.length)];
			const [px, pz, size] = own;
			const a = random() * Math.PI * 2;
			const d = size * between(0.55, 0.75);
			const fx = px + Math.sin(a) * d;
			const fz = pz + Math.cos(a) * d;
			if (bloomed.some(([bx, bz]) => Math.hypot(bx - fx, bz - fz) < 0.09)) continue;
			// (against its own pad only : never lying in another one, nor in another plant's)
			const reachOf = 0.06;
			if (laid.some((pad) => pad !== own && Math.hypot(pad[0] - fx, pad[1] - fz) < pad[2] + reachOf) || flora.crowded(fx, fz, reachOf * 0.5, ownFrom)) continue;
			bloomed.push([fx, fz]);
			f++;
			const color = pick(options.colors);
			const scale = between(0.75, 1.1);
			flora.bloomed(fx, fz, 0.1 * scale);
			const turn = random() * Math.PI;
			// (three rings of pointed petals, the inner ones raised, around a golden heart)
			[
				[8, 0.075, 0.25, '#e9e4d6'],
				[8, 0.068, 0.6, color],
				[7, 0.055, 0.95, color]
			].forEach(([n, length, tilt, base], ring) => {
				for (let k = 0; k < (n as number); k++) {
					const yaw = turn + (k / (n as number)) * Math.PI * 2 + ring * 0.35;
					// (each a hair above the one before : where they overlap at the heart, never two at the same depth)
					flora.petal(fx, 0.014 + ring * 0.004 + k * 0.0004, fz, yaw, (length as number) * scale, 0.032 * scale, tilt as number, 0, rgb(base as string, 0.08), rgb(color, 0.05), 0.15, true);
				}
			});
			for (let k = 0; k < 10; k++) {
				const yaw = (k / 10) * Math.PI * 2;
				flora.petal(fx, 0.018, fz, yaw, 0.022 * scale, 0.007 * scale, 1.2, 1, rgb('#e0a21c'), rgb('#f2cf4a'), 0, true);
			}
			flora.dot(fx, 0.024, fz, 0.012 * scale, 2, rgb('#d9b23a'), rgb('#d9b23a'), true);
			flora.perch(fx, 0.041, fz);
		}
	};

const iris: Recipe = (flora, x, z) => {
	const leaves = Math.round(between(7, 14));
	for (let i = 0; i < leaves; i++) {
		const a = random() * Math.PI * 2;
		const px = x + Math.sin(a) * between(0, 0.07);
		const pz = z + Math.cos(a) * between(0, 0.07);
		flora.blade(px, pz, a, between(0.35, 0.62), between(0.018, 0.026), between(0.05, 0.3), 0, rgb('#3f5f2a', 0.2), rgb('#6f9a48', 0.2), between(-0.4, 0.4));
	}
	const flowers = Math.round(between(1, 3));
	for (let f = 0; f < flowers; f++) {
		const a = random() * Math.PI * 2;
		const fx = x + Math.sin(a) * 0.05;
		const fz = z + Math.cos(a) * 0.05;
		const h = between(0.45, 0.68);
		flora.blade(fx, fz, a, h, 0.006, 0.08, 1, rgb('#466a2e'), rgb('#5c8a3c'));
		const top = h * 0.98;
		const cx = fx + Math.sin(a) * h * 0.08;
		const cz = fz + Math.cos(a) * h * 0.08;
		const turn = random() * Math.PI;
		for (let k = 0; k < 3; k++) {
			const yaw = turn + (k / 3) * Math.PI * 2;
			flora.petal(cx, top, cz, yaw, 0.06, 0.04, 0.5, 2, rgb('#e9b419'), rgb('#f4cf2a'), -1.6);
			flora.petal(cx, top + 0.01, cz, yaw + Math.PI / 3, 0.04, 0.016, 1.3, 0, rgb('#e2ad1a'), rgb('#f0c83a'), 0.2);
		}
		flora.perch(cx, top + 0.03, cz);
	}
};

const forgetMeNot: Recipe = (flora, x, z) => {
	const stems = Math.round(between(8, 18));
	for (let i = 0; i < stems; i++) {
		const a = random() * Math.PI * 2;
		const d = Math.sqrt(random()) * 0.14;
		const px = x + Math.sin(a) * d;
		const pz = z + Math.cos(a) * d;
		const h = between(0.08, 0.2);
		flora.blade(px, pz, a, h, 0.004, 0.25, 1, rgb('#4a6a2c'), rgb('#6a8c3c'));
		flora.leaf(px + Math.sin(a) * 0.02, h * 0.4, pz + Math.cos(a) * 0.02, a, 0.016, 0.04, 0.35, 5, rgb('#4f7a2e', 0.2), rgb('#3a5a22'), false, 0.01);
		const tipX = px + Math.sin(a) * h * 0.25;
		const tipZ = pz + Math.cos(a) * h * 0.25;
		const blooms = Math.round(between(3, 7));
		for (let k = 0; k < blooms; k++) {
			const b = random() * Math.PI * 2;
			flora.dot(tipX + Math.sin(b) * 0.014, h + between(-0.01, 0.015), tipZ + Math.cos(b) * 0.014, between(0.006, 0.009), 0, rgb('#7fb2ea', 0.15), rgb('#f1d34a'));
		}
	}
};

const marigold: Recipe = (flora, x, z) => {
	const leaves = Math.round(between(5, 9));
	for (let i = 0; i < leaves; i++) {
		const a = random() * Math.PI * 2;
		const h = between(0.06, 0.18);
		const reach = between(0.03, 0.08);
		const px = x + Math.sin(a) * reach;
		const pz = z + Math.cos(a) * reach;
		flora.blade(x, z, a, h, 0.006, 0.4, 3, rgb('#4a6a2a'), rgb('#5d7f33'));
		flora.leaf(px, h, pz, a, between(0.045, 0.065), between(0.045, 0.06), between(0.1, 0.45), 2, rgb('#3f6a24', 0.2), rgb('#2c4c18'), false, 0.01);
	}
	const flowers = Math.round(between(3, 6));
	for (let f = 0; f < flowers; f++) {
		const a = random() * Math.PI * 2;
		const h = between(0.15, 0.26);
		const fx = x + Math.sin(a) * between(0.03, 0.08);
		const fz = z + Math.cos(a) * between(0.03, 0.08);
		flora.blade(x, z, a, h, 0.005, 0.25, 3, rgb('#4a6a2a'), rgb('#5d7f33'));
		const turn = random() * Math.PI;
		for (let k = 0; k < 5; k++) flora.petal(fx, h, fz, turn + (k / 5) * Math.PI * 2, 0.022, 0.02, 0.85, 1, rgb('#f2b80c'), rgb('#fbd52a'), 0.2);
		flora.dot(fx, h + 0.006, fz, 0.007, 2, rgb('#e09a10'), rgb('#e09a10'));
		if (f === 0) flora.perch(fx, h + 0.015, fz);
	}
};

const lotus: Recipe = (flora, x, z) => {
	// (its flowers' stalks first, out of the open water : its leaves afloat then keep off them, never pierced)
	const stalks: [number, number, number][] = [];
	const flowers = Math.round(between(1, 3));
	for (let tries = 0; stalks.length < flowers && tries < flowers * 16; tries++) {
		const a = random() * Math.PI * 2;
		const fx = x + Math.sin(a) * between(0.03, 0.2);
		const fz = z + Math.cos(a) * between(0.03, 0.2);
		if (flora.onPad(fx, fz, 0.02) || stalks.some(([sx, sz]) => Math.hypot(sx - fx, sz - fz) < 0.12)) continue;
		stalks.push([fx, fz, a]);
	}
	const leaves = Math.round(between(4, 9));
	for (let i = 0, tries = 0; i < leaves && tries < leaves * 6; tries++) {
		const a = random() * Math.PI * 2;
		const d = Math.sqrt(random()) * 0.38;
		const px = x + Math.sin(a) * d;
		const pz = z + Math.cos(a) * d;
		const raised = random() < 0.7;
		const h = raised ? between(0.18, 0.5) : 0.004;
		const size = between(0.13, 0.22);
		// (side by side, a little over one another at most : never a pile)
		if (flora.crowded(px, pz, size * 0.75)) continue;
		if (!raised && stalks.some(([sx, sz]) => Math.hypot(sx - px, sz - pz) < size + 0.02)) continue;
		i++;
		if (raised) flora.blade(px, pz, a, h, 0.008, between(0, 0.15), 1, rgb('#5a7a34'), rgb('#6f8f40'));
		flora.leaf(px, h, pz, random() * Math.PI * 2, size, size, raised ? between(-0.15, 0.15) : 0, 1, rgb('#567f3a', 0.15), rgb('#8aa65a'), !raised, raised ? 0.06 : 0.02);
		if (raised) flora.perch(px, h + 0.02, pz);
	}
	for (const [fx, fz, a] of stalks) {
		const h = between(0.45, 0.7);
		flora.blade(fx, fz, a, h, 0.009, 0.05, 1, rgb('#5a7a34'), rgb('#6f8f40'));
		const turn = random() * Math.PI;
		[
			[9, 0.1, 0.45],
			[7, 0.085, 0.9],
			[5, 0.07, 1.25]
		].forEach(([n, length, tilt], ring) => {
			for (let k = 0; k < n; k++) {
				const yaw = turn + (k / n) * Math.PI * 2 + ring * 0.4;
				flora.petal(fx, h, fz, yaw, length, 0.06, tilt, 3, rgb('#f4dce4'), rgb('#e0679a', 0.1), 0.35);
			}
		});
		flora.dot(fx, h + 0.03, fz, 0.022, 2, rgb('#c9c650'), rgb('#c9c650'));
		flora.perch(fx, h + 0.05, fz);
	}
};

const pickerel: Recipe = (flora, x, z) => {
	const leaves = Math.round(between(5, 10));
	for (let i = 0; i < leaves; i++) {
		const a = random() * Math.PI * 2;
		const h = between(0.2, 0.42);
		const px = x + Math.sin(a) * between(0.01, 0.06);
		const pz = z + Math.cos(a) * between(0.01, 0.06);
		flora.blade(px, pz, a, h, 0.007, 0.15, 3, rgb('#4a6e2c'), rgb('#5b833a'));
		flora.leaf(px + Math.sin(a) * h * 0.15, h, pz + Math.cos(a) * h * 0.15, a, between(0.05, 0.075), between(0.09, 0.12), between(0.9, 1.25), 2, rgb('#3f6e26', 0.2), rgb('#2c5018'), false, 0.008);
	}
	const spikes = Math.round(between(2, 4));
	for (let s = 0; s < spikes; s++) {
		const a = random() * Math.PI * 2;
		const h = between(0.42, 0.6);
		const px = x + Math.sin(a) * 0.04;
		const pz = z + Math.cos(a) * 0.04;
		flora.blade(px, pz, a, h, 0.006, 0.05, 1, rgb('#4a6e2c'), rgb('#5b833a'));
		for (let k = 0; k < 18; k++) {
			const b = random() * Math.PI * 2;
			const along = h - 0.12 + (k / 18) * 0.13;
			flora.dot(px + Math.sin(a) * h * 0.05 + Math.sin(b) * 0.012, along, pz + Math.cos(a) * h * 0.05 + Math.cos(b) * 0.012, 0.0085, 3, rgb('#6a63c9', 0.15), rgb('#f0d34a'));
		}
		flora.perch(px + Math.sin(a) * h * 0.05, h + 0.02, pz + Math.cos(a) * h * 0.05);
	}
};

const hyacinth: Recipe = (flora, x, z) => {
	const rosettes = Math.round(between(2, 5));
	for (let r = 0; r < rosettes; r++) {
		const rx = x + between(-0.15, 0.15);
		const rz = z + between(-0.15, 0.15);
		if (flora.crowded(rx, rz, 0.07)) continue;
		const leaves = Math.round(between(6, 9));
		const turn = random() * Math.PI * 2;
		for (let i = 0; i < leaves; i++) {
			const a = turn + (i / leaves) * Math.PI * 2;
			const size = between(0.035, 0.05);
			flora.leaf(rx + Math.sin(a) * size * 0.9, 0.012, rz + Math.cos(a) * size * 0.9, a, size, size * 1.1, between(0.35, 0.7), 4, rgb('#4e8a2c', 0.15), rgb('#2f5a18'), true, 0.02);
		}
		if (random() < 0.7) {
			const h = between(0.12, 0.2);
			flora.blade(rx, rz, 0, h, 0.006, 0.05, 1, rgb('#5a8a34'), rgb('#6a9a40'), 0, true);
			for (let k = 0; k < 10; k++) {
				const b = random() * Math.PI * 2;
				flora.dot(rx + Math.sin(b) * 0.018, h - 0.04 + (k / 10) * 0.06, rz + Math.cos(b) * 0.018, 0.013, 3, rgb('#a58ad8', 0.1), rgb('#f2d24a'), true);
			}
			flora.perch(rx, h + 0.03, rz);
		}
	}
};

const arrowhead: Recipe = (flora, x, z) => {
	const leaves = Math.round(between(5, 9));
	for (let i = 0; i < leaves; i++) {
		const a = random() * Math.PI * 2;
		const h = between(0.22, 0.45);
		flora.blade(x, z, a, h, 0.007, 0.18, 3, rgb('#4a6a2c'), rgb('#6a8a3a'));
		flora.leaf(x + Math.sin(a) * h * 0.18, h, z + Math.cos(a) * h * 0.18, a, between(0.05, 0.07), between(0.1, 0.13), between(0.9, 1.3), 3, rgb('#5a7a30', 0.2), rgb('#8a7a3a'), false, 0.004);
	}
	const flowers = Math.round(between(1, 3));
	for (let f = 0; f < flowers; f++) {
		const a = random() * Math.PI * 2;
		const h = between(0.4, 0.55);
		flora.blade(x, z, a, h, 0.005, 0.06, 1, rgb('#4a6a2c'), rgb('#6a8a3a'));
		for (let k = 0; k < 3; k++) {
			const fy = h - k * 0.05;
			const turn = random() * Math.PI;
			for (let p = 0; p < 3; p++) flora.petal(x + Math.sin(a) * h * 0.06, fy, z + Math.cos(a) * h * 0.06, turn + (p / 3) * Math.PI * 2, 0.016, 0.016, 0.5, 1, rgb('#f2efe6'), rgb('#ffffff'), 0.1);
		}
		flora.perch(x + Math.sin(a) * h * 0.06, h + 0.02, z + Math.cos(a) * h * 0.06);
	}
};

/**
 * Tall grass : canary grass in autumn (its panicle upright, pale gold), reed in winter (dry, its plume a silky tuft
 * drooping to one side)
 */
const tallGrass =
	(options: {
		stems: [number, number];
		height: [number, number];
		root: string;
		tip: string;
		plume: [string, string];
		leaves: number;
		/** Its plume : how many feathers, how long, raised (up) or drooping (down) */
		feathers: number;
		length: [number, number];
		tilt: [number, number];
	}): Recipe =>
	(flora, x, z) => {
		const stems = Math.round(between(...options.stems));
		for (let i = 0; i < stems; i++) {
			const a = random() * Math.PI * 2;
			const d = Math.sqrt(random()) * 0.12;
			const px = x + Math.sin(a) * d;
			const pz = z + Math.cos(a) * d;
			const h = between(...options.height);
			const lean = between(0.02, 0.14);
			flora.blade(px, pz, a, h, 0.007, lean, 3, rgb(options.root, 0.15), rgb(options.tip, 0.15));
			for (let l = 0; l < options.leaves; l++) {
				const b = random() * Math.PI * 2;
				flora.blade(px, pz, b, h * between(0.35, 0.6), 0.014, between(0.35, 0.8), 2, rgb(options.root, 0.15), rgb(options.tip, 0.2), between(-1, 1));
			}
			const tipX = px + Math.sin(a) * h * lean;
			const tipZ = pz + Math.cos(a) * h * lean;
			if (random() < 0.85) {
				// (its feathers from the top of the stem, the plume leaning with it)
				const hang = a + between(-0.5, 0.5);
				for (let k = 0; k < options.feathers; k++) {
					const along = k / options.feathers;
					const yaw = hang + between(-0.7, 0.7);
					const tilt = between(...options.tilt);
					flora.petal(tipX, h - along * 0.035, tipZ, yaw, between(...options.length) * (1 - along * 0.35), 0.022, tilt, 4, rgb(options.plume[0], 0.1), rgb(options.plume[1], 0.08), tilt > 0 ? 0.2 : -0.5);
				}
				flora.perch(tipX, h + 0.01, tipZ);
			}
		}
	};

const loosestrife: Recipe = (flora, x, z) => {
	const stems = Math.round(between(3, 7));
	for (let i = 0; i < stems; i++) {
		const a = random() * Math.PI * 2;
		const px = x + Math.sin(a) * between(0, 0.06);
		const pz = z + Math.cos(a) * between(0, 0.06);
		const h = between(0.4, 0.7);
		const lean = between(0.03, 0.12);
		flora.blade(px, pz, a, h, 0.006, lean, 1, rgb('#5a5a2a'), rgb('#7a4a3a'));
		for (let l = 0; l < 5; l++) {
			const y = h * (0.2 + l * 0.12);
			const b = a + l * 1.3;
			flora.leaf(px + Math.sin(a) * lean * y, y, pz + Math.cos(a) * lean * y, b, 0.012, 0.045, 0.5, 5, rgb('#5a6a2a', 0.2), rgb('#7a3a2a'), false, 0.004);
		}
		const tipX = px + Math.sin(a) * h * lean;
		const tipZ = pz + Math.cos(a) * h * lean;
		for (let k = 0; k < 22; k++) {
			const b = random() * Math.PI * 2;
			flora.dot(tipX + Math.sin(b) * 0.011, h - 0.18 + (k / 22) * 0.19, tipZ + Math.cos(b) * 0.011, between(0.006, 0.009), 0, rgb('#c23a8a', 0.15), rgb('#8a2a6a'));
		}
		flora.perch(tipX, h + 0.015, tipZ);
	}
};

/** Autumn's fallen leaves, afloat : one here, a few there, each its own tint */
const fallen: Recipe = (flora, x, z) => {
	const count = Math.round(between(1, 4));
	for (let i = 0; i < count; i++) {
		const tint = pick(['#c8641e', '#d89a2a', '#a8401a', '#b8862e', '#8a5a22']);
		const size = between(0.022, 0.038);
		// (loose : the pointer sweeps them ; kept apart, never one over another)
		flora.leaf(x + between(-0.12, 0.12), 0.002, z + between(-0.12, 0.12), random() * Math.PI * 2, size * 0.75, size, 0, pick([2, 5]), rgb(tint, 0.2), rgb('#5a2e12', 0.2), true, between(0.002, 0.008), true);
	}
};

const sedge: Recipe = (flora, x, z) => {
	const blades = Math.round(between(18, 34));
	for (let i = 0; i < blades; i++) {
		const a = random() * Math.PI * 2;
		flora.blade(x + between(-0.03, 0.03), z + between(-0.03, 0.03), a, between(0.18, 0.4), 0.006, between(0.4, 1.1), 2, rgb('#4a5a2a', 0.2), rgb('#9a8a52', 0.2), between(-0.6, 0.6));
	}
};

const rush: Recipe = (flora, x, z) => {
	const stems = Math.round(between(16, 32));
	for (let i = 0; i < stems; i++) {
		const a = random() * Math.PI * 2;
		const d = Math.sqrt(random()) * 0.07;
		const px = x + Math.sin(a) * d;
		const pz = z + Math.cos(a) * d;
		const h = between(0.3, 0.62);
		const dead = random() < 0.25;
		flora.blade(px, pz, a, h, 0.0045, between(0.01, 0.12), 1, rgb('#2f4a22', 0.15), rgb(dead ? '#8a7448' : '#3f5f2a', 0.15));
		if (i % 6 === 0) flora.perch(px + Math.sin(a) * h * 0.06, h + 0.01, pz + Math.cos(a) * h * 0.06);
	}
};

/** How much room a clump takes, kept free of pads and other plants (the lilies keep their own) */
const FOOTPRINTS = new WeakMap<Recipe, number>();
const sized = (recipe: Recipe, room: number) => (FOOTPRINTS.set(recipe, room), recipe);
[
	[iris, 0.1],
	[forgetMeNot, 0.16],
	[marigold, 0.1],
	[lotus, 0.22],
	[pickerel, 0.1],
	[hyacinth, 0.24],
	[arrowhead, 0.1],
	[loosestrife, 0.1],
	[sedge, 0.08],
	[rush, 0.09]
].forEach(([recipe, room]) => sized(recipe as Recipe, room as number));

/** What a held click grows first : a water lily of the season, opening (in winter, a tuft of frosted cotton grass) */
const SPROUTS: Record<Season, Recipe> = {
	spring: lily({ pads: [3, 5], size: [0.06, 0.1], flowers: [1, 1], colors: ['#f0c8d2', '#f2eee6'], base: GREEN.young, vein: GREEN.youngVein }),
	summer: lily({ pads: [3, 6], size: [0.08, 0.13], flowers: [1, 2], colors: ['#f6f4ee', '#f4d8de'], base: GREEN.pad, vein: GREEN.padVein }),
	autumn: lily({ pads: [3, 5], size: [0.08, 0.12], flowers: [1, 1], colors: ['#f2eee6'], base: '#55602a', vein: '#3a3018', bronze: 0.5 }),
	winter: sized(tallGrass({ stems: [4, 8], height: [0.4, 0.7], root: '#9a8256', tip: '#cdb27a', plume: ['#7a6656', '#e2d6c2'], leaves: 1, feathers: 9, length: [0.05, 0.08], tilt: [-0.35, 0.25] }), 0.14)
};

const SEASON_RECIPES: Record<Season, [number, boolean, Recipe][]> = {
	spring: [
		[0.11, true, lily({ pads: [6, 16], size: [0.06, 0.11], flowers: [0, 1], colors: ['#f2eee6', '#f0c8d2'], base: GREEN.young, vein: GREEN.youngVein })],
		[0.08, false, iris],
		[0.07, false, forgetMeNot],
		[0.06, false, marigold]
	],
	summer: [
		[0.12, true, lily({ pads: [10, 22], size: [0.09, 0.16], flowers: [2, 5], colors: ['#f6f4ee', '#f8f6f0', '#f4d8de'], base: GREEN.pad, vein: GREEN.padVein })],
		[0.05, true, lotus],
		[0.08, false, pickerel],
		[0.06, true, hyacinth]
	],
	autumn: [
		[0.12, true, lily({ pads: [8, 18], size: [0.09, 0.15], flowers: [0, 1], colors: ['#f2eee6'], base: '#55602a', vein: '#3a3018', bronze: 0.45 })],
		[0.07, false, arrowhead],
		[0.06, false, sized(tallGrass({ stems: [6, 14], height: [0.45, 0.8], root: '#6a6a34', tip: '#c9a75a', plume: ['#9a7f6a', '#dcc489'], leaves: 1, feathers: 7, length: [0.035, 0.055], tilt: [1.1, 1.45] }), 0.14)],
		[0.06, false, loosestrife],
		[0.35, true, fallen]
	],
	winter: [
		[0.08, false, sedge],
		[0.08, false, rush],
		[0.07, false, sized(tallGrass({ stems: [8, 16], height: [0.6, 1.05], root: '#9a8256', tip: '#cdb27a', plume: ['#7a6656', '#e2d6c2'], leaves: 2, feathers: 9, length: [0.06, 0.1], tilt: [-0.35, 0.25] }), 0.14)]
	]
};

/** What held clicks grow, in turn : the season's own lily first, then every other plant of its pond (not its fallen leaves) */
const sproutsOf = (season: Season): Recipe[] => [
	SPROUTS[season],
	...SEASON_RECIPES[season].filter(([, , recipe], i) => recipe !== fallen && (season === 'winter' || i > 0)).map(([, , recipe]) => recipe)
];
