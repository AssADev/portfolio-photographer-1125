import { Discard, If, abs, cameraPosition, cross, dFdx, dFdy, dot, float, fwidth, length, mix, normalize, positionWorld, saturate, sin, smoothstep, step, texture, vec2, vec3 } from 'three/tsl';
import { Matrix4, Vector3 } from 'three/webgpu';

import { between, ease } from '#utils/math.ts';
import { asked, feast } from '#utils/secrets.ts';

import type { Season } from '../../garden/seasons';
import type { Float, Vec2, Vec3 } from '../../garden/shared';
import { cue } from '../../sound/cues';
import { depthAt, iceAt } from '../field';
import type { PondMaps } from '../water';

import { Beast, type Section, type Tint } from './Beast';
import { type Surroundings, sectionAt, wrapAngle } from './common';
import { type Hat, modelHat, modelScarf, wearHat } from './festive';

/** A drake, a duck, a duckling (m, from bill to tail) ; how many ducklings may follow */
const SIZE = { drake: 0.4, hen: 0.37, duckling: 0.145 } as const;
const BROOD = 5;
/** Their pace (m/s) ; hurried, how many times as fast, how long (s), then how much faster than before, to the end ; how long before the first, between two crossings (s) */
const LIFE = { pace: 0.12, hurry: 2.5, lasts: 2.4, wary: 1.5, first: [35, 75], next: [90, 170] } as const;
/** Tipped up, its head under and its tail to the sky : how long (s), how long between two (s) */
const TIP = { lasts: 3.6, every: [9, 22] } as const;
/** Its goal is never nearer than that (m) */
const AHEAD = 1.2;
/** Room it leaves round a pad (m), and from how far it bears away from one */
const ROOM = { side: 0.1, from: 0.26 } as const;
/** A point of the way kept every so often (m), how many : the others follow it */
const STEP = 0.02;
const KEPT = 170;
/** Those that follow : how far ahead on its way they look (m), and more as they go faster (s) ; how fast they make up for what they are late by (1/s) */
const FOLLOW = { duckling: 0.08, grown: 0.15, faster: 0.24, late: 1.5 } as const;
/** Startled : how long its wings beat (s), how fast (rad/s) */
const FLAP = { lasts: 1.15, fast: 21 } as const;

/** What a point is made of, told to its skin by its tint's mark : a bill, a foot ; a sleek head ; a barred flank ; scalloped feathers ; a wing's long ones ; down */
const BARE = 0;
const SLEEK = 0.2;
const BARRED = 0.4;
const SCALED = 0.6;
const LONG = 0.8;
const DOWN = 1;

type Kind = keyof typeof SIZE;
type Bird = {
	kind: Kind;
	root: number;
	neck: number;
	head: number;
	jaw: number;
	tail: number;
	wings: number[];
	legs: { bones: number[]; side: number }[];
	/** A duckling's scarf ; its parents' hats, at Christmas */
	scarf: number[];
	hat?: Hat;
	/** In this crossing, its place behind the first, how far behind it is for now (m) ; its pace (m/s) ; its own beat */
	out: boolean;
	behind: number;
	back: number;
	pace: number;
	seed: number;
	phase: number;
	/** Which foot pushes (1, -1) */
	stroke: number;
	turn: number;
	gaze: number;
	/** How startled it is, how far open its wings are (0 to 1), where they are in their beat */
	alarm: number;
	flap: number;
	beat: number;
	/** Tipping up : how far in it (s), and when it next does ; opening its bill : how long still (s) */
	tipping: number;
	tip: number;
	call: number;
	x: number;
	z: number;
};

const tinted = (tint: readonly number[], mark: number, k = 1): Tint => [tint[0] * k, tint[1] * k, tint[2] * k, mark];
const mixed = (a: readonly number[], b: readonly number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
const step01 = (from: number, to: number, x: number) => ease((x - from) / (to - from));

/** Their colours */
const GREEN = [0.012, 0.074, 0.042];
const CHESTNUT = [0.13, 0.045, 0.022];
const GREY = [0.46, 0.44, 0.41];
const MANTLE = [0.2, 0.165, 0.135];
const BLACK = [0.012, 0.014, 0.013];
const WHITE = [0.78, 0.76, 0.72];
const BLUE = [0.02, 0.036, 0.1];
const FAWN = [0.27, 0.165, 0.08];
const UMBER = [0.1, 0.06, 0.032];
const YOLK = [0.9, 0.64, 0.17];
const DUSKY = [0.24, 0.15, 0.055];

type Paint = (t: number, angle: number) => Tint;
/** Where no feather grows : round its eyes */
type Clear = { side: number; y: number; z: number; far: number };
type Skin = ReturnType<Beast['loft']>;

const UP = new Vector3(0, 1, 0);
const _p = new Vector3();
const _n = new Vector3();
const _w = new Vector3();
const _next = new Vector3();
const _still = new Matrix4();
const _v = new Vector3();

/**
 * Mallards, now and then : a drake, a duck, the two of them, or a duck and her ducklings in single file behind her.
 * They swim across among the pads, tip up to feed, call ; pressed, they hurry off, calling louder. All in one mesh, each
 * bird its own bones.
 */
export class Ducks {
	public readonly body = new Beast();
	private readonly birds: Bird[] = [];
	private readonly flock: Bird[] = [];
	private readonly trail: { x: number; z: number }[] = [];
	/** At Christmas, most often the family, its little ones in scarves, else the pair ; the grown ones in red hats */
	private readonly festive = feast() === 'christmas';
	private crossing = false;
	private wait = asked('duck') || asked('ducklings') ? 4 : between(...LIFE.first);
	private age = 0;
	private x = 0;
	private z = 0;
	private heading = 0;
	private pace = 0;
	/** Where it is off to, kept ahead of it along its way across : reached, it would turn round it for ever, those behind waiting */
	private goal: [number, number] = [0, 0];
	private way: [number, number] = [0, 1];
	private left = 0;
	private hurried = 0;
	/** Startled once, they are on their way out : they no longer stop to feed */
	private fled = false;
	private speaks = 4;
	private wake = 0;

	/** Shaped bit by bit (thousands of feathers : in one go, a slow machine would hold the page) */
	public *shape(maps: PondMaps): Generator<undefined, this> {
		for (const kind of ['drake', 'hen', ...Array<Kind>(BROOD).fill('duckling')] as Kind[]) {
			this.birds.push(yield* this.model(kind));
			yield;
		}
		this.body.build(maps, 'Ducks', (rest, tint, coat) => this.plumage(maps, rest, tint.rgb as Vec3, tint.a as Float, coat), 0.05, true, 0);
		return this;
	}

	private *model(kind: Kind): Generator<undefined, Bird> {
		const { body } = this;
		const small = kind === 'duckling';
		const drake = kind === 'drake';
		const root = body.joint(-1, [0, 0, 0]);
		const neck = body.joint(root, [0, 0.05, 0.17]);
		const head = body.joint(neck, small ? [0, 0.155, 0.19] : [0, 0.165, 0.225]);
		// (its body : a full breast, a broad flat back, its stern lifted to its tail)
		const hull: [z: number, wide: number, up: number, down: number, y: number][] = small
			? [
					[0.262, 0.004, 0.004, 0.004, 0.02],
					[0.255, 0.075, 0.06, 0.06, 0.02],
					[0.215, 0.14, 0.115, 0.105, 0.02],
					[0.12, 0.185, 0.15, 0.13, 0.02],
					[0, 0.2, 0.162, 0.135, 0.02],
					[-0.12, 0.19, 0.155, 0.12, 0.024],
					[-0.225, 0.15, 0.125, 0.092, 0.035],
					[-0.3, 0.085, 0.075, 0.055, 0.05],
					[-0.335, 0.004, 0.004, 0.004, 0.06]
				]
			: [
					[0.285, 0.004, 0.004, 0.004, 0.02],
					[0.278, 0.06, 0.05, 0.05, 0.02],
					[0.24, 0.118, 0.094, 0.09, 0.018],
					[0.15, 0.155, 0.116, 0.108, 0.015],
					[0.02, 0.165, 0.12, 0.112, 0.015],
					[-0.1, 0.156, 0.112, 0.1, 0.02],
					[-0.2, 0.128, 0.09, 0.076, 0.032],
					[-0.28, 0.086, 0.058, 0.046, 0.048],
					[-0.33, 0.05, 0.03, 0.026, 0.058],
					[-0.35, 0.004, 0.004, 0.004, 0.062]
				];
		let trunk!: Paint;
		let mane!: Paint;
		let cap!: Paint;
		const hide = body.loft(
			hull.map(([z, wide, up, down, y]) => ({ at: [0, y, z], wide, up, down, bone: root })),
			40,
			28,
			(trunk = (t, a) => {
				const z = sectionAt(hull, t);
				const up = Math.sin(a);
				if (small) {
					// (dusky above, yolk beneath, two pale spots on each side of its back)
					const spots = Math.max(...[0.03, -0.17].map((at) => Math.exp(-(((z - at) / 0.045) ** 2) - ((Math.abs(Math.cos(a)) - 0.62) / 0.2) ** 2)));
					const dark = step01(0.2, 0.75, up) * step01(0.24, 0.1, z) * (1 - spots * 0.95) * 0.85;
					return tinted(mixed(YOLK, DUSKY, dark), DOWN);
				}
				if (!drake) return tinted(mixed(FAWN, UMBER, step01(0.2, 0.9, up) * 0.5), SCALED);
				const breast = step01(0.08, 0.15, z);
				const rump = step01(-0.22, -0.28, z);
				const back = step01(0.35, 0.75, up);
				return tinted(mixed(mixed(mixed(GREY, MANTLE, back), CHESTNUT, breast), BLACK, rump), rump > 0.5 || breast > 0.5 ? SLEEK : BARRED);
			})
		);
		// (its neck, from its breast to under its head : its foot broad, melting into its body)
		const r = small ? 1.6 : 1.3;
		const top = body.joints[head].at;
		const throat: Section[] = [
			{ at: [0, 0.015, 0.14], wide: 0.13, up: 0.105, bone: root },
			{ at: [0, 0.075, 0.178], wide: 0.07 * r, up: 0.074 * r, bone: neck - 0.45 },
			{ at: [0, 0.115, 0.2], wide: 0.053 * r, up: 0.054 * r, bone: neck },
			{ at: [0, top.y - 0.035, top.z - 0.016], wide: 0.047 * r, up: 0.05 * r, bone: neck + 0.4 },
			{ at: [0, top.y + 0.012, top.z + 0.004], wide: 0.046 * r, up: 0.05 * r, bone: head },
			{ at: [0, top.y + 0.03, top.z + 0.012], wide: 0.03, up: 0.03, bone: head }
		];
		const scruff = body.loft(throat, 24, 20, (mane = (t, a) => {
			if (small) return tinted(mixed(YOLK, DUSKY, step01(0.45, 0.95, Math.sin(a)) * 0.6), DOWN);
			if (!drake) return tinted(mixed(FAWN, UMBER, 0.15 + step01(0.2, 0.9, Math.sin(a)) * 0.45), SCALED);
			// (green, its white collar open behind, chestnut)
			const collar = t > 0.445 && t < 0.505 && Math.sin(a) < 0.965;
			return collar ? tinted(WHITE, SLEEK) : tinted(t > 0.47 ? GREEN : CHESTNUT, SLEEK);
		}));
		// (its head : a full nape, a rounded brow running down to its bill)
		const h = small ? 1.85 : 1.28;
		const at = (y: number, z: number): [number, number, number] => [0, top.y + y * h, top.z + z * h];
		const skull: [z: number, wide: number, up: number, down: number, y: number][] = [
			[-0.052, 0.003, 0.003, 0.003, 0.03],
			[-0.047, 0.025, 0.026, 0.024, 0.03],
			[-0.025, 0.045, 0.046, 0.042, 0.032],
			[0.01, 0.052, 0.051, 0.045, 0.034],
			[0.045, 0.046, 0.044, 0.038, 0.031],
			[0.075, 0.033, 0.03, 0.026, 0.023],
			[0.094, 0.0225, 0.0185, 0.018, 0.0155],
			[0.1, 0.019, 0.015, 0.015, 0.013]
		];
		const crown = body.loft(
			skull.map(([z, wide, up, down, y]) => ({ at: at(y, z), wide: wide * h, up: up * h, down: down * h, bone: head })),
			28,
			22,
			(cap = (t, a) => {
				if (drake) return tinted(GREEN, SLEEK);
				const z = sectionAt(skull, t);
				const up = Math.sin(a);
				// (a dark cap, a dark line through its eye to its nape, its brow and its cheeks pale)
				const line = Math.exp(-(((up - 0.24) / 0.13) ** 2)) * step01(-0.05, -0.02, z);
				const dark = Math.max(step01(0.66, 0.84, up), line * 0.9);
				return small ? tinted(mixed(YOLK, DUSKY, dark), DOWN) : tinted(mixed(mixed(FAWN, WHITE, 0.16), UMBER, dark * 0.95), SLEEK);
			})
		);
		// (none over its eyes)
		const eyes = { side: 0.0415 * h, y: top.y + 0.046 * h, z: top.z + 0.037 * h, far: 0.0135 * h };
		if (small) {
			this.down(hide, trunk, 1500, [0, 0.05, -1], 0.06);
			this.down(scruff, mane, 320, [0, -0.7, -0.5], 0.042);
			this.down(crown, cap, 760, [0, 0.05, -1], 0.03, 0.88, eyes);
		} else {
			this.fledge(hide, trunk, { rows: 42, from: 0.05, to: 0.93, apart: 0.0175, long: [0.042, 0.06], wide: [0.0085, 0.0115], lift: 0.032, low: -0.3 });
			yield;
			this.fledge(scruff, mane, { rows: 30, from: 0.93, to: 0.08, loose: 0.3, apart: 0.0095, long: [0.024, 0.04], wide: [0.0042, 0.0085], lift: 0.035, low: -1, way: [0, -0.8, -0.5] });
			yield;
			this.fledge(crown, cap, { rows: 30, from: 0.88, to: 0.05, apart: 0.0072, long: [0.016, 0.024], wide: [0.0028, 0.0036], lift: 0.03, low: -1, clear: eyes });
		}
		yield;
		// (its bill : broad and flat, dished behind its tip, its nail darker ; under it the lower one, on its own bone)
		const horn = drake ? [0.5, 0.44, 0.075] : small ? [0.17, 0.12, 0.1] : [0.5, 0.2, 0.04];
		const long = small ? 0.62 : 0.86;
		const bill = (y: number, thick: number, bone: number, dim: number) => {
			const shape: [k: number, wide: number, high: number, up: number][] = [
				[0, 0.0195, 0.0165, 0.012],
				[0.2, 0.0185, 0.012, 0.0075],
				[0.45, 0.0195, 0.0075, 0.0025],
				[0.7, 0.0225, 0.0055, 0.0005],
				[0.88, 0.021, 0.0048, 0.0005],
				[0.97, 0.0135, 0.0038, 0],
				[1, 0.002, 0.001, 0]
			];
			body.loft(
				shape.map(([k, wide, high, up]) => ({ at: at(up * thick + y, 0.092 + k * 0.108 * long), wide: wide * h, up: high * h * thick, down: 0.0035 * h, bone })),
				24,
				16,
				(t, a) => tinted(horn, BARE, dim * (t > 0.86 && Math.abs(Math.cos(a)) < 0.45 ? 0.3 : !drake && !small && Math.sin(a) > 0.5 && t < 0.7 ? 0.4 : 1))
			);
		};
		bill(0.006, 1, head, 1);
		const jaw = body.joint(head, at(0.0045, 0.092));
		bill(0.0015, 0.3, jaw, 0.75);
		for (const side of [1, -1]) {
			// (its eye, small, dark, set high on its cheek, a glint in it, a fine ring of skin round it)
			const [ex, ey, ez] = [side * 0.0415 * h, top.y + 0.046 * h, top.z + 0.037 * h];
			body.ball([ex, ey, ez], [0.0072 * h, 0.0098 * h, 0.0098 * h], head, () => (drake ? [0.006, 0.05, 0.026, SLEEK] : small ? [0.1, 0.065, 0.024, DOWN] : [0.07, 0.042, 0.024, SLEEK]), 10);
			body.ball([ex + side * 0.0024 * h, ey, ez + 0.0004], [0.0064 * h, 0.0076 * h, 0.0076 * h], head, (n) => (Math.hypot(n.y - 0.6, n.z - 0.35) < 0.3 && n.x * side > 0 ? [0.75, 0.75, 0.72, BARE] : [0.008, 0.005, 0.004, BARE]), 12);
		}
		// (its wings, folded along its back, their tips crossed over its tail, the blue of their mirror at their edge)
		const wings: number[] = [];
		for (const side of [1, -1]) {
			const wing = body.joint(root, [side * 0.085, 0.075, 0.13]);
			wings.push(wing);
			const s = small ? 0.5 : 1;
			const shape: [z: number, x: number, y: number, wide: number, thick: number][] = [
				[0.158, 0.112, 0.05, 0.003, 0.003],
				[0.148, 0.113, 0.056, 0.03, 0.034],
				[0.09, 0.114, 0.071, 0.06, 0.054],
				[-0.02, 0.106, 0.081, 0.074, 0.056],
				[-0.12, 0.084, 0.087, 0.07, 0.045],
				[-0.21, 0.054, 0.091, 0.051, 0.027],
				[-0.29, 0.027, 0.094, 0.03, 0.012],
				[-0.36, 0.008, 0.098, 0.011, 0.005],
				[-0.375, 0.004, 0.099, 0.001, 0.001]
			];
			let pinion!: Paint;
			const vane = body.loft(
				shape.map(([z, x, y, wide, thick]) => ({ at: [side * (small ? 0.118 : x), y, small ? 0.03 + z * 0.55 : z], wide: wide * (small ? 0.62 : 1), up: thick * s, down: thick * s, bone: wing })),
				30,
				18,
				(pinion = (t, a) => {
					if (small) return tinted(mixed(DUSKY, YOLK, 0.25), DOWN);
					const z = sectionAt(shape, t);
					const outer = Math.cos(a) * side;
					// (its mirror : a blue band edged white, low on its flank)
					const band = Math.abs(z + 0.115);
					if (outer > 0.42 && Math.sin(a) > -0.6 && band < 0.043) return band < 0.034 ? tinted(BLUE, SLEEK) : tinted(mixed(WHITE, FAWN, 0.45), SLEEK);
					const tips = step01(-0.2, -0.28, z);
					if (drake) return tinted(mixed(mixed(GREY, MANTLE, 0.55 + step01(-0.2, 0.7, Math.sin(a)) * 0.35), UMBER, tips * 0.7), tips > 0.5 ? SLEEK : LONG);
					return tinted(mixed(FAWN, UMBER, 0.3 + tips * 0.5), LONG);
				})
			);
			if (small) this.down(vane, pinion, 220, [0, 0, -1], 0.05);
			else {
				yield;
				// (the short ones over its shoulder, then longer and longer, its long quills last, one beside the other to
				// their tips crossed over its tail)
				this.fledge(vane, pinion, { rows: 24, from: 0.05, to: 0.62, apart: 0.0175, long: [0.044, 0.09], wide: [0.01, 0.0145], lift: 0.032, low: -0.45 });
				for (let i = 0; i < 7; i++) {
					const k = i / 6;
					const bone = vane(0.5 + k * 0.16, side > 0 ? 0.03 + k * 0.17 : 0.47 - k * 0.17, _p, _n);
					_n.lerp(UP, 0.6).normalize();
					_p.y += 0.004 + k * 0.006;
					_w.set(side * (0.012 - k * 0.012) - _p.x * 0.75, 0.02, -0.2);
					const long = 0.15 + k * 0.035;
					body.feather(_p, _n, _w, { long, wide: 0.0165, lift: 0.012 }, bone, tinted(drake ? mixed(MANTLE, UMBER, 0.4) : mixed(FAWN, UMBER, 0.65), LONG));
				}
			}
		}
		// (its tail : a short fan of stiff feathers ; the drake's, white, two black curls over it)
		const tail = body.joint(root, [0, 0.06, -0.33]);
		if (!small) {
			for (let i = -3; i <= 3; i++) {
				const fan = i * 0.19;
				const out = (k: number, wide: number): Section => ({ at: [Math.sin(fan) * 0.125 * k, 0.062 + k * 0.016 - Math.abs(i) * 0.003, -0.3 - Math.cos(fan) * 0.125 * k], wide, up: 0.0035, bone: tail });
				body.loft([out(0, 0.02), out(0.4, 0.025), out(0.8, 0.021), out(0.95, 0.011), out(1, 0.001)], 14, 8, () => (drake ? tinted(WHITE, SLEEK, 0.85) : tinted(mixed(FAWN, WHITE, 0.2), SCALED)));
			}
			if (drake)
				for (const side of [1, -1])
					body.loft(
						[0, 0.2, 0.4, 0.6, 0.8, 1].map((k) => {
							const turn = k * 4.2;
							return { at: [side * (0.014 + k * 0.006), 0.112 + Math.sin(turn) * 0.02 + k * 0.012, -0.315 - k * 0.035 - (1 - Math.cos(turn)) * 0.012], wide: 0.009 * (1 - k * 0.5), up: 0.004, bone: tail };
						}),
						30,
						8,
						() => tinted(BLACK, SLEEK)
					);
		} else body.loft([{ at: [0, 0.075, -0.28], wide: 0.07, up: 0.045, bone: tail }, { at: [0, 0.095, -0.345], wide: 0.045, up: 0.024, bone: tail }, { at: [0, 0.11, -0.385], wide: 0.003, up: 0.003, bone: tail }], 10, 10, () => tinted(DUSKY, DOWN));
		// (its feet, orange, webbed, paddling under it)
		const orange: Tint = small ? [0.2, 0.13, 0.07, BARE] : [0.72, 0.2, 0.02, BARE];
		const legs = [1, -1].map((side) => ({
			side,
			bones: body.limb(root, [side * 0.06, -0.075, -0.05], [0.055, 0.06], [0.022, 0.013, 0.01], () => orange, { long: 0.085, spread: 1.15, toes: 3, web: 0.86, colour: orange })
		}));
		const scarf = small ? modelScarf(body, neck, root, { at: [0, 0.1, 0.19], r: 0.108, tilt: 0.5, back: 0.205, which: this.birds.length }) : [];
		const hat = this.festive && !small ? modelHat(body, head, { at: [0, top.y + 0.094, top.z - 0.002], r: 0.05, high: 0.15, lean: -0.16, falls: drake ? 0.7 : 2.3 }) : undefined;
		return { kind, root, neck, head, jaw, tail, wings, legs, scarf, hat, out: false, behind: 0, back: 0, pace: 0, alarm: 0, flap: 0, beat: 0, seed: Math.random() * 100, phase: Math.random() * 6, stroke: 1, turn: 0, gaze: 0, tipping: 0, tip: between(...TIP.every), call: 0, x: 0, z: 0 };
	}

	/** Fine feathers laid close over a skin, `apart` from one another, their rows lost in one another (`loose` : how far, in rows) : from one end's size to the other's */
	private fledge(
		skin: Skin,
		paint: Paint,
		{ rows, from, to, loose = 0.7, apart, long, wide, lift, low, way = [0, 0, -1], clear }: { rows: number; from: number; to: number; loose?: number; apart: number; long: [number, number]; wide: [number, number]; lift: number; low: number; way?: [number, number, number]; clear?: Clear }
	) {
		for (let i = 0; i < rows; i++) {
			const k = i / (rows - 1);
			const t = from + (to - from) * k;
			// (how far round it is there)
			let round = 0;
			skin(t, 0, _p, _n);
			for (let j = 1; j <= 12; j++) {
				skin(t, j / 12, _next, _n);
				round += _next.distanceTo(_p);
				_p.copy(_next);
			}
			const many = Math.max(5, Math.round(round / apart));
			for (let j = 0; j < many; j++) {
				const turn = (j + (i % 2) * 0.5 + between(-0.4, 0.4)) / many;
				const angle = turn * Math.PI * 2;
				// (none under it, in the water)
				if (Math.sin(angle) < low) continue;
				const at = t + between(-loose, loose) * ((to - from) / rows);
				const bone = skin(at, turn, _p, _n);
				if (clear && Math.hypot(Math.abs(_p.x) - clear.side, _p.y - clear.y, _p.z - clear.z) < clear.far) continue;
				_w.set(way[0] + between(-0.13, 0.13), way[1], way[2]);
				const own = between(0.9, 1.12);
				this.body.feather(_p, _n, _w, { long: (long[0] + (long[1] - long[0]) * k) * own, wide: (wide[0] + (wide[1] - wide[0]) * k) * own, lift: lift * between(0.7, 1.4), round: 0.13, fine: true }, bone, paint(at, angle));
			}
		}
	}

	/** Down over a skin : `many` fine wisps, each its own way */
	private down(skin: Skin, paint: Paint, many: number, way: [number, number, number], long: number, to = 0.97, clear?: Clear) {
		for (let i = 0; i < many; i++) {
			// (evenly spread, never in rows)
			const t = 0.02 + (to - 0.02) * ((i + 0.5) / many);
			const turn = (i * 0.61803) % 1;
			if (Math.sin(turn * Math.PI * 2) < -0.6) continue;
			const bone = skin(t, turn, _p, _n);
			if (clear && Math.hypot(Math.abs(_p.x) - clear.side, _p.y - clear.y, _p.z - clear.z) < clear.far) continue;
			_w.set(way[0] + between(-0.42, 0.42), way[1] + between(-0.3, 0.3), way[2] + between(-0.2, 0.2));
			this.body.feather(_p, _n, _w, { long: long * between(0.75, 1.3), wide: long * 0.1, lift: between(0.22, 0.5), pointed: true }, bone, paint(t, turn * Math.PI * 2));
		}
	}

	/**
	 * Its plumage : each feather a vane of fine barbs either side of a pale quill, dark where the one before covers it, its
	 * end frayed and paler ; a duck's with a dark heart, a drake's flanks finely barred, his head's turning from green to
	 * violet. A duckling's down : wisps dark at their roots, their tips lit through
	 */
	private plumage(maps: PondMaps, rest: Vec3, tint: Vec3, mark: Float, coat: Vec3) {
		const is = (kind: number) => smoothstep(0.105, 0.09, abs(mark.sub(kind)));
		const [isSleek, isBarred, isScaled, isLong, isDown] = [SLEEK, BARRED, SCALED, LONG, DOWN].map(is);
		const isVane = step(1.5, coat.z);
		const own = saturate(coat.z.sub(2));
		const [x, along] = [coat.x, coat.y];
		const side = abs(x);
		// (its barbs, slanting back from the quill ; gone from farther off)
		const slant = along.mul(30).sub(side.mul(9)).add(own.mul(20)).toVar();
		const fine = float(1).sub(smoothstep(0.35, 1.1, fwidth(slant)));
		const barbs = sin(slant.mul(Math.PI)).mul(fine);
		// (its end frayed : a few barbs apart)
		const fray = sin(slant.mul(1.7)).mul(0.5).add(0.5).mul(smoothstep(0.5, 1, along)).mul(isLong.mul(0.7).add(0.3));
		If(isVane.greaterThan(0.5).and(isDown.lessThan(0.5)).and(side.add(fray.mul(0.34)).greaterThan(1.0)), () => {
			Discard();
		});
		const quill = smoothstep(0.1, 0.03, side).mul(smoothstep(0.95, 0.5, along));
		const edge = smoothstep(0.5, 0.95, length(vec2(side.mul(0.93), along.mul(1.02).sub(0.1).max(0))));
		// (covered by the one before, it is in its shade)
		const open = mix(float(0.88), float(1.02), smoothstep(0.1, 0.8, along));
		// (a duck is mottled : here and there one with a dark heart)
		const mottled = smoothstep(0.35, 0.85, sin(own.mul(61)).mul(0.5).add(0.5)).mul(float(1).sub(edge.mul(0.8)));
		const hearted = mix(tint.mul(0.8), tint.mul(1.3).add(vec3(0.008, 0.005, 0.002)), edge.mul(0.7)).mul(mottled.mul(-0.42).add(1));
		const vaned = mix(tint.mul(0.96), tint.mul(1.12), edge.mul(0.7)).add(tint.mul(quill.mul(0.08))).mul(mottled.mul(-0.2).add(1));
		const wave = along.mul(44).add(sin(x.mul(4).add(own.mul(9))).mul(1.1)).toVar();
		const barred = tint.mul(sin(wave).mul(float(1).sub(smoothstep(0.8, 2.4, fwidth(wave)))).mul(0.22).add(1)).mul(edge.mul(0.06).add(0.98));
		/** How squarely it faces the eye */
		const facing = saturate(dot(normalize(cross(dFdx(positionWorld), dFdy(positionWorld))), normalize(cameraPosition.sub(positionWorld))).abs()) as Float;
		const shimmer = mix(vec3(1.25, 0.82, 1.55), vec3(0.95, 1.25, 1), smoothstep(0.2, 0.9, facing.add(own.sub(0.5).mul(0.12))));
		const vivid = smoothstep(0.02, 0.05, tint.g.sub(tint.r)).max(smoothstep(0.05, 0.1, tint.b.sub(tint.r)).mul(0.22));
		const sleek = mix(tint, tint.mul(shimmer).mul(1.15), vivid).mul(edge.mul(0.12).add(0.95));
		const vane = sleek
			.mul(isSleek)
			.add(barred.mul(isBarred))
			.add(hearted.mul(isScaled))
			.add(vaned.mul(isLong))
			.mul(barbs.mul(0.09).add(1))
			.mul(own.sub(0.5).mul(0.14).add(1))
			.mul(open);
		// (down : its roots deep in shade, its tips light)
		const downy = tint.mul(mix(float(0.82), float(1.3), along)).mul(own.sub(0.5).mul(0.2).add(1));
		// (its skin, only seen between them)
		const bare = step(mark, 0.1);
		const under = tint.mul(mix(float(0.8), float(1), bare));
		const soft = texture(maps.noise, rest.xz.mul(0.9).add(rest.y.mul(0.5)) as Vec2).bias(float(2)).g;
		const worn = mix(under, mix(vane, downy, isDown), isVane.mul(float(1).sub(bare)));
		return [worn.mul(soft.sub(0.5).mul(0.22).add(1)), float(0)] as [Vec3, Float];
	}

	public get present() {
		return this.crossing;
	}

	/** Where each of them is, and how much room it takes (m) */
	public get places() {
		return this.crossing ? this.flock.map(({ x, z, kind }) => ({ x, z, reach: SIZE[kind] * 0.75 })) : [];
	}

	public get size() {
		return this.flock.length;
	}

	public hide() {
		this.crossing = false;
		this.flock.length = 0;
		this.body.show(false);
		this.wait = between(...LIFE.next);
	}

	public hold() {
		this.hide();
		this.wait = asked('duck') || asked('ducklings') ? 4 : between(...LIFE.first);
	}

	/** Who comes this time : a family in spring and summer, most often a pair or one alone */
	private gather(season: Season, family: boolean | undefined, narrow: boolean) {
		const [drake, hen, ...brood] = this.birds;
		for (const bird of this.birds) bird.out = false;
		this.flock.length = 0;
		const add = (bird: Bird, behind: number) => {
			Object.assign(bird, { out: true, behind, back: behind, pace: LIFE.pace, alarm: 0, flap: 0, tipping: 0, tip: between(...TIP.every), call: 0, turn: 0, gaze: 0 });
			this.flock.push(bird);
		};
		const fair = season === 'spring' || season === 'summer';
		if (family ?? (asked('ducklings') || (this.festive && !asked('duck') ? Math.random() < 0.65 : fair && Math.random() < 0.45))) {
			add(hen, 0);
			const many = 2 + Math.floor(Math.random() * (narrow ? 3 : BROOD - 1));
			brood.slice(0, many).forEach((duckling, i) => add(duckling, 0.32 + i * 0.175));
			return;
		}
		const luck = Math.random();
		if (family === false || luck < 0.45 || asked('duck') || this.festive) {
			add(hen, 0);
			add(drake, 0.52);
		} else add(luck < 0.75 ? drake : hen, 0);
	}

	/** Across, from one edge to another, where the water is the clearest ; none if the ice bars every way */
	public cross(around: Surroundings, season: Season, family?: boolean) {
		const { view, threshold, flora } = around;
		let best = -Infinity;
		for (let i = 0; i < 14; i++) {
			const angle = Math.random() * Math.PI * 2;
			const a = view.beyond(angle, 0.3);
			const b = view.beyond(angle + Math.PI + between(-0.5, 0.5), 0.35);
			const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
			const [ux, uz] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
			let iced = false;
			for (let k = 0; k <= 16 && !iced; k++) iced = iceAt(a[0] + ux * long * (k / 16), a[1] + uz * long * (k / 16), threshold) > 0.15;
			if (iced) continue;
			const met = [...flora.pads, ...flora.crowns].filter(([px, pz, wide]) => Math.abs((px - a[0]) * uz - (pz - a[1]) * ux) < wide + 0.08 && !view.outside(px, pz)).length;
			const worth = long * 0.6 - met * 0.5 + Math.random() * 0.4;
			if (worth < best) continue;
			best = worth;
			[this.x, this.z] = a;
			this.goal = b;
			this.way = [ux, uz];
			this.heading = Math.atan2(ux, uz);
		}
		if (best === -Infinity) {
			this.wait = 30;
			return;
		}
		this.gather(season, family, view.narrow);
		this.trail.length = 0;
		const [sx, sz] = [Math.sin(this.heading), Math.cos(this.heading)];
		for (let d = 1.7; d > 0; d -= STEP) this.trail.push({ x: this.x - sx * d, z: this.z - sz * d });
		for (const bird of this.flock) {
			bird.turn = this.heading;
			[bird.x, bird.z] = [this.x - sx * bird.back, this.z - sz * bird.back];
		}
		this.pace = LIFE.pace;
		this.left = 0;
		this.age = this.hurried = 0;
		this.fled = false;
		this.speaks = between(2.5, 6);
		this.crossing = true;
	}

	/** Something fell at (x, z) : near one of them, they all hurry off, calling */
	public startle(x: number, z: number) {
		if (!this.near(x, z)) return;
		if (!this.hurried) this.speaks = 0;
		this.hurried = LIFE.lasts;
		this.fled = true;
		// (its head under : it comes back up from where it is)
		for (const bird of this.flock) if (bird.tipping && bird.tipping < TIP.lasts - 0.6) bird.tipping = TIP.lasts - 0.6 * Math.min(1, bird.tipping / 0.7);
	}

	/** (x, z) is on one of them, or a hand's breadth off */
	public near(x: number, z: number) {
		return this.places.some((place) => Math.hypot(place.x - x, place.z - z) < place.reach);
	}

	public update(dt: number, around: Surroundings, season: Season, free: boolean) {
		if (!this.crossing) {
			if (free && (this.wait -= dt) < 0) this.cross(around, season);
			return;
		}
		this.swim(dt, around);
	}

	/** The way to its goal, bearing away from the pads, the raised leaves and the ice in front of it */
	private steer({ flora, threshold }: Surroundings) {
		const near = Math.max(0, AHEAD - Math.hypot(this.goal[0] - this.x, this.goal[1] - this.z));
		this.goal[0] += this.way[0] * near;
		this.goal[1] += this.way[1] * near;
		const toward = Math.atan2(this.goal[0] - this.x, this.goal[1] - this.z);
		let [wx, wz] = [Math.sin(toward), Math.cos(toward)];
		const [sx, sz] = [Math.sin(this.heading), Math.cos(this.heading)];
		if (this.age < 90)
			for (const list of [flora.pads, flora.crowns])
				for (const [px, pz, wide] of list) {
					const dx = px - this.x;
					const dz = pz - this.z;
					const far = Math.hypot(dx, dz) || 1e-3;
					const clear = far - wide - ROOM.side;
					if (clear > ROOM.from || dx * sx + dz * sz < -0.05) continue;
					// (round it, on the side it is already on)
					const push = Math.min(1, 1 - clear / ROOM.from) * 1.5;
					const hand = dx * sz - dz * sx > 0 ? -1 : 1;
					wx += ((-dx / far) * 0.45 + sz * hand) * push;
					wz += ((-dz / far) * 0.45 - sx * hand) * push;
				}
		for (const side of [1, -1]) {
			const angle = this.heading + side * 0.6;
			const iced = iceAt(this.x + Math.sin(angle) * 0.4, this.z + Math.cos(angle) * 0.4, threshold);
			wx -= sz * side * iced * 1.6;
			wz += sx * side * iced * 1.6;
		}
		return Math.atan2(wx, wz);
	}

	/** A point of the first one's way, so far behind it (m) */
	private along(back: number) {
		const at = this.trail.length - 1 - (back - this.left) / STEP;
		if (at >= this.trail.length - 1) return { x: this.x - Math.sin(this.heading) * Math.max(0, back), z: this.z - Math.cos(this.heading) * Math.max(0, back) };
		const k = Math.max(0, Math.floor(at));
		const [a, b] = [this.trail[k], this.trail[k + 1]];
		const f = Math.max(0, at - k);
		return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
	}

	/**
	 * One of those behind : it swims by itself toward a point of the way a little ahead of it, hurrying when it is late,
	 * waiting when it is upon the one before it
	 */
	private follow(bird: Bird, before: Bird, dt: number, time: number, tip: number) {
		const small = bird.kind === 'duckling';
		const room = (SIZE[bird.kind] + SIZE[before.kind]) * 0.5;
		// (each catching up, dropping back a little, in its own time)
		const place = bird.behind + Math.sin(time * 0.6 + bird.seed) * (small ? 0.014 : 0.05);
		let want = Math.min(this.pace + (bird.back - place) * FOLLOW.late, this.pace * 1.35 + 0.12) * (1 - tip * 0.92);
		// (as close as it may come : at the pace of the one before, then slower)
		const near = Math.min(bird.back - before.back, Math.hypot(before.x - bird.x, before.z - bird.z)) - room;
		if (near < 0.03) want = Math.min(want, before.pace * Math.max(0, 0.35 + near / 0.045));
		bird.pace += (Math.max(0, want) - bird.pace) * (1 - Math.exp(-dt * (small ? 4 : 3)));
		bird.back += (this.pace - bird.pace) * dt;
		const look = (small ? FOLLOW.duckling : FOLLOW.grown) + bird.pace * FOLLOW.faster;
		const to = this.along(bird.back - look);
		const aside = Math.sin(time * 0.8 + bird.seed * 3) * (small ? 0.02 : 0.05);
		const [dx, dz] = [to.x + Math.cos(bird.turn) * aside - bird.x, to.z - Math.sin(bird.turn) * aside - bird.z];
		const far = Math.hypot(dx, dz);
		bird.turn += wrapAngle(Math.atan2(dx, dz) - bird.turn) * (1 - Math.exp(-dt * (small ? 7 : 4.5))) * Math.min(1, bird.pace / 0.05);
		const gone = bird.pace * Math.max(0.3, Math.min(1.6, far / look)) * dt;
		bird.x += Math.sin(bird.turn) * gone;
		bird.z += Math.cos(bird.turn) * gone;
	}

	private swim(dt: number, around: Surroundings) {
		const { view, ripples, shades, flora, threshold, time, pointer } = around;
		this.age += dt;
		this.hurried = Math.max(0, this.hurried - dt);
		const lead = this.flock[0];
		// (startled : the first at once, each of the others a little after the one before it)
		this.flock.forEach((bird, i) => {
			const since = LIFE.lasts - this.hurried;
			const startled = this.hurried > 0 && (since > i * 0.07 || bird.alarm > 0.4);
			bird.alarm += ((startled ? 1 : 0) - bird.alarm) * (1 - Math.exp(-dt * (startled ? 7 : 2.4)));
			const beating = startled && since < FLAP.lasts + i * 0.07;
			bird.flap += ((beating ? 1 : 0) - bird.flap) * (1 - Math.exp(-dt * (beating ? 11 : 5)));
			bird.beat = bird.flap > 0.01 ? bird.beat + dt * FLAP.fast * (bird.kind === 'duckling' ? 1.4 : 1) : 0;
		});
		const hurry = lead.alarm;

		// The first one's way, a point of it kept every so often for those behind
		const tipped = lead.tipping > 0 && !this.hurried;
		const want = tipped ? 0.012 : LIFE.pace * (this.fled ? LIFE.wary : 1) * (1 + hurry * LIFE.hurry) * (0.9 + Math.sin(time * 0.5) * 0.1);
		this.pace += (want - this.pace) * (1 - Math.exp(-dt * (1.6 + hurry * 2.4)));
		const bend = wrapAngle(this.steer(around) - this.heading);
		this.heading += Math.max(-1, Math.min(1, bend * 1.8)) * dt * (0.9 + hurry * 1.6);
		const gone = this.pace * dt;
		this.x += Math.sin(this.heading) * gone;
		this.z += Math.cos(this.heading) * gone;
		this.left += gone;
		while (this.left >= STEP) {
			this.left -= STEP;
			this.trail.push({ x: this.x - Math.sin(this.heading) * this.left, z: this.z - Math.cos(this.heading) * this.left });
			if (this.trail.length > KEPT) this.trail.shift();
		}

		// They call, the first most often, its ducklings peeping back
		this.speaks -= dt;
		if (this.speaks < 0) {
			const others = this.flock.length > 1 && !this.hurried && Math.random() < 0.55;
			const bird = others ? this.flock[1 + Math.floor(Math.random() * (this.flock.length - 1))] : lead;
			this.speaks = this.hurried ? between(1.3, 1.9) : this.flock.length > 2 ? between(7, 16) : between(16, 34);
			if (!view.outside(bird.x, bird.z) && !bird.tipping) {
				bird.call = bird.kind === 'duckling' ? 0.35 : 0.75;
				cue(bird.kind === 'duckling' ? 'peep' : bird.kind === 'drake' ? 'rasp' : 'quack', view.across(bird.x, bird.z));
			}
		}

		let gone0 = true;
		this.wake -= dt;
		const waking = this.wake < 0;
		if (waking) this.wake = 0.06;
		this.flock.forEach((bird, i) => {
			const small = bird.kind === 'duckling';
			// Where it is : the first where it swims, the others after it
			const tipping = bird.tipping ? ease(bird.tipping / 0.7) * ease((TIP.lasts - bird.tipping) / 0.6) : 0;
			const before = bird.turn;
			if (i) this.follow(bird, this.flock[i - 1], dt, time, tipping);
			else {
				Object.assign(bird, { x: this.x, z: this.z, pace: this.pace, back: 0 });
				bird.turn += wrapAngle(this.heading - bird.turn) * (1 - Math.exp(-dt * 5));
			}
			const { x, z } = bird;
			const swims = bird.pace / LIFE.pace;
			const banking = wrapAngle(bird.turn - before) / Math.max(dt, 1e-3);
			const away = view.outside(x, z, SIZE[bird.kind] * 0.6);
			gone0 &&= away;

			// It tips up to feed, in the open, its tail to the sky
			bird.tip -= dt;
			if (bird.tip < 0 && !bird.tipping && !this.fled) {
				const open = !flora.pads.some(([px, pz, wide]) => Math.hypot(px - x, pz - z) < wide + 0.16) && !view.outside(x, z, -0.15) && depthAt(x, z) > 0.1 && iceAt(x, z, threshold) < 0.05;
				bird.tip = open ? between(...TIP.every) * (small ? 1.4 : 1) : 1;
				if (open && (!small || Math.random() < 0.5)) {
					bird.tipping = 1e-3;
					cue('dabble', view.across(x, z));
				}
			}
			if (bird.tipping) {
				bird.tipping += dt * (this.hurried ? 1.6 : 1);
				if (bird.tipping > TIP.lasts) bird.tipping = 0;
			}
			const tip = bird.tipping ? ease(bird.tipping / 0.7) * ease((TIP.lasts - bird.tipping) / 0.6) : 0;

			this.pose(bird, dt, { x, z, tip, swims, banking, time, pointer });
			const size = SIZE[bird.kind];
			shades.lay(x, z, 0.02, bird.turn, size * 0.36, size * 0.17, threshold);

			// On the water : the swell off its breast, two lines spreading behind it ; rings when it tips up
			if (!waking || away) return;
			const [sx, sz] = [Math.sin(bird.turn), Math.cos(bird.turn)];
			const strength = (small ? 0.3 : 1) * Math.min(2.2, 0.35 + swims * 0.65);
			// (up and down in turn : pushed down all along, the water only dips under it, no wave leaves it)
			const beat = Math.sin(this.age * 21 + bird.seed) > 0 ? 1 : -1;
			for (const side of [1, -1])
				ripples.push(x + sx * size * 0.24 + sz * side * size * 0.11, z + sz * size * 0.24 - sx * side * size * 0.11, small ? 0.02 : 0.03, 0.0005 * beat * strength);
			// (each stroke of its feet, one then the other, a small eddy behind it)
			const stroke = Math.sin(bird.phase) > 0 ? 1 : -1;
			if (stroke !== bird.stroke && swims > 0.35 && tip < 0.2) ripples.push(x - sx * size * 0.3 + sz * stroke * size * 0.1, z - sz * size * 0.3 - sx * stroke * size * 0.1, small ? 0.026 : 0.045, -0.001 * strength);
			bird.stroke = stroke;
			if (tip > 0.3 && Math.random() < 0.35) ripples.push(x + sx * size * 0.1 + between(-0.02, 0.02), z + sz * size * 0.1 + between(-0.02, 0.02), 0.03, between(-0.0009, 0.0005) * (small ? 0.5 : 1));
			if (bird.alarm > 0.3 && Math.random() < 0.6) ripples.push(x - sx * size * 0.2 + between(-0.05, 0.05), z - sz * size * 0.2 + between(-0.05, 0.05), 0.026, -0.0024 * (small ? 0.4 : 1));
		});
		if (gone0 && this.age > 6) return this.hide();
		// (those not of the party : shrunk to nothing)
		for (const bird of this.birds) if (!bird.out) this.body.joints[bird.root].scale.setScalar(1e-5);
		this.body.pose(_still);
		this.body.show(true);
	}

	private pose(
		bird: Bird,
		dt: number,
		{ x, z, tip, swims, banking, time, pointer }: { x: number; z: number; tip: number; swims: number; banking: number; time: number; pointer: Surroundings['pointer'] }
	) {
		const { joints } = this.body;
		const small = bird.kind === 'duckling';
		const size = SIZE[bird.kind];
		bird.phase += dt * (small ? 7.5 : 4.4) * (0.45 + Math.min(3, swims) * 0.55 + tip * 0.9);
		const { phase, seed, alarm: hurry } = bird;
		const root = joints[bird.root];
		const bob = Math.sin(phase) * 0.006 + Math.sin(time * 1.3 + seed) * 0.006;
		(root.shift ??= new Vector3()).set(x, (bob + 0.012 + hurry * 0.03 - tip * 0.075) * size, z);
		root.scale.setScalar(size);
		// (tipped up, rocking ; swimming, a hint of a roll at each stroke)
		root.turn.set(Math.sin(phase * 2) * 0.012 - hurry * 0.09 + tip * (1.32 + Math.sin(time * 5 + seed) * 0.07), bird.turn, Math.sin(phase) * 0.035 - Math.max(-0.12, Math.min(0.12, banking * 0.08)) + tip * Math.sin(time * 3.1 + seed) * 0.08);

		// Its head : steady as its body moves on, looking about, toward the pointer when it is near ; its bill open as it calls
		let look = Math.sin(time * 0.43 + seed) * Math.sin(time * 0.17 + seed * 2) * 0.9;
		let up = 0;
		if (pointer) {
			const far = Math.hypot(pointer.x - x, pointer.z - z);
			const angle = wrapAngle(Math.atan2(pointer.x - x, pointer.z - z) - bird.turn);
			if (far > size * 0.4 && far < 0.9 && Math.abs(angle) < 2.2) look = Math.max(-1.35, Math.min(1.35, angle));
		}
		bird.gaze += (look * (1 - hurry) * (1 - tip) - bird.gaze) * (1 - Math.exp(-dt * 3.2));
		bird.call = Math.max(0, bird.call - dt);
		if (bird.call > 0) up = Math.min(1, bird.call * 6);
		const beak = bird.call > 0 ? Math.abs(Math.sin(bird.call * (small ? 18 : 8.4))) : 0;
		const nod = Math.sin(phase * 2 + 0.6) * 0.055 * Math.min(1, swims);
		joints[bird.neck].turn.set(nod - up * 0.12 + hurry * 0.28 + tip * 0.42, bird.gaze * 0.38, 0);
		joints[bird.head].turn.set(-nod * 0.9 - up * 0.1 - hurry * 0.2 + tip * 0.3, bird.gaze * 0.62, bird.gaze * -0.08);
		joints[bird.jaw].turn.x = beak * 0.42;
		for (const bone of bird.scarf) joints[bone].scale.setScalar(this.festive ? 1 : 1e-4);
		if (bird.hat) wearHat(this.body, bird.hat, 1, Math.sin(phase * 2) * 0.05 - hurry * 0.3, Math.sin(time * 0.9 + seed) * 0.08);
		// (its tail wags now and then, its wings beat as it hurries)
		const wag = Math.max(0, Math.sin(time * 0.6 + seed)) ** 8;
		joints[bird.tail].turn.set(-0.1 - tip * 0.25, Math.sin(time * 17) * 0.3 * Math.max(wag, tip * 0.25), 0);
		bird.wings.forEach((wing, i) => {
			const side = i ? -1 : 1;
			// (off its back, its tips out and up, down again : never into its flanks)
			const open = bird.flap * (0.62 - 0.38 * Math.cos(bird.beat));
			joints[wing].turn.set(open * (small ? 0.3 : 0.34), -side * open * (small ? 0.7 : 0.52), side * open * 0.12);
		});
		for (const { bones, side } of bird.legs) {
			const stroke = Math.sin(phase + (side > 0 ? 0 : Math.PI));
			joints[bones[0]].turn.set(0.75 + stroke * 0.55, 0, 0);
			joints[bones[1]].turn.set(0.2 - Math.max(0, stroke) * 0.6, -side * 0.12, 0);
		}
	}

	/** Where its lead is, for the tests, the pictures */
	public get at() {
		return _v.set(this.x, 0, this.z);
	}

	public dispose() {
		this.body.dispose();
	}
}
