import { MathUtils, type Matrix4, type Vector2, Vector3 } from 'three/webgpu';

import { LOOK_GRID, type Look } from '../../utils/flight';
import { u } from '../shared';
import type { PaperMaterial } from './paperMaterial';

/** The window reflected in a print's gloss, and the streak of light beside it (`paperMaterial`) */
const WINDOW = new Vector3(-0.45, 0.75, 0.45).normalize();
const STREAK = new Vector3(0.5, 0.62, 0.6).normalize();
/** The instant film : its warm cast, its lifted blacks */
const FILM = [1, 0.985, 0.95];
const BLACKS = [0.004, 0.0035, 0.004];
/** The gloss of the photo, of the white frame around it, on a sheet held up to the eye */
const GLOSS = { photo: 0.03, frame: 0.02 };
const PAPER = [0.962, 0.95, 0.918];
const BY_DAY = [1.02, 1.0, 0.97];
const BY_NIGHT = [0.5, 0.56, 0.72];
const BY_LAMP = [1.03, 0.96, 0.86];

const _world = new Vector3();
const _normal = new Vector3();
const _eye = new Vector3();
const _reflected = new Vector3();
const _screen = new Vector3();

const { lerp, smoothstep } = MathUtils;
const encode = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

/**
 * How a sheet held up in front shows its photo, point by point : `paperMaterial`'s light and `Post`'s vignette worked
 * out here, for the picture flying off it or onto it to wear. Taken as even all over, the window in its gloss made the
 * picture too pale or too dark by as much as a third of its blacks, and its light leapt as one gave way to the other
 */
export function printLook(
	sheet: { matrix: Matrix4; size: Vector2; paper: PaperMaterial['uniforms'] },
	view: { eye: Vector3; toScreen: Matrix4; aspect: number; vignette: number; lamp: { x: number; z: number } }
): Look {
	const { size, paper } = sheet;
	const [x0, y0, x1, y1] = paper.photoRect.value.toArray();
	const dusk = u.dusk.value;

	/** The light on the sheet at (x, y) of it (its uv) : what its colour is multiplied by, what is added to it */
	const lightAt = (x: number, y: number, gloss: number) => {
		const [nx, ny] = [(x - 0.5) * 2, (y - 0.5) * 2];
		const curl = paper.curl.value;
		const bow = paper.bow.value;
		_world
			.set((x - 0.5) * size.x, (y - 0.5) * size.y, curl * 0.045 * (ny * ny - 0.33) + bow * 0.03 * nx * nx)
			.applyMatrix4(sheet.matrix);
		_normal
			.set((-bow * 0.06 * nx) / (size.x * 0.5), (-curl * 0.09 * ny) / (size.y * 0.5), 1)
			.transformDirection(sheet.matrix);
		_eye.subVectors(view.eye, _world).normalize();
		const facing = _normal.dot(_eye);
		_reflected.copy(_normal).multiplyScalar(2 * facing).sub(_eye);
		const shine =
			(smoothstep(_reflected.dot(WINDOW), 0.86, 0.98) + smoothstep(_reflected.dot(STREAK), 0.9, 0.995) * 0.6) * gloss +
			(1 - MathUtils.clamp(facing, 0, 1)) ** 4 * 0.25 * gloss * 2;

		const pool = Math.exp(-((_world.x - view.lamp.x) ** 2 + (_world.z - view.lamp.z) ** 2) / 5.5);
		const sun = MathUtils.clamp(_normal.dot(u.sunDirection.value) * 0.5 + 0.5, 0, 1);
		const brightness = lerp(0.86, 1.03, sun) + paper.lift.value * 0.03;
		_screen.copy(_world).applyMatrix4(view.toScreen);
		const fromMiddle = Math.hypot(_screen.x * 0.5 * view.aspect * 0.85, _screen.y * 0.5 * 0.85);
		const shade = 1 - smoothstep(fromMiddle, 0.25, 0.95) * view.vignette;
		const day = BY_DAY.map((value, i) => lerp(value, lerp(BY_NIGHT[i], BY_LAMP[i], pool), dusk) * shade);
		return { gain: day.map((value) => value * brightness), lift: day.map((value) => value * shine) };
	};

	const gain = new Float32Array(LOOK_GRID * LOOK_GRID * 3);
	const lift = new Float32Array(LOOK_GRID * LOOK_GRID * 3);
	for (let row = 0; row < LOOK_GRID; row++)
		for (let column = 0; column < LOOK_GRID; column++) {
			const [x, y] = [column / (LOOK_GRID - 1), 1 - row / (LOOK_GRID - 1)];
			const light = lightAt(lerp(x0, x1, x), lerp(y0, y1, y), GLOSS.photo);
			const corner = 1 - smoothstep(Math.hypot(x - 0.5, y - 0.5) * 1.35, 0.5, 0.95) * 0.12;
			for (let i = 0; i < 3; i++) {
				const at = (row * LOOK_GRID + column) * 3 + i;
				gain[at] = FILM[i] * corner * light.gain[i];
				lift[at] = BLACKS[i] * corner * light.gain[i] + light.lift[i];
			}
		}
	// (its white frame, as its chin shows it)
	const chin = lightAt(0.5, y0 / 2, GLOSS.frame);
	const frame = PAPER.map((value, i) =>
		Math.round(encode(Math.min(1, value * 0.996 * chin.gain[i] + chin.lift[i])) * 255)
	) as [number, number, number];
	return { gain, lift, frame };
}
