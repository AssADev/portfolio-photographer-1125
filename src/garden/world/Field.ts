import {
	Continue,
	Fn,
	If,
	Loop,
	abs,
	dot,
	exp,
	float,
	length,
	max,
	min,
	mix,
	normalize,
	sign,
	smoothstep,
	sqrt,
	step,
	texture,
	uniform,
	uniformArray,
	uv,
	vec2,
	vec4
} from 'three/tsl';
import {
	HalfFloatType,
	LinearFilter,
	NodeMaterial,
	QuadMesh,
	RenderTarget,
	type Renderer,
	Vector2,
	Vector4
} from 'three/webgpu';

import { FIELD } from '../config';
import { MAX_RECTS, type Vec2, type Vec4, fieldInside, u } from '../shared';

/** How dark the sheets' shadow is on the lawn, one lying there */
const SHADE = 0.58;

const MAX_IMPULSES = 4;
/** How many may weigh on the grass at once (a family of hedgehogs, two each, a robin) */
const MAX_WEIGHTS = 10;
/** Units : the strength (b, a) falls linearly to 0 there */
export const PRESS_REACH = 1.2;
const TRACK_RADIUS = 0.3;
const TRACK_PASS = 0.1;
/** A track fills in again after `TRACK_REST` (s), over `TRACK_REFORM` (s), in `TRACK_TICK` steps : a frame's share would be lost in the field's precision */
const TRACK_REST = 7;
const TRACK_REFORM = 55;
const TRACK_TICK = 0.25;
/** Further than SWEEP_REACH a leaf would outlive the window its place belongs to, and vanish in sight */
const SWEEP_RADIUS = 0.36;
/** The pointer's gust : a leaf takes its speed at once, then glides to a stop. A speed of its own, never a spring : it does not come back */
const SWEEP_CATCH = 16;
const SWEEP_SPEED = 5;
const SWEEP_FRICTION = 2.3;
const SWEEP_REACH = 4;

const makeTarget = (width: number, height: number) =>
	new RenderTarget(width, height, {
		type: HalfFloatType,
		depthBuffer: false,
		minFilter: LinearFilter,
		magFilter: LinearFilter
	});

/** The window moves whole texels at a time : what it held is carried along, nothing comes in from outside */
const inWindow = (from: Vec2) =>
	from.x.greaterThan(0).and(from.x.lessThan(1)).and(from.y.greaterThan(0)).and(from.y.lessThan(1));

/** Textures over the lawn around the camera : the press field (prints, shadows, push), the trail (a spring per texel) and the tracks (snow, swept leaves) */
export class Field {
	public readonly press: RenderTarget;
	private trails: [RenderTarget, RenderTarget];
	private readonly pressMaterial = new NodeMaterial();
	private readonly trailMaterial = new NodeMaterial();
	private readonly quad = new QuadMesh(this.trailMaterial);
	private readonly previous: ReturnType<typeof texture>;
	private tracks: [RenderTarget, RenderTarget];
	private readonly trackMaterial = new NodeMaterial();
	private readonly previousTrack: ReturnType<typeof texture>;
	public snowing = false;
	private readonly keepTracks = uniform(0);
	private readonly stamp = uniform(0);
	private readonly sweeping = uniform(0);
	private drifts: [RenderTarget, RenderTarget];
	private readonly driftMaterial = new NodeMaterial();
	private readonly previousDrift: ReturnType<typeof texture>;
	private readonly drift: ReturnType<typeof texture>;
	private driftFlip = 0;
	private trackFlip = 0;

	private readonly strokeFrom = uniform(new Vector2());
	private readonly strokeTo = uniform(new Vector2());
	private readonly strokeStrength = uniform(0);
	private readonly impulses = uniformArray<'vec4'>(
		Array.from({ length: MAX_IMPULSES }, () => new Vector4()),
		'vec4'
	);
	private impulseCount = 0;
	private readonly weights = uniformArray<'vec4'>(
		Array.from({ length: MAX_WEIGHTS }, () => new Vector4()),
		'vec4'
	);
	private readonly weightCount = uniform(0, 'int');
	private readonly shift = uniform(new Vector2());
	private readonly delta = uniform(1 / 60);
	/** 0 on most frames, a tick's worth now and then (s) */
	private readonly reform = uniform(0);
	private reformClock = 0;
	private readonly lastOrigin = new Vector2();
	private flip = 0;
	private hasStroke = false;

	/** What the press was last drawn from : unchanged, it is not drawn again */
	private readonly pressed = new Float32Array(MAX_RECTS * 8 + 7).fill(Number.NaN);

	constructor(pressSize: number = FIELD.resolution) {
		// (square, whatever the window's shape : resized, its texture was left stale in the materials that read it)
		const size = FIELD.resolution;
		this.press = makeTarget(pressSize, pressSize);
		this.trails = [makeTarget(size, size), makeTarget(size, size)];
		this.press.texture.name = 'Garden.Press';
		this.trails[0].texture.name = this.trails[1].texture.name = 'Garden.Trail';
		this.previous = texture(this.trails[0].texture);
		this.tracks = [makeTarget(size, size), makeTarget(size, size)];
		this.tracks[0].texture.name = this.tracks[1].texture.name = 'Garden.Tracks';
		this.previousTrack = texture(this.tracks[0].texture);
		this.drifts = [makeTarget(size, size), makeTarget(size, size)];
		this.drifts[0].texture.name = this.drifts[1].texture.name = 'Garden.Drift';
		this.previousDrift = texture(this.drifts[0].texture);
		this.drift = texture(this.drifts[0].texture);
		this.driftMaterial.fragmentNode = this.driftNode();
		this.pressMaterial.fragmentNode = this.pressNode();
		this.trailMaterial.fragmentNode = this.trailNode();
		this.trackMaterial.fragmentNode = this.trackNode();
	}

	public get track() {
		return this.tracks[this.trackFlip].texture;
	}

	public get trail() {
		return this.trails[this.flip].texture;
	}

	public stroke(from: Vector2, to: Vector2, strength: number) {
		this.strokeFrom.value.copy(from);
		this.strokeTo.value.copy(to);
		this.strokeStrength.value = strength;
		this.hasStroke = true;
	}

	public impulse(x: number, z: number, radius: number, strength: number) {
		if (this.impulseCount >= MAX_IMPULSES) return;
		this.impulses.array[this.impulseCount] = new Vector4(x, z, radius, strength);
		this.impulseCount++;
	}

	/** Someone's weight on the grass, this frame : the blades lie over away from it, `radius` around, and stand again once it is gone */
	public weigh(x: number, z: number, radius: number, strength: number) {
		if (this.weightCount.value >= MAX_WEIGHTS) return;
		(this.weights.array[this.weightCount.value] as Vector4).set(x, z, radius, strength);
		this.weightCount.value++;
	}

	public update(renderer: Renderer, delta: number) {
		const origin = u.fieldOrigin.value;
		const size = u.fieldSize.value;
		this.shift.value.set((origin.x - this.lastOrigin.x) / size.x, (origin.y - this.lastOrigin.y) / size.y);
		this.lastOrigin.copy(origin);
		this.delta.value = Math.min(delta, 1 / 30);
		if (!this.hasStroke) this.strokeStrength.value = 0;
		this.stamp.value = this.hasStroke && this.snowing ? 1 : 0;
		this.sweeping.value = this.hasStroke ? 1 : 0;
		this.keepTracks.value = this.snowing ? 1 : 0;
		this.reformClock += delta;
		this.reform.value = this.reformClock >= TRACK_TICK ? this.reformClock : 0;
		if (this.reformClock >= TRACK_TICK) this.reformClock = 0;
		this.hasStroke = false;

		const current = this.trails[this.flip];
		const next = this.trails[1 - this.flip];
		this.previous.value = current.texture;

		const target = renderer.getRenderTarget();
		this.quad.material = this.trailMaterial;
		renderer.setRenderTarget(next);
		this.quad.render(renderer);
		this.flip = 1 - this.flip;

		// (the leaves' speeds first, from where they lay : then they move by them)
		this.previousTrack.value = this.tracks[this.trackFlip].texture;
		this.previousDrift.value = this.drifts[this.driftFlip].texture;
		this.quad.material = this.driftMaterial;
		renderer.setRenderTarget(this.drifts[1 - this.driftFlip]);
		this.quad.render(renderer);
		this.driftFlip = 1 - this.driftFlip;
		this.drift.value = this.drifts[this.driftFlip].texture;

		this.quad.material = this.trackMaterial;
		renderer.setRenderTarget(this.tracks[1 - this.trackFlip]);
		this.quad.render(renderer);
		this.trackFlip = 1 - this.trackFlip;

		if (this.pressMoved()) {
			this.quad.material = this.pressMaterial;
			renderer.setRenderTarget(this.press);
			this.quad.render(renderer);
		}
		renderer.setRenderTarget(target);

		for (let i = 0; i < this.impulseCount; i++) this.impulses.array[i] = new Vector4();
		this.impulseCount = 0;
		this.weightCount.value = 0;
	}

	public dispose() {
		this.press.dispose();
		this.trails.forEach((target) => target.dispose());
		this.tracks.forEach((target) => target.dispose());
		this.drifts.forEach((target) => target.dispose());
		this.driftMaterial.dispose();
		this.pressMaterial.dispose();
		this.trailMaterial.dispose();
		this.trackMaterial.dispose();
	}

	private driftNode() {
		return Fn(() => {
			const coord = uv();
			const from = coord.add(this.shift) as Vec2;
			const within = inWindow(from);
			const velocity = within.select((this.previousDrift.sample(from) as unknown as Vec4).xy, vec2(0)).toVar();
			const swept = within.select((this.previousTrack.sample(from) as unknown as Vec4).yz, vec2(0));
			const lying = (this.ground() as Vec2).add(swept) as Vec2;
			const stroke = this.strokeAt(lying);
			const speed = length(this.strokeTo.sub(this.strokeFrom)).div(this.delta.max(1e-3)).min(SWEEP_SPEED);
			const gap = length(stroke.toPoint);
			const near = exp(
				gap
					.mul(gap)
					.div(SWEEP_RADIUS * SWEEP_RADIUS)
					.negate()
			).mul(this.sweeping);
			const aside = stroke.toPoint.div(gap.max(1e-3));
			const gust = stroke.along.mul(speed.mul(0.8)).add(aside.mul(speed.mul(0.3)));
			// (it takes the gust's speed, never slowed by it)
			const caught = near.mul(float(1).sub(exp(this.delta.mul(-SWEEP_CATCH))));
			velocity.assign(mix(velocity, gust, caught.mul(step(length(velocity), length(gust)))));
			velocity.mulAssign(exp(this.delta.mul(-SWEEP_FRICTION)));
			return vec4(velocity, 0, 1);
		})();
	}

	private strokeAt(ground: Vec2) {
		const segment = this.strokeTo.sub(this.strokeFrom);
		const segmentLength = length(segment);
		const along = segment.div(segmentLength.max(1e-4));
		const t = dot(ground.sub(this.strokeFrom), along).clamp(0, segmentLength);
		const toPoint = ground.sub(this.strokeFrom.add(along.mul(t)));
		return { along, toPoint };
	}

	private trackNode() {
		return Fn(() => {
			const coord = uv();
			const from = coord.add(this.shift) as Vec2;
			const within = inWindow(from);
			const last = this.previousTrack.sample(from) as unknown as Vec4;
			const packedBefore = within.select(last.r, 0).mul(this.keepTracks);
			const restedBefore = within.select(last.a, 1);
			// Packs the snow by how far the pointer travelled over the point : the same at any speed
			const ground = this.ground() as Vec2;
			const { toPoint } = this.strokeAt(ground);
			const travelled = length(this.strokeTo.sub(this.strokeFrom)).min(TRACK_RADIUS * 1.2);
			const off = length(toPoint).div(TRACK_RADIUS * 0.5);
			const soft = exp(off.mul(off).negate()).mul(smoothstep(TRACK_RADIUS, TRACK_RADIUS * 0.6, length(toPoint)));
			const pressed = soft
				.mul(travelled.div(TRACK_RADIUS * 1.2))
				.mul(TRACK_PASS * 3)
				.mul(this.stamp);
			const rested = pressed
				.greaterThan(0.002)
				.select(float(0), restedBefore.add(this.reform.div(TRACK_REST)).min(1));
			const before = packedBefore.sub(step(0.999, rested).mul(this.reform.div(TRACK_REFORM))).max(0);

			// A leaf seeded on this texel is at `ground + swept`, moving at the speed the gust gave it (`driftNode`)
			const swept = within.select(last.yz, vec2(0)).toVar();
			const carried = swept.add((this.drift.sample(coord) as unknown as Vec4).xy.mul(this.delta));
			// (never onto a print or a note : it stops at their edge)
			const onto = texture(this.press.texture, coord.add(carried.div(u.fieldSize))).r;
			swept.assign(mix(carried, swept, smoothstep(0.62, 0.78, onto)));
			const far = length(swept);
			swept.assign(far.greaterThan(SWEEP_REACH).select(swept.mul(float(SWEEP_REACH).div(far)), swept));
			return vec4(before.add(pressed).min(1), swept, rested);
		})();
	}

	/** Whether anything the press is drawn from has moved since it was last drawn (sheets, the lawn's window, the sun) */
	private pressMoved() {
		const last = this.pressed;
		const count = u.rectCount.value;
		let moved = false;
		let k = 0;
		const keep = (value: number) => {
			if (last[k] !== value) {
				last[k] = value;
				moved = true;
			}
			k++;
		};
		keep(count);
		keep(u.fieldOrigin.value.x);
		keep(u.fieldOrigin.value.y);
		keep(u.fieldSize.value.x);
		keep(u.fieldSize.value.y);
		keep((u.shadowCast.value as Vector2).x);
		keep((u.shadowCast.value as Vector2).y);
		for (let i = 0; i < count; i++) {
			const rect = u.rects.array[i] as Vector4;
			const more = u.rectsMore.array[i] as Vector4;
			keep(rect.x);
			keep(rect.y);
			keep(rect.z);
			keep(rect.w);
			keep(more.x);
			keep(more.y);
			keep(more.z);
			keep(more.w);
		}
		return moved;
	}

	private ground = () => u.fieldOrigin.add(uv().mul(u.fieldSize));

	private pressNode() {
		return Fn(() => {
			const ground = this.ground();
			const flat = float(0).toVar();
			// (the sheets' shadows, to the fourth power, and how closely one touches the ground)
			const cast = float(0).toVar();
			const touch = float(0).toVar();
			const push = vec2(0).toVar();
			const near = float(0).toVar();
			const second = float(0).toVar();
			// (a sheet far from here touches nothing here : its press, its push and its shadow all lie within this of its
			// middle)
			const beyond = max(float(PRESS_REACH), length(u.shadowCast).mul(0.26).add(0.38));
			const far = (i: Parameters<typeof u.rects.element>[0]) => {
				const rect = u.rects.element(i);
				return length(ground.sub(rect.xy)).greaterThan(length(rect.zw).add(beyond));
			};
			const edgeOf = (i: Parameters<typeof u.rects.element>[0]) => {
				const rect = u.rects.element(i);
				const more = u.rectsMore.element(i);
				const offset = ground.sub(rect.xy);
				const local = vec2(dot(offset, vec2(more.x, more.y)), dot(offset, vec2(more.y.negate(), more.x)));
				const outside = abs(local).sub(rect.zw);
				const distance = length(max(outside, 0)).add(min(max(outside.x, outside.y), 0));
				const band = float(1)
					.sub(distance.max(0).div(PRESS_REACH))
					.clamp(0, 1)
					.mul(float(1).sub(more.z).clamp(0, 1))
					.mul(rect.z.greaterThan(0.001).select(1, 0));
				const n = normalize(sign(local).mul(max(outside, 0)).add(sign(local).mul(1e-4)));
				const away = vec2(dot(n, vec2(more.x, more.y.negate())), dot(n, vec2(more.y, more.x)));
				return { band, away };
			};

			// (the sheets there only, not all the room for them)
			Loop({ start: 0, end: u.rectCount, type: 'int', condition: '<' }, ({ i }) => {
				If(far(i), () => {
					Continue();
				});
				const rect = u.rects.element(i);
				const more = u.rectsMore.element(i);
				const lift = more.z;
				const offset = ground.sub(rect.xy);
				const local = vec2(dot(offset, vec2(more.x, more.y)), dot(offset, vec2(more.y.negate(), more.x)));
				const outside = abs(local).sub(rect.zw);
				const distance = length(max(outside, 0)).add(min(max(outside.x, outside.y), 0));
				const present = rect.z.greaterThan(0.001);

				// (from its edge inward : the blades around it lie over, they are not crushed)
				const under = smoothstep(0, -0.3, distance).mul(float(1).sub(lift.mul(1.6)).clamp(0, 1));
				flat.assign(max(flat, under.mul(present.select(1, 0))));

				// A blade rising in front of its edge would cross it seen from above : pushed out and kept low
				const { band, away } = edgeOf(i);
				If(band.greaterThan(near), () => {
					near.assign(band);
					push.assign(away);
				});

				// (a short way aside only, however high it is held : seen from above, a shadow far off its sheet read as
				// another thing's ; held higher, it spreads wider and fainter instead)
				const height = lift.mul(0.18).add(0.075);
				const sunward = u.shadowCast.mul(height);
				const shadowOffset = ground.add(sunward).sub(rect.xy);
				const shadowLocal = vec2(
					dot(shadowOffset, vec2(more.x, more.y)),
					dot(shadowOffset, vec2(more.y.negate(), more.x))
				);
				// (its corners rounded as wide as its edge is soft : a square, bare on the snow, looked cut out)
				const soft = lift.mul(0.24).add(0.13);
				const past = abs(shadowLocal).sub(rect.zw).add(soft);
				const rim = length(max(past, 0))
					.add(min(max(past.x, past.y), 0))
					.sub(soft);
				const shade = smoothstep(soft, soft.negate(), rim)
					.mul(more.w)
					.mul(present.select(1, 0))
					.mul(mix(float(1), float(0.44 / SHADE), lift));
				// (right by one lying there, less sky comes down to the grass : it is seen to touch it)
				const contact = smoothstep(0.17, -0.03, distance)
					.mul(float(1).sub(lift.mul(2)).clamp(0, 1))
					.mul(more.w)
					.mul(present.select(1, 0));
				touch.assign(max(touch, contact));
				// (a pile casts one shadow, as dark as its darkest : their soft edges added up, they came out in steps, one
				// square inside another, bare on the snow)
				cast.addAssign(shade.mul(shade).mul(shade.mul(shade)));
			});

			// Between two sheets apart the blades stand up ; sheets on one another push the same way
			Loop({ start: 0, end: u.rectCount, type: 'int', condition: '<' }, ({ i }) => {
				If(far(i), () => {
					Continue();
				});
				const { band, away } = edgeOf(i);
				second.assign(max(second, band.mul(dot(away, push).negate().mul(1.6).clamp(0, 1))));
			});
			const light = float(1)
				.sub(sqrt(sqrt(cast)).min(1).mul(SHADE))
				.mul(float(1).sub(touch.mul(touch).mul(0.5)));
			const strength = near.mul(float(1).sub(second.div(near.max(1e-3)).min(1)));
			return vec4(near.add(flat), light, push.mul(strength));
		})();
	}

	private trailNode() {
		return Fn(() => {
			const coord = uv();
			const before = this.previous.sample(coord.add(this.shift)) as unknown as Vec4;
			const ground = this.ground();
			const offset = before.xy.toVar();
			const velocity = before.zw.toVar();
			const dt = this.delta;

			const { along, toPoint } = this.strokeAt(ground as Vec2);
			const reach = exp(
				dot(toPoint, toPoint)
					.div(FIELD.radius * FIELD.radius)
					.negate()
			);
			const aside = toPoint.div(length(toPoint).max(1e-3));
			const comb = along.mul(0.9).add(aside.mul(0.55)).mul(reach).mul(this.strokeStrength);
			velocity.addAssign(comb.mul(dt).mul(60));

			for (let i = 0; i < MAX_IMPULSES; i++) {
				const impulse = this.impulses.element(i);
				const away = ground.sub(impulse.xy);
				const distance = length(away);
				const ring = exp(distance.div(impulse.z.max(1e-3)).pow(2).negate());
				velocity.addAssign(away.div(distance.max(1e-3)).mul(ring).mul(impulse.w));
			}

			const omega = Math.PI * 2 * FIELD.frequency;
			// (under a weight, they rest lying over)
			const rest = vec2(0).toVar();
			Loop({ start: 0, end: this.weightCount, type: 'int', condition: '<' }, ({ i }) => {
				const weight = this.weights.element(i);
				const away = ground.sub(weight.xy);
				const distance = length(away);
				const lies = smoothstep(2.1, 0.75, distance.div(weight.z.max(1e-3)));
				rest.addAssign(away.div(distance.max(1e-3)).mul(lies).mul(weight.w));
			});
			const accel = offset
				.sub(rest)
				.mul(-omega * omega)
				.sub(velocity.mul(2 * FIELD.damping * omega));
			velocity.addAssign(accel.mul(dt));
			offset.addAssign(velocity.mul(dt));

			// (bounded, and nothing comes in from outside the window)
			const bent = length(offset);
			offset.assign(bent.greaterThan(1.2).select(offset.mul(float(1.2).div(bent)), offset));
			const inside = fieldInside(coord.add(this.shift) as Vec2);
			return vec4(offset.mul(inside), velocity.mul(inside));
		})();
	}
}
