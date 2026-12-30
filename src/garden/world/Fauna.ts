import {
	Discard,
	Fn,
	If,
	abs,
	attribute,
	cameraPosition,
	cos,
	dot,
	float,
	length,
	max,
	mix,
	modelWorldMatrix,
	normalWorld,
	normalize,
	positionWorld,
	pow,
	saturate,
	sin,
	smoothstep,
	step,
	texture,
	uniform,
	uv,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import {
	DoubleSide,
	Group,
	InstancedBufferAttribute,
	MathUtils,
	Matrix4,
	Mesh,
	NodeMaterial,
	type PerspectiveCamera,
	Quaternion,
	type Texture,
	Vector2,
	Vector3,
	type Vector4
} from 'three/webgpu';

import { between, ease } from '#utils/math.ts';

import { random } from '../layout';
import type { Season } from '../seasons';
import { SEASON_LIFE } from '../seasons';
import {
	type Float,
	type Vec2,
	type Vec3,
	type Vec4,
	dapple,
	fieldUV,
	foliageLight,
	glassWing,
	glazed,
	lawnAt,
	multiplied,
	output,
	seasonShare,
	snowAt,
	u
} from '../shared';
import { SOWN } from '../sowing';
import { MEADOW, SPRIG_FOOT, type Span, apart, faceLight, flowerFace, flowerRelief, flowerShadow, lawnFlowers, meadowOf, paintedFlower, restingOn, spanOf, sprigShade, standing } from './Litter';
import type { Prints } from './Prints';
import type { Wind } from './Wind';
import { atlases, cellUV, insideCell } from './atlases';
import { createFan } from './fan';
import { bodySheet, wingSheet } from './insectSheet';
import { partedAt, passed } from './passers';
import { bending, createStem, laidUnder, stemAt, stemColor } from './stem';

const MAX_POLLEN = 8;

const _v = new Vector3();
const _w = new Vector3();
const _p = new Vector3();
const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _up = new Vector3(0, 1, 0);
const _q = new Quaternion();
const _m = new Matrix4();
const _lying = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
/** How high the blades reach, about (units) : where a shadow falls */
const LAWN_TOP = 0.36;
const _q2 = new Quaternion();
const _q3 = new Quaternion();
const _ndc = new Vector3();

/** A point in a mesh's own frame, followed as it moves */
type Spot = { mesh: Mesh; local: Vector3; size?: Vector2 };

const _sheet = new Vector3();
/** Keeps `position` off a print's face while it comes or goes : the sheet lifted to the camera never sweeps through it */
function clearSheet(position: Vector3, spot: Spot, amount: number) {
	const size = spot.size;
	if (!size || amount <= 0) return;
	const local = spot.mesh.worldToLocal(_sheet.copy(position));
	const margin = 0.12;
	const over =
		MathUtils.smoothstep(size.x / 2 + margin - Math.abs(local.x), 0, margin) *
		MathUtils.smoothstep(size.y / 2 + margin - Math.abs(local.y), 0, margin);
	const least = 0.06 * amount * over;
	if (local.z >= least || local.z < -0.3) return;
	local.z = least;
	position.copy(spot.mesh.localToWorld(local));
}

type Sheet = { mesh: Mesh; size: Vector2 };
/**
 * Round the sheets on its way (prints, notes, tags), never through one : over it or under it, as it was when it came to
 * its edge (`sides`), until it is past it. `but` : the one it lands on or leaves (`clearSheet`)
 */
const CLEARANCE = { margin: 0.34, over: 0.11, under: 0.14, below: 0.4 };
function goRound(position: Vector3, sheets: Sheet[], sides: Map<Mesh, 1 | -1>, but: Mesh | null) {
	for (const { mesh, size } of sheets) {
		if (mesh === but) continue;
		const local = mesh.worldToLocal(_sheet.copy(position));
		const { margin, over, under } = CLEARANCE;
		const near =
			MathUtils.smoothstep(size.x / 2 + margin - Math.abs(local.x), 0, margin) *
			MathUtils.smoothstep(size.y / 2 + margin - Math.abs(local.y), 0, margin);
		if (near <= 0) {
			sides.delete(mesh);
			continue;
		}
		// (under it only from well below : a note lies over its print, no way between the two)
		const side = sides.get(mesh) ?? (local.z >= -CLEARANCE.below ? 1 : -1);
		sides.set(mesh, side);
		// (eased toward it from its edge : its way bends over the sheet, it never hops)
		const z = side > 0 ? Math.max(local.z, over) : Math.min(local.z, -under);
		if (z === local.z) continue;
		local.z = MathUtils.lerp(local.z, z, near);
		position.copy(mesh.localToWorld(local));
	}
}

const _edge = new Vector3();
const _aside = new Vector3();
/** A point past the screen's edge beside `point`, whatever its shape : an insect never shows up nor vanishes in sight */
const offScreen = (
	point: Vector3,
	camera: PerspectiveCamera,
	out: Vector3,
	up: number,
	along: number,
	nearer: number,
	side = 0
) => {
	out.copy(point).add(_edge.set(0, up, along));
	const ndc = _edge.copy(out).project(camera).x;
	const toward = Math.sign(ndc) || 1;
	const chosen = side || (Math.random() < nearer ? toward : -toward);
	// (as wide as the screen is at its depth : moving it across the view does not change that)
	const depth = -_aside.copy(out).applyMatrix4(camera.matrixWorldInverse).z;
	const half = Math.max(depth, 0.5) * Math.tan(MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
	return out.addScaledVector(_aside.setFromMatrixColumn(camera.matrixWorld, 0), (chosen * 1.24 - ndc) * half);
};
/** A flight takes longer over a longer way : `base` seconds up to this length (units) */
const FLIGHT_REACH = 3.2;
/** It never lands only to fly off at once (s) : a flier, startled ; the ladybird, hovered, walks a while first */
const LANDED_LEAST = 0.8;
const WALKED_LEAST = 3.5;

type FaunaFrame = {
	delta: number;
	time: number;
	camera: PerspectiveCamera;
	/** On screen (CSS px), on the lawn (null when away) */
	pointer: Vector2 | null;
	pointerGround: Vector3 | null;
	width: number;
	height: number;
	focus: Vector3;
	focusDistance: number;
	hovered: number | null;
	position: number;
	prints: Prints;
	glows: Vector3[];
};

const toScreen = (point: Vector3, camera: PerspectiveCamera, width: number, height: number) => {
	_ndc.copy(point).project(camera);
	return { x: (_ndc.x * 0.5 + 0.5) * width, y: (0.5 - _ndc.y * 0.5) * height, ndc: _ndc.clone(), front: _ndc.z < 1 };
};

/** Grains of light following the pointer far behind */
class Pollen {
	public readonly mesh: Mesh;
	private readonly places = new Float32Array(MAX_POLLEN * 4);
	private readonly attribute = new InstancedBufferAttribute(this.places, 4);
	private readonly follow = new Vector3();
	private started = false;

	constructor(
		private readonly viewRight: { value: Vector3 },
		private readonly viewUp: { value: Vector3 }
	) {
		const geometry = createFan(8, [1]);
		geometry.setAttribute('place', this.attribute);
		geometry.instanceCount = MAX_POLLEN;
		const material = new NodeMaterial();
		const angle = attribute('angle', 'float') as Float;
		const ring = attribute('ring', 'float') as Float;
		const place = attribute('place', 'vec4');
		material.positionNode = place.xyz
			.add(asVec3(this.viewRight).mul(sin(angle).mul(ring).mul(place.w)))
			.add(asVec3(this.viewUp).mul(cos(angle).mul(ring).mul(place.w)));
		material.fragmentNode = Fn(() => output(vec3(1.02, 0.94, 0.72)))();
		this.mesh = new Mesh(geometry, material);
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 3;
		this.mesh.name = 'Pollen';
	}

	public update(frame: FaunaFrame, amount: number) {
		const { delta, time, pointerGround, focus } = frame;
		const target = pointerGround ? _v.set(pointerGround.x, 0.55, pointerGround.z) : _v.set(focus.x, 0.7, focus.z);
		if (!this.started) {
			this.follow.copy(target);
			this.started = true;
		}
		this.follow.lerp(target, 1 - Math.exp(-delta * 0.35));
		const count = Math.round(MAX_POLLEN * amount);
		for (let i = 0; i < MAX_POLLEN; i++) {
			const seed = i * 3.71;
			const t = time * (0.12 + random(seed) * 0.1) + seed;
			const radius = 0.2 + random(seed + 1) * 0.55;
			const x = this.follow.x + Math.sin(t) * radius + Math.sin(t * 2.3) * 0.06;
			const z = this.follow.z + Math.cos(t * 0.8) * radius * 0.8;
			const y = this.follow.y + Math.sin(t * 1.3 + seed) * 0.25 + random(seed + 2) * 0.4;
			_w.set(x, y, z);
			const twinkle = 0.75 + 0.25 * Math.sin(time * (1.5 + random(seed + 3)) + seed);
			const size = i < count ? (0.004 + random(seed + 4) * 0.005) * twinkle : 0;
			this.places.set([x, y, z, size], i * 4);
		}
		this.attribute.needsUpdate = true;
	}

	public dispose() {
		this.mesh.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}

const asVec3 = (node: { value: Vector3 }) => node as unknown as Vec3;

/** A species from `scripts/garden/insects.mjs` : its wing and body cells (`glass` : a tint over what is under), sizes, span, wing angles */
type InsectLook = {
	wings: number;
	glass?: boolean;
	body: number;
	bodySize: [number, number];
	joint: number;
	span: number;
	beat: [number, number, number];
	rest: [number, number];
	flight: 'flutter' | 'dart';
};

const BUTTERFLY: Omit<InsectLook, 'wings' | 'span'> = {
	body: 8,
	bodySize: [0.24, 0.64],
	joint: 0.05,
	beat: [-0.3, 1.75, 13],
	rest: [0.3, 0.9],
	flight: 'flutter'
};

const INSECTS = {
	brimstone: { ...BUTTERFLY, wings: 0, span: 0.3 },
	morpho: { ...BUTTERFLY, wings: 1, span: 0.4, beat: [-0.25, 1.65, 8.5], rest: [0.2, 1.05] },
	peacock: { ...BUTTERFLY, wings: 2, span: 0.3 },
	comma: { ...BUTTERFLY, wings: 3, span: 0.27, beat: [-0.3, 1.75, 15] },
	moth: {
		wings: 4,
		body: 11,
		bodySize: [0.28, 0.56],
		joint: 0.08,
		span: 0.22,
		beat: [-0.1, 1.4, 19],
		rest: [0.1, 0.2],
		flight: 'flutter'
	},
	dragonfly: {
		wings: 5,
		glass: true,
		body: 9,
		bodySize: [0.16, 0.76],
		joint: 0.256,
		span: 0.42,
		beat: [-0.1, 0.34, 58],
		rest: [0.03, 0.03],
		flight: 'dart'
	},
	morio: { ...BUTTERFLY, wings: 6, span: 0.33, beat: [-0.3, 1.7, 11] }
} satisfies Record<string, InsectLook>;

type InsectName = keyof typeof INSECTS;

const SEASON_INSECTS: Record<Season, { fliers: InsectName[]; ladybirds: number[] }> = {
	spring: { fliers: ['brimstone'], ladybirds: [12] },
	summer: { fliers: ['morpho', 'dragonfly'], ladybirds: [] },
	autumn: { fliers: ['peacock', 'comma'], ladybirds: [] },
	winter: { fliers: ['morio'], ladybirds: [13, 14] }
};

type InsectState = 'away' | 'arriving' | 'landed' | 'leaving' | 'orbit';

class Insect {
	public readonly group = new Group();
	public state: InsectState = 'away';
	public timer = 0;
	public settled = 0;
	public print = -1;
	public name: InsectName = 'brimstone';
	public scale = 0;
	private look: InsectLook = INSECTS.brimstone;
	private readonly left: Mesh;
	private readonly right: Mesh;
	private readonly body: Mesh;
	private readonly shadow: Mesh;
	private readonly painted: NodeMaterial;
	private readonly glass: NodeMaterial;
	/** Its shadow : how dark, and how much nearer the eye it is drawn (over the blades' tips) */
	private readonly shadowStrength = uniform(0.28);
	private readonly shadowLift = uniform(0);
	private readonly wingsCell = uniform(0);
	private readonly bodyCell = uniform(8);
	private readonly from = new Vector3();
	private readonly away = new Vector3();
	private spot: Spot | null = null;
	private headed = false;
	public onFlower = false;
	private reach = 1;
	private progress = 0;
	private flap = 0;
	private heading = 0;
	private orbit = 0;
	private readonly before = new Vector3();
	private readonly way = new Vector3(0, 0, -1);
	private bank = 0;
	private readonly sides = new Map<Mesh, 1 | -1>();

	constructor(
		name: InsectName,
		private readonly seed: number
	) {
		this.painted = this.wingMaterial();
		this.glass = this.glassMaterial();
		const wingGeometry = wingSheet(0.5);
		this.right = new Mesh(wingGeometry, this.painted);
		this.left = new Mesh(wingGeometry, this.painted);
		this.left.scale.x = -1;
		this.body = new Mesh(bodySheet(), this.bodyMaterial());
		const shadowGeometry = createFan(16, [0.5, 1]);
		shadowGeometry.instanceCount = 1;
		this.shadow = new Mesh(shadowGeometry, this.shadowMaterial());
		this.shadow.renderOrder = 4;
		this.shadow.visible = false;
		this.group.add(this.left, this.right, this.body);
		[this.left, this.right, this.body].forEach((mesh) => {
			mesh.frustumCulled = false;
			mesh.renderOrder = 3;
		});
		this.shadow.frustumCulled = false;
		this.group.visible = false;
		this.become(name);
	}

	public get shadowMesh() {
		return this.shadow;
	}

	public become(name: InsectName) {
		const look: InsectLook = INSECTS[name];
		this.name = name;
		this.look = look;
		this.wingsCell.value = look.wings;
		this.bodyCell.value = look.body;
		const material = look.glass ? this.glass : this.painted;
		this.left.material = this.right.material = material;
		// (the glass ones are laid over what is behind them : after it)
		this.left.renderOrder = this.right.renderOrder = look.glass ? 4 : 3;
		this.body.scale.set(look.bodySize[0], look.bodySize[1], 1);
		this.body.position.set(0, -look.joint, 0.012);
	}

	public arrive(spot: Spot, print: number, camera: PerspectiveCamera, onFlower = false) {
		this.spot = spot;
		this.print = print;
		this.onFlower = onFlower;
		this.state = 'arriving';
		this.progress = 0;
		this.settled = 0;
		this.heading = between(-0.8, 0.8);
		this.headed = false;
		const landing = spot.mesh.localToWorld(spot.local.clone());
		offScreen(landing, camera, this.from, between(0.8, 1.6), between(-1, 1), 0.5);
		this.reach = Math.max(1, this.from.distanceTo(landing) / FLIGHT_REACH);
		this.group.position.copy(this.from);
		this.before.copy(this.from);
		this.way.copy(_v.copy(spot.mesh.localToWorld(spot.local.clone())).sub(this.from).normalize());
		this.group.visible = true;
	}

	public leave(camera: PerspectiveCamera) {
		if (this.state !== 'landed' && this.state !== 'arriving') return;
		this.state = 'leaving';
		this.progress = 0;
		this.from.copy(this.group.position);
		const facing = _a.set(0, 1, 0).applyQuaternion(this.group.quaternion);
		this.way.copy(facing).setY(Math.max(facing.y, 0)).normalize();
		const ahead =
			_b.copy(this.group.position).add(facing).project(camera).x - _c.copy(this.group.position).project(camera).x;
		const side = Math.abs(ahead) > 0.02 ? Math.sign(ahead) : 0;
		offScreen(this.group.position, camera, this.away, between(1.2, 2), between(-1, 0.5), 0.8, side);
		this.reach = Math.max(1, this.away.distanceTo(this.from) / FLIGHT_REACH);
		this.shadow.visible = false;
	}

	public circle() {
		this.state = 'orbit';
		this.group.visible = true;
	}

	public update(frame: FaunaFrame, sheets: Sheet[], light?: Vector3) {
		const { delta, time } = frame;
		const { beat, rest, span, flight } = this.look;
		this.timer -= delta;
		const flying = this.state !== 'landed';
		const phase = time * beat[2] + this.seed * 7;
		const stroke = 0.5 + 0.5 * Math.sin(phase + 0.55 * Math.sin(phase));
		const glide =
			flight === 'flutter' ? MathUtils.smoothstep(Math.sin(time * 1.15 + this.seed * 11), 0.72, 0.95) : 0;
		const swing = flying
			? MathUtils.lerp(beat[0] + beat[1] * stroke, beat[0] + beat[1] * 0.78, glide)
			: rest[0] + rest[1] * (0.5 + 0.5 * Math.sin(time * 1.7 + this.seed * 5)) ** 2;
		this.flap = MathUtils.damp(this.flap, swing, flying ? 70 : 4, delta);
		const sweep = flying && flight === 'flutter' ? Math.sin(phase + 0.9) * 0.14 : 0;
		this.right.rotation.set(0, -this.flap, -sweep);
		this.left.rotation.set(0, this.flap, sweep);
		const lift = flying && flight === 'flutter' ? -Math.cos(phase) * 0.02 * (1 - glide) : 0;

		if (this.state === 'arriving' && this.spot) {
			this.progress = Math.min(1, this.progress + delta / ((flight === 'dart' ? 2.3 : 3.3) * this.reach));
			const t = this.progress;
			const target = this.spot.mesh.localToWorld(_v.copy(this.spot.local).setZ(0.02));
			this.group.position
				.copy(this.along(this.from, target, t, time))
				.setY(this.group.position.y + lift * (1 - t));
			// (never through the print it comes to, should it rise toward the eye meanwhile)
			this.clear(1 - MathUtils.smoothstep(t, 0.72, 0.97));
			goRound(this.group.position, sheets, this.sides, this.spot.mesh);
			this.fly(delta, MathUtils.smoothstep(t, 0.78, 1), this.spot.mesh);
			if (this.onFlower || t < 0.9) this.cast(span);
			else this.shadow.visible = false;
			if (this.progress >= 1) {
				this.state = 'landed';
				this.timer = between(9, 15);
			}
		} else if (this.state === 'landed' && this.spot) {
			this.settled += delta;
			this.group.position.copy(this.spot.mesh.localToWorld(_v.copy(this.spot.local).setZ(0.02)));
			this.before.copy(this.group.position);
			this.orient(this.spot.mesh, delta);
			if (this.onFlower) this.cast(span);
			else {
				this.shadow.visible = true;
				this.shadowStrength.value = 0.28;
				this.shadowLift.value = 0;
				this.shadow.position.copy(
					this.spot.mesh.localToWorld(_v.copy(this.spot.local).add(_w.set(0.012, -0.01, 0.012)))
				);
				this.spot.mesh.getWorldQuaternion(this.shadow.quaternion);
				this.shadow.scale.setScalar(span * 0.34 * (0.7 + 0.3 * Math.cos(this.flap)));
			}
		} else if (this.state === 'leaving') {
			this.progress = Math.min(1, this.progress + delta / ((flight === 'dart' ? 1.6 : 2.6) * this.reach));
			const t = this.progress;
			// Off the frame along its normal first : a print held up rises toward the eye, and it must never go through
			// it
			const spot = this.spot;
			if (spot) spot.mesh.localToWorld(this.from.copy(spot.local).setZ(0.02));
			const off = Math.sin(Math.min(1, t * 2.5) * Math.PI * 0.5) * 0.22 * (1 - t);
			this.group.position.copy(this.along(this.from, this.away, ease(t), time));
			const normal =
				spot && !this.onFlower ? _w.set(0, 0, 1).applyQuaternion(spot.mesh.getWorldQuaternion(_q3)) : _up;
			this.group.position.addScaledVector(normal, off);
			this.group.position.y += lift;
			this.clear(1);
			goRound(this.group.position, sheets, this.sides, spot?.mesh ?? null);
			this.fly(delta, 1 - MathUtils.smoothstep(t, 0, 0.2), spot?.mesh ?? null);
			this.cast(span);
			if (this.progress >= 1) {
				this.state = 'away';
				this.shadow.visible = false;
				this.group.visible = false;
				this.spot = null;
				this.print = -1;
			}
		} else if (this.state === 'orbit' && light) {
			this.orbit += delta * (1.4 + this.seed * 0.6);
			const radius = 0.2 + Math.sin(time * 0.7 + this.seed * 3) * 0.08;
			this.group.position.set(
				light.x + Math.cos(this.orbit) * radius,
				light.y + 0.06 + Math.sin(time * 2.3 + this.seed) * 0.07 + lift,
				light.z + Math.sin(this.orbit) * radius * (0.8 + 0.2 * Math.sin(time * 0.9))
			);
			goRound(this.group.position, sheets, this.sides, null);
			this.fly(delta, 0, null);
		}
		this.group.scale.setScalar(span * this.scale);
	}

	public dispose() {
		this.right.geometry.dispose();
		this.body.geometry.dispose();
		this.shadow.geometry.dispose();
		this.painted.dispose();
		this.glass.dispose();
		(this.body.material as NodeMaterial).dispose();
		(this.shadow.material as NodeMaterial).dispose();
	}

	private clear(amount: number) {
		if (this.spot && !this.onFlower) clearSheet(this.group.position, this.spot, amount);
	}

	/** Its shadow on the lawn : aside from the sun by its height, wider and fainter the higher (none from very high) */
	private cast(span: number) {
		const { x, y, z } = this.group.position;
		const height = Math.max(y - LAWN_TOP, 0);
		const cast = u.shadowCast.value as Vector2;
		this.shadow.visible = height < 2.6;
		this.shadow.position.set(x - cast.x * height, LAWN_TOP, z - cast.y * height);
		this.shadow.quaternion.copy(_lying);
		this.shadow.scale.setScalar(span * 0.34 * (1 + height * 0.4));
		this.shadowStrength.value = 0.26 * MathUtils.smoothstep(2.6 - height, 0, 2.2) * (1 - u.dusk.value * 0.6);
		// (never nearer the eye than the insect itself)
		this.shadowLift.value = Math.min(0.3, height * 0.6);
	}

	private along(from: Vector3, to: Vector3, t: number, time: number) {
		const { flight } = this.look;
		const seed = this.seed * 9;
		const side = _w.copy(to).sub(from).cross(_up).normalize();
		// (dying down at both ends : it leaves from, and comes to, the very points)
		const loose = Math.sin(Math.PI * Math.min(1, t * 1.08)) ** 0.8;
		let eased = ease(t);
		let aside = 0;
		let up = 0;
		if (flight === 'dart') {
			eased =
				t < 0.42
					? 0.62 * (1 - (1 - t / 0.42) ** 3)
					: t < 0.6
						? 0.62
						: 0.62 + 0.38 * (1 - (1 - (t - 0.6) / 0.4) ** 3);
			const hover = t > 0.4 && t < 0.62 ? 1 : 0.25;
			aside =
				(0.22 * Math.sin(Math.PI * Math.min(1, t / 0.42)) + Math.sin(time * 9 + seed) * 0.012 * hover) * loose;
			up = 0.12 * loose + Math.sin(time * 11 + seed * 2) * 0.01 * hover;
		} else {
			aside = (Math.sin(time * 1.9 + seed) * 0.34 + Math.sin(time * 4.3 + seed * 2.3) * 0.12) * loose;
			up = (0.3 + Math.sin(time * 2.7 + seed * 1.7) * 0.13 + Math.sin(time * 6.1 + seed) * 0.04) * loose;
		}
		return _p.lerpVectors(from, to, eased).addScaledVector(side, aside).addScaledVector(_up, up);
	}

	private fly(delta: number, settle: number, mesh: Mesh | null) {
		const { flight } = this.look;
		const moved = _v.copy(this.group.position).sub(this.before);
		this.before.copy(this.group.position);
		const speed = moved.length() / Math.max(delta, 1e-4);
		if (speed > 0.02) {
			const turn = _w.copy(this.way).cross(moved.normalize()).y;
			this.bank = MathUtils.damp(this.bank, MathUtils.clamp(turn * 9, -0.7, 0.7), 5, delta);
			this.way.lerp(moved, 1 - Math.exp(-delta * (flight === 'dart' ? 14 : 6))).normalize();
		} else this.bank = MathUtils.damp(this.bank, 0, 4, delta);
		const pitch = flight === 'flutter' ? 0.55 : 0.08;
		const forward = _a
			.copy(this.way)
			.setY(this.way.y * 0.5)
			.normalize()
			.multiplyScalar(Math.cos(pitch))
			.addScaledVector(_up, Math.sin(pitch));
		const right = _b.copy(forward).cross(_up).normalize();
		const back = _c.copy(right).cross(forward).normalize();
		back.applyAxisAngle(forward, -this.bank);
		right.copy(forward).cross(back).normalize();
		_q.setFromRotationMatrix(_m.makeBasis(right, forward, back));
		if (settle > 0 && mesh) {
			mesh.getWorldQuaternion(_q2);
			// (it lands the way it comes in : never a turn as it settles)
			if (!this.headed && this.state === 'arriving') {
				this.headed = true;
				const local = _v.copy(this.way).applyQuaternion(_q3.copy(_q2).invert());
				if (Math.hypot(local.x, local.y) > 0.2)
					this.heading = Math.atan2(-local.x, local.y) + between(-0.15, 0.15);
			}
			_q2.multiply(_q3.setFromAxisAngle(_c.set(0, 0, 1), this.heading));
			_q.slerp(_q2, settle);
		}
		this.group.quaternion.slerp(_q, 1 - Math.exp(-delta * 12));
	}

	private orient(mesh: Mesh, delta: number) {
		mesh.getWorldQuaternion(_q).multiply(_q2.setFromAxisAngle(_w.set(0, 0, 1), this.heading));
		this.group.quaternion.slerp(_q, 1 - Math.exp(-delta * 14));
	}

	private cut(cell: Float) {
		const inCell = uv() as Vec2;
		const painted = atlases.insects.sample(cellUV(cell, inCell));
		If(insideCell(inCell).not().or(painted.a.lessThan(0.5)), () => {
			Discard();
		});
		return painted;
	}

	private lit(albedo: Vec3, sheen: number) {
		const toEye = normalize(cameraPosition.sub(positionWorld));
		const facing = normalize(normalWorld);
		// (facing the eye, not by which way is up : that flipped the light on and off as the wings beat on a held
		// print)
		const n = facing.mul(dot(facing, toEye).lessThan(0).select(-1, 1)) as Vec3;
		const sunlit = dapple(positionWorld);
		const light = foliageLight(albedo, n, toEye, positionWorld, float(1), sunlit, float(0.6));
		const half = normalize(u.sunDirection.add(toEye));
		const glint = pow(saturate(dot(n, half)), 12)
			.mul(sheen)
			.mul(sunlit);
		// (scales on a wing : its colour turning a little with the eye)
		const aside = float(1).sub(saturate(dot(n, toEye)));
		const shift = vec3(aside.mul(9), aside.mul(9).add(2.1), aside.mul(9).add(4.2)).cos().mul(0.5).add(0.5);
		const scales = shift.mul(u.skyColor).mul(sheen * 0.16).mul(aside.mul(1.4).add(0.15)).mul(sunlit.mul(0.7).add(0.3));
		return light.add(albedo.mul(u.sunColor).mul(glint)).add(scales) as Vec3;
	}

	private wingMaterial() {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		material.fragmentNode = Fn(() => output(this.lit(this.cut(this.wingsCell).rgb as Vec3, 0.9)))();
		return material;
	}

	/** A glass wing : its veins over what is under it, its membrane catching the light */
	private glassMaterial() {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		glazed(material);
		material.fragmentNode = Fn(() => {
			const painted = this.cut(this.wingsCell).rgb as Vec3;
			return glassWing(painted, output(this.lit(vec3(0.9) as Vec3, 1.2)).rgb as Vec3);
		})();
		return material;
	}

	private bodyMaterial() {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		material.fragmentNode = Fn(() => output(this.lit(this.cut(this.bodyCell).rgb as Vec3, 0.25)))();
		return material;
	}

	private shadowMaterial() {
		const material = new NodeMaterial();
		multiplied(material);
		const angle = attribute('angle', 'float') as Float;
		const ring = attribute('ring', 'float') as Float;
		const local = vec3(sin(angle).mul(ring), cos(angle).mul(ring).mul(0.7), 0);
		material.positionNode = local;
		// (drawn over the blade tips it falls on, as the leaves' are)
		material.vertexNode = restingOn(modelWorldMatrix.mul(vec4(local, 1)).xyz as Vec3, this.shadowLift);
		const vRing = varying(ring);
		material.fragmentNode = Fn(() => {
			const shade = smoothstep(1, 0.2, vRing).mul(this.shadowStrength);
			return vec4(vec3(float(1).sub(shade)), 1);
		})();
		return material;
	}
}

/** Clear of every sheet laid on the lawn, by `margin` */
export const offSheets = (x: number, z: number, margin: number) => {
	const rects = u.rects.array as Vector4[];
	const more = u.rectsMore.array as Vector4[];
	for (let i = 0; i < rects.length; i++) {
		const rect = rects[i];
		if (rect.z < 0.001) continue;
		const dx = x - rect.x;
		const dz = z - rect.y;
		const across = dx * more[i].x + dz * more[i].y;
		const along = -dx * more[i].y + dz * more[i].x;
		if (Math.abs(across) < rect.z + margin && Math.abs(along) < rect.w + margin) return false;
	}
	return true;
};

const MAX_BLOOMS = 240;

/** Kept clear of flowers sown or planted : where the clovers grow */
const CLOVERS = 0.36;

type Bloom = {
	x: number;
	y: number;
	z: number;
	size: number;
	sheet: number;
	spin: number;
	tilt: number;
	age: number;
	life: number;
};

/** A click plants a little bed of the season's flowers : they open one after the other, then close back into the grass */
class Beds {
	public readonly mesh: Mesh;
	private readonly blooms: Bloom[] = [];
	private lawn: ReturnType<typeof lawnFlowers> | null = null;
	/** Where the clovers grow, if they do : no flower over them */
	public clovers: { x: number; z: number } | null = null;
	private readonly data = new Float32Array(MAX_BLOOMS * 4);
	private readonly more = new Float32Array(MAX_BLOOMS * 4);
	private readonly dataAttribute = new InstancedBufferAttribute(this.data, 4);
	private readonly moreAttribute = new InstancedBufferAttribute(this.more, 4);
	private readonly stands = new Float32Array(MAX_BLOOMS);
	private readonly standAttribute = new InstancedBufferAttribute(this.stands, 1);
	private readonly shapes = new Float32Array(MAX_BLOOMS * 2);
	private readonly shapeAttribute = new InstancedBufferAttribute(this.shapes, 2);
	private readonly trailNode;
	private readonly stemGeometry = createStem();

	constructor(
		private readonly trail: () => Texture,
		private readonly wind: Wind,
		private readonly press: Texture
	) {
		this.trailNode = texture(trail());
		const geometry = createFan(40, [0.18, 0.42, 0.72, 1]);
		geometry.setAttribute('bloom', this.dataAttribute);
		geometry.setAttribute('bloomMore', this.moreAttribute);
		geometry.setAttribute('bloomStand', this.standAttribute);
		geometry.setAttribute('bloomShape', this.shapeAttribute);
		geometry.instanceCount = 0;
		this.mesh = new Mesh(geometry, this.material());
		this.mesh.frustumCulled = false;
		// (as the lawn's own : over what the page writes on it)
		this.mesh.renderOrder = 1.2;
		this.mesh.name = 'Beds';
		const shade = new NodeMaterial();
		shade.side = DoubleSide;
		const shadows = new Mesh(geometry, this.material(multiplied(shade)));
		// (drawn with the lawn, before what casts it, not after everything as see-through things are)
		shade.transparent = false;
		shadows.frustumCulled = false;
		shadows.renderOrder = 1.1;
		shadows.name = 'BedShadows';
		this.mesh.add(shadows);
		// Their stems, out of the ground up to each heart (its child : shown and hidden with it)
		this.stemGeometry.setAttribute('bloom', this.dataAttribute);
		this.stemGeometry.setAttribute('bloomMore', this.moreAttribute);
		this.stemGeometry.setAttribute('bloomStand', this.standAttribute);
		this.stemGeometry.instanceCount = 0;
		const stems = new Mesh(this.stemGeometry, this.stemMaterial());
		stems.frustumCulled = false;
		stems.renderOrder = 1;
		stems.name = 'BedStems';
		this.mesh.add(stems);
	}

	/** How far the nearest of them is from (x, z), petals and all */
	public around(x: number, z: number) {
		return this.blooms.reduce((nearest, bloom) => Math.min(nearest, Math.hypot(bloom.x - x, bloom.z - z) - bloom.size), 9);
	}

	/** Whether nothing of it, as the eye sees it, covers a flower sown before it nor one of the lawn's own (`lawn`) */
	private clear(span: Span, lawn: Span[]) {
		return (
			lawn.every((other) => apart(span, other)) &&
			this.blooms.every(
				({ x, y, z, size, sheet, age, life }) => age > life - SOWN.closing || apart(span, spanOf(sheet, x, z, size, y))
			)
		);
	}

	private overClovers(x: number, z: number, size: number) {
		return !!this.clovers && Math.hypot(this.clovers.x - x, this.clovers.z - z) < CLOVERS + size;
	}

	/** Five to eight flowers, each where there is room (planting again on a full bed adds nothing). `few` : three or four, sown along the pointer's way */
	public plant(x: number, z: number, season: Season, few = false) {
		const species = meadowOf(season);
		const chosen = [0, 1, 2].map(() => species[Math.floor(Math.random() * species.length)]);
		const count = few ? 3 + Math.floor(Math.random() * 2) : 5 + Math.floor(Math.random() * 4);
		const reach = few ? 0.24 : 0.34;
		this.lawn ??= lawnFlowers();
		const grown = this.lawn(x, z, 1.5, season);
		const free = (px: number, pz: number, size: number, sheet: number, height: number) =>
			this.clear(spanOf(sheet, px, pz, size, height), grown) &&
			offSheets(px, pz, size + 0.2) &&
			!this.overClovers(px, pz, size);
		let planted = 0;
		for (let i = 0; i < count; i++) {
			// (the lawn full : the oldest closes sooner, none vanishes)
			if (this.blooms.length >= MAX_BLOOMS - 8) {
				const oldest = this.blooms.reduce((x, y) =>
					y.life - y.age < x.life - x.age ? x : y.age > x.age ? y : x
				);
				oldest.life = Math.min(oldest.life, oldest.age + SOWN.closing);
			}
			if (this.blooms.length >= MAX_BLOOMS) break;
			const sheet = chosen[Math.floor(Math.random() ** 1.6 * chosen.length)];
			const size = MEADOW.size[sheet] * between(0.8, 1.25);
			const height = MEADOW.height[sheet] * between(0.7, 1);
			let place: { x: number; z: number } | null = null;
			for (let attempt = 0; attempt < 7 && !place; attempt++) {
				const radius = 0.05 + Math.sqrt(i / count) * reach + attempt * 0.035;
				const angle = i * 2.4 + Math.random() * 0.8 + attempt * 1.9;
				const px = x + Math.cos(angle) * radius;
				const pz = z + Math.sin(angle) * radius;
				if (free(px, pz, size, sheet, height)) place = { x: px, z: pz };
			}
			if (!place) continue;
			this.blooms.push({
				x: place.x,
				y: height,
				z: place.z,
				size,
				sheet,
				spin: Math.random() * Math.PI * 2,
				tilt: Math.round(Math.random() * 100) * 1000 + Math.round(Math.random() * 100),
				age: -(planted * 0.11 + Math.random() * 0.08),
				life: between(...SOWN.life)
			});
			planted++;
		}
	}

	/** A flower of the lawn's own, for the insects to land on, until let go of. Null when there is no room */
	public grow(x: number, z: number, season: Season): Bloom | null {
		const species = meadowOf(season).filter((sheet) => MEADOW.stand[sheet] === 0);
		if (!species.length || this.blooms.length >= MAX_BLOOMS) return null;
		const sheet = species[Math.floor(Math.random() * species.length)];
		const size = Math.max(MEADOW.size[sheet] * between(1, 1.3), 0.11);
		const height = MEADOW.height[sheet] * between(0.85, 1);
		this.lawn ??= lawnFlowers();
		if (!this.clear(spanOf(sheet, x, z, size, height), this.lawn(x, z, 1.5, season)) || !offSheets(x, z, size + 0.35) || this.overClovers(x, z, size)) return null;
		const bloom: Bloom = {
			x,
			y: height,
			z,
			size,
			sheet,
			spin: Math.random() * Math.PI * 2,
			tilt: 50050,
			age: -Math.random() * 1.5,
			life: Infinity
		};
		this.blooms.push(bloom);
		return bloom;
	}

	public open(bloom: Bloom) {
		// (nor with a beast going by it, that lays it over)
		return this.blooms.includes(bloom) && bloom.age > 1.2 && bloom.age < bloom.life - 2.4 && !passed(bloom.x, bloom.z, bloom.size * 2 + 0.1);
	}

	/** Each closes when the new season reaches it (`reached` : in how long, s) ; those still waiting never open */
	public wither(reached: (x: number, z: number) => number) {
		for (let i = this.blooms.length - 1; i >= 0; i--) {
			const bloom = this.blooms[i];
			if (bloom.age < 0) this.blooms.splice(i, 1);
			else bloom.life = Math.min(bloom.life, bloom.age + Math.max(0, reached(bloom.x, bloom.z)) + SOWN.closing);
		}
	}

	/** After `Field.update`, which turns the fields' buffers over */
	public read() {
		this.trailNode.value = this.trail();
	}

	public update(delta: number) {
		let count = 0;
		for (let i = this.blooms.length - 1; i >= 0; i--) {
			const bloom = this.blooms[i];
			bloom.age += delta;
			if (bloom.age >= bloom.life) {
				this.blooms.splice(i, 1);
				continue;
			}
			const opening = MathUtils.clamp(bloom.age / 0.9, 0, 1);
			const open = 1 - (1 - opening) ** 3 + Math.sin(opening * Math.PI) * 0.1;
			const closing = MathUtils.smoothstep(bloom.age, bloom.life - SOWN.closing, bloom.life);
			const size = bloom.size * open * (1 - closing);
			const rise = bloom.y * (0.35 + 0.65 * (1 - (1 - opening) ** 2)) * (1 - closing * 0.5);
			this.data.set([bloom.x, rise, bloom.z, size], count * 4);
			this.more.set([bloom.sheet, bloom.spin, bloom.age, bloom.tilt], count * 4);
			this.stands[count] = MEADOW.stand[bloom.sheet];
			this.shapes.set([MEADOW.cup[bloom.sheet], MEADOW.petals[bloom.sheet]], count * 2);
			count++;
		}
		(this.mesh.geometry as unknown as { instanceCount: number }).instanceCount = count;
		this.stemGeometry.instanceCount = count;
		this.dataAttribute.needsUpdate = true;
		this.moreAttribute.needsUpdate = true;
		this.standAttribute.needsUpdate = true;
		this.shapeAttribute.needsUpdate = true;
	}

	public dispose() {
		this.mesh.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
		this.stemGeometry.dispose();
		this.mesh.children.forEach((child) => ((child as Mesh).material as NodeMaterial).dispose());
	}

	/**
	 * How a sown flower leans : the lawn's gusts (as its blades bend), a slow sway of its own, the pointer, a beast going by (`bend`). Its
	 * head is carried aside (`sway`) and down (`lift`) as its stem bends, its face turned with it, and by its own tilt
	 */
	private lean(bloom: Vec4, more: Vec4) {
		const tiltX = more.w.div(1000).floor().div(100).sub(0.5).mul(0.6);
		const tiltZ = more.w.mod(1000).div(100).sub(0.5).mul(0.6);
		const trail = this.trailNode.sample(fieldUV(bloom.xz as Vec2)) as unknown as Vec4;
		const parted = partedAt(bloom.xz as Vec2, bloom.w as Float).toVar() as Vec3;
		// (only by one coming right over it : they are sown clear of those lying there)
		const sheet = laidUnder(texture(this.press, fieldUV(bloom.xz as Vec2)) as unknown as Vec4, 0.86, 0.98);
		const pushed = this.wind
			.bendAt(bloom.xz as Vec2)
			.mul(0.32)
			.add(
				u.windDirection.mul(
					sin(u.time.mul(0.55).add(more.y.mul(3)))
						.mul(0.025)
						.mul(u.windStrength)
				)
			)
			.add(trail.xy.mul(0.5))
			.add(parted.xy.mul(2.4)) as Vec2;
		const gives = mix(float(0.55), float(1.3), parted.z) as Float;
		const face = bending(pushed.mul(1.2).add(vec2(tiltX, tiltZ)).mul(sheet.relief) as Vec2, gives.add(0.15) as Float);
		const bend = pushed.mul(sheet.relief).add(sheet.bend) as Vec2;
		const most = gives.max(sheet.laid.mul(1.2)) as Float;
		const { aside: sway, up } = bending(bend, most).at(bloom.y as Float);
		return { sheet, bend, most, sway, lift: sheet.heart(up), face };
	}

	/** A stem under each flower lying open (none for the upright sprigs, painted whole) */
	private stemMaterial() {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const bloom = attribute('bloom', 'vec4');
		const more = attribute('bloomMore', 'vec4');
		const foot = bloom.xz as Vec2;
		const size = bloom.w.mul(smoothstep(0.12, 0.1, snowAt(foot, seasonShare(foot)))).mul(lawnAt(foot)) as Float;
		const shown = smoothstep(0.015, 0.05, size).mul(
			float(1).sub((attribute('bloomStand', 'float') as Float).abs())
		);
		const { sway, lift } = this.lean(bloom, more);
		const base = vec3(bloom.x, 0, bloom.z) as Vec3;
		const heart = vec3(bloom.x.add(sway.x), lift.sub(0.01), bloom.z.add(sway.y)) as Vec3;
		const bow = vec2(sin(more.y.mul(7)), cos(more.y.mul(5))).mul(0.03) as Vec2;
		const width = size
			.mul(0.05)
			.clamp(0.003, 0.0075)
			.mul(smoothstep(0, 0.3, shown));
		const { position, normal, t, side } = stemAt(base, mix(base, heart, shown) as Vec3, bow, width);
		material.positionNode = position;
		const vT = varying(t);
		const vSide = varying(side);
		const vNormal = varying(normal);
		material.fragmentNode = Fn(() =>
			output(stemColor(vT, vSide, positionWorld as Vec3, normalize(vNormal) as Vec3, dapple(positionWorld)))
		)();
		return material;
	}

	/** Their own, or what they cast on the blades under them (`shade`) */
	private material(shade?: NodeMaterial) {
		const material = shade ?? new NodeMaterial();
		material.side = DoubleSide;
		const angle = attribute('angle', 'float') as Float;
		const ring = attribute('ring', 'float') as Float;
		const bloom = attribute('bloom', 'vec4');
		const more = attribute('bloomMore', 'vec4');
		const a = angle.add(more.y);
		const flat = vec2(sin(a), cos(a)).mul(ring) as Vec2;
		// (none on the snow, as the meadow's own : winter's snow buries the ones it reaches ; none where the lawn has
		// withdrawn either, going to another page : they leave with it, never left alone on the paper)
		const foot = bloom.xz as Vec2;
		const size = bloom.w.mul(smoothstep(0.12, 0.1, snowAt(foot, seasonShare(foot)))).mul(lawnAt(foot)) as Float;
		const { sheet, bend, most, sway, lift, face } = this.lean(bloom, more);
		const shape = attribute('bloomShape', 'vec2');
		const relief = flowerRelief(ring, angle, float(0), shape.x as Float, shape.y as Float, float(0));
		const stand = attribute('bloomStand', 'float') as Float;
		const upright = stand.abs();
		const unturned = vec2(sin(angle), cos(angle)).mul(ring) as Vec2;
		const stood = standing(vec3(bloom.x, SPRIG_FOOT, bloom.z) as Vec3, unturned, size, bend, most, sheet.laid);
		const turned = face.turn(vec3(flat.x.mul(size), relief.rise.mul(size), flat.y.mul(size)) as Vec3);
		const world = mix(
			vec3(
				bloom.x.add(sway.x).add(turned.x),
				lift.add(turned.y.mul(sheet.relief)),
				bloom.z.add(sway.y).add(turned.z)
			),
			stood.position,
			upright
		);
		if (shade) {
			const heart = foot.add(sway) as Vec2;
			const local = turned.xz.mul(float(1).sub(upright)) as Vec2;
			const height = lift.add(turned.y.mul(sheet.relief)) as Float;
			flowerShadow(shade, heart, local, height, height.min(0.34) as Float, unturned, more.x as Float, float(1).sub(sheet.laid) as Float);
			return shade;
		}
		material.positionNode = world;
		const inCell = unturned.div(1.04).mul(0.5).add(0.5);
		const vInCell = varying(vec2(inCell.x, mix(inCell.y, float(1).sub(inCell.y), step(stand, -0.5))));
		const vSheet = varying(more.x);
		const vShade = varying(mix(float(1), sprigShade(unturned.y.add(1) as Float), upright)) as Float;
		const vLevel = varying(faceLight(stood.normal, upright as Float));
		const vNormal = varying(
			mix(
				face.turn(
					flowerFace(vec2(sin(a), cos(a)) as Vec2, ring, angle, float(0), shape.x as Float, shape.y as Float)
				),
				stood.normal,
				upright
			)
		);
		const vAcross = varying(mix(face.turn(vec3(cos(more.y), 0, sin(more.y).negate()) as Vec3), vec3(1, 0, 0), upright));
		const vAlong = varying(mix(face.turn(vec3(sin(more.y), 0, cos(more.y)) as Vec3), vec3(0, 1, 0), upright));
		material.fragmentNode = Fn(() =>
			output(
				paintedFlower(
					vSheet.add(0.5).floor(),
					vInCell as Vec2,
					normalize(vNormal) as Vec3,
					normalize(vAcross) as Vec3,
					normalize(vAlong) as Vec3,
					positionWorld as Vec3,
					dapple(positionWorld),
					vShade,
					vLevel
				)
			)
		)();
		return material;
	}
}

/** How much of its cell a ladybird's shell takes (`SHELL` in scripts/garden/insects.mjs) : its legs reach out of it */
const SHELL = 0.84;

/** A ladybird lands on a print's chin, walks along it, then flies off. A seven-spot, or in winter a harlequin */
class Ladybird {
	public readonly group = new Group();
	public active = false;
	private readonly mesh: Mesh;
	private readonly wings: [Mesh, Mesh];
	private readonly sides = new Map<Mesh, 1 | -1>();
	private readonly cell = uniform(12);
	private spot: Spot | null = null;
	private state: 'arriving' | 'walking' | 'leaving' = 'walking';
	private progress = 0;
	private walked = 0;
	private direction = 1;
	private readonly start = new Vector3();
	private readonly from = new Vector3();
	private readonly away = new Vector3();
	private readonly seed = Math.random() * 10;
	private reach = 1;
	private readonly before = new Vector3();
	private readonly way = new Vector3(1, 0, 0);
	/** Its legs, three and three by turns : -1 to 1 */
	private readonly stride = uniform(0);

	constructor() {
		const geometry = createFan(28, [0.35, 0.65, 0.88, 1, 1.24, 1.5]);
		geometry.instanceCount = 1;
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const angle = attribute('angle', 'float') as Float;
		const ring = attribute('ring', 'float') as Float;
		// (its shell a dome ; its head, its legs and its antennae on the flat around it)
		const flat = vec2(sin(angle).mul(0.84), cos(angle).mul(0.78)).mul(ring).add(vec2(0, -0.17)) as Vec2;
		const dome = float(1).sub(ring.mul(ring)).max(0).sqrt().mul(0.6);
		material.positionNode = vec3(flat.x, flat.y, dome);
		const vFlat = varying(flat);
		material.fragmentNode = Fn(() => {
			const p = vFlat as Vec2;
			const onShell = p.sub(vec2(0, -0.17)).div(vec2(0.84, 0.78));
			const out = length(onShell);
			// (a leg swings from where it leaves the shell, the middle one against the two others)
			const middle = abs(p.y).lessThan(0.3).select(-1, 1);
			const swing = this.stride
				.mul(middle)
				.mul(p.x.sign())
				.mul(max(abs(p.x).sub(0.72), 0).mul(0.45));
			const inCell = vec2(p.x, p.y.add(swing)).mul(SHELL / 2).add(0.5) as Vec2;
			const painted = atlases.insects.sample(cellUV(this.cell, inCell));
			// (a low bar : its legs, finer than a pixel, would break into dots)
			If(insideCell(inCell).not().or(painted.a.lessThan(0.22)), () => {
				Discard();
			});
			const toEye = normalize(cameraPosition.sub(positionWorld));
			const sunlit = dapple(positionWorld);
			// (round where its shell is, then where its head and its pronotum are)
			const ahead = p.sub(vec2(0, 0.6)).div(vec2(0.56, 0.3));
			const leans = out.lessThan(1).select(onShell.mul(0.95), ahead.mul(0.8).mul(step(length(ahead), 1)));
			const local = normalize(vec3(leans, float(1).sub(dot(leans, leans)).max(0.05).sqrt()));
			const n = normalize(modelWorldMatrix.mul(vec4(local, 0)).xyz) as Vec3;
			const lit = foliageLight(painted.rgb, n, toEye, positionWorld, float(1), sunlit, float(0.1));
			// (varnished : the sky at its rim, the sun in one bright point)
			const varnish = painted.r.max(0.12).min(0.6);
			const rim = pow(float(1).sub(saturate(dot(n, toEye))), 3).mul(0.22).add(0.02);
			const half = normalize(u.sunDirection.add(toEye));
			const facing = saturate(dot(n, half));
			const spark = pow(facing, 90).mul(0.75).add(pow(facing, 14).mul(0.07)).mul(sunlit);
			return output(lit.add(u.skyColor.mul(rim).add(u.sunColor.mul(spark)).mul(varnish.add(0.4))) as Vec3);
		})();
		this.mesh = new Mesh(geometry, material);
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 3;
		// Its hind wings : a smoked glass, cut and veined as the moth's
		const wingMaterial = new NodeMaterial();
		wingMaterial.side = DoubleSide;
		multiplied(wingMaterial);
		wingMaterial.fragmentNode = Fn(() => {
			const inCell = uv() as Vec2;
			const painted = atlases.insects.sample(cellUV(float(4), inCell));
			If(insideCell(inCell).not().or(painted.a.lessThan(0.5)), () => {
				Discard();
			});
			return vec4(mix(vec3(0.92, 0.88, 0.8), painted.rgb, 0.4), 1);
		})();
		const wingGeometry = wingSheet(1.9);
		this.wings = [new Mesh(wingGeometry, wingMaterial), new Mesh(wingGeometry, wingMaterial)];
		this.wings.forEach((wing, index) => {
			wing.scale.set(index ? -1 : 1, 2.4, 1);
			wing.position.set(0, -0.15, 0.3);
			wing.frustumCulled = false;
			wing.renderOrder = 4;
			wing.visible = false;
		});
		this.group.add(this.mesh, ...this.wings);
		this.group.visible = false;
		this.group.name = 'Ladybird';
	}

	public walk(spot: Spot, cell: number, camera: PerspectiveCamera) {
		this.cell.value = cell;
		this.spot = spot;
		this.active = true;
		this.state = 'arriving';
		this.progress = 0;
		this.walked = 0;
		this.direction = spot.local.x > 0 ? -1 : 1;
		this.start.copy(spot.local);
		const landing = spot.mesh.localToWorld(spot.local.clone());
		// (from the side it lands on : it walks on the way it came, never turning back)
		offScreen(landing, camera, this.from, between(0.7, 1.3), between(-0.8, 0.6), 0.5, -this.direction);
		this.reach = Math.max(1, this.from.distanceTo(landing) / FLIGHT_REACH);
		this.group.position.copy(this.from);
		this.before.copy(this.from);
		this.way.copy(landing).sub(this.from).normalize();
		this.group.scale.setScalar(0.026);
		this.group.visible = true;
	}

	public leave(camera: PerspectiveCamera) {
		if (!this.active || this.state === 'leaving') return;
		this.state = 'leaving';
		this.progress = 0;
		this.from.copy(this.group.position);
		offScreen(this.group.position, camera, this.away, between(1, 1.7), between(-1, 0.4), 0.8, this.direction);
		this.reach = Math.max(1, this.away.distanceTo(this.from) / FLIGHT_REACH);
	}

	public update(delta: number, time: number, hovered: boolean, camera: PerspectiveCamera, sheets: Sheet[]) {
		if (!this.active || !this.spot) return;
		const flying = this.state !== 'walking';
		this.spot.mesh.getWorldQuaternion(this.group.quaternion);
		this.group.quaternion.multiply(
			_q.setFromAxisAngle(_w.set(0, 0, 1), this.direction > 0 ? -Math.PI / 2 : Math.PI / 2)
		);
		const buzz = (from: Vector3, to: Vector3, t: number) => {
			const loose = Math.sin(Math.PI * Math.min(1, t * 1.05)) ** 0.8;
			const side = _w.copy(to).sub(from).cross(_up).normalize();
			const eased = ease(t);
			return _p
				.lerpVectors(from, to, eased)
				.addScaledVector(
					side,
					(Math.sin(time * 2.6 + this.seed) * 0.16 + Math.sin(time * 7.1 + this.seed * 3) * 0.03) * loose
				)
				.addScaledVector(_up, (0.22 + Math.sin(time * 3.3 + this.seed * 2) * 0.06) * loose);
		};

		if (this.state === 'arriving') {
			this.progress = Math.min(1, this.progress + delta / (3 * this.reach));
			const target = this.spot.mesh.localToWorld(_v.copy(this.start).setZ(0.018));
			this.group.position.copy(buzz(this.from, target, this.progress));
			clearSheet(this.group.position, this.spot, 1 - MathUtils.smoothstep(this.progress, 0.72, 0.97));
			goRound(this.group.position, sheets, this.sides, this.spot.mesh);
			if (this.progress >= 1) this.state = 'walking';
		} else if (this.state === 'walking') {
			this.walked += delta;
			const pace = Math.max(0, Math.sin(time * 1.3 + this.seed)) * (0.6 + 0.4 * Math.sin(time * 9));
			this.start.x += this.direction * pace * 0.022 * delta;
			this.stride.value = Math.sin(time * 16) * Math.min(1, pace * 2);
			this.group.position.copy(this.spot.mesh.localToWorld(_v.copy(this.start).setZ(0.018)));
			this.group.quaternion.multiply(_q.setFromAxisAngle(_w.set(0, 0, 1), Math.sin(time * 11) * 0.09 * pace));
			const edge = (this.spot.size?.x ?? 1) / 2 - 0.06;
			const ahead = this.start.x * this.direction > 0;
			if (this.walked > 12 || (hovered && this.walked > WALKED_LEAST) || (ahead && Math.abs(this.start.x) > edge))
				this.leave(camera);
		} else {
			this.progress = Math.min(1, this.progress + delta / (2.6 * this.reach));
			const t = this.progress;
			// (from where it stood on the sheet, which follows the print held up to the eye)
			this.spot.mesh.localToWorld(this.from.copy(this.start).setZ(0.018));
			this.group.position.copy(buzz(this.from, this.away, t * t));
			this.group.position.y += Math.sin(Math.min(1, t * 3) * Math.PI * 0.5) * 0.16 * (1 - t);
			clearSheet(this.group.position, this.spot, 0.3 + 0.7 * MathUtils.smoothstep(t, 0, 0.1));
			goRound(this.group.position, sheets, this.sides, this.spot.mesh);
			if (this.progress >= 1) {
				this.active = false;
				this.group.visible = false;
			}
		}

		const moved = _v.copy(this.group.position).sub(this.before);
		this.before.copy(this.group.position);
		if (flying && moved.lengthSq() > 1e-10) this.way.lerp(moved.normalize(), 1 - Math.exp(-delta * 7)).normalize();
		const landed =
			this.state === 'arriving'
				? MathUtils.smoothstep(this.progress, 0.84, 1)
				: this.state === 'leaving'
					? 1 - MathUtils.smoothstep(this.progress, 0, 0.12)
					: 1;
		const lifted = 1 - landed;
		if (lifted > 0) {
			const head = _w
				.copy(this.way)
				.setY(this.way.y * 0.5 + 0.22)
				.normalize();
			const right = _v.crossVectors(head, _up).normalize();
			const top = _p.crossVectors(right, head).normalize();
			_q2.setFromRotationMatrix(_m.makeBasis(right, head, top));
			_q2.multiply(_q.setFromAxisAngle(_w.set(0, 1, 0), Math.sin(time * 3.7 + this.seed) * 0.22));
			this.group.quaternion.slerp(_q2, lifted);
		}
		const beat = 0.25 + 0.95 * (0.5 + 0.5 * Math.sin(time * 78));
		this.wings.forEach((wing, index) => {
			wing.visible = lifted > 0.05;
			wing.rotation.set(0, (index ? 1 : -1) * beat, (index ? -1 : 1) * 0.5);
			wing.scale.set((index ? -1 : 1) * lifted, 0.62 * lifted, 1);
		});
	}

	public dispose() {
		this.mesh.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
		this.wings[0].geometry.dispose();
		(this.wings[0].material as NodeMaterial).dispose();
	}
}

/** The living in the garden by season : pollen, insects landing on the prints, a ladybird, moths at dusk, the planted flower beds. An event every 20 to 30 s, never on the photo looked at. */
export class Fauna {
	public readonly group = new Group();
	private readonly pollen: Pollen;
	private readonly fliers: Insect[];
	private readonly moths: Insect[];
	private readonly ladybird = new Ladybird();
	private readonly beds: Beds;
	private season: Season;
	private readonly viewRight = uniform(new Vector3(1, 0, 0));
	private readonly viewUp = uniform(new Vector3(0, 1, 0));
	private life = SEASON_LIFE.spring;
	private nextEvent = between(8, 14);
	private nextReturn = Infinity;
	private perches: { bloom: Bloom; seat: Mesh; id: number }[] = [];
	private perchIds = 0;
	private perchedAt = -1;
	private perchIn = 2;
	/** Gone for now (the lawn drew in) : no one comes, the pollen thins out */
	private resting = false;
	private readonly sheets: Sheet[] = [];
	private presence = 1;

	constructor(season: Season, trail: () => Texture, wind: Wind, press: Texture) {
		this.beds = new Beds(trail, wind, press);
		this.life = SEASON_LIFE[season];
		this.pollen = new Pollen(this.viewRight, this.viewUp);
		this.fliers = [
			new Insect(SEASON_INSECTS[season].fliers[0], 0.2),
			new Insect(SEASON_INSECTS[season].fliers[0], 0.7)
		];
		this.moths = [new Insect('moth', 0.3), new Insect('moth', 0.7)];
		this.group.add(this.pollen.mesh, this.ladybird.group);
		this.season = season;
		for (const insect of [...this.fliers, ...this.moths]) this.group.add(insect.group, insect.shadowMesh);
		this.group.name = 'Fauna';
	}

	public plant(x: number, z: number, few = false) {
		this.beds.plant(x, z, this.season, few);
	}

	/** How far the nearest flower sown or planted is from (x, z) */
	public flowersAround(x: number, z: number) {
		return this.beds.around(x, z);
	}

	/** The clovers grow there (null : nowhere) : no flower is sown over them */
	public keepClovers(at: { x: number; z: number } | null) {
		this.beds.clovers = at;
	}

	/** The flowers sown or planted : apart from the insects, with the lawn as soon as it is there (`bloom` : they open) */
	public get bedsMesh() {
		return this.beds.mesh;
	}

	public bloom(delta: number) {
		this.beds.update(delta);
	}

	public wither(reached: (x: number, z: number) => number) {
		this.beds.wither(reached);
		// (the lawn's own with them : the new season's come once it is there)
		this.perches.forEach(({ seat }) => this.group.remove(seat));
		this.perches = [];
		this.perchIn = 11;
	}

	/** A few lawn flowers for the insects around the print in front ; those the path has left close back */
	private tend(frame: FaunaFrame) {
		this.perches = this.perches.filter(({ bloom, seat }) => {
			if (bloom.age < bloom.life) return true;
			this.group.remove(seat);
			return false;
		});
		this.perchIn -= frame.delta;
		const front = frame.prints.nearest(frame.position);
		const placement = frame.prints.placement(front);
		if (this.perchIn > 0 || !placement || front === this.perchedAt) return;
		// (only once the path rests on a print)
		if (Math.abs(frame.position - front) > 0.04) return;
		this.perchedAt = front;
		this.perches.forEach(({ bloom }) => (bloom.life = Math.min(bloom.life, Math.max(bloom.age, 0) + 2.4)));
		for (let tries = 0, grown = 0; tries < 24 && grown < 5; tries++) {
			const angle = Math.random() * Math.PI * 2;
			const radius = between(1.15, 2.5);
			const x = placement.print.x + Math.cos(angle) * radius * 1.25;
			const z = placement.print.y + Math.sin(angle) * radius * 0.8;
			const bloom = this.beds.grow(x, z, this.season);
			if (!bloom) continue;
			const seat = new Mesh();
			seat.visible = false;
			seat.position.set(bloom.x, bloom.y + bloom.size * 0.12, bloom.z);
			seat.rotation.set(-Math.PI / 2, 0, Math.random() * Math.PI * 2);
			this.group.add(seat);
			this.perches.push({ bloom, seat, id: ++this.perchIds });
			grown++;
		}
	}

	public leave(camera: PerspectiveCamera) {
		this.resting = true;
		this.nextReturn = Infinity;
		for (const insect of this.fliers)
			if (insect.state === 'landed' || insect.state === 'arriving') insect.leave(camera);
		this.ladybird.leave(camera);
		this.wither(() => Math.random() * 0.8);
	}

	public wake() {
		if (!this.resting) return;
		this.resting = false;
		this.nextEvent = between(8, 14);
	}

	public setSeason(season: Season) {
		this.season = season;
		this.life = SEASON_LIFE[season];
	}

	/** After `Field.update`, which turns the fields' buffers over */
	public read() {
		this.beds.read();
	}

	public update(frame: FaunaFrame) {
		const { delta, camera, pointer, width, height, hovered, prints, position } = frame;
		this.viewRight.value.setFromMatrixColumn(camera.matrixWorld, 0);
		this.viewUp.value.setFromMatrixColumn(camera.matrixWorld, 1);
		const dusk = u.dusk.value;
		const calm = hovered !== null;
		const sheets = prints.sheets(position, this.sheets);

		this.presence = MathUtils.damp(this.presence, this.resting ? 0 : 1, 2.5, delta);
		this.pollen.update(frame, this.life.pollen * (1 - dusk * 0.5) * this.presence);
		if (!this.resting) this.tend(frame);

		if (!calm && !this.resting) this.nextEvent -= delta;
		if (this.nextEvent <= 0) {
			this.nextEvent = between(20, 30);
			this.event(frame, dusk);
		}
		this.nextReturn -= delta;
		if (this.nextReturn <= 0) {
			this.nextReturn = Infinity;
			this.land(frame);
		}

		const season = SEASON_INSECTS[this.season].fliers;
		for (const insect of this.fliers) {
			// (always its full size in sight : it comes from, and goes, beyond the screen's edge)
			insect.scale = 1;
			if (insect.state === 'landed' || insect.state === 'arriving') {
				const screen = toScreen(insect.group.position, camera, width, height);
				// (the pointer passing by : as far on any screen, a share of its height)
				const near =
					pointer && Math.hypot(screen.x - pointer.x, screen.y - pointer.y) < Math.max(150, height * 0.17);
				const timeUp = insect.state === 'landed' && insect.timer <= 0;
				const gone =
					!season.includes(insect.name) ||
					(insect.onFlower
						? !this.perches.some(({ bloom, id }) => id === insect.print && this.beds.open(bloom))
						: !prints.frameSpot(insect.print, 'top', 0));
				const looked = !insect.onFlower && hovered === insect.print;
				// (startled only once it has settled : it lands and stays a while first)
				const startled = (near || looked) && insect.state === 'landed' && insect.settled > LANDED_LEAST;
				if (startled || timeUp || gone) {
					insect.leave(camera);
					if (startled) this.nextReturn = Math.min(this.nextReturn, between(6, 11));
				}
			}
			insect.update(frame, sheets);
			if (insect.group.visible) prints.flyOver(insect.group.position, camera.position, position);
		}

		this.moths.forEach((moth, index) => {
			const wanted = dusk > 0.5 && this.season !== 'winter';
			if (wanted && moth.state !== 'orbit') moth.circle();
			moth.scale = MathUtils.damp(moth.scale, wanted ? 0.8 : 0, 2, delta);
			if (!wanted && moth.scale < 0.01) {
				moth.state = 'away';
				moth.group.visible = false;
			}
			moth.update(frame, sheets, frame.glows[(index * 3 + 1) % frame.glows.length]);
			if (moth.group.visible) prints.flyOver(moth.group.position, camera.position, position);
		});

		this.ladybird.update(
			delta,
			frame.time,
			hovered !== null && hovered === prints.nearest(position),
			camera,
			sheets
		);
		if (this.ladybird.group.visible) prints.flyOver(this.ladybird.group.position, camera.position, position);
	}

	public dispose() {
		this.pollen.dispose();
		[...this.fliers, ...this.moths].forEach((insect) => insect.dispose());
		this.ladybird.dispose();
		this.beds.dispose();
	}

	private event(frame: FaunaFrame, dusk: number) {
		const choices: [number, () => void][] = [
			[this.life.fliers * (1 - dusk), () => this.land(frame)],
			[this.life.ladybird * 0.45 * (1 - dusk), () => this.walk(frame)]
		];
		const total = choices.reduce((sum, [weight]) => sum + weight, 0);
		if (total <= 0) return;
		let pick = Math.random() * total;
		for (const [weight, run] of choices) {
			pick -= weight;
			if (pick <= 0) {
				run();
				return;
			}
		}
	}

	private land(frame: FaunaFrame) {
		const free = this.fliers.filter((insect) => insect.state === 'away');
		const names = SEASON_INSECTS[this.season].fliers;
		if (!free.length || !names.length || this.life.fliers <= 0) return;
		// On a lawn flower as often as on a print (not in winter : its flowers are small, the snow may lie there)
		const taken = this.fliers
			.filter((insect) => insect.onFlower && insect.state !== 'away')
			.map((insect) => insect.print);
		const flowers = this.perches.filter(({ bloom, id }) => this.beds.open(bloom) && !taken.includes(id));
		const flower =
			this.season !== 'winter' && flowers.length && Math.random() < 0.55
				? flowers[Math.floor(Math.random() * flowers.length)]
				: null;
		const candidates = frame.prints.landable(frame.position).filter((index) => index !== frame.hovered);
		if (!flower && !candidates.length) return;
		const print = flower ? flower.id : candidates[Math.floor(Math.random() * candidates.length)];
		const edge = () => {
			for (let tries = 0; tries < 8; tries++) {
				const side = Math.random() < 0.6 ? 'top' : 'chin';
				const along = between(-0.9, 0.9);
				if (frame.prints.bareEdge(print, side, along)) return frame.prints.frameSpot(print, side, along);
			}
			return null;
		};
		const spot = flower ? { mesh: flower.seat, local: new Vector3() } : edge();
		if (!spot) return;
		// (not twice the same one at once, when the season has two)
		const out = this.fliers.filter((insect) => insect.state !== 'away').map((insect) => insect.name);
		const fresh = names.filter((name) => !out.includes(name));
		const pool = fresh.length ? fresh : names;
		const insect = free[0];
		insect.become(pool[Math.floor(Math.random() * pool.length)]);
		insect.arrive(spot, print, frame.camera, !!flower);
	}

	private walk(frame: FaunaFrame) {
		const cells = SEASON_INSECTS[this.season].ladybirds;
		if (this.ladybird.active || !cells.length) return;
		const candidates = frame.prints.landable(frame.position).filter((index) => index !== frame.hovered);
		if (!candidates.length) return;
		const print = candidates[Math.floor(Math.random() * candidates.length)];
		// (the whole edge it walks along)
		const side = (['chin', 'top'] as const).find((edge) => frame.prints.bareEdge(print, edge, -0.85, 0.85));
		const spot = side && frame.prints.frameSpot(print, side, Math.random() < 0.5 ? -0.85 : 0.85);
		if (spot) this.ladybird.walk(spot, cells[Math.floor(Math.random() * cells.length)], frame.camera);
	}
}
