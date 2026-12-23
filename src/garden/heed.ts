import type { Vector3 } from 'three/webgpu';

import { between } from '#utils/math.ts';

import { turned } from './Critters';

/** How near the pointer has to come (units, past its own length), how much farther to be forgotten */
const NEAR = 0.7;
const FORGOTTEN = 0.35;
/** Gone by faster than this, it is not minded (s) */
const NOTICED = 0.16;
/** How long it is minded, then how long no longer, used to it : a pointer always about never holds one there (s) */
const MINDS = [2.8, 4.6] as const;
const USED = [5, 9] as const;
/** As far as it turns its head (rad), how fast at most (rad/s) */
const TURNS = 1.15;
const QUICK = 3.4;

/** What a beast of the lawn minds of the pointer : how much (0..1), which way from straight ahead (rad) */
export type Heed = { much: number; way: number; near: number; left: number; used: number };
export const heedless = (): Heed => ({ much: 0, way: 0, near: 0, left: between(...MINDS), used: 0 });

/**
 * The pointer come near, it turns its head to it, for a while. A sum or two a frame, however much the pointer moves : it
 * is where the pointer is that counts, not each of its moves, and its head follows at its own pace
 */
export const heeds = (
	{ x, z, heading, size, heed }: { x: number; z: number; heading: number; size: number; heed: Heed },
	pointer: Vector3 | null,
	dt: number,
	may = true
) => {
	heed.used -= dt;
	const far = pointer ? Math.hypot(pointer.x - x, pointer.z - z) : Infinity;
	const near = may && heed.used <= 0 && far < size * 0.5 + NEAR + (heed.near > NOTICED ? FORGOTTEN : 0);
	heed.near = near ? heed.near + dt : 0;
	const minds = heed.near > NOTICED;
	if (minds && (heed.left -= dt) < 0) [heed.used, heed.left] = [between(...USED), between(...MINDS)];
	heed.much += ((minds ? 1 : 0) - heed.much) * (1 - Math.exp(-dt * (minds ? 6 : may ? 2.2 : 12)));
	if (heed.much < 1e-3) heed.much = 0;
	if (!pointer || !minds) return;
	const way = Math.max(-TURNS, Math.min(TURNS, turned(heading, Math.atan2(pointer.x - x, pointer.z - z))));
	const most = QUICK * dt;
	heed.way += Math.max(-most, Math.min(most, (way - heed.way) * (1 - Math.exp(-dt * 9))));
};
