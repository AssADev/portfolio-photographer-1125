import { abs, length, mix, normalize, smoothstep, step, texture, vec2, vec3 } from 'three/tsl';
import { Vector3 } from 'three/webgpu';

import { between, ease } from '#utils/math.ts';

import type { Vec2 } from '../../garden/shared';
import { depthAt } from '../field';
import type { PondMaps } from '../water';

import { Beast, type Tint, standing } from './Beast';
import { DIVE, type Surroundings, apart, deepWay, sectionAt, wrapAngle } from './common';
import { dabs } from './light';

const SIZE = 0.088;
/** Its leap (s, m high), its strokes (s), how long it sits, floats, between two croaks (s) ; leaving (m/s) */
const LIFE = { leap: 0.5, high: 0.15, stroke: 1.15, sits: [16, 34], floats: [7, 13], croak: [5, 11], push: 0.42 } as const;
/** Floating, only its eyes out : its feet this far under (× its length) */
const AFLOAT = -0.27;
/** Its eyes : where (its right one), how round (× its length) */
const EYE = { x: 0.133, y: 0.219, z: 0.318, r: 0.042 } as const;
/** Which way its right eye looks ; a blink : how long (s), how long between two (s), how often it blinks twice */
const GAZE = [0.72, 0.62, 0.3] as const;
const BLINK = { lasts: 0.24, every: [2.2, 6.5], twice: 0.25 } as const;
/** Sitting : how far it leans back on its haunches (rad), how high its middle is then (× its length) */
const SITTING = { lean: 0.36, lift: 0.085 } as const;

/** Sitting : the way each segment of its limbs goes, from its body to its toes (its right ones ; y up, z ahead) */
const SAT = {
	hind: [
		[0.2, 0.14, 0.26],
		[-0.02, -0.16, -0.32],
		[0.22, -0.02, 0.86]
	],
	fore: [
		[0.09, -0.09, -0.06],
		[-0.03, -0.12, 0.09],
		[-0.22, -0.02, 0.9]
	]
} as const;
const ACROSS = new Vector3(1, 0, 0);

type Pad = [x: number, z: number, size: number, y: number, cup: number];

/**
 * A green frog, in summer : on a lily pad, still, its throat beating, croaking now and then. From what comes near, or
 * when it feels like it, it leaps into the water, swims off in long strokes, floats with only its eyes out, then climbs
 * on another pad.
 */
export class Frog {
	public readonly body = new Beast();
	private readonly hind: { bones: number[]; side: number }[] = [];
	private readonly fore: { bones: number[]; side: number }[] = [];
	private readonly sacs: number[] = [];
	private readonly lids: { bone: number; side: number }[] = [];
	/** Its next blink (s), and where it is in this one */
	private blink = between(...BLINK.every);
	private readonly throat: number;
	private state: 'away' | 'sitting' | 'leaping' | 'swimming' | 'floating' = 'away';
	private over = false;
	private x = 0;
	private z = 0;
	private y = 0;
	private heading = 0;
	private pitch = 0;
	/** Leaving : out past the edge near it, or down into the depths, and how fast it sinks (m/s) */
	private off: 'out' | 'down' | null = null;
	private sink = 0;
	private speed = 0;
	/** How far its legs are stretched (0 folded, 1 straight back), as drawn */
	private stretch = 0;
	/** How much it sits (0..1), as drawn */
	private sits = 0;
	private clock = 0;
	private lasts = 0;
	private pad: Pad | null = null;
	private from: [number, number, number] = [0, 0, 0];
	private to: [number, number, number] = [0, 0, 0];
	private toPad: Pad | null = null;
	private way: [number, number] = [0, 0];
	private croak = between(...LIFE.croak);

	constructor(maps: PondMaps) {
		const { body } = this;
		const trunk = body.joint(-1, [0, 0, 0]);
		const green: Tint = [0.1, 0.165, 0.03, 1];
		const pale: Tint = [0.6, 0.58, 0.36, 0];
		// (a blunt rounded snout, a wide head, a full belly, its back arched over its hips, its rump narrow)
		const sections: [z: number, wide: number, up: number, down: number, y: number][] = [
			[-0.47, 0.016, 0.014, 0.014, 0.085],
			[-0.445, 0.06, 0.044, 0.04, 0.09],
			[-0.37, 0.115, 0.085, 0.07, 0.1],
			[-0.25, 0.162, 0.125, 0.095, 0.12],
			[-0.1, 0.2, 0.138, 0.12, 0.135],
			[0.05, 0.212, 0.125, 0.125, 0.145],
			[0.17, 0.202, 0.108, 0.112, 0.155],
			[0.27, 0.19, 0.094, 0.095, 0.16],
			[0.36, 0.164, 0.078, 0.076, 0.162],
			[0.44, 0.124, 0.06, 0.056, 0.16],
			[0.5, 0.078, 0.044, 0.038, 0.156],
			[0.53, 0.036, 0.022, 0.02, 0.153],
			[0.537, 0.008, 0.006, 0.006, 0.152]
		];
		const zAt = (t: number) => sectionAt(sections, t);
		const bump = (x: number, at: number, wide: number) => Math.exp(-(((x - at) / wide) ** 2));
		body.loft(
			sections.map(([z, wide, up, down, y]) => ({ at: [0, y, z], wide, up, down, bone: trunk })),
			78,
			52,
			(_, a) => {
				// (its back olive, its flanks a paler yellow green, its belly cream)
				const up = Math.sin(a);
				const under = ease((-up - 0.1) / 0.35);
				const flank = ease((0.42 - up) / 0.5) * (1 - under);
				const tone = (k: number) => ((green[k] as number) * (1 - flank) + [0.19, 0.235, 0.05][k] * flank) * (1 - under) + (pale[k] as number) * under;
				return [tone(0), tone(1), tone(2), 1 - under];
			},
			(t, a) => {
				const z = zAt(t);
				const up = Math.sin(a);
				// (a fold down each side of its back, the angle of its hips under the skin, the hollow of its loins, its brow)
				const along = ease((z + 0.4) / 0.12) * ease((0.22 - z) / 0.1);
				const folds = 0.07 * bump(up, 0.74, 0.08) * along;
				const trough = -0.03 * bump(up, 0.92, 0.06) * along;
				const hips = 0.09 * bump(z, -0.17, 0.05) * bump(up, 0.84, 0.16);
				const loins = -0.05 * bump(z, -0.3, 0.07) * bump(up, 0.3, 0.4);
				const shoulders = 0.05 * bump(z, 0.12, 0.06) * bump(up, 0.35, 0.3);
				const canthus = 0.07 * bump(z, 0.42, 0.06) * bump(up, 0.62, 0.18);
				const brow = -0.09 * bump(z, 0.36, 0.07) * ease((up - 0.86) / 0.12);
				const mouth = -0.05 * bump(up, -0.12, 0.045) * ease((z - 0.2) / 0.08);
				return 1 + folds + trough + hips + loins + shoulders + canthus + brow + mouth;
			}
		);
		for (const side of [1, -1]) {
			// (its eyes : small, gold flecked with black round their pupil, half sunk in its head under a lid ; another lid,
			// turned down under them, that comes up over them as it blinks ; the round of its ear behind)
			body.ball([side * EYE.x, EYE.y, EYE.z], [EYE.r, EYE.r * 0.96, EYE.r * 1.08], trunk, () => [0.6, 0.34, 0.04, 0], 22);
			body.ball([side * (EYE.x - 0.012), EYE.y - 0.007, EYE.z - 0.003], [EYE.r * 1.14, EYE.r * 1.03, EYE.r * 1.36], trunk, () => [0.1, 0.15, 0.03, 0.9], 18);
			const lid = body.joint(trunk, [side * EYE.x, EYE.y, EYE.z]);
			const over = new Vector3(side * GAZE[0], GAZE[1], GAZE[2]).normalize();
			body.ball([side * EYE.x, EYE.y, EYE.z], [EYE.r * 1.07, EYE.r * 1.05, EYE.r * 1.15], lid, () => [0.13, 0.155, 0.04, 0.5], 22, over);
			this.lids.push({ bone: lid, side });
			body.ball([side * 0.176, 0.178, 0.2], [0.013, 0.031, 0.032], trunk, (n) => (Math.hypot(n.y, n.z) < 0.55 ? [0.07, 0.075, 0.03, 0.4] : Math.hypot(n.y, n.z) < 0.85 ? [0.2, 0.17, 0.07, 0.4] : [0.06, 0.07, 0.02, 0.4]), 12);
			body.ball([side * 0.032, 0.187, 0.496], [0.006, 0.0035, 0.0065], trunk, () => [0.012, 0.014, 0.006, 0.4], 6);
			const leg = (t: number, a: number): Tint => {
				const under = ease((-Math.sin(a) - 0.3) / 0.35);
				const tone = (k: number) => [0.105, 0.135, 0.032][k] * (1 - under) + (pale[k] as number) * 0.7 * under;
				return [tone(0), tone(1), tone(2), 1.6 - t * 0.2];
			};
			// (its thighs heavy, its calves as round, its ankles long and thin)
			const hip: [number, number, number] = [side * 0.098, 0.082, -0.33];
			const bones = body.muscled(
				trunk,
				hip,
				[
					{ long: 0.37, wide: [0.086, 0.1, 0.056], flat: 0.88 },
					{ long: 0.37, wide: [0.054, 0.066, 0.032], flat: 0.9 },
					{ long: 0.2, wide: [0.031, 0.032, 0.029], flat: 0.75 }
				],
				leg
			);
			const web: Tint = [0.12, 0.11, 0.04, 0.3];
			body.toes(
				[hip[0], hip[1] - 0.008, hip[2] - 0.94],
				[
					[-side * 0.5, 0.13],
					[-side * 0.3, 0.19],
					[-side * 0.1, 0.26],
					[side * 0.1, 0.33],
					[side * 0.3, 0.26]
				],
				0.0155,
				0.84,
				bones[2],
				[0.13, 0.14, 0.05, 0.3],
				web
			);
			this.hind.push({ bones, side });
			const shoulder: [number, number, number] = [side * 0.168, 0.09, 0.13];
			const arm = body.muscled(
				trunk,
				shoulder,
				[
					{ long: 0.16, wide: [0.054, 0.052, 0.037] },
					{ long: 0.15, wide: [0.037, 0.045, 0.025] },
					{ long: 0.035, wide: [0.025, 0.026, 0.024], flat: 0.6 }
				],
				(_, a) => {
					const [r, g, b] = leg(0, a);
					return [r, g, b, 0.8];
				}
			);
			body.toes(
				[shoulder[0], shoulder[1] - 0.004, shoulder[2] - 0.33],
				[
					[-0.95, 0.085],
					[-0.32, 0.115],
					[0.25, 0.13],
					[0.9, 0.095]
				],
				0.0145,
				0,
				arm[2],
				[0.2, 0.2, 0.08, 0.3],
				web
			);
			this.fore.push({ bones: arm, side });
			const sac = body.joint(trunk, [side * 0.15, 0.13, 0.28]);
			body.ball([side * 0.15, 0.13, 0.28], 0.08, sac, () => [0.55, 0.55, 0.46, 0], 10);
			this.sacs.push(sac);
		}
		this.throat = body.joint(trunk, [0, 0.12, 0.3]);
		body.ball([0, 0.118, 0.3], [0.13, 0.06, 0.13], this.throat, () => pale, 10);
		body.build(
			maps,
			'Frog',
			(rest, tint) => {
				const at = rest.xz as Vec2;
				const marks = tint.a.min(1);
				// (its skin a damp leather : its tone in broad soft patches, finely grained, small warts raised along its back)
				const broad = texture(maps.noise, at.mul(0.8)).r;
				const skin = vec2(rest.x.add(rest.y.mul(0.8)), rest.z.add(rest.y.mul(0.4))) as Vec2;
				const grain = texture(maps.noise, skin.mul(3.6) as Vec2).b;
				const warts = dabs(skin.mul(vec2(30, 24)) as Vec2, 0.42, 21);
				const tone = broad.mul(0.55).add(0.72).mul(grain.mul(0.3).add(0.85)).mul(warts.mul(0.3).add(0.95));
				// (small dark spots, in loose rows, more on its flanks ; each a little raised)
				const ragged = texture(maps.noise, at.mul(2.6)).rg.sub(0.5);
				const spots = smoothstep(0.3, 0.75, dabs(at.mul(vec2(21, 16)).add(ragged.mul(0.22)) as Vec2, 0.5, 3)).mul(smoothstep(0.03, 0.07, abs(rest.x))).mul(marks);
				// (its thighs and its shins barred, marbled)
				const bars = smoothstep(0.1, 0.75, rest.z.mul(34).add(ragged.x.mul(2.4)).sin()).mul(smoothstep(1.05, 1.2, tint.a));
				const line = smoothstep(0.03, 0.012, abs(rest.x.add(ragged.x.mul(0.01)))).mul(smoothstep(-0.46, -0.38, rest.z)).mul(smoothstep(0.12, 0.2, rest.y));
				const marked = mix(tint.rgb.mul(tone), vec3(0.036, 0.04, 0.016).mul(tone), spots.mul(0.82).max(bars.mul(0.68)));
				// (the folds down its back paler, bronze)
				const fold = smoothstep(0.034, 0.012, abs(abs(rest.x).sub(rest.z.mul(0.06).add(0.138)))).mul(smoothstep(-0.38, -0.26, rest.z)).mul(smoothstep(0.2, 0.12, rest.z)).mul(smoothstep(0.17, 0.2, rest.y));
				const coat = mix(mix(marked, vec3(0.2, 0.17, 0.05).mul(tone), fold.mul(0.6)), vec3(0.25, 0.33, 0.08).mul(tone), line.mul(marks).mul(0.8));
				// (its eyes : a thin bright ring round the pupil, the gold beyond it flecked with black)
				const onEye = step(tint.a, 0.01).mul(step(tint.g, 0.4)).mul(step(0.5, tint.r));
				const e = normalize(vec3(abs(rest.x).sub(EYE.x), rest.y.sub(EYE.y), rest.z.sub(EYE.z)));
				const off = e.sub(normalize(vec3(...GAZE)));
				const round = length(vec3(off.x.mul(1.9), off.y.mul(1.9), off.z.mul(1.35)));
				const flecks = smoothstep(0.42, 0.62, texture(maps.noise, e.yz.mul(1.4) as Vec2).b).mul(smoothstep(0.75, 1.1, round));
				const gold = mix(vec3(0.62, 0.36, 0.05), vec3(0.09, 0.05, 0.012), flecks.mul(0.75));
				const iris = mix(mix(gold, vec3(0.8, 0.6, 0.16), smoothstep(0.76, 0.66, round).mul(0.8)), vec3(0.003), smoothstep(0.58, 0.5, round));
				const rim = mix(iris, vec3(0.01, 0.01, 0.005), smoothstep(1.35, 1.55, round));
				// (the lid over them from within)
				const lid = smoothstep(0.02, -0.12, e.x.add(0.16));
				return mix(coat, mix(rim, vec3(0.1, 0.15, 0.03).mul(tone), lid), onEye) as typeof rest;
			},
			0.3,
			true,
			0.0013
		);
	}

	/** Where it is */
	public get places(): [number, number][] {
		return [[this.x, this.z]];
	}

	public get present() {
		return this.state !== 'away';
	}

	public enter(around: Surroundings, there: boolean) {
		const { view } = around;
		this.over = false;
		this.off = null;
		if (this.state !== 'away') return;
		if (there) {
			const pad = this.padNear(around, view.x, view.z, 9);
			if (pad) return this.sit(pad);
		}
		const angle = Math.random() * Math.PI * 2;
		[this.x, this.z] = view.beyond(angle, SIZE * 2);
		this.y = -0.1;
		this.heading = angle + Math.PI;
		this.swimTo(...apart(around, this, () => view.somewhere()));
	}

	/** Off with its season : into the water if it sits, then, in long strokes, out of sight or down into the depths */
	public leave() {
		this.over = true;
		this.lasts = Math.min(this.lasts, this.clock + between(0.4, 1.4));
	}

	public hide() {
		this.state = 'away';
		this.pad = null;
		this.body.show(false);
	}

	private sit(pad: Pad) {
		this.state = 'sitting';
		this.pad = pad;
		[this.x, this.z] = [pad[0], pad[1]];
		this.clock = 0;
		this.lasts = between(...LIFE.sits);
		this.speed = 0;
	}

	private swimTo(x: number, z: number) {
		this.state = 'swimming';
		this.way = [x, z];
		this.clock = 0;
	}

	/** A pad to sit on near (x, z), in sight, wide enough */
	private padNear({ flora, view }: Surroundings, x: number, z: number, reach: number) {
		// (a tenth farther out still in sight : never one at the very edge)
		const inSight = ([px, pz]: Pad) => !view.outside(px + (px - view.x) * 0.1, pz + (pz - view.z) * 0.1);
		// (never under a flower : it would sit hidden, its petals through it)
		const open = ([px, pz]: Pad) => !flora.crowns.some(([cx, cz, wide]) => Math.hypot(cx - px, cz - pz) < wide + SIZE * 0.5);
		const free = flora.pads.filter((pad) => pad[2] > SIZE * 0.72 && pad !== this.pad && open(pad) && Math.hypot(pad[0] - x, pad[1] - z) < reach && inSight(pad));
		return (free[Math.floor(Math.random() * free.length)] as Pad | undefined) ?? null;
	}

	/** A limb along `ways` (as the pad lies, its right one), however its body leans */
	private point(bones: number[], ways: readonly (readonly [number, number, number])[], side: number, much: number) {
		if (much < 0.01) return;
		const level = (x: number, y: number, z: number) => new Vector3(x, y, z).applyAxisAngle(ACROSS, this.pitch);
		this.body.aim(bones, ways.map(([x, y, z]) => level(side * x, y, z)), level(0, 1, 0), much);
	}

	private leapTo(x: number, y: number, z: number, pad: Pad | null) {
		this.state = 'leaping';
		this.from = [this.x, this.y, this.z];
		this.to = [x, y, z];
		this.toPad = pad;
		this.clock = 0;
	}

	/** Into the water, away from (x, z), clear of the other pads if it can */
	private dive({ flora }: Surroundings, fx?: number, fz?: number) {
		const off = fx === undefined ? this.heading : Math.atan2(this.x - fx, this.z - fz!);
		let best: [number, number] = [this.x + Math.sin(off) * 0.3, this.z + Math.cos(off) * 0.3];
		for (let i = 0; i < 10; i++) {
			const a = off + between(-0.25, 0.25) * i * 0.6;
			const d = between(0.24, 0.36);
			const x = this.x + Math.sin(a) * d;
			const z = this.z + Math.cos(a) * d;
			if (flora.pads.some((pad) => Math.hypot(pad[0] - x, pad[1] - z) < pad[2] + 0.03)) continue;
			best = [x, z];
			break;
		}
		this.leapTo(best[0], -0.03, best[1], null);
	}

	public update(dt: number, around: Surroundings) {
		if (this.state === 'away') return;
		const { view, ripples, fears, flora, shades, threshold } = around;
		const lost = view.outside(this.x, this.z, this.over ? SIZE * 2.2 : 0.7);
		if (lost || (this.over && -this.y > DIVE.gone)) {
			this.hide();
			if (!this.over) this.enter(around, false);
			return;
		}
		this.clock += dt;
		const near = fears.find((fear) => Math.hypot(this.x - fear.x, this.z - fear.z) < fear.reach * 0.85);
		let stretch = 0;
		let pitch = 0;
		let wantY = this.y;
		if (this.state === 'sitting') {
			const [px, pz, , py] = this.pad!;
			this.x = px;
			this.z = pz;
			this.y = wantY = py + 0.003 + SITTING.lift * SIZE * Math.min(1, this.pitch / SITTING.lean);
			pitch = SITTING.lean;
			const gone = !flora.pads.includes(this.pad!);
			if (near) this.dive(around, near.x, near.z);
			else if (gone || this.clock > this.lasts) this.dive(around);
		} else if (this.state === 'leaping') {
			const t = Math.min(1, this.clock / LIFE.leap);
			// (it turns to its leap as it gathers itself)
			const want = Math.atan2(this.to[0] - this.from[0], this.to[2] - this.from[2]);
			this.heading += wrapAngle(want - this.heading) * (1 - Math.exp(-dt * 30));
			this.x = this.from[0] + (this.to[0] - this.from[0]) * t;
			this.z = this.from[2] + (this.to[2] - this.from[2]) * t;
			this.y = wantY = this.from[1] + (this.to[1] - this.from[1]) * t + 4 * t * (1 - t) * LIFE.high;
			pitch = 0.75 - t * 1.5;
			stretch = t < 0.75 ? ease(t * 4) : 1 - ease((t - 0.75) * 4) * (this.toPad ? 1 : 0);
			if (t >= 1) {
				if (this.toPad && flora.pads.includes(this.toPad)) {
					ripples.push(this.x, this.z, 0.05, -0.0014);
					this.sit(this.toPad);
				} else {
					ripples.push(this.x, this.z, 0.04, -0.011);
					ripples.push(this.x + Math.sin(this.heading) * 0.03, this.z + Math.cos(this.heading) * 0.03, 0.03, -0.006);
					this.speed = 0.5;
					const a = this.heading + between(-0.5, 0.5);
					const d = Math.max(0.2, Math.min(0.75, view.reach(this.x, this.z, a) - 0.12));
					this.swimTo(this.x + Math.sin(a) * d, this.z + Math.cos(a) * d);
				}
			}
		} else if (this.state === 'swimming') {
			if (this.over) {
				this.off ??= view.byEdge(this.x, this.z) ? 'out' : 'down';
				const out = this.off === 'down' ? deepWay(this.x, this.z, this.heading) : view.wayOut(this.x, this.z, this.heading);
				this.way = [this.x + Math.sin(out) * 2, this.z + Math.cos(out) * 2];
			}
			// A stroke : its legs thrown back, a long glide, brought in again
			const s = (this.clock % LIFE.stroke) / LIFE.stroke;
			stretch = s < 0.16 ? ease(s / 0.16) : s < 0.62 ? 1 : 1 - ease((s - 0.62) / 0.38);
			if (s < 0.16) this.speed += (LIFE.push - this.speed) * (1 - Math.exp(-dt * 14));
			else this.speed *= Math.exp(-dt * 1.7);
			const want = Math.atan2(this.way[0] - this.x, this.way[1] - this.z);
			this.heading += Math.max(-2.4, Math.min(2.4, wrapAngle(want - this.heading) * 3)) * dt;
			this.x += Math.sin(this.heading) * this.speed * dt;
			this.z += Math.cos(this.heading) * this.speed * dt;
			wantY = -Math.min(0.1, Math.max(0.05, depthAt(this.x, this.z) - 0.04));
			if (!this.over && (Math.hypot(this.way[0] - this.x, this.way[1] - this.z) < 0.09 || this.clock > 9)) {
				this.state = 'floating';
				this.clock = 0;
				this.lasts = between(...LIFE.floats);
			}
		} else {
			// Afloat : its eyes out, its legs hanging, drifting to a stop
			const rising = ease(this.clock / 1.1);
			wantY = -0.09 + (AFLOAT * SIZE + 0.09) * rising + Math.sin(around.time * 1.3) * 0.0012;
			if (this.clock > 0.9 && this.clock - dt <= 0.9) ripples.push(this.x + Math.sin(this.heading) * 0.02, this.z + Math.cos(this.heading) * 0.02, 0.02, 0.0024);
			this.speed *= Math.exp(-dt * 2);
			this.x += Math.sin(this.heading) * this.speed * dt;
			this.z += Math.cos(this.heading) * this.speed * dt;
			stretch = 0.42 + Math.sin(around.time * 0.9) * 0.05;
			pitch = 0.16;
			// (no pad in sight : a water lily opens close by, for it)
			if (this.clock > 1 && this.clock - dt <= 1 && !this.over && !this.padNear(around, view.x, view.z, 9)) {
				const to = Math.atan2(view.x - this.x, view.z - this.z);
				for (let i = 0; i < 8; i++) {
					const a = to + between(-0.9, 0.9) * (1 + i * 0.3);
					if (flora.sprout('summer', this.x + Math.sin(a) * 0.3, this.z + Math.cos(a) * 0.3, around.time, true)) break;
				}
			}
			if (near || this.over) {
				const a = near ? Math.atan2(this.x - near.x, this.z - near.z) : this.heading;
				this.swimTo(this.x + Math.sin(a) * 0.5, this.z + Math.cos(a) * 0.5);
			} else if (this.clock > this.lasts) {
				const pad = this.padNear(around, this.x, this.z, 0.42);
				if (pad) {
					this.leapTo(pad[0], pad[3] + 0.005, pad[1], pad);
					ripples.push(this.x, this.z, 0.035, -0.004);
				} else {
					const far = this.padNear(around, this.x, this.z, 2);
					const a = far ? Math.atan2(far[0] - this.x, far[1] - this.z) : Math.random() * Math.PI * 2;
					// (up to the pad's edge, not under it)
					const d = far ? Math.max(0.1, Math.hypot(far[0] - this.x, far[1] - this.z) - far[2] - 0.1) : between(0.25, 0.5);
					this.swimTo(this.x + Math.sin(a) * d, this.z + Math.cos(a) * d);
				}
			}
		}
		const quick = this.state === 'sitting' || this.state === 'leaping';
		const diving = this.off === 'down' && this.state === 'swimming';
		this.sink += ((diving ? DIVE.pace : 0) - this.sink) * (1 - Math.exp(-dt * 0.8));
		if (diving) {
			this.y -= this.sink * dt;
			pitch = -this.sink * 1.4;
		} else this.y += (wantY - this.y) * (quick ? 1 : 1 - Math.exp(-dt * (this.y < wantY - 0.1 ? 0.9 : 5)));
		this.pitch += (pitch - this.pitch) * (1 - Math.exp(-dt * 14));
		this.stretch += (stretch - this.stretch) * (1 - Math.exp(-dt * 26));

		// Its throat beating ; a croak : its two pale sacs swelling by its mouth, a ring on the water if it floats
		const { body } = this;
		const still = this.state === 'sitting' || this.state === 'floating';
		this.croak -= dt;
		let sac = 0;
		if (this.croak < 0) {
			const t = -this.croak;
			sac = still && t < 1.5 ? Math.max(0, Math.sin(t * Math.PI * 4) * 0.35 + 0.65) * ease(t * 8) * (1 - ease((t - 1.25) * 4)) : 0;
			if (this.state === 'floating' && sac > 0.6 && Math.random() < dt * 8) ripples.push(this.x, this.z, 0.03, 0.0008);
			if (t > 1.5) this.croak = between(...LIFE.croak);
		}
		this.sacs.forEach((bone) => body.joints[bone].scale.setScalar(0.02 + sac));
		const beat = still ? 0.5 + 0.5 * Math.sin(around.time * 9) : 0;
		body.joints[this.throat].scale.set(1 + beat * 0.1, 1 + beat * 0.5, 1 + beat * 0.12);
		// Its eyes shut a moment : the lid comes up from under them, then down again (and as it meets the water)
		this.blink -= dt;
		if (this.blink < -BLINK.lasts) this.blink = Math.random() < BLINK.twice ? 0.12 : between(...BLINK.every);
		const splash = this.state === 'leaping' && !this.toPad ? ease((this.clock / LIFE.leap - 0.6) / 0.25) : 0;
		const shut = Math.max(splash, this.blink < 0 ? Math.min(1, Math.sin((-this.blink / BLINK.lasts) * Math.PI) * 1.7) : 0);
		for (const { bone, side } of this.lids) {
			body.joints[bone].turn.z = side * Math.PI * (shut - 1);
			body.joints[bone].scale.setScalar(0.86 + 0.14 * Math.min(1, shut * 6));
		}
		const s = this.stretch;
		const fold = (folded: number, straight: number) => folded + (straight - folded) * s;
		// (how much it sits : its haunches down, its knees up by its sides, its chest held high on its arms)
		this.sits += ((this.state === 'sitting' ? 1 : 0) - this.sits) * (1 - Math.exp(-dt * 12));
		const sits = this.sits;
		for (const { bones, side } of this.hind) {
			body.joints[bones[0]].turn.set(0, -side * fold(2.02, 0.2), 0);
			body.joints[bones[1]].turn.set(0, side * fold(2.5, 0.06), 0);
			body.joints[bones[2]].turn.set(0, -side * fold(2.3, 0), 0);
			// (its knees up by its flanks, its shins folded back under its thighs, its long feet flat on the pad, ahead)
			this.point(bones, SAT.hind, side, sits);
		}
		for (const { bones, side } of this.fore) {
			body.joints[bones[0]].turn.set(0, -side * fold(1.25, 0.15), 0);
			body.joints[bones[1]].turn.set(0, -side * fold(1.05, 0), 0);
			body.joints[bones[2]].turn.set(0, 0, 0);
			// (its elbows out, its hands flat, turned in)
			this.point(bones, SAT.fore, side, sits);
		}
		body.pose(standing(this.x, this.y, this.z, this.heading, this.pitch, 0, SIZE));
		body.show(true, this.state !== 'swimming' || this.y > -0.05);
		if (this.state === 'swimming' || this.state === 'floating') shades.lay(this.x, this.z, Math.max(0.01, -this.y), this.heading, SIZE * 0.7, SIZE * 0.25, threshold);
	}
}
