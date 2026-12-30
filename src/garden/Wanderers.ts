import type { Mesh, PerspectiveCamera } from 'three/webgpu';
import { Vector3 } from 'three/webgpu';

import { between, ease } from '#utils/math.ts';
import { asked } from '#utils/secrets.ts';

import {
	type Critter,
	Critters,
	GRASS,
	type Kind,
	curling,
	hopHigh,
	inTheGrass,
	isHopper,
	runAlong,
	turned,
	weighs
} from './Critters';
import type { Moment } from './Secrets';
import { type Heed, heedless, heeds } from './heed';
import { pressedAt } from './pressed';
import { clearSpot, reachAside } from './view';
import { offSheets } from './world/Fauna';
import { passing } from './world/passers';

/** How long before the first, between two (s) ; how long one stays where it stops */
const LIFE = { first: [24, 45], next: [60, 120], rests: [12, 19], grazes: [14, 22] } as const;
/** From nose to tail (units) */
const SIZE: Record<Kind, number> = { rabbit: 0.86, squirrel: 0.62, hedgehog: 0.62, hoglet: 0.3 };
/** Her little ones, none as large as another */
const YOUNG = [1.12, 1, 0.84] as const;
/**
 * A hedgehog trots (units/s), never evenly : a spell at one pace, the next at another (a share of it), a halt now and
 * then to smell about (s). Its little ones keep so far behind it, and from one another ; they dawdle, then run after it
 */
const TROT = 0.46;
const SPELLS = { pace: [0.62, 1.3], lasts: [0.7, 2.1], halts: [0.6, 1.5], odds: 0.3 } as const;
const BEHIND = { first: 0.56, next: 0.36 } as const;
const DAWDLES = { every: [1.6, 4.5], lasts: [0.35, 1.1], runs: 2.2 } as const;
type Span = readonly [number, number];
type Stride = { lasts: number; far: number; high: number };
type Gait = Record<'hops' | 'bounds' | 'shuffles' | 'leaps', Stride> & {
	every: Span;
	halts: { odds: number; lasts: Span; breath: Span };
};
/**
 * A rabbit goes by hops : how long (s), how far (units), how high ; it bounds away ; grazing, it `shuffles` a little farther
 * now and then ; pressed, it `leaps` straight up first. A squirrel darts, lower, twice as quick. Both stop short on their
 * way (`halts` : one hop in how many, how long)
 */
const GAITS: Record<'rabbit' | 'squirrel', Gait> = {
	rabbit: {
		hops: { lasts: 0.5, far: 0.5, high: 0.8 },
		bounds: { lasts: 0.42, far: 1.05, high: 1.2 },
		shuffles: { lasts: 0.46, far: 0.2, high: 0.4 },
		leaps: { lasts: 0.72, far: 0.6, high: 2.5 },
		every: [4.5, 8],
		halts: { odds: 0.3, lasts: [0.5, 1.2], breath: [0.02, 0.14] }
	},
	squirrel: {
		hops: { lasts: 0.34, far: 0.48, high: 0.55 },
		bounds: { lasts: 0.3, far: 0.8, high: 0.8 },
		shuffles: { lasts: 0.28, far: 0.17, high: 0.25 },
		leaps: { lasts: 0.4, far: 0.5, high: 1.3 },
		every: [8, 14],
		halts: { odds: 0.2, lasts: [0.6, 1.9], breath: [0, 0.02] }
	}
};
const gaitOf = (kind: Kind) => GAITS[kind === 'squirrel' ? 'squirrel' : 'rabbit'];
/** A pause between two hops too short to be one (s) : it runs on */
const RUNS_ON = 0.03;
/** As fast as it turns about at most (rad/s) */
const SPINS = 13;
/** How far past the edge of the screen all of it is out of sight, its tail too (in its lengths) */
const clears = (kind: Kind) => (kind === 'squirrel' ? 1.35 : 1);
/** In a ball, how long (s) */
const CURLED = [3.5, 6] as const;

type Walker = Critter & {
	out: boolean;
	/** Curled up until (s), from (s) */
	until: number;
	from: number;
	peeks: number;
	/** Its pace for a while (a share of its trot), how long still (s) */
	pace: number;
	spell: number;
	/** At rest : which way it turns to next ; a little one's place by its mother, which way from her, how far */
	aim: number;
	apart: number;
	own: number;
	heed: Heed;
};

const _v = new Vector3();

/**
 * Now and then, a hedgehog, a young rabbit or a squirrel comes out of the grass at one side of the screen, goes round the prints,
 * stops for a while, and goes on. Pressed : the hedgehog rolls up into a ball, the two others leap and bound away.
 */
export class Wanderers {
	private readonly critters = new Critters();
	private readonly party: Walker[];
	/** Those out, the first of them leading the others along its own way */
	private out: Walker[] = [];
	private readonly trail: [x: number, z: number][] = [];
	private wait = (['rabbit', 'squirrel', 'hedgehog', 'hoglets'] as const).some(asked) ? 2 : between(...LIFE.first);
	private does: 'comes' | 'rests' | 'goes' = 'comes';
	private readonly goal = new Vector3();
	private side = 1;
	private hand = 1;
	private age = 0;
	private left = 0;
	private clock = 0;
	/**
	 * The hop it is in : how far through it (1 : on the ground), how long, how high, from where to where ; as fast as it was
	 * going, whether it runs on after it (`runAlong`), its speed then (units/s), how long it rests
	 */
	private readonly hop = {
		at: 1,
		lasts: 1,
		high: 1,
		twist: 0,
		from: [0, 0],
		to: [0, 0],
		into: 0,
		onto: 0,
		speed: 0,
		rest: 0
	};
	private flees = false;
	private leaps = false;

	constructor(private readonly tread: (x: number, z: number, radius: number, strength: number) => void) {
		this.party = (['rabbit', 'squirrel', 'hedgehog', 'hoglet', 'hoglet', 'hoglet'] as Kind[]).map((kind) => ({
			kind,
			size: 1e-4,
			x: 0,
			y: -9,
			z: 0,
			heading: 0,
			walks: 0,
			leap: 0,
			sits: 0,
			look: 0,
			ball: 0,
			hop: isHopper(kind) ? this.hop : undefined,
			out: false,
			until: 0,
			from: 0,
			peeks: 0,
			pace: 1,
			spell: 0,
			aim: 0,
			apart: 0,
			own: Math.random() * 100,
			heed: heedless()
		}));
	}

	/** Shaped a little at a time, before anything else is asked of it */
	public *shape() {
		yield* this.critters.shape(
			this.party.map(({ kind }) => kind),
			inTheGrass
		);
	}

	/** (there once shaped) */
	public get mesh(): Mesh {
		return this.critters.body.under;
	}

	/** Out there now, for the tests */
	public get census() {
		return this.out.map(({ kind, x, z, ball, leap, heed }) => ({
			kind,
			x,
			z,
			ball,
			leap,
			heed: heed.much,
			does: this.does
		}));
	}

	/** One of them out there : too quick, a hop three tenths of a second, for a lawn drawn at rest */
	public get isAbout() {
		return this.out.length > 0;
	}

	public update({ delta, time, open, night, snowing, focus, camera, pointer }: Moment) {
		this.clock = time;
		if (!open) return this.leave();
		if (!this.out.length) {
			this.mesh.visible = false;
			if ((this.wait -= delta) < 0) this.come(night, snowing, focus, camera);
			if (!this.out.length) return;
		}
		const dt = Math.min(delta, 1 / 20);
		const [first] = this.out;
		this.age += dt;
		if (
			this.does === 'comes' &&
			(Math.hypot(this.goal.x - first.x, this.goal.z - first.z) < 0.3 || this.age > 22)
		) {
			this.does = 'rests';
			this.left = isHopper(first.kind) ? between(...LIFE.grazes) : between(...LIFE.rests);
			this.hop.rest = between(...gaitOf(first.kind).every);
		}
		if (this.does === 'rests' && !this.curled(first) && (this.left -= dt) < 0) this.go(focus, camera);
		// (fleeing or in a ball, it minds nothing)
		for (const one of this.out) heeds(one, pointer, dt, !this.flees && !this.curled(one));
		if (isHopper(first.kind)) this.hops(first, dt);
		else {
			this.trots(first, dt);
			this.followed(first, dt);
		}
		for (const one of this.out) {
			const still =
				(this.does === 'rests' || (isHopper(one.kind) && one.heed.much > 0.3)) &&
				one.walks < 0.1 &&
				one.ball < 0.1 &&
				(!isHopper(one.kind) || this.hop.at === 1);
			one.sits += ((still ? 1 : 0) - one.sits) * (1 - Math.exp(-dt * (still ? 3 : 9)));
			one.look = Math.sin(time * 0.7 + one.size * 40) * Math.sin(time * 0.29 + one.size * 9) * 0.9;
			const rolls = time > one.from && time < one.until;
			curling(one, rolls, dt);
			weighs(one, this.tread);
		}
		// (out of sight, on its way or left behind : gone)
		const seen = _v.set(first.x, GRASS, first.z).project(camera);
		const last = this.out[this.out.length - 1];
		const gone =
			this.does === 'goes' &&
			Math.abs(last.x - focus.x) >
				reachAside(camera, focus, Math.abs(seen.y) > 1 ? 0 : seen.y) + last.size * clears(last.kind);
		if (gone || Math.abs(seen.y) > 1.5) return this.leave();
		this.critters.stand(this.party, dt, time, camera);
	}

	private come(night: boolean, snowing: boolean, focus: Vector3, camera: PerspectiveCamera) {
		// (hedgehogs sleep all winter, and go out at night more than by day)
		const family = asked('hoglets') || (!asked('hedgehog') && Math.random() < 0.35);
		const hedgehog =
			asked('hedgehog') ||
			asked('hoglets') ||
			(!asked('rabbit') && !asked('squirrel') && !snowing && Math.random() < (night ? 0.75 : 0.4));
		const [rabbit, squirrel, mother, ...little] = this.party;
		// (a squirrel sleeps at night, never all winter)
		const darts = asked('squirrel') || (!asked('rabbit') && !night && Math.random() < 0.5);
		// (one to three little ones, any of them)
		const [many, spared] = [1 + Math.floor(Math.random() * 3), Math.floor(Math.random() * 3)];
		const brood = little.map((_, i) => little[(spared + i) % 3]).slice(0, many);
		const party = hedgehog ? [mother, ...(family ? brood : [])] : [darts ? squirrel : rabbit];
		const size = SIZE[party[0].kind];
		// (nowhere to stop in sight, between the prints : not now)
		const spot = clearSpot(focus, camera, size * 0.5 + 0.3);
		if (!spot) return void (this.wait = 12);
		this.goal.copy(spot);
		this.side = spot.x < focus.x ? -1 : 1;
		const [x, z] = [
			focus.x + this.side * (reachAside(camera, focus, 0) + size * 0.8 * clears(party[0].kind)),
			spot.z + between(-0.3, 0.3)
		];
		const heading = Math.atan2(spot.x - x, spot.z - z);
		this.trail.length = 0;
		party.forEach((one, i) => {
			const behind = i ? BEHIND.first + (i - 1) * BEHIND.next : 0;
			Object.assign(one, {
				out: true,
				size: SIZE[one.kind] * (one.kind === 'hoglet' ? YOUNG[little.indexOf(one)] : 1),
				x: x - Math.sin(heading) * behind,
				y: GRASS,
				z: z - Math.cos(heading) * behind,
				heading,
				walks: 0,
				leap: 0,
				sits: 0,
				ball: 0,
				until: 0,
				from: 0,
				peeks: 0,
				pace: 1,
				spell: between(0.8, 2),
				aim: heading,
				apart: 0,
				heed: heedless()
			});
		});
		for (let far = 1.6; far >= 0; far -= 0.04)
			this.trail.push([x - Math.sin(heading) * far, z - Math.cos(heading) * far]);
		Object.assign(this.hop, { at: 1, onto: 0, speed: 0, rest: 0.2 });
		this.flees = this.leaps = false;
		this.does = 'comes';
		this.age = 0;
		this.out = party;
	}

	/** On its way out, by the side it is nearer to */
	private go(focus: Vector3, camera: PerspectiveCamera) {
		const [first] = this.out;
		this.does = 'goes';
		this.age = 0;
		this.side = first.x < focus.x ? -1 : 1;
		this.goal.set(focus.x + this.side * (reachAside(camera, focus, 0) + 4), GRASS, first.z + between(-0.8, 0.8));
	}

	private leave() {
		this.mesh.visible = false;
		if (!this.out.length) return;
		for (const one of this.out) Object.assign(one, { out: false, size: 1e-4, y: -9 });
		passing([]);
		this.out = [];
		this.wait = between(...LIFE.next);
	}

	private curled(one: Walker) {
		return this.clock < one.until || one.ball > 0.12;
	}

	/** Toward its goal, round the sheets : the least turn that is clear, by the same hand as before if it can */
	private way({ x, z, size }: Walker, far: number) {
		const want = Math.atan2(this.goal.x - x, this.goal.z - z);
		const margin = size * 0.36;
		// (a sheet slid over it : straight out)
		if (!offSheets(x, z, margin * 0.6)) return want;
		for (let i = 0; i < 26; i++) {
			const way = want + (i % 2 ? this.hand : -this.hand) * Math.ceil(i / 2) * 0.22;
			if (
				![0.35, 0.7, 1].every((k) =>
					offSheets(x + Math.sin(way) * far * k, z + Math.cos(way) * far * k, margin)
				)
			)
				continue;
			if (i > 1) this.hand = i % 2 ? this.hand : -this.hand;
			return way;
		}
		return want;
	}

	private trots(one: Walker, dt: number) {
		const curled = this.curled(one);
		const goes = this.does !== 'rests' && !curled && one.heed.much < 0.3;
		if (one.heed.much > 0.3) one.aim = one.heading;
		else if ((one.spell -= dt) < 0) {
			if (this.does === 'rests') {
				// (it turns a little on the spot, to what it smells next)
				one.aim = one.heading + between(-1, 1);
				one.spell = between(3, 6.5);
			} else {
				const halts = one.pace > 0 && Math.random() < SPELLS.odds;
				one.pace = halts ? 0 : between(...SPELLS.pace);
				one.spell = halts ? between(...SPELLS.halts) : between(...SPELLS.lasts);
			}
		}
		if (goes) {
			// (never quite straight, where there is room)
			const way = this.way(one, 0.8);
			const strays =
				way + (Math.sin(this.clock * 1.1 + one.own) + Math.sin(this.clock * 0.47 + one.own * 2)) * 0.2;
			const free = offSheets(one.x + Math.sin(strays) * 0.5, one.z + Math.cos(strays) * 0.5, one.size * 0.4);
			one.aim = free ? strays : way;
		}
		const off = curled ? 0 : turned(one.heading, one.aim);
		const steps = Math.abs(off) > 0.05 ? Math.min(0.5, 0.2 + Math.abs(off) * 0.6) : 0;
		const want = goes ? Math.max(one.pace, steps) : curled ? 0 : steps;
		one.walks += (want - one.walks) * (1 - Math.exp(-dt * (want > one.walks ? 4 : 6)));
		if (curled) one.walks = Math.min(one.walks, 1 - ease(one.ball * 3));
		one.heading += Math.max(-1.9, Math.min(1.9, off * 2.6)) * dt * Math.min(1, one.walks * 2);
		// (turning about, it hardly gets on)
		const gets =
			TROT * one.walks * dt * (goes ? Math.max(0.15, Math.cos(off)) * Math.min(1, one.pace * 2 + 0.1) : 0.12);
		one.x += Math.sin(one.heading) * gets;
		one.z += Math.cos(one.heading) * gets;
	}

	private hops(one: Walker, dt: number) {
		const { hop } = this;
		const gait = gaitOf(one.kind);
		if (hop.at < 1) {
			const at = hop.at + dt / hop.lasts;
			hop.at = Math.min(1, at);
			this.hopped(one);
			const off = turned(one.heading, Math.atan2(hop.to[0] - hop.from[0], hop.to[1] - hop.from[1]));
			one.heading += Math.max(-SPINS * dt, Math.min(SPINS * dt, off * (1 - Math.exp(-dt * 10))));
			if (hop.at < 1) return;
			// (stopped where it meant to run on : there at last, or something near)
			if (this.does === 'rests') Object.assign(hop, { rest: between(...gait.every), onto: 0 });
			if (!hop.onto) return;
			// (what is left of this frame, it is already in the next hop : not one lost on the ground between two)
			dt = (at - 1) * hop.lasts;
		}
		one.leap = 0;
		// (something near : it stays there, all ears, until it is used to it or it has gone)
		const minds = one.heed.much > 0.3 && !this.flees;
		if (minds) hop.rest = Math.max(hop.rest, 0.35);
		one.walks = this.does === 'rests' || minds ? 0 : 0.6;
		if (minds) hop.onto = 0;
		if (!hop.onto && !this.leaps && (hop.rest -= dt) > 0) return;
		const shuffles = !this.leaps && !this.flees && this.does === 'rests';
		const kind = shuffles ? gait.shuffles : this.leaps ? gait.leaps : this.flees ? gait.bounds : gait.hops;
		const near = this.does === 'comes' ? Math.hypot(this.goal.x - one.x, this.goal.z - one.z) : Infinity;
		const far = Math.min(kind.far * between(0.8, 1.15), near);
		const way = shuffles ? one.heading + between(-0.9, 0.9) : this.way(one, far);
		if (
			shuffles &&
			!offSheets(one.x + Math.sin(way) * far * 1.6, one.z + Math.cos(way) * far * 1.6, one.size * 0.45)
		)
			return void Object.assign(hop, { rest: 0.6, onto: 0 });
		hop.from = [one.x, one.z];
		hop.to = [one.x + Math.sin(way) * far, one.z + Math.cos(way) * far];
		hop.lasts = kind.lasts;
		hop.high = kind.high;
		hop.twist = this.leaps ? (Math.random() < 0.5 ? 1 : -1) : 0;
		// (two or three together, then it stops, ears up)
		hop.rest = this.flees
			? 0
			: between(...(Math.random() < gait.halts.odds ? gait.halts.lasts : gait.halts.breath));
		hop.into = hop.onto && !this.leaps ? Math.min(2, (hop.speed * hop.lasts) / far) : 0;
		hop.onto = !shuffles && hop.rest < RUNS_ON && near - far > 0.3 ? 1 : 0;
		hop.speed = far / hop.lasts;
		hop.at = hop.into ? Math.min(0.5, dt / hop.lasts) : 0;
		this.leaps = false;
		this.hopped(one);
	}

	/** Where it is by now in its hop */
	private hopped(one: Walker) {
		const { hop } = this;
		const along = runAlong(hop.at, hop.into, hop.onto);
		one.x = hop.from[0] + (hop.to[0] - hop.from[0]) * along;
		one.z = hop.from[1] + (hop.to[1] - hop.from[1]) * along;
		one.leap = hopHigh(hop.at) * hop.high;
	}

	/** Its little ones in its steps, each at its own distance */
	private followed(first: Walker, dt: number) {
		const { trail } = this;
		const end = trail[trail.length - 1];
		if (Math.hypot(first.x - end[0], first.z - end[1]) > 0.03) trail.push([first.x, first.z]);
		if (trail.length > 160) trail.splice(0, trail.length - 160);
		const stays = this.does === 'rests' && !this.curled(first);
		this.out.slice(1).forEach((one, i) => {
			const curled = this.curled(one);
			let left = BEHIND.first + i * BEHIND.next;
			let [x, z] = [first.x, first.z];
			for (let k = trail.length - 1; k >= 0 && left > 0; k--) {
				const long = Math.hypot(trail[k][0] - x, trail[k][1] - z);
				const share = long > left ? left / long : 1;
				[x, z] = [x + (trail[k][0] - x) * share, z + (trail[k][1] - z) * share];
				left -= long;
			}
			// (its own line, a little to one side of hers)
			const aside = Math.sin(this.clock * 0.8 + one.own) * 0.09;
			[x, z] = [x + Math.cos(first.heading) * aside, z - Math.sin(first.heading) * aside];
			one.spell -= dt;
			if (stays) {
				// (she stops : each comes up beside her, and has its own affairs about there)
				if (one.spell < 0 || !one.apart) {
					const fan = (i - (this.out.length - 2) / 2) * 1.5;
					one.aim = first.heading + Math.PI + fan + between(-0.55, 0.55);
					one.apart = (first.size + one.size) * 0.5 + between(0.03, 0.24);
					one.spell = between(3, 7);
				}
				const [px, pz] = [first.x + Math.sin(one.aim) * one.apart, first.z + Math.cos(one.aim) * one.apart];
				if (offSheets(px, pz, one.size * 0.5)) [x, z] = [px, pz];
			} else {
				one.apart = 0;
				if (one.spell < 0) {
					one.pace = one.pace > 0 ? 0 : 1;
					one.spell = one.pace ? between(...DAWDLES.every) : between(...DAWDLES.lasts);
				}
			}
			const away = Math.hypot(x - one.x, z - one.z);
			const idle =
				curled ||
				one.heed.much > 0.4 ||
				away < (stays ? (one.walks > 0.2 ? 0.03 : 0.1) : 0.02) ||
				(!stays && !one.pace && away < 0.5);
			const off = turned(one.heading, Math.atan2(x - one.x, z - one.z));
			const pace = idle ? 0 : Math.min(DAWDLES.runs, 0.3 + away * (stays ? 3 : 5)) * Math.max(0.2, Math.cos(off));
			one.walks += (pace - one.walks) * (1 - Math.exp(-dt * 7));
			if (curled) one.walks = Math.min(one.walks, 1 - ease(one.ball * 3));
			if (!idle) one.heading += Math.max(-4.5, Math.min(4.5, off * 6)) * dt * Math.min(1, one.walks * 2);
			const gets = Math.min(TROT * one.walks * dt, idle ? 0.004 : away);
			one.x += Math.sin(one.heading) * gets;
			one.z += Math.cos(one.heading) * gets;
			// (never one upon another)
			if (curled) return;
			for (const other of this.out) {
				if (other === one) continue;
				const [dx, dz] = [one.x - other.x, one.z - other.z];
				const far = Math.hypot(dx, dz) || 1e-3;
				const room = (one.size + other.size) * 0.44 - far;
				if (room <= 0) continue;
				const push = Math.min(room, dt * 0.5) / far;
				one.x += dx * push;
				one.z += dz * push;
			}
		});
	}

	/** Pressed on the ground at (x, z), seen by `camera` : one of them or not */
	public press(x: number, z: number, camera: PerspectiveCamera, focus: Vector3) {
		const met = this.out.find((one) => {
			const [px, pz] = pressedAt(camera.position, one.x, GRASS + one.size * (0.1 + one.leap * 0.2), one.z);
			const [dx, dz] = [x - px, z - pz];
			// (longer than it is wide, but in a ball)
			const [ahead, aside] = [Math.sin(one.heading), Math.cos(one.heading)];
			const along = dx * ahead + dz * aside;
			const spare = Math.min(Math.abs(along), one.size * 0.2 * (1 - one.ball));
			return Math.hypot(Math.abs(along) - spare, dx * aside - dz * ahead) < Math.max(0.2, one.size * 0.42);
		});
		if (!met) return false;
		if (isHopper(met.kind)) {
			this.flees = this.leaps = true;
			this.go(focus, camera);
			return true;
		}
		// (one rolls up, and the others at once after it)
		for (const one of this.out) {
			const late = one === met ? 0 : Math.hypot(one.x - met.x, one.z - met.z) * 0.3 + between(0.04, 0.3);
			if (this.clock > one.until) one.from = this.clock + late;
			one.until = this.clock + between(...CURLED) + late;
		}
		return true;
	}

	public dispose() {
		this.critters.dispose();
	}
}
