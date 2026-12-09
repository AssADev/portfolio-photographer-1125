import {
	Discard,
	Fn,
	If,
	abs,
	atan,
	attribute,
	cameraPosition,
	clamp,
	cos,
	dot,
	float,
	fwidth,
	length,
	max,
	min,
	mix,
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
	AdditiveBlending,
	BufferAttribute,
	BufferGeometry,
	DataTexture,
	DoubleSide,
	Group,
	ImageBitmapLoader,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	LinearMipmapLinearFilter,
	MathUtils,
	Matrix4,
	Mesh,
	NodeMaterial,
	PerspectiveCamera,
	Quaternion,
	SRGBColorSpace,
	Texture,
	Vector3,
	Vector4
} from 'three/webgpu';

import type { Season } from '../garden/seasons';
import { multiplied, type Float, type Vec2, type Vec3 } from '../garden/shared';
import { cellUV, insideCell } from '../garden/world/atlases';

import { iceAt } from './field';
import type { Flora } from './Flora';
import { MAX_GLOWS, MAX_STRIDERS, pu } from './looks';
import type { Ripples } from './Ripples';
import { casterMaterial, sunlightAt, type Shadows } from './Shadows';
import { STRIDER_LEGS, STRIDER_SCALE, grade, shadeAt, type PondMaps } from './water';

const between = (a: number, b: number) => a + (b - a) * Math.random();
const _v = new Vector3();
const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _m = new Matrix4();
const _q = new Quaternion();
const _up = new Vector3(0, 1, 0);

const EMPTY = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
EMPTY.needsUpdate = true;
/** The garden's painted insects (scripts/garden/insects.mjs) */
const insects = texture(EMPTY);
let loading: Promise<void> | null = null;
const loadInsects = () =>
	(loading ??= (async () => {
		const loader = new ImageBitmapLoader();
		loader.setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' });
		const bitmap = await loader.loadAsync('/assets/garden/insects.webp');
		const map = new Texture(bitmap as unknown as HTMLImageElement);
		map.flipY = false;
		map.colorSpace = SRGBColorSpace;
		map.generateMipmaps = true;
		map.minFilter = LinearMipmapLinearFilter;
		map.anisotropy = 8;
		map.needsUpdate = true;
		insects.value = map;
	})().catch((error) => console.warn('[Pond] insects could not be loaded', error)));

/** On screen, with a margin (-1..1 inside) */
const onScreen = (point: Vector3, camera: PerspectiveCamera, margin = 0) => {
	_v.copy(point).project(camera);
	return Math.abs(_v.x) < 1 + margin && Math.abs(_v.y) < 1 + margin && _v.z < 1;
};

/** A point on the water just past an edge of the screen, around `near`'s depth (the side picked, or the nearest) */
const pastEdge = (camera: PerspectiveCamera, out: Vector3, side?: number) => {
	const chosen = side ?? Math.floor(Math.random() * 4);
	const t = between(-0.8, 0.8);
	const [x, y] = [
		[1.25, t],
		[-1.25, t],
		[t, 1.2],
		[t, -1.25]
	][chosen];
	_v.set(x, y, 0.5).unproject(camera);
	_a.copy(camera.position);
	const dir = _v.sub(_a).normalize();
	const distance = -_a.y / Math.min(dir.y, -0.05);
	return out.copy(_a).addScaledVector(dir, distance);
};

// ---- Pond skaters ----

type Strider = { x: number; z: number; vx: number; vz: number; heading: number; turn: number; next: number; press: number; fled: number; on: boolean };

class Striders {
	public readonly mesh: Mesh;
	private readonly list: Strider[] = [];
	private readonly data = new Float32Array(MAX_STRIDERS * 4);
	private readonly attribute = new InstancedBufferAttribute(this.data, 4);
	private wanted = 0;
	public caster: NodeMaterial | null = null;

	constructor(
		private readonly ripples: Ripples,
		private readonly maps: PondMaps
	) {
		const geometry = new InstancedBufferGeometry();
		geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
		geometry.setAttribute('cornerX', new BufferAttribute(new Float32Array([-1, 1, 1, -1]), 1));
		geometry.setAttribute('cornerY', new BufferAttribute(new Float32Array([-1, -1, 1, 1]), 1));
		geometry.setIndex([0, 1, 2, 0, 2, 3]);
		geometry.setAttribute('strider', this.attribute);
		geometry.instanceCount = MAX_STRIDERS;
		this.mesh = new Mesh(geometry, this.material());
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 2;
		for (let i = 0; i < MAX_STRIDERS; i++) this.list.push({ x: 0, z: 0, vx: 0, vz: 0, heading: 0, turn: 0, next: 0, press: 0, fled: 0, on: false });
	}

	public setCount(count: number) {
		this.wanted = count;
	}

	/** Away from a point (the pointer near, a drop) : a quick stroke */
	public flee(x: number, z: number, reach: number) {
		this.list.forEach((s) => {
			// (once off, it keeps its course a moment : the pointer still near does not jerk it about every frame)
			if (!s.on || s.fled > 0) return;
			const dx = s.x - x;
			const dz = s.z - z;
			const d = Math.hypot(dx, dz);
			if (d > reach) return;
			s.heading = Math.atan2(dx, dz) + between(-0.5, 0.5);
			s.fled = 0.5;
			// (a long dart : well away from the pointer before it slows)
			this.stroke(s, between(1.5, 1.95));
			s.next = Math.max(s.next, 1.4);
		});
	}

	private stroke(s: Strider, speed: number) {
		s.vx = Math.sin(s.heading) * speed;
		s.vz = Math.cos(s.heading) * speed;
		s.next = between(0.5, 1.8);
		// (its middle legs row : two small pushes on the water)
		const c = Math.cos(s.heading);
		const n = Math.sin(s.heading);
		[STRIDER_LEGS[2], STRIDER_LEGS[3]].forEach(([lx, ly]) => {
			this.ripples.push(s.x + c * lx + n * ly, s.z - n * lx + c * ly, 0.007, -0.0007);
		});
	}

	/** Open water (it glides under the pads, the flowers, the fallen leaves : only the ice stops it) */
	private free(x: number, z: number, threshold: number) {
		return iceAt(x, z, threshold) <= 0.3;
	}

	public update(delta: number, camera: PerspectiveCamera, threshold: number) {
		this.list.forEach((s, i) => {
			const wanted = i < this.wanted;
			if (!s.on) {
				if (!wanted) {
					s.press = Math.max(0, s.press - delta * 2);
					return;
				}
				// (comes in from past an edge, toward the middle)
				pastEdge(camera, _b);
				if (!this.free(_b.x, _b.z, threshold)) return;
				s.x = _b.x;
				s.z = _b.z;
				pastEdge(camera, _c, 0);
				_v.set(0, 0, 0.5).unproject(camera).sub(camera.position).normalize();
				const middle = _a.copy(camera.position).addScaledVector(_v, -camera.position.y / _v.y);
				s.heading = Math.atan2(middle.x - s.x, middle.z - s.z) + between(-0.4, 0.4);
				this.stroke(s, between(0.4, 0.6));
				s.turn = s.heading;
				s.on = true;
				s.press = 1;
			}
			s.next -= delta;
			s.fled = Math.max(0, s.fled - delta);
			if (s.next <= 0) {
				s.heading += between(-1.2, 1.2);
				this.stroke(s, between(0.2, 0.45));
			}
			// (gliding, slowed by the water)
			const drag = Math.exp(-delta * 2.6);
			s.vx *= drag;
			s.vz *= drag;
			const x = s.x + s.vx * delta;
			const z = s.z + s.vz * delta;
			if (this.free(x, z, threshold)) {
				s.x = x;
				s.z = z;
			} else {
				s.heading += Math.PI + between(-0.6, 0.6);
				s.vx *= -0.3;
				s.vz *= -0.3;
				s.next = Math.min(s.next, 0.15);
			}
			// (it turns to face where it glides : quickly, never at a snap)
			const speed = Math.hypot(s.vx, s.vz);
			if (speed > 0.03) {
				const aim = Math.atan2(s.vx, s.vz);
				const off = Math.atan2(Math.sin(aim - s.turn), Math.cos(aim - s.turn));
				s.turn += off * (1 - Math.exp(-delta * 10));
			}
			s.press = wanted ? Math.min(1, s.press + delta * 2) : Math.max(0, s.press - delta * 2);
			_c.set(s.x, 0, s.z);
			// (the water froze under it : it is gone)
			if (!onScreen(_c, camera, 0.35) || (!wanted && s.press <= 0) || iceAt(s.x, s.z, threshold) > 0.3) s.on = false;
		});
		const slots = pu.striders.array as Vector4[];
		this.list.forEach((s, i) => {
			const press = s.on ? s.press : 0;
			slots[i].set(s.x, s.z, s.turn, press);
			this.data.set([s.x, s.z, s.turn, press], i * 4);
		});
		this.attribute.needsUpdate = true;
	}

	private material() {
		const material = new NodeMaterial();
		material.transparent = true;
		material.depthWrite = false;
		// (its quad faces down : seen from above, its back)
		material.side = DoubleSide;
		const corner = vec2(attribute('cornerX', 'float'), attribute('cornerY', 'float'));
		const s = attribute('strider', 'vec4');
		const reach = 0.05 * STRIDER_SCALE;
		const c = cos(s.z);
		const n = sin(s.z);
		const local = corner.mul(reach).mul(step01(s.w));
		const at = vec2(s.x, s.y);
		// (just over the water, under all that floats : it passes beneath the pads, the flowers, the fallen leaves)
		const height = this.ripples.heightAt(at as Vec2, true).max(0);
		const world = vec3(at.x.add(c.mul(local.x)).add(n.mul(local.y)), height.add(0.001), at.y.sub(n.mul(local.x)).add(c.mul(local.y)));
		material.positionNode = world;
		const vLocal = varying(corner.mul(reach / STRIDER_SCALE));
		const k = STRIDER_SCALE;

		/** Its outline : the legs (thin, from the body to a knee, from the knee to the foot), the body, the head */
		const shape = () => {
			const p = vLocal as unknown as Vec2;
			// Its legs : from the body to a knee, from the knee to the foot
			const segment = (a: [number, number], b: [number, number]) => {
				const pa = p.sub(vec2(...a));
				const ba = vec2(b[0] - a[0], b[1] - a[1]);
				const t = clamp(dot(pa, ba).div(dot(ba, ba)), 0, 1);
				return length(pa.sub(ba.mul(t)));
			};
			const knees: [number, number][] = [
				[0.005, 0.011],
				[-0.005, 0.011],
				[0.018, 0.016],
				[-0.018, 0.016],
				[0.017, -0.013],
				[-0.017, -0.013]
			];
			const roots: [number, number][] = [
				[0.0018, 0.006],
				[-0.0018, 0.006],
				[0.0022, 0.001],
				[-0.0022, 0.001],
				[0.0022, -0.002],
				[-0.0022, -0.002]
			];
			let legs = float(1) as Float;
			STRIDER_LEGS.forEach(([x, y], i) => {
				legs = min(legs, min(segment(roots[i], knees[i]), segment(knees[i], [x / k, y / k]))) as Float;
			});
			const body = length(p.sub(vec2(0, -0.002)).div(vec2(0.0036, 0.0135))).sub(1).mul(0.0036);
			const head = length(p.sub(vec2(0, 0.0125)).div(vec2(0.0024, 0.003))).sub(1).mul(0.0024);
			const aa = fwidth(p.x).mul(1.2);
			// (its legs at least a pixel wide : thinner, they flickered out of sight)
			const legWidth = max(float(0.0009), aa.mul(0.8));
			const legCover = smoothstep(legWidth.add(aa), legWidth.sub(aa), legs);
			const bodyCover = smoothstep(aa, aa.negate(), min(body, head));
			return { cover: max(legCover.mul(0.9), bodyCover), bodyCover, p };
		};

		material.fragmentNode = Fn(() => {
			const { cover, bodyCover, p } = shape();
			If(cover.lessThan(0.01), () => {
				Discard();
			});
			const stripe = smoothstep(0.0012, 0.0004, abs(p.x)).mul(bodyCover);
			const albedo = mix(vec3(0.06, 0.05, 0.045), vec3(0.32, 0.29, 0.22), stripe.mul(0.5));
			const sunlit = shadeAt(this.maps, positionWorld.xz as Vec2).mul(sunlightAt(positionWorld as unknown as Vec3, 0.006, 0.01));
			const toEye = normalize(cameraPosition.sub(positionWorld));
			const half = normalize(pu.sunDirection.add(toEye));
			const shine = pow(saturate(half.y), 30).mul(0.6).mul(sunlit);
			const lit = albedo.mul(pu.sunColor.mul(sunlit.mul(0.25)).add(pu.skyZenith.mul(0.5))).add(pu.sunColor.mul(shine.mul(bodyCover).mul(0.12)));
			return vec4(grade(lit as Vec3), cover);
		})();
		this.caster = casterMaterial(material.positionNode ?? undefined, () => {
			If(shape().cover.lessThan(0.5), () => {
				Discard();
			});
		});
		return material;
	}

	public dispose() {
		this.mesh.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}

/** 1 above 0 : a hidden skater's quad shrinks to nothing */
const step01 = (value: Float) => smoothstep(0, 0.05, value);

// ---- Dragonflies, damselflies, a butterfly ----

type FlierLook = {
	wings: number;
	body: number;
	glass: boolean;
	/** The pale of its body tinted so (the darters, the damselflies) ; none : as painted */
	tint?: [number, number, number];
	bodySize: [number, number];
	joint: number;
	/** Wingspan (m), its beat (rest angle, sweep, per second), its wings at rest (angle) */
	span: number;
	beat: [number, number, number];
	rest: number;
	flight: 'dart' | 'drift' | 'flutter';
	speed: number;
};

const FLIERS = {
	/** Libellule déprimée : a broad powder-blue body */
	depressa: { wings: 5, body: 10, glass: true, tint: [0.55, 0.72, 0.92], bodySize: [0.26, 0.9], joint: 0.27, span: 0.078, beat: [-0.15, 0.4, 42], rest: 0.04, flight: 'dart', speed: 0.5 },
	/** Libellule écarlate : scarlet */
	scarlet: { wings: 5, body: 10, glass: true, tint: [1, 0.16, 0.08], bodySize: [0.26, 0.9], joint: 0.27, span: 0.068, beat: [-0.15, 0.4, 44], rest: 0.04, flight: 'dart', speed: 0.48 },
	/** Agrion élégant : black, a blue tail light */
	elegans: { wings: 7, body: 15, glass: true, tint: [0.3, 0.55, 0.9], bodySize: [0.14, 1], joint: 0.35, span: 0.05, beat: [-0.1, 0.5, 30], rest: -1.35, flight: 'drift', speed: 0.24 },
	/** Agrion jouvencelle : blue ringed with black */
	puella: { wings: 7, body: 15, glass: true, tint: [0.35, 0.68, 1], bodySize: [0.14, 1], joint: 0.35, span: 0.048, beat: [-0.1, 0.5, 30], rest: -1.35, flight: 'drift', speed: 0.22 },
	/** Paon-du-jour, out on a mild winter day */
	peacock: { wings: 2, body: 8, glass: false, bodySize: [0.24, 0.64], joint: 0.05, span: 0.06, beat: [-0.3, 1.75, 12], rest: 0.25, flight: 'flutter', speed: 0.32 }
} satisfies Record<string, FlierLook>;

type FlierName = keyof typeof FLIERS;

const SEASON_FLIERS: Record<Season, FlierName[]> = {
	spring: ['depressa'],
	summer: ['scarlet', 'elegans'],
	autumn: ['puella'],
	winter: ['peacock']
};

const sheet = (x0: number, x1: number) => {
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(new Float32Array([x0, -0.5, 0, x1, -0.5, 0, x1, 0.5, 0, x0, 0.5, 0]), 3));
	geometry.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
	geometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
	geometry.setIndex([0, 1, 2, 0, 2, 3]);
	return geometry;
};

class Flier {
	public readonly group = new Group();
	public state: 'away' | 'flying' | 'perched' = 'away';
	public leaving = false;
	private look: FlierLook = FLIERS.depressa;
	private readonly right: Mesh;
	private readonly left: Mesh;
	private readonly body: Mesh;
	private readonly wingsCell = uniform(5);
	private readonly bodyCell = uniform(10);
	private readonly tint = uniform(new Vector3(1, 1, 1));
	private readonly tinted = uniform(0);
	private readonly painted: NodeMaterial;
	private readonly glass: NodeMaterial;
	private readonly from = new Vector3();
	private readonly to = new Vector3();
	private readonly way = new Vector3(0, 0, -1);
	private readonly before = new Vector3();
	private progress = 0;
	private duration = 1;
	private rest = 0;
	private heading = 0;
	private flap = 0;
	private readonly seed = Math.random() * 10;

	constructor(
		private readonly maps: PondMaps,
		shadows: Shadows
	) {
		this.painted = this.wingMaterial(false);
		this.glass = this.wingMaterial(true);
		const wing = sheet(0, 0.5);
		this.right = new Mesh(wing, this.glass);
		this.left = new Mesh(wing, this.glass);
		this.left.scale.x = -1;
		this.body = new Mesh(sheet(-0.5, 0.5), this.bodyMaterial());
		[this.right, this.left, this.body].forEach((mesh) => {
			mesh.frustumCulled = false;
			mesh.renderOrder = 3;
		});
		this.group.add(this.right, this.left, this.body);
		this.group.visible = false;
		const wingShadow = casterMaterial(undefined, () => {
			this.cut(this.wingsCell);
		});
		shadows.cast(this.right, wingShadow);
		shadows.cast(this.left, wingShadow);
		shadows.cast(
			this.body,
			casterMaterial(undefined, () => {
				this.cut(this.bodyCell);
			})
		);
	}

	public become(name: FlierName) {
		const look: FlierLook = FLIERS[name];
		this.look = look;
		this.wingsCell.value = look.wings;
		this.bodyCell.value = look.body;
		this.tinted.value = look.tint ? 1 : 0;
		if (look.tint) this.tint.value.set(...look.tint);
		const material = look.glass ? this.glass : this.painted;
		this.right.material = this.left.material = material;
		this.right.renderOrder = this.left.renderOrder = look.glass ? 4 : 3;
		this.body.scale.set(look.bodySize[0], look.bodySize[1], 1);
		this.body.position.set(0, -look.joint, 0.01);
		this.group.scale.setScalar(look.span);
	}

	/** Flies to a perch from where it is, or from past an edge of the screen */
	public flyTo(perch: Vector3, camera: PerspectiveCamera) {
		if (this.state === 'away') {
			pastEdge(camera, this.from).setY(between(0.2, 0.45));
			this.group.position.copy(this.from);
			this.before.copy(this.from);
			this.group.visible = true;
		} else this.from.copy(this.group.position);
		this.to.copy(perch);
		this.leaving = false;
		this.start();
	}

	public leave(camera: PerspectiveCamera) {
		if (this.state === 'away' || this.leaving) return;
		this.from.copy(this.group.position);
		pastEdge(camera, this.to).setY(between(0.3, 0.6));
		this.leaving = true;
		this.start();
	}

	private start() {
		this.state = 'flying';
		this.progress = 0;
		this.duration = Math.max(2.4, this.from.distanceTo(this.to) / this.look.speed);
	}

	public get perchedAt() {
		return this.state === 'perched' ? this.group.position : null;
	}

	public get resting() {
		return this.rest;
	}

	public update(delta: number, time: number) {
		if (this.state === 'away') return;
		const { flight, beat } = this.look;
		const flying = this.state === 'flying';
		if (flying) {
			this.progress = Math.min(1, this.progress + delta / this.duration);
			const t = this.progress;
			const loose = Math.sin(Math.PI * Math.min(1, t * 1.05)) ** 0.8;
			let eased = t * t * (3 - 2 * t);
			let side = 0;
			let up = 0;
			if (flight === 'dart') {
				// (a glide, a long hover, a glide down to the perch)
				const ease = (x: number) => x * x * (3 - 2 * x);
				eased = t < 0.38 ? 0.55 * ease(t / 0.38) : t < 0.62 ? 0.55 + 0.04 * ease((t - 0.38) / 0.24) : 0.59 + 0.41 * ease((t - 0.62) / 0.38);
				side = (Math.sin(time * 1.7 + this.seed) * 0.012 + Math.sin(time * 5 + this.seed) * 0.003) * loose;
				up = (0.05 + Math.sin(time * 1.3 + this.seed) * 0.01) * loose;
			} else if (flight === 'drift') {
				side = (Math.sin(time * 2.3 + this.seed) * 0.05 + Math.sin(time * 7 + this.seed * 2) * 0.008) * loose;
				up = (0.06 + Math.sin(time * 3.1 + this.seed) * 0.02) * loose;
			} else {
				side = (Math.sin(time * 1.9 + this.seed) * 0.12 + Math.sin(time * 4.3) * 0.03) * loose;
				up = (0.12 + Math.sin(time * 2.7 + this.seed) * 0.05 + Math.sin(time * 9) * 0.01) * loose;
			}
			_a.copy(this.to).sub(this.from).setY(0).normalize();
			_b.crossVectors(_a, _up);
			this.group.position.lerpVectors(this.from, this.to, eased).addScaledVector(_b, side).addScaledVector(_up, up);
			if (t >= 1) {
				if (this.leaving) {
					this.state = 'away';
					this.group.visible = false;
					return;
				}
				this.state = 'perched';
				this.rest = between(6, 14);
				this.heading = between(-Math.PI, Math.PI);
			}
		} else this.rest -= delta;

		// Facing where it flies, level once perched
		const moved = _c.copy(this.group.position).sub(this.before);
		this.before.copy(this.group.position);
		if (flying && moved.lengthSq() > 1e-10) this.way.lerp(moved.setY(moved.y * 0.3).normalize(), 1 - Math.exp(-delta * 10)).normalize();
		const forward = flying ? _a.copy(this.way).setY(this.way.y * 0.4).normalize() : _a.set(Math.sin(this.heading), 0, Math.cos(this.heading));
		const right = _b.crossVectors(forward, _up).normalize();
		const top = _c.crossVectors(right, forward).normalize();
		_m.makeBasis(right, forward, top);
		_q.setFromRotationMatrix(_m);
		this.group.quaternion.slerp(_q, 1 - Math.exp(-delta * (flying ? 12 : 6)));

		// Its wings : beating in flight, still (spread, or closed over it) once perched
		const phase = time * beat[2] + this.seed * 7;
		const glide = flight === 'flutter' ? MathUtils.smoothstep(Math.sin(time * 1.1 + this.seed * 11), 0.72, 0.95) : 0;
		const swing = flying ? MathUtils.lerp(beat[0] + beat[1] * (0.5 + 0.5 * Math.sin(phase)), beat[0] + beat[1] * 0.7, glide) : this.look.rest;
		this.flap = MathUtils.damp(this.flap, swing, flying ? 80 : 6, delta);
		this.right.rotation.set(0, -this.flap, 0);
		this.left.rotation.set(0, this.flap, 0);
	}

	public hide() {
		this.state = 'away';
		this.group.visible = false;
	}

	private cut(cell: typeof this.wingsCell) {
		const inCell = uv() as Vec2;
		const painted = insects.sample(cellUV(cell as unknown as Float, inCell));
		If(insideCell(inCell).not().or(painted.a.lessThan(0.5)), () => {
			Discard();
		});
		return painted;
	}

	private lit(albedo: Vec3, sheen: number) {
		const toEye = normalize(cameraPosition.sub(positionWorld));
		const facing = normalize(normalWorld);
		const n = facing.mul(dot(facing, toEye).lessThan(0).select(-1, 1)) as Vec3;
		const sunlit = shadeAt(this.maps, positionWorld.xz as Vec2).mul(sunlightAt(positionWorld as unknown as Vec3, 0.006, 0.008));
		const sky = pu.skyZenith.mul(0.45).add(pu.skyHorizon.mul(0.45));
		const sun = pu.sunColor.mul(saturate(dot(n, pu.sunDirection)).mul(sunlit).mul(0.4));
		const half = normalize(pu.sunDirection.add(toEye));
		const glint = pow(saturate(dot(n, half)), 14).mul(sheen).mul(sunlit);
		return albedo.mul(sky.add(sun)).add(pu.sunColor.mul(glint).mul(0.25)) as Vec3;
	}

	private wingMaterial(glass: boolean) {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		if (glass) {
			// (a tint over what is under it : its veins darker, a sheen where the sun catches it)
			multiplied(material);
			material.fragmentNode = Fn(() => vec4(this.cut(this.wingsCell).rgb.mul(0.92).add(0.08), 1))();
		} else material.fragmentNode = Fn(() => vec4(grade(this.lit(this.cut(this.wingsCell).rgb as Vec3, 0.9)), 1))();
		return material;
	}

	private bodyMaterial() {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		material.fragmentNode = Fn(() => {
			const painted = this.cut(this.bodyCell).rgb;
			const pale = smoothstep(0.45, 0.8, max(painted.r, max(painted.g, painted.b)));
			const albedo = mix(painted, painted.mul(this.tint).mul(1.15), pale.mul(this.tinted));
			return vec4(grade(this.lit(albedo as Vec3, 0.6)), 1);
		})();
		return material;
	}

	public dispose() {
		this.right.geometry.dispose();
		this.body.geometry.dispose();
		this.painted.dispose();
		this.glass.dispose();
		(this.body.material as NodeMaterial).dispose();
	}
}

// ---- Snow thrown up by a click ----

const CHUNKS = 48;

class Chunks {
	public readonly mesh: Mesh;
	private readonly data = new Float32Array(CHUNKS * 4);
	private readonly attribute = new InstancedBufferAttribute(this.data, 4);
	private readonly list = Array.from({ length: CHUNKS }, () => ({ p: new Vector3(), v: new Vector3(), life: 0, size: 0 }));
	private next = 0;

	constructor() {
		const geometry = new InstancedBufferGeometry();
		geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
		geometry.setAttribute('cornerX', new BufferAttribute(new Float32Array([-1, 1, 1, -1]), 1));
		geometry.setAttribute('cornerY', new BufferAttribute(new Float32Array([-1, -1, 1, 1]), 1));
		geometry.setIndex([0, 1, 2, 0, 2, 3]);
		geometry.setAttribute('chunk', this.attribute);
		geometry.instanceCount = CHUNKS;
		this.mesh = new Mesh(geometry, this.material());
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 2;
	}

	public burst(x: number, z: number, radius: number) {
		const count = 9;
		for (let i = 0; i < count; i++) {
			const chunk = this.list[this.next];
			this.next = (this.next + 1) % CHUNKS;
			const a = Math.random() * Math.PI * 2;
			const r = Math.sqrt(Math.random()) * radius * 0.8;
			chunk.p.set(x + Math.sin(a) * r, 0.01, z + Math.cos(a) * r);
			const out = between(0.08, 0.22);
			chunk.v.set(Math.sin(a) * out, between(0.15, 0.4), Math.cos(a) * out);
			chunk.life = 1;
			chunk.size = between(0.004, 0.01);
		}
	}

	public update(delta: number) {
		this.list.forEach((chunk, i) => {
			if (chunk.life > 0) {
				chunk.v.y -= 4.5 * delta;
				chunk.p.addScaledVector(chunk.v, delta);
				if (chunk.p.y < 0.004) {
					chunk.p.y = 0.004;
					chunk.v.set(0, 0, 0);
					chunk.life -= delta * 2.2;
				}
			}
			const size = chunk.life > 0 ? chunk.size * Math.min(1, chunk.life * 2) : 0;
			this.data.set([chunk.p.x, chunk.p.y, chunk.p.z, size], i * 4);
		});
		this.attribute.needsUpdate = true;
	}

	private material() {
		const material = new NodeMaterial();
		const corner = vec2(attribute('cornerX', 'float'), attribute('cornerY', 'float'));
		const chunk = attribute('chunk', 'vec4');
		const at = chunk.xyz;
		const toEye = normalize(cameraPosition.sub(at));
		const right = normalize(vec3(toEye.z, 0, toEye.x.negate()));
		const up = normalize(vec3(0, 1, 0).sub(toEye.mul(toEye.y)));
		material.positionNode = at.add(right.mul(corner.x.mul(chunk.w))).add(up.mul(corner.y.mul(chunk.w)));
		const vCorner = varying(corner);
		material.fragmentNode = Fn(() => {
			const p = vCorner as unknown as Vec2;
			const angle = atan(p.x, p.y);
			const lumpy = float(0.8).add(sin(angle.mul(5).add(chunk.x.mul(300))).mul(0.12));
			If(length(p).greaterThan(lumpy), () => {
				Discard();
			});
			const shade = float(1).sub(length(p.sub(vec2(-0.3, 0.3))).mul(0.25));
			const lit = pu.skyZenith.mul(0.6).add(pu.skyHorizon.mul(0.55)).add(pu.sunColor.mul(0.15)).mul(shade);
			return vec4(grade(lit as Vec3), 1);
		})();
		return material;
	}

	public dispose() {
		this.mesh.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}

// ---- Fireflies, by night, in every season : each glowing, and again in the water under it ----

/** As many as light the water : each one seen lights it */
const FIREFLIES = MAX_GLOWS;
/** Those resting on the plants, as in the garden's grass : still, breathing their light, now and then going out */
const RESTING = 26;

class Fireflies {
	public readonly mesh: Mesh;
	private readonly data = new Float32Array((FIREFLIES * 2 + RESTING) * 4);
	private readonly attribute = new InstancedBufferAttribute(this.data, 4);
	private readonly list = Array.from({ length: FIREFLIES }, () => ({
		home: new Vector3(),
		seed: Math.random() * 100,
		placed: false,
		/** Its own light coming and going (0..1) : out of sight, it dims before it moves elsewhere, then glows again */
		lit: 0,
		leaving: false
	}));
	private readonly resting = Array.from({ length: RESTING }, () => ({ at: new Vector3(), seed: Math.random() * 100, lit: 0, placed: false }));
	public wanted = 0;
	private shown = 0;

	constructor(private readonly perches: () => [number, number, number][]) {
		const geometry = new InstancedBufferGeometry();
		geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
		geometry.setAttribute('cornerX', new BufferAttribute(new Float32Array([-1, 1, 1, -1]), 1));
		geometry.setAttribute('cornerY', new BufferAttribute(new Float32Array([-1, -1, 1, 1]), 1));
		geometry.setIndex([0, 1, 2, 0, 2, 3]);
		geometry.setAttribute('glow', this.attribute);
		geometry.instanceCount = FIREFLIES * 2 + RESTING;
		this.mesh = new Mesh(geometry, this.material());
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 6;
	}

	public update(delta: number, time: number, camera: PerspectiveCamera) {
		this.shown = MathUtils.damp(this.shown, this.wanted, 1.2, delta);
		this.list.forEach((fly, i) => {
			_c.copy(fly.home);
			// (gone from sight : it dims where it is, and only once dark does it move elsewhere : never a light that
			// vanishes or appears at once)
			if (fly.placed && !onScreen(_c, camera, 0.3)) fly.leaving = true;
			if (!fly.placed || (fly.leaving && fly.lit < 0.01)) {
				// (somewhere in sight, low over the water)
				_v.set(between(-0.9, 0.9), between(-0.8, 0.8), 0.5).unproject(camera).sub(camera.position).normalize();
				fly.home.copy(camera.position).addScaledVector(_v, -camera.position.y / _v.y).setY(between(0.08, 0.4));
				fly.placed = true;
				fly.leaving = false;
				fly.lit = 0;
			}
			fly.lit = fly.leaving ? Math.max(0, fly.lit - delta / 0.8) : Math.min(1, fly.lit + delta / 1.6);
			const s = fly.seed;
			const x = fly.home.x + Math.sin(time * 0.31 + s) * 0.25 + Math.sin(time * 0.83 + s * 2) * 0.05;
			const z = fly.home.z + Math.cos(time * 0.27 + s * 1.3) * 0.25;
			const y = fly.home.y + Math.sin(time * 0.6 + s * 3) * 0.05;
			// (as in the garden : always aglow, now and then brighter ; never out)
			const pulse = Math.max(0, Math.sin(time * (0.9 + (i % 4) * 0.23) + s * 3)) ** 3;
			const eased = fly.lit * fly.lit * (3 - 2 * fly.lit);
			const bright = (0.35 + pulse * 0.85) * this.shown * eased;
			this.data.set([x, y, z, bright], i * 4);
			if (i < MAX_GLOWS) (pu.glows.array[i] as Vector4).set(x, y, z, bright);
			this.data.set([x, -y, z, bright * 0.35], (FIREFLIES + i) * 4);
		});
		const perches = this.perches();
		this.resting.forEach((fly, i) => {
			// (on a perch of a plant in sight ; out of sight, or its plant gone, it goes out and lights elsewhere)
			const gone = !fly.placed || !onScreen(fly.at, camera, 0.1) || !perches.some(([x, y, z]) => x === fly.at.x && y === fly.at.y && z === fly.at.z);
			if (gone && fly.lit < 0.01) {
				const seen = perches.filter(([x, y, z]) => onScreen(_c.set(x, y, z), camera, 0.05));
				const perch = seen.length ? seen[Math.floor(Math.random() * seen.length)] : null;
				fly.placed = !!perch;
				if (perch) fly.at.set(...perch);
			}
			fly.lit = gone ? Math.max(0, fly.lit - delta / 0.8) : Math.min(1, fly.lit + delta / 2);
			const s = fly.seed;
			// (as in the garden : a slow breath, and a longer while out now and then)
			const stay = MathUtils.smoothstep(Math.sin(time * (0.16 + (s % 1) * 0.22) + s * 40), -0.15, 0.55);
			const breath = Math.sin(time * (1.3 + (s % 0.7) * 1.2) + s * 20) * 0.22 + 0.78;
			const eased = fly.lit * fly.lit * (3 - 2 * fly.lit);
			this.data.set([fly.at.x, fly.at.y, fly.at.z, stay * breath * 0.6 * this.shown * eased], (FIREFLIES * 2 + i) * 4);
		});
		this.attribute.needsUpdate = true;
		this.mesh.visible = this.shown > 0.01;
	}

	private material() {
		const material = new NodeMaterial();
		material.transparent = true;
		material.depthWrite = false;
		material.depthTest = false;
		material.blending = AdditiveBlending;
		material.side = DoubleSide;
		const corner = vec2(attribute('cornerX', 'float'), attribute('cornerY', 'float'));
		const glow = attribute('glow', 'vec4');
		const at = glow.xyz;
		const toEye = normalize(cameraPosition.sub(at));
		const right = normalize(vec3(toEye.z, 0, toEye.x.negate()));
		const up = normalize(vec3(0, 1, 0).sub(toEye.mul(toEye.y)));
		// (a halo around it ; its reflection a little larger, blurred by the water)
		const size = float(0.07).mul(mix(float(1.4), float(1), step(0, at.y)));
		material.positionNode = at.add(right.mul(corner.x.mul(size))).add(up.mul(corner.y.mul(size)));
		const vCorner = varying(corner);
		material.fragmentNode = Fn(() => {
			const r = length(vCorner as unknown as Vec2);
			const light = pow(saturate(float(1).sub(r)), 4).mul(0.35).add(smoothstep(0.06, 0, r).mul(3));
			return vec4(vec3(1, 0.82, 0.36).mul(light.mul(glow.w)), 1);
		})();
		return material;
	}

	public dispose() {
		this.mesh.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}

// ---- All of them ----

export class PondFauna {
	public readonly group = new Group();
	private readonly striders: Striders;
	private readonly fliers: Flier[];
	private readonly chunks = new Chunks();
	private readonly fireflies: Fireflies;
	private night = false;
	private season: Season = 'spring';
	private nextFlier = 3;
	private camera: PerspectiveCamera | null = null;

	constructor(
		ripples: Ripples,
		maps: PondMaps,
		private readonly flora: Flora,
		shadows: Shadows
	) {
		void loadInsects();
		this.striders = new Striders(ripples, maps);
		this.fireflies = new Fireflies(() => this.flora.perches);
		if (this.striders.caster) shadows.cast(this.striders.mesh, this.striders.caster);
		shadows.cast(this.chunks.mesh, null);
		shadows.cast(this.fireflies.mesh, null);
		this.fliers = [new Flier(maps, shadows), new Flier(maps, shadows)];
		this.group.add(this.striders.mesh, this.chunks.mesh, this.fireflies.mesh, ...this.fliers.map((flier) => flier.group));
	}

	public setSeason(season: Season) {
		this.season = season;
		this.striders.setCount({ spring: 5, summer: 0, autumn: 4, winter: 2 }[season]);
		this.fliers.forEach((flier) => (this.camera ? flier.leave(this.camera) : flier.hide()));
		this.nextFlier = between(2.5, 5);
		this.glow();
	}

	/** By night the dragonflies rest, the fireflies come out, in every season as in the garden */
	public setNight(night: boolean) {
		this.night = night;
		if (night && this.camera) this.fliers.forEach((flier) => flier.leave(this.camera!));
		this.glow();
	}

	private glow() {
		this.fireflies.wanted = this.night ? 1 : 0;
	}

	/** The pointer passing at (x, z) on the water */
	public near(x: number, z: number) {
		// (felt from a little way off : the pointer need not be right on it)
		this.striders.flee(x, z, 0.2);
		if (!this.camera) return;
		this.fliers.forEach((flier) => {
			const at = flier.perchedAt;
			if (at && Math.hypot(at.x - x, at.z - z) < 0.16) flier.leave(this.camera!);
		});
	}

	/** A drop at (x, z) */
	public startle(x: number, z: number) {
		this.striders.flee(x, z, 0.3);
		this.near(x, z);
	}

	/** Snow broken at (x, z) */
	public burst(x: number, z: number, _time: number) {
		this.chunks.burst(x, z, 0.1);
		this.near(x, z);
	}

	public update(delta: number, time: number, camera: PerspectiveCamera) {
		this.camera = camera;
		const threshold = pu.iceThreshold.value;
		this.striders.update(delta, camera, threshold);
		this.chunks.update(delta);
		this.fireflies.update(delta, time, camera);

		// Now and then one comes to a perch in sight, stays a while, perches again or goes
		const kinds = SEASON_FLIERS[this.season];
		this.nextFlier -= delta;
		if (this.nextFlier <= 0 && !this.night) {
			this.nextFlier = between(6, 12);
			const free = this.fliers.find((flier) => flier.state === 'away');
			const perch = this.pickPerch(camera);
			if (free && perch) {
				free.become(kinds[Math.floor(Math.random() * kinds.length)]);
				free.flyTo(perch, camera);
			}
		}
		this.fliers.forEach((flier) => {
			if (flier.state === 'perched' && flier.resting <= 0) {
				const perch = Math.random() < 0.45 ? this.pickPerch(camera) : null;
				if (perch) flier.flyTo(perch, camera);
				else flier.leave(camera);
			}
			if (flier.perchedAt && !onScreen(flier.perchedAt, camera, 0.1)) flier.leave(camera);
			flier.update(delta, time);
		});
	}

	private pickPerch(camera: PerspectiveCamera) {
		const taken = this.fliers.map((flier) => flier.perchedAt).filter(Boolean) as Vector3[];
		const inSight = this.flora.perches.filter(([x, y, z]) => {
			_c.set(x, y, z);
			return onScreen(_c, camera, -0.2) && !taken.some((t) => t.distanceTo(_c) < 0.05);
		});
		if (!inSight.length) return null;
		const [x, y, z] = inSight[Math.floor(Math.random() * inSight.length)];
		return new Vector3(x, y, z);
	}

	public dispose() {
		this.striders.dispose();
		this.chunks.dispose();
		this.fireflies.dispose();
		this.fliers.forEach((flier) => flier.dispose());
	}
}
