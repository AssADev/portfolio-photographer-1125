import type { PerspectiveCamera, Scene } from 'three/webgpu';

import type { Season } from '../../garden/seasons';
import type { Flora } from '../Flora';
import type { Ripples } from '../Ripples';
import type { Shadows } from '../Shadows';
import { pu } from '../looks';
import type { PondMaps } from '../water';

import { type Fear, type Surroundings } from './common';
import { Fishes } from './Fishes';
import { Frog } from './Frog';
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

/**
 * All that lives in the water : the fish (the koi all year round, each season's own), the newts in spring, the frog and
 * the turtle in summer, an otter crossing now and then. The season turning, each swims out of sight in its own time,
 * and only then do the next come in : none ever vanishes before one's eyes.
 */
export class PondLife {
	private readonly fishes: Fishes;
	private readonly shades = new Shades();
	private readonly newts: Newt[];
	private readonly frog: Frog;
	private readonly turtle: Turtle;
	private readonly otter: Otter;
	private readonly around: Surroundings;
	private readonly drops: { x: number; z: number; left: number }[] = [];
	private readonly pointer = { x: 0, z: 0, left: 0 };
	private season: Season = 'spring';
	private held = false;
	/** Those still to come in, when (s) ; below 0, there already */
	private coming: { when: number; enter: (there: boolean) => void }[] = [];

	constructor(scene: Scene, underScene: Scene, camera: PerspectiveCamera, ripples: Ripples, flora: Flora, shadows: Shadows, maps: PondMaps) {
		this.around = { view: new PondView(camera), ripples, shades: this.shades, flora, fears: [], company: [], pointer: null, threshold: 2, time: 0 };
		this.fishes = new Fishes(maps);
		this.newts = [new Newt(maps), new Newt(maps)];
		this.frog = new Frog(maps);
		this.turtle = new Turtle(maps);
		this.otter = new Otter(maps);
		underScene.add(this.shades.mesh, this.fishes.mesh, this.otter.bubbles);
		for (const { body } of [...this.newts, this.frog, this.turtle, this.otter]) {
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
			if (season !== 'summer') {
				this.frog.leave();
				this.turtle.leave();
			}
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
		[...this.newts, this.frog, this.turtle].forEach((beast) => beast.hide());
		this.otter.hold();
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

	/** A drop at (x, z) */
	public startle(x: number, z: number) {
		this.otter.startle(x, z);
		this.drops.push({ x, z, left: LURE });
		if (this.drops.length > 4) this.drops.shift();
	}

	/** The otter lies there (or a hand's breadth off) : nothing sprouts through it, nor over it */
	public taken(x: number, z: number) {
		return this.otter.under(x, z, 0.12);
	}

	/** The otter, where it is while it swims by */
	public get passing() {
		return this.otter.present ? this.otter.at : null;
	}

	/** The otter across, now (for `?debug`, the tests) */
	public cross(onBack?: boolean) {
		this.otter.cross(this.around, onBack);
	}

	/** Who is in the water, for the tests */
	public get census() {
		return {
			fish: this.fishes.census,
			newts: this.newts.filter((newt) => newt.present).length,
			frog: this.frog.present,
			turtle: this.turtle.present,
			otter: this.otter.present
		};
	}

	/** A frame ; `pointerAt` where the pointer lies on the water, if it does ; `slow` : the visitor asks for less motion */
	public update(delta: number, time: number, view: { x: number; z: number; extent: number }, pointerAt: { x: number; z: number } | null, slow: boolean) {
		const { around, shades, pointer, drops } = this;
		const dt = Math.min(delta, 1 / 20) * (slow ? 0.5 : 1);
		around.view.update(view.x, view.z);
		around.threshold = pu.iceThreshold.value;
		around.time = time;
		pointer.left -= delta;
		for (let i = drops.length - 1; i >= 0; i--) if ((drops[i].left -= delta) < 0) drops.splice(i, 1);
		const last = drops[drops.length - 1];
		around.pointer = pointerAt ?? last ?? null;
		const fears: Fear[] = (around.fears = []);
		if (pointer.left > 0) fears.push({ x: pointer.x, z: pointer.z, reach: POINTER.reach, from: 'pointer' });
		for (const drop of drops) if (drop.left > LURE - DROP.lasts) fears.push({ x: drop.x, z: drop.z, reach: DROP.reach, from: 'pointer' });
		if (this.otter.present) fears.push({ ...this.otter.at, reach: 0.5, from: 'otter' });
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
		this.newts.forEach((newt) => newt.update(dt, around));
		this.frog.update(dt, around);
		this.turtle.update(dt, around);
		this.otter.update(dt, around, !slow && !this.held);
		shades.end();
	}

	public dispose() {
		this.fishes.dispose();
		this.shades.dispose();
		[...this.newts, this.frog, this.turtle].forEach(({ body }) => body.dispose());
		this.otter.dispose();
	}
}
