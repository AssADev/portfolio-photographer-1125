import { type PerspectiveCamera, Vector3 } from 'three/webgpu';

import { between } from '#utils/math.ts';

import { offSheets } from './world/Fauna';

const _v = new Vector3();
/** The top of the grass (units) */
const TOP = 0.36;

/** How far aside of `focus` the screen shows the ground, at `y` of it (-1..1) */
export const reachAside = (camera: PerspectiveCamera, focus: Vector3, y: number) => {
	_v.set(1, y, 0.5).unproject(camera).sub(camera.position);
	return Math.abs(camera.position.x + (_v.x * -camera.position.y) / _v.y - focus.x);
};

/** A place on the lawn clear of every sheet, in sight, rather toward a side (`aside` : at least so far from the middle, 0..1) */
export const clearSpot = (focus: Vector3, camera: PerspectiveCamera, margin: number, aside = 0.3) => {
	for (let i = 0; i < 80; i++) {
		const at = new Vector3(focus.x + between(-2.6, 2.6), TOP, focus.z + between(-1.4, 1.4));
		const seen = _v.copy(at).project(camera);
		if (
			Math.abs(seen.x) < 0.78 &&
			Math.abs(seen.x) > aside &&
			Math.abs(seen.y) < 0.62 &&
			offSheets(at.x, at.z, margin)
		)
			return at;
	}
	return null;
};
