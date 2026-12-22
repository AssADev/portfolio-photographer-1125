import type { PerspectiveCamera, Scene } from 'three/webgpu';

import { between } from '#utils/math.ts';
import { asked, lucky } from '#utils/secrets.ts';

import type { Season } from '../../garden/seasons';
import { cue } from '../../sound/cues';
import type { Flora } from '../Flora';
import type { Ripples } from '../Ripples';
import type { Shadows } from '../Shadows';
import { iceAt } from '../field';
import { pu } from '../looks';
import type { PondMaps } from '../water';

import { type Fear, type Surroundings } from './common';
import { Bubbles } from './Bubbles';
import { Crumbs } from './Crumbs';
import { Ducks } from './Ducks';
import { Fishes } from './Fishes';
import { Frog } from './Frog';
import { Fry } from './Fry';
import { Newt } from './Newt';
import { Otter } from './Otter';
import { Shades } from './Shades';
import { Turtle } from './Turtle';
import { PondView } from './view';

/** How long the pointer, once still, a drop, are still felt (s) ; how far (m) */
const POINTER = { lasts: 0.35, reach: 0.2 };
const DROP = { lasts: 0.7, reach: 0.34 };
/** A drop, for the curious (a finger has no pointer to follow) : how long they come to it (s) */
const LURE = 5;

/** The golden fish : one visit in so many, after how long (s) */
const TREASURE = { odds: 8, after: [25, 70] } as const;
/** The frog pressed this many times, others answer, each when (s), how far off (0..1) */
const CONCERT = { presses: 3, within: 9 };
const ANSWERS = [
	[1.7, 0.3],
	[2.6, 0.45],
	[3.1, 0.6],
	[4.4, 0.72],
	[5, 0.85],
	[6.7, 0.93],
	[8.2, 1]
] as const;

/** By night, all of them : how long (s), how many of each voice */
const CHOIR = { lasts: 15, toads: 5, frogs: 4 };
type Singer = { voice: 'toad' | 'croak'; x: number; z: number; far: number; next: number; every: number; until: number };

/** All that is to live in the water, shaped one after the other (each step one of them) */
export function* shapeCreatures(maps: PondMaps) {
	const fishes = new Fishes(maps);
	yield;
	const small = { fry: new Fry(), bubbles: new Bubbles(), crumbs: new Crumbs(maps) };
	yield;
	const newts = [new Newt(maps)];
	yield;
	newts.push(new Newt(maps));
	yield;
	const frog = yield* new Frog().shape(maps);
	yield;
	const turtle = yield* new Turtle().shape(maps);
	yield;
	const otter = yield* new Otter().shape(maps);
	yield;
	const ducks = yield* new Ducks().shape(maps);
	return { fishes, small, newts, frog, turtle, otter, ducks };
}
export type Creatures = ReturnType<typeof shapeCreatures> extends Generator<unknown, infer Made> ? Made : never;

/**
 * All that lives in the water : the fish (the koi all year round, each season's own), the newts in spring, the frog and
 * the turtle in summer, an otter crossing now and then. The season turning, each swims out of sight in its own time,
 * and only then do the next come in : none ever vanishes before one's eyes.
 */
export class PondLife {
	private readonly fishes: Fishes;
	private readonly shades = new Shades();
	private readonly fry: Fry;
	private readonly bubbles: Bubbles;
	private readonly crumbs: Crumbs;
	/** Since when there is nothing left to eat (s) ; those invited still there */
	private bare = 0;
	private invited = false;
	private readonly newts: Newt[];
	private readonly frog: Frog;
	private readonly turtle: Turtle;
	private readonly otter: Otter;
	private readonly ducks: Ducks;
	/** Until the golden fish comes (s) ; never, most visits */
	private treasure = Infinity;
	/** The frog's presses, one after another ; the others' answers to come : when (s), how far */
	private readonly presses: number[] = [];
	private answers: [when: number, far: number][] = [];
	/** By night, a whole choir : each its voice, from where, how far, when next, how often, until when (s) */
	private singers: Singer[] = [];
	private readonly around: Surroundings;
	private readonly drops: { x: number; z: number; left: number }[] = [];
	private readonly pointer = { x: 0, z: 0, left: 0 };
	private season: Season = 'spring';
	private held = false;
	/** Those still to come in, when (s) ; below 0, there already */
	private coming: { when: number; enter: (there: boolean) => void }[] = [];

	constructor(scene: Scene, underScene: Scene, camera: PerspectiveCamera, ripples: Ripples, flora: Flora, shadows: Shadows, creatures: Creatures) {
		this.around = { view: new PondView(camera), ripples, shades: this.shades, flora, fears: [], company: [], pointer: null, crumbs: [], whirls: [], threshold: 2, time: 0 };
		({ fry: this.fry, bubbles: this.bubbles, crumbs: this.crumbs } = creatures.small);
		({ fishes: this.fishes, newts: this.newts, frog: this.frog, turtle: this.turtle, otter: this.otter, ducks: this.ducks } = creatures);
		if (lucky('fish', TREASURE.odds)) this.treasure = asked('fish') ? 6 : between(...TREASURE.after);
		underScene.add(this.shades.mesh, this.fishes.mesh, this.fry.mesh, this.bubbles.mesh);
		scene.add(this.crumbs.mesh);
		shadows.cast(this.crumbs.mesh, null);
		for (const { body } of [...this.newts, this.frog, this.turtle, this.otter, this.ducks]) {
			underScene.add(body.under);
			if (body.underCoat) underScene.add(body.underCoat);
			if (!body.over) continue;
			scene.add(body.over);
			if (body.overCoat) {
				scene.add(body.overCoat);
				shadows.cast(body.overCoat, null);
			}
			shadows.cast(body.over, body.caster);
		}
	}

	/** `seen` : someone is looking (the others swim off, the new ones swim in) ; else, all at once */
	public setSeason(season: Season, seen: boolean) {
		this.season = season;
		this.fishes.setSeason(season, seen, this.around.view.narrow);
		if (seen) {
			if (season !== 'spring') this.newts.forEach((newt) => newt.leave());
			if (season !== 'summer') [this.frog, this.turtle].forEach((beast) => beast.leave());
		} else [...this.newts, this.frog, this.turtle].forEach((beast) => beast.hide());
		this.coming = [];
		if (!this.held) this.invite(seen ? 4.2 : -1);
	}

	private invite(delay: number) {
		const come = (after: number, enter: (there: boolean) => void) => this.coming.push({ when: delay < 0 ? -1 : delay + after, enter });
		if (this.season === 'spring') this.newts.slice(0, this.around.view.narrow ? 1 : 2).forEach((newt, i) => come(i * 3, (there) => newt.enter(this.around, there)));
		if (this.season === 'summer') {
			come(1.5, (there) => this.frog.enter(this.around, there));
			come(3, (there) => this.turtle.enter(this.around, there));
		}
	}

	/** Nothing in the water yet, nothing coming until `enter` */
	public hold() {
		this.held = true;
		this.coming = [];
		this.fishes.hold();
		this.fry.clear();
		this.crumbs.clear();
		this.singers = [];
		[...this.newts, this.frog, this.turtle].forEach((beast) => beast.hide());
		this.otter.hold();
		this.ducks.hold();
	}

	public enter(delay: number) {
		this.held = false;
		this.fishes.enter(delay, this.around.view.narrow);
		this.coming = [];
		this.invite(delay + 0.8);
	}

	/** The pointer passing at (x, z) on the water */
	public near(x: number, z: number) {
		Object.assign(this.pointer, { x, z, left: POINTER.lasts });
	}

	/** A drop at (x, z) ; whether it caught the golden fish */
	public startle(x: number, z: number) {
		this.otter.startle(x, z);
		this.ducks.startle(x, z);
		this.tease(x, z);
		this.drops.push({ x, z, left: LURE });
		if (this.drops.length > 4) this.drops.shift();
		return this.fishes.caught(x, z);
	}

	/** The frog pressed again and again : those of the ponds around answer it, farther and farther off */
	private tease(x: number, z: number) {
		const { frog, presses, around } = this;
		if (!frog.present || !frog.places.some(([fx, fz]) => Math.hypot(fx - x, fz - z) < 0.16)) return;
		presses.push(around.time);
		while (presses.length && around.time - presses[0] > CONCERT.within) presses.shift();
		if (presses.length < CONCERT.presses || this.answers.length || this.singers.length) return;
		presses.length = 0;
		if (pu.night.value > 0.6) return this.sing();
		this.answers = ANSWERS.map(([when, far]) => [around.time + when + between(-0.2, 0.2), far]);
	}

	/**
	 * The choir : a first toad, its one soft bell ; then the others, each in its turn from its own side, then the frogs over
	 * them, nearer and nearer ; then one after the other they fall silent, the first the last
	 */
	private sing() {
		const { around } = this;
		const now = around.time + 1.1;
		const count = CHOIR.toads + CHOIR.frogs;
		for (let i = 0; i < count; i++) {
			const voice = i === 0 || i % 2 || i > CHOIR.frogs * 2 ? 'toad' : 'croak';
			const [x, z] = around.view.somewhere();
			const t = i / (count - 1);
			this.singers.push({
				voice,
				x,
				z,
				far: Math.max(0.05, 0.75 - t * 0.55 + between(-0.12, 0.12)),
				next: now + t * CHOIR.lasts * 0.42,
				every: voice === 'toad' ? between(1.15, 1.75) : between(2.3, 3),
				until: now + CHOIR.lasts * (1 - t * 0.28)
			});
		}
	}

	private choir(time: number) {
		const { view, ripples, threshold } = this.around;
		this.singers = this.singers.filter((singer) => {
			if (time < singer.next) return true;
			const { voice, x, z, far, every } = singer;
			cue(voice, view.across(x, z), far);
			// (seen too : a ring where each one sings)
			if (iceAt(x, z, threshold) < 0.2) ripples.push(x, z, voice === 'toad' ? 0.02 : 0.03, voice === 'toad' ? 0.0026 : 0.0036);
			singer.next = time + every * between(0.97, 1.03);
			return singer.next < singer.until;
		});
	}

	/** A grain of food thrown at (x, z), from the hand over (fromX, fromZ) */
	public feed(x: number, z: number, fromX: number, fromZ: number) {
		this.crumbs.drop(x, z, fromX, fromZ);
		if (this.crumbs.size < 8 || this.invited) return;
		this.invited = true;
		this.fishes.invite(this.around.view.narrow);
	}

	/** The otter's flash, as it takes a picture */
	public get flash() {
		return this.otter.flash;
	}

	/** The otter lies there (or a hand's breadth off) : nothing sprouts through it, nor over it */
	public taken(x: number, z: number) {
		return this.otter.under(x, z, 0.12) || this.ducks.near(x, z);
	}

	/** The otter, where it is while it swims by */
	public get passing() {
		return this.otter.present ? this.otter.at : null;
	}

	/** Those on the water, for what falls to go around them */
	public get afloat() {
		return [...this.ducks.places, ...this.otter.places];
	}

	/** What the boat is told of the water */
	public get surroundings() {
		return this.around;
	}

	/** The otter across, now (for `?debug`, the tests) */
	public cross(onBack?: boolean) {
		this.otter.cross(this.around, onBack);
	}

	/** The ducks across, now (`family` : a duck and her ducklings) */
	public paddle(family?: boolean) {
		this.ducks.cross(this.around, this.season, family);
	}

	/** Who is in the water, for the tests */
	public get census() {
		return {
			fish: this.fishes.census,
			fry: this.fry.size,
			crumbs: this.crumbs.size,
			singers: this.singers.length,
			newts: this.newts.filter((newt) => newt.present).length,
			frog: this.frog.present,
			turtle: this.turtle.present,
			otter: this.otter.present,
			ducks: this.ducks.size
		};
	}

	/** A frame ; `pointerAt` where the pointer lies on the water, if it does ; `slow` : the visitor asks for less motion */
	public update(delta: number, time: number, view: { x: number; z: number; extent: number }, pointerAt: { x: number; z: number } | null, whirls: Surroundings['whirls'], slow: boolean) {
		const { around, shades, pointer, drops } = this;
		const dt = Math.min(delta, 1 / 20) * (slow ? 0.5 : 1);
		around.view.update(view.x, view.z);
		around.threshold = pu.iceThreshold.value;
		around.time = time;
		around.whirls = whirls;
		this.crumbs.update(delta, time, around.ripples);
		around.crumbs = this.crumbs.afloat;
		this.bare = this.crumbs.size ? 0 : this.bare + delta;
		if (this.invited && this.bare > 4) {
			this.invited = false;
			this.fishes.dismiss();
		}
		if (this.singers.length) this.choir(time);
		pointer.left -= delta;
		for (let i = drops.length - 1; i >= 0; i--) if ((drops[i].left -= delta) < 0) drops.splice(i, 1);
		const last = drops[drops.length - 1];
		around.pointer = pointerAt ?? last ?? null;
		const fears: Fear[] = (around.fears = []);
		if (pointer.left > 0) fears.push({ x: pointer.x, z: pointer.z, reach: POINTER.reach, from: 'pointer' });
		for (const drop of drops) if (drop.left > LURE - DROP.lasts) fears.push({ x: drop.x, z: drop.z, reach: DROP.reach, from: 'pointer' });
		if (this.otter.present) fears.push({ ...this.otter.at, reach: 0.5, from: 'otter' });
		for (const { x, z, reach } of this.ducks.places) fears.push({ x, z, reach, from: 'hunter' });
		const hunter = this.fishes.hunter;
		if (hunter) fears.push({ x: hunter.x, z: hunter.z, reach: 0.26, from: 'hunter' });

		around.company = [...this.newts, this.frog, this.turtle].filter((beast) => beast.present).flatMap((beast) => beast.places.map(([x, z]) => ({ who: beast, x, z })));
		this.fishes.join(around);
		this.coming = this.coming.filter((arrival) => {
			const there = arrival.when < 0;
			arrival.when -= delta;
			if (!there && arrival.when > 0) return true;
			arrival.enter(there);
			return false;
		});
		shades.begin();
		this.fishes.update(delta, around, view.extent, slow);
		this.fry.update(delta, around, this.season, !slow && !this.held);
		this.bubbles.update(delta, around, !slow && !this.held);
		this.newts.forEach((newt) => newt.update(dt, around));
		this.frog.update(dt, around);
		this.turtle.update(dt, around);
		// (never the two at once)
		this.otter.update(dt, around, !slow && !this.held && !this.ducks.present);
		this.ducks.update(dt, around, this.season, !slow && !this.held && !this.otter.present);
		if (!this.held && (this.treasure -= delta) < 0) {
			this.treasure = Infinity;
			this.fishes.treasure();
		}
		this.answers = this.answers.filter(([when, far]) => {
			if (time < when) return true;
			cue('croak', Math.random() * window.innerWidth, far);
			return false;
		});
		shades.end();
	}

	public dispose() {
		this.fishes.dispose();
		this.fry.dispose();
		this.bubbles.dispose();
		this.crumbs.dispose();
		this.shades.dispose();
		[...this.newts, this.frog, this.turtle].forEach(({ body }) => body.dispose());
		this.otter.dispose();
		this.ducks.dispose();
	}
}
