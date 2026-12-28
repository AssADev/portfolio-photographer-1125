import { If, agxToneMapping, clamp, dot, float, luminance, mix, smoothstep, sqrt, vec3 } from 'three/tsl';

import { smoothstep as smoothly } from '#utils/math.ts';

import type { Float, Vec3, Vec4 } from './shared';

/**
 * Dusk, in the garden as on the pond (validated in the garden, read by both) : the fireflies (their light, their
 * blinking, those resting and breathing), the light they cast about them, the colours at nightfall
 */

/** How long day turns to night, or back (s) */
export const DUSK_TIME = 2.6;

/** A firefly's light : warm */
export const FIREFLY_LIGHT = [1, 0.78, 0.32] as const;
/**
 * Over the garden : how bright it is on what lies about it, how much of that a sheet's paper takes, and a photo's own
 * colours (barely : laid over them, it turned them khaki) ; the halo round it, on screen
 */
export const FIREFLY = { strength: 3.4, onSheet: 0.25, onPhoto: 0.06, halo: [1, 0.72, 0.26], haze: 0.55 } as const;

/** How bright a firefly is at `time` (`index`, `seed` : its own) : always aglow, now and then brighter, never out */
export const fireflyGlow = (time: number, index: number, seed: number) =>
	0.35 + Math.max(0, Math.sin(time * (0.9 + (index % 4) * 0.23) + seed * 3)) ** 3 * 0.85;

/**
 * A firefly resting (in the grass, on a plant) : how fast it comes and goes (its `pace`, from the first to the first
 * plus the second, by its own random), when it is lit (its slow wave between `from` and `to`), its breath (as `pace`)
 * and how deep it is
 */
export const RESTING_RHYTHM = { pace: [0.16, 0.22], from: -0.15, to: 0.55, breath: [1.3, 0.9], depth: 0.22 } as const;

/** How bright a resting firefly is at `time`, its own randoms `a`, `b`, `c` (0..1) : as the garden's, on the CPU */
export const restingGlow = (time: number, a: number, b: number, c: number) => {
	const { pace, from, to, breath, depth } = RESTING_RHYTHM;
	const wave = Math.sin(time * (pace[0] + a * pace[1]) + b * 40);
	return smoothly(from, to, wave) * (Math.sin(time * (breath[0] + a * breath[1]) + c * 20) * depth + 1 - depth);
};

type Glows = { element: (index: number) => unknown };

/**
 * The fireflies' light at a world point : a warm pool under each, `scale` its size (1 : the garden's, some 1.5 m about
 * it), `strength` how bright. `gated` : only those alight paid for (where the shader allows a branch)
 */
export const glowsOf = (glows: Glows, count: number, world: Vec3, scale: number, strength: number, gated = false) => {
	const one = (glow: Vec4) => {
		const offset = world.sub(glow.xyz);
		const squared = dot(offset, offset).div(scale * scale);
		const falloff = float(1)
			.div(squared.mul(4).add(1))
			.mul(smoothstep(2.2, 0.4, squared));
		return vec3(...FIREFLY_LIGHT).mul(glow.w.mul(falloff).mul(strength));
	};
	// (many gathered over one place light it little more than one : added up, they burnt the snow and the prints white)
	const held = (total: Vec3) => {
		const most = total.r.div(strength * 1.1);
		return total.div(sqrt(most.mul(most).add(1))) as Vec3;
	};
	if (!gated) {
		let total: Vec3 = vec3(0);
		for (let i = 0; i < count; i++) total = total.add(one(glows.element(i) as Vec4)) as Vec3;
		return held(total);
	}
	const total = vec3(0).toVar();
	for (let i = 0; i < count; i++) {
		const glow = glows.element(i) as Vec4;
		If(glow.w.greaterThan(0), () => {
			total.addAssign(one(glow));
		});
	}
	return held(total as unknown as Vec3);
};

/**
 * The colours : tone mapped (`exposure`), saturated (`saturation`, a little less by night), split (cool shadows, warm
 * lights) if `split`, curved (`curve`) ; at nightfall (`night` 0..1) a little greyer, cooler
 */
export const graded = (
	color: Vec3,
	look: { exposure: Float; night: Float; saturation: number; curve: number; split: boolean }
) => {
	const mapped = agxToneMapping(color, look.exposure) as unknown as Vec3;
	const grey = luminance(mapped);
	const saturated = mix(vec3(grey), mapped, float(look.saturation).sub(look.night.mul(0.1))) as Vec3;
	const split = look.split
		? (mix(
				saturated.mul(vec3(0.93, 0.99, 1.05)),
				saturated.mul(vec3(1.07, 1.0, 0.88)),
				smoothstep(0.1, 0.7, grey)
			) as Vec3)
		: saturated;
	const curved = mix(split, split.mul(split).mul(float(3).sub(split.mul(2))), look.curve) as Vec3;
	// (the eye sees little colour by the moon : greyer and bluer, the more so in the dark ; what a firefly warms keeps its own)
	const warm = smoothstep(0.02, 0.22, curved.r.sub(curved.b));
	const moonlit = mix(vec3(luminance(curved)), curved, 0.62).mul(vec3(0.8, 0.95, 1.2));
	const night = mix(moonlit, curved, warm.mul(0.75));
	return clamp(mix(curved, night, look.night), 0, 1) as unknown as Vec3;
};
