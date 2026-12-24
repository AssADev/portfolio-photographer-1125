import { Group, type PerspectiveCamera, Vector3 } from 'three/webgpu';

import { between, ease } from '#utils/math.ts';

import { cue } from '../sound/cues';
import { type Critter, Critters, GRASS, type Kind, curling, hopAlong, hopHigh, inTheGrass, turned, weighs } from './Critters';
import { type Heed, heedless, heeds } from './heed';
import { passing } from './world/passers';

/** Out of its burrow : its nose first, a look about (a little one : in no time), then all of it, a rabbit in one leap (s) ; how steep it comes up (rad), how high it is then, how much lower in the snow, no blade hiding it (units) */
const RISES = { nose: 0.55, looks: 1.15, glances: 0.45, out: 0.8, leaps: 0.62, steep: 1.05, high: 0.17, snow: 0.18 } as const;
/** Her little ones after her : the first, then each (s) */
const LITTLE = { first: 3.1, apart: 1.5 } as const;
/** How long it takes then to its place, to settle (s) ; a rabbit : in how long, how many leaps */
const COMES = 2.1;
const BOUNDS = 1.4;
const SITS = 0.9;
const LEAPS = 2;
/** Leaving : back down in the ground (s), how much later each (s) */
const DIVES = { lasts: 0.62, apart: 0.12 } as const;
/** Pressed : a rabbit's bounds back to its burrow (how long, s, how far, in its lengths, how high), a hedgehog's ball (how long, s) */
const BOUND = { lasts: 0.42, far: 0.62, high: 1.15 } as const;
const CURLED = [3.5, 6] as const;

type Guest = Critter & { hole: [number, number]; from: [number, number]; to: [number, number]; late: number; turns: number; own: number; rolls: number; peeks: number; bolts: Bolt | null; dives: number; high: number; heed: Heed };
/** Off to its burrow : how far through this bound (0..1), how many are left, from where to where */
type Bolt = { at: number; left: number; from: [number, number]; to: [number, number] };

const looksFor = ({ kind }: Critter) => (kind === 'hoglet' ? RISES.glances : RISES.looks);
const comesOut = ({ kind }: Critter) => (kind === 'rabbit' ? RISES.leaps : RISES.out);
/** All of it out of the ground, this long after its nose (s) */
const risen = (guest: Critter) => RISES.nose + looksFor(guest) + comesOut(guest);

/** How deep it is when nothing of it shows (units) */
const under = (size: number) => size * 0.62 + 0.06;

/**
 * On the 404's round of lawn, for one who keeps getting lost : someone comes up out of the ground and settles there, a
 * hedgehog the first time, then a young rabbit, then a hedgehog and her little ones ; the page left, they go back down in it
 */
export class Visitor {
	public readonly group = new Group();
	private readonly critters = new Critters();
	private readonly making: Generator<undefined, void>;
	private readonly guests: Guest[] = [];
	private readonly middle = new Vector3();
	private clock = 0;
	/** Going : for how long (s), none yet */
	private going = -1;

	/**
	 * `visit` : how many times one has come already (0 the first) ; `radius` : the round's (units) ; `tread` : the grass
	 * laid down under their feet
	 */
	constructor(
		visit: number,
		radius: number,
		private readonly tread: (x: number, z: number, radius: number, strength: number) => void
	) {
		const side = Math.random() < 0.5 ? 1 : -1;
		// (in front of the bar, never on it)
		const guest = (kind: Kind, size: number, x: number, z: number, late: number): Guest => ({
			kind,
			size: size * radius,
			// (its burrow, well inside the round)
			hole: [side * radius * 0.56, radius * 0.52],
			// (a rabbit lands well ahead of it, out in one leap)
			from: kind === 'rabbit' ? [side * radius * 0.34, radius * 0.61] : [side * radius * 0.56, radius * 0.52],
			to: [side * x * radius, z * radius],
			late,
			x: 0,
			y: 0,
			z: 0,
			heading: 0,
			walks: 0,
			leap: 0,
			sits: 0,
			look: 0,
			ball: 0,
			hop: { at: 1, high: 1, twist: 0 },
			own: 0,
			rolls: 0,
			peeks: 0,
			bolts: null,
			dives: 0,
			high: 0,
			heed: heedless(),
			climbs: 0,
			turns: -side * between(0.5, 0.9)
		});
		const which = visit % 3;
		if (which === 0) this.guests.push(guest('hedgehog', 0.56, -0.1, 0.8, 0));
		else if (which === 1) this.guests.push(guest('rabbit', 0.72, -0.1, 0.8, 0));
		else {
			this.guests.push(guest('hedgehog', 0.5, -0.38, 0.78, 0));
			// (one to three, each once the one before has left the burrow)
			[-0.02, 0.2, 0.4].slice(0, 1 + Math.floor(Math.random() * 3)).forEach((x, i) =>
				this.guests.push(guest('hoglet', [0.28, 0.25, 0.21][i], x, 0.78 + (i % 2) * 0.09, LITTLE.first + i * LITTLE.apart))
			);
		}
		this.making = this.critters.shape(
			this.guests.map(({ kind }) => kind),
			inTheGrass
		);
	}

	/** Shaped a little at a time, `later` between two */
	public async ready(later: () => Promise<void>) {
		while (!this.making.next().done) await later();
		this.group.add(this.critters.body.under);
		return this;
	}

	public get leaving() {
		return this.going >= 0;
	}

	/** They go back down in the ground, wherever they are */
	public leave() {
		if (this.leaving) return;
		this.going = 0;
		for (const guest of this.guests) [guest.rolls, guest.bolts, guest.high] = [0, null, guest.y];
	}

	/** One of them going, once it no longer `waits` ; whether it is still there */
	private dive(guest: Guest, delta: number, waits: boolean) {
		guest.ball = Math.max(0, guest.ball - delta / 0.4);
		guest.sits = Math.max(0, guest.sits - delta / 0.2);
		guest.look *= Math.exp(-delta * 8);
		heeds(guest, null, delta, false);
		guest.walks *= Math.exp(-delta * 8);
		guest.leap *= Math.exp(-delta * 12);
		const { hop } = guest;
		// (a hop under way ends first ; then, its nose down, its hind legs after it)
		if (hop && hop.at > 0.24 && hop.at < 1) {
			hop.at = Math.min(1, hop.at + delta / 0.3);
			return true;
		}
		if (waits || guest.ball > 0.35) return true;
		if (hop) [hop.at, hop.high, hop.twist] = [Math.min(0.24, (hop.at < 1 ? hop.at : 0.08) + delta * 0.7), 1, 0];
		guest.dives = Math.min(1, guest.dives + delta / DIVES.lasts);
		const { dives, size, heading } = guest;
		// (its nose down, its haunches up for an instant, then nothing of it)
		const before = guest.climbs ?? 0;
		guest.climbs = before + (1.15 * ease(dives * 2.2) - before) * (1 - Math.exp(-delta * 16));
		guest.y = guest.high + Math.sin(Math.min(1, dives * 2.5) * Math.PI) * size * 0.1 - ease((dives - 0.12) / 0.88) * (guest.high + under(size));
		const ahead = (delta / DIVES.lasts) * size * 0.75 * (1 - dives);
		guest.x += Math.sin(heading) * ahead;
		guest.z += Math.cos(heading) * ahead;
		return dives < 1;
	}

	/** A frame of their going ; whether any of them is still there */
	public run(delta: number, time: number, camera: PerspectiveCamera) {
		this.going += delta;
		if (!this.clock) return false;
		let there = false;
		this.guests.forEach((guest, i) => {
			there = this.dive(guest, delta, this.going < i * DIVES.apart) || there;
			if (guest.y > 0) weighs(guest, this.tread);
		});
		this.critters.stand(this.guests, delta, time, camera);
		return there;
	}

	/** Startled, it bounds back to its burrow, and down in it */
	private bolt(guest: Guest, bolt: Bolt, delta: number) {
		const { hop } = guest;
		if (!hop) return;
		guest.sits = Math.max(0, guest.sits - delta / 0.12);
		if (!bolt.left) return void this.dive(guest, delta, false);
		bolt.at = Math.min(1, bolt.at + delta / BOUND.lasts);
		const { at, from, to } = bolt;
		const along = hopAlong(at);
		const way = Math.atan2(to[0] - from[0], to[1] - from[1]);
		guest.x = from[0] + (to[0] - from[0]) * along;
		guest.z = from[1] + (to[1] - from[1]) * along;
		guest.heading += turned(guest.heading, way) * (1 - Math.exp(-delta * 13));
		guest.leap = hopHigh(at) * BOUND.high;
		[hop.at, hop.high] = [at, BOUND.high];
		if (at < 1) return;
		bolt.left--;
		[bolt.at, bolt.from] = [0, to];
		bolt.to = [to[0] * 2 - from[0], to[1] * 2 - from[1]];
		guest.high = guest.y;
	}

	/** `middle` : the round's, on the ground ; `grown` : how much of it is there (0..1) ; `snowing` : under the snow ; `pointer` : on the ground */
	public update(delta: number, time: number, middle: Vector3, grown: number, snowing: boolean, pointer: Vector3 | null, camera: PerspectiveCamera) {
		if (grown < 0.97 && this.clock === 0) return void (this.group.visible = false);
		const first = this.clock === 0;
		this.group.visible = true;
		this.middle.copy(middle);
		this.clock += delta;
		for (const guest of this.guests) {
			if (guest.bolts) {
				this.bolt(guest, guest.bolts, delta);
				if (guest.y > 0) weighs(guest, this.tread);
				continue;
			}
			// (rolled up, it goes no farther ; each its own time)
			guest.rolls -= delta;
			const rolls = guest.rolls > 0;
			curling(guest, rolls, delta);
			if (!rolls && guest.ball < 0.12) guest.own += delta;
			const up = guest.own - guest.late - risen(guest);
			const hops = guest.kind === 'rabbit';
			const lasts = hops ? BOUNDS : COMES;
			const t = Math.max(0, Math.min(1, up / lasts));
			// (a little arc, slowing as it comes to its place ; a rabbit by leaps, a breath between two)
			const beat = t * LEAPS;
			const air = hops && t > 0 && t < 1 ? beat % 1 : 1;
			const k = hops ? Math.min(1, (Math.floor(beat) + hopAlong(t > 0 && t < 1 ? air : 0)) / LEAPS) : 1 - (1 - t) ** 1.7;
			const at = (s: number) => {
				const [ax, az] = guest.from;
				const [bx, bz] = guest.to;
				return [ax + (bx - ax) * s, az + (bz - az) * s + Math.sin(s * Math.PI) * 0.07] as const;
			};
			const [x, z] = at(k);
			const [nx, nz] = at(Math.min(1, k + 0.02));
			const settled = ease((up - lasts) / SITS);
			const way = k < 0.985 ? Math.atan2(nx - x, nz - z) : guest.heading;
			// (settled, it turns aside, half toward the one who looks)
			const want = settled > 0 ? guest.turns : way;
			const off = Math.atan2(Math.sin(want - guest.heading), Math.cos(want - guest.heading));
			guest.heading = first ? way : guest.heading + off * (1 - Math.exp(-delta * (settled ? 2.4 : 9)));
			guest.x = middle.x + x;
			guest.z = middle.z + z;
			// (up out of the ground : its nose, a look about, then the rest of it, forward)
			const since = guest.own - guest.late;
			const nose = ease(since / RISES.nose);
			const comes = Math.max(0, Math.min(1, 1 + up / comesOut(guest)));
			const out = hops ? ease(comes / 0.5) : ease(comes);
			const low = -under(guest.size) + nose * (RISES.high - (snowing ? RISES.snow : 0) + under(guest.size));
			guest.y = low + (GRASS - low) * out;
			guest.climbs = -RISES.steep * (1 - out);
			const short = hops ? (1 - hopAlong(comes)) * guest.size * 0.6 : (1 - out) * guest.size * 0.4;
			guest.x -= Math.sin(guest.heading) * short;
			guest.z -= Math.cos(guest.heading) * short;
			guest.walks = t > 0 && t < 1 ? Math.min(1, (1 - t) * 5) * (1 - ease(guest.ball * 2)) : out > 0.05 && out < 1 ? 0.7 : 0;
			// (a hedgehog turns on its feet, by small steps)
			if (!hops && settled > 0 && guest.ball < 0.06) guest.walks = Math.max(guest.walks, Math.min(0.5, Math.abs(off) * 0.9 - 0.05));
			guest.leap = hops && air < 1 ? hopHigh(air) : 0;
			if (guest.hop && comes < 1) {
				// (out in one leap)
				guest.leap = hopHigh(comes) * BOUND.high;
				[guest.hop.at, guest.hop.high] = [comes || 1, BOUND.high];
			} else if (guest.hop) [guest.hop.at, guest.hop.high, guest.hop.twist] = [air, 1, 0];
			guest.sits = settled;
			heeds(guest, pointer, delta, settled > 0.5 && guest.ball < 0.12);
			guest.look = Math.sin(time * 0.7 + guest.late * 5) * Math.sin(time * 0.29 + guest.late) * 0.9;
			// (this way, that way, before it comes out)
			if (out < 1) guest.look = Math.sin((since - RISES.nose) * 4.6) * 0.9 * nose * (1 - out);
			if (guest.y > 0) weighs(guest, this.tread);
		}
		this.critters.stand(this.guests, delta, time, camera);
		// (gone home : no one left)
		if (this.guests.every(({ dives }) => dives >= 1)) {
			this.group.visible = false;
			passing([]);
		}
	}

	/** Pressed on the ground at (x, z), seen from `eye` : the rabbit is off to its burrow, the hedgehogs roll up */
	public press(x: number, z: number, eye: Vector3, across: number) {
		if (!this.clock || this.leaving) return;
		const beyond = eye.y / (eye.y - GRASS - 0.15);
		const met = this.guests.find(
			(guest) =>
				!guest.bolts &&
				guest.own - guest.late > risen(guest) &&
				Math.hypot(eye.x + (guest.x - eye.x) * beyond - x, eye.z + (guest.z - eye.z) * beyond - z) < guest.size * 0.55
		);
		if (!met) return;
		cue('grass', across);
		if (met.kind === 'rabbit') {
			const { x: fx, z: fz, size } = met;
			const [hx, hz] = [this.middle.x + met.hole[0], this.middle.z + met.hole[1]];
			const left = Math.max(1, Math.round(Math.hypot(hx - fx, hz - fz) / (size * BOUND.far)));
			met.bolts = { at: 0, left, from: [fx, fz], to: [fx + (hx - fx) / left, fz + (hz - fz) / left] };
			return;
		}
		// (those already out)
		for (const guest of this.guests) if (guest.own - guest.late > risen(guest)) guest.rolls = between(...CURLED);
	}

	public dispose() {
		this.critters.dispose();
	}
}
