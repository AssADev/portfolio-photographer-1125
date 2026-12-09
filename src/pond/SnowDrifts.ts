import {
	Discard,
	Fn,
	If,
	Loop,
	Return,
	cameraPosition,
	clamp,
	computeKernel,
	dot,
	float,
	floor,
	globalId,
	ivec2,
	max,
	mix,
	mod,
	normalize,
	positionGeometry,
	positionWorld,
	pow,
	saturate,
	select,
	smoothstep,
	texture,
	textureLoad,
	textureStore,
	uniform,
	uniformArray,
	uvec2,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import {
	DoubleSide,
	HalfFloatType,
	LinearFilter,
	Mesh,
	NodeMaterial,
	PlaneGeometry,
	RepeatWrapping,
	StorageTexture,
	Vector2,
	Vector4,
	type ComputeNode,
	type Renderer
} from 'three/webgpu';

import type { Float, Vec2, Vec3, Vec4 } from '../garden/shared';

import { depthNode, driftNode } from './field';
import { pu } from './looks';
import { casterMaterial, sunlightAt, type Shadows } from './Shadows';
import { frayedIceField, glint, glowsAt, grade, shadeAt, type PondMaps } from './water';

const SEGMENTS = 224;
const TRACK_SIZE = 384;
const MAX_STROKES = 6;
/** A drift's height (m), the track's width (m), how long a track takes to fill in again (s) */
const DRIFT_HEIGHT = 0.07;
const TRACK_RADIUS = 0.026;
const TRACK_REFORM = 45;
/** How much of its depth the snow loses where the pointer passed */
const TRACK_DEPTH = 0.6;

/**
 * Winter's drifts : the snow the wind heaped on the ice, a soft blanket rolling up from the thin snow around it. The
 * pointer passing packs it down, a track that stays a while (a small bank along it) and slowly fills in again. A click
 * never breaks it.
 */
export class SnowDrifts {
	public readonly mesh: Mesh;
	/** Where its shadow is cast from : the drifts only */
	private casterPosition?: Vec3;
	private readonly origin = uniform(new Vector2());
	private readonly extent = uniform(4);
	private readonly cell = uniform(0.012);
	private readonly center = uniform(new Vector2());
	private readonly targets: [StorageTexture, StorageTexture];
	private readonly kernels: [ComputeNode, ComputeNode];
	private readonly strokes = uniformArray(
		Array.from({ length: MAX_STROKES }, () => new Vector4()),
		'vec4'
	);
	private readonly strokeCount = uniform(0);
	private readonly reform = uniform(0);
	private readonly queued: Vector4[] = [];
	private readonly track;
	private flip = 0;

	constructor(
		private readonly maps: PondMaps,
		shadows: Shadows
	) {
		const make = () => {
			const target = new StorageTexture(TRACK_SIZE, TRACK_SIZE);
			target.type = HalfFloatType;
			target.wrapS = target.wrapT = RepeatWrapping;
			target.minFilter = target.magFilter = LinearFilter;
			target.generateMipmaps = false;
			return target;
		};
		this.targets = [make(), make()];
		this.kernels = [this.kernel(this.targets[0], this.targets[1]), this.kernel(this.targets[1], this.targets[0])];
		this.track = texture(this.targets[0]);
		this.mesh = new Mesh(new PlaneGeometry(1, 1, SEGMENTS, SEGMENTS), this.material());
		this.mesh.frustumCulled = false;
		this.mesh.name = 'Drifts';
		this.mesh.renderOrder = 1;
		this.mesh.visible = false;
		shadows.cast(this.mesh, casterMaterial(this.casterPosition));
	}

	/** The pointer passed from `from` to `to` (x, z) */
	public stroke(fromX: number, fromZ: number, toX: number, toZ: number) {
		if (this.queued.length >= MAX_STROKES) this.queued.shift();
		this.queued.push(new Vector4(fromX, fromZ, toX, toZ));
	}

	/** Follows the eye : the square it sees (`extent`, m) around (x, z) */
	public update(renderer: Renderer, delta: number, x: number, z: number, extent: number) {
		this.mesh.visible = pu.snow.value > 0.001;
		if (!this.mesh.visible) {
			this.queued.length = 0;
			return;
		}
		// (its span by steps of 1.5 m : the camera's sway never stretches the grid, nor the tracks under it)
		extent = Math.ceil(extent / 1.5) * 1.5;
		const spacing = extent / SEGMENTS;
		this.extent.value = extent;
		// (moved by whole steps of its grid : its vertices keep their places, the drifts never swim)
		this.origin.value.set(Math.round((x - extent / 2) / spacing) * spacing, Math.round((z - extent / 2) / spacing) * spacing);
		this.cell.value = (extent * 1.15) / TRACK_SIZE;
		this.center.value.set(Math.round(x / this.cell.value) * this.cell.value, Math.round(z / this.cell.value) * this.cell.value);
		const slots = this.strokes.array as Vector4[];
		for (let i = 0; i < MAX_STROKES; i++) {
			if (i < this.queued.length) slots[i].copy(this.queued[i]);
			else slots[i].set(0, 0, 0, 0);
		}
		this.strokeCount.value = this.queued.length;
		this.queued.length = 0;
		this.reform.value = delta / TRACK_REFORM;
		renderer.compute(this.kernels[this.flip]);
		this.flip = 1 - this.flip;
		this.track.value = this.targets[this.flip];
	}

	/** The track (0 untouched, 1 packed down) at a world point */
	private trackAt(p: Vec2) {
		const uv = p.div(this.cell.mul(TRACK_SIZE));
		const away = p.sub(this.center).abs().div(this.cell.mul(TRACK_SIZE / 2));
		return this.track.sample(uv).level(float(0)).r.mul(float(1).sub(smoothstep(0.8, 0.95, max(away.x, away.y)))) as Float;
	}

	private kernel(read: StorageTexture, write: StorageTexture) {
		const size = TRACK_SIZE;
		const body = Fn(() => {
			const id = uvec2(globalId.xy);
			If(id.x.greaterThanEqual(size).or(id.y.greaterThanEqual(size)), () => {
				Return();
			});
			const now = textureLoad(read, ivec2(id)).r;
			const value = max(now.sub(this.reform), 0).toVar();
			const cell = this.cell;
			const origin = this.center.sub(cell.mul(size / 2));
			const offset = mod(vec2(id).sub(floor(origin.div(cell))).add(size * 4), size).toVar();
			const world = origin.add(offset.add(0.5).mul(cell)).toVar();
			If(this.strokeCount.greaterThan(0), () => {
				Loop(MAX_STROKES, ({ i }) => {
					const stroke = this.strokes.element(i) as unknown as Vec4;
					const a = stroke.xy;
					const ab = stroke.zw.sub(a);
					const t = clamp(dot(world.sub(a), ab).div(dot(ab, ab).max(1e-8)), 0, 1);
					const d = world.sub(a.add(ab.mul(t))).length();
					const pressed = smoothstep(TRACK_RADIUS, TRACK_RADIUS * 0.45, d).mul(select(float(i as unknown as Float).lessThan(this.strokeCount), float(1), float(0)));
					value.assign(max(value, pressed));
				});
			});
			// (the texels about to come in at the far side start clean)
			const edge = offset.sub(size / 2).abs().div(size / 2);
			value.mulAssign(float(1).sub(smoothstep(0.9, 0.98, max(edge.x, edge.y))));
			textureStore(write, ivec2(id), vec4(value, 0, 0, 1)).toWriteOnly();
		});
		const kernel = computeKernel(body(), [8, 8, 1]);
		(kernel as unknown as { dispatchSize: number[] }).dispatchSize = [Math.ceil(size / 8), Math.ceil(size / 8), 1];
		return kernel;
	}

	private material() {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const coord = positionGeometry.xy.add(0.5) as Vec2;
		const ground = this.origin.add(coord.mul(this.extent)) as Vec2;
		/** The snow's depth : the drift's, packed down along the tracks, a small bank beside them */
		const heightAt = (at: Vec2) => {
			const depth = depthNode(at);
			// (without the fine fraying of the ice's edge : finer than the grid, it would crinkle the drift's light)
			const field = frayedIceField(this.maps, at, depth, false);
			const swell = texture(this.maps.noise, at.mul(0.9).add(0.3)).level(float(0)).g.mul(0.35).add(0.65);
			const drift = driftNode(at, field, pu.iceThreshold).mul(pu.snow).mul(swell);
			const track = this.trackAt(at);
			const bank = smoothstep(0, 0.25, track).mul(smoothstep(0.6, 0.25, track)).mul(0.008);
			return drift.mul(DRIFT_HEIGHT).mul(float(1).sub(track.mul(TRACK_DEPTH))).add(bank.mul(smoothstep(0, 0.3, drift))) as Float;
		};
		const height = heightAt(ground);
		// (a sheet just over the ice where no drift lies : cut away pixel by pixel below, its edge smooth, never in steps)
		material.positionNode = vec3(ground.x, height.max(0.0006), ground.y);
		// (only the drifts cast : the bare sheet, cut away when drawn, would grain the ice with its shade by the low moon)
		this.casterPosition = vec3(ground.x, select(height.lessThan(0.0012), float(-0.05), height), ground.y) as unknown as Vec3;
		const step = 0.018;
		const slopeX = heightAt(ground.add(vec2(step, 0)) as Vec2).sub(heightAt(ground.sub(vec2(step, 0)) as Vec2)).div(step * 2);
		const slopeZ = heightAt(ground.add(vec2(0, step)) as Vec2).sub(heightAt(ground.sub(vec2(0, step)) as Vec2)).div(step * 2);
		const vNormal = varying(normalize(vec3(slopeX.negate(), 1, slopeZ.negate())));
		const vHeight = varying(height);
		const vTrack = varying(this.trackAt(ground));

		material.fragmentNode = Fn(() => {
			const world = positionWorld as unknown as Vec3;
			// (its edge from the drift itself, here : smooth, never the grid's steps)
			If(heightAt(world.xz as Vec2).lessThan(0.0012), () => {
				Discard();
			});
			const view = normalize(cameraPosition.sub(world));
			// (a soft grain turns its normal a little : the surface of fresh snow, never a crinkle, even by the low moon)
			const grain = vec2(texture(this.maps.noise, world.xz.mul(7)).r.sub(0.5), texture(this.maps.noise, world.xz.mul(7).add(0.5)).g.sub(0.5)).mul(0.06);
			const n = normalize((vNormal as unknown as Vec3).add(vec3(grain.x, 0, grain.y)));
			const track = vTrack as unknown as Float;
			// White ; bluer low down and where it was packed (denser, a little glazed)
			const hollow = saturate(float(0.035).sub(vHeight as unknown as Float).mul(14)).mul(0.35).add(smoothstep(0, 0.8, track).mul(0.5));
			const albedo = mix(vec3(0.93, 0.95, 0.99), vec3(0.68, 0.77, 0.93), saturate(hollow));
			// (kept off its own shade the more the light grazes it : by the low moon, never striped nor stepped by the map's
			// texels, only a drift standing in the light shading the snow behind it)
			const grazing = float(1).sub(saturate(dot(vNormal as unknown as Vec3, pu.sunDirection)));
			const sunlit = shadeAt(this.maps, world.xz as Vec2).mul(sunlightAt(world, 0.02, grazing.mul(0.06).add(0.008)));
			const sun = pu.sunColor.mul(saturate(dot(n, pu.sunDirection)).mul(sunlit).mul(0.34));
			const sky = pu.skyZenith.mul(0.5).add(pu.skyHorizon.mul(0.42)).mul(n.y.mul(0.3).add(0.7));
			const lit = albedo.mul(sun.add(sky).add(glowsAt(world).mul(0.3)));
			// (glints where the sun catches its crystals)
			const half = normalize(pu.sunDirection.add(view));
			const sparkle = glint(world.xz as Vec2, view as Vec3, 37)
				.mul(pow(saturate(dot(n, half)), 6).add(0.3))
				.mul(sunlit)
				.mul(float(1).sub(pu.night))
				.mul(1.4);
			const cold = lit.mul(mix(vec3(0.86, 0.93, 1.08), vec3(0.95, 0.99, 1.04), sunlit));
			return vec4(grade(cold.add(vec3(sparkle)) as Vec3), 1);
		})();
		return material;
	}

	public dispose() {
		this.targets.forEach((target) => target.dispose());
		this.mesh.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}
