import { between } from '#utils/math.ts';

import type { Flora } from '../Flora';
import type { Ripples } from '../Ripples';
import { depthAt } from '../field';

import type { Crumb } from './Crumbs';
import type { Shades } from './Shades';
import type { PondView } from './view';

/** What frightens the creatures off : where, how far it is felt (m) ; the pointer, a drop, a hunter passing */
export type Fear = { x: number; z: number; reach: number; from: 'pointer' | 'hunter' | 'otter' };

/** What each creature is told, every frame */
export type Surroundings = {
	view: PondView;
	ripples: Ripples;
	shades: Shades;
	flora: Flora;
	fears: Fear[];
	/** Where each one is and where it is off to (a shoal as one) : they share the pond out */
	company: { who: object; x: number; z: number }[];
	/** Where the pointer lies on the water, if it does */
	pointer: { x: number; z: number } | null;
	/** The crumbs afloat */
	crumbs: Crumb[];
	/** The water turning on itself, here and there : where, which way (1, -1), how strong (0..1) */
	whirls: readonly { x: number; z: number; way: number; power: number }[];
	threshold: number;
	time: number;
};

/** Company farther than this is no company (m) */
const APART = 1.1;
/**
 * Of a few places, the one farthest from all the others (but `who`), rather not on the page's title. `worth` : what a
 * place is worth for itself (m)
 */
export const apart = ({ view, company }: Surroundings, who: object, place: () => [number, number], worth: (x: number, z: number) => number = () => 0) => {
	let best: [number, number] = [view.x, view.z];
	let most = -Infinity;
	for (let i = 0; i < 12; i++) {
		const [x, z] = place();
		let room = APART;
		for (const other of company) if (other.who !== who) room = Math.min(room, Math.hypot(x - other.x, z - other.z));
		const score = room + worth(x, z) - (view.onTitle(x, z) ? 0.2 : 0);
		if (score > most) [best, most] = [[x, z], score];
	}
	return best;
};
/** Past the edges, on the side `angle` points to or near it, away from the others */
export const backIn = (around: Surroundings, who: object, angle: number, margin: number) => apart(around, who, () => around.view.beyond(angle + between(-1.3, 1.3), margin));

export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** The water turning on itself : how fast it carries what is `far` from its middle (m/s), fastest a hand's breadth out, still at its heart */
export const whirlPace = (far: number, power: number) => (0.08 * power * far) / (far * far + 0.01);

/** The way to the deeper water ahead of (x, z), without turning back on its `heading` */
export const deepWay = (x: number, z: number, heading: number) => {
	let best = heading;
	let most = -Infinity;
	for (let i = -4; i <= 4; i++) {
		const turn = i * 0.3;
		const depth = depthAt(x + Math.sin(heading + turn) * 0.45, z + Math.cos(heading + turn) * 0.45) - Math.abs(turn) * 0.05;
		if (depth > most) [best, most] = [heading + turn, depth];
	}
	return best;
};

/** Down out of sight : the pace it eases to (m/s), and how deep the water hides it whole (m) */
export const DIVE = { pace: 0.42, gone: 2.5 } as const;

/** Where `t` (0..1) falls along `sections` evenly spread (a body's, from its nose to its tail) : their first number */
export const sectionAt = (sections: number[][], t: number) => {
	const x = t * (sections.length - 1);
	const k = Math.min(Math.floor(x), sections.length - 2);
	return sections[k][0] + (sections[k + 1][0] - sections[k][0]) * (x - k);
};
