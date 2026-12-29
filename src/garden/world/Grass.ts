import {
	Fn,
	abs,
	atan,
	attribute,
	cameraPosition,
	cos,
	cross,
	dot,
	float,
	length,
	max,
	mix,
	normalize,
	pow,
	saturate,
	select,
	sin,
	smoothstep,
	sqrt,
	step,
	texture,
	uniform,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import {
	BufferAttribute,
	DoubleSide,
	Group,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	Matrix4,
	Mesh,
	type Node,
	NodeMaterial,
	type RenderTarget,
	type Texture,
	Vector2,
	Vector3
} from 'three/webgpu';

import { GRASS, WIND } from '../config';
import { drawnBySoftware } from '../gpu';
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
	sampleNoise,
	seasonShare,
	seasonValue,
	snowAt,
	u,
	viewDistance
} from '../shared';
import { PRESS_REACH } from './Field';
import type { Wind } from './Wind';

const LODS = [6, 4, 2];
/** The same where the GPU is small (`isSmallGPU`) : on an Android phone (Mali), the grass took two thirds of a frame */
const MODEST_LODS = [3, 2, 1];
/** Cells kept at most, per level of detail */
const CAPACITY = 420_000;

function createBlade(segments: number) {
	const geometry = new InstancedBufferGeometry();
	const t: number[] = [];
	const side: number[] = [];
	const index: number[] = [];

	for (let i = 0; i < segments; i++) {
		t.push(i / segments, i / segments);
		side.push(-0.5, 0.5);
		const a = 2 * i;
		if (i < segments - 1) index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
		else index.push(a, a + 1, a + 2);
	}
	t.push(1);
	side.push(0);

	geometry.setAttribute('position', new BufferAttribute(new Float32Array(t.length * 3), 3));
	geometry.setAttribute('t', new BufferAttribute(new Float32Array(t), 1));
	geometry.setAttribute('side', new BufferAttribute(new Float32Array(side), 1));
	geometry.setIndex(index);
	return geometry;
}

const SNOW_BLADES = 0.045;

/** Too slow with all its blades : this share of them, each this much wider, none at its finest */
const THINNED = { kept: 0.7, wider: 1.2 };

/** (`cellRandom` of the shaders, to the bit) */
const randomAt = (x: number, z: number, salt: number) => {
	const seed = Math.imul(x + 65536, 73856093) ^ Math.imul(z + 65536, 19349663);
	const state = Math.imul(seed + Math.imul(salt, 83492791), 747796405) + 2891336453;
	const word = Math.imul((state >>> ((state >>> 28) + 4)) ^ state, 277803737);
	return (((word >>> 22) ^ word) >>> 0) / 2 ** 32;
};

/** How far the view may go (units) before the blades worth drawing are sorted out again : as much more is kept all around it */
const SORTED_WITHIN = 0.35;

export type GroundInputs = {
	press: RenderTarget;
	trail: () => Texture;
	track: () => Texture;
	/** The gusts : how the grass is bent at a point */
	wind: Wind;
};

/**
 * The lawn : a blade per cell of a grid fixed on the ground (the blades stay where they grow). The processor sorts out
 * those worth drawing, per level of detail (`sort`). A compute pass did, every frame : in Safari it hung the GPU of a
 * Mac within seconds, the whole system with it
 */
export class Grass {
	public readonly mesh = new Group();
	private readonly cellSize = uniform(0.025);
	private baseCell = 0.025;
	private readonly wider = uniform(1);
	private thinned = false;
	private readonly columns = uniform(1, 'uint');
	private readonly originCell = uniform(new Vector2());
	private readonly trailNode: ReturnType<typeof texture>;
	private readonly trackNode: ReturnType<typeof texture>;
	public readonly snowing = uniform(0);
	private readonly geometries: InstancedBufferGeometry[] = [];
	private readonly materials: NodeMaterial[] = [];
	/** The cells kept, a list per level of detail */
	private readonly lists: InstancedBufferAttribute[] = [];
	/** What they were kept for : the view, where from, the ground */
	private readonly sortedFor = {
		view: new Matrix4(),
		eye: new Vector3(),
		origin: new Vector2(),
		extent: new Vector2(),
		cell: 0
	};

	constructor(
		private readonly inputs: GroundInputs,
		density: number,
		private readonly modest = false,
		/** Its blades fewer, each this much wider */
		wider = 1
	) {
		this.baseCell = 1 / Math.sqrt(density);
		this.wider.value = wider;
		this.trailNode = texture(inputs.trail());
		this.trackNode = texture(inputs.track());
		this.mesh.name = 'Grass';
		(modest ? MODEST_LODS : LODS).forEach((segments, lod) => {
			const geometry = createBlade(segments);
			const list = new InstancedBufferAttribute(new Uint32Array(CAPACITY), 1);
			// (never `DynamicDrawUsage` : three.js would send the whole of it to the GPU at every frame, sorted anew or not)
			this.lists.push(list);
			geometry.setAttribute('cell', list);
			geometry.instanceCount = 1;
			this.geometries.push(geometry);
			const material = new NodeMaterial();
			material.side = DoubleSide;
			this.build(material);
			this.materials.push(material);
			const mesh = new Mesh(geometry, material);
			mesh.name = `Grass${lod}`;
			mesh.frustumCulled = false;
			mesh.renderOrder = 1;
			this.mesh.add(mesh);
		});
	}

	/** Fewer blades, wider and plainer, the lawn as full (once : every blade is laid out anew, only ever unseen) */
	public thin() {
		if (this.thinned) return;
		this.thinned = true;
		this.baseCell /= Math.sqrt(THINNED.kept);
		this.wider.value *= THINNED.wider;
	}

	/** After `Field.update`, which turns the fields' buffers over */
	public read() {
		this.trailNode.value = this.inputs.trail();
		this.trackNode.value = this.inputs.track();
	}

	/** Whether all that shows is among the blades kept : the view, over the ground they were kept for, has hardly moved */
	private isSorted(cell: number) {
		const { view, eye, origin, extent, cell: size } = this.sortedFor;
		const ground = u.fieldSize.value;
		if (size !== cell || !extent.equals(ground)) return false;
		const from = u.fieldOrigin.value;
		if (Math.max(Math.abs(from.x - origin.x), Math.abs(from.y - origin.y)) > SORTED_WITHIN) return false;
		if (eye.distanceTo(u.eye.value) > SORTED_WITHIN) return false;
		// (a point's place on screen goes as its own on the ground : it moves the most at one of its corners)
		const now = u.viewProjection.value.elements;
		const then = view.elements;
		return [0, 1, 3].every((row) => {
			const off = (at: number) => now[at * 4 + row] - then[at * 4 + row];
			const most = SORTED_WITHIN * Math.hypot(then[row], then[4 + row], then[8 + row]);
			return [0, 1, 2, 3].every((corner) => {
				const x = from.x + (corner & 1) * ground.x;
				const z = from.y + (corner >> 1) * ground.y;
				return Math.abs(off(0) * x + off(2) * z + off(3)) <= most;
			});
		});
	}

	/**
	 * The cells in view, thinned with the distance (the rest, under a sheet, under the snow, where the lawn has not grown,
	 * is left out as it is drawn : `standing`). Only once the view has moved enough
	 */
	public sort() {
		const from = u.fieldOrigin.value;
		const ground = u.fieldSize.value;
		const wide = ground.x + SORTED_WITHIN * 2;
		const deep = ground.y + SORTED_WITHIN * 2;
		// (never more cells than the lists hold : coarser on a huge window)
		const size = Math.max(this.baseCell, Math.sqrt((wide * deep) / CAPACITY) * 1.01);
		if (this.isSorted(size)) return;
		const last = this.sortedFor;
		last.cell = size;
		last.origin.copy(from);
		last.extent.copy(ground);
		last.eye.copy(u.eye.value);
		last.view.copy(u.viewProjection.value);

		const columns = Math.ceil(wide / size);
		const firstX = Math.floor((from.x - SORTED_WITHIN) / size);
		const firstZ = Math.floor((from.y - SORTED_WITHIN) / size);
		const rows = Math.min(Math.ceil(deep / size), Math.floor(CAPACITY / columns));
		this.cellSize.value = size;
		this.columns.value = columns;
		this.originCell.value.set(firstX, firstZ);

		const view = last.view.elements;
		const eye = last.eye;
		const height = GRASS.length * 0.4;
		const slack = GRASS.length * 1.6;
		const most = (row: number) => SORTED_WITHIN * Math.hypot(view[row], view[4 + row], view[8 + row]);
		const [mostX, mostY, mostW] = [most(0), most(1), most(3)];
		const lists = this.lists.map(({ array }) => array as Uint32Array);
		const counts = lists.map(() => 0);
		const best = this.thinned ? 1 : 0;
		const finest = lists[best];
		const { near, falloff, farShare, lodNear, lodFar } = GRASS;
		const whole = Math.min(near + SORTED_WITHIN, lodNear / 1.15);
		for (let row = 0; row < rows; row++) {
			const z = (firstZ + row + 0.5) * size;
			const clipX = view[4] * height + view[8] * z + view[12];
			const clipY = view[5] * height + view[9] * z + view[13];
			const clipW = view[7] * height + view[11] * z + view[15];
			// (each edge of the view crosses the row once : what lies between them, and nothing else, is gone through)
			let left = (firstX + 0.5) * size;
			let right = left + (columns - 1) * size;
			const within = (slope: number, at: number) => {
				if (slope > 0) left = Math.max(left, -at / slope);
				else if (slope < 0) right = Math.min(right, -at / slope);
				else if (at < 0) right = -Infinity;
			};
			within(view[3], clipW + slack + mostW);
			const reachX = clipW + slack * 3 + mostW + mostX;
			const reachY = clipW + slack * 3 + mostW + mostY;
			within(view[3] - view[0], reachX - clipX);
			within(view[3] + view[0], reachX + clipX);
			within(view[3] - view[1], reachY - clipY);
			within(view[3] + view[1], reachY + clipY);
			if (right < left) continue;
			const start = Math.max(0, Math.floor(left / size - 0.5) - firstX);
			const end = Math.min(columns - 1, Math.ceil(right / size - 0.5) - firstX);
			const away = (height - eye.y) ** 2 + (z - eye.z) ** 2;
			const at = row * columns;
			// (this near all are kept, at their finest : straight in, no blade looked at)
			const half = Math.sqrt(Math.max(0, whole ** 2 - away));
			const from = Math.min(end + 1, Math.max(start, Math.ceil((eye.x - half) / size - 0.5) - firstX));
			const to = Math.max(from, Math.min(end + 1, Math.floor((eye.x + half) / size - 0.5) - firstX + 1));
			for (let column = start; column <= end; column++) {
				if (column === from && half) {
					let count = counts[best];
					for (; column < to; column++) finest[count++] = at + column;
					counts[best] = count;
					if (column > end) break;
				}
				const distance = Math.sqrt(away + ((firstX + column + 0.5) * size - eye.x) ** 2);
				const nearest = distance - SORTED_WITHIN;
				if (nearest > near) {
					const kept = Math.max((near / nearest) ** falloff, farShare);
					if (randomAt(firstX + column, firstZ + row, 16) >= kept) continue;
				}
				// (the bounds dithered so that no line pops)
				const far = distance * (randomAt(firstX + column, firstZ + row, 17) * 0.3 + 0.85);
				const lod = Math.max(best, far < lodNear ? 0 : far < lodFar ? 1 : 2);
				lists[lod][counts[lod]++] = at + column;
			}
		}
		this.lists.forEach((list, lod) => {
			this.geometries[lod].instanceCount = counts[lod];
			this.mesh.children[lod].visible = counts[lod] > 0;
			if (!counts[lod]) return;
			list.clearUpdateRanges();
			list.addUpdateRange(0, counts[lod]);
			list.needsUpdate = true;
		});
	}

	/** Deep under a sheet, or under the snow but for a few : no blade (1 : it stands, 0 : not) */
	private standing(cell: Vec2, snow: Float, press: Vec4, packed: Float) {
		const clear = step(press.r, cellRandom(cell, 21).mul(0.06).add(1.92));
		const deep = smoothstep(0.24, 0.6, snow);
		const keep = mix(float(1), float(SNOW_BLADES), deep).mul(float(1).sub(smoothstep(0.1, 0.4, packed).mul(deep)));
		const poking = step(cellRandom(cell, 19), keep).max(float(1).sub(this.snowing));
		return clear.mul(poking) as Float;
	}

	public dispose() {
		this.geometries.forEach((geometry) => geometry.dispose());
		this.materials.forEach((material) => material.dispose());
	}

	private cellOf(index: Node<'uint'>) {
		const row = index.div(this.columns);
		const column = index.sub(row.mul(this.columns));
		const cell = this.originCell.add(vec2(column.toFloat(), row.toFloat()));
		const root = cell.add(vec2(cellRandom(cell, 1), cellRandom(cell, 2))).mul(this.cellSize) as Vec2;
		return { cell, root };
	}

	private keep(distance: Float) {
		const ratio = float(GRASS.near).div(distance.max(1e-3)).min(1);
		return pow(ratio, GRASS.falloff).max(GRASS.farShare);
	}

	private build(material: NodeMaterial) {
		const t = attribute('t', 'float') as Float;
		const side = attribute('side', 'float') as Float;

		const index = attribute('cell', 'uint') as unknown as Node<'uint'>;
		const { cell, root } = this.cellOf(index);
		const random = (salt: number) => cellRandom(cell, salt);

		const coord = fieldUV(root);
		const press = texture(this.inputs.press.texture, coord);
		const trail = this.trailNode.sample(coord) as unknown as Vec4;
		const inside = fieldInside(coord);
		const share = seasonShare(root);

		const clump = sampleNoise(root.mul(0.06));
		const tuft = sampleNoise(root.mul(0.21));
		const flat = press.r.sub(1).max(0);
		const lengthScale = float(1)
			.add(random(3).sub(0.5).mul(GRASS.lengthVariation))
			.mul(mix(float(0.72), float(1.3), clump.r))
			.mul(mix(float(0.85), float(1.15), tuft.b))
			.mul(seasonValue('length', share));
		const grown = saturate(lawnAt(root).mul(1.35).sub(random(15).mul(0.35)));
		const growing = grown.mul(grown).mul(float(3).sub(grown.mul(2)));
		const edge = press.r.min(1);
		const toEdge = float(1).sub(edge).mul(PRESS_REACH);
		const fullLength = lengthScale.mul(GRASS.length);
		// (seen from above, a blade in front of an edge crosses it once taller than its distance)
		const pressed = fullLength
			.mul(float(1).sub(flat.mul(0.7)))
			.min(mix(fullLength, toEdge.mul(0.95).add(0.14), step(1e-3, edge)));
		// (crushed short, well above the ground : no flicker against it)
		const allowed = pressed.min(mix(float(9), float(0.13), smoothstep(0, 0.35, flat)));
		// By a sheet's edge the blades keep their length and lie over away from it ; only where the way out is unsure
		// are they kept short
		const pushStrength = length(press.ba);
		const awayFromPrint = press.ba.div(pushStrength.max(1e-4));
		const alone = pushStrength.div(edge.max(1e-3)).min(1);
		const lying = alone.mul(smoothstep(0.2, 0, flat));
		const low = allowed.div(fullLength.max(1e-3)).min(1);
		const keptLength = mix(low, pow(low, 0.68), lying);
		const under = smoothstep(0, 0.3, flat);
		const opened = smoothstep(0.05, 0.8, edge);
		const upright = low.div(keptLength.max(1e-3)).min(1);
		const layDown = sqrt(float(1).sub(upright.mul(upright)).max(0))
			.div(upright.max(0.22))
			.mul(lying);
		const snow = snowAt(root, share);
		const track = (this.trackNode.sample(coord) as unknown as Vec4).r;
		// (the few kept in deep snow stand well above it : no tip level with its surface)
		const deepSnow = smoothstep(0.24, 0.6, snow);
		const buried = mix(float(1), random(18).mul(0.35).add(0.6), deepSnow).mul(float(1).sub(track.mul(0.3)));
		const bladeLength = fullLength.mul(keptLength).mul(inside).mul(growing).mul(buried);

		const combAngle = clump.g.mul(Math.PI * 3.2).add(random(4).sub(0.5).mul(2.2));
		const leanAmount = mix(float(GRASS.leanMin), float(GRASS.leanMax), random(5)).add(flat.mul(2.2));
		const lean = vec2(cos(combAngle), sin(combAngle)).mul(leanAmount);

		// The gusts : the grass bent down the wind as one passes, rising back after it (a spring, computed for the
		// lawn) ; each blade quivers a little in it, never flapping to and fro
		const gusted = this.inputs.wind.bendAt(root);
		const gustAmount = length(gusted);
		const phase = random(6).mul(Math.PI * 2);
		const quiver = sin(u.time.mul(mix(float(2.2), float(3.6), random(7))).add(phase))
			.mul(0.5)
			.add(0.5)
			.mul(WIND.flutter)
			.mul(gustAmount.add(0.15));
		const windVector = gusted
			.mul(WIND.waveBend * 1.1)
			.add(u.windDirection.mul(quiver.add(float(0.03).mul(u.windStrength)))) as Vec2;
		const windBend = length(windVector);
		const bend2 = lean.add(windVector).add(trail.xy.mul(2)).add(press.ba.mul(0.9));
		// Never leaning over a print's edge : what bends toward it turns away ; between two (their pushes cancel), it
		// stands up
		const between = float(1)
			.sub(pushStrength.div(edge.max(1e-3)).min(1))
			.mul(smoothstep(0.45, 0.85, edge));
		const inward = dot(bend2, awayFromPrint).min(0);
		const turning = smoothstep(fullLength.add(0.08), fullLength.mul(0.55), toEdge).mul(step(1e-3, pushStrength));
		const bend = bend2
			.sub(awayFromPrint.mul(inward.mul(turning).mul(1.2)))
			.mul(float(1).sub(between.mul(0.9)))
			// (each a little its own way : a hollow of grass, not a star of combed blades)
			.add(awayFromPrint.add(vec2(random(22).sub(0.5), random(23).sub(0.5)).mul(0.9)).mul(layDown));
		const amount = max(length(bend), 1e-3);
		const toward = vec3(bend.x, 0, bend.y).div(amount);

		const theta0 = atan(amount);
		const curl = float(GRASS.curl)
			.mul(random(8).mul(0.9).add(0.55))
			.mul(saturate(amount.div(0.35)))
			.add(windBend.mul(0.25))
			// (lying over, its tip never curls back down into the ground)
			.min(mix(float(9), float(1.6).sub(theta0), saturate(layDown)))
			.max(0.02);
		const theta = theta0.add(curl.mul(t));
		const rise = bladeLength.mul(sin(theta).sub(sin(theta0))).div(curl);
		const reach = bladeLength.mul(cos(theta0).sub(cos(theta))).div(curl);
		const tangent = toward.mul(sin(theta)).add(vec3(0, cos(theta), 0));

		const twist = random(9).sub(0.5).mul(0.9);
		const flatSide = vec3(toward.z.negate(), 0, toward.x);
		const right = normalize(flatSide.add(toward.mul(twist)));
		const base = vec3(root.x, 0, root.y);
		const toEyeFlat = normalize(
			cameraPosition
				.sub(base)
				.mul(vec3(1, 0, 1))
				.add(vec3(0, 0, 1e-4))
		);
		const edgeOn = pow(abs(dot(right, toEyeFlat)), 2).mul(0.55);
		const spread = right.add(vec3(toEyeFlat.z.negate(), 0, toEyeFlat.x).mul(edgeOn));
		const kept = this.keep(length(vec3(root.x, GRASS.length * 0.4, root.y).sub(u.eye)));
		const width = mix(float(0.75), float(1.3), random(10))
			.mul(this.wider.mul(GRASS.width))
			.mul(float(1).sub(pow(t, 1.6)).mul(0.92).add(0.08))
			.mul(sqrt(lengthScale.max(0.2)))
			.mul(mix(sqrt(keptLength).max(0.45), float(1.15), under))
			.mul(mix(float(1), float(0.62), deepSnow))
			.mul(saturate(growing.mul(4)))
			// (fewer are kept away : the survivors widen to cover as much)
			.mul(float(1).div(sqrt(kept)).min(2.2))
			// (the ones about to go thin out first : none pops in or out as the camera moves)
			.mul(saturate(kept.sub(random(16)).div(0.1)));

		const world = base
			.add(vec3(0, rise.mul(float(1).sub(flat.mul(0.55))).add(0.004), 0))
			.add(toward.mul(reach))
			.add(spread.mul(side.mul(width)));
		// (those that do not stand are folded into a point : nothing of them is drawn)
		material.positionNode = world.mul(
			this.standing(cell as Vec2, snow, press as unknown as Vec4, track as Float).mul(step(1e-4, grown))
		);

		const normal = normalize(cross(right, tangent));
		const facing = select(dot(normal, cameraPosition.sub(world)).greaterThan(0), normal, normal.negate());
		const rounded = normalize(facing.add(right.mul(side).mul(1.1)));
		const shading = normalize(mix(rounded, vec3(0, 1, 0), 0.28));

		const root3 = seasonValue('root', share) as Vec3;
		const mid3 = seasonValue('mid', share) as Vec3;
		const tip3 = seasonValue('tip', share) as Vec3;
		const dry3 = seasonValue('dry', share) as Vec3;
		// (opened up by a sheet, the blades show the lawn's top colours, not the dark of their feet)
		const shown = mix(mix(t, t.mul(0.5).add(0.5), opened), t.mul(0.55), under);
		const along3 = mix(mix(root3, mid3, smoothstep(0, 0.5, shown)), tip3, smoothstep(0.45, 1.05, shown));
		const tint = mix(float(0.78), float(1.18), tuft.r).mul(mix(float(0.9), float(1.08), clump.b));
		// (its green never the same : bluer here, yellower there, by wide patches and from one blade to the next)
		const hue = saturate(
			sampleNoise(root.mul(0.023).add(0.41)).r.sub(0.32).mul(2.4).add(random(24).sub(0.5).mul(0.5))
		);
		const hued = mix(vec3(0.84, 1.0, 1.2), vec3(1.16, 1.03, 0.72), hue);
		const isDry = smoothstep(0.02, 0, random(11).sub(seasonValue('dryShare', share) as Float));
		const dried = mix(
			along3.mul(tint).mul(hued),
			dry3.mul(mix(float(0.75), float(1.1), random(12))),
			isDry.mul(t.add(0.35).min(1))
		);
		const frost = (seasonValue('frost', share) as Float)
			.mul(smoothstep(0.35, 1, t))
			.mul(random(13).mul(0.6).add(0.4));
		// (no frost or snow under a sheet : white tips bristling in its shadow read as a flicker)
		const albedo = mix(dried, vec3(0.8, 0.9, 1.02), frost.max(snow.mul(0.75)).mul(float(1).sub(under))).mul(
			float(1).sub(under.mul(0.3))
		);

		const occlusion = mix(mix(float(0.14), float(0.62), opened), float(1), smoothstep(0, 0.85, t)).mul(
			press.g.mul(0.5).add(0.5)
		);
		const canopy = mix(
			mix(float(0.3), float(1), smoothstep(0.15, 0.9, t.add(random(14).sub(0.5).mul(0.7)))),
			float(1),
			opened.mul(0.75)
		);
		const sunlit = press.g.mul(dapple(world)).mul(canopy);

		const vT = varying(t);
		const vSide = varying(side);

		type Blade = {
			color: Vec3;
			normal: Vec3;
			world: Vec3;
			occlusion: Float;
			sunlit: Float;
			tangent: Vec3;
			t: Float;
			through: Float;
			shade: Float;
			gust: Float;
		};
		const litBlade = ({
			color,
			normal: n,
			world: at,
			occlusion: hidden,
			sunlit: sun,
			tangent: along,
			t: up,
			through,
			shade,
			gust
		}: Blade) => {
			const toEye = normalize(cameraPosition.sub(at));
			const lit = foliageLight(color, n, toEye, at, hidden, sun, through);
			// Kajiya-Kay highlight : combed grass catches the light in bands
			const half = normalize(u.sunDirection.add(toEye));
			const strand = pow(sqrt(saturate(float(1).sub(pow(dot(along, half), 2)))), 48);
			// (and the more as a gust lays it over : the wind seen running across the lawn)
			const sheen = u.sunColor.mul(strand.mul(gust.mul(0.55).add(0.32)).mul(sun).mul(up));
			const grazing = pow(float(1).sub(saturate(abs(dot(n, toEye)))), 4);
			// (not in a print's shadow : the pressed blades there would shine pale under it)
			const silver = u.skyColor.mul(
				grazing
					.mul(0.5)
					.mul(up.mul(0.7).add(0.3))
					.mul(smoothstep(0.55, 1, shade))
			);
			return lit.add(sheen).add(silver) as Vec3;
		};
		/** Across the blade : its crease, its rims, its fine streaks (what its colour is multiplied by) */
		const drawnAcross = () => {
			const across = abs(vSide)
				.mul(2)
				.mul(float(1).sub(vT.mul(0.6)).max(0.2));
			const crease = smoothstep(0.16, 0, across)
				.mul(0.2)
				.mul(float(1).sub(vT.mul(0.7)));
			const rim = smoothstep(0.45, 1, across).mul(0.14);
			const streaks = sin(vSide.mul(46)).mul(0.035);
			return { rim, drawn: float(1).sub(crease).add(rim).add(streaks) as Float };
		};

		if (this.modest) {
			// (lit at its points, not at each pixel : a blade is two pixels wide)
			const vLit = varying(
				litBlade({
					color: albedo,
					normal: shading,
					world,
					occlusion,
					sunlit,
					tangent,
					t,
					through: t.mul(0.55).add(0.05) as Float,
					shade: press.g,
					gust: gustAmount.min(1) as Float
				})
			);
			material.fragmentNode = Fn(() => {
				const { drawn } = drawnAcross();
				// (where the processor draws, its colours graded at its points too)
				if (drawnBySoftware()) return vec4(varying(output(vLit as Vec3).rgb).mul(drawn), viewDistance());
				return output(vLit.mul(drawn) as Vec3);
			})();
			return;
		}

		const vAlbedo = varying(albedo);
		const vNormal = varying(shading);
		const vWorld = varying(world);
		const vOcclusion = varying(occlusion);
		const vSunlit = varying(sunlit);
		const vTangent = varying(tangent);
		const vShade = varying(press.g);
		const vGust = varying(gustAmount.min(1));
		material.fragmentNode = Fn(() => {
			const { rim, drawn } = drawnAcross();
			return output(
				litBlade({
					color: vAlbedo.mul(drawn) as Vec3,
					normal: normalize(vNormal),
					world: vWorld,
					occlusion: vOcclusion,
					sunlit: vSunlit,
					tangent: normalize(vTangent),
					t: vT,
					through: vT.mul(0.55).add(rim) as Float,
					shade: vShade,
					gust: vGust
				})
			);
		})();
	}
}
