import { mix, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { Quaternion, Vector3 } from 'three/webgpu';

import { between, ease } from '#utils/math.ts';
import { asked, feast, lucky } from '#utils/secrets.ts';

import type { Vec2 } from '../../garden/shared';
import { cue } from '../../sound/cues';
import { depthAt, iceAt } from '../field';
import type { PondMaps } from '../water';

import { Beast, type Section, type Tint, standing } from './Beast';
import { DIVE, type Surroundings, sectionAt } from './common';
import { modelHat } from './festive';

const _turn = new Quaternion();
const SIZE = 0.82;
const UP = new Vector3(0, 1, 0);
/** Its arm, its forearm, its hand on its chest : the back of its hand to the sky, its palm on its fur */
const HANDS = [UP, UP, new Vector3(0, -1, 0)];
const SPINE = 11;
const STEP = 0.088;
const NECK = 0.34;
/**
 * Its pace (m/s), how deep it swims and how near the face it comes halfway (m), how high its middle lies on its back (its
 * flanks and its tail in the water, its belly, its paws and its face out of it) ; how long before the first, between two (s)
 */
const LIFE = { pace: 0.36, deep: 0.15, high: 0.072, afloat: -0.037, first: [22, 40], next: [80, 150] } as const;
/** Its middle above this, its back is out of the water ; below that, under it (m) */
const FACE = { out: -0.085, under: -0.1 } as const;
/** Its roll onto its belly : how long it lasts (s), how far behind its head its tail turns (shares of it) */
const ROLL = { lasts: 1.7, lag: 0.7 };
/** On its back : how its head's lean is shared down its neck and its chest ; the bone the rest moves about (its chest) */
const CURL = [0.38, 0.27, 0.19, 0.11, 0.05];
const HELD = 4;
/** On its back, how far past its way's end it goes on if it is still in sight (shares of its way), before it dives */
const DRIFTS_ON = 1.8;
/** And how deep it goes by under a pad or the ice, on its back still (m) */
const BELOW = 0.18;
/** And how its loins give, its haunches and its tail sinking behind it (rad, a bone) : held level, it lay on the water */
const SAG = 0.06;
/** Swimming on its belly, how its tail trails lower than its back : level, each beat flicked it out of the water (rad, a bone) */
const TRAIL = 0.03;
/** Diving, its nose down (rad, per m/s it sinks) */
const NOSE_DOWN = 1.5;
/** Its coat : its back, its throat and its belly */
const BROWN = [0.062, 0.036, 0.021];
const CREAM = [0.27, 0.195, 0.13];
/** Its camera, held on its belly : one crossing on its back in so many ; its flash, how long it lasts (s) */
const CAMERA_ODDS = 7;
const FLASH = 0.42;
/** The bone it lies on, its middle ; where its hand (its right one) takes it by its end, which way its fingers go over it */
const CHEST = 2;
const CAMERA = [0, -0.075, 0.14] as const;
const GRIP = new Vector3(0.056, -0.0835, 0.152);
const FINGERS = new Vector3(-0.6, -0.26, -0.75);
const coated = (pale: number, long: number): Tint => {
	const tone = (k: number) => BROWN[k] + (CREAM[k] - BROWN[k]) * pale;
	return [tone(0), tone(1), tone(2), long];
};

/**
 * An otter, now and then, in any season : it crosses the pond from one side of the screen to the other, under the pads,
 * its long body rolling in waves, its back breaking the water halfway. Nothing
 * stops it ; the fish get out of its way.
 */
export class Otter {
	public readonly body = new Beast();
	private readonly legs: { bones: number[]; side: number; front: boolean }[] = [];
	private crossing = false;
	/** At Christmas, it wears a red hat, and is out sooner */
	private readonly festive = feast() === 'christmas';
	private wait = this.pause();
	private from: [number, number] = [0, 0];
	private heading = 0;
	private long = 1;
	private gone = 0;
	private bow = 0;
	private wave = 0;
	private wake = 0;
	/** Its strokes so far : a ring on the water at each */
	private strokes = 0;
	/** This crossing, on its back from one edge to the other */
	private back = false;
	/** How it lies, or is turning to (`home`, round to its belly : only to dive), and how far in that turn (0..1) */
	private lying: 'belly' | 'back' | 'home' = 'belly';
	private turning = 0;
	/** Which side it rolls over on */
	private hand = 1;
	/** Pressed, or still in sight past its way's end (the page scrolled since) : down it goes, out of sight, never gone at once */
	private fleeing = false;
	/** How fast it goes down (m/s) */
	private sink = 0;
	/** Its back is out of the water : heard as it closes over it */
	private out = false;
	private heads = 0;
	/** Its camera's bone ; this crossing, it has it */
	private camera!: number;
	private shoots = false;
	private hat!: [hat: number, tip: number];
	/** Its flash : how bright now (0..1), where its lens is */
	private lit = 0;
	private readonly lens = new Vector3();
	/** Where it is, while it crosses */
	public readonly at = { x: 0, z: 0, y: 0 };

	/** Shaped bit by bit : a pause between two, for the page to have its frame */
	public *shape(maps: PondMaps) {
		const { body } = this;
		for (let i = 0; i < SPINE; i++) body.joint(i - 1, [0, 0, NECK - i * STEP]);
		// (a broad flat head, a neck as thick as it, low shoulders, a long supple back, heavy haunches, a tail thick at its root)
		const sections: [z: number, wide: number, up: number, down: number, y: number][] = [
			// (closed at its very tip, rounded)
			[0.5015, 0.0006, 0.0006, 0.0006, 0.002],
			[0.4995, 0.013, 0.0095, 0.011, 0.002],
			[0.494, 0.024, 0.016, 0.018, 0.002],
			[0.478, 0.034, 0.022, 0.024, 0.002],
			[0.455, 0.038, 0.027, 0.026, 0.003],
			[0.428, 0.049, 0.034, 0.03, 0.004],
			[0.395, 0.057, 0.038, 0.034, 0.004],
			[0.36, 0.056, 0.041, 0.039, 0.002],
			[0.31, 0.054, 0.044, 0.043, 0],
			[0.25, 0.063, 0.051, 0.05, 0],
			[0.19, 0.069, 0.054, 0.051, 0],
			[0.11, 0.06, 0.05, 0.05, 0.002],
			[0.03, 0.063, 0.054, 0.05, 0.004],
			[-0.04, 0.071, 0.057, 0.048, 0.003],
			[-0.1, 0.062, 0.049, 0.042, 0],
			[-0.16, 0.047, 0.038, 0.034, 0],
			[-0.24, 0.034, 0.028, 0.025, 0],
			[-0.33, 0.022, 0.018, 0.016, 0],
			[-0.42, 0.013, 0.011, 0.01, 0],
			[-0.49, 0.005, 0.004, 0.004, 0],
			[-0.5, 0.002, 0.002, 0.002, 0]
		];
		const spine: Section[] = sections.map(([z, wide, up, down, y]) => ({ at: [0, y, z], wide, up, down, bone: Math.min(SPINE - 1, Math.max(0, (NECK - z) / STEP - 0.5)) }));
		// (by how far from its nose, × its length ; the loft spreads its sections evenly, not its lengths)
		const zAt = (t: number) => sectionAt(sections, t);
		const step = (from: number, to: number, x: number) => ease((x - from) / (to - from));
		const bump = (x: number, at: number, wide: number) => Math.exp(-(((x - at) / wide) ** 2));
		body.loft(
			spine,
			84,
			28,
			(t, a) => {
				const z = zAt(t);
				const up = Math.sin(a);
				const side = Math.abs(Math.cos(a));
				// (its muzzle, its cheeks, its throat and its chest cream ; its belly paler than its back)
				const throat = step(0.1, -0.45, up) * step(0.12, 0.3, z);
				const cheeks = step(0.55, 0.95, side) * bump(z, 0.43, 0.045) * 0.75;
				const belly = step(-0.1, -0.8, up) * 0.7;
				const lips = bump(z, 0.474, 0.014) * step(0.35, 0.9, side) * 0.8;
				const pale = Math.min(1, Math.max(throat, cheeks, belly, lips));
				// (its hair short on its face, long on its back, sleek on its tail)
				const long = 0.22 + 0.78 * step(0.42, 0.24, z) - 0.35 * step(-0.12, -0.35, z);
				// (its mouth, a dark line under its nose, drawn back along its cheeks ; down to its very lips, a short velvet)
				const mouth = bump(up, -0.32, 0.07) * step(0.435, 0.455, z);
				const [r, g, b] = coated(pale, long);
				const dim = 1 - mouth * 0.72;
				return [r * dim, g * dim, b * dim, z > 0.486 ? 0.13 : long * (1 - mouth * 0.5)];
			},
			(t, a) => {
				const z = zAt(t);
				const up = Math.sin(a);
				const side = Math.abs(Math.cos(a));
				// (its brow, the hollow before it, its shoulder blades and its haunches under the skin, the furrow of its spine)
				const blades = 0.1 * bump(z, 0.2, 0.04) * bump(up, 0.72, 0.22);
				const haunch = 0.06 * bump(z, -0.05, 0.05) * bump(up, 0.5, 0.35);
				const furrow = -0.05 * step(0.93, 1, up) * step(0.32, 0.22, z) * step(-0.2, -0.05, z);
				const brow = 0.07 * bump(z, 0.437, 0.014) * bump(side, 0.6, 0.22) * (up > 0 ? 1 : 0);
				const stop = -0.09 * bump(z, 0.46, 0.012) * step(0.3, 0.9, up);
				// (the root of its limbs swelling out of its flanks : they grow from it, never stuck on)
				const roots = (0.17 * bump(z, 0.188, 0.034) + 0.2 * bump(z, -0.06, 0.04)) * bump(up, -0.42, 0.34) * step(0.3, 0.7, side);
				return 1 + blades + haunch + furrow + brow + stop + roots;
			},
			72
		);
		// (its nose : a broad dark leather pad, two nostrils)
		body.ball([0, 0.0085, 0.4925], [0.0145, 0.0095, 0.0088], 0, (n) => (n.z > 0.2 && Math.abs(Math.abs(n.x) - 0.5) < 0.2 ? [0.004, 0.003, 0.003, 0] : [0.03, 0.022, 0.02, 0]), 10);
		yield;
		for (const side of [1, -1]) {
			// (its ears small and round, close to its head, dark within)
			body.ball([side * 0.047, 0.026, 0.372], [0.013, 0.012, 0.0075], 0, (n) => (n.z > 0.55 ? [0.045, 0.028, 0.018, 0.08] : [0.062, 0.037, 0.022, 0.2]), 12);
			// (its eyes small, dark, wet, set deep in its brow, well forward, looking ahead and aside ; a furred lid over them)
			body.ball([side * 0.0232, 0.0212, 0.452], [0.0068, 0.0064, 0.0076], 0, () => [0.012, 0.007, 0.004, 0], 12);
			body.ball([side * 0.0212, 0.0226, 0.4495], [0.0078, 0.0066, 0.0088], 0, () => [0.05, 0.03, 0.018, 0.1], 12);
			// (its whiskers, stiff, swept back)
			for (let k = 0; k < 7; k++) {
				const out = 0.045 + (k % 3) * 0.013;
				const from: [number, number, number] = [side * (0.024 + (k % 2) * 0.006), 0.001 + (k % 3) * 0.004, 0.483 - k * 0.0025];
				body.hair(from, [from[0] + side * out, from[1] - 0.004, from[2] + 0.012 - k * 0.009], 0.0009, 0, [0.5, 0.44, 0.36, 0]);
			}
			for (const front of [true, false]) {
				const at: [number, number, number] = [side * (front ? 0.037 : 0.043), front ? -0.022 : -0.017, front ? 0.2 : -0.055];
				const bones = body.muscled(
					front ? 1 : 4,
					at,
					front
						? [
								{ long: 0.05, wide: [0.026, 0.026, 0.019] },
								{ long: 0.046, wide: [0.018, 0.019, 0.013], flat: 0.8 }
							]
						: [
								{ long: 0.062, wide: [0.037, 0.036, 0.024] },
								{ long: 0.056, wide: [0.023, 0.021, 0.014], flat: 0.8 }
							],
					// (the very coat of the flank they leave, cream within, brown without ; browner, shorter down to the paw)
					(t, a) => {
						const root = 1 - step(0, 0.75, t);
						const within = step(0.25, -0.75, Math.sin(a));
						return coated(within * 0.62 * (0.45 + root * 0.55) + root * 0.12, (front ? 0.13 : 0.2) + 0.72 * root);
					},
					26,
					[22, 12]
				);
				const end: [number, number, number] = [at[0], at[1], at[2] - (front ? 0.093 : 0.115)];
				// (a wrist before : its hand lies flat on its chest, however its forearm comes to it)
				if (front) bones.push(body.joint(bones[1], end));
				const last = bones[bones.length - 1];
				const long = front ? 0.041 : 0.058;
				// (the middle toes the longest)
				const fan = (front ? [-0.72, -0.36, 0, 0.36, 0.72] : [-0.7, -0.35, 0, 0.35, 0.7]).map((angle, k) => [angle, long * [0.8, 0.95, 1, 0.95, 0.8][k]] as [number, number]);
				// (broad webbed paddles behind, small round mitts before : furred down to the knuckles, the web paler
				// between dark toes, the sole a warm leather ; its claws short and dull, hardly seen)
				const paw: [number, number, number] = [end[0], end[1], end[2] + (front ? -0.001 : 0.006)];
				body.paw(
					paw,
					fan,
					front
						? { wrist: 0.0125, toe: 0.0042, thick: 0.0092, web: 0.68, dip: 0.16, bow: 0.007 }
						: { wrist: 0.0125, toe: 0.0047, thick: 0.0088, web: 0.93, dip: 0.17, bow: 0.006 },
					last,
					(out, onToe, top) => {
						const fur = 1 - step(0.25, 0.7, out);
						const skin = top ? [0.092 - onToe * 0.044, 0.06 - onToe * 0.031, 0.042 - onToe * 0.024] : [0.125 - onToe * 0.058, 0.086 - onToe * 0.044, 0.068 - onToe * 0.037];
						const tone = (k: number) => skin[k] + (BROWN[k] * 1.05 - skin[k]) * fur * (top ? 1 : 0.4);
						return [tone(0), tone(1), tone(2), 0.05 + (top ? 0.12 : 0.02) * fur];
					}
				);
				const bow = front ? 0.007 : 0.006;
				for (const [angle, reach] of fan) {
					const [sx, sz] = [Math.sin(angle), -Math.cos(angle)];
const claw = (k: number, r: number): Section => ({ at: [paw[0] + sx * (reach * 0.93 + 0.0062 * k), paw[1] + 0.0018 - bow - 0.0026 * k * k, paw[2] + sz * (reach * 0.93 + 0.0062 * k)], wide: r, up: r, bone: last });
					body.loft([claw(0, 0.0014), claw(0.5, 0.0011), claw(1, 0.0003)], 3, 5, () => [0.03, 0.022, 0.017, 0.05]);
				}
				this.legs.push({ bones, side, front });
			}
			yield;
		}
		this.camera = this.modelCamera();
		yield;
		// (set between its ears, clear of its eyes)
		this.hat = modelHat(body, 0, { at: [0, 0.0385, 0.38], r: 0.036, high: 0.098, lean: -0.12, falls: 0.7, mark: { cloth: 0.035, wool: 0.3 } });
		yield;
		body.build(
			maps,
			'Otter',
			(rest, tint) => {
				// (its coat never one brown : warmer here, greyer there, darker down its spine)
				const broad = texture(maps.noise, rest.xz.mul(2.1) as Vec2).g;
				const fine = texture(maps.noise, rest.xz.mul(vec2(9, 3)) as Vec2).r;
				const tone = broad.mul(0.5).add(fine.mul(0.5)).add(0.5);
				const warm = mix(vec3(0.94, 0.98, 1.06), vec3(1.12, 1, 0.86), broad);
				return mix(tint.rgb, tint.rgb.mul(tone).mul(warm), smoothstep(0.02, 0.1, tint.a)) as typeof rest;
			},
			0.5,
			true,
			0,
			{ layers: 9, long: 0.0165, rows: 38 }
		);
		return this;
	}

	/**
	 * An old film camera on its belly, its lens to the sky : a body in black leather between two plates of brushed metal,
	 * its ends round, a deep lens, its small windows, its dials along its top.
	 * Unseen (shrunk to nothing) but when it has it
	 */
	private modelCamera() {
		const { body } = this;
		const [, y, z] = CAMERA;
		const bone = body.joint(CHEST, [0, -0.05, z]);
		const HALF = 0.0445;
		const DEEP = 0.0115;
		const squared = (_: number, a: number) => 1 / (Math.abs(Math.cos(a)) ** 9 + Math.abs(Math.sin(a)) ** 9) ** (1 / 9);
		/** Brushed metal : what it mirrors, lighter and darker round it */
		const metal = (a: number, k = 1): Tint => {
			const shine = (0.27 + 0.15 * Math.max(0, Math.sin(a * 2 + 0.7)) ** 2 + 0.035 * Math.sin(a * 5)) * k;
			return [shine, shine * 0.92, shine * 0.8, 0];
		};
		// (a slice of the body, from end to end : how far up it lies, how high it is ; its ends round)
		const slice = (up: number, high: number, deep: number, half: number, tint: (t: number, a: number) => Tint) => {
			const ends = [0, 0.08, 0.3, 0.6, 1];
			const round = (k: number) => Math.sqrt(1 - (1 - k) ** 2);
			const sections = [
				...ends.map((k): Section => ({ at: [-half + k * deep, y, z + up], wide: high, up: Math.max(0.0005, deep * round(k)), bone })),
				...[...ends].reverse().map((k): Section => ({ at: [half - k * deep, y, z + up], wide: high, up: Math.max(0.0005, deep * round(k)), bone }))
			];
			body.loft(sections, 54, 36, tint, squared);
		};
		const grain = (): Tint => {
			const k = 0.75 + Math.random() * 0.55;
			return [0.017 * k, 0.0155 * k, 0.0145 * k, 0];
		};
		slice(-0.0025, 0.0165, DEEP, HALF, grain);
		slice(0.0195, 0.0068, DEEP + 0.0007, HALF + 0.0004, (_t, a) => metal(a));
		slice(-0.0208, 0.0024, DEEP + 0.0006, HALF + 0.0003, (_t, a) => metal(a, 0.9));
		// (turned round the lens' own way, down toward the eye : `ribs`, for the fingers to grip)
		const turned = (x: number, up: number, stops: [far: number, r: number][], tint: (t: number, a: number) => Tint, ribs = 0) =>
			body.loft(
				stops.map(([far, r], i) => ({ at: [x + i * 1e-5, y - far, z + up], wide: r, up: r, bone })),
				stops.length * 3,
				ribs ? ribs * 4 : 40,
				tint,
				ribs ? (t, a) => (t > 0.12 && t < 0.88 ? 1 + 0.022 * Math.sign(Math.sin(a * ribs)) : 1) : undefined
			);
		const black = (k = 1): Tint => [0.02 * k, 0.019 * k, 0.019 * k, 0];
		const LENS = -0.003;
		turned(0.002, LENS, [[0.0105, 0.0185], [0.0128, 0.0185], [0.0132, 0.018], [0.0134, 0.012]], (_t, a) => metal(a, 1.05));
		turned(0.002, LENS, [[0.0125, 0.0155], [0.0142, 0.0157], [0.0186, 0.0157], [0.0192, 0.0148], [0.0194, 0.011]], (_t, a) => black(Math.sin(a * 24) > 0 ? 1.7 : 0.7), 24);
		turned(0.002, LENS, [[0.019, 0.0142], [0.0208, 0.0143], [0.0213, 0.0138], [0.0214, 0.0124]], (_t, a) => metal(a, 1.1));
		turned(0.002, LENS, [[0.021, 0.0133], [0.0234, 0.0133], [0.0239, 0.0128], [0.024, 0.0114]], () => black(1.1));
		turned(0.002, LENS, [[0.0212, 0.0088], [0.0222, 0.0098], [0.0232, 0.0108], [0.024, 0.0116]], (_t, a) => black(Math.sin(a * 2 + 1) > 0.6 ? 2.4 : 0.8));
		// (its glass, deep, coated : violet, a green gleam aside, the sky in one corner)
		body.ball([0.002, y - 0.0208, z + LENS], [0.0098, 0.0021, 0.0098], bone, (n) => {
			const sky = Math.hypot(n.x + 0.42, n.z - 0.4) < 0.17;
			const gleam = Math.exp(-(((n.x - 0.4) / 0.2) ** 2) - ((n.z + 0.35) / 0.2) ** 2);
			const rim = Math.min(1, Math.hypot(n.x, n.z)) ** 3;
			return sky ? [0.72, 0.8, 0.9, 0] : [0.014 + rim * 0.05 + gleam * 0.02, 0.012 + gleam * 0.1, 0.034 + rim * 0.09 + gleam * 0.07, 0];
		}, 20);
		// (its windows, in the upper plate : the finder's, the small one beside, the frosted one the flash goes off in)
		const pane = (x: number, wide: number, high: number, tint: Tint) => {
			body.loft(
				[
					[-1, 0.0005],
					[-1, 1],
					[1, 1],
					[1, 0.0005]
				].map(([k, open]) => ({ at: [x + k * wide, y - DEEP - 0.0004, z + 0.0198], wide: high * open, up: 0.0009, bone })),
				9,
				16,
				() => tint,
				squared
			);
		};
		pane(0.0305, 0.0062, 0.0042, black(0.8));
		pane(0.0305, 0.0048, 0.0029, [0.05, 0.075, 0.1, 0]);
		pane(0.011, 0.0066, 0.0034, black(0.9));
		pane(0.011, 0.0056, 0.0025, [0.6, 0.58, 0.5, 0]);
		pane(-0.0085, 0.0028, 0.0026, black(0.6));
		// (along its top : the button, the dial of its speeds, the crank)
		const knob = (x: number, from: number, to: number, r: number, k = 1) =>
			body.loft(
				[
					[0, 1],
					[0.75, 1],
					[1, 0.86],
					[1, 0.01]
				].map(([t, open], i) => ({ at: [x, y, z + from + (to - from) * t + i * 1e-5], wide: r * open, up: r * open, bone })),
				9,
				44,
				(_t, a) => metal(a, k),
				(t, a) => (t < 0.6 ? 1 + 0.03 * Math.sign(Math.sin(a * 11)) : 1)
			);
		knob(-0.0335, 0.025, 0.0305, 0.0062);
		knob(-0.0175, 0.025, 0.0298, 0.0055, 0.92);
		knob(-0.0255, 0.025, 0.0292, 0.0023, 1.15);
		knob(0.034, 0.025, 0.0305, 0.0058, 0.95);
		return bone;
	}

	/** Its flash going off : how bright, and where */
	public get flash() {
		return this.lit > 0 ? { bright: this.lit, at: this.lens } : null;
	}

	public get present() {
		return this.crossing;
	}

	private pause() {
		return asked('otter') ? 5 : this.festive ? between(12, 20) : between(...LIFE.first);
	}

	/** Its first crossing a while from now */
	public hold() {
		this.hide();
		this.wait = this.pause();
	}

	public hide() {
		this.crossing = false;
		this.body.show(false);
		this.wait = between(...LIFE.next);
	}

	/** Across, from one edge to the one facing it : the way with the most open water of a few */
	public cross({ view, threshold, flora }: Surroundings, onBack = asked('otter') || this.festive || (!this.back && Math.random() < 0.75)) {
		this.back = onBack;
		this.shoots = onBack && lucky('otter', CAMERA_ODDS);
		this.lit = 0;
		this.lying = onBack ? 'back' : 'belly';
		this.turning = 0;
		this.fleeing = false;
		this.out = false;
		this.sink = 0;
		this.hand = Math.random() < 0.5 ? -1 : 1;
		let best = -Infinity;
		for (let i = 0; i < 9; i++) {
			const angle = Math.random() * Math.PI * 2;
			const a = view.beyond(angle, SIZE * 0.62);
			const b = view.beyond(angle + Math.PI + between(-0.35, 0.35), SIZE * 0.62);
			const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
			let open = 0;
			for (let k = 1; k < 10; k++) {
				const x = a[0] + ((b[0] - a[0]) * k) / 10;
				const z = a[1] + ((b[1] - a[1]) * k) / 10;
				open += Math.min(0.5, depthAt(x, z)) - iceAt(x, z, threshold) * 0.8;
			}
			// (rather a long way across than a corner cut)
			// (to float on its back, the clearest way of them all : the pads keep it under)
			const ux = (b[0] - a[0]) / long;
			const uz = (b[1] - a[1]) / long;
			const met = onBack ? flora.pads.filter(([px, pz, wide]) => Math.abs((px - a[0]) * uz - (pz - a[1]) * ux) < wide + SIZE * 0.16 && !view.outside(px, pz)).length : 0;
			const worth = open + long * 0.5 - met * 0.9;
			if (worth < best) continue;
			best = worth;
			this.from = a;
			this.long = long;
			this.heading = Math.atan2(b[0] - a[0], b[1] - a[1]);
		}
		this.gone = 0;
		this.bow = between(0.06, 0.14) * (Math.random() < 0.5 ? -1 : 1);
		this.crossing = true;
	}

	/**
	 * Its arm bent so that its hand is on its camera, however its chest curls : its shoulder and its wrist known, its elbow
	 * falls between them, out to its side
	 */
	private holding(bones: number[], side: number) {
		const { joints } = this.body;
		const [shoulder, elbow, wrist] = bones.map((bone) => joints[bone].at);
		const chest = joints[CHEST];
		_turn.setFromEuler(chest.turn);
		const hand = GRIP.clone().setX(GRIP.x * side).sub(chest.at).applyQuaternion(_turn).add(chest.at);
		hand.z += chest.slid;
		const reach = hand.sub(shoulder);
		const [upper, lower] = [shoulder.distanceTo(elbow), elbow.distanceTo(wrist)];
		const far = Math.min(reach.length(), (upper + lower) * 0.995);
		reach.setLength(far);
		const along = (upper ** 2 - lower ** 2 + far ** 2) / (2 * far);
		const way = reach.clone().normalize();
		const out = new Vector3(side, -0.6, 0);
		out.addScaledVector(way, -out.dot(way)).setLength(Math.sqrt(Math.max(0, upper ** 2 - along ** 2)));
		const bend = way.multiplyScalar(along).add(out);
		return [bend, reach.sub(bend), FINGERS.clone().setX(FINGERS.x * side).applyQuaternion(_turn)];
	}

	/** The room it takes on the water, its head to its tail (m) */
	public get places() {
		if (!this.crossing) return [];
		return [0.3, 0, -0.3].map((along) => ({ x: this.at.x + Math.sin(this.heads) * along * SIZE, z: this.at.z + Math.cos(this.heads) * along * SIZE, reach: SIZE * 0.17 }));
	}

	/** (x, z) is on it, or `margin` (m) from it */
	public under(x: number, z: number, margin = 0) {
		if (!this.crossing) return false;
		const dx = x - this.at.x;
		const dz = z - this.at.z;
		const along = dx * Math.sin(this.heads) + dz * Math.cos(this.heads);
		const aside = dx * Math.cos(this.heads) - dz * Math.sin(this.heads);
		return Math.abs(along) < SIZE * 0.5 + margin && Math.abs(aside) < SIZE * 0.13 + margin;
	}

	/** Something fell at (x, z) : on it, it turns over and dives */
	public startle(x: number, z: number) {
		if (!this.under(x, z, 0.03)) return;
		// (caught in the act : it takes your picture first)
		if (this.shoots && !this.fleeing && this.lying === 'back') {
			this.lit = 1;
			cue('shutter');
		}
		this.fleeing = true;
	}

	public update(dt: number, around: Surroundings, free: boolean) {
		if (!this.crossing && free) {
			this.wait -= dt;
			if (this.wait < 0) this.cross(around);
		}
		if (this.crossing) this.swim(dt, around);
	}

	private swim(dt: number, around: Surroundings) {
		const { view, ripples, shades, threshold, flora } = around;
		const { body } = this;
		const { lying } = this;
		const over = lying === 'belly' ? 0 : lying === 'back' ? 1 : 1 - ease(this.turning);
		/** Midway through its roll (0 before and after) */
		const rolling = lying === 'home' ? Math.sin(this.turning * Math.PI) : 0;
		const diving = this.fleeing && lying === 'belly';
		this.sink += ((diving ? DIVE.pace : 0) - this.sink) * (1 - Math.exp(-dt * 1.1));
		// (on its back it lets itself drift, its feet paddling ; diving, it kicks off)
		this.gone += LIFE.pace * (1 - over * 0.62) * (1 + this.sink * 1.6) * (1 + Math.sin(this.wave * 0.5) * 0.12) * dt;
		const t = this.gone / this.long;
		// (a gentle bow, never a ruled line)
		const aside = Math.sin(t * Math.PI * 2) * this.bow;
		const slope = (Math.cos(t * Math.PI * 2) * this.bow * Math.PI * 2) / this.long;
		const heading = this.heading + Math.atan(slope);
		const x = this.from[0] + Math.sin(this.heading) * this.gone + Math.cos(this.heading) * aside;
		const z = this.from[1] + Math.cos(this.heading) * this.gone - Math.sin(this.heading) * aside;
		this.heads = heading;
		if (this.at.y < -DIVE.gone || (t >= 1 && view.outside(x, z, SIZE * 0.5))) return this.hide();
		// (on its back, it drifts on out of sight rather than turn over)
		if (t >= (this.back ? DRIFTS_ON : 1)) this.fleeing = true;
		const iced = iceAt(x, z, threshold);
		// (only in the open does its back break the water : under the pads it stays well down, never through one)
		const [sx, sz] = [Math.sin(heading), Math.cos(heading)];
		const covered = (ahead: number) => flora.pads.some(([px, pz, wide]) => {
			const along = (px - x) * sx + (pz - z) * sz;
			return along > -SIZE * 0.5 - wide && along < SIZE * 0.5 + ahead + wide && Math.abs((px - x) * sz - (pz - z) * sx) < wide + SIZE * 0.2;
		});
		// (on its back all the way : only startled does it turn over, to dive)
		if (lying === 'back' && this.fleeing) this.lying = 'home';
		else if (lying === 'home') {
			this.turning += dt / ROLL.lasts;
			if (this.turning >= 1) this.lying = 'belly';
		}
		if (this.lying !== lying) this.turning = 0;
		const crest = covered(0.22) ? 0 : ease((0.36 - Math.abs(t - 0.5)) / 0.2) * (1 - iced);
		const bed = Math.max(0.07, depthAt(x, z) - 0.06);
		const afloat = LIFE.afloat + Math.sin(around.time * 1.5) * 0.003;
		const floats = iced < 0.15 && !covered(0.35);
		const want = this.lying === 'back' ? (floats ? afloat : -Math.min(BELOW, bed)) : -Math.min(LIFE.deep + (LIFE.high - LIFE.deep) * crest, bed);
		if (diving) this.at.y -= this.sink * dt;
		else this.at.y = this.gone < 0.02 ? want : this.at.y + (want - this.at.y) * (1 - Math.exp(-dt * 2.5));
		this.at.x = x;
		this.at.z = z;
		// (heard as the water closes over it, while it still turns over sometimes ; of its own accord, under a pad, it slips in)
		if (this.at.y > FACE.out) this.out = true;
		else if (this.out && this.at.y < FACE.under) {
			this.out = false;
			if (iced < 0.3 && !view.outside(x, z)) cue(this.fleeing ? 'plunge' : 'sink', view.across(x, z));
		}

		// Its body : a wave running down it, up and down as otters swim, a little from side to side
		this.wave += dt * (6.4 - over * 3.6);
		const supple = 1 - over * 0.72;
		for (let i = 1; i < SPINE; i++) {
			const back = i / (SPINE - 1);
			// (rolling, its whole body bent to the side it turns on, its tail sweeping round)
			body.joints[i].turn.x = Math.sin(this.wave - i * 0.62) * (0.05 + back * 0.12) * supple + rolling * 0.05 + (i > HELD && i < 9 ? SAG * over - TRAIL * (1 - over) : 0);
			body.joints[i].turn.y = Math.sin(this.wave * 0.5 - i * 0.5) * (0.04 + back * 0.09) + rolling * this.hand * (0.05 + back * 0.07);
			// (its head turns first, then its shoulders, its haunches, its tail : a twist running down it)
			body.joints[i].turn.z = this.rolled(i) - this.rolled(i - 1);
		}
		// (on its back, its head up on its chest : its whole face seen, looking about)
		// (its neck and its chest curling up together, vertebra after vertebra : bent at one, it was a stick)
		// (and laid back down as it sinks under a pad, the ice : its face never through the water over it)
		const look = ease((this.at.y + 0.15) / 0.09) * over * over * (1.05 + Math.sin(around.time * 0.8) * 0.07);
		const about = Math.sin(around.time * 0.55) * 0.3 * over;
		// (its neck drawn into its shoulders, the more so floating : never a long tube)
		for (let i = 1; i <= 3; i++) body.joints[i].slid = 0.009 + over * 0.015;
		CURL.forEach((share, i) => {
			body.joints[i + 1].turn.x -= look * share;
			body.joints[i + 1].turn.y -= about * share;
		});
		for (const { bones, side, front } of this.legs) {
			// (its front paws along its chest, its hind feet kicking together, then trailing)
			// (the foot after the thigh, as a whip : open as it draws up, closing as it drives back)
			const kick = Math.sin(this.wave - 2.4 + side * 0.35);
			const whip = Math.sin(this.wave - 3.5 + side * 0.35);
			const out = front ? 0.3 + Math.sin(this.wave * 0.5 + side) * 0.22 : 0.5 + kick * 0.42;
			body.joints[bones[0]].turn.set(front ? -0.1 : kick * 0.32, -side * out, 0);
			body.joints[bones[1]].turn.set(front ? 0 : whip * 0.3, -side * (front ? -0.35 : -0.12 + whip * 0.46), 0);
			if (front) body.joints[bones[2]].turn.set(0, 0, 0);
			if (over < 0.01) continue;
			// (on its back, its front paws gathered on its chest, busy ; its hind feet spread, paddling)
			const busy = Math.sin(around.time * 3.1 + side * 0.6) * 0.12;
			// (one foot after the other, the knee drawn up to the side then the foot pushed back ; stronger, then idling, never
			// still)
			const effort = 0.72 + Math.sin(around.time * 0.6) * 0.28;
			const beat = around.time * 3.4 + side * 1.35;
			const drawn = Math.sin(beat) * effort;
			const push = Math.sin(beat - 1.1) * effort;
			// (or holding its camera, a hand at each end of it, never over its lens)
			if (front && this.shoots) {
				body.aim(bones, this.holding(bones, side), HANDS, over);
				continue;
			}
			const ways: [number, number, number][] = front
				? [
						[0.42, -0.72, -0.7],
						[-0.5, -0.4 + busy * 0.4, 0.85 + busy],
						[-0.55, -0.16 + busy * 0.3, 0.7 + busy * 1.6]
					]
				: [
						[0.72 + drawn * 0.14, -0.3 - drawn * 0.12, -0.42 + drawn * 0.5],
						[0.3 - push * 0.55, -0.16 - push * 0.16, -0.9]
					];
			body.aim(bones, ways.map(([x, y, z]) => new Vector3(side * x, y, z)), front ? HANDS : UP, over);
		}
		body.joints[this.camera].scale.setScalar(this.shoots ? 1 : 1e-4);
		const [hat, tip] = this.hat;
		body.joints[hat].scale.setScalar(this.festive ? 1 : 1e-4);
		body.joints[tip].turn.set(Math.sin(this.wave * 0.5) * 0.1, Math.sin(around.time * 0.9) * 0.08, 0);
		body.pose(standing(x, this.at.y, z, heading, Math.sin(this.wave) * 0.05 * supple - NOSE_DOWN * this.sink, this.rolled(HELD) + Math.sin(this.wave * 0.5) * 0.16 * supple, SIZE), HELD);
		body.show(true, this.at.y > -0.17);
		if (this.lit > 0) {
			this.lit = Math.max(0, this.lit - dt / FLASH);
			this.lens.set(0.011, -0.089, 0.16).sub(body.joints[this.camera].at).applyMatrix4(body.joints[this.camera].world);
		}
		shades.lay(x, z, Math.max(0.01, -this.at.y), heading, SIZE * 0.36, SIZE * 0.065, threshold);

		// On the water over it : the swell it pushes ahead, rings along its wake (none where the ice lies)
		this.wake -= dt;
		if (this.wake < 0 && iced < 0.5 && this.at.y > -0.3) {
			this.wake = 0.07;
			const near =
				over > 0.5 && this.at.y > -0.09
					? 0.5
					: 1 - Math.min(1, (-this.at.y - LIFE.high) / (LIFE.deep - LIFE.high));
			const lift = -0.0009 - near * 0.0013;
			for (const side of [1, -1])
				ripples.push(x + Math.sin(heading) * SIZE * 0.38 + Math.cos(heading) * side * 0.05, z + Math.cos(heading) * SIZE * 0.38 - Math.sin(heading) * side * 0.05, 0.035, lift);
			// (afloat, the water laps at its flanks, its haunches : a line where it lies in it)
			if (over > 0.5 && this.at.y > -0.09)
				for (const side of [1, -1]) {
					const along = between(-0.12, 0.28) * SIZE;
					ripples.push(x + sx * along + sz * side * 0.062, z + sz * along - sx * side * 0.062, 0.022, between(-0.0016, 0.0012));
				}
			if (near > 0.5) ripples.push(x - Math.sin(heading) * SIZE * 0.3, z - Math.cos(heading) * SIZE * 0.3, 0.03, -0.0012);
		}
		// (each stroke a ring from its shoulders, then one from its haunches : a steady push alone drags the water along, it
		// sends nothing out ; none once well down)
		const strokes = Math.floor(this.wave / Math.PI);
		if (strokes !== this.strokes) {
			this.strokes = strokes;
			const strength = (1 + over * 0.2) * Math.max(0, Math.min(1, (0.34 + this.at.y) / 0.16)) * (1 - iced);
			const fore = strokes % 2 === 0;
			const along = (fore ? 0.3 : -0.12) * SIZE;
			const off = (fore ? 0.03 : 0.07) * (strokes % 4 < 2 ? 1 : -1);
			if (strength > 0.05) ripples.push(x + Math.sin(heading) * along + Math.cos(heading) * off, z + Math.cos(heading) * along - Math.sin(heading) * off, fore ? 0.05 : 0.042, -0.0043 * strength);
		}
		// (its roll stirs the water round it)
		if (rolling > 0.35 && iced < 0.5 && Math.random() < dt * 9) {
			const side = Math.random() < 0.5 ? -1 : 1;
			const along = between(-0.25, 0.3) * SIZE;
			ripples.push(x + Math.sin(heading) * along + Math.cos(heading) * side * 0.07, z + Math.cos(heading) * along - Math.sin(heading) * side * 0.07, 0.04, -0.0024 * rolling);
		}
	}

	/** How far round its spine is at this bone (rad), its head the first to turn */
	private rolled(bone: number) {
		if (this.lying === 'belly') return 0;
		const half = Math.PI * this.hand;
		if (this.lying === 'back') return half;
		const t = Math.max(0, Math.min(1, this.turning * (1 + ROLL.lag) - (bone / (SPINE - 1)) * ROLL.lag));
		return half * (1 + ease(t));
	}

	public dispose() {
		this.body.dispose();
	}
}
