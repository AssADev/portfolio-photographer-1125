/** How high over the ground a press lands (units) : within the grass, not under it */
export const PRESSED = 0.22;

type Eye = { x: number; y: number; z: number };

/** Where a press on what stands at (x, y, z) lands, seen from `eye` : a little farther out than its foot, the higher it is */
export const pressedAt = (eye: Eye, x: number, y: number, z: number) => {
	const beyond = (eye.y - PRESSED) / (eye.y - y);
	return [eye.x + (x - eye.x) * beyond, eye.z + (z - eye.z) * beyond] as const;
};
