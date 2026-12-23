import gsap from 'gsap';
import { atom } from 'nanostores';

import { reducedMotion } from '#utils/device.ts';
import { smoothstep } from '#utils/math.ts';

/**
 * An eclipse, in the pond's water (the garden shows no sky to see it in), for who presses the day's button again and again : by day the moon passes before the sun, by
 * night the earth's shadow over the moon. The pond and the sound read it as they go (as `sky`)
 */
export const eclipse = {
	on: false,
	/** The moon's, by night ; the sun's, by day */
	moon: false,
	/** How far what hides it is from its middle : -1 about to touch it, 0 right over it, 1 gone past */
	at: -1,
	/** How much of the light it takes (0..1) */
	dark: 0,
	/** The sun's disc coming to be seen in the water, and going : it is not, but then (0..1) */
	seen: 0
};

/** One is on : the day's button shows the night until it is over, and turns nothing */
export const $eclipsed = atom(false);

/**
 * The button pressed this many times from the day, or from the night : the last of them always leaves it on the night.
 * Never longer than this between two (ms)
 */
const PRESSES = { day: 9, night: 10 } as const;
const WITHIN = 700;
/** The day (or the night) back as it was before the presses ; then how long it comes, stays, goes (s) */
const DELAY = 0.7;
const COMES = 9;
const STAYS = 6.5;
/** Its disc comes, goes, over this long (s) : before anything bites into it, after nothing does */
const RISES = 2.4;
/** Still right over it, this near its middle : it hardly moves there */
const OVER = 0.026;
let presses = 0;
let last = -Infinity;
let before = false;
let timeline: gsap.core.Timeline | null = null;

const follow = () => {
	const away = Math.abs(eclipse.at);
	// (the light goes down with the sun, never all at once ; the moon, reddened well before the shadow's middle)
	eclipse.dark = 1 - (eclipse.moon ? smoothstep(0.16, 0.8, away) : smoothstep(0, 0.88, away));
};
const over = () => {
	timeline = null;
	Object.assign(eclipse, { on: false, at: -1, dark: 0, seen: 0 });
	$eclipsed.set(false);
};

const begin = (moon: boolean) => {
	timeline?.kill();
	Object.assign(eclipse, { on: true, moon, at: -1, dark: 0, seen: 0 });
	$eclipsed.set(true);
	const pace = reducedMotion() ? 1.4 : 1;
	timeline = gsap
		.timeline({ delay: DELAY, onUpdate: follow, onComplete: over })
		.to(eclipse, { seen: 1, duration: RISES, ease: 'sine.inOut' })
		.to(eclipse, { at: -OVER, duration: COMES * pace, ease: 'sine.inOut' }, RISES * 0.4)
		.to(eclipse, { at: OVER, duration: STAYS, ease: 'none' })
		.to(eclipse, { at: 1, duration: COMES * pace, ease: 'sine.inOut' })
		.to(eclipse, { seen: 0, duration: RISES, ease: 'sine.inOut' }, `-=${RISES * 0.55}`);
};

/** The pond left : over at once */
export const endEclipse = () => {
	timeline?.kill();
	presses = 0;
	over();
};

/** The day's button pressed, `dusk` as it was : what it is to be instead, if that press is not to turn it (else null) */
export const pressSky = (dusk: boolean): boolean | null => {
	if (eclipse.on) return dusk;
	const now = performance.now();
	if (now - last > WITHIN) {
		presses = 0;
		before = dusk;
	}
	last = now;
	if (++presses < (before ? PRESSES.night : PRESSES.day)) return null;
	presses = 0;
	begin(before);
	return before;
};
