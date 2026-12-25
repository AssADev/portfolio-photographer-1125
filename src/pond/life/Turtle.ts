import { abs, atan, float, floor, fract, length, max, min, mix, select, sin, smoothstep, step, texture, vec2, vec3 } from 'three/tsl';

import { between, ease } from '#utils/math.ts';
import { type Spring, spring } from '#utils/spring.ts';

import type { Float, Vec2 } from '../../garden/shared';
import { cue } from '../../sound/cues';
import { depthAt } from '../field';
import { type PondMaps, hash2 } from '../water';

import { Beast, type Tint, standing } from './Beast';
import { DIVE, type Surroundings, apart, backIn, deepWay, wrapAngle } from './common';
import { plated } from './light';

const SIZE = 0.168;
/** Its pace, unhurried (m/s), leaving, frightened ; how deep it swims (m), how often it comes up, how long it stays (s) */
const LIFE = { cruise: 0.055, leave: 0.15, flee: 0.24, deep: 0.1, up: [9, 18], stays: [6, 11] } as const;

/** Its shell's plates : their middles (its right half, the left the same), how much wider than the next each is */
const PLATES: [x: number, z: number, pull: number][] = [
	[0, 0.36, 0],
	[0, 0.19, 0.006],
	[0, 0.01, 0.01],
	[0, -0.17, 0.006],
	[0, -0.35, 0],
	[0.235, 0.275, 0],
	[0.26, 0.1, 0.004],
	[0.265, -0.08, 0.004],
	[0.235, -0.255, 0]
];

/**
 * A European pond turtle, in summer : its dark shell flecked with straw, rowing slowly under the pads. It comes up
 * now and then, the top of its shell and its head out, looks around, and sinks again.
 */
export class Turtle {
	public readonly body = new Beast();
	private readonly legs: { bones: number[]; side: number; front: boolean }[] = [];
	private neck!: number;
	private head!: number;
	private tail!: number;
	private state: 'away' | 'here' | 'leaving' = 'away';
	private x = 0;
	private z = 0;
	private y = -LIFE.deep;
	private heading = 0;
	private turn = 0;
	/** Leaving : out past the edge near it, or down into the depths, and how fast it sinks (m/s) */
	private way: 'out' | 'down' | null = null;
	private sink = 0;
	private speed: number = LIFE.cruise;
	private to: [number, number] = [0, 0];
	private until = 0;
	private row = 0;
	private fright = 0;
	/** Until it comes up ; below 0, how long it has been up */
	private rise = between(3, 7);
	private stays = 8;
	private look = 0;
	/** How far up it is, how far its head is drawn into its shell (0..1) : followed, never cut short */
	private readonly lift: Spring = { value: 0, velocity: 0 };
	/** Its shell is out of the water : heard as it goes back under */
	private out = false;
	private readonly tuck: Spring = { value: 0, velocity: 0 };

	/** Shaped bit by bit : a pause between two, for the page to have its frame */
	public *shape(maps: PondMaps) {
		const { body } = this;
		const trunk = body.joint(-1, [0, 0, 0]);
		// (a low smooth dome, widest behind its middle, its rim flared all round)
		const shell: [z: number, wide: number, up: number, down: number][] = [
			[-0.5, 0.02, 0.008, 0.008],
			[-0.485, 0.12, 0.03, 0.02],
			[-0.43, 0.245, 0.08, 0.045],
			[-0.32, 0.34, 0.145, 0.07],
			[-0.16, 0.39, 0.195, 0.085],
			[0.02, 0.385, 0.21, 0.09],
			[0.18, 0.35, 0.19, 0.085],
			[0.31, 0.285, 0.145, 0.07],
			[0.41, 0.195, 0.085, 0.05],
			[0.465, 0.1, 0.038, 0.03],
			[0.48, 0.02, 0.01, 0.01]
		];
		body.loft(
			shell.map(([z, wide, up, down]) => ({ at: [0, 0, z], wide, up, down, bone: trunk })),
			64,
			56,
			(_, a) => (Math.sin(a) > -0.02 ? [0.075, 0.07, 0.045, 1] : [0.4, 0.31, 0.12, 0]),
			// (its rim a little out, under its dome)
			(_, a) => 1 + 0.05 * Math.exp(-((Math.sin(a) / 0.13) ** 2)) - 0.02 * Math.exp(-(((Math.sin(a) - 0.3) / 0.12) ** 2))
		);
		const skin = (_: number, a = 1): Tint => (Math.sin(a) > -0.45 ? [0.032, 0.034, 0.022, 0.5] : [0.16, 0.14, 0.06, 0.5]);
		this.neck = body.joint(trunk, [0, 0.01, 0.4]);
		this.head = body.joint(this.neck, [0, 0.01, 0.6]);
		// (its neck wrinkled, its head flat, its snout short and pointed)
		body.loft(
			[
				{ at: [0, 0.0, 0.32], wide: 0.088, up: 0.068, bone: this.neck },
				{ at: [0, 0.008, 0.42], wide: 0.073, up: 0.058, bone: this.neck },
				{ at: [0, 0.01, 0.52], wide: 0.066, up: 0.054, bone: this.neck + 0.2 },
				{ at: [0, 0.012, 0.6], wide: 0.072, up: 0.058, bone: this.head },
				{ at: [0, 0.015, 0.67], wide: 0.087, up: 0.064, bone: this.head },
				{ at: [0, 0.015, 0.735], wide: 0.079, up: 0.059, bone: this.head },
				{ at: [0, 0.012, 0.79], wide: 0.054, up: 0.045, bone: this.head },
				{ at: [0, 0.01, 0.825], wide: 0.028, up: 0.026, bone: this.head },
				{ at: [0, 0.009, 0.836], wide: 0.005, up: 0.005, bone: this.head }
			],
			40,
			24,
			skin,
			(t) => 1 + (t < 0.42 ? 0.03 * Math.sin(t * 95) : 0)
		);
		yield;
		for (const side of [1, -1]) {
			// (its eyes on its flanks, small, under a heavy lid : a dark pupil, a dull gold ring)
			body.ball([side * 0.05, 0.037, 0.753], [0.0165, 0.0155, 0.02], this.head, () => [0.034, 0.036, 0.022, 0.4], 12);
			body.ball([side * 0.0585, 0.0355, 0.76], [0.0135, 0.0125, 0.0145], this.head, (n) => (Math.hypot(n.y - 0.42, n.z - 0.1) < 0.36 ? [0.005, 0.005, 0.004, 0] : Math.hypot(n.y - 0.42, n.z - 0.1) < 0.6 ? [0.42, 0.27, 0.05, 0] : [0.02, 0.02, 0.014, 0]), 16);
			yield;
		}
		[this.tail] = body.muscled(trunk, [0, -0.012, -0.43], [{ long: 0.32, wide: [0.04, 0.026, 0.006] }], skin);
		for (const side of [1, -1])
			for (const front of [true, false]) {
				const at: [number, number, number] = [side * (front ? 0.25 : 0.225), -0.028, front ? 0.29 : -0.3];
				const bones = body.muscled(
					trunk,
					at,
					front
						? [
								{ long: 0.16, wide: [0.066, 0.068, 0.05], flat: 0.75 },
								{ long: 0.12, wide: [0.05, 0.054, 0.044], flat: 0.62 }
							]
						: [
								{ long: 0.17, wide: [0.074, 0.076, 0.052], flat: 0.75 },
								{ long: 0.12, wide: [0.052, 0.05, 0.046], flat: 0.62 }
							],
					skin
				);
				const end: [number, number, number] = [at[0], at[1], at[2] - (front ? 0.268 : 0.278)];
				const last = bones[bones.length - 1];
				// (short webbed toes, a claw on each)
				const reach = front ? 0.07 : 0.088;
				const fan = (front ? [-0.75, -0.38, 0, 0.38, 0.75] : [-0.62, -0.2, 0.2, 0.62]).map((angle) => [angle, reach * (1 - Math.abs(angle) * 0.22)] as [number, number]);
				body.toes(end, fan, 0.017, 0.82, last, [0.04, 0.04, 0.024, 0.5], [0.06, 0.056, 0.03, 0.5]);
				for (const [angle, long] of fan)
					body.hair([end[0] + Math.sin(angle) * long * 0.93, end[1] + 0.002, end[2] - Math.cos(angle) * long * 0.93], [end[0] + Math.sin(angle) * (long + 0.038), end[1] - 0.01, end[2] - Math.cos(angle) * (long + 0.038)], 0.0065, last, [0.2, 0.16, 0.09, 0]);
				this.legs.push({ bones, side, front });
			}
		body.build(
			maps,
			'Turtle',
			(rest, tint) => {
				const onShell = smoothstep(0.8, 0.95, tint.a);
				// Its shell's plates, each round its own middle : five down its back, four on each side of them, meeting in clean
				// angles ; the small ones of its rim
				const across = abs(rest.x);
				const p = vec2(across, rest.z) as Vec2;
				const first = vec3(9, 0, 0).toVar();
				const second = float(9).toVar();
				for (const [x, z, pull] of PLATES) {
					const to = p.sub(vec2(x, z));
					const d = length(to.mul(vec2(1, 0.94))).sub(pull);
					second.assign(min(second, max(d, first.x)));
					first.assign(select(d.lessThan(first.x), vec3(d, to.x, to.y), first));
				}
				const oval = length(vec2(rest.x.div(0.39), rest.z.add(0.01).div(0.495)));
				const rim = smoothstep(0.845, 0.855, oval);
				const turn = atan(rest.x, rest.z).mul(3.98).add(0.5);
				const within = fract(turn).sub(0.5);
				// (how far it is from the crease round its plate)
				const gap = mix(second.sub(first.x), abs(within).oneMinus().sub(0.5).mul(0.11), rim).min(abs(oval.sub(0.85)).mul(0.62)).max(0);
				const seam = smoothstep(0.009, 0.002, gap);
				const plate = mix(p.y.sub(first.z).mul(40).add(0.5).floor().add(rest.x.greaterThan(0).select(float(0), float(100))), floor(turn).add(300), rim);
				const own = hash2(vec2(plate, 3) as Vec2, 47);
				// Its horn : each plate grown ring by ring round its first one, the oldest in its middle, worn smooth ; no two of
				// one brown, a breath of green where the pond has settled on it
				const worn = texture(maps.noise, rest.xz.mul(1.3) as Vec2);
				const drift = worn.r.sub(0.5).mul(0.012);
				const ring = sin(gap.add(drift).mul(300)).mul(0.5).add(0.5);
				const ringed = smoothstep(0.004, 0.014, gap).mul(smoothstep(0.075, 0.04, gap));
				const grain = texture(maps.noise, rest.xz.mul(vec2(9, 7)) as Vec2).b;
				const horn = mix(vec3(0.058, 0.034, 0.013), vec3(0.14, 0.088, 0.03), worn.g.mul(0.6).add(own.mul(0.4)))
					.mul(ring.mul(ringed).mul(-0.16).add(1))
					.mul(grain.mul(0.3).add(0.85))
					.mul(smoothstep(0, 0.05, gap).mul(0.35).add(0.75));
				const mossy = mix(horn, vec3(0.05, 0.075, 0.025), smoothstep(0.5, 0.75, worn.b).mul(0.4));
				// (a few short straw flecks, faint, scattered as it grew ; none in its middle)
				const way = atan(first.y, first.z);
				const far = length(first.yz);
				const spoke = way.mul(44 / (Math.PI * 2)).add(own.mul(7));
				const which = floor(spoke);
				const chance = hash2(vec2(which, plate) as Vec2, 41);
				const beat = far.mul(46).add(chance.mul(9));
				const dash = smoothstep(0.5, 0.34, abs(fract(beat).sub(0.5))).mul(step(0.76, hash2(vec2(which.add(floor(beat).mul(57)), plate) as Vec2, 43)));
				const aside = abs(fract(spoke).sub(0.5).add(chance.sub(0.5).mul(0.5))).mul((Math.PI * 2) / 44).mul(far);
				const thin = chance.mul(0.0012).add(0.0011);
				const flecks = smoothstep(thin, thin.mul(0.35), aside).mul(dash).mul(smoothstep(0.03, 0.055, far)).mul(smoothstep(0.008, 0.02, gap));
				const marks = smoothstep(0.1, 0.03, abs(within.add(own.sub(0.5).mul(0.3)))).mul(smoothstep(0.88, 0.93, oval)).mul(smoothstep(0.995, 0.96, oval)).mul(0.8);
				const straw = mix(vec3(0.5, 0.36, 0.09), vec3(0.62, 0.5, 0.2), chance);
				const shellColor = mix(mix(mossy, straw, mix(flecks.mul(0.5), marks.mul(0.7), rim)), vec3(0.012, 0.009, 0.006), seam.mul(0.9));
				const shellHigh = smoothstep(0, 0.035, gap).mul(0.75).add(ring.mul(ringed).mul(-0.03));
				// Its skin : black, in small plates (marked on its limbs, all but smooth on its head), here and there a yellow dot on one
				const lies = vec2(rest.x.add(rest.y.mul(0.7)), rest.z) as Vec2;
				const small = smoothstep(0.5, 0.6, rest.z);
				const hide = plated(lies.mul(46) as Vec2);
				const lit = hash2(hide.own, 53);
				const yellow = smoothstep(0.87, 0.91, lit).mul(smoothstep(0.42, 0.26, hide.near));
				const plateTone = smoothstep(0, 0.35, hide.gap).mul(mix(float(0.34), float(0.16), small)).add(0.8).mul(hash2(hide.own, 54).mul(0.2).add(0.9));
				const skinColor = mix(tint.rgb.mul(vec3(1.25, 1.1, 0.95)).mul(plateTone), vec3(0.55, 0.41, 0.09).mul(plateTone.mul(0.4).add(0.6)), yellow.mul(smoothstep(0.42, 0.48, tint.a)).mul(0.9));
				return [mix(skinColor, shellColor, onShell) as typeof rest, mix(smoothstep(0, 0.4, hide.gap).mul(mix(float(0.16), float(0.05), small)).mul(smoothstep(0.3, 0.45, tint.a)), shellHigh, onShell) as Float];
			},
			0.45,
			true,
			0.0016
		);
		return this;
	}

	/** Where it is, where it is off to */
	public get places(): [number, number][] {
		return [[this.x, this.z], this.to];
	}

	public get present() {
		return this.state !== 'away';
	}

	public enter(around: Surroundings, there: boolean) {
		const { view } = around;
		if (this.state === 'away') {
			const angle = Math.random() * Math.PI * 2;
			[this.x, this.z] = there ? apart(around, this, () => view.somewhere()) : view.beyond(angle, SIZE);
			this.heading = angle + Math.PI;
			this.y = -LIFE.deep;
			for (const state of [this.lift, this.tuck]) state.value = state.velocity = 0;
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
		const leaving = this.state === 'leaving';
		if (leaving && (-this.y > DIVE.gone || view.outside(this.x, this.z, SIZE))) return this.hide();
		if (!leaving && view.outside(this.x, this.z, 0.6)) {
			[this.x, this.z] = backIn(around, this, Math.atan2(this.x - view.x, this.z - view.z), SIZE);
			this.until = 0;
		}
		this.until -= dt;
		if (leaving) {
			this.way ??= view.byEdge(this.x, this.z) ? 'out' : 'down';
			if (this.until <= 0) {
				const out = this.way === 'down' ? deepWay(this.x, this.z, this.heading) : view.wayOut(this.x, this.z, this.heading);
				this.to = [this.x + Math.sin(out) * 3, this.z + Math.cos(out) * 3];
				this.until = 60;
			}
		} else if (this.until <= 0 || Math.hypot(this.to[0] - this.x, this.to[1] - this.z) < 0.12) {
			this.to = apart(around, this, () => view.somewhere());
			this.until = between(10, 16);
		}
		let want = Math.atan2(this.to[0] - this.x, this.to[1] - this.z);
		this.fright = Math.max(0, this.fright - dt * 0.5);
		for (const fear of fears) {
			if (Math.hypot(this.x - fear.x, this.z - fear.z) > fear.reach) continue;
			want = Math.atan2(this.x - fear.x, this.z - fear.z);
			this.fright = 1;
		}

		// Up : its shell's top and its head out, a look around, down again ; down at once if frightened
		// (never up through a pad : it waits until the face over it is clear)
		const covered = (ahead: number, margin: number) => {
			const [x, z] = [this.x + Math.sin(this.heading) * ahead, this.z + Math.cos(this.heading) * ahead];
			return around.flora.pads.some((pad) => Math.hypot(pad[0] - x, pad[1] - z) < pad[2] + margin);
		};
		if (this.rise > 0 && this.rise - dt <= 0 && (covered(0, SIZE * 0.75) || covered(0.1, SIZE * 0.75))) this.rise = 0.6;
		// (up, and one comes over it : down again, and it waits there)
		const barred = this.rise < 0 && covered(0.02, SIZE * 0.6);
		if (barred && -this.rise < 2 + this.stays) this.rise = -2 - this.stays;
		this.rise -= dt;
		let wanted = 0;
		if (this.rise < 0) {
			const seen = !view.outside(this.x, this.z);
			const t = -this.rise;
			wanted = ease(t / 2) * (1 - ease((t - 2 - this.stays) / 2));
			if (t - dt < 1.7 && t >= 1.7) {
				ripples.push(this.x, this.z, 0.07, 0.0035);
				if (seen) cue('surface', view.across(this.x, this.z));
			}
			if (t > 4 + this.stays || (this.fright > 0.6 && t > 2) || leaving) {
				this.rise = between(...LIFE.up);
				this.stays = between(...LIFE.stays);
			}
		}
		// (sent down halfway through its look around, it sinks as smoothly as it came)
		spring(this.lift, wanted, dt, 0.75, 1);
		// (whatever sends it down : as its shell slips under)
		if (this.lift.value > 0.8) this.out = true;
		else if (this.out && this.lift.value < 0.62) {
			this.out = false;
			ripples.push(this.x, this.z, 0.07, -0.004);
			if (!view.outside(this.x, this.z)) cue('sink', view.across(this.x, this.z));
		}
		spring(this.tuck, this.fright > 0 ? Math.min(1, this.fright * 1.6) : 0, dt, 0.6, 1);
		const up = Math.max(0, Math.min(1, this.lift.value));
		const pace = barred && !leaving && this.y > -0.06 ? 0 : (leaving ? LIFE.leave : LIFE.cruise * (1 - up * 0.85)) + this.fright * (LIFE.flee - LIFE.cruise);
		const wantTurn = Math.max(-0.9, Math.min(0.9, wrapAngle(want - this.heading) * 0.9)) * (1 - up * 0.8) * (1 + this.fright);
		this.turn += (wantTurn - this.turn) * (1 - Math.exp(-dt * 2.2));
		this.heading += this.turn * dt;
		this.speed += (pace - this.speed) * (1 - Math.exp(-dt * 1.8));
		this.x += Math.sin(this.heading) * this.speed * dt;
		this.z += Math.cos(this.heading) * this.speed * dt;
		const deep = -Math.min(LIFE.deep + this.fright * 0.05, Math.max(0.06, depthAt(this.x, this.z) - 0.03));
		// (its shell some 4 cm tall : up, its top a little out)
		const y = deep + (-0.018 - deep) * up;
		const diving = this.way === 'down';
		this.sink += ((diving ? DIVE.pace : 0) - this.sink) * (1 - Math.exp(-dt * 0.7));
		if (diving) this.y -= this.sink * dt;
		else this.y += (y - this.y) * (1 - Math.exp(-dt * (this.y < y - 0.1 ? 0.9 : 3)));

		// It rows : a front leg and the hind one across together
		const { body } = this;
		this.row += dt * (1.1 + this.speed * 26);
		for (const { bones, side, front } of this.legs) {
			const beat = this.row + (front === side > 0 ? 0 : Math.PI);
			const sweep = Math.sin(beat);
			const feather = Math.cos(beat);
			const reach = 1 - up * 0.45;
			body.joints[bones[0]].turn.set(feather * 0.22, -side * ((front ? 1.75 : 0.85) + sweep * (front ? 0.6 : 0.5) * reach), 0);
			body.joints[bones[1]].turn.set(feather * 0.2, -side * ((front ? -0.5 : -0.2) + sweep * 0.3 * reach), side * feather * 0.5);
		}
		// (its head following its way, then looking about once it is up)
		const glance = up > 0.6 ? Math.sin(around.time * 0.55) * 0.6 : this.turn * 0.45;
		this.look += (glance - this.look) * (1 - Math.exp(-dt * 2));
		const raised = up * 0.5;
		body.joints[this.neck].turn.set(-raised, this.look * 0.6, 0);
		body.joints[this.head].turn.set(raised * 0.8, this.look * 0.6, 0);
		// (frightened, its neck slides back into its shell, its head after it : never squashed)
		const tucked = Math.max(0, Math.min(1, this.tuck.value));
		body.joints[this.neck].slid = -0.1 * tucked;
		body.joints[this.head].slid = -0.06 * tucked;
		body.joints[this.tail].turn.y = Math.sin(this.row * 0.5) * 0.25;
		body.pose(standing(this.x, this.y, this.z, this.heading, up * 0.06 + Math.sin(this.row) * 0.02 - this.sink * 1.3, -this.turn * 0.18, SIZE));
		body.show(true, this.y > -0.055);
		shades.lay(this.x, this.z, Math.max(0.01, -this.y), this.heading, SIZE * 0.5, SIZE * 0.36, threshold);
	}
}
