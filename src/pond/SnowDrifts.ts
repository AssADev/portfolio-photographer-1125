import {
	Discard,
	Fn,
	If,
	Loop,
	cameraPosition,
	clamp,
	dot,
	float,
	floor,
	ivec2,
	max,
	mix,
	mod,
	normalize,
	positionGeometry,
	positionWorld,
	pow,
	saturate,
	screenCoordinate,
	select,
	smoothstep,
	texture,
	textureLoad,
	uniform,
	uniformArray,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import { DoubleSide, Mesh, NodeMaterial, PlaneGeometry, QuadMesh, RenderTarget, Vector2, Vector4 } from 'three/webgpu';

import type { Renderer } from '../garden/Renderer';
import { drawnInBackground } from '../garden/background';
import { drawnBySoftware } from '../garden/gpu';
import { type Float, type Vec2, type Vec3, type Vec4, atCorners } from '../garden/shared';
import { trackTargets } from '../garden/targets';
import { type Shadows, sunlightAt } from './Shadows';
import type { WaterTitle } from './WaterTitle';
import { depthNode, driftNode } from './field';
import { pu } from './looks';
import { type PondMaps, frayedIceField, glint, glowsAt, grade, holesAt, shadeAt } from './water';

const SEGMENTS = 224;
/** Where the processor draws : a quarter of the corners, each of them long to work out (its edge and its tracks are drawn at each pixel) */
const SOFTWARE_SEGMENTS = 112;
const TRACK_SIZE = 512;
const MAX_STROKES = 6;
/** A drift's height (m), the track's width (m), how long a track takes to fill in again (s) */
export const DRIFT_HEIGHT = 0.07;
const TRACK_RADIUS = 0.032;
const TRACK_REFORM = 45;
/** How much of its depth the snow loses where the pointer passed */
const TRACK_DEPTH = 0.6;
/** How far round a hole dug in a drift its sides slope down (m) */
const HOLE_SLOPE = 0.055;

/**
 * Winter's drifts : the snow the wind heaped on the ice, a soft blanket rolling up from the thin snow around it. The
 * pointer passing packs it down, a track that stays a while (a small bank along it) and slowly fills in again. A click
 * digs it down to the ice, as the thin snow.
 */
export class SnowDrifts {
	public readonly mesh: Mesh;
	private readonly segments: number;
	/** Where its shadow is cast from : the drifts only */
	private readonly origin = uniform(new Vector2());
	private readonly extent = uniform(4);
	private readonly cell = uniform(0.012);
	private readonly center = uniform(new Vector2());
	private readonly targets: [RenderTarget, RenderTarget];
	private readonly quad: QuadMesh;
	/** The frame before, read by the next */
	private readonly before;

	/** The tracks' shader compiled beforehand, off the GPU's own thread */
	public compile(renderer: Renderer) {
		return drawnInBackground(renderer, () => this.step(renderer));
	}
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
		shadows: Shadows,
		/** The page's title, dug into the snow */
		private readonly title: WaterTitle
	) {
		this.targets = trackTargets(TRACK_SIZE);
		this.before = texture(this.targets[0].texture);
		this.track = texture(this.targets[0].texture);
		const tracks = new NodeMaterial();
		tracks.depthTest = tracks.depthWrite = false;
		tracks.fragmentNode = this.stepped();
		this.quad = new QuadMesh(tracks);
		this.segments = drawnBySoftware() ? SOFTWARE_SEGMENTS : SEGMENTS;
		this.mesh = new Mesh(new PlaneGeometry(1, 1, this.segments, this.segments), this.material());
		this.mesh.frustumCulled = false;
		this.mesh.name = 'Drifts';
		this.mesh.renderOrder = 1;
		this.mesh.visible = false;
		// (casting none : by the low winter sun its long shade fell striped and edged over the snow around ; its relief is
		// modelled by the light alone, as its tracks')
		shadows.cast(this.mesh, null);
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
		const spacing = extent / this.segments;
		this.extent.value = extent;
		// (moved by whole steps of its grid : its vertices keep their places, the drifts never swim)
		this.origin.value.set(
			Math.round((x - extent / 2) / spacing) * spacing,
			Math.round((z - extent / 2) / spacing) * spacing
		);
		// (its texels' size kept as long as they still cover the view : changed with every reframing, the tracks drawn
		// in them were read elsewhere, vanishing and coming back)
		const needed = (extent * 1.15) / TRACK_SIZE;
		if (needed > this.cell.value || needed < this.cell.value * 0.6) this.cell.value = needed * 1.1;
		this.center.value.set(
			Math.round(x / this.cell.value) * this.cell.value,
			Math.round(z / this.cell.value) * this.cell.value
		);
		const slots = this.strokes.array as Vector4[];
		for (let i = 0; i < MAX_STROKES; i++) {
			if (i < this.queued.length) slots[i].copy(this.queued[i]);
			else slots[i].set(0, 0, 0, 0);
		}
		this.strokeCount.value = this.queued.length;
		this.queued.length = 0;
		this.reform.value = delta / TRACK_REFORM;
		this.step(renderer);
	}

	private step(renderer: Renderer) {
		this.before.value = this.targets[this.flip].texture;
		const target = renderer.getRenderTarget();
		renderer.setRenderTarget(this.targets[1 - this.flip]);
		this.quad.render(renderer);
		renderer.setRenderTarget(target);
		this.flip = 1 - this.flip;
		this.track.value = this.targets[this.flip].texture;
	}

	/** The track (0 untouched, 1 packed down) at a world point (the thin snow on the ice reads it too) */
	public trackAt(p: Vec2) {
		const uv = p.div(this.cell.mul(TRACK_SIZE));
		const away = p
			.sub(this.center)
			.abs()
			.div(this.cell.mul(TRACK_SIZE / 2));
		return this.track
			.sample(uv)
			.level(float(0))
			.r.mul(float(1).sub(smoothstep(0.8, 0.95, max(away.x, away.y)))) as Float;
	}

	/** How the track slopes at a world point (x, z) : read at each pixel, over a few texels, its sides soft and even */
	public trackSlope(p: Vec2) {
		const across = (texels: number, x: number, y: number) => {
			const offset = vec2(x, y).mul(this.cell.mul(texels)) as Vec2;
			return this.trackAt(p.add(offset) as Vec2)
				.sub(this.trackAt(p.sub(offset) as Vec2))
				.div(this.cell.mul(texels * 2));
		};
		// (where the processor draws : from here to there only, two looks at it instead of eight)
		if (drawnBySoftware()) {
			const here = this.trackAt(p);
			const ahead = (x: number, y: number) =>
				this.trackAt(p.add(vec2(x, y).mul(this.cell.mul(2.5))) as Vec2).sub(here).div(this.cell.mul(2.5));
			return vec2(ahead(1, 0), ahead(0, 1)) as Vec2;
		}
		// (a near difference and a wide one : a single one shows the texels in the slope)
		return vec2(
			across(1.5, 1, 0)
				.add(across(3.5, 1, 0))
				.mul(0.5),
			across(1.5, 0, 1)
				.add(across(3.5, 0, 1))
				.mul(0.5)
		) as Vec2;
	}

	private stepped() {
		const size = TRACK_SIZE;
		return Fn(() => {
			const id = floor(screenCoordinate.xy).toVar();
			const now = textureLoad(this.before, ivec2(id)).r;
			const value = max(now.sub(this.reform), 0).toVar();
			const cell = this.cell;
			const origin = this.center.sub(cell.mul(size / 2));
			const offset = mod(id.sub(floor(origin.div(cell))).add(size * 4), size).toVar();
			const world = origin.add(offset.add(0.5).mul(cell)).toVar();
			If(this.strokeCount.greaterThan(0), () => {
				Loop(MAX_STROKES, ({ i }) => {
					const stroke = this.strokes.element(i) as unknown as Vec4;
					const a = stroke.xy;
					const ab = stroke.zw.sub(a);
					const t = clamp(dot(world.sub(a), ab).div(dot(ab, ab).max(1e-8)), 0, 1);
					const d = world.sub(a.add(ab.mul(t))).length();
					const pressed = smoothstep(TRACK_RADIUS, TRACK_RADIUS * 0.15, d).mul(
						select(float(i as unknown as Float).lessThan(this.strokeCount), float(1), float(0))
					);
					value.assign(max(value, pressed));
				});
			});
			// (the texels about to come in at the far side start clean)
			const edge = offset
				.sub(size / 2)
				.abs()
				.div(size / 2);
			value.mulAssign(float(1).sub(smoothstep(0.9, 0.98, max(edge.x, edge.y))));
			return vec4(value, 0, 0, 1);
		})();
	}

	private material() {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		const coord = positionGeometry.xy.add(0.5) as Vec2;
		const ground = this.origin.add(coord.mul(this.extent)) as Vec2;
		/** The snow's depth : the drift's, packed down along the tracks, a small bank beside them */
		const heightAt = (at: Vec2, tracked = true) => {
			const depth = depthNode(at);
			// (without the fine fraying of the ice's edge : finer than the grid, it would crinkle the drift's light)
			const field = frayedIceField(this.maps, at, depth, false);
			const swell = texture(this.maps.noise, at.mul(0.9).add(0.3)).level(float(0)).g.mul(0.35).add(0.65);
			const drift = driftNode(at, field, pu.iceThreshold).mul(pu.snow).mul(swell);
			const track = tracked ? this.trackAt(at) : float(0);
			const bank = smoothstep(0, 0.25, track)
				.mul(smoothstep(0.6, 0.25, track))
				.mul(0.008);
			return drift
				.mul(DRIFT_HEIGHT)
				.mul(float(1).sub(track.mul(TRACK_DEPTH)))
				.add(bank.mul(smoothstep(0, 0.3, drift))) as Float;
		};
		const whole = heightAt(ground).toVar();
		// (round a hole its sides slope down to the ice : how high they stand there, how steep)
		const dug = holesAt(this.maps, ground).toVar();
		const climb = saturate(dug.x.div(HOLE_SLOPE));
		const standing = climb.mul(climb).mul(float(3).sub(climb.mul(2)));
		const steep = climb.mul(float(1).sub(climb)).mul(6 / HOLE_SLOPE);
		const height = whole.mul(standing);
		// (a sheet just over the ice where no drift lies : cut away pixel by pixel below, its edge smooth, never in steps)
		// (never so low the ice could show through it : packed down by a track, it fought the ice for its pixels)
		material.positionNode = vec3(ground.x, height.max(0.0025), ground.y);
		material.transparent = true;
		material.polygonOffset = true;
		material.polygonOffsetFactor = -1;
		material.polygonOffsetUnits = -2;
		const step = 0.018;
		const slopeX = heightAt(ground.add(vec2(step, 0)) as Vec2)
			.sub(heightAt(ground.sub(vec2(step, 0)) as Vec2))
			.div(step * 2);
		const slopeZ = heightAt(ground.add(vec2(0, step)) as Vec2)
			.sub(heightAt(ground.sub(vec2(0, step)) as Vec2))
			.div(step * 2);
		const slopes = vec2(slopeX, slopeZ)
			.mul(standing)
			.add(dug.yz.mul(whole.mul(steep)));
		const vNormal = varying(normalize(vec3(slopes.x.negate(), 1, slopes.y.negate())));
		const vOutside = varying(dug.x);
		const vHeight = varying(height);
		const software = drawnBySoftware();
		const glow = atCorners(
			Fn(() =>
				glowsAt(software ? (vec3(ground.x, height, ground.y) as Vec3) : (positionWorld as unknown as Vec3))
			)() as unknown as Vec3
		);

		material.fragmentNode = Fn(() => {
			const world = positionWorld as unknown as Vec3;
			// (its edge from the drift itself, here : smooth, never the grid's steps ; a track packs it down, never through)
			const own = heightAt(world.xz as Vec2, false);
			// (a hole's edge, here too : worked out near one only)
			const outside = float(1).toVar();
			If((vOutside as unknown as Float).lessThan(HOLE_SLOPE), () => {
				outside.assign(holesAt(this.maps, world.xz as Vec2).x);
			});
			If(own.lessThan(0.0012).or(outside.lessThan(-0.002)), () => {
				Discard();
			});
			// (thinning out, it melts into the snow lying on the ice under it : no line where the drift ends)
			const thick = smoothstep(0.0012, 0.02, own).mul(smoothstep(-0.002, 0.005, outside));
			const view = normalize(cameraPosition.sub(world));
			// (a soft grain turns its normal a little : the surface of fresh snow, never a crinkle, even by the low moon)
			const grain = vec2(
				texture(this.maps.noise, world.xz.mul(7)).r.sub(0.5),
				texture(this.maps.noise, world.xz.mul(7).add(0.5)).g.sub(0.5)
			).mul(0.06);
			// The track, read here rather than at the grid's vertices : its sides slope down crisp and even, as drawn
			const track = this.trackAt(world.xz as Vec2);
			const depth = (vHeight as unknown as Float).div(float(1).sub(track.mul(TRACK_DEPTH)).max(0.3));
			// (its sides steep : one faces the sun, the other the sky, the track drawn by the light alone)
			const slope = this.trackSlope(world.xz as Vec2).mul(depth.mul(TRACK_DEPTH).add(0.006).mul(-2.6));
			const n = normalize((vNormal as unknown as Vec3).add(vec3(grain.x.sub(slope.x), 0, grain.y.sub(slope.y))));
			// White ; a little bluer low down, barely where it was packed : the light models a track, no colour draws it
			const hollow = saturate(
				float(0.035)
					.sub(vHeight as unknown as Float)
					.mul(14)
			)
				.mul(0.35)
				.add(smoothstep(0, 1, track).mul(0.14));
			const albedo = mix(vec3(0.93, 0.95, 0.99), vec3(0.62, 0.71, 0.9), saturate(hollow));
			// (kept off its own shade the more the light grazes it : by the low moon, never striped nor stepped by the map's
			// texels, only a drift standing in the light shading the snow behind it)
			const grazing = float(1).sub(saturate(dot(vNormal as unknown as Vec3, pu.sunDirection)));
			const sunlit = shadeAt(this.maps, world.xz as Vec2, software).mul(
				sunlightAt(world, 0.02, grazing.mul(0.06).add(0.008))
			);
			// (as the garden's : the sun models it, its drifts and its tracks in relief ; the sky fills the shade, bluer)
			const sun = pu.sunColor.mul(saturate(dot(n, pu.sunDirection).mul(0.85).add(0.15)).mul(sunlit).mul(0.36));
			// (down in a track, a little less sky)
			const sky = pu.skyZenith
				.mul(0.34)
				.add(pu.skyHorizon.mul(0.22))
				.add(vec3(0.1, 0.13, 0.21).mul(pu.night))
				.mul(n.y.mul(0.4).add(0.6))
				.mul(float(1).sub(track.mul(0.18)));
			const lit = albedo.mul(sun.add(sky).add(glow.mul(0.3)));
			// (glints where the sun catches its crystals)
			const half = normalize(pu.sunDirection.add(view));
			const sparkle = glint(world.xz as Vec2, view as Vec3, 37)
				.mul(pow(saturate(dot(n, half)), 6).add(0.3))
				.mul(sunlit)
				.mul(float(1).sub(pu.night))
				.mul(1.4);
			const cold = lit.mul(mix(vec3(0.86, 0.93, 1.08), vec3(0.95, 0.99, 1.04), sunlit));
			return vec4(
				grade(cold.mul(this.title.carved(this.maps, world.xz as Vec2)).add(vec3(sparkle)) as Vec3),
				thick
			);
		})();
		return material;
	}

	public dispose() {
		this.targets.forEach((target) => target.dispose());
		(this.quad.material as NodeMaterial).dispose();
		this.mesh.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}
