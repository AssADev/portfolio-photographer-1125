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
	select,
	sin,
	smoothstep,
	sqrt,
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
	DoubleSide,
	Group,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	MathUtils,
	Matrix4,
	Mesh,
	NodeMaterial,
	PerspectiveCamera,
	Quaternion,
	Vector3,
	Vector4
} from 'three/webgpu';

import { between, ease } from '#utils/math.ts';

import { isDense } from '../garden/config';
import { fireflyGlow, restingGlow } from '../garden/dusk';
import type { Season } from '../garden/seasons';
import { type Float, type Vec2, type Vec3, multiplied } from '../garden/shared';
import { gardenImage, loadAtlas, standIn } from '../garden/textures';
import { cellUV, insideCell } from '../garden/world/atlases';
import { isHandheld } from '../utils/device';
import type { Flora } from './Flora';
import type { Ripples } from './Ripples';
import { type Shadows, casterMaterial, sunlightAt } from './Shadows';
import { iceAt } from './field';
import { MAX_GLOWS, MAX_STRIDERS, pu } from './looks';
import { type PondMaps, STRIDER_LEGS, STRIDER_SCALE, grade, shadeAt } from './water';

const _v = new Vector3();
const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _m = new Matrix4();
const _q = new Quaternion();
const _up = new Vector3(0, 1, 0);

const EMPTY = standIn(0, 0, 0, 0);
/** The garden's painted insects (scripts/garden/insects.mjs) */
const insects = texture(EMPTY);
/** For each pond made (after a GPU lost, the one before has nothing left to send to the next) */
const loadInsects = async () => {
	try {
		insects.value = await loadAtlas(gardenImage(isDense() && !isHandheld() ? 'insects' : 'insects-1k'));
	} catch (error) {
		console.warn('[Pond] insects could not be loaded', error);
	}
};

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

/**
 * A skater : where it is, how fast it slides, where it faces ; when it strokes next ; how much it presses on the water ;
 * a leap (how long it has flown of `hop`, how high it goes)
 */
type Strider = {
	/** Until its feet next stir the water as it glides (s) */
	wake: number;
	x: number;
	z: number;
	vx: number;
	vz: number;
	heading: number;
	turn: number;
	next: number;
	press: number;
	fled: number;
	on: boolean;
	air: number;
	hop: number;
	high: number;
	/** Since its last stroke (s) : its middle legs sweep back, then come forward again */
	rowed: number;
};

/** A stroke of its middle legs : how long the push and the coming back take (s), how far back they go (its own size) */
const ROW = { push: 0.1, back: 0.45, reach: 0.011 };

/**
 * How a skater goes, as they do : a stroke of its middle legs, a long dart, gliding on before it comes to rest ;
 * a pause, a twitch round ; now and then a leap. `stroke` its speeds (m/s), `drag` how fast the water stops it (1/s),
 * `pause` between strokes (s), `rest` the share of longer pauses and their length, `hops` the share of strokes that are
 * leaps, their length (s) and height (m)
 */
const STRIDE = {
	stroke: [0.55, 0.95],
	drag: 3.4,
	pause: [0.7, 1.6],
	rest: { share: 0.2, length: [1.6, 3] },
	twitch: 0.45,
	hops: { share: 0.07, length: [0.18, 0.26], high: [0.008, 0.016] },
	flee: { speed: [1.5, 1.85], strokes: 2 }
} as const;

class Striders {
	public readonly mesh: Mesh;
	private readonly list: Strider[] = [];
	private readonly data = new Float32Array(MAX_STRIDERS * 4);
	private readonly attribute = new InstancedBufferAttribute(this.data, 4);
	/** How high each is off the water (m), in a leap */
	private readonly lifts = new Float32Array(MAX_STRIDERS);
	private readonly liftAttribute = new InstancedBufferAttribute(this.lifts, 1);
	/** How far back its middle legs are swept (0 to 1), in a stroke */
	private readonly rows = new Float32Array(MAX_STRIDERS);
	private readonly rowAttribute = new InstancedBufferAttribute(this.rows, 1);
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
		geometry.setAttribute('lift', this.liftAttribute);
		geometry.setAttribute('row', this.rowAttribute);
		geometry.instanceCount = MAX_STRIDERS;
		this.mesh = new Mesh(geometry, this.material());
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 2;
		for (let i = 0; i < MAX_STRIDERS; i++)
			this.list.push({
				wake: 0,
				x: 0,
				z: 0,
				vx: 0,
				vz: 0,
				heading: 0,
				turn: 0,
				next: 0,
				press: 0,
				fled: 0,
				on: false,
				air: 0,
				hop: 0,
				high: 0,
				rowed: 9
			});
	}

	public setCount(count: number) {
		this.wanted = count;
	}

	/** Until each may come in (s) : the pond coming to be, they arrive one by one from past the edges */
	private readonly waits = new Float32Array(MAX_STRIDERS);

	/** None on the water, none coming until `enter` */
	public hold() {
		this.list.forEach((s) => {
			s.on = false;
			s.press = 0;
		});
		this.waits.fill(Infinity);
	}

	/** They come in, one by one, from past the edges, after `delay` (s) */
	public enter(delay: number) {
		for (let i = 0; i < MAX_STRIDERS; i++) this.waits[i] = delay + i * 0.8 + Math.random() * 0.6;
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
			// (off at once, in a leap or a burst of quick strokes : well away from the pointer)
			this.stroke(s, between(...STRIDE.flee.speed), Math.random() < 0.4);
			s.next = between(0.22, 0.3);
			s.fled = STRIDE.flee.strokes;
		});
	}

	/** A stroke of its middle legs : two small pushes on the water, a dart ; or a leap off it */
	private stroke(s: Strider, speed: number, leap = false) {
		s.vx = Math.sin(s.heading) * speed;
		s.vz = Math.cos(s.heading) * speed;
		s.turn = s.heading - Math.atan2(Math.sin(s.heading - s.turn), Math.cos(s.heading - s.turn)) * 0.35;
		const resting = Math.random() < STRIDE.rest.share;
		s.next = resting ? between(...STRIDE.rest.length) : between(...STRIDE.pause);
		s.rowed = 0;
		const c = Math.cos(s.heading);
		const n = Math.sin(s.heading);
		[STRIDER_LEGS[2], STRIDER_LEGS[3]].forEach(([lx, ly]) => {
			this.ripples.push(
				s.x + c * lx + n * ly,
				s.z - n * lx + c * ly,
				leap ? 0.015 : 0.013,
				leap ? -0.0022 : -0.0017
			);
		});
		if (leap) {
			s.hop = between(...STRIDE.hops.length);
			s.air = 0;
			s.high = between(...STRIDE.hops.high);
			// (it flies farther than it slides)
			s.vx *= 0.75;
			s.vz *= 0.75;
		}
	}

	/** Where it is in a leap : 0 on the water, up to 1 at its height */
	private lift(s: Strider) {
		if (s.hop <= 0) return 0;
		const t = s.air / s.hop;
		return 4 * t * (1 - t);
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
				if (this.waits[i] > 0) {
					this.waits[i] -= delta;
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
			if (!wanted) s.next = Math.min(s.next, 0.6);
			// (in a leap : through the air, unslowed, then down with a ring)
			if (s.hop > 0) {
				s.air += delta;
				if (s.air >= s.hop) {
					s.hop = 0;
					this.ripples.push(s.x, s.z, 0.016, -0.0016);
				}
			}
			if (s.next <= 0 && s.hop <= 0) {
				if (s.fled > 1) {
					// (fleeing : a burst of quick strokes, the same way)
					s.fled -= 1;
					s.heading += between(-0.25, 0.25);
					this.stroke(s, between(...STRIDE.flee.speed) * 0.8);
					if (s.fled > 1) s.next = between(0.22, 0.3);
					// (its last stroke away : it may take fright again at once)
					else s.fled = 0;
				} else if (!wanted) {
					// (its season over : off, stroke after stroke, out of sight)
					_v.set(s.x, 0, s.z).project(camera);
					const far = Math.max(Math.abs(_v.x), Math.abs(_v.y), 0.05);
					_v.set((_v.x / far) * 1.8, (_v.y / far) * 1.8, 0.5)
						.unproject(camera)
						.sub(camera.position);
					const reach = -camera.position.y / Math.min(_v.y, -1e-3);
					s.heading =
						Math.atan2(camera.position.x + _v.x * reach - s.x, camera.position.z + _v.z * reach - s.z) +
						between(-0.2, 0.2);
					this.stroke(s, STRIDE.stroke[1]);
					s.next = between(0.35, 0.6);
				} else {
					s.fled = 0;
					// (a stroke, or now and then a twitch round on the spot)
					if (Math.random() < 0.15) {
						s.heading += between(-STRIDE.twitch, STRIDE.twitch) * 2;
						s.next = between(...STRIDE.pause) * 0.7;
						s.turn += Math.atan2(Math.sin(s.heading - s.turn), Math.cos(s.heading - s.turn)) * 0.6;
					} else {
						s.heading += between(-1.1, 1.1);
						this.stroke(s, between(...STRIDE.stroke), Math.random() < STRIDE.hops.share);
					}
				}
			}
			// (on the water it glides on, slowing smoothly to a stop ; in the air, hardly slowed)
			const drag = Math.exp(-delta * (s.hop > 0 ? 0.6 : STRIDE.drag));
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
			s.rowed += delta;
			// (gliding, its feet stir the water : faint rings trailing from them, fewer as it slows)
			const speed = Math.hypot(s.vx, s.vz);
			s.wake -= delta;
			if (s.hop <= 0 && s.press > 0.5 && speed > 0.1 && s.wake <= 0) {
				s.wake = 0.07;
				const c = Math.cos(s.turn);
				const n = Math.sin(s.turn);
				const strength = -0.0008 * Math.min(1, speed / 0.6);
				[STRIDER_LEGS[0], STRIDER_LEGS[1], STRIDER_LEGS[4], STRIDER_LEGS[5]].forEach(([lx, ly]) => {
					this.ripples.push(s.x + c * lx + n * ly, s.z - n * lx + c * ly, 0.011, strength);
				});
			}
			// (it turns to face where it goes : briskly, never at a snap)
			const off = Math.atan2(Math.sin(s.heading - s.turn), Math.cos(s.heading - s.turn));
			s.turn += off * (1 - Math.exp(-delta * 11));
			// (the water freezing under it : it fades away gently)
			const frozen = iceAt(s.x, s.z, threshold) > 0.3;
			s.press = frozen ? s.press - delta * 0.9 : Math.min(1, s.press + delta * 2);
			_c.set(s.x, 0, s.z);
			if (!onScreen(_c, camera, wanted ? 0.35 : 0.08) || s.press <= 0) s.on = false;
		});
		const slots = pu.striders.array as Vector4[];
		this.list.forEach((s, i) => {
			const press = s.on ? s.press : 0;
			const lift = this.lift(s);
			// (off the water its feet press nothing : the dimples go, their shadows with them)
			slots[i].set(s.x, s.z, s.turn, press * Math.max(0, 1 - lift * 3));
			this.data.set([s.x, s.z, s.turn, press], i * 4);
			this.lifts[i] = lift * s.high;
			// (swept back in a quick push, brought forward again slowly as it glides)
			const push = MathUtils.smoothstep(s.rowed, 0, ROW.push);
			this.rows[i] = s.rowed < ROW.push ? push : 1 - MathUtils.smoothstep(s.rowed, ROW.push, ROW.push + ROW.back);
		});
		this.attribute.needsUpdate = true;
		this.liftAttribute.needsUpdate = true;
		this.rowAttribute.needsUpdate = true;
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
		const lifted = attribute('lift', 'float');
		// (in a leap it seems to come nearer : a little larger, as it rises)
		const local = corner.mul(reach).mul(step01(s.w)).mul(lifted.mul(6).add(1));
		const at = vec2(s.x, s.y);
		// (just over the water, under all that floats : it passes beneath the pads, the flowers, the fallen leaves)
		const height = this.ripples.heightAt(at as Vec2, true).max(0);
		// (never higher than the pads, even leaping : it always passes beneath them, never over a lily)
		const world = vec3(
			at.x.add(c.mul(local.x)).add(n.mul(local.y)),
			height.add(0.001).add(lifted.min(0.0006)),
			at.y.sub(n.mul(local.x)).add(c.mul(local.y))
		);
		material.positionNode = world;
		const vLocal = varying(corner.mul(reach / STRIDER_SCALE));
		const row = varying(attribute('row', 'float'));
		const k = STRIDER_SCALE;

		/** Its outline : the legs (thin, from the body to a knee, from the knee to the foot), the body, the head */
		const shape = () => {
			const p = vLocal as unknown as Vec2;
			// Its legs : from the body to a knee, from the knee to the foot
			// (the offset from the leg's axis kept : it rounds the leg, and how far along it, as it rises to its knee)
			const segment = (a: Vec2, b: Vec2) => {
				const pa = p.sub(a);
				const ba = b.sub(a);
				const t = clamp(dot(pa, ba).div(dot(ba, ba)), 0, 1);
				return { offset: pa.sub(ba.mul(t)) as Vec2, t };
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
			const aa = fwidth(p.x).mul(1.2);
			let legs = float(1) as Float;
			let legCover = float(0) as Float;
			let legOffset = vec2(0) as Vec2;
			let rise = float(0) as Float;
			/** A length of leg or feeler, tapering : nearest to its own skin, whichever is the thicker there */
			const limb = (a: Vec2, b: Vec2, [from, to]: [number, number], up: (t: Float) => Float) => {
				const { offset, t } = segment(a, b);
				// (at least a pixel wide : thinner, they flickered out of sight)
				const wide = max(mix(float(from), float(to), t), aa.mul(0.8));
				const d = length(offset).sub(wide);
				const nearer = d.lessThan(legs);
				legOffset = select(nearer, offset.div(wide), legOffset) as Vec2;
				rise = select(nearer, up(t), rise) as Float;
				legs = min(legs, d) as Float;
				legCover = max(legCover, smoothstep(aa, aa.negate(), d)) as Float;
			};
			STRIDER_LEGS.forEach(([x, y], i) => {
				// (up from the body to its knee, high over the water, and down again to the foot)
				// (its middle legs row : swept back in a stroke, its hind ones giving a little the other way)
				const sweep = i === 2 || i === 3 ? -1 : i >= 4 ? 0.3 : 0;
				const foot = vec2(x / k, y / k).add(vec2(0, row.mul(ROW.reach * sweep)));
				const knee = vec2(...knees[i]).add(vec2(0, row.mul(ROW.reach * 0.45 * sweep)));
				// (a strong thigh, a shin thinning down to a hair ; the front ones short and stout, to seize)
				const stout = i < 2;
				const mid = mix(knee, foot, 0.62) as Vec2;
				limb(vec2(...roots[i]), knee, stout ? [0.00125, 0.00095] : [0.00115, 0.00072], (t) => t);
				limb(knee, mid, stout ? [0.00085, 0.0006] : [0.0007, 0.00048], (t) => float(1).sub(t.mul(0.6)));
				limb(mid, foot, stout ? [0.0005, 0.0004] : [0.0004, 0.00026], (t) => float(0.4).sub(t.mul(0.4)));
			});
			// (its feelers, bent at their middle)
			for (const side of [1, -1]) {
				limb(vec2(side * 0.0011, 0.0143), vec2(side * 0.0036, 0.0182), [0.00042, 0.00034], () => float(0.5));
				limb(vec2(side * 0.0036, 0.0182), vec2(side * 0.0041, 0.0226), [0.00034, 0.00026], () => float(0.5));
			}
			// Its body : a long abdomen tapering to its tail, a broader thorax, a small head between two round eyes
			const parts: [x: number, y: number, wide: number, long: number][] = [
				[0, -0.0062, 0.0027, 0.0101],
				[0, 0.0038, 0.0034, 0.0066],
				[0, 0.0121, 0.0021, 0.0029],
				[0.0019, 0.0129, 0.00115, 0.0013],
				[-0.0019, 0.0129, 0.00115, 0.0013]
			];
			let skin = float(1) as Float;
			let domeR = float(9) as Float;
			let domeGrad = vec2(0) as Vec2;
			let eye = float(0) as Float;
			parts.forEach(([x, y, wide, long], i) => {
				const from = p.sub(vec2(x, y));
				const r = length(from.div(vec2(wide, long)));
				skin = min(skin, r.sub(1).mul(wide)) as Float;
				const nearer = i > 2 ? r.lessThan(1) : r.lessThan(domeR);
				domeGrad = select(nearer, from.div(vec2(wide * wide, long * long)).mul(wide * 0.6), domeGrad) as Vec2;
				domeR = select(nearer, r, domeR) as Float;
				if (i > 2) eye = max(eye, smoothstep(1, 0.85, r)) as Float;
			});
			domeR = domeR.min(0.98) as Float;
			const bodyCover = smoothstep(aa, aa.negate(), skin);
			// (a rounded relief : each part of its body a low dome, each leg a slender rod)
			// (low and broad : a dome too round shone like a bead)
			const dome = vec3(domeGrad.x, sqrt(float(1).sub(domeR.mul(domeR))).mul(2.2), domeGrad.y);
			const across = legOffset.clamp(-0.97, 0.97);
			// (flattened : a tube shaded too round read as plastic)
			const rod = vec3(
				across.x.mul(0.45),
				sqrt(float(1).sub(dot(across, across)).max(0.03)).mul(1.4),
				across.y.mul(0.45)
			);
			const local = normalize(mix(rod, dome, bodyCover));
			return {
				cover: max(legCover.mul(0.92), bodyCover),
				bodyCover,
				eye,
				p,
				local,
				rise: rise.mul(float(1).sub(bodyCover))
			};
		};

		material.fragmentNode = Fn(() => {
			const { cover, bodyCover, eye, p, local, rise } = shape();
			If(cover.lessThan(0.01), () => {
				Discard();
			});
			// (its folded wings meet along its back, a pale line down its thorax ; its flanks silvered with fine hairs)
			const stripe = smoothstep(0.0007, 0.0002, abs(p.x))
				.mul(smoothstep(-0.004, 0.002, p.y))
				.mul(bodyCover);
			const silver = smoothstep(0.0013, 0.0027, abs(p.x)).mul(bodyCover).mul(float(1).sub(eye));
			// (a matte, velvety coat : grained, ringed down its abdomen, its thorax parted from it, darker along its sides)
			const grain = texture(this.maps.noise, p.mul(260))
				.r.mul(0.55)
				.add(texture(this.maps.noise, p.mul(90).add(0.31)).g.mul(0.45));
			const rings = smoothstep(0.55, 1, sin(p.y.mul(2300)).abs())
				.mul(step(p.y, 0.003))
				.mul(0.25);
			const waist = smoothstep(0.0009, 0, abs(p.y.sub(0.0035))).mul(0.35);
			const wings = smoothstep(0.0005, 0.0001, abs(abs(p.x).sub(p.y.add(0.016).mul(0.085))))
				.mul(step(p.y, 0.001))
				.mul(0.35);
			const coat = grain
				.mul(0.5)
				.add(0.75)
				.mul(float(1).sub(rings.add(waist).add(wings).mul(bodyCover)));
			const back = mix(
				mix(vec3(0.07, 0.056, 0.043), vec3(0.32, 0.26, 0.17), stripe.mul(0.55)),
				vec3(0.27, 0.26, 0.235),
				silver.mul(0.6)
			).mul(coat);
			const albedo = mix(back, vec3(0.018, 0.012, 0.01), eye);
			// (read well off itself : never its own legs dotting it with their shade)
			const sunlit = shadeAt(this.maps, positionWorld.xz as Vec2).mul(
				sunlightAt(positionWorld as unknown as Vec3, 0.006, 0.04)
			);
			const toEye = normalize(cameraPosition.sub(positionWorld));
			// (its relief turned with it on the water)
			const angle = attribute('strider', 'vec4').z;
			const normal = normalize(
				vec3(
					cos(angle).mul(local.x).add(sin(angle).mul(local.z)),
					local.y,
					cos(angle).mul(local.z).sub(sin(angle).mul(local.x))
				)
			) as Vec3;
			const half = normalize(pu.sunDirection.add(toEye));
			// (its fine hairs : no gloss, a faint velvet catching the light at its edges, a broad dull sheen)
			const velvet = pow(float(1).sub(saturate(dot(normal, toEye))), 3).mul(0.5);
			const shine = pow(saturate(dot(normal, half)), 5)
				.mul(sunlit)
				.mul(0.25)
				.add(velvet.mul(sunlit.mul(0.6).add(0.4)));
			const diffuse = saturate(dot(normal, pu.sunDirection).mul(0.8).add(0.2));
			// (its legs a dark, dull brown, a shade paler up toward its knees, darker at its joints and feet ; grained too)
			const joint = smoothstep(0.12, 0, rise.sub(1).abs())
				.add(smoothstep(0.1, 0, rise))
				.mul(0.35);
			const legTone = mix(albedo, vec3(0.05, 0.04, 0.032).mul(grain.mul(0.5).add(0.75)), float(1).sub(bodyCover))
				.mul(rise.mul(0.2).add(0.9))
				.mul(float(1).sub(joint.mul(float(1).sub(bodyCover))));
			const lit = legTone
				.mul(pu.sunColor.mul(sunlit.mul(diffuse).mul(0.32)).add(pu.skyZenith.mul(normal.y.mul(0.2).add(0.18))))
				.add(pu.sunColor.mul(0.5).add(pu.skyZenith.mul(0.5)).mul(shine.mul(0.05)));
			// (its eyes : dark beads, one small glint of the sun in each)
			const bead = vec3(0.02, 0.014, 0.012)
				.add(pu.skyZenith.mul(0.03))
				.add(
					pu.sunColor.mul(
						pow(saturate(dot(normal, half)), 90)
							.mul(sunlit)
							.mul(0.22)
					)
				);
			return vec4(grade(mix(lit, bead, eye) as Vec3), cover);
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
	depressa: {
		wings: 5,
		body: 10,
		glass: true,
		tint: [0.36, 0.62, 1],
		bodySize: [0.26, 0.9],
		joint: 0.27,
		span: 0.078,
		beat: [-0.15, 0.4, 42],
		rest: 0.04,
		flight: 'dart',
		speed: 0.5
	},
	/** Libellule écarlate : scarlet */
	scarlet: {
		wings: 5,
		body: 10,
		glass: true,
		tint: [1, 0.16, 0.08],
		bodySize: [0.26, 0.9],
		joint: 0.27,
		span: 0.068,
		beat: [-0.15, 0.4, 44],
		rest: 0.04,
		flight: 'dart',
		speed: 0.48
	},
	/** Agrion élégant : black, a blue tail light */
	elegans: {
		wings: 7,
		body: 15,
		glass: true,
		tint: [0.14, 0.5, 1],
		bodySize: [0.14, 1],
		joint: 0.35,
		span: 0.05,
		beat: [-0.1, 0.5, 30],
		rest: -1.35,
		flight: 'drift',
		speed: 0.24
	},
	/** Agrion jouvencelle : blue ringed with black */
	puella: {
		wings: 7,
		body: 15,
		glass: true,
		tint: [0.12, 0.6, 1],
		bodySize: [0.14, 1],
		joint: 0.35,
		span: 0.048,
		beat: [-0.1, 0.5, 30],
		rest: -1.35,
		flight: 'drift',
		speed: 0.22
	},
	/** Paon-du-jour, out on a mild winter day */
	peacock: {
		wings: 2,
		body: 8,
		glass: false,
		bodySize: [0.24, 0.64],
		joint: 0.05,
		span: 0.06,
		beat: [-0.3, 1.75, 12],
		rest: 0.25,
		flight: 'flutter',
		speed: 0.32
	}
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
	geometry.setAttribute(
		'position',
		new BufferAttribute(new Float32Array([x0, -0.5, 0, x1, -0.5, 0, x1, 0.5, 0, x0, 0.5, 0]), 3)
	);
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
			let eased = ease(t);
			let side = 0;
			let up = 0;
			if (flight === 'dart') {
				// (a glide, a long hover, a glide down to the perch)
				eased =
					t < 0.38
						? 0.55 * ease(t / 0.38)
						: t < 0.62
							? 0.55 + 0.04 * ease((t - 0.38) / 0.24)
							: 0.59 + 0.41 * ease((t - 0.62) / 0.38);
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
			this.group.position
				.lerpVectors(this.from, this.to, eased)
				.addScaledVector(_b, side)
				.addScaledVector(_up, up);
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
		if (flying && moved.lengthSq() > 1e-10)
			this.way.lerp(moved.setY(moved.y * 0.3).normalize(), 1 - Math.exp(-delta * 10)).normalize();
		const forward = flying
			? _a
					.copy(this.way)
					.setY(this.way.y * 0.4)
					.normalize()
			: _a.set(Math.sin(this.heading), 0, Math.cos(this.heading));
		const right = _b.crossVectors(forward, _up).normalize();
		const top = _c.crossVectors(right, forward).normalize();
		_m.makeBasis(right, forward, top);
		_q.setFromRotationMatrix(_m);
		this.group.quaternion.slerp(_q, 1 - Math.exp(-delta * (flying ? 12 : 6)));

		// Its wings : beating in flight, still (spread, or closed over it) once perched
		const phase = time * beat[2] + this.seed * 7;
		const glide =
			flight === 'flutter' ? MathUtils.smoothstep(Math.sin(time * 1.1 + this.seed * 11), 0.72, 0.95) : 0;
		const swing = flying
			? MathUtils.lerp(beat[0] + beat[1] * (0.5 + 0.5 * Math.sin(phase)), beat[0] + beat[1] * 0.7, glide)
			: this.look.rest;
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
		const sunlit = shadeAt(this.maps, positionWorld.xz as Vec2).mul(
			sunlightAt(positionWorld as unknown as Vec3, 0.006, 0.008)
		);
		const sky = pu.skyZenith.mul(0.45).add(pu.skyHorizon.mul(0.45));
		const sun = pu.sunColor.mul(saturate(dot(n, pu.sunDirection)).mul(sunlit).mul(0.4));
		const half = normalize(pu.sunDirection.add(toEye));
		const glint = pow(saturate(dot(n, half)), 14)
			.mul(sheen)
			.mul(sunlit);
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
			// (its colour deep, the grading lifts and pales it ; the painted blacks kept)
			const light = max(painted.r, max(painted.g, painted.b));
			const deep = this.tint.mul(this.tint).mul(light.mul(0.5)) as unknown as Vec3;
			const albedo = mix(painted, deep, smoothstep(0.02, 0.1, light).mul(this.tinted));
			return vec4(grade(this.lit(albedo as Vec3, 0.07)), 1);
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
	private readonly list = Array.from({ length: CHUNKS }, () => ({
		p: new Vector3(),
		v: new Vector3(),
		life: 0,
		size: 0
	}));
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
	private readonly resting = Array.from({ length: RESTING }, () => ({
		at: new Vector3(),
		seed: Math.random() * 100,
		lit: 0,
		placed: false
	}));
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
		// (by day, none : nothing to move, nothing sent to the GPU)
		if (!this.wanted && this.shown < 0.002) {
			if (this.shown) (pu.glows.array as Vector4[]).forEach((glow) => glow.set(0, 0, 0, 0));
			this.shown = 0;
			this.mesh.visible = false;
			return;
		}
		this.list.forEach((fly, i) => {
			_c.copy(fly.home);
			// (gone from sight : it dims where it is, and only once dark does it move elsewhere : never a light that
			// vanishes or appears at once)
			if (fly.placed && !onScreen(_c, camera, 0.3)) fly.leaving = true;
			if (!fly.placed || (fly.leaving && fly.lit < 0.01)) {
				// (somewhere in sight, low over the water)
				_v.set(between(-0.9, 0.9), between(-0.8, 0.8), 0.5).unproject(camera).sub(camera.position).normalize();
				fly.home
					.copy(camera.position)
					.addScaledVector(_v, -camera.position.y / _v.y)
					.setY(between(0.08, 0.4));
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
			const eased = ease(fly.lit);
			const bright = fireflyGlow(time, i, s) * this.shown * eased;
			this.data.set([x, y, z, bright], i * 4);
			if (i < MAX_GLOWS) (pu.glows.array[i] as Vector4).set(x, y, z, bright);
			this.data.set([x, -y, z, bright * 0.35], (FIREFLIES + i) * 4);
		});
		const perches = this.perches();
		this.resting.forEach((fly, i) => {
			// (on a perch of a plant in sight ; out of sight, or its plant gone, it goes out and lights elsewhere)
			const gone =
				!fly.placed ||
				!onScreen(fly.at, camera, 0.1) ||
				!perches.some(([x, y, z]) => x === fly.at.x && y === fly.at.y && z === fly.at.z);
			if (gone && fly.lit < 0.01) {
				const seen = perches.filter(([x, y, z]) => onScreen(_c.set(x, y, z), camera, 0.05));
				const perch = seen.length ? seen[Math.floor(Math.random() * seen.length)] : null;
				fly.placed = !!perch;
				if (perch) fly.at.set(...perch);
			}
			fly.lit = gone ? Math.max(0, fly.lit - delta / 0.8) : Math.min(1, fly.lit + delta / 2);
			const s = fly.seed;
			// (as in the garden : a slow breath, and a longer while out now and then)
			const eased = ease(fly.lit);
			const glow = restingGlow(time, s % 1, s / 100, (s * 7.31) % 1);
			this.data.set([fly.at.x, fly.at.y, fly.at.z, glow * 0.6 * this.shown * eased], (FIREFLIES * 2 + i) * 4);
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
			const light = pow(saturate(float(1).sub(r)), 4)
				.mul(0.35)
				.add(smoothstep(0.06, 0, r).mul(3));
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

	/** The pond coming to be : no skater yet */
	public hold() {
		this.striders.hold();
	}

	public enter(delay: number) {
		this.striders.enter(delay);
	}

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
		this.group.add(
			this.striders.mesh,
			this.chunks.mesh,
			this.fireflies.mesh,
			...this.fliers.map((flier) => flier.group)
		);
	}

	public setSeason(season: Season) {
		this.season = season;
		this.striders.setCount({ spring: 2, summer: 0, autumn: 2, winter: 1 }[season]);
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

	/** The otter, the ducks swimming by at (x, z) : the skaters out of their way */
	public makeWay(x: number, z: number, reach: number) {
		this.striders.flee(x, z, reach);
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
