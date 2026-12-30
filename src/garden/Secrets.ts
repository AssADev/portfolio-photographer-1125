import {
	Discard,
	Fn,
	If,
	abs,
	attribute,
	cameraPosition,
	cos,
	cross,
	dFdx,
	dFdy,
	dot,
	float,
	floor,
	instanceIndex,
	length,
	mix,
	normalize,
	positionGeometry,
	positionWorld,
	pow,
	saturate,
	sin,
	smoothstep,
	step,
	texture,
	uniform,
	varying,
	vec2,
	vec3
} from 'three/tsl';
import {
	BufferAttribute,
	BufferGeometry,
	DoubleSide,
	Group,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	Mesh,
	NodeMaterial,
	type PerspectiveCamera,
	type Vector2,
	Vector2 as Vec2Value,
	Vector3
} from 'three/webgpu';

import { $find } from '#stores/secrets.ts';

import { between, ease } from '#utils/math.ts';
import { asked, feast, hasButterflies, isChristmas, lucky } from '#utils/secrets.ts';

import { cue } from '../sound/cues';
import { type Around, type Box, Dance } from './Dance';
import { PATH } from './config';
import { createEgg, eggNormal, eggPaint } from './eggs';
import {
	type Float,
	type Vec2,
	type Vec3,
	type Vec4,
	cellRandom,
	dapple,
	fieldInside,
	fieldUV,
	foliageLight,
	lawnAt,
	output,
	seasonShare,
	sampleNoise,
	seasonValue,
	u
} from './shared';
import { Midsummer } from './Midsummer';
import { Robin } from './Robin';
import { Wanderers } from './Wanderers';
import { pressedAt } from './pressed';
import { offSheets } from './world/Fauna';
import type { GroundInputs } from './world/Grass';
import { flowersAround } from './world/Litter';
import { atlases, cellUV, insideCell } from './world/atlases';

/** What they are told, every frame */
export type Moment = {
	delta: number;
	time: number;
	camera: PerspectiveCamera;
	/** The lawn is there, all of it, at the home */
	open: boolean;
	night: boolean;
	snowing: boolean;
	/** Where the eye rests on the ground, and where each print lies */
	focus: Vector3;
	places: Vector2[];
	/** Where the pointer lies on the lawn, if it does */
	pointer: Vector3 | null;
};

const LAWN = 0.36;

const lit = (albedo: Vec3, n: Vec3, occlusion: Float | number = 1, through = 0.3) => {
	const toEye = normalize(cameraPosition.sub(positionWorld)) as Vec3;
	return foliageLight(albedo, n, toEye, positionWorld as unknown as Vec3, (typeof occlusion === 'number' ? float(occlusion) : occlusion), dapple(positionWorld as unknown as Vec3), float(through)) as Vec3;
};

/** The flowers sown or planted in the lawn (`Fauna`) */
type Beds = { flowersAround: (x: number, z: number) => number; keepClovers: (at: Vector3 | null) => void };

/** Clovers in the lawn, one visit in so many ; a robin in the snow */
const CLOVER_ODDS = 12;
const ROBIN_ODDS = 3;

/** How long a patch of clovers takes to come up, and to go (s) ; what each of them takes of it */
const COMES = 3.4;
const GOES = 0.7;
const EACH = 0.38;

/**
 * A few clovers half hidden in the grass near one of the prints : all of three leaves, but one. They come up one after
 * the other, each stalk first, its leaves folded, opening as it stands. Pressed, that one is found
 */
class Clover {
	public readonly mesh: Mesh<BufferGeometry, NodeMaterial>;
	private readonly grown = uniform(0);
	private readonly lucky = new Vector3();
	/** Which print it grows by, this visit */
	private readonly by = Math.floor(Math.random() * 5);
	private spot: Vector3 | null = null;
	private around = 0;
	private found = false;
	private readonly flowers = flowersAround();

	/** `beds` : how far the flowers sown there are, and to keep them off it */
	constructor(private readonly beds: Beds) {
		const [position, tint, index, foots, heads]: number[][] = [[], [], [], [], []];
		/** The one being shaped : where it comes out of the ground and when (0..1), where its leaves meet */
		let [foot, head, late] = [new Vector3(), new Vector3(), 0];
		const put = (at: Vector3, across: number, along: number, own: number) => {
			position.push(at.x, at.y, at.z);
			tint.push(across, along, own);
			foots.push(foot.x, foot.z, late);
			// (a stalk's points follow their own way up)
			const { x, y, z } = across > 5 ? at : head;
			heads.push(x, y, z);
			return position.length / 3 - 1;
		};
		const stalks = 9;
		for (let k = 0; k < stalks; k++) {
			const four = k === 0;
			const angle = k * 2.4 + between(-0.3, 0.3);
			const far = four ? 0.05 : 0.09 + Math.sqrt(k / stalks) * 0.2;
			foot = new Vector3(Math.cos(angle) * far, 0, Math.sin(angle) * far);
			const top = foot.clone().add(new Vector3(between(-0.02, 0.02), LAWN + (four ? 0.045 : between(-0.03, 0.03)), between(-0.02, 0.02)));
			if (four) this.lucky.copy(top);
			head = top;
			// (from the middle outwards, the one of four leaves the last)
			late = four ? 1 : ((k - 1) / (stalks - 1)) * 0.9 + between(0, 0.06);
			// (each leans its own way, its leaves drooping a little from its stalk)
			const lean = new Vector3(between(-0.28, 0.28), 1, between(-0.1, 0.4)).normalize();
			const size = four ? 0.058 : between(0.04, 0.054);
			const own = between(0.78, 1.05);
			const spin = Math.random() * 6.28;
			const [right, front] = [new Vector3(1, 0, 0).cross(lean).normalize(), new Vector3()];
			front.crossVectors(lean, right);
			const many = four ? 4 : 3;
			for (let leaf = 0; leaf < many; leaf++) {
				const turn = spin + (leaf / many) * Math.PI * 2 + between(-0.07, 0.07);
				const long = size * between(0.92, 1.06);
				const droop = between(0.02, 0.16);
				const point = (across: number, along: number) => {
					const high = 0.2 * along + Math.abs(across) * 0.3 * (1 - along * 0.3) - (0.2 + droop) * along * along;
					const at = top
						.clone()
						.addScaledVector(right, (Math.cos(turn) * along - Math.sin(turn) * across) * long)
						.addScaledVector(front, (Math.sin(turn) * along + Math.cos(turn) * across) * long)
						.addScaledVector(lean, high * long);
					return put(at, across, along, own);
				};
				const steps = 26;
				const heart = point(0, 0.52);
				const rings = [0.34, 0.68, 1].map((ring) =>
					Array.from({ length: steps }, (_, i) => {
						const a = (i / steps) * Math.PI * 2 - Math.PI;
						// (round, drawn to a point at the stalk, barely notched at its end)
						const reach = 0.455 + 0.075 * ((1 - Math.cos(a)) / 2) ** 5 - 0.085 * Math.exp(-((a / 0.27) ** 2));
						const wide = (four ? 0.86 : 1) * (1 - 0.34 * ((1 - Math.cos(a)) / 2) ** 2);
						return point(Math.sin(a) * reach * wide * ring, 0.52 + Math.cos(a) * reach * ring);
					})
				);
				for (let i = 0; i < steps; i++) {
					const j = (i + 1) % steps;
					index.push(heart, rings[0][i], rings[0][j]);
					for (let n = 0; n < 2; n++) index.push(rings[n][i], rings[n + 1][i], rings[n + 1][j], rings[n][i], rings[n + 1][j], rings[n][j]);
				}
			}
			// (its stalk, down between the blades)
			const wide = 0.0035;
			let [a, b] = [-1, -1];
			for (let i = 0; i <= 4; i++) {
				const at = top.clone().lerp(foot, i / 4);
				at.x += Math.sin((i / 4) * Math.PI) * 0.02;
				const [c, d] = [put(at.clone().setX(at.x - wide), 9, 0, own), put(at.clone().setX(at.x + wide), 9, 0, own)];
				if (i) index.push(a, c, b, b, c, d);
				[a, b] = [c, d];
			}
		}
		const geometry = new BufferGeometry();
		geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
		geometry.setAttribute('leaf', new BufferAttribute(new Float32Array(tint), 3));
		geometry.setAttribute('foot', new BufferAttribute(new Float32Array(foots), 3));
		geometry.setAttribute('head', new BufferAttribute(new Float32Array(heads), 3));
		geometry.setIndex(index);
		geometry.computeVertexNormals();
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const p = positionGeometry as unknown as Vec3;
		const from = attribute('foot', 'vec3') as Vec3;
		const meets = attribute('head', 'vec3') as Vec3;
		const own = saturate(this.grown.sub(from.z.mul(1 - EACH)).div(EACH)) as Float;
		const risen = float(1).sub(pow(float(1).sub(own), 3)) as Float;
		const unfolded = smoothstep(0.25, 1, own);
		const stands = vec3(mix(from.x, meets.x, risen), meets.y.mul(risen), mix(from.y, meets.z, risen));
		// (its leaves, held up against one another, come down as they open)
		const leaf = p.sub(meets) as Vec3;
		const wide = unfolded.mul(0.85).add(0.15);
		const folded = vec3(leaf.x.mul(wide), leaf.y.add(length(leaf.xz).mul(float(1).sub(unfolded)).mul(0.8)), leaf.z.mul(wide)).mul(smoothstep(0, 0.45, own).mul(0.5).add(unfolded.mul(0.5)));
		const at = stands.add(folded);
		const sway = sin(u.time.mul(1.1).add(p.x.mul(9))).mul(0.008).mul(u.windStrength).mul(at.y);
		material.positionNode = vec3(at.x.add(sway), at.y, at.z);
		const vLeaf = varying(attribute('leaf', 'vec3') as Vec3);
		const vNormal = varying(attribute('normal', 'vec3') as Vec3);
		material.fragmentNode = Fn(() => {
			const [across, along] = [abs(vLeaf.x), vLeaf.y];
			const onStalk = step(5, across);
			const n = normalize(vNormal);
			const facing = n.mul(step(0, n.y).mul(2).sub(1)) as Vec3;
			// (a dull deep green like the grass it hides in, its fold, a few faint veins, a breath of the pale mark clover has)
			const veins = pow(sin(along.mul(26).sub(across.mul(21))).mul(0.5).add(0.5), 5).mul(0.1);
			const fold = smoothstep(0.03, 0.006, across).mul(0.22);
			const mark = smoothstep(0.17, 0.02, abs(along.sub(0.56).add(across.mul(0.5)))).mul(smoothstep(0.42, 0.2, across));
			const green = mix(vec3(0.04, 0.105, 0.022), vec3(0.085, 0.18, 0.034), smoothstep(0.05, 0.95, along)).mul(vLeaf.z);
			const blade = mix(green.mul(veins.add(1)).mul(float(1).sub(fold)), vec3(0.16, 0.26, 0.1), mark.mul(0.26));
			// (in the snow, rime on it as on the grass : thick along its edges, in grains over the rest, less in its fold)
			const cold = seasonValue('snow', seasonShare(positionWorld.xz as unknown as Vec2)) as Float;
			const grains = sampleNoise(vec2(vLeaf.x, vLeaf.y).mul(0.9).add(vLeaf.z.mul(7)) as Vec2);
			const rim = length(vec2(across.div(0.42), along.sub(0.52).div(0.46)));
			const rime = smoothstep(0.55, 1.02, rim.add(grains.b.sub(0.5).mul(0.6))).mul(0.72).add(smoothstep(0.5, 0.72, grains.r).mul(0.16)).add(0.1).mul(float(1).sub(fold)).min(0.92);
			const albedo = mix(mix(blade, vec3(0.12, 0.17, 0.05), onStalk), vec3(0.6, 0.68, 0.74), mix(rime, float(0.3), onStalk).mul(cold)) as Vec3;
			const open = mix(smoothstep(-0.05, 0.5, along).mul(0.45).add(0.55), float(0.5), onStalk) as Float;
			return output(lit(albedo, facing, open, 0.7));
		})();
		this.mesh = new Mesh(geometry, material);
		this.mesh.name = 'Clover';
		this.mesh.frustumCulled = false;
		this.mesh.visible = false;
	}

	public update({ delta, open, focus, places, camera }: Moment) {
		// (other prints : it grows by another)
		if (places.length !== this.around) {
			this.around = places.length;
			this.spot = null;
			this.beds.keepClovers(null);
			this.grown.value = 0;
		}
		if (open && !this.spot && places.length) {
			const near = places.reduce((a, b) => (Math.hypot(a.x - focus.x, a.y - focus.z) < Math.hypot(b.x - focus.x, b.y - focus.z) ? a : b));
			const own = asked('clover') ? near : places[this.by % places.length];
			if (Math.hypot(own.x - focus.x, own.y - focus.z) < 0.5) this.spot = this.search(own, camera);
			if (this.spot) {
				this.mesh.position.set(this.spot.x, 0, this.spot.z);
				this.beds.keepClovers(this.spot);
			}
		}
		const there = open && !!this.spot && Math.abs(this.spot.z - focus.z) < 6;
		this.grown.value = Math.max(0, Math.min(1, this.grown.value + (there ? delta / COMES : -delta / GOES)));
		this.mesh.visible = this.grown.value > 0.01;
	}

	/** Clear of every sheet and in sight from its print, where the lawn has no flower near : nowhere, if there is no such place */
	private search(by: Vector2, camera: PerspectiveCamera) {
		const at = new Vector3();
		let best: Vector3 | null = null;
		let most = 0.44;
		for (let i = 0; i < 160 && most < 0.62; i++) {
			const angle = Math.random() * Math.PI * 2;
			const far = between(0.7, 1.9);
			at.set(by.x + Math.cos(angle) * far, LAWN, by.y + Math.sin(angle) * far * 0.6);
			const seen = _v.copy(at).project(camera);
			if (Math.abs(seen.x) > 0.82 || Math.abs(seen.y) > 0.68 || !offSheets(at.x, at.z, 0.34)) continue;
			const room = Math.min(this.flowers(at.x, at.z), this.beds.flowersAround(at.x, at.z) + 0.1);
			if (room < most) continue;
			most = room;
			best = at.clone();
		}
		return best;
	}

	/** Pressed at (x, z) of the ground, seen by `camera` : its one with four leaves or not */
	public press(x: number, z: number, camera: PerspectiveCamera) {
		if (this.found || !this.spot || this.grown.value < 0.95) return false;
		const [px, pz] = pressedAt(camera.position, this.spot.x + this.lucky.x, this.lucky.y, this.spot.z + this.lucky.z);
		if (Math.hypot(px - x, pz - z) > 0.17) return false;
		this.found = true;
		return true;
	}

	public dispose() {
		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
	}
}

/** At Easter, painted eggs in the grass, where the season's flowers stood */
class LawnEggs {
	public readonly mesh: Mesh;
	private readonly geometry = createEgg();
	private readonly columns = uniform(1);
	private readonly origin = uniform(new Vec2Value());
	private readonly cell = 0.58;
	/** They come up one after the other, once they are ready */
	private readonly laid = uniform(0);

	constructor(press: GroundInputs['press']) {
		const index = instanceIndex.toFloat();
		const row = floor(index.div(this.columns));
		const cell = this.origin.add(vec2(index.sub(row.mul(this.columns)), row)) as Vec2;
		const random = (salt: number) => cellRandom(cell, 910 + salt);
		const ground = cell.add(vec2(random(1), random(2)).mul(0.7).add(0.15)).mul(this.cell) as Vec2;
		const clear = smoothstep(0.35, 0.1, texture(press.texture, fieldUV(ground)).r);
		const size = random(3).mul(0.02).add(0.082).mul(step(random(4), 0.62)).mul(clear).mul(fieldInside(fieldUV(ground))).mul(smoothstep(0.4, 1, lawnAt(ground))).mul(smoothstep(random(9).mul(0.7), random(9).mul(0.7).add(0.3), this.laid));
		const turn = random(5).mul(6.283);
		const lie = random(6).mul(0.5).add(1.05);
		const p = positionGeometry as unknown as Vec3;
		const turned = (v: Vec3) => {
			const [c, s] = [cos(lie), sin(lie)];
			const down = vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c)));
			return vec3(down.x.mul(cos(turn)).add(down.z.mul(sin(turn))), down.y, down.z.mul(cos(turn)).sub(down.x.mul(sin(turn)))) as Vec3;
		};
		const material = new NodeMaterial();
		const local = turned(p);
		// (nestled between the blades, the tips of some before it)
		material.positionNode = vec3(ground.x, float(LAWN - 0.035).add(random(7).mul(0.03)), ground.y).add(local.mul(size));
		const vRest = varying(p);
		const vNormal = varying(turned(eggNormal(p)));
		const vHigh = varying(local.y);
		const vSeed = varying(random(8));
		material.fragmentNode = Fn(() => {
			const n = normalize(vNormal) as Vec3;
			const toEye = normalize(cameraPosition.sub(positionWorld));
			const shell = eggPaint(vRest, vSeed).mul(1.12);
			// (deep in the grass, green and dark ; a soft gloss on its paint)
			const open = smoothstep(-0.9, 0.35, vHigh);
			const gloss = pow(saturate(dot(n, normalize(u.sunDirection.add(toEye)))), 26).mul(0.16);
			const colour = lit(shell.mul(shell.mul(0.3).add(0.72)).mul(mix(vec3(0.5, 0.6, 0.36), vec3(1.06, 1, 0.92), open)) as Vec3, n, open.mul(0.55).add(0.45) as Float, 0);
			return output(colour.add(u.sunColor.mul(gloss).mul(dapple(positionWorld as unknown as Vec3))) as Vec3);
		})();
		this.mesh = new Mesh(this.geometry, material);
		this.update();
		this.mesh.name = 'LawnEggs';
		this.mesh.frustumCulled = false;
	}

	public update(moment?: Moment) {
		if (moment?.open) this.laid.value = Math.min(1, this.laid.value + moment.delta / 2.4);
		const [origin, extent] = [u.fieldOrigin.value, u.fieldSize.value];
		const [columns, rows] = [Math.ceil(extent.x / this.cell), Math.ceil(extent.y / this.cell)];
		this.columns.value = columns;
		this.origin.value.set(Math.floor(origin.x / this.cell), Math.floor(origin.y / this.cell));
		this.geometry.instanceCount = columns * rows;
	}

	public dispose() {
		this.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}

const _v = new Vector3();
const _ahead = new Vector3();

const CLOUD = 44;
/** How long each takes to cross the screen (s), how far past its edges it comes and goes (1 : the edge itself) */
const CROSSES = [5.5, 8.5] as const;
const PAST = 1.25;
/** How much nearer to the eye than the print held up to it (units ; farther before it, they would be out of focus) */
const BEFORE = 0.35;
/** They set off within so long, and from then on those gone out of sight do not come back (s) */
const SETS_OFF = 5;
const LASTS = 14;
const KINDS = [0, 1, 2, 3, 6];

/**
 * On the great days, a cloud of butterflies takes flight : in from under the screen, up over all of it, out by its top.
 * They fly over the lawn, not over the screen : the page scrolled, they go by with the grass, and those it leaves behind
 * come in again by its other edge, unseen (tied to the screen, they slid along with it, as if on a pane of glass)
 */
class Butterflies {
	public readonly mesh: Mesh;
	private readonly geometry = new InstancedBufferGeometry();
	private readonly at = new InstancedBufferAttribute(new Float32Array(CLOUD * 4), 4);
	private readonly way = new InstancedBufferAttribute(new Float32Array(CLOUD * 4), 4);
	private readonly flies = Array.from({ length: CLOUD }, (_, i) => ({
		seed: Math.random() * 100,
		late: Math.random() ** 1.4 * SETS_OFF,
		lasts: between(...CROSSES),
		high: Math.random(),
		kind: KINDS[i % KINDS.length],
		lane: ((i + Math.random()) / CLOUD) * 2 - 1,
		/** Before it sets off, in the air (since when, s), gone for good */
		state: 'waits' as 'waits' | 'flies' | 'gone',
		age: 0,
		x: 0,
		z: 0
	}));
	private clock = -1.5;

	constructor() {
		const { geometry } = this;
		const [position, inCell, part, index]: number[][] = [[], [], [], []];
		const add = (x0: number, x1: number, y0: number, y1: number, kind: number) => {
			const k = position.length / 3;
			position.push(x0, 0, y0, x1, 0, y0, x1, 0, y1, x0, 0, y1);
			inCell.push(0, 0, 1, 0, 1, 1, 0, 1);
			part.push(kind, kind, kind, kind);
			index.push(k, k + 1, k + 2, k, k + 2, k + 3);
		};
		add(0, 1, -0.5, 0.5, 1);
		add(0, -1, -0.5, 0.5, -1);
		// (its body as long to its wings as the others', a hair over them)
		add(-0.24, 0.24, -0.74, 0.54, 0);
		geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
		geometry.setAttribute('inCell', new BufferAttribute(new Float32Array(inCell), 2));
		geometry.setAttribute('part', new BufferAttribute(new Float32Array(part), 1));
		geometry.setAttribute('at', this.at);
		geometry.setAttribute('way', this.way);
		geometry.setIndex(index);
		geometry.instanceCount = CLOUD;
		const at = attribute('at', 'vec4') as Vec4;
		const way = attribute('way', 'vec4') as Vec4;
		const side = attribute('part', 'float') as Float;
		const p = positionGeometry as unknown as Vec3;
		const beat = sin(u.time.mul(way.z.mul(3).add(12)).add(way.z.mul(40))).mul(0.95).add(0.62).mul(side) as Float;
		const [c, s] = [cos(beat), sin(beat)];
		const winged = vec3(p.x.mul(c), abs(p.x).mul(s.mul(side)), p.z);
		// (nose up, leaning into its turn)
		const [pc, ps] = [Math.cos(0.42), Math.sin(0.42)];
		const pitched = vec3(winged.x, winged.y.mul(pc).add(winged.z.mul(ps)), winged.z.mul(pc).sub(winged.y.mul(ps)));
		const [hc, hs] = [cos(way.x), sin(way.x)];
		const world = at.xyz.add(vec3(pitched.x.mul(hc).add(pitched.z.mul(hs)), pitched.y, pitched.z.mul(hc).sub(pitched.x.mul(hs))).mul(at.w)) as Vec3;
		const material = new NodeMaterial();
		material.side = DoubleSide;
		// (never behind a print, even the one held up over the lawn : drawn nearer along the eye's ray, and as much smaller,
		// each stays exactly where it is on the screen)
		material.positionNode = mix(cameraPosition, world, way.w);
		const vIn = varying(attribute('inCell', 'vec2')) as Vec2;
		const vCell = varying(mix(float(8), way.y, abs(side))) as Float;
		material.fragmentNode = Fn(() => {
			const painted = atlases.insects.sample(cellUV(floor(vCell.add(0.5)) as Float, vIn));
			If(insideCell(vIn).not().or(painted.a.lessThan(0.5)), () => {
				Discard();
			});
			const flat = normalize(cross(dFdx(positionWorld), dFdy(positionWorld)));
			const toEye = normalize(cameraPosition.sub(positionWorld));
			const n = flat.mul(step(0, dot(flat, toEye)).mul(2).sub(1)) as Vec3;
			return output(lit(painted.rgb as Vec3, n, 1, 0.6));
		})();
		this.mesh = new Mesh(geometry, material);
		this.mesh.name = 'Butterflies';
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 4;
		this.mesh.visible = false;
	}

	public update({ delta, time, open, camera, focus }: Moment) {
		if (!open && this.clock < 0) return;
		this.clock += delta;
		this.mesh.visible = this.clock > 0 && this.flies.some(({ state }) => state !== 'gone');
		if (!this.mesh.visible) return;
		/** What lies at (across, up) of the screen, `y` high over the lawn */
		const over = (across: number, up: number, y: number) => {
			_v.set(across, up, 0.5).unproject(camera).sub(camera.position);
			return _v.multiplyScalar((y - camera.position.y) / _v.y).add(camera.position);
		};
		const near = camera.position.distanceTo(focus) - PATH.rest - PATH.lift - BEFORE;
		camera.getWorldDirection(_ahead);
		this.flies.forEach((fly, i) => {
			const { seed, high } = fly;
			const height = () => LAWN + 0.2 + high * 0.35 + ease(fly.age / 7) * (0.3 + high * 0.5) + Math.sin(time * 3.1 + seed * 3) * 0.04;
			/** In by an edge of the screen, just out of sight, on a way of its own */
			const comesIn = (edge: 1 | -1, lane: number) => {
				fly.lane = lane;
				fly.age = edge < 0 ? 0 : between(2, 7);
				({ x: fly.x, z: fly.z } = over(lane, edge * PAST * 0.999, height()));
			};
			if (fly.state === 'waits' && this.clock > fly.late) {
				fly.state = 'flies';
				comesIn(-1, fly.lane);
			}
			if (fly.state !== 'flies') return void this.at.setXYZW(i, 0, 0, 0, 0);
			fly.age += delta;
			const top = over(0, PAST, height()).z;
			const long = over(0, -PAST, height()).z - top;
			// (swaying on its own way, in little rushes, never in a straight line)
			const aside = Math.cos(time * (1.1 + (seed % 1) * 0.9) + seed) * (0.14 + high * 0.16) + fly.lane * 0.05;
			const ahead = (-long / fly.lasts) * (1 + Math.sin(time * 1.7 + seed * 3) * 0.35);
			fly.x += aside * delta;
			fly.z += ahead * delta;
			// (out of sight, by its own wings or by the page's scroll : in again by the other edge)
			const along = (fly.z - top) / long;
			if (along < 0 || along > 1.02) {
				if (this.clock > LASTS) fly.state = 'gone';
				comesIn(along < 0 ? -1 : 1, between(-1, 1));
			}
			this.at.setXYZW(i, fly.x, height(), fly.z, 0.105 + (seed % 0.05));
			const far = _v.set(fly.x, height(), fly.z).sub(camera.position).dot(_ahead);
			this.way.setXYZW(i, Math.atan2(aside, ahead), fly.kind, seed % 1, Math.min(1, near / far));
		});
		this.at.needsUpdate = this.way.needsUpdate = true;
	}

	public dispose() {
		this.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}

type Secret = { mesh: Mesh; update: (moment: Moment) => void; dispose: () => void };

/** The garden's secrets, come once the lawn is there (their own module : its opening waits for none of them) */
export class GardenSecrets {
	public readonly group = new Group();
	private readonly clover: Clover | null;
	private readonly all: Secret[] = [];
	private readonly dance: Dance;
	private readonly wanderers: Wanderers;
	private readonly robin: Robin | null;
	private readonly focus = new Vector3();

	/** `tread` : the grass laid down under someone's feet, `beds` : the flowers sown, `middle` : the print the path rests on */
	constructor(inputs: GroundInputs, beds: Beds, private readonly boxes: () => Box[], middle: () => Around | null, tread: (x: number, z: number, radius: number, strength: number) => void) {
		this.clover = lucky('clover', CLOVER_ODDS) ? new Clover(beds) : null;
		if (this.clover) this.all.push(this.clover);
		const today = feast();
		if (today === 'easter') this.all.push(new LawnEggs(inputs.press));
		if (hasButterflies()) this.all.push(new Butterflies());
		if (today === 'solstice') this.all.push(new Midsummer(0.75, 5.5));
		this.robin = isChristmas() || lucky('robin', ROBIN_ODDS) ? new Robin(tread) : null;
		this.dance = new Dance(0.37, LAWN + 0.02, boxes, middle, 6);
		this.wanderers = new Wanderers(tread);
		this.group.name = 'Secrets';
	}

	/** Its beasts shaped a little at a time, `later` between two */
	public async ready(later: () => Promise<void>) {
		const making = this.wanderers.shape();
		while (!making.next().done) await later();
		const { robin } = this;
		if (robin) {
			const shaping = robin.shape();
			while (!shaping.next().done) await later();
			this.group.add(robin.mesh);
		}
		this.group.add(...this.all.map(({ mesh }) => mesh), this.dance.mesh, this.wanderers.mesh);
	}

	/** A beast or the robin out in the lawn */
	public get isLively() {
		return this.wanderers.isAbout || !!this.robin?.isAbout;
	}

	public update(moment: Moment) {
		const { delta, camera, open, night } = moment;
		for (const secret of this.all) secret.update(moment);
		this.dance.update(delta, camera, night && open);
		this.wanderers.update(moment);
		this.robin?.update(moment);
		this.focus.copy(moment.focus);
	}

	/** Pressed on the ground there, at (left, top) of the screen : something found or not */
	public press(x: number, z: number, left: number, top: number, camera: PerspectiveCamera) {
		if (this.wanderers.press(x, z, camera, this.focus)) return true;
		if (this.robin?.press(x, z, this.focus, camera)) return true;
		if (!this.clover?.press(x, z, camera)) return false;
		cue('found', left);
		$find.set({ what: 'clover', x: left, y: top, prints: this.boxes() });
		return true;
	}

	public dispose() {
		this.all.forEach((secret) => secret.dispose());
		this.dance.dispose();
		this.wanderers.dispose();
		this.robin?.dispose();
	}
}
