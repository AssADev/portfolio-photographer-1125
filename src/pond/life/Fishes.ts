import {
	Discard,
	Fn,
	If,
	abs,
	attribute,
	cos,
	float,
	floor,
	fract,
	fwidth,
	length,
	max,
	min,
	mix,
	mod,
	normalize,
	pow,
	saturate,
	sin,
	smoothstep,
	step,
	texture,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import { BufferAttribute, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NodeMaterial } from 'three/webgpu';

import { between, ease } from '#utils/math.ts';
import { feast } from '#utils/secrets.ts';

import type { Season } from '../../garden/seasons';
import type { Float, Vec2, Vec3, Vec4 } from '../../garden/shared';
import { cue } from '../../sound/cues';
import { depthAt, iceAt } from '../field';
import { pu } from '../looks';
import { hash2, type PondMaps } from '../water';

import { type Crumb, Crumbs } from './Crumbs';
import { DIVE, type Surroundings, apart, backIn, deepWay, wrapAngle } from './common';
import { gilded, underWater, veiled } from './light';
import { paperGeometry, paperMaterial, partSheets, turnPage } from './PaperFish';
import { ROSTER, SKIN, SPECIES, type Species, type SpeciesName } from './species';

/** How many scales go round it */
const SCALES = 16;
/** As many as may be in the water at once : those leaving, those coming */
const MAX = 44;
/** How far from the view they may wander (× its width) */
const ROAM = 0.5;
/** Leaving with the season : an easy pace (m/s), unhurried but going somewhere */
const LEAVING = 0.2;
/** Not out yet after this long (s) : it goes down instead */
const PATIENCE = 8;
/** Left behind as the page scrolls : each comes back in its own time (s), never all at once by the same edge */
const BACK = [0.2, 3] as const;
/** The crumbs : how near the mouth takes one, how near they come up for them (m) ; how many more koi hear of it (phone, computer) */
const FEED = { mouth: 0.034, up: 0.45, guests: [2, 5] } as const;
/** A new season's : once those before are on their way (s) */
const AFTER_CHANGE = 3.4;
/** The tightest it turns, swimming on : its turn's radius (× its length) ; never a pivot on the spot */
const TIGHTEST = 0.55;

type Fish = {
	name: SpeciesName;
	skin: number;
	x: number;
	z: number;
	heading: number;
	/** How fast it would turn, how fast it does (rad/s) : the one eased toward what it wants, the other toward the first */
	steer: number;
	turn: number;
	/** How its body is bent (its turn over a length, rad) : its head first, into the turn, its tail following its path */
	lead: number;
	trail: number;
	/** How hard it swims (0 : gliding, 1 : at full stroke) */
	effort: number;
	speed: number;
	cruise: number;
	depth: number;
	deep: number;
	/** Where it swims to, and until when */
	toX: number;
	toZ: number;
	until: number;
	/** Its tail's beat (rad) */
	phase: number;
	length: number;
	/** Its own pattern (0..1) */
	seed: number;
	/** Its place in its shoal : an angle, how far out (0..1) */
	slot: [number, number];
	/** Frightened, for how long still (s) */
	fright: number;
	/** Left behind : how long before it comes back (s) */
	back: number;
	leaving: boolean;
	/** Leaving, its way chosen : out past the edge near it, or down into the depths */
	way: 'out' | 'down' | null;
	/** For how long it has been on its way (s) */
	since: number;
	/** How fast it goes down (m/s), how much it leans (rad, nose down) */
	sink: number;
	pitch: number;
	/** Of paper : which side its back is on (0 : its right, 1 : its left), how far it has turned over to it */
	faces: number;
	page: number;
	/** Come for the crumbs only : it goes back once there are none */
	guest: boolean;
};

/** A shoal's middle, wandering : its fish keep their places around it */
type Shoal = { x: number; z: number; heading: number; toX: number; toZ: number; until: number; back: number; way: 'out' | 'down' | null };

type Arrival = { name: SpeciesName; skin: number; delay: number; angle: number; guest?: boolean };

/**
 * The fish, the koi and each season's own, drawn at once : each a body swimming by the wave running down it (its tail
 * beating the faster the faster it goes), turning along wide arcs, its body bowed along them, wandering where the pond is deep enough, or keeping its
 * place in its shoal. The season turning, those that are not of it leave (out past the edge near them, else down into
 * the depths), the new ones swim in. Drawn with
 * what lies under the water : the water veils them the deeper they are.
 */
export class Fishes {
	public readonly mesh: Mesh;
	private readonly fish: Fish[] = [];
	private readonly shoals = new Map<SpeciesName, Shoal>();
	private arrivals: Arrival[] = [];
	private readonly bodies = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
	private readonly motions = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
	private readonly shapes = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
	private readonly finnings = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
	/** How much it leans, how its head and its tail are bent, how far it sways (of paper : how far it has turned over) */
	private readonly poses = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
	private readonly geometry: InstancedBufferGeometry;
	private season: Season = 'spring';
	private held = false;
	/** On the 1st of April, all of them cut out of paper */
	private readonly paper = feast() === 'april';

	constructor(private readonly maps: PondMaps) {
		const { paper } = this;
		this.geometry = paper ? paperGeometry() : fishGeometry();
		this.geometry.setAttribute('fishBody', this.bodies);
		this.geometry.setAttribute('fishMotion', this.motions);
		this.geometry.setAttribute('fishShape', this.shapes);
		this.geometry.setAttribute('fishFins', this.finnings);
		this.geometry.setAttribute('fishPose', this.poses);
		this.geometry.instanceCount = 0;
		this.mesh = new Mesh(this.geometry, paper ? paperMaterial(maps) : this.material());
		this.mesh.frustumCulled = false;
		this.mesh.name = 'Fishes';
		// (sheets do not tell how deep they are : drawn after the other animals)
		this.mesh.renderOrder = paper ? 2.2 : 2;
	}

	/**
	 * Those of `season` : the others leave, out of sight or into the depths, and the new ones swim in once they are on their way.
	 * `seen` false (nobody looking) : at once
	 */
	public setSeason(season: Season, seen: boolean, narrow: boolean) {
		this.season = season;
		this.arrivals = [];
		if (!seen) this.fish.length = 0;
		const staying = new Set<Fish>();
		const missing: [SpeciesName, number][] = [];
		for (const [name, counts, skins] of ROSTER[season]) {
			const count = counts[narrow ? 0 : 1];
			// (one for one : those already in a coat of this season stay, no more of each than it has)
			for (let i = 0; i < count; i++) {
				const skin = skins[i % skins.length];
				const mine = this.fish.find((fish) => fish.name === name && fish.skin === skin && !staying.has(fish));
				if (mine) {
					staying.add(mine);
					mine.guest = false;
				}
				else missing.push([name, skin]);
			}
		}
		this.fish.forEach((fish) => {
			// (the golden one is of no season)
			const leaving = !staying.has(fish) && fish.name !== 'golden';
			// (already on its way : it goes on)
			if (leaving && !fish.leaving) fish.until = between(0, 1.6);
			fish.leaving = leaving;
			if (!leaving) [fish.way, fish.since] = [null, 0];
		});
		this.shoals.forEach((shoal) => (shoal.way = null));
		if (!this.held) this.welcome(missing, seen ? AFTER_CHANGE : -1);
	}

	/** They come in one after another from past the edges, after `delay` (s) ; below 0, there already */
	private welcome(missing: [SpeciesName, number][], delay: number) {
		const together = new Map<SpeciesName, number>();
		let at = delay;
		for (const [name, skin] of missing) {
			const shoaling = (SPECIES[name] as Species).shoal !== undefined;
			// (a shoal comes in from one side, together ; the others one by one from anywhere)
			if (shoaling && !together.has(name)) together.set(name, Math.random() * Math.PI * 2);
			this.arrivals.push({ name, skin, delay: delay < 0 ? -1 : at, angle: together.get(name) ?? Math.random() * Math.PI * 2 });
			at += shoaling ? 0.12 : between(0.6, 1.3);
		}
	}

	/** None in the water yet, none coming until `enter` */
	public hold() {
		this.held = true;
		this.fish.length = 0;
		this.arrivals = [];
		this.shoals.clear();
	}

	/** They swim in from past the edges, one after another, after `delay` (s) */
	public enter(delay: number, narrow: boolean) {
		this.held = false;
		const all = ROSTER[this.season].flatMap(([name, counts, skins]) => Array.from({ length: counts[narrow ? 0 : 1] }, (_, i) => [name, skins[i % skins.length]] as [SpeciesName, number]));
		this.arrivals = [];
		this.welcome(all, delay);
	}

	/** The golden fish comes in, if it is not there already */
	public treasure() {
		if (!this.fish.some((fish) => fish.name === 'golden')) this.arrivals.push({ name: 'golden', skin: SKIN.golden, delay: 0.1, angle: Math.random() * Math.PI * 2 });
	}

	/** Crumbs thrown : other koi hear of it, and swim in from all around */
	public invite(narrow: boolean) {
		if (this.held || this.arrivals.some(({ guest }) => guest) || this.fish.some(({ guest, leaving }) => guest && !leaving)) return;
		const coats = Object.values(ROSTER).flatMap((all) => all.filter(([name]) => name === 'koi').flatMap(([, , skins]) => skins));
		const first = Math.floor(Math.random() * coats.length);
		for (let i = 0; i < FEED.guests[narrow ? 0 : 1]; i++)
			this.arrivals.push({ name: 'koi', skin: coats[(first + i) % coats.length], delay: 0.3 + i * between(0.7, 1.2), angle: i * 2.4 + between(-0.4, 0.4), guest: true });
	}

	/** Nothing left to eat : they go back where they came from */
	public dismiss() {
		this.arrivals = this.arrivals.filter(({ guest }) => !guest);
		for (const fish of this.fish) if (fish.guest && !fish.leaving) Object.assign(fish, { leaving: true, until: between(0, 5), way: null, since: 0 });
	}

	/** Caught by a tap at (x, z) : away it goes, down into the depths */
	public caught(x: number, z: number) {
		const fish = this.fish.find((one) => one.name === 'golden' && !one.leaving);
		if (!fish || Math.hypot(fish.x - x, fish.z - z) > 0.1) return false;
		Object.assign(fish, { leaving: true, way: 'down', until: 0, fright: 1 });
		return true;
	}

	/** The perch at large, if there is one : the shoals keep off it */
	public get hunter() {
		return this.fish.find((fish) => (SPECIES[fish.name] as Species).hunts) ?? null;
	}

	/** A frame ; `slow` : the visitor asks for less motion */
	public update(delta: number, around: Surroundings, extent: number, slow: boolean) {
		const dt = Math.min(delta, 1 / 20) * (slow ? 0.4 : 1);
		this.arrivals = this.arrivals.filter((arrival) => {
			const there = arrival.delay < 0;
			arrival.delay -= delta;
			if (!there && arrival.delay > 0) return true;
			this.comeIn(arrival, there, around);
			return false;
		});
		this.shoals.forEach((shoal, name) => this.lead(shoal, name, dt, around, extent * ROAM));
		for (const fish of this.fish) this.swim(fish, dt, around, extent);
		if (this.paper) {
			partSheets(this.fish, dt);
			for (const fish of this.fish) turnPage(fish, dt);
		}
		for (let i = this.fish.length - 1; i >= 0; i--) {
			const fish = this.fish[i];
			if (fish.leaving && (fish.depth > DIVE.gone || around.view.outside(fish.x, fish.z, fish.length * 1.6))) this.fish.splice(i, 1);
		}
		this.write(around);
	}

	private comeIn({ name, skin, angle, guest = false }: Arrival, there: boolean, around: Surroundings) {
		if (this.fish.length >= MAX) return;
		const species: Species = SPECIES[name];
		const { view } = around;
		const me = {};
		// (of all sizes, more young ones than old : a few large among many small)
		const length = species.length[0] + (species.length[1] - species.length[0]) * Math.pow(Math.random(), 1.5);
		let shoal = this.shoals.get(name);
		if (species.shoal !== undefined && !shoal) {
			const [x, z] = there ? this.spot(around, me, species) : view.beyond(angle, 0.3);
			const [toX, toZ] = this.spot(around, me, species);
			shoal = { x, z, heading: angle + Math.PI, toX, toZ, until: between(8, 12), back: between(...BACK), way: null };
			this.shoals.set(name, shoal);
		}
		let x: number;
		let z: number;
		if (there) {
			[x, z] = shoal ? [shoal.x + between(-0.2, 0.2), shoal.z + between(-0.2, 0.2)] : this.spot(around, me, species);
		} else {
			[x, z] = view.beyond(angle + (shoal ? between(-0.14, 0.14) : 0), length * 1.4 + (shoal ? between(0, 0.2) : 0));
		}
		const to = this.spot(around, me, species);
		// (known to those coming in with it)
		if (!shoal) around.company.push({ who: me, x, z }, { who: me, x: to[0], z: to[1] });
		const cruise = this.pace(species);
		const heading = there ? Math.random() * Math.PI * 2 : Math.atan2(to[0] - x, to[1] - z);
		const faces = Math.sin(heading) > 0 ? 0 : 1;
		this.fish.push({
			name,
			skin,
			x,
			z,
			heading,
			steer: 0,
			turn: 0,
			lead: 0,
			trail: 0,
			effort: 0.5,
			speed: cruise,
			cruise,
			depth: between(...species.depth),
			deep: between(...species.depth),
			toX: to[0],
			toZ: to[1],
			until: between(9, 14),
			phase: Math.random() * 10,
			length,
			seed: Math.random(),
			slot: [Math.random() * Math.PI * 2, Math.sqrt(Math.random())],
			fright: 0,
			back: between(...BACK),
			leaving: false,
			way: null,
			since: 0,
			sink: 0,
			pitch: 0,
			faces,
			page: faces,
			guest
		});
	}

	/** (the koi nearly still under winter's ice) */
	private pace(species: Species) {
		return between(...species.cruise) * (this.season === 'winter' && species === SPECIES.koi ? 0.55 : 1);
	}

	/**
	 * Where `who` would go : somewhere in sight, deep enough, not under the ice if it can, away from the others ; `from`,
	 * a fish on its way : rather ahead of it than behind, and some way off
	 */
	private spot(around: Surroundings, who: object, species: Species, from?: Fish) {
		return apart(
			around,
			who,
			() => around.view.somewhere(),
			(x, z) => {
				const depth = depthAt(x, z) - (iceAt(x, z, around.threshold) > 0.5 ? 0.5 : 0);
				const behind = from ? Math.max(0, Math.abs(wrapAngle(Math.atan2(x - from.x, z - from.z) - from.heading)) - 0.8) * 0.3 : 0;
				const close = from ? Math.max(0, 1 - Math.hypot(x - from.x, z - from.z) / (from.length * 3)) * 0.6 : 0;
				return (depth > species.shallow + 0.1 ? 0 : depth - 1.5) - behind - close;
			}
		);
	}

	/** Those swimming alone, and each shoal as one, told to the others : where they are, where they are off to */
	public join({ company }: Surroundings) {
		for (const fish of this.fish)
			if (!fish.leaving && !this.shoals.has(fish.name)) company.push({ who: fish, x: fish.x, z: fish.z }, { who: fish, x: fish.toX, z: fish.toZ });
		this.shoals.forEach((shoal) => company.push({ who: shoal, x: shoal.x, z: shoal.z }, { who: shoal, x: shoal.toX, z: shoal.toZ }));
	}

	/** The shoal's middle on its way : to one place, then the next ; to the pointer, if its fish are curious */
	private lead(shoal: Shoal, name: SpeciesName, dt: number, around: Surroundings, reach: number) {
		const { view, pointer } = around;
		const species: Species = SPECIES[name];
		if (!this.fish.some((fish) => fish.name === name) && !this.arrivals.some((arrival) => arrival.name === name)) {
			this.shoals.delete(name);
			return;
		}
		shoal.until -= dt;
		// (left behind as the page scrolls : it comes back in whole, in its own time)
		if (!shoal.way && Math.hypot(shoal.x - view.x, shoal.z - view.z) > reach && view.outside(shoal.x, shoal.z, 0.5) && (shoal.back -= dt) < 0) {
			[shoal.x, shoal.z] = backIn(around, shoal, Math.atan2(shoal.x - view.x, shoal.z - view.z), 0.35);
			[shoal.until, shoal.back] = [0, between(...BACK)];
			for (const fish of this.fish) {
				if (fish.name !== name || fish.leaving || !view.outside(fish.x, fish.z, fish.length)) continue;
				[fish.x, fish.z] = [shoal.x + between(-0.16, 0.16), shoal.z + between(-0.16, 0.16)];
				fish.heading = Math.atan2(view.x - fish.x, view.z - fish.z);
			}
			shoal.heading = Math.atan2(view.x - shoal.x, view.z - shoal.z);
		}
		if (shoal.until <= 0 || Math.hypot(shoal.toX - shoal.x, shoal.toZ - shoal.z) < 0.15) {
			[shoal.toX, shoal.toZ] = this.spot(around, shoal, species);
			shoal.until = between(6, 12);
		}
		let pace = (species.cruise[0] + species.cruise[1]) * 0.42;
		let { toX, toZ } = shoal;
		if (species.shy < 0 && pointer && Math.hypot(pointer.x - shoal.x, pointer.z - shoal.z) < 0.45) {
			({ x: toX, z: toZ } = pointer);
			// (around it, not all on it)
			pace *= Math.min(1.5, Math.hypot(toX - shoal.x, toZ - shoal.z) * 6);
		}
		const turn = wrapAngle(Math.atan2(toX - shoal.x, toZ - shoal.z) - shoal.heading);
		shoal.heading += Math.max(-0.7, Math.min(0.7, turn * 1.4)) * dt;
		shoal.x += Math.sin(shoal.heading) * pace * dt;
		shoal.z += Math.cos(shoal.heading) * pace * dt;
	}

	private swim(fish: Fish, dt: number, around: Surroundings, extent: number) {
		const species: Species = SPECIES[fish.name];
		const { view, fears, ripples } = around;
		fish.until -= dt;
		const going = fish.leaving && fish.until <= 0;
		let hurry = 1;
		let nimble = species.nimble;
		let maxTurn = species.turn;
		const shoal = species.shoal !== undefined ? this.shoals.get(fish.name) : undefined;
		const reach = extent * ROAM;

		// (left far behind as the page scrolls, out of sight : it comes back in by the edges that way, where the others are not)
		if (!fish.leaving && !shoal && Math.hypot(fish.x - view.x, fish.z - view.z) > reach && view.outside(fish.x, fish.z, 0.7) && (fish.back -= dt) < 0) {
			fish.back = between(...BACK);
			[fish.x, fish.z] = backIn(around, fish, Math.atan2(fish.x - view.x, fish.z - view.z), fish.length * 0.8);
			fish.heading = Math.atan2(view.x - fish.x, view.z - fish.z);
			fish.until = 0;
		}

		// Where to : out of sight with its season over ; its place in its shoal ; or a new one now and then, near the view
		if (going) {
			// (a shoal goes one way, all together)
			const { x, z } = shoal ?? fish;
			const way = shoal?.way ?? fish.way ?? (view.byEdge(x, z) ? 'out' : 'down');
			fish.way ??= way;
			fish.since += dt;
			if (fish.since > PATIENCE && !view.outside(fish.x, fish.z)) fish.way = 'down';
			if (shoal) shoal.way = way;
			if (fish.way === 'down') {
				const down = deepWay(fish.x, fish.z, fish.heading);
				fish.toX = fish.x + Math.sin(down) * 2;
				fish.toZ = fish.z + Math.cos(down) * 2;
			} else if (fish.until < -0.6) {
				const out = view.wayOut(fish.x, fish.z, fish.heading);
				fish.toX = fish.x + Math.sin(out) * 4;
				fish.toZ = fish.z + Math.cos(out) * 4;
				fish.until = -0.01;
			}
			hurry = Math.max(1, LEAVING / fish.cruise);
			maxTurn = Math.max(maxTurn, 1);
		} else if (shoal && !fish.leaving) {
			// (its place turning slowly with the shoal, loosely kept : it wanders about it)
			const [a, out] = fish.slot;
			const size = species.shoal! * Math.sqrt(this.fish.length) * (this.paper ? 1.3 : 0.75);
			const loose = Math.sin(around.time * 0.31 + fish.seed * 40) * 0.5;
			const at = a + shoal.heading + loose;
			// (longer than it is wide, on its way)
			const ahead = Math.cos(at) * out * size * 1.35;
			const side = Math.sin(at) * out * size * 0.8;
			const lead = 0.16;
			const px = shoal.x + Math.sin(shoal.heading) * (ahead + lead) + Math.cos(shoal.heading) * side;
			const pz = shoal.z + Math.cos(shoal.heading) * (ahead + lead) - Math.sin(shoal.heading) * side;
			fish.toX = px;
			fish.toZ = pz;
			hurry = Math.min(1.9, Math.max(0.45, Math.hypot(px - fish.x, pz - fish.z) / 0.17));
		} else if (!fish.leaving) {
			const away = Math.hypot(fish.x - view.x, fish.z - view.z);
			const lost = away > reach * 1.3 && Math.hypot(fish.toX - view.x, fish.toZ - view.z) > reach;
			// (there as soon as it is within its turn : it would circle round it)
			if (fish.until <= 0 || Math.hypot(fish.toX - fish.x, fish.toZ - fish.z) < Math.max(0.12, fish.length) || lost) {
				[fish.toX, fish.toZ] = this.spot(around, fish, species, fish);
				// (long enough to cross the screen)
				fish.until = between(9, 18);
				fish.cruise = this.pace(species);
				// (the perch : after the shoal, as often as not)
				const prey = species.hunts && Math.random() < 0.6 ? this.shoals.get('rudd') : undefined;
				if (prey) [fish.toX, fish.toZ] = [prey.x, prey.z];
			}
		}
		// Crumbs on the water : all come but the perch, each to the one nearest its mouth (not all to the same), up under it, and
		// slow down to take it
		let feeding = 0;
		if (around.crumbs.length && !fish.leaving && !species.hunts && fish.fright < 0.25) {
			const mouthX = fish.x + Math.sin(fish.heading) * fish.length * 0.42;
			const mouthZ = fish.z + Math.cos(fish.heading) * fish.length * 0.42;
			let nearest: Crumb | null = null;
			let least = Infinity;
			for (const crumb of around.crumbs) {
				if (crumb.course !== 'floats') continue;
				const far = Math.hypot(crumb.x - mouthX, crumb.z - mouthZ);
				if (far < FEED.mouth && fish.depth < 0.1) {
					Crumbs.take(crumb, mouthX, mouthZ);
					ripples.push(crumb.x, crumb.z, 0.022, 0.0016);
					cue('sip', view.across(crumb.x, crumb.z));
					continue;
				}
				const worth = far + ((crumb.seed * 7 + fish.seed * 13) % 1) * 0.16;
				if (worth < least) [least, nearest] = [worth, crumb];
			}
			if (nearest) {
				[fish.toX, fish.toZ] = [nearest.x, nearest.z];
				fish.until = Math.max(fish.until, 1);
				const far = Math.hypot(nearest.x - mouthX, nearest.z - mouthZ);
				feeding = 1 - Math.min(1, far / FEED.up) * 0.6;
				// (in no haste over it ; from afar, it hurries)
				hurry = 0.75 + Math.min(1.5, far * 3.2);
				nimble *= 1.7;
				maxTurn *= 1.9;
			}
		}
		let want = Math.atan2(fish.toX - fish.x, fish.toZ - fish.z);
		// (alone, never quite straight to it)
		if (!shoal && !going && !feeding) want += Math.sin(around.time * 0.23 + fish.seed * 60) * 0.2;

		// (never into the shallows : it feels the bed rising ahead and turns aside, the way it is already turning, else to the
		// deeper side ; then off to another place, rather than back at the shore)
		let tightest = feeding ? 0.3 : TIGHTEST;
		const ahead = fish.length * 1.5;
		const deepAt = (aside: number) => depthAt(fish.x + Math.sin(fish.heading + aside) * ahead, fish.z + Math.cos(fish.heading + aside) * ahead);
		if (!going && deepAt(0) < species.shallow) {
			const side = Math.abs(fish.steer) > 0.05 ? Math.sign(fish.steer) : deepAt(0.9) > deepAt(-0.9) ? 1 : -1;
			want = fish.heading + side * 1.4;
			tightest = 0.4;
			if (!shoal) fish.until = Math.min(fish.until, 1.4);
		}
		// (nor through another : it gives way to the one ahead)
		for (const other of this.fish) {
			if (other === fish) continue;
			const dx = fish.x - other.x;
			const dz = fish.z - other.z;
			const distance = Math.hypot(dx, dz);
			const room = (fish.length + other.length) * (shoal && other.name === fish.name ? 0.36 : feeding ? 0.3 : 0.55) * (this.paper ? 1.5 : 1);
			if (distance < room && distance > 1e-4) {
				const off = Math.atan2(dx, dz);
				want = fish.heading + wrapAngle(off - fish.heading) * 0.5 * (1 - distance / room) + wrapAngle(want - fish.heading) * 0.5;
			}
		}
		// Frightened : away from what comes too near, the faster the nearer ; a moment yet, then back to its way
		fish.fright = Math.max(0, fish.fright - dt * 1.3);
		for (const fear of fears) {
			const shy = fear.from === 'pointer' ? Math.max(0, species.shy) : fear.from === 'hunter' ? (shoal ? 0.8 : 0) : Math.max(0.5, species.shy);
			if (!shy) continue;
			const dx = fish.x - fear.x;
			const dz = fish.z - fear.z;
			const distance = Math.hypot(dx, dz);
			if (distance > fear.reach || distance < 1e-4) continue;
			const near = 1 - distance / fear.reach;
			fish.fright = Math.max(fish.fright, shy * Math.min(1, near * 1.8));
			want = fish.heading + wrapAngle(Math.atan2(dx, dz) - fish.heading) * Math.min(1, 0.35 + near) + wrapAngle(want - fish.heading) * 0.15;
		}
		if (fish.fright > 0) {
			hurry = Math.max(hurry, 1 + fish.fright * 2.4);
			nimble *= 1 + fish.fright;
			maxTurn *= 1 + fish.fright * 1.2;
			tightest /= 1 + fish.fright * 1.5;
		}

		// Its turn : an arc it swims along, as wide as its pace makes it ; coming on and letting go slowly
		const off = wrapAngle(want - fish.heading);
		const most = Math.min(maxTurn, Math.max(fish.speed / (fish.length * tightest), maxTurn * 0.2));
		const wantTurn = Math.max(-most, Math.min(most, off * 0.85 * Math.sqrt(nimble)));
		fish.steer += (wantTurn - fish.steer) * (1 - Math.exp(-dt * 2.2 * nimble));
		fish.turn += (fish.steer - fish.turn) * (1 - Math.exp(-dt * 2 * nimble));
		fish.heading += fish.turn * dt;
		// (its head goes into it first, its body bends after it, its tail passes where its head did : a length further on)
		const arc = (turn: number) => Math.max(-2, Math.min(2, (turn * fish.length) / Math.max(fish.speed, fish.length * 0.12)));
		fish.lead += (arc(fish.steer) - fish.lead) * (1 - Math.exp(-dt * 4));
		fish.trail += (arc(fish.turn) - fish.trail) * (1 - Math.exp(-dt / Math.max(0.12, Math.min(0.7, (fish.length * 0.3) / fish.speed))));

		// Its pace : an unhurried cruise, a few strokes then a glide, never a steady engine ; it swims harder through a turn
		const { seed } = fish;
		const mood = 0.5 + Math.sin(around.time * (0.42 + seed * 0.2) + seed * 40) * 0.34 + Math.sin(around.time * 1.13 + seed * 90) * 0.16;
		const effort = Math.min(1.3, mood + Math.min(0.5, Math.abs(off) * 0.35) + fish.fright * 0.6);
		fish.effort += (effort - fish.effort) * (1 - Math.exp(-dt * 1.8 * nimble));
		const target = fish.cruise * hurry * (0.7 + fish.effort * 0.6);
		fish.speed += (target - fish.speed) * (1 - Math.exp(-dt * 0.8 * nimble));
		fish.x += Math.sin(fish.heading) * fish.speed * dt;
		fish.z += Math.cos(fish.heading) * fish.speed * dt;
		// (its tail beats with its pace, and as hard as it swims)
		fish.phase += dt * (species.beat[0] + fish.speed * species.beat[1]) * (0.7 + fish.effort * 0.5);

		// (always under the face ; never below the bed, never out of the water)
		const floor = depthAt(fish.x, fish.z) - 0.05;
		const diving = fish.way === 'down';
		fish.sink += ((diving ? DIVE.pace : 0) - fish.sink) * (1 - Math.exp(-dt * 0.7));
		fish.pitch += ((diving ? 0.62 : 0) - fish.pitch) * (1 - Math.exp(-dt * 1.1));
		if (diving) fish.depth += fish.sink * dt;
		else fish.depth += (Math.max(0.04, Math.min(feeding ? 0.045 + fish.seed * 0.02 : fish.deep + fish.fright * 0.05, floor)) - fish.depth) * (1 - Math.exp(-dt * (feeding ? 1.8 : 0.9)));
	}

	private write({ shades, threshold }: Surroundings) {
		// (the deepest first : those above are laid over them ; sheets, always in the same order but for those going down)
		const under = (fish: Fish) => (this.paper ? fish.seed + (fish.way === 'down' ? 1 : 0) : fish.depth);
		this.fish.sort((a, b) => under(b) - under(a));
		this.fish.forEach((fish, i) => {
			const { body, fins }: Species = SPECIES[fish.name];
			this.bodies.setXYZW(i, fish.x, fish.depth, fish.z, fish.heading);
			this.motions.setXYZW(i, fish.phase, fish.turn, fish.length, fish.skin + fish.seed * 0.98);
			this.poses.setXYZW(i, fish.pitch, fish.lead, fish.trail, this.paper ? ease(fish.page) : 0.5 + fish.effort * 0.7);
			this.shapes.setXYZW(i, ...body);
			this.finnings.setXYZW(i, ...fins);
			shades.lay(fish.x, fish.z, fish.depth, fish.heading, fish.length * 0.5, fish.length * body[0] * 0.9, threshold);
		});
		// (the light the golden one throws back into the water around it, less and less as it goes down)
		const gold = this.paper ? null : this.fish.find(({ name }) => name === 'golden');
		// (from the middle of its body, behind its shoulders)
		const back = gold ? gold.length * 0.22 : 0;
		if (gold) pu.gleam.value.set(gold.x - Math.sin(gold.heading) * back, gold.z - Math.cos(gold.heading) * back, gold.depth, Math.max(0, 1 - gold.depth * 2.5));
		else pu.gleam.value.w = 0;
		this.geometry.instanceCount = this.fish.length;
		this.mesh.visible = this.fish.length > 0;
		for (const attribute of [this.bodies, this.motions, this.shapes, this.finnings, this.poses]) attribute.needsUpdate = true;
	}

	/** Those in the water, for `?debug` and the tests */
	public get census() {
		return this.fish.map(({ name, x, z, depth, leaving, way }) => ({ name, x, z, depth, leaving, way }));
	}

	/** The body's half width at `u` (0 its snout, 1 where its tail fin starts), as a share of its length */
	private static width(u: Float, shape: Vec4) {
		// (its head, blunt or pointed ; full shoulders ; a body tapering gently to a short, stout root for its tail)
		const head = saturate(u.div(shape.y));
		const front = shape.x.mul(pow(max(float(1).sub(float(1).sub(head).mul(float(1).sub(head))), 1e-4), shape.z));
		const back = mix(shape.x, shape.x.mul(0.23), pow(smoothstep(shape.y.add(0.02), 1, u), 1.15));
		return mix(front, back, step(shape.y, u)) as Float;
	}

	private material() {
		const material = veiled(new NodeMaterial());
		material.side = DoubleSide;
		const at3 = attribute('fishAt', 'vec3') as Vec3;
		const u = at3.x as Float;
		const a = at3.y as Float;
		const part = at3.z as Float;
		const body = attribute('fishBody', 'vec4') as Vec4;
		const motion = attribute('fishMotion', 'vec4') as Vec4;
		const shape = attribute('fishShape', 'vec4') as Vec4;
		const fins = attribute('fishFins', 'vec4') as Vec4;
		const L = motion.z;
		const phase = motion.x;
		const turn = motion.y;
		const heading = body.w;
		const level = vec3(sin(heading), 0, cos(heading));
		// (nose down as it dives)
		const pose = attribute('fishPose', 'vec4') as Vec4;
		const pitch = pose.x;
		const ahead = level.mul(cos(pitch)).sub(vec3(0, sin(pitch), 0));
		const across = vec3(cos(heading), 0, sin(heading).negate());
		const up = level.mul(sin(pitch)).add(vec3(0, cos(pitch), 0));
		// How far aside its spine lies (× its length) : a wave down it, nothing at its head, more down to its tail ; turning, it
		// is bowed along its path, its head and its tail both to the inside (straight on past its body : never curled up)
		const bendAt = (at: Float) => {
			const reach = min(at, 1.3).add(0.12);
			const before = max(float(0.3).sub(at), 0);
			const behind = max(at.sub(0.3), 0);
			const bowed = min(behind, 0.75);
			return reach
				.mul(reach)
				.mul(sin(phase.sub(at.mul(5.2))))
				.mul(fins.w)
				.mul(pose.w)
				.add(pose.y.mul(before).mul(before).mul(0.5))
				.add(pose.z.mul(bowed.mul(bowed).add(behind.sub(bowed).mul(1.5))).mul(0.22)) as Float;
		};
		const isBody = step(part, 0.5);
		const isTail = step(0.5, part).mul(step(part, 1.5));
		const isFin = step(1.5, part).mul(step(part, 3.5));
		const isDorsal = step(3.5, part);

		// Body : an ellipse round its spine, a little taller than wide at the shoulders
		const w = Fishes.width(u, shape).mul(L);
		const bodyLocal = vec3(w.mul(cos(a)), w.mul(shape.w).mul(sin(a)), float(0.3).sub(u).mul(L));
		// Tail fin : a fan spread behind its end, forked, waving on with the spine
		const tailAt = float(1).add(u.mul(fins.x).mul(1.15));
		// (spreading from its narrow root, its two lobes longer than its middle : forked)
		const tailReach = u.mul(L.mul(fins.x)).mul(float(0.6).add(abs(a).mul(0.4)));
		const tailLocal = vec3(a.mul(L).mul(u.mul(fins.y).add(shape.x.mul(0.14))), sin(phase.mul(0.6).sub(u.mul(4)).add(a.mul(2))).mul(L).mul(u).mul(fins.x).mul(0.08), float(0.3 - 0.97).mul(L).sub(tailReach));
		// Pectoral fins : a pair of fans behind its head, sculling
		const sideOf = part.sub(2.5).sign();
		// (a rounded fan from its root at the body's side, swept back, sculling slowly)
		const finRoot = vec3(sideOf.mul(Fishes.width(float(0.26), shape).mul(L).mul(0.8)), L.mul(-0.03), float(0.3 - 0.26).mul(L));
		const sweep = float(0.75).add(sin(phase.mul(0.3).add(sideOf)).mul(0.22));
		const ray = sweep.add(a.mul(0.46));
		const finLocal = finRoot.add(
			vec3(sideOf.mul(cos(ray)), sin(phase.mul(0.3).add(sideOf.mul(1.3))).mul(0.25).mul(u), sin(ray).negate()).mul(
				u.mul(L).mul(fins.z).mul(float(1.3).sub(a.mul(a).mul(0.45)).sub(a.mul(0.22)))
			)
		);
		// Dorsal fin : a low crest along its back, rising and falling, leaning back
		const dorsalU = mix(float(0.32), float(0.66), u);
		const dorsalLocal = vec3(0, Fishes.width(dorsalU, shape).mul(L).mul(0.8).add(a.mul(L).mul(0.055).mul(sin(u.mul(3.1416)).max(0).pow(0.6))), float(0.3).sub(dorsalU).mul(L).sub(a.mul(L).mul(0.03)));

		const local = bodyLocal.mul(isBody).add(tailLocal.mul(isTail)).add(finLocal.mul(isFin)).add(dorsalLocal.mul(isDorsal)) as Vec3;
		// (each slice of it square to its spine there : bent, it keeps its girth)
		const along = u.mul(isBody).add(tailAt.mul(isTail)).add(isFin.mul(0.24)).add(dorsalU.mul(isDorsal)) as Float;
		const bend = bendAt(along).mul(L);
		const slope = bendAt(along.add(0.02) as Float).sub(bendAt(along.sub(0.02) as Float)).div(0.04);
		const square = float(1).div(slope.mul(slope).add(1).sqrt());
		const right = across.add(ahead.mul(slope)).mul(square);
		const forward = ahead.sub(across.mul(slope)).mul(square);
		// (seen through the face, it looks nearer than it is : a quarter higher, as the stems)
		const centre = vec3(body.x, body.y.mul(-0.75), body.z);
		material.positionNode = centre
			.add(across.mul(bend))
			.add(right.mul(local.x))
			.add(up.mul(local.y))
			.add(ahead.mul(local.z));
		const bodyNormal = right.mul(cos(a)).add(up.mul(sin(a).div(shape.w)));
		const vNormal = varying(normalize(mix(up, bodyNormal, isBody)));
		const vForward = varying(forward);
		const vRight = varying(right);
		const vU = varying(mix(u, tailAt, isTail));
		const vT = varying(u);
		const vA = varying(a);
		const vPart = varying(part);
		const vDepth = varying(body.y.sub(local.y.mul(cos(pitch))).add(local.z.mul(sin(pitch))));
		const vSkin = varying(motion.w);
		const vTurn = varying(abs(turn));
		// (from its eye, on its flank, looking aside : along it, round it ; smaller, farther back on a pointed snout)
		const pointed = smoothstep(0.9, 1.15, shape.z);
		const vEye = varying(vec2(u.sub(mix(float(0.088), float(0.17), pointed)), abs(cos(a)).acos().mul(sin(a).sign()).sub(0.2).mul(w.div(L)).mul(0.9)).mul(pointed.mul(1.1).add(1)));

		material.fragmentNode = Fn(() => {
			const round = normalize(vNormal) as Vec3;
			const kind = floor(vSkin.add(0.001));
			const seed = kind.mul(3.7).add(fract(vSkin).mul(9));
			const isSkin = step(vPart, 0.5);
			// Its scales : round, laid as tiles, each over the root of the next, staggered row to row ; smaller toward its tail
			const waist = max(vU.sub(0.45), 0);
			const long = vU.mul(33).add(waist.mul(waist).mul(44));
			const girth = vA.div(6.2832).sub(0.25).mul(SCALES);
			const column = floor(long);
			const stagger = mod(column, 2).mul(0.5);
			/** The scale over this point in a row : how far across it (-1..1), which it is round its body */
			const inRow = (shift: Float) => {
				const y = girth.add(shift);
				const id = floor(y.add(0.5));
				return [y.sub(id).mul(2), mod(id, SCALES)] as [Float, Float];
			};
			const [acrossTop, idTop] = inRow(stagger as Float);
			const [acrossNext, idNext] = inRow(float(0.5).sub(stagger) as Float);
			/** How near the free edge of the one on top (1 : on it, beyond : out on the next, in its shade) */
			const edge = length(vec2(fract(long), acrossTop));
			const top = step(edge, 1);
			const cell = mix(vec2(column.add(1), idNext), vec2(column, idTop), top) as Vec2;
			const acrossIt = mix(acrossNext, acrossTop, top);
			// (lost when too fine to see : never a moiré ; none on its bare head, before its gills)
			const fine = float(1).sub(smoothstep(0.3, 0.62, fwidth(vU).mul(36).max(fwidth(cos(vA)).mul(SCALES / 6.2832))));
			const gill = vU.sub(0.205).add(cos(vA).mul(cos(vA)).mul(0.028));
			const scaled = fine.mul(isSkin).mul(smoothstep(0, 0.02, gill)).toVar();
			const shimmer = hash2(cell, 41).sub(0.5).mul(scaled);
			// (its patches edged scale by scale, as a koi's are, never a smooth blot)
			const ragged = hash2(cell, 43).sub(0.5).mul(0.06).mul(scaled);
			const at = vec2(vU.mul(2.4), cos(vA).mul(0.75)).add(vec2(seed.mul(1.37), seed.mul(0.61))) as Vec2;
			const patch = texture(this.maps.noise, at.mul(0.55)).bias(float(1)).r.add(ragged);
			const second = texture(this.maps.noise, at.mul(0.6).add(0.37)).bias(float(1)).g.add(ragged);
			const ink = texture(this.maps.noise, at.mul(0.62).add(0.71)).bias(float(1)).r.add(ragged);
			const white = vec3(0.95, 0.92, 0.86);
			const red = vec3(0.86, 0.2, 0.05);
			const black = vec3(0.035, 0.035, 0.04);
			const reds = smoothstep(0.5, 0.56, patch);
			// Its coat ; its fins' own colour, how much of the body's they keep, how veiled ; how its scales shine
			const coat = white.toVar();
			const finTone = vec3(0.94, 0.9, 0.84).toVar();
			const finOwn = float(0.45).toVar();
			const veil = float(0.5).toVar();
			const metal = float(0.45).toVar();
			// (how dark the root of each scale is, under the one before : a net over its back)
			const net = float(0.3).toVar();
			// (along its back : 0 at its flanks, 1 on its spine)
			const spine = sin(vA).max(0);
			const is = (skin: number) => abs(kind.sub(skin)).lessThan(0.5);
			If(is(SKIN.kohaku), () => {
				coat.assign(mix(white, red, reds));
			})
				.ElseIf(is(SKIN.sanke), () => {
					coat.assign(mix(mix(white, red, reds), black, smoothstep(0.56, 0.6, ink).mul(0.95)));
				})
				.ElseIf(is(SKIN.showa), () => {
					coat.assign(mix(mix(black, white, smoothstep(0.52, 0.58, second)), red, smoothstep(0.54, 0.6, patch)));
				})
				.ElseIf(is(SKIN.ogon), () => {
					coat.assign(vec3(0.95, 0.6, 0.16).mul(second.mul(0.25).add(0.85)));
					metal.assign(1.25);
					net.assign(0.75);
				})
				.ElseIf(is(SKIN.ochiba), () => {
					coat.assign(mix(vec3(0.36, 0.43, 0.5), vec3(0.72, 0.36, 0.1), smoothstep(0.5, 0.56, patch)));
					net.assign(0.85);
				})
				.ElseIf(is(SKIN.comet), () => {
					// (red gold, one in three splashed with white)
					const splash = smoothstep(0.56, 0.6, patch).mul(step(0.66, fract(vSkin)));
					coat.assign(mix(vec3(0.97, 0.27, 0.03).mul(second.mul(0.3).add(0.85)), white, splash));
					finTone.assign(vec3(1, 0.5, 0.2));
					metal.assign(0.9);
				})
				.ElseIf(is(SKIN.rudd), () => {
					// (an olive back, silver flanks that flash as it turns)
					const flash = smoothstep(0.2, 0.9, vTurn);
					const back = smoothstep(0.55, 0.95, spine).mul(float(1).sub(flash.mul(0.55)));
					coat.assign(mix(vec3(0.86, 0.87, 0.8), vec3(0.34, 0.33, 0.17), back));
					finTone.assign(vec3(0.9, 0.16, 0.05));
					finOwn.assign(0.08);
					veil.assign(0.8);
					metal.assign(1.4);
					net.assign(0.6);
				})
				.ElseIf(is(SKIN.perch), () => {
					// (green, gold on its flanks, dark bars down from its back)
					const bars = smoothstep(0.15, 0.6, sin(vU.mul(38).add(patch.mul(1.6)))).mul(smoothstep(0.2, 0.3, vU)).mul(smoothstep(0.98, 0.9, vU));
					const green = mix(vec3(0.7, 0.62, 0.2), vec3(0.4, 0.45, 0.14), smoothstep(0.3, 0.9, spine));
					coat.assign(mix(green, vec3(0.05, 0.07, 0.04), bars.mul(0.95)));
					finTone.assign(vec3(0.95, 0.3, 0.05));
					finOwn.assign(0.1);
					veil.assign(0.85);
					metal.assign(0.75);
					net.assign(0.5);
				})
				.ElseIf(is(SKIN.pearl), () => {
					coat.assign(vec3(0.97, 0.96, 0.95).mul(second.mul(0.12).add(0.92)));
					finTone.assign(vec3(0.96, 0.97, 1));
					finOwn.assign(0.2);
					veil.assign(0.62);
					metal.assign(1.2);
				})
				.ElseIf(is(SKIN.golden), () => {
					// (bright to its fins' tips ; its body, of metal, is lit apart, below)
					coat.assign(vec3(1.5, 0.86, 0.12));
					finTone.assign(vec3(1.8, 0.8, 0.05));
					finOwn.assign(0.3);
					veil.assign(0.75);
					metal.assign(2.6);
					net.assign(0.55);
				})
				.Else(() => {
					// Sterlet : slate brown, a row of pale plates down its spine, another along each flank
					const row = (across: Float, wide: number, count: number) => {
						const along = abs(fract(vU.mul(count)).sub(0.5)).mul(2);
						return smoothstep(wide, wide * 0.35, abs(across).add(along.mul(wide * 0.8))).mul(smoothstep(0.2, 0.3, vU)).mul(smoothstep(1, 0.9, vU));
					};
					const plates = row(cos(vA) as Float, 0.34, 15).max(row(abs(cos(vA)).sub(0.86) as Float, 0.13, 30));
					coat.assign(mix(vec3(0.3, 0.265, 0.22).mul(second.mul(0.4).add(0.85)), vec3(0.85, 0.82, 0.74), plates.mul(0.9)));
					finTone.assign(vec3(0.5, 0.46, 0.4));
					// (a bare hide : its plates are all it wears)
					scaled.mulAssign(0);
				});
			let skin = coat as unknown as Vec3;
			// (paler beneath, a little darker along its back ; its scales : their free edge bright, the
			// root of the next in its shade, each its own faint lustre, fine rings of growth on the nearest)
			skin = skin.mul(mix(float(0.9), float(1.05), saturate(round.y.negate().mul(0.5).add(0.5)))) as Vec3;
			const under = float(1).sub(top).mul(smoothstep(1.5, 1, edge));
			const lip = top.mul(smoothstep(0.66, 0.9, edge));
			const rings = sin(edge.mul(30)).mul(top).mul(smoothstep(0.03, 0.012, fwidth(edge)));
			const worn = lip.mul(net.mul(0.2).add(0.1)).sub(under.mul(net.mul(0.55).add(0.16))).sub(top.mul(smoothstep(0.75, 0.1, edge)).mul(net).mul(0.2)).add(rings.mul(0.025));
			skin = skin.mul(float(1).add(worn.mul(scaled)).add(shimmer.mul(0.14))) as Vec3;
			// (its gill covers : a fine dark line behind its head)
			skin = skin.mul(float(1).sub(smoothstep(0.009, 0.002, abs(gill)).mul(isSkin).mul(smoothstep(0.97, 0.75, abs(sin(vA)))).mul(0.4))) as Vec3;
			// (each scale domed, its free edge rolled down, turned its own way : the light runs over them, one flashing here and
			// there ; a fin's rays, fine ridges)
			const onFin = step(0.5, vPart);
			const roll = mix(float(0.3), smoothstep(0.55, 1, edge).mul(-0.75).add(0.18), top);
			const n = normalize(
				round
					.add(vForward.mul(roll.mul(0.8).add(shimmer.mul(0.5)).mul(scaled)))
					.add(vRight.mul(acrossIt.mul(0.24).add(hash2(cell, 45).sub(0.5).mul(0.3)).mul(scaled).add(sin(vA.mul(22)).mul(0.22).mul(onFin))))
			) as Vec3;
			// Its head : its eyes, dark, a thin bronze ring, on its flanks ; two nostrils ; its brow a little darker, veined
			const brow = float(1).sub(smoothstep(-0.03, 0, gill)).mul(isSkin);
			const eyeOff = length(vEye);
			const eye = smoothstep(0.0145, 0.0128, eyeOff).mul(isSkin);
			const iris = mix(vec3(0.3, 0.22, 0.1), vec3(0.01, 0.01, 0.012), smoothstep(0.0115, 0.0098, eyeOff));
			const nostril = smoothstep(0.0062, 0.0035, length(vec2(vU.sub(0.036), abs(cos(vA)).sub(0.42).mul(0.07)))).mul(step(0, sin(vA))).mul(isSkin);
			const vein = texture(this.maps.noise, vec2(vU.mul(5), cos(vA).mul(0.6)).add(seed) as Vec2).bias(float(1)).b;
			skin = skin.mul(float(1).sub(brow.mul(vein.sub(0.35).max(0)).mul(0.35))).mul(float(1).sub(nostril.mul(0.65))) as Vec3;
			skin = mix(mix(skin, skin.mul(0.45), smoothstep(0.021, 0.014, eyeOff).mul(isSkin).mul(0.4)), iris, eye) as Vec3;
			// Fins : pale, veiled, their rays fine lines, their colour a breath of the body's
			const fin = step(0.5, vPart);
			// (the crest on its back darker, as the body's own colour folded)
			const rays = smoothstep(0.5, 1, abs(sin(vA.mul(11)))).mul(0.18);
			const finColor = mix(finTone, skin, finOwn).mul(float(1).sub(rays));
			const albedo = mix(mix(skin, finColor, fin), skin.mul(0.82), step(3.5, vPart)) as Vec3;

			// Lit under the water ; a sheen on its scales, caught one by one, never one smooth gloss
			const gloss = metal.mul(float(1).sub(fin)).mul(shimmer.mul(1.6).add(0.65)).mul(float(1).sub(under.mul(scaled).mul(0.7))) as Float;
			const lit = underWater(this.maps, albedo, n, vDepth as Float, gloss);
			const color = lit.color.toVar();
			If(is(SKIN.golden), () => {
				// (a gleam running down it now and then ; a point flashing here, then there, as it swims : a few at a time)
				const gleam = smoothstep(0.93, 1, sin(vU.mul(2.6).sub(pu.time.mul(1.5)))).mul(spine);
				const spots = vec2(vU.mul(13), vA.div(6.2832).mul(14)) as Vec2;
				const spot = floor(spots) as Vec2;
				const middle = vec2(hash2(spot, 51), hash2(spot, 52)).mul(0.5).add(0.25);
				const turn = sin(pu.time.mul(hash2(spot, 53).mul(1.6).add(1.3)).add(hash2(spot, 54).mul(40)));
				const point = smoothstep(0.42, 0.05, length(fract(spots).sub(middle))).mul(smoothstep(0.93, 1, turn));
				const flash = gleam.mul(0.2).add(point).mul(float(1).sub(eye));
				const gold = gilded(n, vDepth as Float, flash as Float).mul(worn.mul(scaled).mul(1.2).add(1));
				color.assign(mix(mix(gold, iris.mul(0.6), eye), color.mul(0.7).add(gold.mul(0.5)), fin));
			});
			// (its fins thin and veiled, fading out at their edges ; its outline lost into the water : turned away from the eye,
			// the body thins out)
			// (between its rays the membrane is thinner, the more the nearer its ragged edge)
			const membrane = smoothstep(0.1, 0.8, abs(sin(vA.mul(11)))).mul(vT).mul(0.45);
			const crest = step(3.5, vPart);
			const hem = smoothstep(1, 0.7, abs(vA)).mul(0.6).add(0.4).mul(smoothstep(1, 0.72, vT)).mul(float(1).sub(membrane));
			const seen = lit.seen.mul(mix(lit.facing.mul(0.98), mix(veil.mul(hem), veil.mul(0.6), crest), fin));
			If(seen.lessThan(0.01), () => {
				Discard();
			});
			return vec4(color, seen);
		})();
		return material;
	}

	public dispose() {
		this.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}

/** A fish's parts in one buffer : its body (rings round its spine), its tail fin, its two pectoral fins, its dorsal crest */
function fishGeometry() {
	/** Along it, around it, which part */
	const at: number[] = [];
	const index: number[] = [];
	const grid = (part: number, rows: number, columns: number, aFrom: number, aTo: number, closer = 1) => {
		const start = at.length / 3;
		for (let i = 0; i <= rows; i++) {
			for (let j = 0; j <= columns; j++) {
				at.push((i / rows) ** closer, aFrom + ((aTo - aFrom) * j) / columns, part);
			}
		}
		for (let i = 0; i < rows; i++) {
			for (let j = 0; j < columns; j++) {
				const k = start + i * (columns + 1) + j;
				index.push(k, k + columns + 1, k + 1, k + 1, k + columns + 1, k + columns + 2);
			}
		}
	};
	// (closer together at its snout, so it stays round)
	grid(0, 40, 28, 0, Math.PI * 2, 1.6);
	grid(1, 10, 14, -1, 1);
	grid(2, 5, 6, -1, 1);
	grid(3, 5, 6, -1, 1);
	grid(4, 10, 2, 0, 1);
	const geometry = new InstancedBufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(new Float32Array(at.length), 3));
	geometry.setAttribute('fishAt', new BufferAttribute(new Float32Array(at), 3));
	geometry.setIndex(index);
	return geometry;
}
