import { Fn, float, mix, normalize, positionWorld, smoothstep, texture, vec2, vec3, vec4 } from 'three/tsl';
import { Mesh, NodeMaterial, PlaneGeometry, type RenderTarget } from 'three/webgpu';

import { drawnBySoftware } from '../gpu';
import {
	type Float,
	type Vec2,
	type Vec3,
	atCorners,
	dapple,
	fieldUV,
	foliageLight,
	lawnAt,
	lightAtCorners,
	output,
	sampleNoise,
	seasonShare,
	seasonValue,
	snowAt,
	u,
	viewDistance
} from '../shared';

/** Its corners each way, where its light is worked out there (`atCorners`) */
const CORNERS = 110;

/**
 * The ground between the roots : dark soil and thatch, patches of snow in winter. Mostly hidden by the blades, it
 * gives the lawn its depth.
 */
export class Ground {
	public readonly mesh: Mesh;

	constructor(press: RenderTarget) {
		const coarse = drawnBySoftware();
		const geometry = coarse ? new PlaneGeometry(1, 1, CORNERS, CORNERS) : new PlaneGeometry(1, 1);
		geometry.rotateX(-Math.PI / 2);
		const material = new NodeMaterial();

		material.fragmentNode = Fn(() => {
			const world = positionWorld;
			const ground = world.xz as Vec2;
			const share = atCorners(seasonShare(ground));
			const fine = sampleNoise(ground.mul(0.9));
			const broad = atCorners(sampleNoise(ground.mul(0.13)).rgb as Vec3);
			const soil = (seasonValue('soil', share) as Vec3).mul(mix(float(0.6), float(1.25), fine.b));
			const thatch = mix(soil, vec3(0.16, 0.14, 0.07), smoothstep(0.4, 0.8, fine.r).mul(0.6));
			const moss = mix(thatch, vec3(0.05, 0.09, 0.03), smoothstep(0.55, 0.8, broad.g).mul(0.5));
			// The snow : where it lies, the ground is white, softly rolling (its shade bluish), glinting
			const snowCover = smoothstep(0.04, 0.28, atCorners(snowAt(ground, seasonShare(ground))));
			const press_ = texture(press.texture, fieldUV(ground));
			// Under the sheets and along their edges, the blades are gone or kept low : no bare earth there, but the lawn
			// matted down, its blades combed flat (streaks across), the season's green to its straw
			const streak = sampleNoise(vec2(ground.x.mul(2.2), ground.y.mul(0.35)).add(fine.rg.mul(0.3))).r;
			const matted = mix(
				seasonValue('mid', share) as Vec3,
				seasonValue('dry', share) as Vec3,
				smoothstep(0.3, 0.75, streak).mul(0.25)
			).mul(mix(float(0.84), float(0.94), broad.b));
			const pressedDown = smoothstep(0.55, 1.02, press_.r);
			// (in winter the matted lawn is frosted as the blades around it are ; no snow lies under a sheet, nor right
			// against it : the white there, in its shadow, with the snow's own grain, read as a hole in the lawn)
			const frosted = mix(matted, vec3(0.78, 0.84, 0.9), (seasonValue('frost', share) as Float).mul(0.55));
			const snowy = snowCover.mul(float(1).sub(pressedDown));
			// (under a sheet : darker, the lawn's depths ; what shows of it by the sheet's near edge is shade)
			const beneath = smoothstep(1.02, 1.3, press_.r);
			const albedo = mix(mix(moss, frosted, pressedDown).mul(float(1).sub(beneath.mul(0.45))), vec3(0.82, 0.86, 0.92), snowy);
			// (the snow's surface rolls : its slope from the noise ; the earth is flat)
			const roll = sampleNoise(ground.mul(0.6)).rg.sub(0.5).mul(snowy.mul(1.1));
			const normal = normalize(vec3(roll.x, 1, roll.y));
			const sunlit = press_.g.mul(atCorners(dapple(world)));
			const toEye = normalize(vec3(0, 1, 0.5));
			const open = float(0.55).add(snowy.mul(0.45)) as Float;
			const sunned = sunlit.mul(mix(float(0.7), float(1), snowy)) as Float;
			const eased = () => {
				const light = lightAtCorners(vec3(0, 1, 0), toEye, world, float(1), float(1), float(0));
				return albedo.mul(light.sky.mul(open).add(light.sun.mul(sunned))) as Vec3;
			};
			const base = coarse ? eased() : foliageLight(albedo, normal, toEye, world, open, sunned, float(0));
			const glint = smoothstep(0.94, 0.99, sampleNoise(ground.mul(31)).b)
				.mul(snowy)
				.mul(sunlit)
				.mul(float(1).sub(u.dusk));
			// (the snow's own blanket lies over it : hardly any shows)
			const lit = coarse ? base : base.add(vec3(0.5, 0.5, 0.46).mul(glint));
			// Where the lawn doesn't stand yet (or anymore) : the paper of the loader, the prints' shadows on it
			const grown = atCorners(lawnAt(ground));
			const paper = u.paper.mul(mix(float(0.8), float(1), press_.g));
			const lawn = output(lit);
			// (the earth only once the blades cover it : no dark fringe along the growing edge)
			return vec4(mix(paper, lawn.rgb, smoothstep(0.45, 0.95, grown)), viewDistance());
		})();

		this.mesh = new Mesh(geometry, material);
		this.mesh.name = 'Ground';
		this.mesh.frustumCulled = false;
		// (after the blades, that hide most of it : drawn first, it was lit all over for nothing, a tenth of the scene)
		this.mesh.renderOrder = 1.02;
	}

	/** Covers the fields' window */
	public update() {
		const origin = u.fieldOrigin.value;
		const size = u.fieldSize.value;
		this.mesh.position.set(origin.x + size.x / 2, 0, origin.y + size.y / 2);
		this.mesh.scale.set(size.x * 1.6, 1, size.y * 1.6);
	}

	public dispose() {
		this.mesh.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}
