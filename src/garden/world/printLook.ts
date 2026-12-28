import { MathUtils, type Matrix4, type Vector2, Vector3, type Vector4 } from 'three/webgpu';

import { LOOK_GRID, type Look } from '../../utils/flight';
import { FIREFLY, FIREFLY_LIGHT } from '../dusk';
import { noiseReader, u } from '../shared';
import type { Paper } from './paperMaterial';

/** The window reflected in a print's gloss, and the streak of light beside it (`paperMaterial`) */
const WINDOW = new Vector3(-0.45, 0.75, 0.45).normalize();
const STREAK = new Vector3(0.5, 0.62, 0.6).normalize();
/** The instant film : its warm cast, its lifted blacks */
const FILM = [1, 0.985, 0.95];
const BLACKS = [0.004, 0.0035, 0.004];
/** The gloss of the photo, of the white frame around it, on a sheet held up to the eye */
const GLOSS = { photo: 0.03, frame: 0.02 };
const PAPER = [0.962, 0.95, 0.918];
/** Winter's rime (`paperMaterial`) : its white, how much of it covers the sheet at its very edge */
const RIME = [0.88, 0.92, 0.965];
const RIMED = 0.62 * 0.89;
/** The shadow of the frame along the top of the photo set in it : how dark (wider here than there, the grid coarser) */
const RECESS = 0.16;
const BY_DAY = [1.02, 1.0, 0.97];
const BY_NIGHT = [0.5, 0.56, 0.72];
const BY_LAMP = [1.03, 0.96, 0.86];

const _world = new Vector3();
const _normal = new Vector3();
const _eye = new Vector3();
const _reflected = new Vector3();
const _screen = new Vector3();

const { lerp, smoothstep } = MathUtils;

/** The fireflies' light at a point of the lawn (`glowsOf`) : how much of `FIREFLY_LIGHT` */
const glowAt = (at: Vector3, lights: readonly Vector4[]) => {
	let total = 0;
	for (const light of lights) {
		if (light.w <= 0) continue;
		const squared = (at.x - light.x) ** 2 + (at.y - light.y) ** 2 + (at.z - light.z) ** 2;
		total += (light.w * FIREFLY.strength * (1 - smoothstep(squared, 0.4, 2.2))) / (squared * 4 + 1);
	}
	return total / Math.hypot(total / (FIREFLY.strength * 1.1), 1);
};
/** Their halos at a point of the screen (uv : `Post`) : how much of `FIREFLY.halo` */
const haloAt = (x: number, y: number, aspect: number, halos: readonly Vector4[]) => {
	let total = 0;
	for (const { x: atX, y: atY, z: radius, w } of halos)
		if (w > 0)
			total += w * Math.exp(-(((x - atX) * aspect) ** 2 + (y - atY) ** 2) / Math.max(radius * radius, 1e-6));
	return total / Math.hypot(total, 1);
};
let noiseAt: ReturnType<typeof noiseReader> | undefined;
const encode = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

/**
 * How a sheet held up in front shows its photo, point by point : `paperMaterial`'s light and `Post`'s vignette worked
 * out here, for the picture flying off it or onto it to wear. Taken as even all over, the window in its gloss made the
 * picture too pale or too dark by as much as a third of its blacks, and its light leapt as one gave way to the other
 */
export function printLook(
	sheet: { matrix: Matrix4; size: Vector2; paper: Paper['uniforms'] },
	view: {
		eye: Vector3;
		toScreen: Matrix4;
		aspect: number;
		vignette: number;
		lamp: { x: number; z: number };
		/** Their lights on the lawn, their halos on screen (none, a print flown back to : it has neither their light nor rime) */
		fireflies: { lights: readonly Vector4[]; halos: readonly Vector4[] } | null;
	}
): Look {
	const { size, paper } = sheet;
	const [x0, y0, x1, y1] = paper.photoRect.value.toArray();
	const dusk = u.dusk.value;

	/** The light on the sheet at (x, y) of it (its uv) : what its colour is multiplied by, what is added to it */
	const lightAt = (x: number, y: number, on: keyof typeof GLOSS) => {
		const gloss = GLOSS[on];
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
		_reflected
			.copy(_normal)
			.multiplyScalar(2 * facing)
			.sub(_eye);
		const shine =
			(smoothstep(_reflected.dot(WINDOW), 0.86, 0.98) + smoothstep(_reflected.dot(STREAK), 0.9, 0.995) * 0.6) *
				gloss +
			(1 - MathUtils.clamp(facing, 0, 1)) ** 4 * 0.25 * gloss * 2;

		const pool = Math.exp(-((_world.x - view.lamp.x) ** 2 + (_world.z - view.lamp.z) ** 2) / 5.5);
		const sun = MathUtils.clamp(_normal.dot(u.sunDirection.value) * 0.5 + 0.5, 0, 1);
		const brightness = lerp(0.86, 1.03, sun) + paper.lift.value * 0.03;
		_screen.copy(_world).applyMatrix4(view.toScreen);
		const fromMiddle = Math.hypot(_screen.x * 0.5 * view.aspect * 0.85, _screen.y * 0.5 * 0.85);
		const shade = 1 - smoothstep(fromMiddle, 0.25, 0.95) * view.vignette;
		const day = BY_DAY.map((value, i) => lerp(value, lerp(BY_NIGHT[i], BY_LAMP[i], pool), dusk) * shade);
		const { fireflies } = view;
		const glow = fireflies ? glowAt(_world, fireflies.lights) * shade : 0;
		// (it lights the photo's own colours, it lies over the white of the frame)
		const [through, over] = on === 'photo' ? [glow * FIREFLY.onPhoto, 0] : [0, glow * FIREFLY.onSheet];
		const halo = fireflies
			? haloAt(_screen.x * 0.5 + 0.5, 0.5 - _screen.y * 0.5, view.aspect, fireflies.halos) * FIREFLY.haze * shade
			: 0;
		return {
			gain: day.map((value, i) => value * brightness + FIREFLY_LIGHT[i] * through),
			lift: day.map((value, i) => value * shine + FIREFLY_LIGHT[i] * over + FIREFLY.halo[i] * halo)
		};
	};

	/** How much of the rime covers the sheet at (x, y) of it */
	const rimeAt = (x: number, y: number) => {
		const frost = paper.frost.value;
		if (frost < 1e-3 || !view.fireflies) return 0;
		// (read once, null if it can't be)
		if (noiseAt === undefined) noiseAt = noiseReader();
		const seed = paper.seed.value * 1.3;
		const uneven = noiseAt?.(x * size.x * 1.9 + seed, y * size.y * 1.9 + seed, 1) ?? 0.5;
		const border = Math.min(Math.min(x, 1 - x) * size.x, Math.min(y, 1 - y) * size.y);
		const reach = frost * Math.min(size.x, size.y) * lerp(0.085, 0.14, uneven);
		return MathUtils.clamp(1 - border / reach, 0, 1) ** 1.8 * RIMED;
	};

	const gain = new Float32Array(LOOK_GRID * LOOK_GRID * 3);
	const lift = new Float32Array(LOOK_GRID * LOOK_GRID * 3);
	for (let row = 0; row < LOOK_GRID; row++)
		for (let column = 0; column < LOOK_GRID; column++) {
			const [x, y] = [column / (LOOK_GRID - 1), 1 - row / (LOOK_GRID - 1)];
			const [across, up] = [lerp(x0, x1, x), lerp(y0, y1, y)];
			const light = lightAt(across, up, 'photo');
			const corner = 1 - smoothstep(Math.hypot(x - 0.5, y - 0.5) * 1.35, 0.5, 0.95) * 0.12;
			const rime = rimeAt(across, up);
			const clear = corner * (row ? 1 : 1 - RECESS) * (1 - rime);
			for (let i = 0; i < 3; i++) {
				const at = (row * LOOK_GRID + column) * 3 + i;
				gain[at] = FILM[i] * clear * light.gain[i];
				lift[at] = (BLACKS[i] * clear + RIME[i] * rime) * light.gain[i] + light.lift[i];
			}
		}
	// (its white frame, as its chin shows it)
	const chin = lightAt(0.5, y0 / 2, 'frame');
	const rimed = rimeAt(0.5, y0 / 2);
	const frame = PAPER.map((value, i) =>
		Math.round(encode(Math.min(1, lerp(value * 0.996, RIME[i], rimed) * chin.gain[i] + chin.lift[i])) * 255)
	) as [number, number, number];
	return { gain, lift, frame };
}
