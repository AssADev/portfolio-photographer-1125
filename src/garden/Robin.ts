import { fwidth, mix, saturate, sin, smoothstep, step, vec3 } from 'three/tsl';
import { Matrix4, type Mesh, type PerspectiveCamera, Vector3 } from 'three/webgpu';

import { between, ease } from '#utils/math.ts';
import { asked, isChristmas } from '#utils/secrets.ts';

import { Beast, type Tint } from '../pond/life/Beast';
import { cue } from '../sound/cues';
import { GRASS, createShade, inTheGrass, ruffled } from './Critters';
import type { Moment } from './Secrets';
import type { Float, Vec3 } from './shared';
import { clearSpot, reachAside } from './view';
import { offSheets } from './world/Fauna';

/** How long before the first, between two (s) ; how long it stays (s) ; how long it flies in, crouches, flies off (s) */
const LIFE = { first: [14, 30], next: [70, 150], stays: [16, 30], lands: 2.05, crouch: 0.15, flies: 1.6 } as const;
/** From its bill to the end of its tail (units) */
const SIZE = 0.62;
/** A pointer this near (units) : off it goes */
const SHY = 0.95;
/** A hop : how long (s), when its feet leave the ground, when they are back (0..1), how far, how high (units) */
const HOP = { lasts: 0.27, from: 0.24, to: 0.76, far: [0.1, 0.24], high: 0.075 } as const;
/** What it does between its hops */
type Act = 'pecks' | 'bows' | 'preens' | 'ruffles' | 'sings';
/** One stroke of its bill at the ground : when its bill is down (s), how far aside it aims (rad) */
type Strike = { at: number; aim: number };
/** A stroke : how long down, how long its bill stays there, how long back up (s) */
const STROKE = { down: 0.075, holds: 0.05, up: 0.13 } as const;
/** Where its hips are, from the middle of its body (up, ahead) : it tips over them, its feet where they are */
const HIPS = [-0.1, -0.02] as const;
/** How far it leans back, standing (rad) */
const UPRIGHT = 0.42;
/** Where they are as it stands */
const HIPS_AT = [
	HIPS[0] * Math.cos(UPRIGHT) + HIPS[1] * Math.sin(UPRIGHT),
	-HIPS[0] * Math.sin(UPRIGHT) + HIPS[1] * Math.cos(UPRIGHT)
];

/** What a point is made of, told by its tint's mark : bare, down, a soft feather, a stiff one */
const BARE = 0;
const DOWN = 0.25;
const SOFT = 0.5;
const STIFF = 1;

const OLIVE = [0.21, 0.145, 0.074];
const RUSSET = [0.27, 0.165, 0.078];
const UMBER = [0.06, 0.04, 0.026];
const BUFF = [0.46, 0.33, 0.18];
const ORANGE = [0.7, 0.16, 0.018];
const EMBER = [0.88, 0.31, 0.055];
const ASH = [0.32, 0.27, 0.2];
const PEARL = [0.8, 0.77, 0.7];

const mixed = (a: readonly number[], b: readonly number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
const tinted = (tint: readonly number[], mark: number, k = 1): Tint => [tint[0] * k, tint[1] * k, tint[2] * k, mark];
const step01 = (from: number, to: number, x: number) => ease((x - from) / (to - from));

/** How much light reaches into its plumage there : dark under it, under its wings */
const hollow = (p: Vector3, n: Vector3) => {
	const under = 0.78 + 0.22 * step01(-0.95, 0.25, n.y);
	const flank = 1 - 0.4 * step01(0.1, 0.145, Math.abs(p.x)) * step01(0.05, -0.03, p.y) * step01(0.14, 0.04, p.z);
	return under * flank;
};

type Paint = (t: number, angle: number) => Tint;
type Skin = ReturnType<Beast['loft']>;

const _p = new Vector3();
const _n = new Vector3();
const _w = new Vector3();
const _b = new Vector3();
const _still = new Matrix4();

/**
 * In the snow, now and then (at Christmas, for sure) : a robin flies in, lands near a print, hops about, pecks, looks at
 * you with one eye, sings a little, and is off as soon as the pointer comes near
 */
export class Robin {
	private readonly body = new Beast();
	private readonly bones: Record<'root' | 'head' | 'tail', number> & {
		folded: number[];
		open: number[];
		legs: number[];
	} = {
		root: 0,
		head: 0,
		tail: 0,
		folded: [],
		open: [],
		legs: []
	};
	private readonly shade = createShade(1);
	private does: 'away' | 'comes' | 'stays' | 'goes' = 'away';
	private wait = asked('robin') ? 1.5 : isChristmas() ? between(6, 12) : between(...LIFE.first);
	private readonly from = new Vector3();
	private readonly to = new Vector3();
	/** What its flight bends toward, on its way */
	private readonly bend = new Vector3();
	private readonly at = new Vector3();
	private readonly pointer = new Vector3();
	private heading = 0;
	private clock = 0;
	private stays = 0;
	private beat = 0;
	private life = 0;
	/**
	 * How it holds itself, each gliding to what it should be : its lean and roll (rad), standing, its wings open, braking, its
	 * legs held out (0..1), sunk on them, puffed up, its wings raised
	 */
	private readonly now = { pitch: 0, roll: 0, stand: 0, spread: 1, brake: 0, sink: 0, reach: 0, puff: 0, lift: 0 };
	/** Its hop : how far through it (1 : standing), from where to where, when the next, how many to come */
	private readonly hop = { at: 1, from: [0, 0], to: [0, 0], rest: 1, turn: 0, more: 2 };
	/** Its head : where it looks (it turns at once, as birds do), until when */
	private readonly gaze = { turn: 0, tilt: 0, wantTurn: 0, wantTilt: 0, left: 0 };
	/** What it is busy with : for how long (s), on which side */
	private act: { what: Act; at: number; lasts: number; side: number; strikes: Strike[] } | null = null;
	private sings = 3;

	/** `tread` : the grass laid down under its feet, under the wind of its wings */
	constructor(private readonly tread: (x: number, z: number, radius: number, strength: number) => void) {}

	/** Shaped a little at a time */
	public *shape(): Generator<undefined, void> {
		const { body, bones } = this;
		const root = (bones.root = body.joint(-1, [0, 0, 0]));
		const head = (bones.head = body.joint(root, [0, 0.1, 0.13]));
		// (one skin from its tail to its bill : its back runs up into its nape, its breast into its chin, and all of it turns
		// with its head, less and less down its neck : little by little, or it creases ;
		// its spine rises as gently, or its back folds into itself)
		const hull: [z: number, y: number, wide: number, up: number, down: number, turns: number][] = [
			[-0.3, 0.05, 0.003, 0.003, 0.003, 0],
			[-0.28, 0.048, 0.04, 0.03, 0.032, 0],
			[-0.2, 0.036, 0.086, 0.072, 0.08, 0],
			[-0.1, 0.018, 0.135, 0.118, 0.137, 0],
			[-0.005, 0.028, 0.156, 0.127, 0.176, 0.05],
			[0.075, 0.052, 0.154, 0.127, 0.186, 0.18],
			[0.13, 0.08, 0.139, 0.129, 0.169, 0.39],
			[0.168, 0.107, 0.114, 0.12, 0.127, 0.63],
			[0.197, 0.133, 0.106, 0.114, 0.1, 0.84],
			[0.228, 0.155, 0.104, 0.102, 0.085, 1],
			[0.263, 0.168, 0.09, 0.087, 0.07, 1],
			[0.293, 0.17, 0.058, 0.055, 0.049, 1],
			[0.31, 0.167, 0.025, 0.024, 0.024, 1],
			[0.316, 0.165, 0.003, 0.003, 0.003, 1]
		];
		const last = hull.length - 1;
		/** Read along the hull's sections, evenly between two of them */
		const along = (stops: number[], s: number) => {
			const i = Math.max(0, Math.min(stops.length - 2, Math.floor(s)));
			return stops[i] + (stops[i + 1] - stops[i]) * Math.max(0, Math.min(1, s - i));
		};
		/** How far round it (sine) its orange climbs : its breast, the sides of its neck, round its eye, over its brow */
		const CLIMBS = [0.1, 0.1, 0.1, 0.1, 0.12, 0.14, 0.16, 0.2, 0.3, 0.56, 0.86, 1.3, 1.4, 1.4];
		let coat!: Paint;
		const skin = body.loft(
			hull.map(([z, y, wide, up, down, turns]) => ({
				at: [0, y, z],
				wide,
				up,
				down,
				bone: root + (head - root) * turns
			})),
			52,
			32,
			(coat = (t, a) => {
				const up = Math.sin(a);
				const s = t * last;
				// (white under its belly, buff down its flanks, olive over its back, its crown a little warmer)
				const under = step01(-0.05, -0.5, up);
				const flank = Math.min(1, 4 * under * (1 - under)) * 0.6;
				const climbs = along(CLIMBS, s);
				const bib = (more: number) =>
					step01(0.1, -0.1, up - climbs - more * 0.32) *
					step01(3.7 - more, 4.5 - more, s + Math.min(0, up) * 0.5);
				const breast = bib(0);
				// (a blue-grey hem round it, hardly any over its brow)
				const hem = bib(1) * (1 - breast) * 0.6 * step01(-0.15, 0.3, up) * (1 - 0.8 * step01(0.45, 0.85, up));
				const glow = mixed(ORANGE, EMBER, 0.42 + 0.2 * Math.sin(a * 3 + t * 21));
				const back = mixed(OLIVE, RUSSET, step01(7, 9, s) * step01(0.3, 0.9, up) * 0.5);
				return tinted(
					mixed(mixed(mixed(mixed(back, PEARL, under), BUFF, flank), glow, breast), ASH, hem),
					SOFT
				);
			})
		);
		// (its eye, set in its cheek where its skin is)
		skin(9.6 / last, 0.085, _p, _n);
		const eye = { x: _p.x, y: _p.y, z: _p.z, r: 0.021 };
		yield;
		yield* this.plume(skin, coat, 15000, 0.062, [0.05, 0.965], {
			eye,
			crown: (t) => step01(6.2, 8.6, t * last),
			// (none under its tail, nor under its folded wings, which they would pierce)
			bare: ({ x, y, z }) =>
				(z < -0.17 && y < 0.07) || (Math.abs(x) > 0.095 && y > -0.005 && y < 0.1 && z > -0.2 && z < 0.09)
		});
		yield;
		for (const side of [1, -1]) {
			// (its eye, a black bead sunk in its feathers, a small glint in it, its lid dark round it)
			body.ball(
				[side * (eye.x - 0.009), eye.y, eye.z],
				[0.0095, eye.r * 1.16, eye.r * 1.16],
				head,
				() => tinted(mixed(UMBER, ORANGE, 0.22), BARE, 0.8),
				14
			);
			body.ball(
				[side * (eye.x - 0.006), eye.y, eye.z],
				[eye.r * 0.56, eye.r, eye.r],
				head,
				(n) => {
					const glint = Math.exp(-(((n.y - 0.5) / 0.13) ** 2) - ((n.z - 0.25) / 0.13) ** 2) * 0.55;
					return [0.012 + glint, 0.007 + glint, 0.005 + glint, BARE];
				},
				18
			);
		}
		// (its bill, fine)
		for (const [y, thick, tone] of [
			[0.164, 0.0125, 1],
			[0.156, 0.009, 0.7]
		])
			body.loft(
				[0, 0.35, 0.75, 1].map((k) => ({
					at: [0, y - k * k * 0.006, 0.301 + k * 0.088],
					wide: 0.0125 * (1 - k * 0.93),
					up: thick * (1 - k * 0.93),
					bone: head
				})),
				12,
				12,
				() => [0.035 * tone, 0.028 * tone, 0.024 * tone, BARE]
			);
		const tail = (bones.tail = body.joint(root, [0, 0.045, -0.22]));
		for (let i = -3; i <= 3; i++) {
			_p.set(i * 0.0125, 0.05 - Math.abs(i) * 0.004, -0.2);
			_n.set(i * 0.05, 1, 0).normalize();
			_w.set(i * 0.05, 0, -1);
			body.feather(
				_p,
				_n,
				_w,
				{ long: 0.29 - (Math.abs(i) - 1.5) ** 2 * 0.006, wide: 0.024, lift: 0.012 },
				tail,
				tinted(mixed(OLIVE, UMBER, 0.62), STIFF)
			);
		}
		for (const side of [1, -1]) {
			// (its wing folded along its flank ; the same, open, for its flight : one of the two at a time)
			const folded = body.joint(root, [side * 0.13, 0.08, 0.09]);
			bones.folded.push(folded);
			let pinion!: Paint;
			const wing = body.loft(
				(
					[
						[0.115, 0.108, 0.066, 0.003, 0.003, 0.003],
						[0.1, 0.122, 0.066, 0.026, 0.028, 0.046],
						[0.02, 0.146, 0.068, 0.032, 0.04, 0.08],
						[-0.09, 0.13, 0.07, 0.032, 0.038, 0.072],
						[-0.2, 0.084, 0.07, 0.028, 0.026, 0.042],
						[-0.29, 0.046, 0.068, 0.013, 0.011, 0.016],
						[-0.31, 0.04, 0.066, 0.002, 0.002, 0.002]
					] as const
				).map(([z, x, y, wide, up, down]) => ({ at: [side * x, y, z], wide, up, down, bone: folded })),
				20,
				16,
				(pinion = (t) => tinted(mixed(RUSSET, UMBER, 0.25 + step01(0.2, 0.75, t) * 0.6), SOFT))
			);
			yield* this.plume(wing, pinion, 1200, 0.05, [0.04, 0.46], { wing: side });
			// (its coverts, each tipped with a buff spot : a faint bar across its wing)
			for (let i = 0; i < 10; i++) {
				const k = i / 9;
				const bone = wing(0.3 + k * 0.1, side > 0 ? 0.16 - k * 0.3 : 0.34 + k * 0.3, _p, _n);
				_w.set(-side * 0.2, -0.02, -1);
				_p.addScaledVector(_n, 0.005);
				body.feather(
					_p,
					_n,
					_w,
					{ long: 0.084, wide: 0.018, lift: 0.03 },
					bone,
					tinted(mixed(BUFF, RUSSET, 0.15), SOFT)
				);
				_p.addScaledVector(_n, 0.003);
				body.feather(
					_p,
					_n,
					_w,
					{ long: 0.068, wide: 0.021, lift: 0.03 },
					bone,
					tinted(mixed(OLIVE, UMBER, 0.5), SOFT)
				);
			}
			for (let i = 0; i < 9; i++) {
				const k = i / 8;
				const bone = wing(0.34 + k * 0.2, side > 0 ? 0.12 - k * 0.2 : 0.38 + k * 0.2, _p, _n);
				_w.set(-side * (0.24 + k * 0.05), 0.06 + k * 0.05, -1);
				body.feather(
					_p,
					_n,
					_w,
					{ long: 0.19 + k * 0.03, wide: 0.023, lift: 0.03 },
					bone,
					tinted(mixed(OLIVE, UMBER, 0.6 + k * 0.35), STIFF)
				);
			}
			const open = body.joint(root, [side * 0.1, 0.1, 0.09]);
			bones.open.push(open);
			for (let i = 0; i < 17; i++) {
				const k = i / 16;
				_p.set(side * (0.1 + k * 0.27), 0.1 + Math.sin(k * Math.PI) * 0.012, 0.1 + Math.sin(k * 2.6) * 0.045);
				_n.set(side * -0.05, 1, 0).normalize();
				_w.set(side * k ** 2.2 * 1.35, 0, -1);
				body.feather(
					_p,
					_n,
					_w,
					{ long: 0.19 + Math.sin(k * 2.4) * 0.065, wide: 0.027, lift: 0.015 },
					open,
					tinted(mixed(OLIVE, UMBER, 0.3 + k * 0.5), STIFF)
				);
				if (i % 2) continue;
				_p.y += 0.007;
				_w.set(side * k * 0.7, 0, -1);
				body.feather(_p, _n, _w, { long: 0.095, wide: 0.032, lift: 0.03 }, open, tinted(OLIVE, STIFF));
			}
			// (its legs, thin, brown ; three toes ahead, one behind)
			const leg = body.joint(root, [side * 0.055, -0.1, -0.02]);
			bones.legs.push(leg);
			const shin = (from: [number, number, number], to: [number, number, number], r: number) =>
				body.loft(
					[0, 0.5, 1].map((k) => ({
						at: from.map((v, axis) => v + (to[axis] - v) * k) as [number, number, number],
						wide: r,
						up: r,
						bone: leg
					})),
					4,
					7,
					() => [0.12, 0.06, 0.035, BARE]
				);
			const foot: [number, number, number] = [side * 0.06, -0.265, 0.05];
			shin([side * 0.055, -0.1, -0.02], [side * 0.058, -0.17, -0.035], 0.011);
			shin([side * 0.058, -0.17, -0.035], foot, 0.0075);
			for (const [x, z] of [
				[-0.035, 0.07],
				[0, 0.085],
				[0.035, 0.07],
				[0, -0.06]
			])
				shin(foot, [foot[0] + x, foot[1] - 0.005, foot[2] + z], 0.006);
		}
		yield;
		const mesh = body.dress('Robin', (tint, at, _rest, mark) => this.paint(tint, at, mark), inTheGrass);
		mesh.renderOrder = 1.4;
		mesh.add(this.shade.mesh);
	}

	/**
	 * Its plumage : fine silky feathers lying close, hardly told one from the next, and wisps of down between them, laid the
	 * way they grow (back from its bill over its face, down its breast, toward its tail elsewhere), but not over its eyes.
	 * Each is a little its own tint, and takes its colour from a little aside : where two colours meet they mingle
	 */
	private *plume(
		skin: Skin,
		paint: Paint,
		many: number,
		long: number,
		[from, to]: [number, number],
		{
			eye,
			bare,
			crown,
			wing
		}: {
			eye?: { x: number; y: number; z: number; r: number };
			bare?: (p: Vector3) => boolean;
			/** (how much a point of it is its head : its feathers lie back from its bill, shorter) */
			crown?: (t: number) => number;
			/** (over a folded wing, the side it is on : all of them back along it, its front edge too) */
			wing?: number;
		} = {}
	): Generator<undefined, void> {
		for (let i = 0; i < many; i++) {
			// (a few at a time : never a frame late)
			if (i % 1100 === 1099) yield;
			const down = i % 5 > 2;
			const t = from + (to - from) * ((i + Math.random()) / many);
			const turn = (i * 0.61803) % 1;
			const bone = skin(t, turn, _p, _n);
			const off = eye ? Math.hypot(Math.abs(_p.x) - eye.x, _p.y - eye.y, _p.z - eye.z) / eye.r : 9;
			if (off < 1.12 || bare?.(_p)) continue;
			if (wing) _w.set(_n.z > 0.5 ? wing * 0.6 : -wing * 0.2, 0.02, -1);
			else _w.set(_p.x * 0.4, -0.05 - Math.max(0, _n.z) * 2.4, -1 + Math.max(0, _n.z));
			_w.normalize();
			const high = crown?.(t) ?? 0;
			if (high > 0) _w.lerp(_b.set(_p.x * 1.6, (_p.y - 0.16) * 1.6, _p.z - 0.33).normalize(), high).normalize();
			_w.x += between(-0.2, 0.2);
			_w.y += between(-0.2, 0.2);
			// (short under its chin, in the shade of its bill : they would stick out in the sun)
			const chin = high * step01(0.25, -0.35, _n.y);
			const shaded = hollow(_p, _n) * (1 - 0.5 * chin);
			ruffled(_n, (down ? 0.12 : 0.07) * (1 - (crown?.(t) ?? 0) * 0.5));
			const [r, g, b] = paint(t + between(-0.025, 0.025), turn * Math.PI * 2 + between(-0.2, 0.2));
			// (short and close round its eye, longer over its body)
			// (silky over its breast)
			const own =
				long *
				(1 - high * 0.42) *
				(1 - 0.22 * step01(0.1, 0.6, _n.z)) *
				(1 - 0.5 * chin) *
				between(0.72, 1.2) *
				Math.min(1, off * 0.3) *
				(down ? 0.95 : 1);
			this.body.feather(
				_p,
				_n,
				_w,
				down
					? {
							long: own,
							wide: own * 0.085,
							lift: between(0.05, 0.13) * (1 - high * 0.75),
							pointed: true,
							round: 0.14
						}
					: {
							long: own,
							wide: own * between(0.11, 0.16),
							lift: between(0.02, 0.06) * (1 - high * 0.75),
							round: 0.14
						},
				bone,
				tinted([r, g, b], down ? DOWN : SOFT, between(0.91, 1.09) * shaded)
			);
		}
	}

	/**
	 * A soft feather, downy : dark in the shade of the one over it, its barbs fine, its tip lighter ; a stiff one, its
	 * quill dark, its fringe buff
	 */
	private paint(tint: Vec3, at: Vec3, mark: Float) {
		const isFeather = step(1.5, at.z);
		// (kept within the feather : at its very tip it would run past, a bright dot)
		const [aside, along] = [at.x.clamp(-1, 1), saturate(at.y)];
		const own = saturate(at.z.sub(2));
		const told = smoothstep(3, 1.1, fwidth(aside)) as Float;
		const barbs = sin(along.mul(34).sub(aside.abs().mul(9)).add(own.mul(40))).mul(0.05);
		const lit = mix(0.74, 1.05, smoothstep(0.1, 0.8, along))
			.add(barbs)
			.add(smoothstep(0.5, 1, aside.abs()).mul(0.03));
		const soft = tint.mul(mix(0.92, lit, told)).mul(own.sub(0.5).mul(0.12).add(1));
		const fluff = tint.mul(mix(0.78, 0.94, along)).mul(own.sub(0.5).mul(0.16).add(1));
		const edge = smoothstep(0.62, 0.92, aside.abs()).max(smoothstep(0.93, 0.99, along));
		const web = tint.mul(mix(0.4, 0.95, smoothstep(0, 0.1, aside.abs()))).mul(barbs.mul(1.4).add(1));
		const stiff = mix(web, vec3(0.46, 0.31, 0.15), edge.mul(0.62)).mul(own.sub(0.5).mul(0.2).add(1));
		// (its skin, where it shows between them : in their shade)
		const skin = tint.mul(mix(1, 0.72, step(0.4, mark)));
		return mix(skin, mix(mix(fluff, soft, step(0.4, mark)), stiff, smoothstep(0.7, 0.8, mark)), isFeather) as Vec3;
	}

	/** (there once shaped) */
	public get mesh(): Mesh {
		return this.body.under;
	}

	/** Out there : it hops too quickly for a lawn drawn at rest */
	public get isAbout() {
		return this.does !== 'away';
	}

	/** What it is at, for the tests */
	public get census() {
		return {
			does: this.does,
			act: this.act?.what,
			x: this.at.x,
			y: this.at.y,
			z: this.at.z,
			heading: this.heading
		};
	}

	public update({ delta, open, snowing, focus, camera, pointer }: Moment) {
		if (!open || (!snowing && this.does === 'away')) return this.leave();
		const dt = Math.min(delta, 1 / 20);
		if (pointer) this.pointer.copy(pointer);
		else this.pointer.set(1e3, 0, 1e3);
		if (this.does === 'away') {
			this.mesh.visible = false;
			if ((this.wait -= delta) < 0) this.come(focus, camera);
			return;
		}
		this.clock += dt;
		if (this.does === 'stays') {
			this.stays -= dt;
			const seen = _w.copy(this.at).project(camera);
			if (
				this.stays < 0 ||
				!snowing ||
				Math.abs(seen.x) > 0.97 ||
				Math.abs(seen.y) > 0.94 ||
				Math.hypot(this.pointer.x - this.at.x, this.pointer.z - this.at.z) < SHY
			)
				this.go(focus, camera);
			else this.potter(dt);
		} else if (this.fly(dt, camera)) return;
		this.pose(dt);
		// (light : the blades barely give under its feet, and part under the wind of its wings as it brakes)
		const { at, now } = this;
		const over = at.y - GRASS;
		if (over < 0.06) this.tread(at.x, at.z, SIZE * 0.2, 0.55 * (1 - Math.max(0, over) / 0.06));
		else if (over < 0.6) this.tread(at.x, at.z, SIZE * 0.6, 0.3 * now.spread * (1 - over / 0.6));
	}

	private come(focus: Vector3, camera: PerspectiveCamera) {
		const spot = clearSpot(focus, camera, SIZE * 0.4 + 0.15, 0.22);
		if (!spot || Math.hypot(spot.x - this.pointer.x, spot.z - this.pointer.z) < SHY * 1.5)
			return void (this.wait = 3);
		const side = spot.x < focus.x ? -1 : 1;
		this.does = 'comes';
		this.clock = 0;
		this.from.set(focus.x + side * (reachAside(camera, focus, 0) + 0.9), 1.9, spot.z - between(0.6, 1.4));
		this.to.copy(spot);
		// (never straight at it : by a wide bend, coming round to face the one who looks)
		this.bend.lerpVectors(this.from, this.to, 0.62).setZ(spot.z - between(1.1, 1.7));
		this.at.copy(this.from);
		this.heading = Math.atan2(this.bend.x - this.from.x, this.bend.z - this.from.z);
		this.stays = between(...LIFE.stays);
		this.sings = between(2.5, 4);
		this.act = null;
		Object.assign(this.now, {
			pitch: 0,
			roll: 0,
			stand: 0,
			spread: 1,
			brake: 0,
			sink: 0,
			reach: 0,
			puff: 0,
			lift: 0
		});
	}

	/** Away, over the top of the screen or its side, from the pointer */
	private go(focus: Vector3, camera: PerspectiveCamera) {
		const near = Math.hypot(this.pointer.x - this.at.x, this.pointer.z - this.at.z) < 3;
		const side = near ? (this.at.x < this.pointer.x ? -1 : 1) : this.at.x < focus.x ? -1 : 1;
		this.does = 'goes';
		// (it crouches first, its wings already opening)
		this.clock = -LIFE.crouch;
		this.act = null;
		this.hop.at = 1;
		this.from.copy(this.at).setY(GRASS);
		this.to.set(focus.x + side * (reachAside(camera, focus, 0) + 1.4), 2.6, this.at.z - between(0.8, 2.2));
		this.bend.lerpVectors(this.from, this.to, 0.4).setZ(this.at.z - between(-0.1, 0.4));
		cue('flutter', ((_w.copy(this.at).project(camera).x + 1) / 2) * innerWidth);
	}

	private leave() {
		if (this.does === 'away') return;
		this.does = 'away';
		this.mesh.visible = false;
		this.wait = asked('robin') ? 8 : between(...LIFE.next);
	}

	private face(want: number, dt: number, pace: number) {
		const off = Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading));
		const turned = off * (1 - Math.exp(-dt * pace));
		this.heading += turned;
		return turned / Math.max(dt, 1e-3);
	}

	/** In the air, along its bend ; whether it is out of sight */
	private fly(dt: number, camera: PerspectiveCamera) {
		const { from, bend, to, at, now } = this;
		const comes = this.does === 'comes';
		if (this.clock < 0) return false;
		const t = Math.min(1, this.clock / (comes ? LIFE.lands : LIFE.flies));
		// (it brakes all the way down, it springs up then stretches out)
		const k = comes ? 1 - (1 - t) ** 2.1 : t ** 1.45;
		const [a, b, c] = [(1 - k) * (1 - k), 2 * k * (1 - k), k * k];
		at.x = from.x * a + bend.x * b + to.x * c;
		at.z = from.z * a + bend.z * b + to.z * c;
		// (landing : down in a long glide, low over the snow, then up a little, reared, hanging on its wings over its spot, and
		// down on its feet ; bounding on its way, a little up at each burst of beats)
		const bounds = Math.sin(this.clock * 8.5) * 0.05;
		if (comes)
			at.y =
				GRASS +
				(from.y - GRASS) * (1 - ease(Math.min(1, t / 0.66))) +
				Math.sin(Math.max(0, (t - 0.5) / 0.5) * Math.PI) * 0.24 +
				bounds * Math.sin(Math.min(1, t / 0.6) * Math.PI);
		else at.y = GRASS + (to.y - GRASS) * (1 - (1 - t) ** 2.2) + bounds * t;
		const dx = (bend.x - from.x) * (1 - k) + (to.x - bend.x) * k;
		const dz = (bend.z - from.z) * (1 - k) + (to.z - bend.z) * k;
		const turns = this.face(Math.atan2(dx, dz), dt, 8);
		now.roll +=
			(Math.max(-0.55, Math.min(0.55, -turns * 0.22)) * (1 - now.brake) - now.roll) * (1 - Math.exp(-dt * 7));
		if (t < 1) return false;
		if (!comes) {
			this.leave();
			return true;
		}
		this.does = 'stays';
		this.clock = 0;
		Object.assign(this.hop, { at: 1, rest: between(0.9, 1.5) });
		cue('grass', ((_w.copy(at).project(camera).x + 1) / 2) * innerWidth);
		return false;
	}

	/** On the snow : hops by twos and threes, pecks, a bow with a flick of its wings, its feathers put in order, its song */
	private potter(dt: number) {
		const { hop, at } = this;
		if (hop.at < 1) {
			hop.at = Math.min(1, hop.at + dt / HOP.lasts);
			// (crouched, up, down : it moves only while its feet are off the ground)
			const air = Math.max(0, Math.min(1, (hop.at - HOP.from) / (HOP.to - HOP.from)));
			at.set(
				hop.from[0] + (hop.to[0] - hop.from[0]) * air,
				GRASS + 4 * air * (1 - air) * HOP.high,
				hop.from[1] + (hop.to[1] - hop.from[1]) * air
			);
			if (air > 0) this.face(hop.turn, dt, 16);
			return;
		}
		if (this.act) {
			if ((this.act.at += dt) > this.act.lasts) this.act = null;
			return;
		}
		if ((this.sings -= dt) < 0) {
			this.sings = between(7, 13);
			this.begin('sings', 1.7);
			cue('robin', innerWidth * 0.5 + (at.x - this.from.x) * 60);
			return;
		}
		if ((hop.rest -= dt) > 0) return;
		if (hop.more <= 0) {
			const drawn = Math.random();
			hop.more = Math.ceil(Math.random() * 3);
			hop.rest = between(0.25, 0.9);
			if (drawn < 0.34) return this.peck();
			if (drawn < 0.58) return this.begin('bows', 0.42);
			if (drawn < 0.7) return this.begin('preens', between(1.5, 2.6));
			if (drawn < 0.8) return this.begin('ruffles', 1);
		}
		// (rather facing the one who looks : its breast is seen)
		const far = between(...HOP.far);
		for (let i = 0; i < 12; i++) {
			const turn = this.heading * 0.75 + between(-0.6, 0.6) * (1 + i * 0.3);
			const [x, z] = [at.x + Math.sin(turn) * far, at.z + Math.cos(turn) * far];
			if (!offSheets(x, z, SIZE * 0.4)) continue;
			Object.assign(hop, { at: 0, from: [at.x, at.z], to: [x, z], turn });
			break;
		}
		hop.more--;
		hop.rest = hop.more > 0 ? between(0.02, 0.1) : between(0.7, 2);
	}

	private begin(what: Act, lasts: number, strikes: Strike[] = []) {
		this.act = { what, at: 0, lasts, side: Math.random() < 0.5 ? 1 : -1, strikes };
	}

	/** It bends down, looks, strikes once to three times, never evenly nor at the same crumb, and straightens up */
	private peck() {
		const strikes: Strike[] = [];
		let at = between(0.3, 0.5);
		for (let left = Math.ceil(Math.random() * 3); left > 0; left--) {
			strikes.push({ at, aim: between(-0.22, 0.22) });
			at += STROKE.holds + STROKE.up + STROKE.down + between(0.02, 0.24);
		}
		this.begin('pecks', strikes[strikes.length - 1].at + STROKE.holds + between(0.34, 0.46), strikes);
	}

	private pose(dt: number) {
		const { bones, body, gaze, hop, at, now, act, does, clock } = this;
		const { joints } = body;
		this.life += dt;
		const { life } = this;
		const toward = (key: keyof Robin['now'], want: number, pace: number) =>
			(now[key] += (want - now[key]) * (1 - Math.exp(-dt * pace)));
		const flies = does !== 'stays' && clock >= 0;
		const crouches = does === 'goes' && clock < 0;
		const t = Math.max(0, clock) / (does === 'comes' ? LIFE.lands : LIFE.flies);

		// How far in each thing it does, coming and going softly
		const how = (what: Act, rise: number, fall = rise) =>
			act?.what === what ? ease(act.at / rise) * ease((act.lasts - act.at) / fall) : 0;
		// (bent over its feet ; its bill down in a dash, then up a little ; its head up again before its back, to swallow)
		const pecks = how('pecks', 0.22, 0.3);
		let [strikes, aim] = [0, 0];
		for (const strike of act?.strikes ?? []) {
			const since = act!.at - strike.at;
			const down =
				since < 0 ? 1 - Math.min(1, -since / STROKE.down) ** 0.7 : 1 - ease((since - STROKE.holds) / STROKE.up);
			strikes = Math.max(strikes, down);
			if (since < STROKE.holds + STROKE.up) {
				aim = strike.aim;
				break;
			}
		}
		const gulps =
			act?.what === 'pecks' ? Math.sin(ease((act.lasts - act.at) / 0.3) * Math.PI) * (act.at > 0.4 ? 1 : 0) : 0;
		const bows = how('bows', 0.12, 0.26);
		const preens = how('preens', 0.3);
		const ruffles = how('ruffles', 0.14, 0.4);
		const sings = how('sings', 0.25, 0.35);

		// Its hop : gathered, thrown forward off its toes, its feet first as it comes down
		const h = hop.at;
		const gathers = h < 1 ? Math.sin(Math.min(1, h / HOP.from) * Math.PI) : 0;
		const lands = h < 1 ? Math.sin(Math.max(0, (h - HOP.to) / (1 - HOP.to)) * Math.PI) : 0;
		const swings = h < 1 ? Math.sin(Math.max(0, Math.min(1, (h - 0.14) / 0.72)) * Math.PI * 2) : 0;

		// In the air or not : reared up as it brakes, its feet out for the ground, its wings folding once it is on it
		toward('brake', flies && does === 'comes' ? ease((t - 0.6) / 0.24) : 0, flies ? 18 : 9);
		toward('stand', flies ? (does === 'comes' ? ease((t - 0.7) / 0.26) : 0) : 1, 16);
		toward('reach', flies ? (does === 'comes' ? ease((t - 0.62) / 0.26) : t < 0.12 ? 0.6 : 0) : 1, 13);
		toward('spread', flies ? 1 : crouches ? 0.8 : 0, flies ? 26 : crouches ? 16 : clock < 0.12 ? 3 : 8.5);
		toward('lift', does === 'stays' && clock < 0.3 ? 0.75 : crouches ? 0.9 : 0, crouches ? 18 : 10);
		// (its legs give as it lands, and stretch again)
		const settles =
			does === 'stays' && clock < 0.5
				? Math.sin(Math.min(1, clock / 0.42) * Math.PI) * Math.exp(-clock * 2.2)
				: 0;
		toward(
			'sink',
			crouches
				? 0.075
				: settles * 0.085 + gathers * 0.045 + lands * 0.04 + bows * 0.035 + pecks * 0.018 + ruffles * 0.02,
			34
		);
		toward('puff', ruffles * 0.13 + sings * 0.035 + preens * 0.04, 12);
		const climbs = does === 'goes' && flies ? 1 - ease(t / 0.55) : 0;
		const glides = does === 'comes' && flies ? (1 - now.brake) * 0.16 : 0;
		toward(
			'pitch',
			flies
				? -now.brake * 1.02 - climbs * 0.75 + glides + (does === 'goes' ? 0.04 : 0)
				: -UPRIGHT +
						(crouches
							? 0.12
							: settles * 0.34 +
								pecks * 1.02 +
								strikes * 0.12 +
								bows * 0.32 +
								gathers * 0.2 +
								swings * 0.16 -
								sings * 0.2 +
								preens * 0.1),
			flies ? 11 : 20
		);
		if (!flies) toward('roll', ruffles * Math.sin(life * 46) * 0.13 + preens * (act?.side ?? 0) * -0.1, 24);

		const breath = Math.sin(life * 4.2) * 0.007 + sings * Math.sin(life * 31) * 0.008;
		const root = joints[bones.root];
		root.turn.set(now.pitch, this.heading, now.roll);
		// (on its feet it tips over its hips, which stay above them)
		const [sin, cos] = [Math.sin(now.pitch), Math.cos(now.pitch)];
		const ahead = (HIPS_AT[1] - HIPS[0] * sin - HIPS[1] * cos) * now.stand * SIZE;
		const above = (HIPS_AT[0] - HIPS[0] * cos + HIPS[1] * sin) * now.stand;
		(root.shift ??= new Vector3()).set(
			at.x + Math.sin(this.heading) * ahead,
			at.y + (0.1 + now.stand * 0.115 - now.sink + above) * SIZE,
			at.z + Math.cos(this.heading) * ahead
		);
		const round = SIZE * (1 + breath + now.puff);
		root.scale.set(round, round, SIZE * (1 + breath + now.puff * 0.4));

		// Its head : it turns at once, as birds do, then stays quite still ; level whatever its body does
		gaze.left -= dt;
		if (gaze.left < 0) {
			gaze.left = between(0.35, 1.5);
			gaze.wantTurn = between(-1, 1);
			gaze.wantTilt = Math.random() < 0.4 ? between(-0.45, 0.45) : 0;
		}
		const free = flies || crouches ? 0 : (1 - pecks) * (1 - preens) * (1 - sings * 0.8) * (1 - bows * 0.6);
		const quick = 1 - Math.exp(-dt * (preens ? 9 : 26));
		const nibbles = Math.sin(life * 27) * preens;
		gaze.turn += (gaze.wantTurn * free + aim * pecks + preens * (act?.side ?? 0) * 1.45 - gaze.turn) * quick;
		gaze.tilt += (gaze.wantTilt * free + preens * (act?.side ?? 0) * -0.3 - gaze.tilt) * quick;
		joints[bones.head].slid = strikes * 0.018 + sings * 0.008;
		joints[bones.head].turn.set(
			-now.pitch * 0.8 * (1 - pecks) -
				pecks * 0.06 +
				strikes * 0.34 -
				gulps * 0.3 +
				preens * 0.42 +
				nibbles * 0.06 -
				sings * (0.34 + Math.sin(life * 19) * 0.035) -
				now.brake * 0.08,
			gaze.turn,
			gaze.tilt
		);

		// Its tail : fanned and lowered to brake, flicked up as it bows, as it hops, now and then
		const flick = Math.max(0, Math.sin(life * 1.6)) ** 26;
		const settled =
			does === 'stays' && clock > 0.35 && clock < 1.1
				? Math.sin(((clock - 0.35) / 0.75) * Math.PI * 2) * 0.22
				: 0;
		const tail = joints[bones.tail];
		tail.turn.set(
			-0.1 - now.brake * 0.55 + bows * 0.62 + flick * 0.35 + settled + lands * 0.2 - sings * 0.12 - climbs * 0.3,
			ruffles * Math.sin(life * 46 + 1) * 0.3 + (flies ? -now.roll * 0.4 : 0),
			0
		);
		tail.scale.set(1 + now.brake * 1.5 + climbs * 0.7 + bows * 0.2, 1, 1);

		// Its wings : bursts of beats with a short glide between, wide and slower to brake ; half closed at each upstroke
		this.beat += dt * (climbs > 0.4 ? 96 : now.brake > 0.4 ? 68 : 82);
		const burst =
			flies && does === 'comes' && now.brake < 0.1 ? ease((Math.sin(clock * 8.5 + 1.2) + 0.75) / 0.5) : 1;
		const beats = flies ? burst : crouches ? 0 : now.spread > 0.7 && clock < 0.14 ? 0.5 : 0;
		const { spread } = now;
		const shut = ease((0.62 - spread) / 0.4);
		const up = Math.max(0, Math.cos(this.beat)) * beats;
		bones.open.forEach((bone, i) => {
			const side = i ? -1 : 1;
			const joint = joints[bone];
			joint.scale.set(
				Math.max(1e-4, spread < 0.22 ? 0 : (0.32 + spread * 0.68) * (1 - up * 0.22)),
				// (folded, nothing of it left : it showed as a slit in its back)
				spread < 0.22 ? 1e-4 : 1,
				Math.max(1e-4, spread < 0.22 ? 0 : 0.8 + spread * 0.2)
			);
			joint.turn.set(
				now.brake * 0.4,
				side * ((1 - spread) * 1.3 + up * 0.28 + (1 - burst) * 0.85),
				side *
					(0.12 +
						now.lift * 0.75 * spread +
						Math.sin(this.beat) * (0.92 + now.brake * 0.22 + climbs * 0.25) * beats)
			);
		});
		bones.folded.forEach((bone, i) => {
			const side = i ? -1 : 1;
			const joint = joints[bone];
			joint.scale.setScalar(Math.max(1e-4, shut));
			// (flicked open at each bow ; let down a little where it preens ; shaken)
			const own = act?.side === side ? preens : 0;
			joint.turn.set(
				own * 0.12,
				side * (bows * 0.16 + own * 0.14),
				side * (bows * 0.3 - own * 0.1 + ruffles * Math.sin(life * 46 + 2) * 0.12 + swings * 0.06)
			);
		});

		// Its legs : back under its tail in flight, held out as it comes down, then plumb whatever its body does
		const held = -now.brake * 0.42 * (flies ? 1 : 0) + (flies ? 0 : swings * 0.55) + climbs * 0.7;
		bones.legs.forEach((bone, i) => {
			const joint = joints[bone];
			joint.turn.set(
				1.3 * (1 - now.reach) + (held - now.pitch) * now.reach + (flies ? i * 0.12 : 0),
				0,
				-now.roll * now.reach
			);
			joint.scale.set(1, 1 - Math.min(0.6, now.sink / 0.165), 1);
		});
		this.shade.at.setXYZW(0, at.x, Math.max(0, at.y - GRASS), at.z, SIZE * 0.62);
		this.shade.way.setX(0, this.heading);
		this.shade.at.needsUpdate = this.shade.way.needsUpdate = true;
		body.pose(_still);
		body.show(true);
	}

	/** Pressed near it : off it goes */
	public press(x: number, z: number, focus: Vector3, camera: PerspectiveCamera) {
		if (this.does !== 'stays' || Math.hypot(this.at.x - x, this.at.z - z) > SHY) return false;
		this.go(focus, camera);
		return true;
	}

	public dispose() {
		this.shade.mesh.geometry.dispose();
		(this.shade.mesh.material as { dispose: () => void }).dispose();
		this.body.dispose();
	}
}
