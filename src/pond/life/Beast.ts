import {
	Discard,
	Fn,
	If,
	attribute,
	cross,
	float,
	int,
	mix,
	normalize,
	smoothstep,
	uniformArray,
	varying,
	vec3,
	vec4
} from 'three/tsl';
import {
	BufferAttribute,
	BufferGeometry,
	DoubleSide,
	Euler,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	InterpolationSamplingMode,
	InterpolationSamplingType,
	Matrix4,
	Mesh,
	NodeMaterial,
	Quaternion,
	Vector3,
	ZeroFactor
} from 'three/webgpu';

import type { Float, Vec2, Vec3, Vec4 } from '../../garden/shared';
import { casterMaterial } from '../Shadows';
import type { PondMaps } from '../water';
import { type Fur, hairLight, locks } from './fur';
import { embossed, overWater, underWater, veiled } from './light';

type Point = [number, number, number];
export type Tint = [r: number, g: number, b: number, mark?: number];
/** How a scene lights a coat that faces `n` */
export type Light = (coat: Vec3, n: Vec3) => Vec4;

const _t = new Matrix4();
const _back = new Matrix4();
const _chain = new Matrix4();
const _held4 = new Matrix4();
const _q = new Quaternion();
const _aim = new Quaternion();
const _held = new Quaternion();
const _size = new Vector3();
const _v = new Vector3();
const _side = new Vector3();
const _up = new Vector3();
const _way = new Vector3();

const smooth = (from: number, to: number, x: number) => {
	const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
	return t * t * (3 - 2 * t);
};
const bell = (x: number, at: number, wide: number) => Math.exp(-(((x - at) / wide) ** 2));

/** A feather's half width along it (0..1) : a broad vane, round at its end ; a wisp of down */
const VANE_SHAPE = [[0, 0.5], [0.35, 0.95], [0.68, 1], [0.88, 0.72], [0.975, 0.34], [1, 0.06]] as const;
const DOWN_SHAPE = [[0, 0.9], [1, 0.03]] as const;
/** A fine one among thousands : hardly told from its neighbours, half the triangles */
const FINE_SHAPE = [[0, 0.55], [0.5, 1], [0.86, 0.72], [1, 0.08]] as const;

/** One section along a limb or a body : where, its half width, how far up and down, and the bone it follows (between two : both) */
export type Section = { at: Point; wide: number; up: number; down?: number; bone: number };

/**
 * `slid` : how far it has slid along its parent (a neck drawn into its shoulders) ; `shift` : where it stands, moved from
 * there (each of several bodies in one mesh)
 */
type Joint = { parent: number; at: Vector3; turn: Euler; scale: Vector3; slid: number; shift?: Vector3; world: Matrix4 };

/**
 * A creature's body, modelled in its own lengths (x its right, y up, z ahead), in one mesh moved by a few bones. Built
 * from lofted sections, webs and balls, each point following one bone or two.
 */
export class Beast {
	public readonly joints: Joint[] = [];
	private readonly position: number[] = [];
	private readonly normal: number[] = [];
	private readonly tint: number[] = [];
	private readonly follow: number[] = [];
	/** Where each point lies in its coat : around (in locks), along, how many locks go round */
	private readonly coat: number[] = [];
	private readonly index: number[] = [];
	private readonly skins: Matrix4[] = [];
	private feathered = false;
	/** Under the water's face, above it : the same body, each drawn in its own scene */
	public under!: Mesh;
	public over: Mesh | null = null;
	/** Its hair over each (none : a bare skin) ; it casts no shadow of its own */
	public underCoat: Mesh | null = null;
	public overCoat: Mesh | null = null;
	public caster: NodeMaterial | null = null;

	/** How far its triangles go, so far (each of several bodies in one mesh : drawn alone) */
	public get reach() {
		return this.index.length;
	}

	public joint(parent: number, at: Point) {
		this.joints.push({
			parent,
			at: new Vector3(...at),
			turn: new Euler(0, 0, 0, 'YXZ'),
			scale: new Vector3(1, 1, 1),
			slid: 0,
			world: new Matrix4()
		});
		return this.joints.length - 1;
	}

	private point(p: Vector3, n: Vector3, tint: Tint, bone: number, coat: Point = [0, 0, 1]) {
		this.coat.push(...coat);
		this.position.push(p.x, p.y, p.z);
		this.normal.push(n.x, n.y, n.z);
		this.tint.push(tint[0], tint[1], tint[2], tint[3] ?? 0);
		const first = Math.floor(bone);
		this.follow.push(first, Math.min(first + 1, this.joints.length - 1), bone - first);
		return this.position.length / 3 - 1;
	}

	/**
	 * A body through its sections, smoothly : `colour` by how far along (0..1) and around (0 its right, a quarter its back) ;
	 * `carve` swells or hollows it there (1 : as its sections say) ; `hair`, how many locks go round it
	 */
	public loft(
		sections: Section[],
		rings: number,
		around: number,
		colour: (t: number, angle: number) => Tint,
		carve?: (t: number, angle: number) => number,
		hair = 1
	) {
		const read = (list: number[], t: number) => {
			const x = t * (list.length - 1);
			const i = Math.min(Math.floor(x), list.length - 2);
			const f = x - i;
			const [p0, p1, p2, p3] = [
				list[Math.max(i - 1, 0)],
				list[i],
				list[i + 1],
				list[Math.min(i + 2, list.length - 1)]
			];
			return (
				0.5 *
				(2 * p1 +
					(p2 - p0) * f +
					(2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f +
					(3 * p1 - p0 - 3 * p2 + p3) * f * f * f)
			);
		};
		const of = (key: (section: Section) => number) => sections.map(key);
		const [xs, ys, zs] = [0, 1, 2].map((axis) => of((section) => section.at[axis]));
		const wide = of((section) => section.wide);
		const up = of((section) => section.up);
		const down = of((section) => section.down ?? section.up);
		const centre = (t: number, out: Vector3) => out.set(read(xs, t), read(ys, t), read(zs, t));
		const start = this.position.length / 3;
		const points: Vector3[] = [];
		for (let i = 0; i <= rings; i++) {
			const t = i / rings;
			centre(Math.min(1, t + 0.01), _way)
				.sub(centre(Math.max(0, t - 0.01), _v))
				.normalize();
			_side.set(0, 1, 0).cross(_way).normalize();
			_up.crossVectors(_way, _side);
			for (let j = 0; j <= around; j++) {
				const a = (j / around) * Math.PI * 2;
				const high = Math.sin(a) > 0 ? read(up, t) : read(down, t);
				const swell = carve?.(t, a) ?? 1;
				points.push(
					centre(t, new Vector3())
						.addScaledVector(_side, Math.cos(a) * swell * Math.max(0.0005, read(wide, t)))
						.addScaledVector(_up, Math.sin(a) * swell * Math.max(0.0005, high))
				);
			}
		}
		const row = around + 1;
		for (let i = 0; i <= rings; i++) {
			const t = i / rings;
			const x = t * (sections.length - 1);
			const k = Math.min(Math.floor(x), sections.length - 2);
			const bone = sections[k].bone + (sections[k + 1].bone - sections[k].bone) * (x - k);
			for (let j = 0; j <= around; j++) {
				const a = points[Math.min(i + 1, rings) * row + j].clone().sub(points[Math.max(i - 1, 0) * row + j]);
				const b = points[i * row + ((j + 1) % around)]
					.clone()
					.sub(points[i * row + ((j - 1 + around) % around)]);
				const n = b.cross(a).normalize();
				// (outward, whichever way the body runs)
				if (n.dot(points[i * row + j].clone().sub(centre(t, _v))) < 0) n.negate();
				this.point(points[i * row + j], n, colour(t, (j / around) * Math.PI * 2), bone, [
					(j / around) * hair,
					-points[i * row + j].z,
					hair
				]);
			}
		}
		for (let i = 0; i < rings; i++)
			for (let j = 0; j < around; j++) {
				const k = start + i * row + j;
				this.index.push(k, k + row, k + 1, k + 1, k + row, k + row + 1);
			}
		/** Where a point of it lies, which way it faces, the bone it follows : by how far along (0..1) and around (0..1) */
		return (t: number, turn: number, p: Vector3, n: Vector3) => {
			const [x, y] = [Math.max(0, Math.min(1, t)) * rings, (turn - Math.floor(turn)) * around];
			const [i, j] = [Math.min(Math.floor(x), rings - 1), Math.min(Math.floor(y), around - 1)];
			const [f, g] = [x - i, y - j];
			p.set(0, 0, 0);
			n.set(0, 0, 0);
			for (const [k, share] of [
				[start + i * row + j, (1 - f) * (1 - g)],
				[start + (i + 1) * row + j, f * (1 - g)],
				[start + i * row + j + 1, (1 - f) * g],
				[start + (i + 1) * row + j + 1, f * g]
			]) {
				for (const [out, from] of [[p, this.position], [n, this.normal]] as const) {
					out.x += from[k * 3] * share;
					out.y += from[k * 3 + 1] * share;
					out.z += from[k * 3 + 2] * share;
				}
			}
			n.normalize();
			const k = (start + i * row) * 3;
			return this.follow[k] + this.follow[k + 2];
		};
	}

	/**
	 * A feather, its quill at `p` on a skin facing `n`, laid toward `way` : a blade `long` by `wide`, rounded across,
	 * lifting off by `lift` (a share of its length) toward its tip ; `pointed` : it narrows to a tuft of down ; `round` :
	 * how rounded the light finds it. Its
	 * skin is told how far across it a point lies (-1..1), how far along (0..1), and which it is (2..3)
	 */
	public feather(
		p: Vector3,
		n: Vector3,
		way: Vector3,
		{ long, wide, lift, pointed = false, fine = false, round = pointed ? 0.35 : 0.2 }: { long: number; wide: number; lift: number; pointed?: boolean; fine?: boolean; round?: number },
		bone: number,
		tint: Tint
	) {
		this.feathered = true;
		const start = this.position.length / 3;
		const along = _way.copy(way).addScaledVector(n, -way.dot(n)).normalize();
		const side = _side.crossVectors(n, along);
		const own = 2 + Math.random() * 0.98;
		const shape = pointed ? DOWN_SHAPE : fine ? FINE_SHAPE : VANE_SHAPE;
		for (const [t, half] of shape)
			for (const x of [-1, 0, 1]) {
				// (its middle stands a little over its edges ; it leaves the skin, then bends back toward it)
				const high = lift * long * (t * 1.5 - t * t * 0.62) + (x ? 0 : wide * 0.09 * half) + 0.0012;
				_v.copy(p).addScaledVector(along, t * long).addScaledVector(side, x * half * wide).addScaledVector(n, high);
				_up.copy(n).addScaledVector(side, x * round).addScaledVector(along, pointed ? 0.2 : 0).normalize();
				this.point(_v, _up, tint, bone, [x, t, own]);
			}
		for (let i = 0; i < shape.length - 1; i++)
			for (let j = 0; j < 2; j++) {
				const k = start + i * 3 + j;
				this.index.push(k, k + 3, k + 1, k + 1, k + 3, k + 4);
			}
	}

	/** A ball ; `cap`, only what of it faces that way (a lid) */
	public ball(
		at: Point,
		radius: number | Point,
		bone: number,
		colour: (n: Vector3) => Tint,
		detail = 8,
		cap?: Vector3
	) {
		const size = typeof radius === 'number' ? [radius, radius, radius] : radius;
		const start = this.position.length / 3;
		for (let i = 0; i <= detail; i++)
			for (let j = 0; j <= detail * 2; j++) {
				const lat = (i / detail - 0.5) * Math.PI;
				const lon = (j / detail) * Math.PI;
				const n = new Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
				this.point(
					new Vector3(at[0] + n.x * size[0], at[1] + n.y * size[1], at[2] + n.z * size[2]),
					n,
					colour(n),
					bone
				);
			}
		const row = detail * 2 + 1;
		for (let i = 0; i < detail; i++)
			for (let j = 0; j < detail * 2; j++) {
				const k = start + i * row + j;
				if (
					cap &&
					cap.dot(
						_v.set(
							Math.cos(((i + 0.5) / detail - 0.5) * Math.PI) * Math.cos(((j + 0.5) / detail) * Math.PI),
							Math.sin(((i + 0.5) / detail - 0.5) * Math.PI),
							Math.cos(((i + 0.5) / detail - 0.5) * Math.PI) * Math.sin(((j + 0.5) / detail) * Math.PI)
						)
					) < -0.04
				)
					continue;
				this.index.push(k, k + row, k + 1, k + 1, k + row, k + row + 1);
			}
	}

	/** A foot : its toes spread from `at`, pointing back (as the limbs are modelled), a web between them (`web` 0..1) */
	public foot(at: Point, long: number, spread: number, toes: number, web: number, bone: number, colour: Tint) {
		const start = this.position.length / 3;
		const up = new Vector3(0, 1, 0);
		this.point(new Vector3(...at), up, colour, bone);
		const steps = (toes - 1) * 6;
		for (let i = 0; i <= steps; i++) {
			const a = (i / steps - 0.5) * spread;
			const between = Math.abs(Math.sin((i / steps) * (toes - 1) * Math.PI)) ** 0.7;
			// (the middle toes the longest)
			const reach = long * (1 - 0.22 * Math.abs(i / steps - 0.5) * 2) * (1 - (1 - web) * between);
			const dark = 1 - 0.25 * between;
			this.point(
				new Vector3(at[0] + Math.sin(a) * reach, at[1] - 0.004, at[2] - Math.cos(a) * reach),
				up,
				[colour[0] * dark, colour[1] * dark, colour[2] * dark, colour[3]],
				bone
			);
			if (i) this.index.push(start, start + i, start + i + 1);
		}
	}

	/**
	 * A foot with its toes apart : each a thin finger, knuckled, its tip a small round pad, the web hung between them
	 * (`web`, how far down the toes it reaches, 0..1) ; `fan` : where each points (rad) and how long it is
	 */
	public toes(
		at: Point,
		fan: [angle: number, long: number][],
		thick: number,
		web: number,
		bone: number,
		colour: Tint,
		skin: Tint
	) {
		const tips = fan.map(([angle, long]) => ({ x: Math.sin(angle), z: -Math.cos(angle), long }));
		for (const { x, z, long } of tips) {
			const along = (k: number): Point => [at[0] + x * long * k, at[1] - 0.2 * thick * k, at[2] + z * long * k];
			const shape: [number, number][] = [
				[0, 1.25],
				[0.28, 0.85],
				[0.42, 0.98],
				[0.62, 0.66],
				[0.72, 0.76],
				[0.84, 0.5],
				[0.93, 0.58],
				[0.975, 0.4],
				[1, 0.02]
			];
			this.loft(
				shape.map(([k, r]) => ({ at: along(k), wide: thick * r, up: thick * r * 0.85, bone })),
				24,
				9,
				() => colour
			);
		}
		if (web <= 0) return;
		const up = new Vector3(0, 1, 0);
		const start = this.position.length / 3;
		this.point(new Vector3(at[0], at[1], at[2]), up, skin, bone);
		let count = 0;
		for (let k = 0; k < tips.length - 1; k++)
			for (let i = 0; i <= 8; i++) {
				const f = i / 8;
				const angle = fan[k][0] + (fan[k + 1][0] - fan[k][0]) * f;
				// (its edge hangs in a curve from toe to toe)
				const reach =
					(tips[k].long + (tips[k + 1].long - tips[k].long) * f) * web * (1 - 0.34 * Math.sin(f * Math.PI));
				const dim = 1 - 0.3 * Math.sin(f * Math.PI);
				this.point(
					new Vector3(at[0] + Math.sin(angle) * reach, at[1] - thick * 0.1, at[2] - Math.cos(angle) * reach),
					up,
					[skin[0] * dim, skin[1] * dim, skin[2] * dim, skin[3]],
					bone
				);
				count++;
				if (count > 1) this.index.push(start, start + count - 1, start + count);
			}
	}

	/**
	 * A paw in one skin, from the wrist (`at`, `wrist` its half width) back : a fleshy palm, short round toes swelling out
	 * of it, the web stretched between them as far as `web` (0..1 of their length), its edge hollowed by `dip`. `fan` : where
	 * each toe points (rad) and how long it is ; `toe`, its half width ; `thick`, the palm's half height ; `bow`, how much it
	 * curves down to its tips
	 */
	public paw(
		at: Point,
		fan: [angle: number, long: number][],
		{ wrist, toe, thick, web, dip, bow }: Record<'wrist' | 'toe' | 'thick' | 'web' | 'dip' | 'bow', number>,
		bone: number,
		colour: (out: number, onToe: number, top: boolean) => Tint
	) {
		const rings = 12;
		// (across it : each toe finely, so its tip is round, the web between two more loosely)
		const across: number[] = [];
		fan.forEach(([angle, long], k) => {
			const half = toe / long;
			for (let i = -4; i <= 4; i++) across.push(angle + Math.sin((i / 4) * (Math.PI / 2)) * half);
			const next = fan[k + 1];
			if (!next) return;
			const [a, b] = [angle + half, next[0] - toe / next[1]];
			for (let i = 1; i < 4; i++) across.push(a + ((b - a) * i) / 4);
		});
		const [first, final] = [across[0], across[across.length - 1]];
		const point = (i: number, j: number, top: boolean) => {
			const angle = across[j];
			const u = (angle - first) / (final - first);
			let k = fan.findIndex(([next]) => next > angle);
			k = k < 0 ? fan.length - 2 : Math.max(0, k - 1);
			const f = Math.max(0, Math.min(1, (angle - fan[k][0]) / (fan[k + 1][0] - fan[k][0])));
			const [from, to] = [fan[k], fan[k + 1]];
			const webbed = (from[1] + (to[1] - from[1]) * f) * web * (1 - dip * Math.sin(f * Math.PI));
			const [own, long] = f < 0.5 ? from : to;
			const side = Math.min(1, Math.abs(angle - own) / (toe / long));
			const reach = side < 1 ? Math.max(webbed, long - toe + toe * Math.sqrt(1 - side * side)) : webbed;
			const t = i / rings;
			const far = reach * t;
			// (how high it stands : the palm's dome, sinking to the web ; each toe a ridge, its two knuckles, its tip a pad)
			const apart = Math.min(1, (Math.abs(angle - own) * far) / toe);
			const ridge = Math.sqrt(1 - apart * apart);
			const out = far / long;
			const palm = thick * (1 - smooth(0.12, 0.62, out)) * (0.55 + 0.45 * Math.sin(Math.PI * Math.max(0.12, Math.min(0.88, u))));
			const knuckle = 0.82 + 0.12 * bell(out, 0.5, 0.09) + 0.1 * bell(out, 0.74, 0.08) + 0.12 * bell(out, 0.93, 0.07);
			const finger = toe * 0.86 * knuckle * ridge * smooth(0.18, 0.5, out);
			const edge = Math.sqrt(Math.max(0, 1 - Math.max(0, (t - 0.86) / 0.14) ** 2));
			const high = (Math.hypot(palm, finger) + toe * 0.12) * edge;
			const start = (u * 2 - 1) * wrist;
			const root = 1 - smooth(0, 0.6, out);
			return {
				at: new Vector3(
					at[0] + start * root + Math.sin(angle) * far,
					at[1] + (top ? high : -high * 0.72) - bow * out * out,
					at[2] - Math.cos(angle) * far
				),
				tint: colour(out, ridge * smooth(0.3, 0.6, out), top),
				u
			};
		};
		const row = across.length;
		for (const top of [true, false]) {
			const start = this.position.length / 3;
			const points = Array.from({ length: (rings + 1) * row }, (_, n) => point(Math.floor(n / row), n % row, top));
			const facing = points.map(() => new Vector3());
			const faces: [number, number, number][] = [];
			for (let i = 0; i < rings; i++)
				for (let j = 0; j < row - 1; j++) {
					const n = i * row + j;
					faces.push([n, n + row, n + 1], [n + 1, n + row, n + row + 1]);
				}
			for (const [a, b, c] of faces) {
				const n = points[b].at.clone().sub(points[a].at).cross(points[c].at.clone().sub(points[a].at));
				if (n.y < 0 === top) n.negate();
				for (const each of [a, b, c]) facing[each].add(n);
				this.index.push(start + a, start + b, start + c);
			}
			points.forEach(({ at: p, tint, u }, n) => {
				if (facing[n].lengthSq() < 1e-20) facing[n].set(0, top ? 1 : -1, 0);
				this.point(p, facing[n].normalize(), tint, bone, [u * 9, -p.z, 18]);
			});
		}
	}

	/** A whisker, a claw : a thin blade from one point to another, narrowing to nothing */
	public hair(from: Point, to: Point, wide: number, bone: number, colour: Tint) {
		const start = this.position.length / 3;
		const up = new Vector3(0, 1, 0);
		const way = new Vector3(to[0] - from[0], 0, to[2] - from[2]).normalize();
		this.point(new Vector3(from[0] - way.z * wide, from[1], from[2] + way.x * wide), up, colour, bone);
		this.point(new Vector3(from[0] + way.z * wide, from[1], from[2] - way.x * wide), up, colour, bone);
		this.point(new Vector3(...to), up, colour, bone);
		this.index.push(start, start + 1, start + 2);
	}

	/**
	 * A muscled limb from `at`, modelled straight back (-z), each segment on its own bone : its thickness at its start, at
	 * the swell of its muscle (a third down), at its end ; a round joint between two, whole however far it folds
	 */
	public muscled(
		parent: number,
		at: Point,
		segments: { long: number; wide: [number, number, number]; flat?: number }[],
		colour: (t: number, angle: number) => Tint,
		hair = 1,
		[rings, around] = [36, 16]
	) {
		const bones: number[] = [];
		let z = at[2];
		segments.forEach(({ long, wide, flat = 0.88 }, i) => {
			const bone = this.joint(i ? bones[i - 1] : parent, [at[0], at[1], z]);
			bones.push(bone);
			const section = (k: number, r: number): Section => ({
				at: [at[0], at[1], z - long * k],
				wide: r,
				up: r * flat,
				bone
			});
			const part = (t: number, a: number) => colour((i + t) / segments.length, a);
			// (closed at both ends by half a ball round its joint : bent double, its knee stays round and whole)
			const [first, , last] = wide;
			const cap = (end: 0 | 1, out: number, r: number) =>
				section(end ? 1 + (last * out) / long : (-first * out) / long, (end ? last : first) * r);
			this.loft(
				[
					cap(0, 1, 0.02),
					cap(0, 0.92, 0.4),
					cap(0, 0.66, 0.75),
					cap(0, 0.3, 0.95),
					section(0.06, first),
					section(0.2, (first + wide[1]) * 0.51),
					section(0.4, wide[1]),
					section(0.66, (wide[1] + last) * 0.5),
					section(0.92, last),
					cap(1, 0.3, 0.95),
					cap(1, 0.66, 0.75),
					cap(1, 0.92, 0.4),
					cap(1, 1, 0.02)
				],
				rings,
				around,
				part,
				undefined,
				hair
			);
			z -= long;
		});
		return bones;
	}

	/**
	 * A limb from `at`, modelled straight back (-z) : its segments, each on its own bone turned by `pose`, a foot at its
	 * end. Returns its bones
	 */
	public limb(
		parent: number,
		at: Point,
		segments: number[],
		wide: number[],
		colour: (t: number, angle: number) => Tint,
		foot?: { long: number; spread: number; toes: number; web: number; colour: Tint }
	) {
		const bones: number[] = [];
		const sections: Section[] = [];
		let z = at[2];
		segments.forEach((length, i) => {
			const bone = this.joint(i ? bones[i - 1] : parent, [at[0], at[1], z]);
			bones.push(bone);
			const half = (wide[i] + wide[i + 1]) / 2;
			if (!i)
				sections.push({ at: [at[0], at[1], z + wide[0] * 0.6], wide: wide[0] * 0.5, up: wide[0] * 0.5, bone });
			sections.push({ at: [at[0], at[1], z - length * 0.12], wide: wide[i], up: wide[i] * 0.85, bone });
			sections.push({ at: [at[0], at[1], z - length * 0.5], wide: half * 1.12, up: half, bone });
			z -= length;
		});
		const last = bones[bones.length - 1];
		sections.push({
			at: [at[0], at[1], z],
			wide: wide[wide.length - 1],
			up: wide[wide.length - 1] * 0.8,
			bone: last
		});
		this.loft(sections, segments.length * 6, 8, colour);
		if (foot)
			this.foot(
				[at[0], at[1], z + foot.long * 0.08],
				foot.long,
				foot.spread,
				foot.toes,
				foot.web,
				last,
				foot.colour
			);
		return bones;
	}

	/**
	 * Its meshes, once modelled : `skin` paints it (its point at rest, its tint and its mark), and carves it (how high it
	 * stands there, 0..1 ; else what is dark lies lower) ; `above` : part of it may
	 * come out of the water
	 */
	public build(
		maps: PondMaps,
		name: string,
		skin: (rest: Vec3, tint: Vec4, coat: Vec3) => Vec3 | [coat: Vec3, height: Float, shine?: Float],
		sheen: number,
		above: boolean,
		relief = 0.0012,
		fur?: Fur
	) {
		const raised = (coat: Vec3, height = coat.dot(vec3(0.4, 0.5, 0.1)) as Float) =>
			embossed(normalize(vNormal) as Vec3, height.mul(relief) as Float);
		const geometry = new BufferGeometry();
		geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
		geometry.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3));
		geometry.setAttribute('beastTint', new BufferAttribute(new Float32Array(this.tint), 4));
		geometry.setAttribute('beastBones', new BufferAttribute(new Float32Array(this.follow), 3));
		const coated = fur !== undefined || this.feathered;
		if (coated) geometry.setAttribute('beastCoat', new BufferAttribute(new Float32Array(this.coat), 3));
		geometry.setIndex(this.index);
		// (its hair's shells apart, over its skin, and only where it has any : its claws, its whiskers and its eyes drawn again
		// in each of fourteen, they were 325 000 triangles, three times a frame)
		const coats = fur ? new InstancedBufferGeometry() : null;
		if (fur && coats) {
			geometry.setAttribute('beastShell', new BufferAttribute(new Float32Array(this.position.length / 3), 1));
			for (const name of Object.keys(geometry.attributes))
				if (name !== 'beastShell') coats.setAttribute(name, geometry.attributes[name]);
			const shells = Float32Array.from({ length: fur.layers - 1 }, (_, i) => i + 1);
			coats.setAttribute('beastShell', new InstancedBufferAttribute(shells, 1));
			coats.instanceCount = shells.length;
			const furred: number[] = [];
			for (let i = 0; i < this.index.length; i += 3) {
				const corners = this.index.slice(i, i + 3);
				// (down too short to stand out of the skin : matt, but no shell of its own)
				if (corners.some((k) => this.tint[k * 4 + 3] > 0.06)) furred.push(...corners);
			}
			coats.setIndex(furred);
		}
		this.joints.forEach(() => this.skins.push(new Matrix4()));
		const bones = uniformArray(this.skins, 'mat4');
		const follow = attribute('beastBones', 'vec3') as Vec3;
		const bare = attribute('position', 'vec3') as Vec3;
		const own = attribute('normal', 'vec3') as Vec3;
		// (its hair stands out of it, and lies back toward its tail ; each shell a little farther along)
		const shell = (fur ? (attribute('beastShell', 'float') as Float).div(fur.layers - 1) : float(0)) as Float;
		const hairy = (fur ? (attribute('beastTint', 'vec4') as Vec4).w.mul(fur.long) : float(0)) as Float;
		const rest = (
			fur
				? bare
						.add(own.mul(shell.mul(hairy).mul(0.62)))
						.add(vec3(0, 0, -1).mul(shell.mul(shell).mul(hairy).mul(1.7)))
				: bare
		) as Vec3;
		const first = bones.element(int(follow.x.add(0.5))) as unknown as { mul: (v: unknown) => Vec4 };
		const second = bones.element(int(follow.y.add(0.5))) as unknown as { mul: (v: unknown) => Vec4 };
		const placed = mix(first.mul(vec4(rest, 1)), second.mul(vec4(rest, 1)), follow.z).xyz as Vec3;
		const turned = mix(first.mul(vec4(own, 0)), second.mul(vec4(own, 0)), follow.z).xyz as Vec3;
		const vNormal = varying(turned);
		const vRest = varying(rest);
		const vTint = varying(attribute('beastTint', 'vec4') as Vec4);
		const vHigh = varying(placed.y) as Float;
		const vShell = varying(shell) as Float;
		const vCoat = varying((coated ? attribute('beastCoat', 'vec3') : vec3(0)) as Vec3) as Vec3;
		const vBack = varying(
			mix(first.mul(vec4(0, 0, -1, 0)), second.mul(vec4(0, 0, -1, 0)), follow.z).xyz as Vec3
		) as Vec3;
		/** Its skin here, lit by which normal, how much it shines ; its hair cut out of the shells */
		const surface = () => {
			const painted = skin(vRest, vTint, vCoat);
			const [own, height, shines] = Array.isArray(painted) ? painted : [painted];
			const coat = own.toVar() as Vec3;
			if (!fur) return { coat, n: raised(coat, height), shine: float(sheen).mul(shines ?? 1) as Float };
			const { height: lock, across } = locks(
				vec3(vCoat.x, vCoat.y.mul(fur.rows), 0).xy as Vec2,
				vCoat.z.add(0.5).floor() as Float
			);
			const furred = vTint.w.greaterThan(0.02);
			If(vShell.greaterThan(0.01).and(furred.not().or(lock.lessThan(vShell))), () => {
				Discard();
			});
			// (dark at its roots, where no light comes, its tips the brighter ; each lock round, the next in its shade)
			const back = normalize(vBack) as Vec3;
			const n = normalize(vNormal) as Vec3;
			const beside = normalize(cross(n, back));
			const round = normalize(n.add(beside.mul(across.mul(0.75))).add(back.mul(0.18))) as Vec3;
			// (short hair hides its roots : no dark between its locks)
			const deep = mix(
				float(1),
				mix(float(0.3), float(1.5), smoothstep(0, 0.85, vShell)).mul(mix(float(0.75), float(1.1), lock)),
				smoothstep(0.05, 0.6, vTint.w).mul(0.8).add(0.2)
			);
			const shone = hairLight(normalize(back.add(n.mul(0.22))) as Vec3)
				.mul(vShell)
				.mul(0.75);
			return {
				coat: furred.select(
					coat
						.mul(deep)
						.mul(shone.add(1))
						.add(vec3(0.05, 0.042, 0.034).mul(shone)),
					coat
				) as Vec3,
				n: furred.select(round, n) as Vec3,
				shine: furred.select(float(sheen * 0.25), float(sheen)) as Float
			};
		};

		const under = veiled(new NodeMaterial());
		// (a solid body : whatever swims beneath it is hidden, only the water veils it)
		under.blendDst = ZeroFactor;
		under.blendDstAlpha = ZeroFactor;
		under.side = DoubleSide;
		// (seen through the face, it looks nearer than it is : a quarter higher, as the stems)
		under.positionNode = vec3(placed.x, placed.y.mul(placed.y.lessThan(0).select(float(0.75), float(1))), placed.z);
		under.fragmentNode = Fn(() => {
			const depth = vHigh.negate();
			If(depth.lessThan(-0.003), () => {
				Discard();
			});
			const { coat, n, shine } = surface();
			const lit = underWater(maps, coat, n, depth.max(0), shine);
			// (just under the face, as plain as out of it)
			const seen = lit.seen
				.mul(mix(float(1), float(0.94), smoothstep(0, 0.1, depth)))
				.mul(lit.facing.mul(0.6).add(0.4));
			If(seen.lessThan(0.01), () => {
				Discard();
			});
			// (a thick coat, part of it out of the water : what is under it is told at once from what is not)
			const steeped = fur ? smoothstep(0, 0.022, depth) : float(0);
			return vec4(
				lit.color.mul(mix(vec3(1), vec3(0.6, 0.76, 0.84), steeped)),
				seen.mul(mix(float(1), float(0.84), steeped))
			);
		})();
		this.under = new Mesh(geometry, under);
		this.under.name = name;
		this.under.frustumCulled = false;
		this.under.visible = false;
		this.under.renderOrder = 2;
		if (coats) this.underCoat = this.coatOf(coats, under, `${name}Coat`);
		if (!above) return;

		const over = new NodeMaterial();
		over.side = DoubleSide;
		over.positionNode = placed;
		over.fragmentNode = Fn(() => {
			If(vHigh.lessThan(0.0005), () => {
				Discard();
			});
			const { coat, n, shine } = surface();
			// (its hair soaked where it leaves the water, darker)
			const soaked = fur ? smoothstep(0.016, 0.001, vHigh).mul(0.5) : float(0);
			return vec4(overWater(maps, coat.mul(float(1).sub(soaked)) as Vec3, n, shine), 1);
		})();
		this.over = new Mesh(geometry, over);
		this.over.name = `${name}Over`;
		this.over.frustumCulled = false;
		this.over.visible = false;
		this.over.renderOrder = 2;
		if (coats) this.overCoat = this.coatOf(coats, over, `${name}OverCoat`);
		this.caster = casterMaterial(placed, () => {
			If(vHigh.lessThan(0.0005), () => {
				Discard();
			});
		});
	}

	/** Its one mesh in another scene's light : `skin` paints it (its tint, where on a feather), `light` lights it */
	public dress(name: string, skin: (tint: Vec3, coat: Vec3, rest: Vec3, mark: Float) => Vec3, light: Light) {
		const geometry = new BufferGeometry();
		geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
		geometry.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3));
		geometry.setAttribute('beastTint', new BufferAttribute(new Float32Array(this.tint), 4));
		geometry.setAttribute('beastBones', new BufferAttribute(new Float32Array(this.follow), 3));
		geometry.setAttribute('beastCoat', new BufferAttribute(new Float32Array(this.coat), 3));
		geometry.setIndex(this.index);
		this.joints.forEach(() => this.skins.push(new Matrix4()));
		const bones = uniformArray(this.skins, 'mat4');
		const follow = attribute('beastBones', 'vec3') as Vec3;
		const rest = attribute('position', 'vec3') as Vec3;
		const own = attribute('normal', 'vec3') as Vec3;
		const [first, second] = [follow.x, follow.y].map((bone) => bones.element(int(bone.add(0.5))) as unknown as { mul: (v: unknown) => Vec4 });
		const material = new NodeMaterial();
		material.side = DoubleSide;
		material.positionNode = mix(first.mul(vec4(rest, 1)), second.mul(vec4(rest, 1)), follow.z).xyz;
		// (each read within its own feather, never past its edge : at the tip of the finest ones the light went astray)
		const within = <T extends Vec3 | Vec4>(value: T) =>
			varying(value).setInterpolation(InterpolationSamplingType.PERSPECTIVE, InterpolationSamplingMode.CENTROID) as unknown as T;
		const vNormal = within(mix(first.mul(vec4(own, 0)), second.mul(vec4(own, 0)), follow.z).xyz as Vec3);
		const vTint = within(attribute('beastTint', 'vec4') as Vec4);
		const vCoat = within(attribute('beastCoat', 'vec3') as Vec3);
		const vRest = varying(rest);
		material.fragmentNode = Fn(() => light(skin(vTint.rgb as Vec3, vCoat, vRest, vTint.a as Float), normalize(vNormal) as Vec3))();
		this.under = new Mesh(geometry, material);
		this.under.name = name;
		this.under.frustumCulled = false;
		this.under.visible = false;
		return this.under;
	}

	private coatOf(geometry: BufferGeometry, material: NodeMaterial, name: string) {
		const mesh = new Mesh(geometry, material);
		mesh.name = name;
		mesh.frustumCulled = false;
		mesh.visible = false;
		mesh.renderOrder = 2;
		return mesh;
	}

	/**
	 * A limb's segments pointed along `ways` (as its parent lies, its upper side toward `up`, or each toward its own), `much` of the way there from
	 * the turns they have (0..1)
	 */
	public aim(bones: number[], ways: Vector3[], up: Vector3 | Vector3[], much: number) {
		_held.identity();
		bones.forEach((bone, i) => {
			_way.copy(ways[i]).normalize().negate();
			_side.crossVectors(Array.isArray(up) ? up[i] : up, _way).normalize();
			_up.crossVectors(_way, _side);
			_aim.setFromRotationMatrix(_t.makeBasis(_side, _up, _way));
			const { turn } = this.joints[bone];
			turn.setFromQuaternion(_q.setFromEuler(turn).slerp(_held.invert().multiply(_aim), much), 'YXZ');
			_held.copy(_aim);
		});
	}

	/**
	 * Every bone where its pose puts it, the whole of it standing at `root`. `held` : the bone that stays as `root` has it,
	 * the others moving about it (its chest, and its head turns on its neck ; by its first bone, the body would swing
	 * under its head)
	 */
	public pose(root: Matrix4, held = 0) {
		if (held) {
			const chain: number[] = [];
			for (let i = held; i >= 0; i = this.joints[i].parent) chain.unshift(i);
			_chain.identity();
			for (const i of chain) {
				const { parent, at, turn, scale, slid } = this.joints[i];
				_v.copy(at);
				_v.z += slid;
				if (parent >= 0) _v.sub(this.joints[parent].at);
				_chain.multiply(_t.compose(_v, _q.setFromEuler(turn), scale));
			}
			const { at } = this.joints[held];
			_held4
				.copy(root)
				.multiply(_back.makeTranslation(at.x, at.y, at.z))
				.multiply(_chain.invert());
			root = _held4;
		}
		this.joints.forEach((joint, i) => {
			const parent = joint.parent < 0 ? null : this.joints[joint.parent];
			_v.copy(joint.at);
			_v.z += joint.slid;
			if (joint.shift) _v.add(joint.shift);
			if (parent) _v.sub(parent.at);
			_t.compose(_v, _q.setFromEuler(joint.turn), joint.scale);
			joint.world.multiplyMatrices(parent ? parent.world : root, _t);
			this.skins[i].multiplyMatrices(joint.world, _back.makeTranslation(-joint.at.x, -joint.at.y, -joint.at.z));
		});
	}

	public show(shown: boolean, above = shown) {
		this.under.visible = shown;
		if (this.over) this.over.visible = shown && above;
		if (this.underCoat) this.underCoat.visible = shown;
		if (this.overCoat) this.overCoat.visible = shown && above;
	}

	public dispose() {
		this.under.geometry.dispose();
		this.underCoat?.geometry.dispose();
		(this.under.material as NodeMaterial).dispose();
		(this.over?.material as NodeMaterial | undefined)?.dispose();
		this.caster?.dispose();
	}
}

const _root = new Matrix4();
const _euler = new Euler(0, 0, 0, 'YXZ');
const _at = new Vector3();

/** Standing at (x, y, z), turned to `heading`, leaning up or down (`pitch`), over on a side (`roll`), `size` long (m) */
export const standing = (x: number, y: number, z: number, heading: number, pitch: number, roll: number, size: number) =>
	_root.compose(_at.set(x, y, z), _q.setFromEuler(_euler.set(-pitch, heading, roll)), _size.setScalar(size));
