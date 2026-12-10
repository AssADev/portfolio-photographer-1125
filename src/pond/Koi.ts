import {
	Discard,
	Fn,
	If,
	abs,
	attribute,
	cameraPosition,
	cos,
	dot,
	exp,
	float,
	floor,
	fract,
	fwidth,
	length,
	max,
	mix,
	normalize,
	positionWorld,
	pow,
	saturate,
	sin,
	smoothstep,
	step,
	texture,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import { BufferAttribute, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NodeMaterial } from 'three/webgpu';

import type { Season } from '../garden/seasons';
import type { Float, Vec2, Vec3, Vec4 } from '../garden/shared';
import { depthAt, iceAt } from './field';
import { pu } from './looks';
import { caustics, hash2, shadeAt, type PondMaps } from './water';

/**
 * The koi : how many by season (a few, slow and deep under winter's ice), how long (m), how fast they cruise
 * (m/s), how deep they swim (m), how far from the view they may wander (× its width)
 */
const KOI = {
	count: { spring: 5, summer: 6, autumn: 4, winter: 2 } as Record<Season, number>,
	length: [0.14, 0.36],
	cruise: [0.05, 0.11],
	depth: [0.14, 0.3],
	/** Where the bed is too near the face for a koi (m) */
	shallow: 0.3,
	roam: 0.55,
	max: 8
} as const;

/** Their robes : Kohaku (white, red), Sanke (white, red, black), Showa (black, red, white), Ogon (gold), Ochiba (grey-blue, bronze) */
const VARIETIES = 5;

const between = (a: number, b: number) => a + (b - a) * Math.random();
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

type Fish = {
	x: number;
	z: number;
	heading: number;
	/** How fast it turns (rad/s), eased toward what it wants */
	turn: number;
	speed: number;
	cruise: number;
	depth: number;
	deep: number;
	/** Where it swims to, and until when */
	toX: number;
	toZ: number;
	until: number;
	/** Its tail's beat (rad), its fins' */
	phase: number;
	flap: number;
	length: number;
	robe: number;
};

/**
 * Koi under the water : each a body swimming by the wave running down it (its tail beating the faster the faster it
 * goes), turning smoothly, wandering from one place to the next where the pond is deep enough, keeping off the others,
 * unhurried, always well under the face. Drawn with what lies under the water :
 * the water veils them the deeper they are. Their shadows lie soft on the bed.
 */
export class Koi {
	public readonly mesh: Mesh;
	public readonly shadow: Mesh;
	private readonly fish: Fish[] = [];
	private readonly bodies = new Float32Array(KOI.max * 4);
	private readonly motions = new Float32Array(KOI.max * 4);
	private readonly beds = new Float32Array(KOI.max * 4);
	private readonly bodyAttribute = new InstancedBufferAttribute(this.bodies, 4);
	private readonly motionAttribute = new InstancedBufferAttribute(this.motions, 4);
	private readonly bedAttribute = new InstancedBufferAttribute(this.beds, 4);
	private readonly geometry: InstancedBufferGeometry;
	private readonly shadowGeometry: InstancedBufferGeometry;
	private wanted = 0;
	/** The pond coming to be : until the next comes in from past the edge (s) ; null once all are there */
	private entering: number | null = null;

	constructor(
		private readonly maps: PondMaps
	) {
		this.geometry = fishGeometry();
		this.geometry.setAttribute('koiBody', this.bodyAttribute);
		this.geometry.setAttribute('koiMotion', this.motionAttribute);
		this.geometry.instanceCount = 0;
		this.mesh = new Mesh(this.geometry, this.material());
		this.mesh.frustumCulled = false;
		this.mesh.name = 'Koi';
		this.mesh.renderOrder = 2;

		this.shadowGeometry = new InstancedBufferGeometry();
		this.shadowGeometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
		this.shadowGeometry.setAttribute('corner', new BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
		this.shadowGeometry.setIndex([0, 1, 2, 0, 2, 3]);
		this.shadowGeometry.setAttribute('koiBody', this.bodyAttribute);
		this.shadowGeometry.setAttribute('koiBed', this.bedAttribute);
		this.shadowGeometry.instanceCount = 0;
		this.shadow = new Mesh(this.shadowGeometry, this.shadowMaterial());
		this.shadow.frustumCulled = false;
		this.shadow.name = 'KoiShadows';
		this.shadow.renderOrder = 1;
		const shade = this.shadow.material as NodeMaterial;
		shade.transparent = true;
		shade.depthWrite = false;
	}

	public setSeason(season: Season) {
		this.wanted = KOI.count[season];
		this.fish.forEach((fish) => (fish.deep = this.depthFor(season)));
		this.season = season;
	}

	private season: Season = 'spring';

	private depthFor(season: Season) {
		return season === 'winter' ? between(0.28, 0.38) : between(...KOI.depth);
	}

	/** A frame : `x`, `z`, `extent` the water in view (m) */
	public update(delta: number, time: number, x: number, z: number, extent: number, threshold: number, slow: boolean) {
		this.populate(x, z, extent, threshold, delta);
		const pace = slow ? 0.4 : 1;
		const dt = Math.min(delta, 1 / 20) * pace;
		for (const fish of this.fish) this.swim(fish, dt, time, x, z, extent, threshold);
		this.write(threshold);
	}

	/** None in the water yet, none coming until `enter` */
	public hold() {
		this.fish.length = 0;
		this.entering = Infinity;
	}

	/** They swim in from past the edges, one after another, after `delay` (s) */
	public enter(delay: number) {
		this.entering = delay;
	}

	private populate(x: number, z: number, extent: number, threshold: number, delta: number) {
		if (this.entering !== null) {
			this.entering -= delta;
			if (this.fish.length >= this.wanted) this.entering = null;
			else if (this.entering <= 0) {
				this.entering = between(0.8, 1.6);
				this.comeIn(x, z, extent, threshold);
			}
			return;
		}
		while (this.fish.length < this.wanted) {
			const spot = this.deepSpot(x, z, extent * 0.5, threshold);
			// (of all sizes, more young ones than old : a few large among many small)
			const length = KOI.length[0] + (KOI.length[1] - KOI.length[0]) * Math.pow(Math.random(), 1.5);
			this.fish.push({
				x: spot[0],
				z: spot[1],
				heading: Math.random() * Math.PI * 2,
				turn: 0,
				speed: 0.05,
				cruise: between(...KOI.cruise),
				depth: this.depthFor(this.season),
				deep: this.depthFor(this.season),
				toX: spot[0],
				toZ: spot[1],
				until: 0,
				phase: Math.random() * 10,
				flap: Math.random() * 10,
				length,
				robe: Math.floor(Math.random() * VARIETIES),
			});
		}
		if (this.fish.length > this.wanted) this.fish.length = this.wanted;
	}

	/** One comes in from past the edge, deep, toward the middle of the view */
	private comeIn(x: number, z: number, extent: number, threshold: number) {
		let from: [number, number] = [x, z + extent * 0.7];
		for (let i = 0; i < 12; i++) {
			const a = Math.random() * Math.PI * 2;
			const px = x + Math.sin(a) * extent * 0.7;
			const pz = z + Math.cos(a) * extent * 0.7;
			from = [px, pz];
			if (depthAt(px, pz) > KOI.shallow + 0.1) break;
		}
		const to = this.deepSpot(x, z, extent * 0.3, threshold);
		const length = KOI.length[0] + (KOI.length[1] - KOI.length[0]) * Math.pow(Math.random(), 1.5);
		const cruise = between(...KOI.cruise) * (this.season === 'winter' ? 0.55 : 1);
		this.fish.push({
			x: from[0],
			z: from[1],
			heading: Math.atan2(to[0] - from[0], to[1] - from[1]),
			turn: 0,
			speed: cruise,
			cruise,
			depth: this.depthFor(this.season),
			deep: this.depthFor(this.season),
			toX: to[0],
			toZ: to[1],
			until: between(9, 14),
			phase: Math.random() * 10,
			flap: Math.random() * 10,
			length,
			robe: Math.floor(Math.random() * VARIETIES)
		});
	}

	/** A place deep enough within `reach` of (x, z) (and not under the ice, if it can) */
	private deepSpot(x: number, z: number, reach: number, threshold: number): [number, number] {
		let best: [number, number] = [x, z];
		let bestDepth = -1;
		for (let i = 0; i < 14; i++) {
			const a = Math.random() * Math.PI * 2;
			const d = Math.sqrt(Math.random()) * reach;
			const px = x + Math.sin(a) * d;
			const pz = z + Math.cos(a) * d;
			const depth = depthAt(px, pz) - (iceAt(px, pz, threshold) > 0.5 ? 0.3 : 0);
			if (depth > KOI.shallow + 0.1) return [px, pz];
			if (depth > bestDepth) [best, bestDepth] = [[px, pz], depth];
		}
		return best;
	}

	private swim(fish: Fish, dt: number, time: number, x: number, z: number, extent: number, threshold: number) {
		// Where to : a new place now and then, near the view (never wandering far from it), or back toward it
		fish.until -= dt;
		const away = Math.hypot(fish.x - x, fish.z - z);
		if (fish.until <= 0 || Math.hypot(fish.toX - fish.x, fish.toZ - fish.z) < 0.12 || away > extent * KOI.roam * 1.3) {
			[fish.toX, fish.toZ] = this.deepSpot(x, z, extent * KOI.roam, threshold);
			fish.until = between(5, 11);
			fish.cruise = between(...KOI.cruise) * (this.season === 'winter' ? 0.55 : 1);
		}
		let want = Math.atan2(fish.toX - fish.x, fish.toZ - fish.z);
		// (never into the shallows : it feels the bed rising ahead and turns aside, the way it is already turning)
		const ahead = fish.length * 1.2;
		const aheadX = fish.x + Math.sin(fish.heading) * ahead;
		const aheadZ = fish.z + Math.cos(fish.heading) * ahead;
		if (depthAt(aheadX, aheadZ) < KOI.shallow) want = fish.heading + (fish.turn >= 0 ? 1.4 : -1.4);
		// (nor through another : it gives way to the one ahead)
		for (const other of this.fish) {
			if (other === fish) continue;
			const dx = fish.x - other.x;
			const dz = fish.z - other.z;
			const distance = Math.hypot(dx, dz);
			const room = (fish.length + other.length) * 0.55;
			if (distance < room && distance > 1e-4) {
				const off = Math.atan2(dx, dz);
				want = fish.heading + wrapAngle(off - fish.heading) * 0.5 * (1 - distance / room) + wrapAngle(want - fish.heading) * 0.5;
			}
		}
		const wantTurn = Math.max(-0.75, Math.min(0.75, wrapAngle(want - fish.heading) * 0.9));
		fish.turn += (wantTurn - fish.turn) * (1 - Math.exp(-dt * 1.6));
		fish.heading += fish.turn * dt;

		// Its pace : an unhurried cruise, slowing as it turns
		const target = fish.cruise * (1 - Math.min(0.5, Math.abs(fish.turn) * 0.4));
		fish.speed += (target - fish.speed) * (1 - Math.exp(-dt * 0.8));
		fish.x += Math.sin(fish.heading) * fish.speed * dt;
		fish.z += Math.cos(fish.heading) * fish.speed * dt;

		// (its tail beats with its pace ; its fins scull slowly, faster as it turns)
		fish.phase += dt * (2.6 + fish.speed * 26);
		fish.flap += dt * (1.6 + Math.abs(fish.turn) * 3);

		// (always well under the face, never coming up to it)
		const deep = fish.deep;
		// (never below the bed, never out of the water)
		const floor = depthAt(fish.x, fish.z) - 0.05;
		fish.depth += (Math.min(deep, floor) - fish.depth) * (1 - Math.exp(-dt * 0.9));
		void time;
	}

	private write(threshold: number) {
		const sun = pu.sunDirection.value;
		const sunY = Math.max(sun.y, 0.2);
		this.fish.forEach((fish, i) => {
			this.bodies.set([fish.x, fish.depth, fish.z, fish.heading], i * 4);
			this.motions.set([fish.phase, fish.turn, fish.length, fish.robe + Math.min(fish.speed / 0.5, 0.99)], i * 4);
			// (its shadow where the sun through the water lays it on the bed, softer the farther below)
			const bed = depthAt(fish.x, fish.z);
			const below = Math.max(bed - fish.depth, 0);
			const sx = fish.x - (sun.x / 1.333 / sunY) * below;
			const sz = fish.z - (sun.z / 1.333 / sunY) * below;
			this.beds.set([sx, depthAt(sx, sz), sz, iceAt(fish.x, fish.z, threshold) > 0.5 ? 0 : below], i * 4);
		});
		this.geometry.instanceCount = this.fish.length;
		this.shadowGeometry.instanceCount = this.fish.length;
		this.bodyAttribute.needsUpdate = true;
		this.motionAttribute.needsUpdate = true;
		this.bedAttribute.needsUpdate = true;
	}

	/** The body's half width at `u` (0 its snout, 1 where its tail fin starts), as a share of its length */
	private static width(u: Float) {
		// (a blunt, rounded head ; full shoulders ; a body tapering gently to a short, stout root for its tail)
		const head = saturate(u.div(0.3));
		const front = float(0.13).mul(pow(float(1).sub(float(1).sub(head).mul(float(1).sub(head))), 0.55));
		const back = mix(float(0.13), float(0.03), pow(smoothstep(0.32, 1, u), 1.15));
		return mix(front, back, step(0.3, u)) as Float;
	}

	private material() {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const u = attribute('koiU', 'float') as Float;
		const a = attribute('koiA', 'float') as Float;
		const part = attribute('koiPart', 'float') as Float;
		const body = attribute('koiBody', 'vec4') as Vec4;
		const motion = attribute('koiMotion', 'vec4') as Vec4;
		const L = motion.z;
		const phase = motion.x;
		const turn = motion.y;
		const heading = body.w;
		const forward = vec3(sin(heading), 0, cos(heading));
		const right = vec3(cos(heading), 0, sin(heading).negate());
		const up = vec3(0, 1, 0);
		// The wave down its spine : nothing at its head, more down to its tail ; its turn bends it whole
		const bendAt = (at: Float) =>
			at
				.add(0.12)
				.mul(at.add(0.12))
				.mul(sin(phase.sub(at.mul(5.2))))
				.mul(0.13)
				.add(turn.mul(at.sub(0.3)).mul(abs(at.sub(0.3))).mul(-0.42))
				.mul(L) as Float;
		const isBody = step(part, 0.5);
		const isTail = step(0.5, part).mul(step(part, 1.5));
		const isFin = step(1.5, part).mul(step(part, 3.5));
		const isDorsal = step(3.5, part);

		// Body : an ellipse round its spine, a little taller than wide at the shoulders
		const w = Koi.width(u).mul(L);
		const bodyLocal = vec3(w.mul(cos(a)), w.mul(0.82).mul(sin(a)), float(0.3).sub(u).mul(L));
		const bodyBend = bendAt(u);
		// Tail fin : a fan spread behind its end, forked, waving on with the spine
		const tailAt = float(1).add(u.mul(0.3));
		// (spreading from its narrow root, its two lobes longer than its middle : forked)
		const tailReach = u.mul(L.mul(0.26)).mul(float(0.6).add(abs(a).mul(0.4)));
		const tailLocal = vec3(a.mul(L).mul(u.mul(0.15).add(0.018)), float(0), float(0.3 - 0.97).mul(L).sub(tailReach));
		const tailBend = bendAt(tailAt);
		// Pectoral fins : a pair of fans behind its head, sculling
		const sideOf = part.sub(2.5).sign();
		// (a rounded fan from its root at the body's side, swept back, sculling slowly)
		const finRoot = vec3(sideOf.mul(Koi.width(float(0.26)).mul(L).mul(0.8)), L.mul(-0.03), float(0.3 - 0.26).mul(L));
		const sweep = float(0.75).add(sin(phase.mul(0.3).add(sideOf)).mul(0.22));
		const ray = sweep.add(a.mul(0.6));
		const finLocal = finRoot.add(
			vec3(sideOf.mul(cos(ray)), sin(phase.mul(0.3).add(sideOf.mul(1.3))).mul(0.25).mul(u), sin(ray).negate()).mul(
				u.mul(L).mul(0.13).mul(float(1).sub(a.mul(a).mul(0.3)))
			)
		);
		const finBend = bendAt(float(0.24));
		// Dorsal fin : a low crest along its back, rising and falling, leaning back
		const dorsalU = mix(float(0.32), float(0.66), u);
		const dorsalLocal = vec3(0, Koi.width(dorsalU).mul(L).mul(0.8).add(a.mul(L).mul(0.055).mul(sin(u.mul(3.1416)).pow(0.6))), float(0.3).sub(dorsalU).mul(L).sub(a.mul(L).mul(0.03)));
		const dorsalBend = bendAt(dorsalU);

		const local = bodyLocal.mul(isBody).add(tailLocal.mul(isTail)).add(finLocal.mul(isFin)).add(dorsalLocal.mul(isDorsal)) as Vec3;
		const bend = bodyBend.mul(isBody).add(tailBend.mul(isTail)).add(finBend.mul(isFin)).add(dorsalBend.mul(isDorsal));
		// (seen through the face, it looks nearer than it is : a quarter higher, as the stems)
		const centre = vec3(body.x, body.y.mul(-0.75), body.z);
		material.positionNode = centre
			.add(right.mul(local.x.add(bend)))
			.add(up.mul(local.y))
			.add(forward.mul(local.z));
		const bodyNormal = right.mul(cos(a)).add(up.mul(sin(a).div(0.82)));
		const vNormal = varying(normalize(mix(up, bodyNormal, isBody)));
		const vU = varying(mix(u, tailAt, isTail));
		const vT = varying(u);
		const vA = varying(a);
		const vPart = varying(part);
		const vDepth = varying(body.y.sub(local.y));
		const vRobe = varying(motion.w);
		const vEye = varying(vec2(float(0.3).sub(u).mul(L).sub(float(0.3 - 0.07).mul(L)), abs(local.x).sub(w.mul(0.97))).div(L));

		material.fragmentNode = Fn(() => {
			const n = normalize(vNormal) as Vec3;
			const robe = floor(vRobe);
			const seed = robe.mul(3.7);
			const isSkin = step(vPart, 0.5);
			// Its scales : rows of rounded scales along it, each overlapping the one behind, staggered row to row
			const rows = vA.div(6.2832).mul(22);
			const scaleAt = vec2(vU.mul(36).add(fract(floor(rows).mul(0.5)).mul(1)), rows) as Vec2;
			const cell = floor(scaleAt);
			const inCell = fract(scaleAt).sub(vec2(0, 0.5));
			const rim = smoothstep(0.62, 0.95, length(inCell.mul(vec2(1.25, 1.6))));
			// (lost when too fine to see : never a moiré)
			const fine = float(1).sub(smoothstep(0.25, 0.6, fwidth(scaleAt.x).max(fwidth(scaleAt.y))));
			const scales = rim.mul(fine).mul(isSkin);
			const shimmer = hash2(cell as Vec2, 41).sub(0.5).mul(fine).mul(isSkin);
			// (its patches edged scale by scale, as a koi's are, never a smooth blot)
			const ragged = hash2(cell as Vec2, 43).sub(0.5).mul(0.07).mul(isSkin);
			const at = vec2(vU.mul(2.4), cos(vA).mul(0.75)).add(vec2(seed.mul(1.37), seed.mul(0.61))) as Vec2;
			const patch = texture(this.maps.noise, at.mul(0.55)).bias(float(1)).r.add(ragged);
			const second = texture(this.maps.noise, at.mul(0.6).add(0.37)).bias(float(1)).g.add(ragged);
			const spots = texture(this.maps.noise, at.mul(1.6).add(0.71)).bias(float(0.5)).b;
			const white = vec3(0.95, 0.92, 0.86);
			const red = vec3(0.86, 0.2, 0.05);
			const black = vec3(0.035, 0.035, 0.04);
			const gold = vec3(0.95, 0.6, 0.16);
			const slate = vec3(0.42, 0.47, 0.5);
			const bronze = vec3(0.62, 0.42, 0.22);
			const reds = smoothstep(0.5, 0.56, patch);
			const kohaku = mix(white, red, reds);
			const sanke = mix(kohaku, black, smoothstep(0.72, 0.76, spots).mul(0.95));
			const showa = mix(mix(black, white, smoothstep(0.52, 0.58, second)), red, smoothstep(0.54, 0.6, patch));
			const ogon = gold.mul(second.mul(0.25).add(0.85));
			const ochiba = mix(slate, bronze, smoothstep(0.45, 0.6, patch));
			const pick = (k: number) => step(k - 0.5, robe).mul(step(robe, k + 0.5));
			let skin = kohaku.mul(pick(0)).add(sanke.mul(pick(1))).add(showa.mul(pick(2))).add(ogon.mul(pick(3))).add(ochiba.mul(pick(4))) as Vec3;
			// (paler beneath, a little darker along its back ; each scale its own faint lustre, its rim a darker line)
			skin = skin.mul(mix(float(0.9), float(1.05), saturate(n.y.negate().mul(0.5).add(0.5)))) as Vec3;
			skin = skin.mul(float(1).sub(scales.mul(0.12)).add(shimmer.mul(0.1))) as Vec3;
			// Its eyes : small, low on its flanks, barely seen from above
			const eye = smoothstep(0.011, 0.006, length(vEye)).mul(step(vPart, 0.5));
			skin = mix(skin, skin.mul(0.25).add(vec3(0.03, 0.03, 0.035)), eye.mul(0.8)) as Vec3;
			// Fins : pale, veiled, their rays fine lines, their colour a breath of the body's
			const fin = step(0.5, vPart);
			// (the crest on its back darker, as the body's own colour folded)
			const rays = smoothstep(0.5, 1, abs(sin(vA.mul(11)))).mul(0.18);
			const finColor = mix(vec3(0.94, 0.9, 0.84), skin, 0.45).mul(float(1).sub(rays));
			const albedo = mix(mix(skin, finColor, fin), skin.mul(0.7), step(3.5, vPart)) as Vec3;

			// Lit under the water : the sun through the leaves (its dapple on its back), the sky ; a sheen on its scales
			const toEye = normalize(cameraPosition.sub(positionWorld));
			const sunY = max(pu.sunDirection.y, 0.2);
			const dapple = shadeAt(this.maps, positionWorld.xz as Vec2);
			// (the water spreads the light : a soft modelling from above, never a crisp relief)
			const diffuse = saturate(dot(n, pu.sunDirection).mul(0.25).add(0.75)).mul(n.y.mul(0.15).add(0.85));
			// (the sun's network of caustics playing over its back, as over the bed)
			const play = caustics(this.maps, positionWorld.xz as Vec2, max(vDepth, 0.02)).mul(saturate(n.y)).mul(dapple).mul(3.2);
			const light = pu.sunColor
				.mul(sunY.mul(0.34).mul(diffuse).mul(dapple.mul(0.5).add(0.5)).add(play))
				.add(pu.skyZenith.mul(0.22));
			const half = normalize(pu.sunDirection.add(toEye));
			const metal = pick(3).mul(0.8).add(0.35);
			// (caught by the scales one by one, never one smooth gloss)
			const sheen = pow(saturate(dot(n, half)), 24)
				.mul(metal)
				.mul(dapple)
				.mul(float(1).sub(fin))
				.mul(shimmer.mul(1.6).add(0.6).mul(float(1).sub(scales.mul(0.6))))
				.mul(0.22);
			const down = max(toEye.y, 0.2);
			const depth = max(vDepth, 0.005);
			const path = depth.div(down).add(depth.div(sunY));
			const through = exp(pu.absorb.mul(path).negate());
			const veil = float(1).sub(exp(depth.div(down).mul(-3)));
			// (its colours dulled by the water between : never as bright as on the bank)
			const muted = mix(vec3(dot(albedo, vec3(0.3, 0.5, 0.2))), albedo, 0.95).mul(0.8);
			const color = muted.mul(light).add(pu.sunColor.mul(sheen)).mul(through).add(pu.scatter.mul(veil).mul(2.2));
			// (how much of it the water lets through : near the face nearly all, lost into the water deeper down ; its fins
			// thin and veiled, fading out at their edges)
			const edge = smoothstep(1, 0.6, abs(vA)).mul(0.5).add(0.5).mul(smoothstep(1, 0.7, vT));
			// (its outline lost into the water : turned away from the eye, the body thins out)
			const facing = smoothstep(0, 0.45, abs(dot(n, toEye)));
			const seen = exp(depth.mul(-3.6))
				.mul(0.75)
				.mul(mix(facing, float(0.5).mul(edge), fin));
			If(seen.lessThan(0.01), () => {
				Discard();
			});
			return vec4(color, seen);
		})();
		return material;
	}

	/** A soft dark ellipse on the bed under each, along its heading : sharper the nearer it swims to the bed */
	private shadowMaterial() {
		const material = new NodeMaterial();
		const corner = attribute('corner', 'vec2') as Vec2;
		const body = attribute('koiBody', 'vec4') as Vec4;
		const bed = attribute('koiBed', 'vec4') as Vec4;
		const heading = body.w;
		const forward = vec3(sin(heading), 0, cos(heading));
		const right = vec3(cos(heading), 0, sin(heading).negate());
		const spread = bed.w.mul(0.25).add(0.04);
		const half = vec2(spread.add(0.05), spread.add(0.2));
		material.positionNode = vec3(bed.x, bed.y.mul(-0.75).add(0.002), bed.z)
			.add(right.mul(corner.x.mul(half.x)))
			.add(forward.mul(corner.y.mul(half.y)));
		const vCorner = varying(corner);
		const vSoft = varying(spread);
		const vDepth = varying(bed.y);
		const vShown = varying(step(1e-4, bed.w).add(step(bed.w, 1e-4).mul(step(0.0001, body.y))).min(1));
		material.fragmentNode = Fn(() => {
			const r = length(vCorner);
			const dark = smoothstep(1, float(0.2), r).mul(float(0.16).div(vSoft.mul(6).add(1))).mul(exp(vDepth.mul(-1.4))).mul(vShown);
			If(dark.lessThan(0.005), () => {
				Discard();
			});
			return vec4(vec3(0), dark);
		})();
		return material;
	}

	public dispose() {
		this.geometry.dispose();
		this.shadowGeometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
		(this.shadow.material as NodeMaterial).dispose();
	}
}

/** A koi's parts in one buffer : its body (rings round its spine), its tail fin, its two pectoral fins, its dorsal crest */
function fishGeometry() {
	const us: number[] = [];
	const as: number[] = [];
	const parts: number[] = [];
	const index: number[] = [];
	const grid = (part: number, rows: number, columns: number, aFrom: number, aTo: number, wrap: boolean) => {
		const start = us.length;
		for (let i = 0; i <= rows; i++) {
			for (let j = 0; j <= columns; j++) {
				us.push(i / rows);
				as.push(aFrom + ((aTo - aFrom) * j) / columns);
				parts.push(part);
			}
		}
		for (let i = 0; i < rows; i++) {
			for (let j = 0; j < columns; j++) {
				const k = start + i * (columns + 1) + j;
				index.push(k, k + columns + 1, k + 1, k + 1, k + columns + 1, k + columns + 2);
			}
		}
		void wrap;
	};
	grid(0, 28, 16, 0, Math.PI * 2, true);
	grid(1, 6, 10, -1, 1, false);
	grid(2, 4, 6, -1, 1, false);
	grid(3, 4, 6, -1, 1, false);
	grid(4, 10, 2, 0, 1, false);
	const geometry = new InstancedBufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(new Float32Array(us.length * 3), 3));
	geometry.setAttribute('koiU', new BufferAttribute(new Float32Array(us), 1));
	geometry.setAttribute('koiA', new BufferAttribute(new Float32Array(as), 1));
	geometry.setAttribute('koiPart', new BufferAttribute(new Float32Array(parts), 1));
	geometry.setIndex(index);
	return geometry;
}
