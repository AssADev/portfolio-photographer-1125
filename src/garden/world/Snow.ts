import {
	Fn,
	cameraPosition,
	dot,
	float,
	floor,
	fract,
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
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import { DoubleSide, Mesh, NodeMaterial, PlaneGeometry } from 'three/webgpu';

import {
	type Vec2,
	type Vec3,
	atCorners,
	cellRandom,
	dapple,
	fieldInside,
	foliageLight,
	lawnAt,
	lightAtCorners,
	output,
	sampleNoise,
	seasonShare,
	snowAt,
	u
} from '../shared';
import { FIELD } from '../config';
import { drawnBySoftware } from '../gpu';
import type { GroundInputs } from './Grass';

/** The blanket's grid over the fields' window (a vertex every two texels of the fields) */
const SEGMENTS = 224;
/** The same where the GPU is small */
const MODEST_SEGMENTS = 112;
/** How much of its depth the snow loses where the pointer packed it down */
const TRACK_DEPTH = 0.5;

/**
 * Winter's snow : one continuous blanket over the lawn where the snow lies, softly rolling into drifts, thinning out
 * to nothing at its edges (the grass shows through it there, its tips above it). Blue in its hollows, glinting in the
 * sun ; the pointer passing packs it down, a track that stays as drawn (a small bank along it), never springing back.
 * It comes and goes with the season's front.
 */
export class Snow {
	public readonly mesh: Mesh;
	private readonly trackNode;

	constructor(
		private readonly inputs: GroundInputs,
		modest = false
	) {
		this.trackNode = texture(inputs.track());
		const segments = modest ? MODEST_SEGMENTS : SEGMENTS;
		const geometry = new PlaneGeometry(1, 1, segments, segments);
		this.mesh = new Mesh(geometry, this.material());
		this.mesh.frustumCulled = false;
		this.mesh.name = 'Snow';
		this.mesh.renderOrder = 1;
	}

	/** `winter` : whether any snow lies (else it is not drawn at all) */
	public update(winter: boolean) {
		this.mesh.visible = winter;
	}

	/** Reads the fields as they were just drawn for this frame (after `Field.update`, which turns their buffers over) */
	public read() {
		this.trackNode.value = this.inputs.track();
	}

	public dispose() {
		this.mesh.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}

	private material() {
		const material = new NodeMaterial();
		material.side = DoubleSide;
		// (the plane's corner on the window's : its vertices fall on the fields' texels, they never slide)
		const coord = positionGeometry.xy.add(0.5) as Vec2;
		const ground = u.fieldOrigin.add(coord.mul(u.fieldSize)) as Vec2;

		/** How high the blanket lies at a point : nothing where no snow lies, drifts where it is deep */
		const heightAt = (at: Vec2) => {
			const cover = snowAt(at, seasonShare(at));
			const drifts = sampleNoise(at.mul(0.2).add(vec2(0.13, 0.57)))
				.r.mul(0.65)
				.add(sampleNoise(at.mul(0.55)).g.mul(0.35));
			// (below the ground where there is none : it thins out into the grass, no rim)
			return mix(float(-0.05), smoothstep(0.15, 0.85, drifts).mul(0.13).add(0.045), smoothstep(0.02, 0.7, cover));
		};
		const press = texture(this.inputs.press.texture, coord);
		const track = this.trackNode.sample(coord).r;
		// Packed down where the pointer passed (the snow it pushed aside banked along the track) ; flat under and
		// around the prints
		const bank = smoothstep(0, 0.2, track).mul(smoothstep(0.55, 0.2, track)).mul(0.01);
		// (by the sheets : a thin layer still, never level with the ground under it — the two flickered against one
		// another there, in steps along the blanket's grid)
		const packed = float(1)
			.sub(track.mul(TRACK_DEPTH))
			.mul(mix(float(1), float(0.3), smoothstep(0.55, 1, press.r)));
		const present = fieldInside(coord).mul(lawnAt(ground));
		// (under the ground where the lawn does not stand : never level with it)
		const lift = (at: Vec2) => mix(float(-0.05), heightAt(at).mul(packed).add(bank), present);
		const height = lift(ground);
		material.positionNode = vec3(ground.x, height, ground.y);

		// Its slope, from the heights around
		const near = float(0.07);
		const slopeX = lift(ground.add(vec2(near, 0)) as Vec2).sub(height).div(near);
		const slopeZ = lift(ground.add(vec2(0, near)) as Vec2).sub(height).div(near);
		const vNormal = varying(normalize(vec3(slopeX.negate(), 1, slopeZ.negate())));
		const vHeight = varying(height);
		const vCoord = varying(coord);
		const vDepth = varying(heightAt(ground).max(0).mul(present));

		material.fragmentNode = Fn(() => {
			const view = normalize(cameraPosition.sub(positionWorld));
			// (a fine grain turns its normal a little : the surface of fresh snow)
			const grain = sampleNoise(positionWorld.xz.mul(7)).rg.sub(0.5).mul(0.22);
			// The tracks, read finer than the blanket's own grid : their sides slope down, crisp, as drawn
			// (over a few texels : soft sides)
			// (two differences, a near one and a wide one : a single one shows the field's own grid in the slope, a weave
			// of texels that shimmered as the page scrolled)
			const at = (offset: Vec2) => this.trackNode.sample((vCoord as Vec2).add(offset)).r;
			const track = at(vec2(0, 0));
			const across = (texels: number, x: number, y: number) => {
				const offset = vec2(x, y).mul(texels / FIELD.resolution) as Vec2;
				return at(offset).sub(at(offset.negate() as Vec2)).div(texels * 2);
			};
			const both = (x: number, y: number) => across(2.5, x, y).add(across(5.5, x, y)).mul(0.5);
			// (where the processor draws : from here to there only, two looks at it instead of eight)
			const ahead = (x: number, y: number) =>
				at(vec2(x, y).mul(2 / FIELD.resolution) as Vec2).sub(track).div(2);
			const slope = (drawnBySoftware() ? vec2(ahead(1, 0), ahead(0, 1)) : vec2(both(1, 0), both(0, 1)))
				.div(u.fieldSize.div(FIELD.resolution))
				.mul(vDepth.mul(TRACK_DEPTH).add(0.03).mul(4.4));
			// (its sides : where the track's depth changes)
			const side = saturate(slope.length().mul(0.9));
			const n = normalize(normalize(vNormal).add(vec3(grain.x.add(slope.x), 0, grain.y.add(slope.y))));
			// White ; bluer in its hollows and where it was packed down (denser, a little glazed)
			const hollow = saturate(float(0.11).sub(vHeight).mul(7))
				.mul(0.5)
				.add(smoothstep(0, 0.8, track).mul(0.5))
				.add(side.mul(0.14));
			const albedo = mix(vec3(0.95, 0.97, 1), vec3(0.6, 0.74, 0.96), saturate(hollow)) as Vec3;
			// (the track's sides shade its floor a little)
			// (the sheets' shadows read here, at each pixel : at the blanket's vertices they came out in steps)
			const shade = texture(this.inputs.press.texture, vCoord as Vec2).g;
			const sunlit = shade.mul(atCorners(dapple(positionWorld))).mul(float(1).sub(side.mul(0.12)));
			const eased = () => {
				const light = lightAtCorners(vNormal, view, positionWorld, float(1), float(1), float(0.25));
				const facing = (normal: Vec3) => dot(normal, u.sunDirection).add(0.14).max(0.02);
				return albedo.mul(light.sky.add(light.sun.mul(sunlit).mul(facing(n).div(facing(vNormal))))) as Vec3;
			};
			const lit = drawnBySoftware()
				? eased()
				: foliageLight(albedo, n, view, positionWorld, float(1), sunlit, float(0.25));
			// Glints where the sun catches its crystals
			const half = normalize(u.sunDirection.add(view));
			// (each a round point, one crystal in a hundred, turning on and off as the eye moves : never a line)
			const grid = positionWorld.xz.mul(13);
			const crystal = floor(grid) as Vec2;
			const sparkle = smoothstep(0.4, 0.05, fract(grid).sub(0.5).length())
				.mul(step(0.985, cellRandom(crystal, 71)))
				.mul(smoothstep(0.2, 1, sin(cellRandom(crystal, 73).mul(6.283).add(view.x.add(view.z).mul(90)))))
				.mul(pow(saturate(dot(n, half)), 6).add(0.45))
				.mul(sunlit)
				.mul(float(1).sub(u.dusk.mul(0.55)));
			// (snow is never warm : cooled against the warmth the grade gives the highlights, blue in the shade)
			const cold = lit.mul(mix(vec3(0.76, 0.92, 1.2), vec3(0.98, 1.03, 1.16), sunlit));
			const graded = output(cold.add(vec3(1.15, 1.15, 1.2).mul(sparkle)) as Vec3);
			// (white, not grey : the contact shade, which darkens all that slopes away from the eye, given back ; and cooler
			// than the site's paper, which the last pass would take it for, drawing its outline over it)
			return vec4(graded.rgb.mul(mix(vec3(1.42, 1.5, 1.68), vec3(1.2, 1.22, 1.26), u.dusk)), graded.a);
		})();
		return material;
	}
}
