import { Discard, Fn, abs, attribute, cameraPosition, cos, float, fwidth, mix, normalize, positionWorld, saturate, sin, smoothstep, step, varying, vec2, vec3, vec4 } from 'three/tsl';
import { InstancedBufferAttribute, Matrix4, Mesh, NodeMaterial, type PerspectiveCamera, Vector3 } from 'three/webgpu';

import { between, ease } from '#utils/math.ts';
import { feast } from '#utils/secrets.ts';

import { Beast, type Light, type Tint } from '../pond/life/Beast';
import { type Hat, type HatLook, modelHat, wearHat } from '../pond/life/festive';
import { cue } from '../sound/cues';
import { type Float, type Vec2, type Vec3, type Vec4, dapple, foliageLight, lawnBehind, multiplied, output, seasonShare, snowAt, u } from './shared';
import { restingOn } from './world/Litter';
import { createFan } from './world/fan';
import { passing } from './world/passers';

/** What a point is made of, told by its tint's mark : skin, down, a thick coat, a spine */
const BARE = 0;
const FUR = 0.5;
const PELT = 0.7;
const SPINE = 1;

/** The top of the grass : how high over the ground (units) ; how deep in it they stand (a share of their length) */
export const GRASS = 0.36;
const DEEP = 0.15;
/** The lawn's light on them, the lower the deeper in the shade of the grass */
export const inTheGrass: Light = (coat, n) => {
	const toEye = normalize(cameraPosition.sub(positionWorld)) as Vec3;
	const at = positionWorld as unknown as Vec3;
	// (coming in on the 404's round, going : cut by its edge, as the lawn is, never over the bare page)
	Discard(lawnBehind(at).lessThan(0.5));
	// (coming up through the snow, no blade shades it)
	const snowed = snowAt(at.xz as unknown as Vec2, seasonShare(at.xz as unknown as Vec2));
	const open = smoothstep(GRASS - 0.08, GRASS + 0.1, at.y).max(snowed.mul(0.8)) as Float;
	return output(foliageLight(coat.mul(1.15) as Vec3, n, toEye, at, open.mul(0.62).add(0.26) as Float, dapple(at).mul(open.mul(0.6).add(0.25)) as Float, float(0.04)) as Vec3);
};

export type Kind = 'hedgehog' | 'hoglet' | 'rabbit' | 'squirrel';
/** Those that go by hops, on the same bones */
export const isHopper = (kind: Kind) => kind === 'rabbit' || kind === 'squirrel';
/** One of them : where, how long (units), which way ; walking, in the air (a leap), sat down (0..1), looking aside */
export type Critter = {
	kind: Kind;
	x: number;
	y: number;
	z: number;
	size: number;
	heading: number;
	walks: number;
	leap: number;
	sits: number;
	look: number;
	/** Rolled up (0..1) : a hedgehog */
	ball: number;
	/** Its hop (a rabbit, a squirrel) : how far through it (1 : on the ground), how high, how much it twists in the air */
	hop?: { at: number; high: number; twist: number };
	/** Stood up on its haunches (0..1) : nothing of it weighs ahead */
	rears?: number;
	/** Coming up out of its burrow, its nose to the sky (below 0), going down in it (over 0) : how steep (rad) */
	climbs?: number;
	/** The pointer near : how much it minds it (0..1), which way it is from straight ahead (rad) */
	heed?: { much: number; way: number };
};
/** How far it parts the flowers on its way, along its body : not while it is under the ground, less as it leaps over them */
const parting = ({ kind, x, y, z, size, heading, leap, ball }: Critter) => ({
	x,
	z,
	heading,
	long: size * (isHopper(kind) ? 0.34 : 0.27) * (1 - ball * 0.75),
	wide: size * (isHopper(kind) ? 0.17 : 0.23),
	parts: size > 0.01 ? ease((y + 0.1) / 0.3) * (1 - Math.min(0.5, leap * 0.25)) : 0
});
/** Its shade, as it comes up : none while it is under */
const shaded = ({ y, size }: Critter) => size * ease(1 - (GRASS - y) / 0.42);
/**
 * What a rabbit does, stopped : grazes, stands up to look about, washes its face, scratches its ear, or nothing ; a
 * squirrel digs where a rabbit grazes, then nibbles what it has found
 */
const DOES = ['graze', 'watch', 'wash', 'scratch', 'nibble'] as const;
type Does = (typeof DOES)[number] | 'rests';
/** What moves in a rabbit but its head : its back, its hind legs, its nose, its ears (each a spring), what it does */
type Hare = {
	rump: number;
	nose: number;
	thighs: number[];
	feet: number[];
	ears: Spring[];
	does: Does;
	left: number;
	much: Record<(typeof DOES)[number], number>;
	high: number;
	/** A squirrel's : its nut, its tail (each part a spring, up and aside), which way it was heading */
	nut?: number;
	plume?: { joint: number; up: Spring; aside: Spring }[];
	/** The side its tail curls to, stopped */
	curls?: number;
	was: number | null;
};
type Spring = { at: number; speed: number };
/** In steps short enough for it, on a slow screen too */
const springs = (spring: Spring, want: number, stiff: number, damp: number, dt: number) => {
	for (let n = 0; n < 2; n++) {
		spring.speed += ((want - spring.at) * stiff - spring.speed * damp) * (dt / 2);
		spring.at += spring.speed * (dt / 2);
	}
	return spring.at;
};
/** A squirrel's tail, part by part, how far up from straight behind it (rad) : streaming as it runs, stopped, sat up */
const PLUME = { runs: [0.12, 0.08, 0.02, -0.05], stands: [0.34, 0.62, 0.34, -0.3], sits: [0.95, 1.42, 1.1, 0.1] } as const;
/** What a hedgehog does, stopped : noses about in the grass, sniffs the air, scratches its flank, shakes its spines */
const BUSY = ['root', 'sniff', 'scratch', 'shake'] as const;
type Busy = (typeof BUSY)[number] | 'rests';
/** What moves in it but its head : its haunches, its muzzle ; how fast it turns ; in a ball, rocking on its back (a spring) */
type Hog = {
	rump: number;
	nose: number;
	does: Busy;
	next: Busy | null;
	left: number;
	much: Record<(typeof BUSY)[number], number>;
	was: number | null;
	spin: number;
	rock: Spring;
	ball: number;
	side: number;
};
type Bones = {
	kind: Kind;
	hare?: Hare;
	hog?: Hog;
	root: number;
	head: number;
	ears: number[];
	paws: number[];
	tail: number;
	seed: number;
	phase: number;
	gaze: number;
	/** At Christmas */
	hat?: Hat;
	/** In a ball : tipped forward, on its side (rad), how tightly (0..1) */
	rolled: [number, number, number];
};
/** What makes one hedgehog not another : its spines' tint, its fur's, how stout, how long, how unkempt, how it lies in a ball */
type Look = { spines: number[]; hair: number[]; stout: number; long: number; wild: number; tips: number; rolls: number; closed: number };
/** Their red hats, at Christmas : before a rabbit's ears, between a squirrel's, on a hedgehog's first spines */
const HOG_HAT: HatLook = { at: [0, 0.158, 0.295], r: 0.092, high: 0.25, lean: 0.02, falls: 0.7 };
const HATS: Record<Kind, HatLook> = {
	rabbit: { at: [0, 0.232, 0.292], r: 0.063, high: 0.19, lean: 0.06, falls: 2.4 },
	squirrel: { at: [0, 0.226, 0.278], r: 0.05, high: 0.15, lean: 0.06, falls: 2.3 },
	hedgehog: HOG_HAT,
	hoglet: HOG_HAT
};
type Skin = ReturnType<Beast['loft']>;
type Paint = (t: number, angle: number) => Tint;

const EARTH = [0.17, 0.11, 0.065];
const SAND = [0.4, 0.29, 0.18];
const CREAM = [0.62, 0.52, 0.38];
const SOOT = [0.012, 0.01, 0.009];
const HARE = [0.31, 0.215, 0.135];
const DUSK = [0.11, 0.075, 0.05];
const UMBER = [0.075, 0.048, 0.03];
const SNOW = [0.8, 0.77, 0.72];
const MILK = [0.86, 0.76, 0.62];
const ROSE = [0.5, 0.27, 0.22];
const RUST = [0.36, 0.19, 0.09];
const FOX = [0.43, 0.165, 0.052];
const EMBER = [0.17, 0.055, 0.02];
const NUT = [0.4, 0.21, 0.08];

/** A hedgehog, then her little ones : a pale one, a dark stout one, a russet lean one */
const LOOKS: Record<'hedgehog' | 'hoglet', Look[]> = {
	hedgehog: [{ spines: [0.5, 0.41, 0.29], hair: [0.3, 0.215, 0.13], stout: 1, long: 1, wild: 0.22, tips: 0.42, rolls: 0.12, closed: 1 }],
	hoglet: [
		{ spines: [0.6, 0.52, 0.4], hair: [0.42, 0.32, 0.21], stout: 0.95, long: 1, wild: 0.2, tips: 0.25, rolls: -0.28, closed: 0.92 },
		{ spines: [0.27, 0.2, 0.135], hair: [0.17, 0.115, 0.075], stout: 1.13, long: 0.93, wild: 0.42, tips: 0.8, rolls: 0.2, closed: 1 },
		{ spines: [0.47, 0.3, 0.17], hair: [0.36, 0.2, 0.105], stout: 0.88, long: 1.07, wild: 0.3, tips: 0.5, rolls: 0.4, closed: 0.92 }
	]
};

/** The least turn from one heading to another (rad) */
export const turned = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const mixed = (a: readonly number[], b: readonly number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
const tinted = (tint: readonly number[], mark: number, k = 1): Tint => [tint[0] * k, tint[1] * k, tint[2] * k, mark];
const step01 = (from: number, to: number, x: number) => ease((x - from) / (to - from));

/** A rabbit's foreleg at rest, seen from its side [up, ahead] */
const ARM = { shoulder: [-0.02, 0.15], elbow: [-0.1, 0.12], wrist: [-0.145, 0.21] } as const;
/** Toes : a foot's end parted over its top */
const toes = (t: number, a: number) => 1 - step01(0.76, 0.92, t) * (0.5 + 0.5 * Math.cos(a * 6)) * 0.26;
/** Seen from its side : how far down a way [up, ahead] points from straight ahead (rad), as a joint turns */
const dips = (up: number, ahead: number) => Math.atan2(-up, ahead);
const spun = (up: number, ahead: number, by: number): [number, number] => [up * Math.cos(by) - ahead * Math.sin(by), up * Math.sin(by) + ahead * Math.cos(by)];
const [UPPER, LOWER] = [
	[ARM.elbow[0] - ARM.shoulder[0], ARM.elbow[1] - ARM.shoulder[1]],
	[ARM.wrist[0] - ARM.elbow[0], ARM.wrist[1] - ARM.elbow[1]]
];
const [LONG, SHORT] = [Math.hypot(LOWER[0], LOWER[1]), Math.hypot(UPPER[0], UPPER[1])];

/** From `a` to `b`, `t` of the way (0..1), leaving as fast as `leaves`, coming in as fast as `lands` */
const curve = (t: number, a: number, b: number, leaves: number, lands: number) => {
	const [t2, t3] = [t * t, t * t * t];
	return a + (b - a) * (3 * t2 - 2 * t3) + leaves * (t3 - 2 * t2 + t) + lands * (t3 - t2);
};
type Keys = readonly (readonly [number, number])[];
/** How fast it goes through its key `i` : still where it turns back, never stopping on its way through the others */
const speedAt = (keys: Keys, i: number) => {
	if (!i || i === keys.length - 1) return 0;
	const [[t0, a], [t1, b], [t2, c]] = [keys[i - 1], keys[i], keys[i + 1]];
	const [before, after] = [(b - a) / (t1 - t0), (c - b) / (t2 - t1)];
	return before * after > 0 ? (2 * before * after) / (before + after) : 0;
};
/** A movement through its keys [when (0..1), how much], in one go */
const keyed = (at: number, keys: Keys) => {
	const next = keys.findIndex(([when]) => when > at);
	if (next < 0) return keys[keys.length - 1][1];
	if (!next) return keys[0][1];
	const [[from, a], [to, b]] = [keys[next - 1], keys[next]];
	const lasts = to - from;
	return curve((at - from) / lasts, a, b, speedAt(keys, next - 1) * lasts, speedAt(keys, next) * lasts);
};

/**
 * A rabbit's hop, from one stand to the next (0..1) : it gathers itself, its hind legs throw it forward, long and flat,
 * its forepaws land first, its back rounds and its hind feet come down past them
 */
const HOP = {
	pitch: [[0, 0], [0.15, 0.1], [0.32, -0.36], [0.5, -0.06], [0.68, 0.32], [0.85, 0.12], [1, 0]],
	back: [[0, 0], [0.13, -0.14], [0.35, 0.2], [0.54, 0.06], [0.75, -0.46], [0.9, -0.2], [1, 0]],
	hind: [[0, 0], [0.13, -0.12], [0.34, 1.05], [0.5, 0.8], [0.74, -0.62], [0.88, -0.22], [1, 0]],
	feet: [[0, 0], [0.13, 0], [0.33, 1], [0.5, 0.6], [0.74, -0.1], [1, 0]],
	fore: [[0, 0], [0.18, 0.3], [0.4, -1.2], [0.6, -0.95], [0.72, -0.1], [0.86, 0.28], [1, 0]],
	long: [[0, 0], [0.13, -0.08], [0.37, 0.12], [0.55, 0.05], [0.77, -0.11], [1, 0]],
	low: [[0, 0], [0.12, -0.05], [0.24, 0], [0.8, 0], [0.87, -0.045], [1, 0]]
} as const;
/** How far on its way it is (0..1), how high over the ground (0..1), that far through a hop */
export const hopAlong = (at: number) => ease((at - 0.1) / 0.8) * 0.55 + Math.max(0, Math.min(1, (at - 0.18) / 0.6)) * 0.45;
/**
 * The same as it runs, one hop into the next : how fast it was already going (`into`), whether it goes on (`onto`), as
 * shares of this hop's own speed. It never stops dead between two
 */
export const runAlong = (at: number, into: number, onto: number) => {
	if (!into && !onto) return hopAlong(at);
	const [from, to] = [into ? 0 : 0.1, onto ? 1 : 0.9];
	return curve(Math.max(0, Math.min(1, (at - from) / (to - from))), 0, 1, into * (to - from), onto * (to - from));
};
export const hopHigh = (at: number) => Math.sin(Math.max(0, Math.min(1, (at - 0.18) / 0.6)) * Math.PI);

/** The grass gives under it, and parts around : all along its body, not while it is off the ground */
export const weighs = ({ kind, x, z, size, heading, leap, ball, rears = 0 }: Critter, tread: (x: number, z: number, radius: number, strength: number) => void) => {
	const along = size * (isHopper(kind) ? 0.2 : 0.17) * (1 - ball * 0.8);
	const strength = 0.62 * Math.max(0, 1 - leap * 2.5);
	if (strength > 0) for (const way of [1, -1]) tread(x + Math.sin(heading) * along * way, z + Math.cos(heading) * along * way, size * 0.27, strength * (way > 0 ? 1 - Math.min(1, rears * 1.2) : 1));
};

/** A hedgehog in a ball : shut in no time ; its nose out first, it listens a while, then unrolls */
const PEEKS = 0.4;
export const curling = (one: { ball: number; peeks: number }, rolls: boolean, dt: number) => {
	if (rolls) {
		one.ball = Math.min(1, one.ball + dt / 0.48);
		one.peeks = between(0.8, 1.9);
	} else if (one.ball > PEEKS) one.ball = Math.max(PEEKS, one.ball - dt / 1.9);
	else if (one.ball > 0 && (one.peeks -= dt) < 0) one.ball = Math.max(0, one.ball - dt / 2.4);
};

const _p = new Vector3();
const _n = new Vector3();
const _w = new Vector3();
const _still = new Matrix4();
/** The skin a hair or a feather stands on, tipped a little any way */
export const ruffled = (skin: Vector3, much: number) =>
	skin.set(skin.x + between(-much, much), skin.y + between(-much, much), skin.z + between(-much, much)).normalize();

/** The blades close round them, dark at their feet, a little away from the sun : in the grass, not over it */
export function createShade(many: number) {
	const geometry = createFan(24, [0.35, 0.7, 1]);
	const at = new InstancedBufferAttribute(new Float32Array(many * 4), 4);
	const way = new InstancedBufferAttribute(new Float32Array(many), 1);
	geometry.setAttribute('shadeAt', at);
	geometry.setAttribute('shadeWay', way);
	geometry.instanceCount = many;
	const material = multiplied(new NodeMaterial());
	material.transparent = false;
	const [angle, ring] = [attribute('angle', 'float') as Float, attribute('ring', 'float') as Float];
	const where = attribute('shadeAt', 'vec4') as Vec4;
	const heading = attribute('shadeWay', 'float') as Float;
	const [aside, ahead] = [sin(angle).mul(ring).mul(0.5), cos(angle).mul(ring).mul(0.72)];
	const [c, s] = [cos(heading), sin(heading)];
	const spread = where.w.mul(where.y.mul(0.4).add(1));
	const flat = vec2(aside.mul(c).add(ahead.mul(s)), ahead.mul(c).sub(aside.mul(s))).mul(spread) as Vec2;
	const cast = u.shadowCast.mul(where.y.mul(0.5).add(where.w.mul(0.12))).negate();
	const world = vec3(where.x.add(flat.x).add(cast.x), float(GRASS - 0.03), where.z.add(flat.y).add(cast.y)) as Vec3;
	material.positionNode = world;
	material.vertexNode = restingOn(world, 0.2);
	const vRing = varying(ring);
	const vDark = varying(float(0.72).div(where.y.mul(3).add(1)));
	material.fragmentNode = Fn(() => vec4(vec3(float(1).sub(smoothstep(1, 0.25, vRing).mul(vDark).mul(step(0.5, lawnBehind(positionWorld as unknown as Vec3))))), 1))();
	const mesh = new Mesh(geometry, material);
	mesh.name = 'CritterShade';
	mesh.frustumCulled = false;
	mesh.renderOrder = 1.3;
		return { mesh, at, way };
}

/** The lawn's own beasts, seen from over them : hedgehogs, bristling, a young rabbit, a red squirrel. One mesh, each its bones */
export class Critters {
	public readonly body = new Beast();
	private readonly all: Bones[] = [];
	/** Where each one's triangles start in the mesh, then where the last one's end */
	private readonly spans = [0];
	/** Their shade in the grass : x, how high they are over it, z, how long ; which way */
	private under: ReturnType<typeof createShade> | null = null;
	/** What each was at the frame before : off the ground, how high, in a ball, busy with what, in which step */
	private readonly before: { aloft: boolean; y: number; ball: number; does: string; step: number }[] = [];

	/** Shaped bit by bit (thousands of hairs : in one go, a slow machine would hold the page) */
	public *shape(kinds: Kind[], light: Light): Generator<undefined, void> {
		let young = 0;
		for (const kind of kinds) {
			this.all.push(yield* kind === 'rabbit' ? this.rabbit() : kind === 'squirrel' ? this.squirrel() : this.hedgehog(kind, LOOKS[kind][kind === 'hoglet' ? young++ % 3 : 0]));
			const beast = this.all[this.all.length - 1];
			if (feast() === 'christmas') beast.hat = modelHat(this.body, beast.head, HATS[kind]);
			this.spans.push(this.body.reach);
			yield;
		}
		const body = this.body.dress('Critters', (tint, coat, _rest, mark) => this.coat(tint, coat, mark), light);
		// (after the lawn and what lies on it, over their shade)
		body.renderOrder = 1.4;
		this.under = createShade(kinds.length);
		body.add(this.under.mesh);
	}

	/**
	 * Set in its fur, not on it : dark, wet, brown where the light goes through, the sky in it, small and soft ; a furred
	 * lid (`lid`, its colour) over the half of it toward its brow
	 */
	private eye(x: number, y: number, z: number, r: number, bone: number, lid: readonly number[]) {
		const side = Math.sign(x);
		this.body.ball(
			[x, y, z],
			[r * 0.72, r * 0.86, r * 1.08],
			bone,
			(n) => {
				const [out, up, ahead] = [n.x * side, n.y, n.z];
				const sky = Math.exp(-(((up - 0.55) / 0.3) ** 2) - ((ahead - 0.1) / 0.6) ** 2) * 0.05;
				const glint = Math.exp(-(((up - 0.5) / 0.11) ** 2) - ((ahead - 0.36) / 0.11) ** 2) * (out > 0 ? 0.42 : 0);
				const brown = Math.max(0, -up) * 0.03;
				return [0.009 + brown + sky * 0.8 + glint, 0.006 + brown * 0.5 + sky * 0.95 + glint, 0.005 + brown * 0.25 + sky * 1.15 + glint, BARE];
			},
			24
		);
		this.body.ball([x - side * r * 0.1, y + r * 0.08, z - r * 0.06], [r * 0.74, r * 0.95, r * 1.2], bone, () => tinted(lid, FUR), 24, new Vector3(-side * 0.92, 0.34, -0.2).normalize());
	}

	private *hedgehog(kind: Kind, look: Look): Generator<undefined, Bones> {
		const { body } = this;
		const { stout, long: drawn, wild } = look;
		const own = Math.random() * 10;
		const pale = mixed(look.hair, CREAM, 0.12);
		const small = kind === 'hoglet';
		const root = body.joint(-1, [0, 0, 0]);
		// (its back bends before its haunches ; its muzzle moves on its own)
		const rump = body.joint(root, [0, 0, -0.05]);
		const head = body.joint(root, [0, 0.02, 0.2]);
		const nose = body.joint(head, [0, -0.025, 0.39]);
		const hull: [z: number, wide: number, up: number, down: number][] = [
			[-0.44, 0.004, 0.004, 0.004],
			[-0.43, 0.1, 0.09, 0.08],
			[-0.35, 0.215, 0.2, 0.14],
			[-0.18, 0.295, 0.29, 0.17],
			[0.02, 0.305, 0.31, 0.17],
			[0.17, 0.25, 0.255, 0.15],
			[0.27, 0.165, 0.17, 0.12],
			[0.31, 0.004, 0.004, 0.004]
		];
		let flank!: Paint;
		const hide = body.loft(
			hull.map(([z, wide, up, down]) => ({ at: [0, 0, z * (z < 0 ? drawn : 1)], wide: wide * stout, up: up * (stout + 1) * 0.5, down, bone: root + step01(0.12, -0.24, z) * 0.999 })),
			30,
			28,
			(flank = (_t, a) => tinted(mixed(look.hair, mixed(look.hair, UMBER, 0.92), step01(-0.1, 0.2, Math.sin(a))), PELT))
		);
		// (its face : broad, full in the cheeks, drawn out to a short muzzle ; pale at its brow, brown from its eyes to its nose)
		const face: [z: number, y: number, wide: number, high: number][] = [
			[0.12, 0.012, 0.2, 0.19],
			[0.22, 0.012, 0.182, 0.17],
			[0.3, 0.004, 0.15, 0.134],
			[0.355, -0.01, 0.107, 0.094],
			[0.4, -0.024, 0.068, 0.06],
			[0.44, -0.031, 0.044, 0.039],
			[0.47, -0.032, 0.031, 0.028],
			[0.484, -0.031, 0.019, 0.017],
			[0.488, -0.031, 0.003, 0.003]
		];
		let mask!: Paint;
		const brow = body.loft(
			face.map(([z, y, wide, high]) => ({ at: [0, y, z], wide, up: high, bone: head + step01(0.34, 0.43, z) * 0.999 })),
			36,
			28,
			(mask = (t, a) => {
				const side = Math.abs(Math.cos(a));
				const up = Math.sin(a);
				// (a brown band from each eye down to its nose, its cheeks and the bridge between them paler)
				const band = Math.exp(-(((up - 0.5) / 0.3) ** 2)) * step01(0.22, 0.42, t) * 0.85;
				const muzzle = step01(0.55, 0.9, t) * 0.7;
				const cheek = step01(0.6, 0.95, side) * step01(0.75, 0.4, t);
				const base = mixed(pale, CREAM, cheek * 0.35);
				return tinted(mixed(base, UMBER, Math.min(0.92, Math.max(band, muzzle))), PELT);
			})
		);
		// (its nose, black, wet, a little turned up)
		body.ball([0, -0.026, 0.49], [0.0215, 0.0185, 0.0165], nose, (n) => {
			const wet = Math.exp(-(((n.y - 0.75) / 0.2) ** 2) - (n.x / 0.35) ** 2) * 0.1;
			return [0.012 + wet, 0.01 + wet, 0.01 + wet * 1.1, BARE];
		}, 16);
		for (const side of [1, -1]) {
			this.eye(side * 0.095, 0.07, 0.347, 0.0205, head, mixed(pale, UMBER, 0.7));
			// (its ears round, low, half hidden in the hair before its spines)
			const ear: Paint = (t) => tinted(mixed(mixed(pale, EARTH, 0.4), ROSE, step01(0.2, 0.7, t) * 0.35), FUR);
			const [ex, ey, ez] = [side * 0.142, 0.085, 0.262];
			body.ball([ex, ey, ez], [0.036, 0.04, 0.013], head, (n) => (n.z > 0.35 ? tinted(mixed(EARTH, ROSE, 0.25), BARE, 0.8) : ear(0, 0)), 14);
		}
		this.fur(brow, mask, small ? 900 : 2400, 0.044, 0.24, [0, 0.05, -1], [0.2, 0.93], [[0.095, 0.07, 0.362, 0.046]], -0.9, 1.1, 0.2, small ? 1.3 : 0.9);
		yield;
		// (a skirt of coarse hair where its spines end)
		this.fur(hide, flank, small ? 800 : 2000, 0.085, 0.3, [0, -0.75, -0.45], [0.06, 0.92], [], -0.7, 0.12, 0.2, small ? 1.3 : 1);
		yield;
		// (its spines, each its own way, over its back to its brow : as wide as the eye can tell, now and then a pale one)
		// (crossed, no two the same way up : all lying alike, their skin showed bare wherever they point at the eye)
		const spine = (bone: number, long: number, lift: number) => {
			_w.x += between(-0.55, 0.55);
			_w.y += between(-0.4, 0.4);
			ruffled(_n, 0.5);
			body.feather(_p, _n, _w, { long, wide: small ? 0.0135 : 0.0088, lift, pointed: true, round: 0.45 }, bone, tinted(mixed(look.spines, Math.random() < 0.2 ? CREAM : EARTH, Math.random() * 0.5), SPINE, between(0.75, 1.2)));
		};
		const spines = small ? 1700 : 4400;
		for (let i = 0; i < spines; i++) {
			const t = 0.04 + 0.92 * ((i + 0.5) / spines);
			const turn = (i * 0.61803) % 1;
			if (Math.sin(turn * Math.PI * 2) < -0.3) continue;
			hide(t, turn, _p, _n);
			// (each bent just as its back is there : by its skin's rings, they went by bands)
			const bone = root + step01(0.12, -0.24, _p.z) * 0.999;
			// (in tufts, each leaning its own way, never combed)
			const tuft = Math.sin(_p.x * 21 + own) * Math.cos(_p.z * 17 + own * 1.7) + Math.sin(_p.z * 9 - _p.x * 13 + own * 3) * 0.6;
			// (fanned out at its very end, where they would else all lie along its axis, its skin bare between them)
			const fan = step01(-0.3, -0.43, _p.z) * 4;
			_w.set(_p.x * (1.1 + fan) + tuft * wild + between(-wild, wild), between(0.05, 0.25) + tuft * wild * 0.3 + Math.min(0, _p.y) * fan, -1);
			spine(bone, between(0.115, 0.18) * (small ? 1.15 : 1), between(0.42, 0.72) + wild * 0.5);
		}
		yield;
		// (down over its brow, shorter and shorter, to a point between its eyes)
		const festive = feast() === 'christmas';
		const crest = small ? 320 : 900;
		for (let i = 0; i < crest; i++) {
			const t = 0.02 + 0.42 * ((i + 0.5) / crest);
			const turn = (i * 0.61803) % 1;
			const up = Math.sin(turn * Math.PI * 2);
			if (up < 0.3 + t * 1.6) continue;
			const bone = brow(t, turn, _p, _n);
			// (none through its hat)
			if (festive && Math.hypot(_p.x, _p.z - HOG_HAT.at[2]) < HOG_HAT.r) continue;
			_w.set(_p.x * 1.3 + between(-0.2, 0.2), between(0.1, 0.3), -1);
			spine(bone, (0.135 - t * 0.16) * between(0.85, 1.15), between(0.42, 0.7));
		}
		const paws = [
			[0.13, 0.17],
			[-0.13, 0.17],
			[0.16, -0.22],
			[-0.16, -0.22]
		].map(([x, z]) => {
			const paw = body.joint(z < 0 ? rump : root, [x, -0.1, z]);
			body.ball([x, -0.17, z + 0.035], [0.036, 0.024, 0.062], paw, () => tinted(mixed(ROSE, EARTH, 0.6), BARE), 8);
			return paw;
		});
		const hog: Hog = {
			rump,
			nose,
			does: 'rests',
			next: 'sniff',
			left: between(0.1, 0.5),
			much: { root: 0, sniff: 0, scratch: 0, shake: 0 },
			was: null,
			spin: 0,
			rock: { at: 0, speed: 0 },
			ball: 0,
			side: Math.random() < 0.5 ? 1 : -1
		};
		return { kind, hog, root, head, ears: [], paws, tail: root, seed: Math.random() * 100, phase: 0, gaze: 0, rolled: [look.tips, look.rolls, look.closed] };
	}

	private *rabbit(): Generator<undefined, Bones> {
		const { body } = this;
		const root = body.joint(-1, [0, 0, 0]);
		// (its back bends before its haunches ; the one next to its body's, the skin between them following both)
		const rump = body.joint(root, [0, 0.05, -0.06]);
		const head = body.joint(root, [0, 0.12, 0.19]);
		const nose = body.joint(head, [0, 0.125, 0.43]);
		const hull: [z: number, y: number, wide: number, up: number, down: number][] = [
			[-0.42, 0.02, 0.004, 0.004, 0.004],
			[-0.41, 0.02, 0.085, 0.09, 0.09],
			[-0.33, 0.02, 0.175, 0.185, 0.16],
			[-0.18, 0.02, 0.215, 0.235, 0.18],
			[-0.02, 0.01, 0.182, 0.205, 0.165],
			[0.11, 0.015, 0.142, 0.17, 0.15],
			[0.21, 0.05, 0.112, 0.135, 0.14],
			[0.27, 0.075, 0.004, 0.004, 0.004]
		];
		// (ticked brown, darker along its back, a warm nape, white beneath)
		const back = (up: number, k = 0): number[] => mixed(mixed(mixed(SNOW, SAND, step01(-0.6, -0.15, up)), HARE, step01(-0.1, 0.5, up)), DUSK, step01(0.45, 1, up) * 0.62 + k);
		let trunk!: Paint;
		const hide = body.loft(
			hull.map(([z, y, wide, up, down]) => ({ at: [0, y, z], wide, up, down, bone: root + step01(0.09, -0.24, z) * 0.999 })),
			30,
			28,
			(trunk = (t, a) => tinted(mixed(back(Math.sin(a)), RUST, step01(0.68, 0.86, t) * 0.6), PELT))
		);
		this.fur(hide, trunk, 10000, 0.06, 0.24, [0, -0.05, -1], [0.03, 0.97], [], -1.1, 1.1, 0.24, 1);
		const { thighs, feet, paws } = yield* this.legs(root, rump, back);
		yield;
		// (its head : full cheeks, a blunt nose)
		const skull: [z: number, y: number, wide: number, up: number, down: number][] = [
			[0.17, 0.15, 0.004, 0.004, 0.004],
			[0.18, 0.15, 0.06, 0.06, 0.06],
			[0.235, 0.155, 0.1, 0.092, 0.09],
			[0.3, 0.152, 0.105, 0.09, 0.09],
			[0.37, 0.14, 0.082, 0.07, 0.072],
			[0.425, 0.127, 0.055, 0.047, 0.05],
			[0.455, 0.12, 0.033, 0.028, 0.03],
			[0.465, 0.118, 0.003, 0.003, 0.003]
		];
		let cap!: Paint;
		const crown = body.loft(
			skull.map(([z, y, wide, up, down]) => ({ at: [0, y, z], wide, up, down, bone: head + step01(0.37, 0.45, z) * 0.999 })),
			28,
			24,
			(cap = (t, a) => {
				// (a pale ring round each eye, pale about its nose)
				const ring = Math.exp(-(((t - 0.52) / 0.09) ** 2) - ((Math.sin(a) - 0.42) / 0.3) ** 2);
				return tinted(mixed(back(Math.sin(a), -0.02), SNOW, Math.max(ring * 0.5, step01(0.84, 0.97, t) * 0.45)), PELT);
			})
		);
		this.fur(crown, cap, 3400, 0.03, 0.2, [0, 0.05, -1], [0.05, 0.96], [[0.0945, 0.179, 0.334, 0.04]], -1.1, 1.1, 0.2, 0.75);
		body.ball([0, 0.13, 0.462], [0.014, 0.0095, 0.008], nose, () => tinted(ROSE, BARE, 0.75), 8);
		yield;
		const ears = [1, -1].map((side) => {
			this.eye(side * 0.0945, 0.179, 0.32, 0.0225, head, mixed(HARE, DUSK, 0.3));
			// (its ears laid back along its neck, side by side : brown outside, a deep fold open on their outer edge,
			// rosy brown in its shade, their rims pale, their tips dark)
			const ear = body.joint(head, [side * 0.034, 0.222, 0.225]);
			const inside = (t: number, a: number) => {
				const outer = side > 0 ? a : Math.PI - a;
				const off = Math.atan2(Math.sin(outer - 0.62), Math.cos(outer - 0.62));
				return Math.exp(-((off / 0.52) ** 2)) * step01(0.03, 0.2, t) * step01(0.97, 0.72, t);
			};
			const lobe: Paint = (t, a) => {
				const open = inside(t, a);
				const rim = Math.max(0, open - open * open) * 1.6;
				const outside = mixed(mixed(HARE, SAND, 0.75), SOOT, step01(0.8, 0.97, t) * 0.85);
				return tinted(mixed(mixed(outside, mixed(ROSE, DUSK, 0.55), step01(0.35, 0.8, open)), SAND, Math.min(0.5, rim)), PELT);
			};
			const out = (k: number, wide: number, up: number) => ({
				at: [side * (0.034 + k * 0.052 + Math.sin(k * Math.PI) * 0.012), 0.222 + Math.sin(k * 2.4) * 0.05, 0.225 - k * 0.34] as [number, number, number],
				wide,
				up,
				bone: ear
			});
			const shell = body.loft(
				[out(0, 0.02, 0.02), out(0.12, 0.029, 0.024), out(0.35, 0.042, 0.022), out(0.6, 0.043, 0.018), out(0.82, 0.031, 0.013), out(0.95, 0.012, 0.008), out(1, 0.002, 0.002)],
				34,
				32,
				lobe,
				(t, a) => 1 - inside(t, a) * 0.62
			);
			this.fur(shell, lobe, 1100, 0.019, 0.14, [side * 0.12, 0.1, -1], [0.02, 0.98], [], -0.9, 1.1, 0.18, 0.6);
			return ear;
		});
		yield;
		// (its scut, a white tuft)
		const tail = body.joint(rump, [0, 0.05, -0.4]);
		const tuft: Paint = (_t, a) => tinted(mixed(SNOW, HARE, step01(0.8, 1, Math.sin(a)) * 0.25), PELT);
		const scut = body.loft(
			[
				{ at: [0, 0.05, -0.385], wide: 0.02, up: 0.02, bone: tail },
				{ at: [0, 0.062, -0.42], wide: 0.05, up: 0.046, bone: tail },
				{ at: [0, 0.075, -0.46], wide: 0.04, up: 0.038, bone: tail },
				{ at: [0, 0.082, -0.485], wide: 0.003, up: 0.003, bone: tail }
			],
			10,
			14,
			tuft
		);
		this.fur(scut, tuft, 900, 0.05, 0.5, [0, 0.3, -1], [0.05, 0.98], [], -1.1, 1.1, 0.12, 1);
		const hare: Hare = {
			rump,
			nose,
			thighs,
			feet,
			ears: ears.map(() => ({ at: 0, speed: 0 })),
			does: 'rests',
			left: between(0.6, 1.4),
			much: { graze: 0, watch: 0, wash: 0, scratch: 0, nibble: 0 },
			high: 0,
			was: null
		};
		return { kind: 'rabbit', hare, root, head, ears, paws, tail, seed: Math.random() * 100, phase: 0, gaze: 0, rolled: [0, 0, 0] };
	}

	/**
	 * Its four legs, `back` its coat ; how `near` its flanks they stand, how `stout`, how many `hairs`, how long their `sole`
	 * (shares of a rabbit's) ; how `pale` their toes
	 */
	private *legs(root: number, rump: number, back: (up: number, k?: number) => number[], { near = 1, stout = 1, hairs = 1, sole: far = 1, pale = SNOW } = {}): Generator<undefined, Record<'thighs' | 'feet' | 'paws', number[]>> {
		const { body } = this;
		const [thighs, feet]: number[][] = [[], []];
		for (const side of [1, -1]) {
			yield;
			// (its haunches, folded beside it ; its long hind feet flat under them, seen as they throw it forward)
			const hip = body.joint(rump, [side * near * 0.15, 0, -0.19]);
			const foot = body.joint(hip, [side * near * 0.165, -0.12, -0.24]);
			const along = (z: number) => -0.25 + (z + 0.25) * far;
			thighs.push(hip);
			feet.push(foot);
			const sole: Paint = (t, a) => tinted(mixed(back(Math.sin(a) * 0.7, 0.02), pale, step01(0.5, 1, t) * 0.3), PELT);
			const pad = body.loft(
				[
					{ at: [side * near * 0.165, -0.115, -0.27], wide: 0.004, up: 0.004, bone: foot },
					{ at: [side * near * 0.165, -0.13, -0.25], wide: 0.036 * stout, up: 0.036 * stout, bone: foot },
					{ at: [side * near * 0.168, -0.15, along(-0.16)], wide: 0.031 * stout, up: 0.024 * stout, bone: foot },
					{ at: [side * near * 0.172, -0.156, along(-0.05)], wide: 0.036 * stout, up: 0.022 * stout, bone: foot },
					{ at: [side * near * 0.173, -0.16, along(0.015)], wide: 0.028 * stout, up: 0.017 * stout, bone: foot },
					{ at: [side * near * 0.173, -0.162, along(0.03)], wide: 0.003, up: 0.003, bone: foot }
				],
				18,
				18,
				sole,
				toes
			);
			// (its hock, from under its haunch to its heel : folded out of sight at rest, all the leg there is as it kicks back)
			const shank: Paint = (_t, a) => tinted(back(Math.sin(a) * 0.7, 0.03), PELT);
			const hock = body.loft(
				[
					{ at: [side * near * 0.163, -0.045, -0.17], wide: 0.004, up: 0.004, bone: hip },
					{ at: [side * near * 0.163, -0.055, -0.19], wide: 0.058 * stout, up: 0.062 * stout, bone: hip },
					{ at: [side * near * 0.164, -0.085, -0.215], wide: 0.046 * stout, up: 0.05 * stout, bone: hip + 0.45 },
					{ at: [side * near * 0.165, -0.115, -0.238], wide: 0.036 * stout, up: 0.037 * stout, bone: hip + 0.9 },
					{ at: [side * near * 0.165, -0.13, -0.25], wide: 0.03 * stout, up: 0.03 * stout, bone: foot },
					{ at: [side * near * 0.165, -0.135, -0.255], wide: 0.004, up: 0.004, bone: foot }
				],
				16,
				16,
				shank
			);
			this.fur(hock, shank, 600 * hairs, 0.042, 0.24, [0, -0.6, -0.6], [0.1, 0.9], [], -0.8, 1.1, 0.2, 0.8);
			this.fur(pad, sole, 700 * hairs, 0.03, 0.2, [0, -0.1, 1], [0.05, 0.95], [], -0.7, 1.1, 0.18, 0.7);
			const haunch: Paint = (_t, a) => tinted(back(Math.sin(a), 0.04), PELT);
			const thigh = body.loft(
				[
					{ at: [side * near * 0.13, -0.03, -0.35], wide: 0.004, up: 0.004, bone: hip },
					{ at: [side * near * 0.145, -0.03, -0.33], wide: 0.07 * stout, up: 0.09 * stout, bone: hip },
					{ at: [side * near * 0.165, -0.035, -0.22], wide: 0.092 * stout, up: 0.145 * stout, bone: hip },
					{ at: [side * near * 0.17, -0.05, -0.1], wide: 0.072 * stout, up: 0.105 * stout, bone: hip },
					{ at: [side * near * 0.165, -0.07, -0.035], wide: 0.004, up: 0.004, bone: hip }
				],
				16,
				18,
				haunch
			);
			this.fur(thigh, haunch, 2600 * hairs, 0.056, 0.24, [0, -0.25, -1], [0.05, 0.95], [], -0.8, 1.1, 0.24, 1);
		}
		// (its forelegs, from its chest to its toes : each bends at its elbow, then at its wrist)
		const paws: number[] = [];
		for (const x of [0.055 * near, -0.055 * near]) {
			const paw = body.joint(root, [x, ...ARM.shoulder]);
			const fore = body.joint(paw, [x, ...ARM.elbow]);
			const hand = body.joint(fore, [x, ...ARM.wrist]);
			const sleeve: Paint = (t, a) => tinted(mixed(back(Math.sin(a) * 0.6 + 0.1, 0.02), pale, 0.12 + step01(0.55, 0.95, t) * 0.3), PELT);
			const leg = body.loft(
				[
					{ at: [x, 0.02, 0.165], wide: 0.044 * stout, up: 0.044 * stout, bone: paw },
					{ at: [x, -0.045, 0.142], wide: 0.043 * stout, up: 0.043 * stout, bone: paw },
					{ at: [x, -0.093, 0.128], wide: 0.035 * stout, up: 0.035 * stout, bone: paw + 0.5 },
					{ at: [x, -0.122, 0.162], wide: 0.028 * stout, up: 0.027 * stout, bone: fore },
					{ at: [x, -0.143, 0.2], wide: 0.026 * stout, up: 0.023 * stout, bone: fore + 0.45 },
					{ at: [x, -0.151, 0.238], wide: 0.029 * stout, up: 0.021 * stout, bone: hand },
					{ at: [x, -0.156, 0.272], wide: 0.025 * stout, up: 0.016 * stout, bone: hand },
					{ at: [x, -0.158, 0.286], wide: 0.003, up: 0.003, bone: hand }
				],
				24,
				18,
				sleeve,
				toes
			);
			this.fur(leg, sleeve, 900 * hairs, 0.03, 0.22, [0, -0.35, 0.8], [0.12, 0.96], [], -1.1, 1.1, 0.18, 0.7);
			paws.push(paw);
		}
		return { thighs, feet, paws };
	}

	private *squirrel(): Generator<undefined, Bones> {
		const { body } = this;
		const root = body.joint(-1, [0, 0, 0]);
		const rump = body.joint(root, [0, 0.05, -0.06]);
		const head = body.joint(root, [0, 0.12, 0.19]);
		const nose = body.joint(head, [0, 0.115, 0.385]);
		const nut = body.joint(head, [0, 0.062, 0.425]);
		// (russet, a dark line down its back, its belly white, its flanks the brightest)
		const back = (up: number, k = 0): number[] => mixed(mixed(mixed(MILK, FOX, step01(-0.55, -0.2, up)), RUST, step01(-0.1, 0.3, up) * 0.35), EMBER, step01(0.55, 1, up) * 0.55 + k);
		const hull: [z: number, y: number, wide: number, up: number, down: number][] = [
			[-0.36, 0.01, 0.004, 0.004, 0.004],
			[-0.35, 0.01, 0.06, 0.065, 0.07],
			[-0.28, 0.015, 0.122, 0.135, 0.13],
			[-0.16, 0.015, 0.15, 0.175, 0.15],
			[-0.02, 0.005, 0.125, 0.15, 0.14],
			[0.1, 0.015, 0.102, 0.132, 0.13],
			[0.2, 0.06, 0.082, 0.1, 0.112],
			[0.26, 0.085, 0.004, 0.004, 0.004]
		];
		let trunk!: Paint;
		const hide = body.loft(
			hull.map(([z, y, wide, up, down]) => ({ at: [0, y, z], wide, up, down, bone: root + step01(0.09, -0.24, z) * 0.999 })),
			28,
			26,
			(trunk = (_t, a) => tinted(back(Math.sin(a)), PELT))
		);
		this.fur(hide, trunk, 6200, 0.05, 0.24, [0, -0.05, -1], [0.03, 0.97], [], -1.1, 1.1, 0.2, 1);
		const { thighs, feet, paws } = yield* this.legs(root, rump, back, { near: 0.74, stout: 0.78, hairs: 0.6, sole: 0.62, pale: FOX });
		yield;
		// (its head : round, a short fine muzzle, its cheeks and its chin pale)
		const skull: [z: number, y: number, wide: number, up: number, down: number][] = [
			[0.15, 0.14, 0.004, 0.004, 0.004],
			[0.16, 0.14, 0.05, 0.05, 0.05],
			[0.205, 0.148, 0.084, 0.08, 0.078],
			[0.265, 0.15, 0.093, 0.086, 0.082],
			[0.325, 0.14, 0.077, 0.07, 0.067],
			[0.375, 0.124, 0.05, 0.045, 0.045],
			[0.408, 0.113, 0.029, 0.026, 0.026],
			[0.42, 0.11, 0.003, 0.003, 0.003]
		];
		let cap!: Paint;
		const crown = body.loft(
			skull.map(([z, y, wide, up, down]) => ({ at: [0, y, z], wide, up, down, bone: head + step01(0.33, 0.405, z) * 0.999 })),
			28,
			24,
			(cap = (t, a) => {
				const up = Math.sin(a);
				const ring = Math.exp(-(((t - 0.5) / 0.085) ** 2) - ((up - 0.36) / 0.3) ** 2);
				return tinted(mixed(back(up * 0.8, -0.04), MILK, Math.max(ring * 0.45, step01(0.1, -0.35, up) * 0.8)), PELT);
			})
		);
		this.fur(crown, cap, 2400, 0.026, 0.2, [0, 0.05, -1], [0.05, 0.96], [[0.08, 0.174, 0.31, 0.037]], -1.1, 1.1, 0.18, 0.7);
		body.ball([0, 0.118, 0.417], [0.0125, 0.009, 0.008], nose, () => tinted(mixed(ROSE, SOOT, 0.7), BARE), 8);
		body.ball([0, 0.062, 0.425], [0.036, 0.034, 0.038], nut, (n) => tinted(mixed(NUT, SAND, step01(0.5, 0.95, -n.z) * 0.7), BARE, 1 + Math.exp(-(((n.y - 0.7) / 0.25) ** 2) - (n.x / 0.4) ** 2) * 0.5), 12);
		yield;
		// (its ears, upright, a long dark tuft at their tips)
		const ears = [1, -1].map((side) => {
			this.eye(side * 0.08, 0.174, 0.298, 0.0225, head, mixed(FOX, EMBER, 0.75));
			const ear = body.joint(head, [side * 0.05, 0.205, 0.225]);
			const out = (k: number, wide: number, up: number) => ({ at: [side * (0.05 + k * 0.034), 0.2 + k * 0.088, 0.228 - k * 0.062] as [number, number, number], wide, up, bone: ear });
			const lobe: Paint = (t) => tinted(mixed(FOX, EMBER, 0.25 + step01(0.4, 1, t) * 0.6), PELT);
			const shell = body.loft([out(0, 0.026, 0.017), out(0.25, 0.034, 0.013), out(0.6, 0.029, 0.01), out(0.88, 0.014, 0.007), out(1, 0.002, 0.002)], 14, 14, lobe);
			this.fur(shell, lobe, 420, 0.022, 0.2, [side * 0.35, 0.9, -0.6], [0.03, 0.97], [], -1.1, 1.1, 0.16, 0.6);
			for (let i = 0; i < 70; i++) {
				shell(between(0.72, 0.99), Math.random(), _p, _n);
				_w.set(side * 0.4 + between(-0.22, 0.22), 1, -0.75 + between(-0.22, 0.22));
				body.feather(_p, _n, _w, { long: between(0.05, 0.088), wide: 0.0055, lift: 0.1, pointed: true, round: 0.1 }, ear, tinted(EMBER, PELT, between(0.6, 1.1)));
			}
			return ear;
		});
		yield;
		// (its tail, as long as itself : its hair parted to both sides, bright, each tip paler)
		const plume = [-0.33, -0.48, -0.65, -0.82].reduce<number[]>((all, z, i) => [...all, body.joint(i ? all[i - 1] : rump, [0, 0.03, z])], []);
		const brush: Paint = (t, a) => tinted(mixed(FOX, EMBER, 0.35 + Math.max(0, Math.sin(a)) * 0.3 - step01(0.7, 1, t) * 0.2), PELT);
		const stem = body.loft(
			[-0.31, -0.36, -0.5, -0.66, -0.82, -0.94, -0.99].map((z, i) => ({ at: [0, 0.03, z], wide: [0.03, 0.036, 0.04, 0.042, 0.036, 0.02, 0.003][i], up: [0.028, 0.032, 0.03, 0.03, 0.026, 0.015, 0.003][i], bone: plume[0] + Math.max(0, Math.min(2.999, (-0.4 - z) / 0.165)) })),
			26,
			14,
			brush
		);
		const many = 5200;
		for (let i = 0; i < many; i++) {
			const t = 0.03 + 0.95 * ((i + 0.5) / many);
			const turn = (i * 0.61803) % 1;
			const [across, up] = [Math.cos(turn * Math.PI * 2), Math.sin(turn * Math.PI * 2)];
			const bone = stem(t, turn, _p, _n);
			// (in locks, fanned out less and less toward its tip)
			const lock = Math.sin(_p.z * 47 + Math.sign(across) * 2) * 0.16;
			const fans = 1.25 - step01(0.75, 1, t) * 0.8;
			_w.set(across * fans + lock + between(-0.2, 0.2), up * 0.35 + between(-0.15, 0.15), -1);
			ruffled(_n, 0.35);
			const [r, g, b] = brush(t, turn * Math.PI * 2);
			const own = Math.random() < 0.22 ? mixed([r, g, b], SAND, 0.4) : mixed([r, g, b], FOX, Math.random() * 0.7);
			const long = (0.075 + 0.115 * step01(0, 0.45, t)) * between(0.75, 1.2);
			body.feather(_p, _n, _w, { long, wide: between(0.0075, 0.0115), lift: between(0.12, 0.42), pointed: true, round: 0.12 }, bone, tinted(own, PELT, between(0.82, 1.15)));
		}
		const hare: Hare = {
			rump,
			nose,
			nut,
			thighs,
			feet,
			ears: ears.map(() => ({ at: 0, speed: 0 })),
			plume: plume.map((joint, i) => ({ joint, up: { at: PLUME.runs[i], speed: 0 }, aside: { at: 0, speed: 0 } })),
			curls: Math.random() < 0.5 ? 1 : -1,
			does: 'rests',
			left: between(0.4, 1),
			much: { graze: 0, watch: 0, wash: 0, scratch: 0, nibble: 0 },
			high: 0,
			was: null
		};
		return { kind: 'squirrel', hare, root, head, ears, paws, tail: plume[0], seed: Math.random() * 100, phase: 0, gaze: 0, rolled: [0, 0, 0] };
	}

	/**
	 * Fine wisps over a skin, laid `way`, from `along[0]` to `along[1]` of it, but not over its eyes ([side, y, z, far]) ;
	 * `tufted` (0..1) : in locks as wide as the eye can tell, each its own way, some sandy, some dark at their tips
	 */
	private fur(skin: Skin, paint: Paint, many: number, long: number, lift: number, way: [number, number, number], along: [number, number], clear: [number, number, number, number][] = [], low = -0.55, high = 1.1, grain = 0.09, tufted = 0) {
		for (let i = 0; i < many; i++) {
			const t = along[0] + (along[1] - along[0]) * ((i + 0.5) / many);
			const turn = (i * 0.61803) % 1;
			const up = Math.sin(turn * Math.PI * 2);
			if (up < low || up > high) continue;
			const bone = skin(t, turn, _p, _n);
			if (clear.some(([x, y, z, far]) => Math.hypot(Math.abs(_p.x) - x, _p.y - y, _p.z - z) < far)) continue;
			_w.set(way[0] + _p.x * 0.5 + between(-0.09, 0.09), way[1] + between(-0.07, 0.07), way[2]);
			// (neighbours lean together, then part from the next ones ; each finds the light its own way)
			const parts = tufted * 0.34 * Math.sin(_p.z * 61 + _p.y * 37 + Math.sin(_p.x * 53) * 2);
			_w.x += parts + tufted * between(-0.22, 0.22);
			_w.y += parts * 0.6 + tufted * between(-0.16, 0.16);
			ruffled(_n, tufted * 0.3);
			const [r, g, b, mark] = paint(t, turn * Math.PI * 2);
			const drawn = tufted * Math.random();
			const own = drawn > 0.86 ? mixed([r, g, b], DUSK, 0.45) : drawn > 0.62 ? mixed([r, g, b], SAND, 0.4) : [r, g, b];
			this.body.feather(_p, _n, _w, { long: long * between(0.8, 1.2 + tufted * 0.25), wide: Math.max(tufted * 0.0058, long * (0.055 + tufted * between(0.03, 0.09))), lift: lift * between(0.7, 1.3), pointed: true, round: 0.1 }, bone, tinted(own, mark ?? FUR, 1 + between(-grain, grain) - (Math.random() < 0.16 ? grain * 1.6 : 0)));
		}
	}

	/**
	 * Hair a shade darker at its root, its tip catching the light ; a spine dark at its root, then sand, a dark band under
	 * a pale point. From farther off than each can be told, their own soft tone : nothing that crackles
	 */
	private coat(tint: Vec3, coat: Vec3, mark: Float) {
		const wisp = step(1.5, coat.z);
		const along = coat.y;
		const own = saturate(coat.z.sub(2)).sub(0.5);
		const told = float(1).sub(smoothstep(0.35, 1.5, fwidth(coat.x)));
		// (a thick coat : deep between its locks)
		const thick = smoothstep(0.1, 0.05, abs(mark.sub(PELT)));
		const hair = tint.mul(mix(float(1), mix(mix(float(0.7), float(0.42), thick), mix(float(1.24), float(1.42), thick), along).add(own.mul(0.16)), told.mul(0.6).add(0.4)));
		const pale = smoothstep(0.08, 0.3, along).mul(0.7).sub(smoothstep(0.34, 0.46, along).mul(0.7)).add(smoothstep(0.56, 0.72, along).mul(1.2));
		const ringed = mix(vec3(0.052, 0.034, 0.022), tint.mul(1.2), saturate(pale.add(own.mul(0.2))));
		const spine = mix(mix(vec3(0.07, 0.047, 0.031), tint.mul(0.72), smoothstep(0.1, 0.95, along)), ringed, told.mul(0.5).add(0.5));
		const isSpine = smoothstep(0.2, 0.1, abs(mark.sub(SPINE)));
		return mix(tint.mul(mix(mix(float(1), float(0.9), step(0.3, mark)), float(0.5), thick)), mix(hair, spine, isSpine), wisp) as Vec3;
	}

	/** A rabbit, a squirrel : its hop, what it does once stopped, its ears always a little late, its nose never still */
	private hare(critter: Critter, beast: Bones, dt: number, time: number) {
		const { x, y, z, size, heading, leap, sits, look, hop } = critter;
		const { joints } = this.body;
		const { hare, seed } = beast;
		if (!hare) return;
		const heed = critter.heed?.much ?? 0;
		const toward = critter.heed?.way ?? 0;
		const { much } = hare;
		const at = hop ? hop.at : 1;
		const amp = 0.62 + 0.38 * Math.min(1.3, hop?.high ?? 0);
		const moved = (keys: Keys) => (at < 1 ? keyed(at, keys) * amp : 0);
		// (stopped for good, one thing after another ; off again, whatever it was at is left at once)
		const still = sits > 0.55 && at >= 1;
		// (something near : it stops short, all ears)
		if (!still || heed > 0.3) [hare.does, hare.left] = ['rests', between(0.5, 1.1)];
		else if ((hare.left -= dt) < 0) {
			const before = hare.does;
			const drawn = Math.random();
			// (a breath between two ; stopped, it first stands up and looks about)
			// (what a squirrel digs up, it eats at once, sat up)
			if (hare.plume && before === 'graze') hare.does = 'nibble';
			else hare.does = before !== 'rests' ? 'rests' : drawn < 0.42 ? 'graze' : drawn < 0.66 ? 'watch' : drawn < 0.9 ? 'wash' : 'scratch';
			hare.left = { rests: between(0.5, 1.6), graze: between(2.6, 5), watch: between(2, 3.6), wash: between(2.4, 4), scratch: between(1, 1.5), nibble: between(4, 7) }[hare.does] * (hare.plume && hare.does !== 'nibble' ? 0.6 : 1);
		}
		for (const what of DOES) much[what] += ((hare.does === what ? 1 : 0) - much[what]) * (1 - Math.exp(-dt * (still ? 6.5 : 16)));
		const { graze, watch, wash, scratch, nibble } = much;
		const breath = Math.sin(time * 5.5 + seed);
		// (its head out of its burrow, the rest of it upright below)
		const { climbs = 0 } = critter;
		const peers = Math.min(1, Math.max(0, -climbs));

		// Its body : reared on its haunches, it turns about them, not about its middle
		const rears = (critter.rears = watch * 0.92 + wash * 0.74 + nibble * 0.8);
		const pitch = moved(HOP.pitch) - sits * 0.12 * (1 - graze) - rears + graze * 0.05;
		const [c, s] = [Math.cos(pitch), Math.sin(pitch)];
		const held = Math.min(1, rears * 3);
		const [ry, rz] = [-0.12, -0.24];
		const lift = (ry - (ry * c - rz * s)) * held;
		const ahead = (rz - (ry * s + rz * c)) * held * size;
		const root = joints[beast.root];
		(root.shift ??= new Vector3()).set(
			x + Math.sin(heading) * ahead,
			y + (0.19 - DEEP + leap * 0.2 + moved(HOP.low) + lift + breath * 0.002) * size,
			z + Math.cos(heading) * ahead
		);
		const long = 1 + moved(HOP.long);
		root.scale.set((size * (1 + breath * 0.008)) / Math.sqrt(long), (size * (1 + breath * 0.006)) / Math.sqrt(long), size * long);
		// (startled, it kicks out aside in the air, its head one way, its haunches the other)
		const twist = (hop?.twist ?? 0) * (at < 1 ? Math.sin(Math.max(0, Math.min(1, (at - 0.2) / 0.55)) * Math.PI * 2) : 0);
		root.turn.set(pitch + climbs, heading + twist * 0.25, twist * 0.42 + scratch * 0.14);
		joints[hare.rump].turn.set(moved(HOP.back) - graze * 0.1 + rears * 0.34, -twist * 0.62 + scratch * 0.1, -twist * 0.35);
		joints[hare.rump].scale.set(1, 1 + breath * 0.007, 1);

		// Its hind legs, both at once ; scratching, one up at its ear
		const [hind, feet] = [moved(HOP.hind), moved(HOP.feet)];
		const itch = Math.sin(time * 52);
		hare.thighs.forEach((thigh, k) => {
			const one = k ? 0 : scratch;
			const kick = twist * (k ? 0.5 : -0.5);
			joints[thigh].turn.set(hind * 0.62 + kick + rears * 0.5 - one * (0.7 + itch * 0.1), 0, one * 0.3);
			const foot = joints[hare.feet[k]];
			// (stood up, both flat on the ground where they were, whatever its back and its thighs do ; scratching, one lifted
			// along its flank, its toes at its ear)
			const [bent, turns] = [joints[hare.rump].turn.x, joints[thigh].turn.x];
			const fixed = Math.max(held, one);
			const [fy, fz] = spun(ry + one * (0.07 + itch * 0.006) - 0.05, rz - rears * 0.05 + one * (0.165 + itch * 0.014) + 0.06, -bent);
			const [ly, lz] = spun(fy + 0.05, fz - 0.06 + 0.19, -turns);
			const level = -pitch - one * (0.62 + itch * 0.07);
			foot.turn.set(
				(Math.max(0, feet) * 1.75 + kick * 0.6) * (1 - fixed) + (level - bent - turns) * fixed,
				0,
				0
			);
			(foot.shift ??= new Vector3()).set(one * 0.012, (ly + 0.12) * fixed, -Math.max(0, feet) * 0.085 * (1 - fixed) + (lz + 0.05) * fixed);
		});

		const rub = time * 11;
		// Its head : level whatever its body does ; down in the grass, jaws at work ; nodding under its paws
		const looks = look * (0.25 + watch * 0.95 + (1 - graze - wash - nibble) * 0.45);
		beast.gaze += (looks + (toward * 0.92 - looks) * heed - beast.gaze) * (1 - Math.exp(-dt * (watch > 0.4 ? 7 : 3.2 + heed * 5)));
		const chews = Math.sin(time * 19 + seed) * graze * Math.max(0, Math.sin(time * 1.7 + seed) + 0.35);
		const head = joints[beast.head];
		head.turn.set(
			-pitch * 0.72 - heed * 0.13 - Math.min(0, climbs) * 0.86 + graze * (0.5 + Math.sin(time * 1.7 + seed) * 0.14) + chews * 0.035 + wash * (0.46 + Math.sin(rub * 0.5) * 0.07) + scratch * 0.2 + nibble * (0.3 + Math.sin(time * 31 + seed) * 0.018),
			beast.gaze * (1 - wash * 0.6) + twist * 0.5 + wash * Math.sin(time * 1.3 + seed) * 0.12 - scratch * 0.3,
			beast.gaze * -0.1 + scratch * (0.42 + itch * 0.02)
		);
		(head.shift ??= new Vector3()).set(0, -graze * 0.035 + (watch + heed * 0.8) * 0.02 - wash * 0.02, graze * 0.035 - wash * 0.03);

		// Its forelegs : reaching ahead ; hung before its chest, stood up, its paws limp ; wiping its face from its cheeks to
		// its nose, both together then one after the other
		const reach = moved(HOP.fore);
		const bow = head.turn.x;
		beast.paws.forEach((paw, k) => {
			const side = k ? -1 : 1;
			const [swung, forth] = spun(ARM.wrist[0] - ARM.shoulder[0], ARM.wrist[1] - ARM.shoulder[1], reach);
			// (where its wrist goes, from its shoulder [up, ahead], how far its paw dips)
			let [wy, wz, dip, x] = [swung + Math.min(0, pitch + rears) * 0.2 * (at < 1 ? 0 : 1), forth, reach * 0.8 + (at < 1 ? 0 : -pitch - rears), 0];
			const toward = (much: number, up: number, ahead: number, dipped: number, aside: number) => {
				wy += (up - wy) * much;
				wz += (ahead - wz) * much;
				dip += (dipped - dip) * much;
				x += (aside - x) * much;
			};
			toward(ease(watch), -0.128 + breath * 0.002, 0.095, 2.05 - k * 0.12, -0.014);
			const wipes = (rub / (Math.PI * 2) + (Math.sin(time * 1.3 + seed) > 0 ? 0 : k * 0.5)) % 1;
			// (down its face slowly, back up in a wider round)
			const down = wipes < 0.64 ? ease(wipes / 0.64) : 1 - ease((wipes - 0.64) / 0.36);
			const off = wipes < 0.64 ? 0 : Math.sin(((wipes - 0.64) / 0.36) * Math.PI) * 0.022;
			const [my, mz] = spun(-0.002 - down * 0.056 - off, 0.178 + down * 0.092 + off, bow);
			toward(ease(wash), my + 0.12 - 0.02 - ARM.shoulder[0], mz + 0.19 - 0.03 - ARM.shoulder[1], bow - 2.2 + down * 0.5, 0.022 - down * 0.04 + off);
			toward(ease(peers * 1.6), -0.07, 0.055, 1.9, -0.014);
			if (hare.plume) {
				// (digging, one paw after the other ; its nut held up to its teeth in both, turned now and then)
				const digs = Math.sin(time * 25 + k * Math.PI);
				toward(ease(graze), -0.115 + Math.max(0, digs) * 0.035, 0.1 + digs * 0.05, 0.5 - digs * 0.5, -0.01);
				const [ny, nz] = spun(-0.082, 0.186, bow);
				toward(ease(nibble), ny + 0.12 - ARM.shoulder[0] + Math.sin(time * 15.5 + seed) * 0.002, nz + 0.19 - ARM.shoulder[1], bow - 0.7 + Math.sin(time * 2.3 + k) * 0.12, -0.02);
			}
			// (no farther than its leg is long, its elbow always back)
			const far = Math.max(0.03, Math.hypot(wy, wz));
			const most = Math.min(far, (LONG + SHORT) * 0.985);
			const stretch = far / most;
			const [ty, tz] = [wy / stretch, wz / stretch];
			const corner = Math.acos(Math.max(-1, Math.min(1, (SHORT * SHORT + most * most - LONG * LONG) / (2 * SHORT * most))));
			const upper = dips(ty, tz) + corner;
			const lower = dips(ty + Math.sin(upper) * SHORT, tz - Math.cos(upper) * SHORT);
			const [arm, fore, hand] = [joints[paw], joints[paw + 1], joints[paw + 2]];
			arm.turn.set(upper - dips(UPPER[0], UPPER[1]), 0, 0);
			fore.turn.set(lower - dips(LOWER[0], LOWER[1]) - arm.turn.x, 0, 0);
			hand.turn.set(dip - arm.turn.x - fore.turn.x, wash * side * -0.25, 0);
			// (out of reach, its shoulder goes with it)
			(arm.shift ??= new Vector3()).set(side * x, wy - ty, wz - tz);
		});
		// (its nose twitches, by fits, the faster as it looks about)
		const fits = 0.45 + 0.55 * Math.max(0, Math.sin(time * 0.9 + seed * 2));
		const twitch = Math.sin(time * (26 + watch * 8) + seed) * fits * (at < 1 ? 0.3 : 1);
		const nose = joints[hare.nose];
		nose.turn.x = twitch * 0.13 + chews * 0.1;
		(nose.shift ??= new Vector3()).set(0, twitch * 0.0032, -Math.abs(twitch) * 0.0018);

		// Its ears : up as it looks about, each turning to its own sound ; left behind by every start, thrown up by every fall
		const speed = dt > 0 ? (leap - hare.high) / dt : 0;
		hare.high = leap;
		beast.ears.forEach((ear, k) => {
			const side = k ? -1 : 1;
			const spring = hare.ears[k];
			const flick = Math.max(0, Math.sin(time * 1.1 + seed + k * 2.1)) ** 24;
			const want = 0.06 + Math.max(watch * 0.98, heed * 0.9) + peers * 0.9 + graze * 0.12 + sits * 0.1 + wash * 0.5 + flick * 0.3 - Math.max(-0.75, Math.min(0.3, speed * 0.09)) + (k ? 0 : scratch * 0.3);
			springs(spring, want, 170, 13, dt);
			const turns = Math.sin(time * (0.8 + k * 0.33) + seed * (k + 1)) ** 3 * watch * 0.6 + toward * heed * 0.28;
			// (a squirrel's : already upright, they hardly move)
			const stirs = hare.plume ? 0.3 : 1;
			joints[ear].turn.set(Math.max(-0.2, Math.min(1.35, spring.at)) * stirs - (1 - stirs) * 0.25, side * (-flick * 0.3 - watch * 0.1) + turns, side * -watch * 0.12);
		});
		const { plume } = hare;
		if (!plume) return void joints[beast.tail].turn.set(-moved(HOP.back) * 0.8 - leap * 0.25 - watch * 0.3, 0, 0);
		joints[hare.nut!].scale.setScalar(Math.max(1e-4, ease(nibble * 1.6 - 0.3)));

		// Its tail : a wave runs down it as it bounds ; stopped, it stands ; sat up, it rises along its back, its end curled
		// out ; jerked, uneasy or by fits ; late in every turn
		const spin = hare.was === null || dt <= 0 ? 0 : Math.max(-7, Math.min(7, turned(hare.was, heading) / dt));
		hare.was = heading;
		const stands = at < 1 ? 0 : Math.max(sits, heed);
		const uneasy = Math.max(heed, Math.max(0, Math.sin(time * 0.8 + seed)) ** 8 * stands);
		let bent = pitch + climbs + joints[hare.rump].turn.x;
		plume.forEach(({ joint, up, aside }, i) => {
			const wave = at < 1 ? Math.sin((at - i * 0.13) * Math.PI * 2) * 0.2 * amp : Math.sin(time * 1.4 + seed - i * 0.8) * 0.05;
			const jerk = Math.max(0, Math.sin(time * 13 - i * 0.7)) * uneasy * 0.34 * (0.5 + i * 0.35);
			const low = PLUME.runs[i] + (PLUME.stands[i] - PLUME.runs[i]) * stands;
			const want = low + (PLUME.sits[i] - low) * Math.min(1, rears * 1.25) + wave + jerk;
			const way = springs(up, want, 210 - i * 36, 17, dt);
			const off = springs(aside, -spin * 0.055 * (1 + i * 0.25) + ((hare.curls ?? 0) * (0.08 + i * 0.13) + Math.sin(time * 0.9 + seed - i * 0.9) * 0.09) * stands, 120 - i * 18, 13, dt);
			joints[joint].turn.set(way - bent, off, 0);
			bent = way;
		});
	}

	/** A hedgehog : its waddle, nose to the ground ; what it does once stopped ; how it rolls up, and comes out again */
	private hog({ kind, x, y, z, size, heading, walks, leap, sits, look, ball, climbs = 0, heed: { much: heed, way: toward } = { much: 0, way: 0 } }: Critter, beast: Bones, dt: number, time: number) {
		const { joints } = this.body;
		const { hog, seed } = beast;
		if (!hog) return;
		const { much, rock } = hog;
		const quick = kind === 'hoglet' ? 1.35 : 1;
		const away = Math.min(1, walks);

		// (stopped, one thing after another, each its own time ; it always sniffs about first, and shakes itself out of a ball)
		if (ball > 0.8) hog.next = 'shake';
		const still = walks < 0.18 && ball < 0.06;
		if (!still) {
			if (ball < 0.06) hog.next ??= 'sniff';
			[hog.does, hog.left] = ['rests', between(0.05, 0.4)];
		} else if ((hog.left -= dt) < 0) {
			const drawn = Math.random();
			hog.does = hog.next ?? (hog.does !== 'rests' ? 'rests' : drawn < 0.46 ? 'root' : drawn < 0.84 ? 'sniff' : drawn < 0.94 ? 'scratch' : 'shake');
			hog.next = null;
			hog.left = { rests: between(0.3, 1.3), root: between(1.8, 4.2), sniff: between(1.3, 2.8), scratch: between(0.9, 1.5), shake: between(0.45, 0.65) }[hog.does] / Math.sqrt(quick);
			if (hog.does === 'scratch') hog.side = Math.random() < 0.5 ? 1 : -1;
		}
		// (something near : its nose up to it)
		if (still && heed > 0.3 && hog.does !== 'shake') [hog.does, hog.left] = ['sniff', between(0.3, 0.8)];
		for (const what of BUSY) much[what] += ((hog.does === what ? 1 : 0) - much[what]) * (1 - Math.exp(-dt * (what === 'shake' ? 14 : still ? 5 : 11)));
		const { root: noses, sniff, scratch, shake } = much;

		// (its haunches follow a turn late, its head goes into it first)
		const spun = hog.was === null || dt <= 0 ? 0 : Math.max(-3, Math.min(3, turned(hog.was, heading) / dt));
		hog.was = heading;
		hog.spin += (spun - hog.spin) * (1 - Math.exp(-dt * 6));
		const { spin } = hog;

		// (rolled up : its head goes under, then its haunches come round to it, then the whole of it tips over, and rocks)
		const [tips, rolls, closed] = beast.rolled;
		const hides = ease((ball - 0.3) / 0.4);
		const coil = ease((ball - 0.16) / 0.68) * closed;
		const over = ease((ball - 0.42) / 0.58);
		if (ball >= 0.8 && hog.ball < 0.8) rock.speed += (rolls < 0 ? -1 : 1) * between(1.6, 2.4);
		hog.ball = ball;
		for (let n = 0; n < 2; n++) {
			rock.speed += (-rock.at * 58 - rock.speed * 4.2) * (dt / 2);
			rock.at += rock.speed * (dt / 2);
		}

		beast.phase += dt * 12 * quick * walks;
		const { phase } = beast;
		const waddle = Math.sin(phase) * away;
		const bounce = Math.sin(phase * 2 + 0.7) * away;
		// (asleep in its ball, or nearly : it breathes slower, deeper, and draws itself tighter now and then)
		const breath = Math.sin(time * (2.7 - over * 1.2) * quick + seed);
		const tight = Math.max(0, Math.sin(time * 0.9 + seed)) ** 10 * over;
		const push = Math.max(0, Math.sin(time * 3.3 * quick + seed)) ** 2 * noses;
		const itch = Math.sin(time * 47 + seed) * scratch;
		const shiver = Math.sin(time * 43 + seed) * shake;

		const root = joints[beast.root];
		const ahead = push * 0.022 * size;
		(root.shift ??= new Vector3()).set(
			x + Math.sin(heading) * ahead,
			y + (0.19 - DEEP - sits * 0.03 * (1 - Math.max(noses, sniff, scratch) * 0.7) + bounce * 0.009 + breath * 0.002 - coil * 0.015 + leap * 0.2) * size,
			z + Math.cos(heading) * ahead
		);
		const puff = 1 + breath * (0.007 + over * 0.007) - tight * 0.025;
		root.scale.set(size * puff * (1 + coil * 0.02 + shake * 0.02), size * puff * (1 + coil * 0.1), size * puff * (1 - coil * 0.13 + push * 0.02));
		root.turn.set(
			climbs + bounce * 0.022 - sniff * 0.07 + noses * 0.05 + coil * tips + rock.at * 0.35,
			heading + waddle * 0.055 + over * rolls * 0.8 + shiver * 0.03,
			waddle * 0.075 - spin * 0.035 + over * rolls + rock.at + scratch * hog.side * 0.17 + itch * 0.018 + shiver * 0.1
		);
		const late = Math.max(-0.42, Math.min(0.42, spin * 0.2));
		const haunch = joints[hog.rump];
		haunch.turn.set(-coil * 0.82 - bounce * 0.025 - sniff * 0.05 + push * 0.05, (-waddle * 0.15 - late) * (1 - coil) + scratch * hog.side * -0.3, -waddle * 0.09 + itch * 0.03 - shiver * 0.15);
		(haunch.shift ??= new Vector3()).set(0, -coil * 0.02, coil * 0.03);

		// Its head : low as it goes, from side to side, always after some smell ; up, then this way and that, in the wind
		const looks = look * (1 - away * 0.8) * (1 - noses * 0.5);
		beast.gaze += (looks + (toward * 1.15 - looks) * heed - beast.gaze) * (1 - Math.exp(-dt * (2.6 + sniff * 3)));
		const peeps = Math.exp(-(((ball - PEEKS) / 0.12) ** 2));
		const sweeps = Math.sin(time * 2.1 * quick + seed) * 0.2 * away + Math.sin(time * 1.5 * quick + seed) * 0.34 * noses + Math.sin(time * 1.9 + seed) * 0.24 * peeps;
		const fits = Math.max(0, Math.sin(time * 1.7 * quick + seed * 3) + 0.35) * (0.25 + sniff + noses * 0.6 + peeps + away * 0.3);
		const twitch = Math.sin(time * 27 + seed) * Math.min(1, fits);
		const head = joints[beast.head];
		head.turn.set(
			away * 0.13 + noses * 0.3 + push * 0.2 - sniff * (0.3 + Math.sin(time * 2.3 + seed) * 0.1) - bounce * 0.045 + twitch * 0.018 + hides * 1.02 - peeps * 0.16,
			(beast.gaze * (0.4 + sniff * 0.35) + sweeps + spin * 0.17) * (1 - coil) - waddle * 0.06 - scratch * hog.side * 0.42 - shiver * 0.06,
			beast.gaze * -0.1 + shiver * 0.16 + scratch * hog.side * 0.15
		);
		head.scale.setScalar(1 - hides * 0.5);
		(head.shift ??= new Vector3()).set(0, -noses * 0.02 - hides * 0.05, push * 0.02 - hides * 0.165);
		const nose = joints[hog.nose];
		nose.turn.set(twitch * 0.13 - sniff * 0.1, Math.sin(time * 5.3 * quick + seed) * 0.1 * Math.min(1, fits), 0);
		beast.paws.forEach((paw, k) => {
			const scratches = scratch * (k === (hog.side > 0 ? 3 : 2) ? 1 : 0);
			joints[paw].scale.setScalar(1 - coil * 0.9);
			joints[paw].turn.set(Math.sin(phase + (k % 3 ? Math.PI : 0)) * 0.6 * away - scratches * (0.9 + itch * 0.5) + (k < 2 ? noses * Math.sin(time * 9 + seed + k * Math.PI) * 0.35 : 0), 0, 0);
		});
	}

	/** Heard as they move, each sound on its own gesture ; never one out of sight */
	private tell({ kind, x, y, z, size, leap, ball }: Critter, i: number, camera: PerspectiveCamera) {
		const { hare, hog, phase } = this.all[i];
		const was = this.before[i];
		const now = { aloft: leap > 0.05, y, ball, does: (hare ?? hog)?.does ?? 'rests', step: Math.floor(phase / (Math.PI * 2)) };
		this.before[i] = now;
		if (!was || size < 0.01) return;
		_p.set(x, y, z).project(camera);
		if (Math.abs(_p.x) > 1 || Math.abs(_p.y) > 1) return;
		const across = (_p.x * 0.5 + 0.5) * innerWidth;
		// (up out of its burrow, or down in it)
		if (was.y > -1 && was.y < GRASS * 0.5 !== y < GRASS * 0.5) cue('grass', across);
		if (y < GRASS * 0.5) return;
		const begins = (what: string) => now.does === what && was.does !== what;
		if (hare) {
			// (a squirrel's bounds, so quick, so light : one in three)
			if (was.aloft && !now.aloft && (!hare.plume || ++this.all[i].phase % 3 === 1)) cue('hop', across);
			if (begins('graze') || begins('nibble')) cue('graze', across);
			return;
		}
		if (was.ball < 0.1 && ball >= 0.1 && kind === 'hedgehog') cue('curl', across);
		if (begins('sniff') || begins('root')) cue(kind === 'hoglet' ? 'snuffle' : 'sniff', across);
		if (begins('shake') && kind === 'hedgehog') cue('bristle', across);
		// (now and then as it trots, never at each step : so many small sounds crackle)
		if (now.step !== was.step && now.step % 5 === 0 && kind === 'hedgehog' && ball < 0.06) cue('step', across);
	}

	public stand(party: Critter[], dt: number, time: number, camera: PerspectiveCamera) {
		party.forEach((critter, i) => {
			const { x, y, z, size, heading, leap, ball } = critter;
			const beast = this.all[i];
			if (beast.hare) {
				this.hare(critter, beast, dt, time);
				this.under?.at.setXYZW(i, x, Math.max(0, leap * 0.2 * size + y - GRASS), z, shaded(critter));
				this.under?.way.setX(i, heading);
				return;
			}
			this.hog(critter, beast, dt, time);
			const round = ease(ball) * beast.rolled[2];
			this.under?.at.setXYZW(i, x, Math.max(0, leap * 0.2 * size + y - GRASS), z, shaded(critter) * (1 - round * 0.18));
			this.under?.way.setX(i, heading);
		});
		party.forEach(({ leap, ball }, i) => {
			const { hat, seed } = this.all[i];
			// (rolled up, it goes under with its head)
			if (hat) wearHat(this.body, hat, 1 - ease((ball - 0.25) / 0.35), Math.sin(time * 1.1 + seed) * 0.05 - leap * 0.4, Math.sin(time * 0.9 + seed) * 0.08);
		});
		party.forEach((critter, i) => this.tell(critter, i, camera));
		passing(party.map(parting));
		if (this.under) this.under.at.needsUpdate = this.under.way.needsUpdate = true;
		// (only those out are drawn, from the first of them to the last)
		const out = party.map(({ size }) => size > 1e-3);
		const [from, to] = [this.spans[Math.max(0, out.indexOf(true))], this.spans[out.lastIndexOf(true) + 1]];
		this.body.under.geometry.setDrawRange(from, to - from);
		this.body.pose(_still);
		this.body.show(true);
	}

	public dispose() {
		passing([]);
		this.under?.mesh.geometry.dispose();
		(this.under?.mesh.material as NodeMaterial | undefined)?.dispose();
		this.body.dispose();
	}
}
