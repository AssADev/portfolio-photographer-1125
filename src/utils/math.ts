/**
 * Clamps a value between a minimum and maximum value.
 *
 * @param value The value to clamp.
 * @param min The minimum value.
 * @param max The maximum value.
 * @returns The clamped value.
 */
export const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

/**
 * Performs linear interpolation between two values.
 *
 * @param curr The current value.
 * @param dest The destination value.
 * @param factor The factor to interpolate by, between 0 and 1.
 * @returns The interpolated value.
 */
export const lerp = (curr: number, dest: number, factor: number): number => curr + (dest - curr) * factor;

/**
 * Delays a curve by a given factor.
 *
 * @param value The value of the curve to delay.
 * @param offset The factor to delay the curve by.
 * @returns The delayed value of the curve.
 */
export const delay = (value: number, offset: number) => clamp(value * (1 + offset) - offset, 0, 1);

/** 0 to 1 as `value` goes from `from` to `to`, smoothly at both ends */
export const smoothstep = (from: number, to: number, value: number) => {
	const t = clamp((value - from) / (to - from), 0, 1);
	return t * t * (3 - 2 * t);
};

/** 0 to 1, smoothly at both ends */
export const ease = (t: number) => smoothstep(0, 1, t);

/** A number between two, at random */
export const between = (min: number, max: number) => min + Math.random() * (max - min);
