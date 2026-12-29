import type { Beast, Section, Tint } from './Beast';

/** What the animals wear at Christmas : each on bones of its own, shrunk to nothing the rest of the year */

type Point = [number, number, number];
export type Hat = [hat: number, tip: number];
export type HatLook = { at: Point; r: number; high: number; lean: number; falls: number; mark?: { cloth: number; wool: number }; locks?: number };

const RED = [0.3, 0.008, 0.012];
const CREAM = [0.8, 0.77, 0.7];

/** A soft, uneven swell : wool, fur */
const lumps = (t: number, a: number, own: number) =>
	Math.sin(a * 9 + own + Math.sin(t * 17 + own) * 1.4) * 0.5 + Math.sin(t * 31 + a * 4 + own * 2) * 0.3 + Math.sin(a * 17 - t * 23) * 0.2;

/**
 * A red hat, its brim round `at` (its half width `r`), its cone `high`, bent over to its white bobble. Made lying along z :
 * `lean`, how far it is tipped forward once stood up ; `falls`, which way its tip falls (rad, round the hat). `mark`, what
 * its red and its white are to the skin of the one who wears it ; `locks`, how many go round its wool, under a coat of shells.
 * Its bones : the hat's, its tip's
 */
export const modelHat = (
	body: Beast,
	parent: number,
	{ at, r, high, lean, falls, mark = { cloth: 0, wool: 0 }, locks = 1 }: HatLook
): Hat => {
	const hat = body.joint(parent, at);
	// (its way : up, then over)
	const steps = 14;
	const way: Point[] = [[at[0], at[1], at[2]]];
	for (let i = 1; i <= steps; i++) {
		const turn = 2.15 * ((i - 0.5) / steps) ** 1.5;
		const [x, y, z] = way[i - 1];
		way.push([x + (Math.sin(turn) * high) / steps, y, z + (Math.cos(turn) * high) / steps]);
	}
	const tip = body.joint(hat, way[6]);
	const cone = way.map((point, i): Section => {
		const k = i / steps;
		const wide = r * (1.02 - 0.84 * k ** 0.86);
		return { at: point, wide, up: wide, bone: hat + Math.max(0, Math.min(1, (k - 0.3) / 0.3)) };
	});
	/** Where it creases, as it bends over */
	const crease = (t: number, a: number) => Math.sin(t * 27 + Math.cos(a) * 2.2) * Math.sin(Math.min(1, t * 1.6) * Math.PI) * (0.55 + 0.45 * Math.cos(a - Math.PI));
	body.loft(
		cone,
		46,
		34,
		(t, a) => {
			const lit = 1 + crease(t, a) * 0.42 + Math.sin(a * 3 + t * 9) * 0.05;
			return [RED[0] * lit, RED[1] * lit, RED[2] * lit, mark.cloth];
		},
		(t, a) => 1 + crease(t, a) * 0.085
	);
	const wool = (t: number, a: number, own: number): Tint => {
		const lit = 0.9 + lumps(t, a, own) * 0.13;
		return [CREAM[0] * lit, CREAM[1] * lit, CREAM[2] * lit, mark.wool];
	};
	/** Round, turned about z : its tube `thick` from `out` */
	const turned = (centre: Point, out: number, thick: number, own: number, bone: number, bumps: number) =>
		body.loft(
			Array.from({ length: 11 }, (_, i): Section => {
				const turn = (i / 10 - 0.5) * Math.PI;
				const wide = Math.max(0.0006, out + Math.cos(turn) * thick);
				return { at: [centre[0], centre[1], centre[2] + Math.sin(turn) * thick], wide, up: wide, bone };
			}),
			22,
			54,
			(t, a) => wool(t, a, own),
			(t, a) => 1 + lumps(t, a, own) * bumps,
			locks
		);
	turned(at, r * 0.97, r * 0.24, 1.3, hat, 0.028);
	turned(way[steps], 0, r * 0.36, 4.1, tip, 0.09);
	body.joints[hat].turn.set(-Math.PI / 2 + lean, 0, falls);
	return [hat, tip];
};

/** Worn or not (`on`, 0..1), its tip nodding and swaying a little (rad) */
export const wearHat = ({ joints }: Beast, [hat, tip]: Hat, on: number, nod: number, sway: number) => {
	joints[hat].scale.setScalar(Math.max(1e-4, on));
	joints[tip].turn.set(nod, sway, 0);
};

/** Each duckling's own */
const WOOLS = [
	[0.5, 0.022, 0.025],
	[0.03, 0.17, 0.09],
	[0.05, 0.115, 0.23],
	[0.72, 0.3, 0.035],
	[0.27, 0.05, 0.2]
] as const;

/**
 * A knitted scarf wound round a neck (`at` its middle, `r` how wide, `tilt` how far the neck leans forward), its two ends
 * lying back over its shoulders (`back` : how high these stand). Its bones : the ring's, the ends'
 */
export const modelScarf = (
	body: Beast,
	neck: number,
	root: number,
	{ at, r, tilt, back, which }: { at: Point; r: number; tilt: number; back: number; which: number }
): number[] => {
	const wool = WOOLS[which % WOOLS.length];
	const ring = body.joint(neck, at);
	const ends = body.joint(root, [0, back, at[2] - r]);
	const knit = (k: number, stitch: number, striped: boolean): Tint => {
		const own = striped ? CREAM : wool;
		const lit = 0.86 + Math.sin(k) * 0.2 + Math.sin(stitch) * 0.09;
		return [own[0] * lit, own[1] * lit, own[2] * lit, 0];
	};
	const [c, s] = [Math.cos(tilt), Math.sin(tilt)];
	const round = (k: number, out: number, up: number): Point => {
		const [x, y] = [Math.cos(k * Math.PI * 2) * out, Math.sin(k * Math.PI * 2) * out];
		return [at[0] + x, at[1] - y * s + up * c, at[2] + y * c + up * s];
	};
	// (two turns of it, one over the other)
	for (const [up, out, own] of [
		[-0.02, 1.06, 0],
		[0.02, 0.98, 2]
	])
		body.loft(
			Array.from({ length: 33 }, (_, i): Section => ({ at: round(i / 32, r * out * (1 + 0.03 * Math.sin((i / 32) * Math.PI * 4 + own)), up), wide: 0.032, up: 0.025, bone: ring })),
			132,
			12,
			(t, a) => knit(t * Math.PI * 2 * 30, a * 4, false),
			(t) => 1 + 0.07 * Math.sin(t * Math.PI * 2 * 30)
		);
	for (const [side, long] of [
		[1, 0.2],
		[-1, 0.14]
	]) {
		const along = (k: number): Point => [
			side * (0.03 + k * 0.05 + Math.sin(k * 4) * 0.006),
			at[1] + 0.05 + (back - at[1] - 0.05) * Math.min(1, k * 2.4) + Math.sin(k * 7 + side) * 0.004,
			at[2] - r * 0.9 - k * long
		];
		body.loft(
			Array.from({ length: 9 }, (_, i): Section => ({ at: along(i / 8), wide: 0.034, up: 0.011, bone: ends })),
			54,
			12,
			(t, a) => knit(t * long * 620, a * 5, (t > 0.6 && t < 0.7) || (t > 0.79 && t < 0.89)),
			(t) => 1 + 0.05 * Math.sin(t * long * 620)
		);
		// (its fringe)
		const [x, y, z] = along(1);
		for (let i = -3; i <= 3; i++)
			body.hair([x + i * 0.0092, y + 0.001, z + 0.004], [x + i * 0.0114, y - 0.004, z - 0.034 - (i % 2) * 0.004], 0.0042, ends, [wool[0], wool[1], wool[2], 0]);
	}
	return [ring, ends];
};
