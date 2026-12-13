export type Spring = { value: number; velocity: number };

/** `state` drawn to `target` as by a spring (`frequency` : Hz ; `damping` : 1, no bounce), over `delta` seconds */
export const spring = (state: Spring, target: number, delta: number, frequency: number, damping: number) => {
	const omega = Math.PI * 2 * frequency;
	const accel = (target - state.value) * omega * omega - state.velocity * 2 * damping * omega;
	state.velocity += accel * delta;
	state.value += state.velocity * delta;
};
