import { cameraPosition, cross, dFdx, dFdy, dot, exp, float, floor, length, max, min, mix, normalize, positionWorld, pow, reflect, saturate, select, smoothstep, step, vec2, vec3 } from 'three/tsl';
import { AddEquation, CustomBlending, type NodeMaterial, OneFactor, OneMinusSrcAlphaFactor, SrcAlphaFactor } from 'three/webgpu';

import type { Float, Vec2, Vec3 } from '../../garden/shared';
import { pu } from '../looks';
import { sunlightAt } from '../Shadows';
import { type PondMaps, caustics, grade, hash2, shadeAt } from '../water';

/**
 * Laid over what is drawn under the water already, by how much of it is seen (the last over the first, as it stands) :
 * a fin over a flank shows the flank through it. The target keeps its colours weighed by their alpha.
 */
export const veiled = <T extends NodeMaterial>(material: T) => {
	material.transparent = true;
	material.depthWrite = true;
	material.blending = CustomBlending;
	material.blendEquation = AddEquation;
	material.blendSrc = SrcAlphaFactor;
	material.blendDst = OneMinusSrcAlphaFactor;
	material.blendSrcAlpha = OneFactor;
	material.blendDstAlpha = OneMinusSrcAlphaFactor;
	return material;
};

/** Round dabs scattered over a skin, each its own size, soft at its edge : how much of one covers `p` (`share` of the places taken) */
export const dabs = (p: Vec2, share: number, salt: number) => {
	const base = floor(p.sub(0.5));
	let cover = float(0) as Float;
	for (let j = 0; j <= 1; j++)
		for (let i = 0; i <= 1; i++) {
			const id = base.add(vec2(i, j)) as Vec2;
			const at = id.add(vec2(hash2(id, salt), hash2(id, salt + 1)).mul(0.5).add(0.25));
			const size = hash2(id, salt + 2).mul(0.26).add(0.2);
			const d = p.sub(at);
			cover = max(cover, smoothstep(size, size.mul(0.72), length(vec2(d.x, d.y.mul(0.82)))).mul(step(hash2(id, salt + 3), share))) as Float;
		}
	return cover;
};

/**
 * A hide of small plates, no two alike, meeting in creases : how far `p` is from the middle of its own (`near`), from the
 * crease round it (`gap`, 0 in it), and which it is (`own`)
 */
export const plated = (p: Vec2) => {
	const base = floor(p);
	const near = float(9).toVar();
	const next = float(9).toVar();
	const own = vec2(0).toVar();
	for (let j = -1; j <= 1; j++)
		for (let i = -1; i <= 1; i++) {
			const id = base.add(vec2(i, j)) as Vec2;
			const at = id.add(vec2(hash2(id, 51), hash2(id, 52)).mul(0.66).add(0.17));
			const d = length(p.sub(at)).toVar();
			next.assign(min(next, max(d, near)));
			own.assign(select(d.lessThan(near), id, own));
			near.assign(min(near, d));
		}
	return { near: near as unknown as Float, gap: next.sub(near) as Float, own: own as unknown as Vec2 };
};

/** `n` raised by a height (m) read from the skin itself, pixel to pixel : its scales, its folds, its warts catch the light */
export const embossed = (n: Vec3, height: Float) => {
	const px = dFdx(positionWorld) as unknown as Vec3;
	const py = dFdy(positionWorld) as unknown as Vec3;
	const r1 = cross(py, n);
	const r2 = cross(n, px);
	const det = dot(px, r1);
	const slope = det.sign().mul(r1.mul(dFdx(height)).add(r2.mul(dFdy(height)))) as Vec3;
	return normalize(n.mul(det.abs().max(1e-12)).sub(slope)) as Vec3;
};

/**
 * A creature under the water : its round body modelled by the sun and the sky above it, dark beneath, shaded by what
 * floats over it, the caustics playing on its back, its colours dulled and lost into the water the deeper it swims.
 * `sheen` : how much its skin shines (0..1)
 */
export const underWater = (maps: PondMaps, albedo: Vec3, n: Vec3, depthHere: Float, sheen: Float) => {
	const toEye = normalize(cameraPosition.sub(positionWorld));
	const sunY = max(pu.sunDirection.y, 0.2);
	const depth = max(depthHere, 0.005);
	const dapple = shadeAt(maps, positionWorld.xz as Vec2);
	// (where the light that reaches it came through the face : the pads' shade there falls on its back)
	const entry = positionWorld.xz.add(pu.sunDirection.xz.mul(depth.div(sunY.mul(1.333))));
	const shaded = sunlightAt(vec3(entry.x, 0, entry.y) as Vec3, depth.mul(0.12).add(0.01), -0.012);
	const sunlit = dapple.mul(shaded);
	const facing = dot(n, toEye).abs();
	// (the light spread by the water : it wraps round the body, yet leaves its far flank in the shade)
	const diffuse = saturate(dot(n, pu.sunDirection).mul(0.72).add(0.28));
	// (the sky reaches its back, hardly its belly ; its flanks turning away sink into the water's dark)
	const open = saturate(n.y.mul(0.5).add(0.5));
	const occlusion = open.mul(open).mul(0.75).add(0.25).mul(smoothstep(0, 0.75, facing).mul(0.5).add(0.5));
	const play = caustics(maps, positionWorld.xz as Vec2, max(depthHere, 0.02)).mul(saturate(n.y)).mul(sunlit).mul(2.4);
	const light = pu.sunColor
		.mul(sunY.mul(0.52).mul(diffuse).mul(sunlit.mul(0.82).add(0.18)).add(play))
		.add(pu.skyZenith.mul(0.3).add(pu.skyHorizon.mul(0.06)).mul(occlusion))
		.add(pu.scatter.mul(float(1).sub(open)).mul(0.8));
	// (a wet skin : a broad satin, and on it the sun itself, small and quick)
	const half = normalize(pu.sunDirection.add(toEye));
	const spec = saturate(dot(n, half));
	const gloss = pow(spec, 14).mul(0.1).add(pow(spec, 70).mul(0.34)).mul(sheen).mul(sunlit);
	const down = max(toEye.y, 0.2);
	const path = depth.div(down).add(depth.div(sunY));
	// (they swim near the face : the water over them is clear, their coats keep their colours)
	const through = exp(pu.absorb.mul(path).mul(-0.95));
	const veil = float(1).sub(exp(depth.div(down).mul(-2.4)));
	// (the deeper, the duller its colours, the softer its lights and its darks : the water lies between)
	const sunk = smoothstep(0.02, 0.26, depth);
	const muted = mix(vec3(dot(albedo, vec3(0.3, 0.5, 0.2))), albedo, mix(float(1.12), float(0.9), sunk)).max(0);
	return {
		color: muted
			.mul(vec3(1.12, 1, 0.9))
			.mul(light)
			.mul(occlusion.mul(0.45).add(0.55))
			.add(pu.sunColor.mul(gloss).mul(float(1).sub(sunk.mul(0.8))))
			.mul(through)
			.add(pu.scatter.mul(veil).mul(1.4)) as Vec3,
		/** How much of it the water lets through */
		seen: exp(depth.mul(-2.6)).mul(0.97) as Float,
		facing: smoothstep(0, 0.22, facing) as Float
	};
};

/**
 * Gold under the water, polished : a mirror more than a colour. Deep amber where it turns to the dark, bright where the
 * sky is in it, all but white where the sun is ; by night the moon's light in it, warm still. `flash` : where it glitters
 */
export const gilded = (n: Vec3, depthHere: Float, flash: Float) => {
	const toEye = normalize(cameraPosition.sub(positionWorld));
	const mirror = reflect(toEye.negate(), n);
	const toLight = dot(mirror, pu.sunDirection).mul(0.5).add(0.5);
	const up = saturate(mirror.y);
	// (two bands of sky along it, the dark of the banks between them : what tells metal from paint)
	const sky = smoothstep(0.5, 0.98, up);
	const second = smoothstep(0.5, 0.62, toLight).mul(smoothstep(0.86, 0.72, toLight));
	const seen = sky.mul(0.62).add(second.mul(0.5));
	const tone = mix(
		mix(vec3(0.2, 0.06, 0.001), vec3(1.25, 0.62, 0.004), smoothstep(0.02, 0.5, seen)),
		vec3(2.2, 1.45, 0.2),
		smoothstep(0.45, 1.05, seen)
	);
	const hot = pow(saturate(toLight), 26).mul(1.1).add(flash.mul(3.4));
	const light = mix(float(1), float(0.62), pu.night);
	const veil = exp(max(depthHere, 0).mul(-1.6));
	return tone.mul(light).add(vec3(1.4, 1.05, 0.42).mul(hot).mul(mix(float(1), float(0.8), pu.night))).mul(veil) as Vec3;
};

/** A creature out of the water : in the open light, wet, the sky mirrored at its edges */
export const overWater = (maps: PondMaps, albedo: Vec3, n: Vec3, sheen: Float) => {
	const toEye = normalize(cameraPosition.sub(positionWorld));
	const sunlit = shadeAt(maps, positionWorld.xz as Vec2).mul(sunlightAt(positionWorld as unknown as Vec3, 0.006, 0.01));
	const open = saturate(n.y.mul(0.5).add(0.5));
	const occlusion = open.mul(open).mul(0.7).add(0.3);
	// (by night as the plants : the moonlit sky still shows a dark coat)
	const sky = pu.skyZenith.mul(0.45).add(pu.skyHorizon.mul(0.4)).add(vec3(0.14, 0.18, 0.27).mul(pu.night)).mul(occlusion);
	const rim = pow(float(1).sub(saturate(dot(n, toEye))), 3).mul(saturate(dot(n, pu.sunDirection).mul(0.6).add(0.4)));
	const sun = pu.sunColor.mul(saturate(dot(n, pu.sunDirection).mul(0.85).add(0.15)).mul(sunlit).mul(0.46));
	const half = normalize(pu.sunDirection.add(toEye));
	const spec = saturate(dot(n, half));
	const gloss = pow(spec, 18).mul(0.05).add(pow(spec, 120).mul(0.4)).mul(sunlit).mul(sheen);
	const fresnel = float(0.03).add(pow(float(1).sub(saturate(dot(n, toEye))), 4).mul(0.5));
	const mirrored = mix(pu.skyHorizon, pu.skyZenith, saturate(reflect(toEye.negate(), n).y)).mul(fresnel).mul(occlusion).mul(sheen);
	const edged = pu.sunColor.mul(rim.mul(sunlit).mul(pu.night.mul(0.12).add(0.05)));
	return grade(albedo.mul(sky.add(sun)).add(pu.sunColor.mul(gloss)).add(mirrored).add(edged) as Vec3);
};
