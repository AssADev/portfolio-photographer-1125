import { mix, texture, vec3 } from 'three/tsl';

import { between, ease } from '#utils/math.ts';

import type { Vec2 } from '../../garden/shared';
import { depthAt } from '../field';
import type { PondMaps } from '../water';

import { Beast, type Section, type Tint, standing } from './Beast';
import { DIVE, type Surroundings, apart, backIn, deepWay, wrapAngle } from './common';
import { dabs } from './light';

const SPINE = 8;
const STEP = 0.112;
const NECK = 0.34;
/** How it lives : how far down it keeps in sight (m), its walk and its dart (m/s), how often it goes up for air (s) */
const LIFE = { deepest: 0.15, walk: 0.028, dart: 0.42, air: [12, 24], leave: 0.13 } as const;

/**
 * An alpine newt, in spring : slate blue, spotted along its flanks, an orange edge below. It walks over the bed a leg at
 * a time, goes up for a breath of air now and then (a small ring on the water), and darts off, its legs along its body,
 * from what comes too near.
 */
export class Newt {
	public readonly body = new Beast();
	private readonly legs: { bones: number[]; side: number; front: boolean }[] = [];
	private state: 'away' | 'here' | 'leaving' = 'away';
	private readonly size = between(0.135, 0.155);
	private x = 0;
	private z = 0;
	private y = -0.1;
	private heading = 0;
	private turn = 0;
	private speed = 0;
	private toX = 0;
	private toZ = 0;
	private until = 0;
	private pause = 0;
	private gait = 0;
	private wave = 0;
	private fright = 0;
	/** Leaving : out past the edge near it, or down into the depths, and how fast it sinks (m/s) */
	private way: 'out' | 'down' | null = null;
	private sink = 0;
	private breath = between(5, 12);
	private breathed = false;
	/** Walking (0) or swimming (1) */
	private swimming = 0;

	constructor(maps: PondMaps) {
		const { body } = this;
		for (let i = 0; i < SPINE; i++) body.joint(i - 1, [0, 0, NECK - i * STEP]);
		const sections: [z: number, wide: number, up: number][] = [
			[0.5, 0.012, 0.01],
			[0.475, 0.042, 0.024],
			[0.42, 0.06, 0.034],
			[0.36, 0.056, 0.036],
			[0.31, 0.046, 0.036],
			[0.23, 0.056, 0.042],
			[0.12, 0.062, 0.046],
			[0.02, 0.056, 0.044],
			[-0.05, 0.042, 0.042],
			[-0.16, 0.026, 0.046],
			[-0.28, 0.018, 0.046],
			[-0.4, 0.011, 0.034],
			[-0.5, 0.002, 0.004]
		];
		const spine: Section[] = sections.map(([z, wide, up]) => ({ at: [0, 0, z], wide, up, bone: Math.min(SPINE - 1, Math.max(0, (NECK - z) / STEP - 0.5)) }));
		body.loft(spine, 44, 14, (t, a) => {
			const up = Math.sin(a);
			// (its back slate blue, a pale spotted band along its flanks, orange below)
			const back: Tint = [0.03, 0.07, 0.17, 0];
			const band: Tint = [0.13, 0.25, 0.46, 1];
			const belly: Tint = [0.95, 0.27, 0.01, 0];
			return up > 0.8 ? back : up > 0.5 ? (t < 0.93 ? band : back) : belly;
		});
		const leg = () => [0.05, 0.1, 0.2, 0.6] as Tint;
		for (const side of [1, -1])
			for (const front of [true, false]) {
				const bones = body.limb(front ? 0 : 3, [side * 0.038, -0.012, front ? 0.265 : -0.005], [0.075, 0.07], [0.018, 0.014, 0.01], leg, {
					long: 0.05,
					spread: 1.7,
					toes: front ? 4 : 5,
					web: 0.25,
					colour: [0.12, 0.2, 0.32]
				});
				this.legs.push({ bones, side, front });
			}
		// (its eyes on its flanks : dark, a thin gold ring)
		for (const side of [1, -1]) body.ball([side * 0.037, 0.018, 0.435], 0.0115, 0, (n) => (Math.abs(Math.hypot(n.y, n.z) - 0.62) < 0.13 ? [0.42, 0.28, 0.07] : [0.008, 0.007, 0.005]), 12);
		body.build(
			maps,
			'Newt',
			(rest, tint) => {
				const at = rest.xz.mul(9) as Vec2;
				const marble = texture(maps.noise, at.mul(0.28)).r;
				// (round dark spots along the pale band)
				const spots = dabs(rest.zx.mul(26) as Vec2, 0.7, 5);
				const ground = tint.rgb.mul(marble.mul(0.7).add(0.65));
				return mix(ground, vec3(0.03, 0.04, 0.06), spots.mul(tint.a).mul(0.9)) as typeof rest;
			},
			0.8,
			false
		);
	}

	public get present() {
		return this.state !== 'away';
	}

	/** Where it is, where it is off to */
	public get places(): [number, number][] {
		return [
			[this.x, this.z],
			[this.toX, this.toZ]
		];
	}

	public get leaving() {
		return this.state === 'leaving';
	}

	public enter(around: Surroundings, there: boolean) {
		const { view } = around;
		if (this.state === 'here') return;
		if (this.state === 'away') {
			const angle = Math.random() * Math.PI * 2;
			[this.x, this.z] = there ? apart(around, this, () => view.somewhere()) : view.beyond(angle, this.size);
			this.heading = angle + Math.PI;
		}
		this.state = 'here';
		this.way = null;
		this.until = 0;
	}

	public leave() {
		if (this.state === 'here') this.state = 'leaving';
		this.until = 0;
	}

	public hide() {
		this.state = 'away';
		this.body.show(false);
	}

	public update(dt: number, around: Surroundings) {
		if (this.state === 'away') return;
		const { view, ripples, shades, fears, threshold } = around;
		if (this.leaving && (-this.y > DIVE.gone || view.outside(this.x, this.z, this.size * 1.2))) return this.hide();
		if (!this.leaving && view.outside(this.x, this.z, 0.6)) {
			[this.x, this.z] = backIn(around, this, Math.atan2(this.x - view.x, this.z - view.z), this.size * 1.2);
			this.until = 0;
		}

		// Where to : a walk, a rest, another ; out of sight with the season over
		this.until -= dt;
		this.pause -= dt;
		if (this.leaving) {
			this.way ??= view.byEdge(this.x, this.z) ? 'out' : 'down';
			if (this.until <= 0) {
				const out = this.way === 'down' ? deepWay(this.x, this.z, this.heading) : view.wayOut(this.x, this.z, this.heading);
				[this.toX, this.toZ, this.until] = [this.x + Math.sin(out) * 3, this.z + Math.cos(out) * 3, 60];
			}
			this.pause = 0;
		} else if (this.until <= 0 || Math.hypot(this.toX - this.x, this.toZ - this.z) < 0.05) {
			[this.toX, this.toZ] = apart(around, this, () => view.somewhere());
			this.until = between(10, 18);
			this.pause = between(0.5, 3.5);
		}
		let want = Math.atan2(this.toX - this.x, this.toZ - this.z);
		this.fright = Math.max(0, this.fright - dt * 0.9);
		for (const fear of fears) {
			const distance = Math.hypot(this.x - fear.x, this.z - fear.z);
			if (distance > fear.reach * 0.9) continue;
			if (this.fright < 0.3) {
				this.toX = this.x + (this.x - fear.x) * 4;
				this.toZ = this.z + (this.z - fear.z) * 4;
				this.until = between(2, 3);
			}
			want = Math.atan2(this.x - fear.x, this.z - fear.z);
			this.fright = 1;
		}

		// Up for a breath, a moment at the face, down again
		this.breath -= dt;
		let rise = 0;
		if (this.breath < 0 && !this.leaving) {
			const t = -this.breath;
			rise = t < 2.2 ? ease(t / 2.2) : t < 3 ? 1 : 1 - ease((t - 3) / 2.6);
			if (t > 2.1 && !this.breathed) {
				this.breathed = true;
				ripples.push(this.x + Math.sin(this.heading) * this.size * 0.45, this.z + Math.cos(this.heading) * this.size * 0.45, 0.014, -0.0022);
			}
			if (t > 5.6 || this.fright > 0.5) {
				this.breath = between(...LIFE.air);
				this.breathed = false;
			}
		}
		const swim = Math.max(this.fright > 0.15 ? 1 : 0, rise > 0.02 ? 0.7 : 0, this.leaving ? 0.85 : 0);
		this.swimming += (swim - this.swimming) * (1 - Math.exp(-dt * 7));

		const resting = this.pause > 0 && !this.fright && rise === 0;
		const pace = this.fright > 0.15 ? LIFE.dart * this.fright : this.leaving ? LIFE.leave : resting ? 0 : rise > 0 ? 0.04 : LIFE.walk;
		const wantTurn = resting ? 0 : Math.max(-2.2, Math.min(2.2, wrapAngle(want - this.heading) * (this.fright ? 5 : 1.4)));
		this.turn += (wantTurn * (this.swimming > 0.5 ? 1 : 0.45) - this.turn) * (1 - Math.exp(-dt * 5));
		this.heading += this.turn * dt;
		this.speed += (pace - this.speed) * (1 - Math.exp(-dt * (this.fright ? 12 : 3)));
		this.x += Math.sin(this.heading) * this.speed * dt;
		this.z += Math.cos(this.heading) * this.speed * dt;
		const bed = -Math.min(LIFE.deepest, Math.max(0.05, depthAt(this.x, this.z) - 0.01));
		const y = bed + (-0.008 - bed) * rise;
		const diving = this.way === 'down';
		this.sink += ((diving ? DIVE.pace : 0) - this.sink) * (1 - Math.exp(-dt * 0.7));
		if (diving) this.y -= this.sink * dt;
		else this.y += (y - this.y) * (1 - Math.exp(-dt * (this.y < y - 0.1 ? 0.9 : 4)));

		// Its body : a slow sway as it walks, a quick wave down to its tail as it swims
		const { body } = this;
		this.gait += dt * (this.speed / LIFE.walk) * 4.2 * (1 - this.swimming * 0.8);
		this.wave += dt * (3 + this.speed * 55);
		const bend = Math.max(-1.2, Math.min(1.2, this.turn)) * 0.16;
		for (let i = 1; i < SPINE; i++) {
			const back = i / (SPINE - 1);
			const walk = Math.sin(this.gait - i * 0.75) * 0.09;
			const swimWave = Math.sin(this.wave - i * 0.95) * (0.06 + back * 0.3);
			const idle = Math.sin(around.time * 0.7 - i * 0.6) * 0.035 * back;
			body.joints[i].turn.y = walk * (1 - this.swimming) + swimWave * this.swimming + idle - bend * (this.swimming * 0.6 + 0.4);
		}
		for (const { bones, side, front } of this.legs) {
			// (diagonal legs together ; swimming, all four along its body)
			const beat = this.gait + (front === side > 0 ? 0 : Math.PI);
			const stride = resting ? 0 : Math.sin(beat);
			const lift = resting ? 0 : Math.max(0, Math.cos(beat));
			const upper = (front ? 1.85 : 1.2) + stride * 0.42;
			const lower = front ? 0.35 - stride * 0.25 : -0.55 - stride * 0.25;
			body.joints[bones[0]].turn.set(-0.25 + lift * 0.3, -side * (upper * (1 - this.swimming) + 0.14 * this.swimming), 0);
			body.joints[bones[1]].turn.set(0, -side * lower * (1 - this.swimming), 0);
		}
		body.pose(standing(this.x, this.y, this.z, this.heading, rise * (this.breath > -2.6 ? 0.5 : -0.2) * (rise < 1 ? 1 : 0.6) - this.sink * 1.3, 0, this.size));
		body.show(true);
		shades.lay(this.x, this.z, -this.y, this.heading, this.size * 0.42, this.size * 0.07, threshold);
	}
}
