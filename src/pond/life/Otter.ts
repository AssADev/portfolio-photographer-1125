import { Discard, Fn, If, attribute, cameraPosition, length, mix, normalize, positionWorld, smoothstep, texture, varying, vec2, vec3, vec4 } from 'three/tsl';
import { BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NodeMaterial, Vector3 } from 'three/webgpu';

import { between, ease } from '#utils/math.ts';

import type { Float, Vec2, Vec3, Vec4 } from '../../garden/shared';
import { depthAt, iceAt } from '../field';
import { pu } from '../looks';
import type { PondMaps } from '../water';

import { Beast, type Section, type Tint, standing } from './Beast';
import { DIVE, type Surroundings, sectionAt } from './common';
import { veiled } from './light';

const SIZE = 0.82;
const UP = new Vector3(0, 1, 0);
const SPINE = 11;
const STEP = 0.088;
const NECK = 0.34;
/**
 * Its pace (m/s), how deep it swims and how near the face it comes halfway (m), how high its middle lies on its back (its
 * flanks and its tail in the water, its belly, its paws and its face out of it) ; how long before the first, between two (s)
 */
const LIFE = { pace: 0.36, deep: 0.15, high: 0.072, afloat: -0.037, first: [22, 40], next: [80, 150] } as const;
/** Its roll : how long it lasts (s), how far behind its head its tail turns (shares of it) */
const ROLL = { lasts: 2.6, lag: 0.7 };
/** On its back : how its head's lean is shared down its neck and its chest ; the bone the rest moves about (its chest) */
const CURL = [0.38, 0.27, 0.19, 0.11, 0.05];
const HELD = 4;
/** And how its loins give, its haunches and its tail sinking behind it (rad, a bone) : held level, it lay on the water */
const SAG = 0.06;
/** Swimming on its belly, how its tail trails lower than its back : level, each beat flicked it out of the water (rad, a bone) */
const TRAIL = 0.03;
/** Diving, its nose down (rad, per m/s it sinks) */
const NOSE_DOWN = 1.5;
const BUBBLES = 64;
/** Its coat : its back, its throat and its belly */
const BROWN = [0.062, 0.036, 0.021];
const CREAM = [0.27, 0.195, 0.13];
const coated = (pale: number, long: number): Tint => {
	const tone = (k: number) => BROWN[k] + (CREAM[k] - BROWN[k]) * pale;
	return [tone(0), tone(1), tone(2), long];
};

/**
 * An otter, now and then, in any season : it crosses the pond from one side of the screen to the other, under the pads,
 * its long body rolling in waves, its back breaking the water halfway, a trail of silver bubbles behind it. Nothing
 * stops it ; the fish get out of its way.
 */
export class Otter {
	public readonly body = new Beast();
	public readonly bubbles: Mesh;
	private readonly legs: { bones: number[]; side: number; front: boolean }[] = [];
	private readonly drops = new InstancedBufferAttribute(new Float32Array(BUBBLES * 4), 4);
	private readonly lives = Array.from({ length: BUBBLES }, () => ({ x: 0, y: 0, z: 0, size: 0, rise: 0 }));
	private nextBubble = 0;
	private bubbling = 0;
	private crossing = false;
	private wait = between(...LIFE.first);
	private from: [number, number] = [0, 0];
	private heading = 0;
	private long = 1;
	private gone = 0;
	private bow = 0;
	private wave = 0;
	private wake = 0;
	/** Its strokes so far : a ring on the water at each */
	private strokes = 0;
	/** This crossing, on its back where the water is open */
	private back = false;
	/** How it lies, or is turning to (`over`, onto its back ; `home`, on round to its belly), and how far in that turn (0..1) */
	private lying: 'belly' | 'over' | 'back' | 'home' = 'belly';
	private turning = 0;
	/** Which side it rolls over on */
	private hand = 1;
	/** Pressed, or still in sight at its way's end (the page scrolled since) : down it goes, out of sight, never gone at once */
	private fleeing = false;
	/** How fast it goes down (m/s) */
	private sink = 0;
	private heads = 0;
	/** Where it is, while it crosses */
	public readonly at = { x: 0, z: 0, y: 0 };

	constructor(maps: PondMaps) {
		const { body } = this;
		for (let i = 0; i < SPINE; i++) body.joint(i - 1, [0, 0, NECK - i * STEP]);
		// (a broad flat head, a neck as thick as it, low shoulders, a long supple back, heavy haunches, a tail thick at its root)
		const sections: [z: number, wide: number, up: number, down: number, y: number][] = [
			[0.5, 0.01, 0.008, 0.01, 0.002],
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
				return coated(pale, z > 0.486 ? 0.03 : long);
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
		body.ball([0, 0.012, 0.494], [0.017, 0.011, 0.01], 0, (n) => (n.z > 0.2 && Math.abs(Math.abs(n.x) - 0.5) < 0.2 ? [0.004, 0.003, 0.003, 0] : [0.03, 0.022, 0.02, 0]), 10);
		for (const side of [1, -1]) {
			// (its ears small and round, close to its head, dark within)
			body.ball([side * 0.047, 0.026, 0.372], [0.013, 0.012, 0.0075], 0, (n) => (n.z > 0.3 ? [0.03, 0.018, 0.012, 0] : [0.055, 0.032, 0.019, 0.16]), 10);
			// (its eyes small, dark, wet, well forward)
			body.ball([side * 0.0285, 0.0285, 0.452], [0.0066, 0.0064, 0.0078], 0, () => [0.006, 0.004, 0.003, 0], 10);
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
						return coated(within * 0.62 * (0.45 + root * 0.55) + root * 0.12, 0.2 + 0.72 * root);
					},
					26,
					[22, 12]
				);
				const end: [number, number, number] = [at[0], at[1], at[2] - (front ? 0.093 : 0.115)];
				const dark: Tint = [0.045, 0.028, 0.02, 0];
				const last = bones[bones.length - 1];
				const long = front ? 0.034 : 0.062;
				const fan = [-0.46, -0.23, 0, 0.23, 0.46].map((angle) => [angle, long * (1 - Math.abs(angle) * 0.3)] as [number, number]);
				// (its palm, its short toes, the web between them, a pale claw at the end of each)
				body.ball([end[0], end[1], end[2] - 0.006], [front ? 0.015 : 0.018, 0.009, front ? 0.016 : 0.021], last, () => [0.06, 0.036, 0.022, 0.08], 8);
				body.toes(end, fan, front ? 0.0058 : 0.0072, 0.92, last, dark, [0.05, 0.034, 0.028, 0]);
				for (const [angle, reach] of fan)
					body.hair([end[0] + Math.sin(angle) * reach * 0.96, end[1] + 0.001, end[2] - Math.cos(angle) * reach * 0.96], [end[0] + Math.sin(angle) * (reach + 0.007), end[1] - 0.003, end[2] - Math.cos(angle) * (reach + 0.007)], 0.0016, last, [0.09, 0.065, 0.048, 0]);
				this.legs.push({ bones, side, front });
			}
		}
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

		const geometry = new InstancedBufferGeometry();
		geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
		geometry.setIndex([0, 1, 2, 0, 2, 3]);
		this.drops.setUsage(DynamicDrawUsage);
		geometry.setAttribute('drop', this.drops);
		geometry.instanceCount = BUBBLES;
		const material = veiled(new NodeMaterial());
		const corner = attribute('position', 'vec3') as Vec3;
		const drop = attribute('drop', 'vec4') as Vec4;
		const centre = vec3(drop.x, drop.y.mul(0.75), drop.z);
		// (facing the eye)
		const toEye = normalize(cameraPosition.sub(centre));
		const right = normalize(vec3(toEye.z, 0, toEye.x.negate()));
		material.positionNode = centre.add(right.mul(corner.x.mul(drop.w))).add(toEye.cross(right).mul(corner.y.mul(drop.w)));
		const vCorner = varying(corner.xy) as Vec2;
		const vDeep = varying(drop.y.negate()) as Float;
		material.fragmentNode = Fn(() => {
			const r = length(vCorner);
			If(r.greaterThan(1), () => {
				Discard();
			});
			// (a bead of air : its rim bright silver, the sky in its top)
			const rim = smoothstep(0.45, 0.9, r);
			const spark = smoothstep(0.35, 0.1, length(vCorner.sub(vec2(-0.3, 0.35))));
			const light = pu.sunColor.mul(0.16).add(pu.skyZenith.mul(0.6)).add(pu.skyHorizon.mul(0.2));
			const color = light.mul(rim.mul(0.75).add(spark.mul(1.5)).add(0.3)).add(positionWorld.x.mul(0));
			return vec4(color, rim.mul(0.55).add(spark.mul(0.6)).add(0.16).min(0.9).mul(smoothstep(0.3, 0, vDeep).mul(0.6).add(0.4)));
		})();
		this.bubbles = new Mesh(geometry, material);
		this.bubbles.name = 'Bubbles';
		this.bubbles.frustumCulled = false;
		this.bubbles.visible = false;
		this.bubbles.renderOrder = 3;
	}

	public get present() {
		return this.crossing;
	}

	/** Its first crossing a while from now */
	public hold() {
		this.hide();
		this.lives.forEach((drop) => (drop.size = 0));
		this.bubbles.visible = false;
		this.wait = between(...LIFE.first);
	}

	public hide() {
		this.crossing = false;
		this.body.show(false);
		this.wait = between(...LIFE.next);
	}

	/** Across, from one edge to the one facing it : the way with the most open water of a few */
	public cross({ view, threshold, flora }: Surroundings, onBack = !this.back && Math.random() < 0.75) {
		this.back = onBack;
		this.lying = 'belly';
		this.turning = 0;
		this.fleeing = false;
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
		if (this.under(x, z, 0.03)) this.fleeing = true;
	}

	public update(dt: number, around: Surroundings, free: boolean) {
		if (!this.crossing && free) {
			this.wait -= dt;
			if (this.wait < 0) this.cross(around);
		}
		if (this.crossing) this.swim(dt, around);
		this.breathe(dt, around);
	}

	private swim(dt: number, around: Surroundings) {
		const { view, ripples, shades, threshold, flora } = around;
		const { body } = this;
		const { lying } = this;
		const over = lying === 'belly' ? 0 : lying === 'back' ? 1 : lying === 'over' ? ease(this.turning) : 1 - ease(this.turning);
		/** Midway through its roll (0 before and after) */
		const rolling = lying === 'over' || lying === 'home' ? Math.sin(this.turning * Math.PI) : 0;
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
		if (t >= 1) this.fleeing = true;
		const iced = iceAt(x, z, threshold);
		// (only in the open does its back break the water : under the pads it stays well down, never through one)
		const [sx, sz] = [Math.sin(heading), Math.cos(heading)];
		const covered = (ahead: number) => flora.pads.some(([px, pz, wide]) => {
			const along = (px - x) * sx + (pz - z) * sz;
			return along > -SIZE * 0.5 - wide && along < SIZE * 0.5 + ahead + wide && Math.abs((px - x) * sz - (pz - z) * sx) < wide + SIZE * 0.2;
		});
		const floats = this.back && !this.fleeing && iced < 0.15 && t > 0.1 && t < 0.86 && !covered(this.lying === 'belly' ? 1.1 : 0.7);
		// (a roll once begun goes to its end, then on round the same way to its belly again)
		if (lying === 'belly' && floats) this.lying = 'over';
		else if (lying === 'back' && !floats) this.lying = 'home';
		else if (lying === 'over' || lying === 'home') {
			// (startled, quicker)
			this.turning += (dt / ROLL.lasts) * (this.fleeing ? 1.5 : 1);
			if (this.turning >= 1) this.lying = lying === 'over' ? 'back' : 'belly';
		}
		if (this.lying !== lying) this.turning = 0;
		const crest = covered(0.22) ? 0 : ease((0.36 - Math.abs(t - 0.5)) / 0.2) * (1 - iced);
		const bed = Math.max(0.07, depthAt(x, z) - 0.06);
		const want = this.lying === 'over' || this.lying === 'back' ? LIFE.afloat + Math.sin(around.time * 1.5) * 0.003 - rolling * 0.02 : -Math.min(LIFE.deep + (LIFE.high - LIFE.deep) * crest, bed);
		if (diving) this.at.y -= this.sink * dt;
		else this.at.y = this.gone < 0.02 ? want : this.at.y + (want - this.at.y) * (1 - Math.exp(-dt * 2.5));
		this.at.x = x;
		this.at.z = z;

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
		const look = over * over * (1.05 + Math.sin(around.time * 0.8) * 0.07);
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
			if (over < 0.01) continue;
			// (on its back, its front paws gathered on its chest, busy ; its hind feet spread, paddling)
			const busy = Math.sin(around.time * 3.1 + side * 0.6) * 0.12;
			// (one foot after the other, the knee drawn up to the side then the foot pushed back ; stronger, then idling, never
			// still)
			const effort = 0.72 + Math.sin(around.time * 0.6) * 0.28;
			const beat = around.time * 3.4 + side * 1.35;
			const drawn = Math.sin(beat) * effort;
			const push = Math.sin(beat - 1.1) * effort;
			const ways: [number, number, number][] = front
				? [
						[0.42, -0.5, -0.8],
						[-0.5, -0.42 + busy, 0.85 + busy]
					]
				: [
						[0.72 + drawn * 0.14, -0.3 - drawn * 0.12, -0.42 + drawn * 0.5],
						[0.3 - push * 0.55, -0.16 - push * 0.16, -0.9]
					];
			body.aim(bones, ways.map(([x, y, z]) => new Vector3(side * x, y, z)), UP, over);
		}
		body.pose(standing(x, this.at.y, z, heading, Math.sin(this.wave) * 0.05 * supple - NOSE_DOWN * this.sink, this.rolled(HELD) + Math.sin(this.wave * 0.5) * 0.16 * supple, SIZE), HELD);
		body.show(true, this.at.y > -0.09);
		shades.lay(x, z, Math.max(0.01, -this.at.y), heading, SIZE * 0.36, SIZE * 0.065, threshold);

		// On the water over it : the swell it pushes ahead, rings along its wake (none where the ice lies)
		this.wake -= dt;
		if (this.wake < 0 && iced < 0.5 && this.at.y > -0.3) {
			this.wake = 0.07;
			const near = over > 0.5 ? 0.5 : 1 - Math.min(1, (-this.at.y - LIFE.high) / (LIFE.deep - LIFE.high));
			const lift = -0.0009 - near * 0.0013;
			for (const side of [1, -1])
				ripples.push(x + Math.sin(heading) * SIZE * 0.38 + Math.cos(heading) * side * 0.05, z + Math.cos(heading) * SIZE * 0.38 - Math.sin(heading) * side * 0.05, 0.035, lift);
			// (afloat, the water laps at its flanks, its haunches : a line where it lies in it)
			if (over > 0.5)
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
		// Its air : from its nose, and caught in its fur, let go along its body
		if (over > 0.5) this.bubbling = 0.1;
		this.bubbling -= dt;
		while (this.bubbling < 0) {
			this.bubbling += 0.045;
			const along = Math.random() < 0.45 ? 0.46 : between(-0.2, 0.3);
			const drop = this.lives[this.nextBubble++ % BUBBLES];
			drop.x = x + Math.sin(heading) * SIZE * along + between(-0.035, 0.035);
			drop.z = z + Math.cos(heading) * SIZE * along + between(-0.035, 0.035);
			drop.y = Math.min(-0.012, this.at.y + between(0, 0.03));
			drop.size = between(0.0022, 0.0062) * (Math.random() < 0.15 ? 1.6 : 1);
			drop.rise = between(0.035, 0.075);
		}
	}

	/** How far round its spine is at this bone (rad), its head the first to turn */
	private rolled(bone: number) {
		if (this.lying === 'belly') return 0;
		const half = Math.PI * this.hand;
		if (this.lying === 'back') return half;
		const t = Math.max(0, Math.min(1, this.turning * (1 + ROLL.lag) - (bone / (SPINE - 1)) * ROLL.lag));
		return half * (ease(t) + (this.lying === 'home' ? 1 : 0));
	}

	/** The bubbles on their way up, gone at the face */
	private breathe(dt: number, { time }: Surroundings) {
		let any = false;
		this.lives.forEach((drop, i) => {
			if (drop.size > 0) {
				drop.y += drop.rise * dt;
				drop.x += Math.sin(time * 7 + i) * 0.006 * dt;
				if (drop.y > -0.003) drop.size = 0;
				else any = true;
			}
			this.drops.setXYZW(i, drop.x, drop.y, drop.z, drop.size);
		});
		this.bubbles.visible = any;
		if (any) this.drops.needsUpdate = true;
	}

	public dispose() {
		this.body.dispose();
		this.bubbles.geometry.dispose();
		(this.bubbles.material as NodeMaterial).dispose();
	}
}
