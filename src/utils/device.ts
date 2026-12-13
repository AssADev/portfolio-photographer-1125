/** Less motion asked for, in the system's settings */
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A phone or a tablet : a finger its only pointer */
export const isHandheld = () => matchMedia('(pointer: coarse)').matches;

let _isTouchDevice: boolean;

export const isTouchDevice = () => {
	if (import.meta.env.SSR) return false;
	if (_isTouchDevice !== undefined) return _isTouchDevice;

	_isTouchDevice = !!(
		isHandheld() ||
		typeof window.ontouchstart === 'function' ||
		navigator.maxTouchPoints > 0 ||
		// @ts-expect-error - non-standard property
		navigator.msMaxTouchPoints > 0
	);

	return _isTouchDevice;
};
