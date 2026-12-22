import {
	Discard,
	Fn,
	If,
	abs,
	atan,
	attribute,
	cameraPosition,
	cos,
	cross,
	float,
	floor,
	fract,
	instanceIndex,
	length,
	max,
	mix,
	mod,
	normalize,
	pow,
	select,
	sin,
	smoothstep,
	step,
	texture,
	uniform,
	uniformArray,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import { BufferAttribute, DoubleSide, InstancedBufferGeometry, MathUtils, Mesh, NodeMaterial, type Texture, Vector3, Vector4 } from 'three/webgpu';

import type { Season } from '../garden/seasons';
import type { Float, Vec2, Vec3, Vec4 } from '../garden/shared';

import { pu } from './looks';
import { glowsAt, grade, hash2 } from './water';

/** Kinds : 0 petals (spring), 1 down (summer), 2 leaves (autumn), 3 snow (winter) ; as many of each in the air at most */
const PER_KIND = 70;
const KINDS = 4;
/** How many of each kind fly in each season (0..1 of PER_KIND) */
const WEIGHTS: Record<Season, [number, number, number, number]> = {
	spring: [0.75, 0.1, 0, 0],
	summer: [0.05, 0.45, 0, 0],
	autumn: [0, 0.05, 0.8, 0],
	winter: [0, 0, 0, 1]
};
/** The air they fall through : how high they start (m), the side of the square of water they keep to around the eye */
const HEIGHT = 1.4;
const SPAN = 4.2;
/** As many animals on the water at once at most, for it to fall around */
const MOST_AFLOAT = 8;
/** Per kind : falling speed (m/s), size (m), sway (m), tumbling (rad/s) */
const MOTION = {
	speed: [0.16, 0.06, 0.22, 0.13],
	size: [0.014, 0.01, 0.026, 0.011],
	sway: [0.22, 0.3, 0.3, 0.14],
	tumble: [2.2, 0.8, 1.6, 1.1]
};

/** A snow crystal at `p` (−1..1) : six branched arms around a small plate ; 1 inside */
const snowCrystal = (p: Vec2, variety: Float) => {
	const radius = p.length();
	const sector = Math.PI / 3;
	const turned = mod(atan(p.y, p.x).add(sector / 2), sector).sub(sector / 2);
	const q = vec2(cos(turned), abs(sin(turned))).mul(radius);
	const width = mix(float(0.09), float(0.035), q.x);
	let inside = step(q.y, width).mul(step(q.x, 0.95)) as Float;
	const lean = vec2(0.5, 0.866);
	const across = vec2(-0.866, 0.5);
	[
		[0.32, 0.3],
		[0.56, 0.22]
	].forEach(([at, reach]) => {
		const from = q.sub(vec2(mix(float(at), float(at + 0.06), variety), 0));
		const along = from.dot(lean);
		const branch = step(abs(from.dot(across)), 0.04).mul(step(0, along)).mul(step(along, reach));
		inside = inside.max(branch) as Float;
	});
	const plate = step(q.x.mul(0.866).add(q.y.mul(0.5)), mix(float(0.14), float(0.22), variety));
	return inside.max(plate) as Float;
};

/**
 * What the air carries over the pond, by season : cherry petals, thistle down, dead leaves, snow. Each one's path is a
 * function of time (nothing simulated), its place fixed on the water as the eye moves, and it fades as it reaches the
 * face of the water.
 */
export class PondAir {
	public readonly mesh: Mesh;
	private readonly center = uniform(new Vector3());
	private readonly weights = uniformArray([0, 0, 0, 0], 'float');
	private readonly current: number[] = [0, 0, 0, 0];
	/** Those on the water it falls around, never on them : where (x, z), how far they reach (m ; 0, no one) */
	private readonly afloat = uniformArray(Array.from({ length: MOST_AFLOAT }, () => new Vector4()), 'vec4');

	constructor(private readonly noise: Texture) {
		const geometry = new InstancedBufferGeometry();
		geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
		geometry.setIndex([0, 1, 2, 0, 2, 3]);
		geometry.instanceCount = PER_KIND * KINDS;
		this.mesh = new Mesh(geometry, this.material());
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 5;
		this.mesh.name = 'Air';
	}

	/** A frame : around where the eye looks (x, z), the season's kinds coming in and out slowly */
	public update(delta: number, x: number, z: number, season: Season, afloat: readonly { x: number; z: number; reach: number }[] = []) {
		(this.afloat.array as Vector4[]).forEach((slot, i) => {
			const one = afloat[i];
			slot.set(one?.x ?? 0, one?.z ?? 0, one?.reach ?? 0, 0);
		});
		this.center.value.set(x, 0, z);
		const wanted = WEIGHTS[season];
		const ease = 1 - Math.exp(-delta * 0.6);
		for (let k = 0; k < KINDS; k++) {
			this.current[k] = MathUtils.lerp(this.current[k], wanted[k], ease);
			(this.weights.array as number[])[k] = this.current[k];
		}
		this.mesh.visible = this.current.some((weight) => weight > 0.005);
	}

	/** At once, as the season is set without its change */
	public settle(season: Season) {
		WEIGHTS[season].forEach((weight, k) => {
			this.current[k] = weight;
			(this.weights.array as number[])[k] = weight;
		});
	}

	private material() {
		const material = new NodeMaterial();
		material.transparent = true;
		material.depthWrite = false;
		material.side = DoubleSide;
		const id = instanceIndex.toFloat();
		const kind = floor(id.div(PER_KIND));
		const seed = vec2(id, kind.add(3.1));
		const random = (salt: number) => hash2(seed, salt);
		const pick = (values: number[]) => select(kind.lessThan(1), float(values[0]), select(kind.lessThan(2), float(values[1]), select(kind.lessThan(3), float(values[2]), float(values[3])))) as Float;
		const speed = pick(MOTION.speed).mul(random(1).mul(0.5).add(0.75));
		const size = pick(MOTION.size).mul(random(2).mul(0.5).add(0.75));
		// (in the air or not : as many as its season wants, each coming and going softly)
		const weight = this.weights.element(kind as unknown as never) as unknown as Float;
		const shown = smoothstep(random(3), random(3).add(0.15), weight);
		// Its fall : from above, down to the water, again and again
		const fall = fract(pu.time.mul(speed).div(HEIGHT).add(random(4)));
		const y = float(HEIGHT).mul(float(1).sub(fall));
		const swayPace = random(5).mul(0.6).add(0.7);
		const sway = vec2(sin(pu.time.mul(swayPace).add(random(6).mul(6.28))), cos(pu.time.mul(swayPace.mul(0.8)).add(random(7).mul(6.28)))).mul(pick(MOTION.sway));
		const drift = pu.windDirection.mul(fall.mul(HEIGHT * 0.5).mul(pu.wind.add(0.3)));
		// (its place fixed on the water : it wraps around the eye's square, never carried along by the eye)
		const home = vec2(random(8), random(9)).mul(SPAN);
		const around = mod(home.sub(this.center.xz).add(SPAN * 0.5), SPAN).sub(SPAN * 0.5).add(this.center.xz);
		const free = vec3(around.x.add(sway.x).add(drift.x), y, around.y.add(sway.y).add(drift.y));
		// (around the animals, as the eye sees it over the water : the nearer their middle, the farther it slips aside)
		const eye = cameraPosition;
		const depth = eye.y.div(eye.y.sub(y).max(0.05)) as Float;
		let seen = eye.xz.add(free.xz.sub(eye.xz).mul(depth)) as Vec2;
		for (let i = 0; i < MOST_AFLOAT; i++) {
			const one = this.afloat.element(i) as unknown as Vec4;
			const from = seen.sub(one.xy);
			const far = length(from).max(1e-4);
			const wide = one.z.mul(2.4);
			seen = seen.add(from.div(far).mul(wide.sub(far).max(0).mul(0.5))) as Vec2;
		}
		const aside = eye.xz.add(seen.sub(eye.xz).div(depth));
		const at = vec3(aside.x, y, aside.y);
		// (it fades as it reaches the water, and comes in softly from above)
		const fade = smoothstep(0, 0.08, y).mul(smoothstep(HEIGHT, HEIGHT - 0.25, y)).mul(shown);
		// Facing the eye, turning over as it falls
		const toEye = normalize(cameraPosition.sub(at));
		const right = normalize(cross(vec3(0, 1, 0), toEye));
		const up = cross(toEye, right);
		const spin = pu.time.mul(pick(MOTION.tumble)).add(random(10).mul(6.28));
		const flip = cos(pu.time.mul(pick(MOTION.tumble).mul(0.7)).add(random(11).mul(6.28))).mul(0.6).add(0.4).abs().max(0.42);
		const corner = attribute('position', 'vec3').xy as Vec2;
		const turned = vec2(corner.x.mul(cos(spin)).sub(corner.y.mul(sin(spin))), corner.x.mul(sin(spin)).add(corner.y.mul(cos(spin))));
		const local = vec2(turned.x, turned.y.mul(select(kind.lessThan(3), flip, float(1)))).mul(size.mul(step(0.001, fade)));
		material.positionNode = at.add(right.mul(local.x)).add(up.mul(local.y));
		const vCorner = varying(corner);
		const vFade = varying(fade);
		const vKind = varying(kind);
		const vTone = varying(random(12));
		const vAt = varying(at);
		material.fragmentNode = Fn(() => {
			const p = vCorner as unknown as Vec2;
			// (rounded : interpolated, a leaf's 2 comes as 1.9999 here and there, and those pixels would be thistle down)
			const k = floor((vKind as unknown as Float).add(0.5));
			const tone = vTone as unknown as Float;
			const r = length(p);
			// (each its own outline : a notched petal, a tuft of down, a pointed leaf, a crystal)
			const petalWidth = float(1).sub(p.y.mul(p.y)).max(0).sqrt().mul(p.y.mul(0.27).add(0.6));
			const petal = step(abs(p.x), petalWidth).mul(step(p.y, abs(p.x).mul(1.25).add(0.68)));
			const down = smoothstep(1, 0.2, r).mul(pow(abs(cos(atan(p.y, p.x).mul(6))), 3).mul(0.6).add(0.4)).max(smoothstep(0.3, 0.1, r));
			const leafWidth = float(1).sub(p.y.mul(p.y)).mul(0.5).max(0);
			const leaf = step(abs(p.x), leafWidth).max(step(abs(p.x), 0.05).mul(step(p.y, -0.6)).mul(step(-1, p.y)));
			const crystal = snowCrystal(p, tone);
			const cover = select(k.lessThan(1), petal, select(k.lessThan(2), down.mul(0.85), select(k.lessThan(3), leaf, crystal))) as Float;
			const alpha = cover.mul(vFade as unknown as Float);
			If(alpha.lessThan(0.02), () => {
				Discard();
			});
			const colors = [
				[vec3(0.86, 0.5, 0.6), vec3(0.9, 0.66, 0.72)],
				[vec3(0.92, 0.9, 0.84), vec3(0.98, 0.97, 0.93)],
				[vec3(0.75, 0.33, 0.08), vec3(0.55, 0.36, 0.12)],
				[vec3(0.9, 0.94, 1), vec3(0.95, 0.97, 1)]
			].map(([a, b]) => mix(a, b, tone));
			const base = select(k.lessThan(1), colors[0], select(k.lessThan(2), colors[1], select(k.lessThan(3), colors[2], colors[3]))) as Vec3;
			// (the leaf : its midrib sunk, its veins aslant, its flesh swelling between them, its edge and its spots dried ; the
			// petal : its fibres fanning from its root, deep pink there, dished, folded down its middle)
			const isLeaf = step(1.5, k).mul(step(k, 2.5)) as Float;
			const isPetal = step(k, 0.5) as Float;
			const stain = texture(this.noise, p.mul(0.4).add(tone.mul(7)) as Vec2).rgb;
			const rib = smoothstep(0.07, 0.015, abs(p.x));
			const row = p.y.sub(abs(p.x).mul(0.9)).mul(9).add(stain.x.mul(1.2));
			const swell = abs(sin(row.mul(1.5708)));
			const edge = smoothstep(0.55, 1, abs(p.x).div(leafWidth.max(0.02)).add(stain.y.sub(0.5).mul(0.7)));
			const fibres = sin(p.x.div(p.y.add(1.35)).mul(62).add(stain.x.mul(3))).mul(0.5).add(0.5);
			const aged = smoothstep(0.62, 0.72, stain.z).mul(0.45).max(edge.mul(0.6));
			const leafy = mix(base.mul(stain.y.mul(0.7).add(0.62)), vec3(0.2, 0.1, 0.035), aged)
				.mul(swell.pow(0.5).mul(0.22).add(0.8))
				.mul(smoothstep(-0.5, 0.5, p.x.add(sin(row.mul(3.1416)).mul(0.08))).mul(0.5).add(0.62));
			const silky = mix(base, vec3(0.7, 0.2, 0.36), smoothstep(-0.05, -0.95, p.y).mul(0.75))
				.mul(fibres.mul(0.13).add(0.89))
				.mul(smoothstep(0, 0.09, abs(p.x)).mul(0.1).add(0.9))
				.mul(stain.y.mul(0.22).add(0.88))
				.mul(smoothstep(-0.55, 0.45, p.x.add(stain.x.sub(0.5).mul(0.3))).mul(0.3).add(0.72));
			const other = base.mul(smoothstep(1.1, 0.1, r).mul(-0.14).add(1)).mul(0.92);
			const albedo = mix(mix(other, silky, isPetal), mix(leafy, base.mul(0.5), rib.mul(0.5)).mul(0.62), isLeaf) as Vec3;
			const lit = albedo.mul(pu.sunColor.mul(0.5).add(pu.skyZenith.mul(0.55)).add(glowsAt(vAt as unknown as Vec3).mul(0.4)));
			return vec4(grade(lit as Vec3), max(alpha, 0));
		})();
		return material;
	}

	public dispose() {
		this.mesh.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}

