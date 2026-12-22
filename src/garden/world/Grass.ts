import {
	Fn,
	If,
	Return,
	abs,
	atan,
	atomicAdd,
	atomicStore,
	attribute,
	cameraPosition,
	cos,
	cross,
	dot,
	float,
	instanceIndex,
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
	storage,
	texture,
	uint,
	uniform,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import {
	BufferAttribute,
	BufferGeometry,
	type ComputeNode,
	DoubleSide,
	DynamicDrawUsage,
	Group,
	IndirectStorageBufferAttribute,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	Mesh,
	type Node,
	NodeMaterial,
	type RenderTarget,
	type Renderer,
	StorageBufferAttribute,
	type Texture,
	Vector2
} from 'three/webgpu';

import { GRASS, WIND } from '../config';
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
	u
} from '../shared';
import { PRESS_REACH } from './Field';
import type { Wind } from './Wind';

const LODS = [6, 4, 2];
/** The same where the GPU is small (`isSmallGPU`) : on an Android phone (Mali), the grass took two thirds of a frame */
const MODEST_LODS = [4, 3, 2];
/** Cells the culling can keep, per level of detail */
const CAPACITY = 420_000;
const triangles = (segments: number) => 2 * segments - 1;

function createBlade(segments: number, geometry = new BufferGeometry()) {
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

/** (`cellRandom` of the shaders, to the bit) */
const randomAt = (x: number, z: number, salt: number) => {
	const seed = Math.imul(x + 65536, 73856093) ^ Math.imul(z + 65536, 19349663);
	const state = Math.imul(seed + Math.imul(salt, 83492791), 747796405) + 2891336453;
	const word = Math.imul((state >>> ((state >>> 28) + 4)) ^ state, 277803737);
	return (((word >>> 22) ^ word) >>> 0) / 2 ** 32;
};
/**
 * By WebGL, how far the view turns or goes (its matrix's terms) before the blades worth drawing are sorted out again, and
 * how many more than needed are kept meanwhile
 */
const SORTED = { within: 0.12, more: 0.03 };

export type GroundInputs = {
	press: RenderTarget;
	trail: () => Texture;
	track: () => Texture;
	/** The gusts : how the grass is bent at a point */
	wind: Wind;
};

/** The lawn : a blade per cell of a grid fixed on the ground (the blades stay where they grow). A compute pass keeps those worth drawing, per level of detail, drawn indirectly ; by WebGL, which has none, the processor does (`sort`). */
export class Grass {
	public readonly mesh = new Group();
	private readonly cellSize = uniform(0.025);
	private baseCell = 0.025;
	private readonly columns = uniform(1, 'uint');
	private readonly originCell = uniform(new Vector2());
	private readonly trailNode: ReturnType<typeof texture>;
	private readonly trackNode: ReturnType<typeof texture>;
	public readonly snowing = uniform(0);
	private readonly visible = new StorageBufferAttribute(new Uint32Array(CAPACITY * LODS.length), 1);
	private readonly segments: number[];
	private readonly drawArgs: IndirectStorageBufferAttribute;
	private readonly cull: ComputeNode;
	private readonly reset: ComputeNode;
	private readonly geometries: BufferGeometry[] = [];
	/** Each reads its own list : a per-object uniform on a shared material read the first list */
	private readonly materials: NodeMaterial[] = [];
	/** By WebGL : the cells kept, a list per level of detail, and the view they were kept for */
	private readonly lists: InstancedBufferAttribute[] = [];
	private readonly sortedFor = { view: new Float32Array(16), cells: '' };

	constructor(
		private readonly inputs: GroundInputs,
		density: number,
		private readonly modest = false,
		private readonly webgl = false
	) {
		this.segments = modest ? MODEST_LODS : LODS;
		this.drawArgs = new IndirectStorageBufferAttribute(
			new Uint32Array(this.segments.flatMap((segments) => [triangles(segments) * 3, 0, 0, 0, 0])),
			1
		);
		this.baseCell = 1 / Math.sqrt(density);
		this.trailNode = texture(inputs.trail());
		this.trackNode = texture(inputs.track());
		[this.reset, this.cull] = this.culling();
		this.mesh.name = 'Grass';
		this.segments.forEach((segments, lod) => {
			const geometry = createBlade(segments, webgl ? new InstancedBufferGeometry() : undefined);
			if (geometry instanceof InstancedBufferGeometry) {
				const list = new InstancedBufferAttribute(new Uint32Array(CAPACITY), 1);
				list.setUsage(DynamicDrawUsage);
				this.lists.push(list);
				geometry.setAttribute('cell', list);
				geometry.instanceCount = 1;
			} else geometry.setIndirect(this.drawArgs, lod * 5 * 4);
			this.geometries.push(geometry);
			const material = new NodeMaterial();
			material.side = DoubleSide;
			this.build(material, lod * CAPACITY);
			this.materials.push(material);
			const mesh = new Mesh(geometry, material);
			mesh.name = `Grass${lod}`;
			mesh.frustumCulled = false;
			mesh.renderOrder = 1;
			this.mesh.add(mesh);
		});
	}

	public setDensity(density: number) {
		this.baseCell = 1 / Math.sqrt(density);
	}

	public update() {
		const origin = u.fieldOrigin.value;
		const extent = u.fieldSize.value;
		// (never more cells than the lists hold : coarser on a huge window)
		const size = Math.max(this.baseCell, Math.sqrt((extent.x * extent.y) / CAPACITY) * 1.01);
		this.cellSize.value = size;
		const columns = Math.ceil(extent.x / size);
		const rows = Math.ceil(extent.y / size);
		this.columns.value = columns;
		this.originCell.value.set(Math.floor(origin.x / size), Math.floor(origin.y / size));
		this.cull.count = Math.max(1, Math.min(columns * rows, CAPACITY));
	}

	/** After `Field.update`, which turns the fields' buffers over */
	public read() {
		this.trailNode.value = this.inputs.trail();
		this.trackNode.value = this.inputs.track();
	}

	public compute(renderer: Renderer) {
		if (this.webgl) this.sort();
		else renderer.compute([this.reset, this.cull]);
	}

	/**
	 * The culling, by the processor : the cells in view, thinned with the distance (the rest, under a sheet, under the snow,
	 * where the lawn has not grown, is left out as it is drawn : `standing`). Only once the view has moved enough
	 */
	private sort() {
		const view = u.viewProjection.value.elements;
		const size = this.cellSize.value;
		const columns = this.columns.value;
		const { x: firstX, y: firstZ } = this.originCell.value;
		const cells = `${size} ${columns} ${firstX} ${firstZ} ${this.cull.count}`;
		const last = this.sortedFor;
		if (cells === last.cells && view.every((term, i) => Math.abs(term - last.view[i]) < SORTED.within)) return;
		last.cells = cells;
		last.view.set(view);

		const eye = u.eye.value;
		const height = GRASS.length * 0.4;
		const slack = GRASS.length * 1.6;
		const lists = this.lists.map(({ array }) => array as Uint32Array);
		const counts = lists.map(() => 0);
		const rows = Math.floor((this.cull.count as number) / columns);
		for (let row = 0; row < rows; row++) {
			const z = (firstZ + row + 0.5) * size;
			const clipX = view[4] * height + view[8] * z + view[12];
			const clipY = view[5] * height + view[9] * z + view[13];
			const clipW = view[7] * height + view[11] * z + view[15];
			const away = (height - eye.y) ** 2 + (z - eye.z) ** 2;
			for (let column = 0; column < columns; column++) {
				const x = (firstX + column + 0.5) * size;
				const w = clipW + view[3] * x;
				const reach = w + slack * 3;
				if (w < -slack || Math.abs(clipX + view[0] * x) > reach || Math.abs(clipY + view[1] * x) > reach)
					continue;
				const distance = Math.sqrt(away + (x - eye.x) ** 2);
				if (distance > GRASS.near) {
					const kept = Math.max((GRASS.near / distance) ** GRASS.falloff, GRASS.farShare) + SORTED.more;
					if (randomAt(firstX + column, firstZ + row, 16) >= kept) continue;
				}
				// (the bounds dithered so that no line pops)
				const far = distance * (randomAt(firstX + column, firstZ + row, 17) * 0.3 + 0.85);
				const lod = far < GRASS.lodNear ? 0 : far < GRASS.lodFar ? 1 : 2;
				lists[lod][counts[lod]++] = row * columns + column;
			}
		}
		this.lists.forEach((list, lod) => {
			(this.geometries[lod] as InstancedBufferGeometry).instanceCount = counts[lod];
			this.mesh.children[lod].visible = counts[lod] > 0;
			if (!counts[lod]) return;
			list.clearUpdateRanges();
			list.addUpdateRange(0, counts[lod]);
			list.needsUpdate = true;
		});
	}

	/** Deep under a sheet, or under the snow but for a few : no blade (1 : it stands, 0 : not) */
	private standing(cell: Vec2, root: Vec2, press: Vec4, packed: Float) {
		const clear = step(press.r, cellRandom(cell, 21).mul(0.06).add(1.92));
		const deep = smoothstep(0.24, 0.6, snowAt(root, seasonShare(root)));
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

	private culling() {
		const visible = storage(this.visible, 'uint', CAPACITY * LODS.length);
		const args = storage(this.drawArgs, 'uint', 5 * LODS.length).toAtomic();

		const reset = Fn(() => {
			LODS.forEach((_, lod) => atomicStore(args.element(lod * 5 + 1), uint(0)));
		})().compute(1);

		const cull = Fn(() => {
			const index = instanceIndex;
			const { cell, root } = this.cellOf(index);
			const coord = fieldUV(root);
			If(fieldInside(coord).lessThan(0.02), () => {
				Return();
			});
			// Deep under a sheet : no blade. By its near edge they stay, so what shows under it is grass, never bare
			// ground
			const press = texture(this.inputs.press.texture, coord);
			If(press.r.greaterThan(cellRandom(cell, 21).mul(0.06).add(1.92)), () => {
				Return();
			});
			// Under the snow only a few blades stand clear of it : many tips breaking its surface would speckle it
			If(this.snowing.greaterThan(0.5), () => {
				// (before the blanket rises, the grass still hides the earth)
				const deep = smoothstep(0.24, 0.6, snowAt(root, seasonShare(root)));
				const packed = (this.trackNode.sample(coord) as unknown as Vec4).r;
				const keep = mix(float(1), float(SNOW_BLADES), deep).mul(
					float(1).sub(smoothstep(0.1, 0.4, packed).mul(deep))
				);
				If(cellRandom(cell, 19).greaterThanEqual(keep), () => {
					Return();
				});
			});
			const grown = lawnAt(root).mul(1.35).sub(cellRandom(cell, 15).mul(0.35));
			If(grown.lessThanEqual(0), () => {
				Return();
			});
			const middle = vec3(root.x, GRASS.length * 0.4, root.y);
			const clip = u.viewProjection.mul(vec4(middle, 1));
			const slack = float(GRASS.length * 1.6);
			const outside = abs(clip.x)
				.greaterThan(clip.w.add(slack.mul(3)))
				.or(abs(clip.y).greaterThan(clip.w.add(slack.mul(3))))
				.or(clip.w.lessThan(slack.negate()));
			If(outside, () => {
				Return();
			});
			const distance = length(middle.sub(u.eye)).toVar();
			const random = cellRandom(cell, 16).toVar();
			If(random.greaterThanEqual(this.keep(distance)), () => {
				Return();
			});
			// (the bounds dithered so that no line pops)
			const lodDistance = distance.mul(cellRandom(cell, 17).mul(0.3).add(0.85));
			const into = (lod: number) => {
				const slot = atomicAdd(args.element(lod * 5 + 1), uint(1));
				visible.element(slot.add(lod * CAPACITY)).assign(index);
			};
			If(lodDistance.lessThan(GRASS.lodNear), () => into(0))
				.ElseIf(lodDistance.lessThan(GRASS.lodFar), () => into(1))
				.Else(() => into(2));
		})().compute(CAPACITY, [64]);

		return [reset, cull.setName('GrassCulling')] as const;
	}

	private build(material: NodeMaterial, offset: number) {
		const t = attribute('t', 'float') as Float;
		const side = attribute('side', 'float') as Float;

		const index = this.webgl
			? (attribute('cell', 'uint') as unknown as Node<'uint'>)
			: storage(this.visible, 'uint', CAPACITY * LODS.length)
					.toReadOnly()
					.element(instanceIndex.add(uint(offset)));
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
			.mul(GRASS.width)
			.mul(float(1).sub(pow(t, 1.6)).mul(0.92).add(0.08))
			.mul(sqrt(lengthScale.max(0.2)))
			.mul(mix(sqrt(keptLength).max(0.45), float(1.15), under))
			.mul(mix(float(1), float(0.62), deepSnow))
			.mul(saturate(growing.mul(4)))
			// (the culling keeps fewer away : the survivors widen to cover as much)
			.mul(float(1).div(sqrt(kept)).min(2.2))
			// (the ones about to go thin out first : none pops in or out as the camera moves)
			.mul(saturate(kept.sub(random(16)).div(0.1)));

		const world = base
			.add(vec3(0, rise.mul(float(1).sub(flat.mul(0.55))).add(0.004), 0))
			.add(toward.mul(reach))
			.add(spread.mul(side.mul(width)));
		// (by WebGL those that do not stand are folded into a point : nothing of them is drawn)
		material.positionNode = this.webgl
			? world.mul(
					this.standing(cell as Vec2, root, press as unknown as Vec4, track as Float).mul(step(1e-4, grown))
				)
			: world;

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
			material.fragmentNode = Fn(() => output(vLit.mul(drawnAcross().drawn) as Vec3))();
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
