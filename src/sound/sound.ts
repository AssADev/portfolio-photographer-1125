import { $garden } from '#stores/garden.ts';
import { $global } from '#stores/global.ts';
import { $sound } from '#stores/sound.ts';

import type { Soundscape } from './Soundscape';
import { setPlayer } from './cues';

/** Where the choice is kept, from a visit to the next */
const KEPT = 'sound';
const FADE_IN = 2.4;
const FADE_OUT = 0.6;
/** Between two moves of the wind and the water (ms) */
const EVERY = 120;
/** A click further than this from where it was pressed is a drag (px) */
const DRAGGED = 6;
const PRESSED = 'a[href], button, summary, label, [role="button"]';

let context: AudioContext | null = null;
let scape: Soundscape | null = null;
let making: Promise<void> | null = null;
let ticking: ReturnType<typeof setInterval> | undefined;
let resting: ReturnType<typeof setTimeout> | undefined;
/** When it was first let play, the choice kept from another visit (ms) */
let wokenAt = -Infinity;

const keep = (on: boolean) => {
	try {
		localStorage.setItem(KEPT, on ? 'on' : 'off');
	} catch {
		// (no storage allowed : off again at the next visit)
	}
};
const kept = () => {
	try {
		return localStorage.getItem(KEPT) === 'on';
	} catch {
		return false;
	}
};

/** What is on screen : the garden once it has opened, the pond, or neither (the plain pages : their clicks alone) */
const setTheScene = () => {
	const { pond, visible, backdrop, meadow, opened, season, dusk } = $garden.get();
	const lawn = opened && (visible || backdrop || meadow);
	const place = !$global.get().isSiteLoaded ? null : pond ? 'pond' : lawn ? 'garden' : null;
	scape?.setScene({ place, season, night: dusk, veiled: backdrop });
};

const rest = () => {
	clearInterval(ticking);
	ticking = undefined;
	clearTimeout(resting);
	scape?.fade(0, FADE_OUT);
	setPlayer(null);
	// (nothing left running, once unheard)
	resting = setTimeout(() => void context?.suspend(), FADE_OUT * 1000 * 1.6);
};

/** Plays, from a gesture (browsers allow no sound before one ; Safari, only what is asked for in the gesture itself) */
const play = () => {
	if (!$sound.get() || document.hidden) return;
	clearTimeout(resting);
	context ??= new AudioContext({ latencyHint: 'interactive' });
	const resumed = context.resume();
	making ??= import('./Soundscape').then(({ Soundscape }) => {
		scape = new Soundscape(context!);
	});
	void Promise.all([resumed, making])
		.then(() => {
			if (!scape || !$sound.get() || document.hidden || ticking) return;
			clearTimeout(resting);
			setTheScene();
			scape.fade(1, FADE_IN);
			let last = performance.now();
			ticking = setInterval(() => {
				const now = performance.now();
				scape?.tick(Math.min(1, (now - last) / 1000));
				last = now;
			}, EVERY);
			setPlayer((name, x, far) => scape?.play(name, x === undefined ? 0 : (x / innerWidth) * 2 - 1, far));
		})
		.catch((error) => {
			making = null;
			console.error('[Sound] It could not start', error);
		});
};

/** Its button */
export const toggleSound = () => {
	// (kept on from the last visit, silent until a first click : that click, on its button, is to hear it)
	if ($sound.get() && performance.now() - wokenAt < 700) return;
	const on = !$sound.get();
	$sound.set(on);
	keep(on);
	if (on) play();
	else rest();
};

/** Once a visit : the choice kept, the clicks, the scenes */
export const startSound = () => {
	if (!('AudioContext' in window)) return;
	$sound.set(kept());
	$garden.listen(setTheScene);
	$global.listen(setTheScene);
	document.addEventListener('visibilitychange', () => {
		if (!$sound.get() || !context) return;
		if (document.hidden) rest();
		else play();
	});

	// The first gesture, the sound kept on ; or one after the system took it (a call, on a phone)
	const wake = () => {
		if (!$sound.get() || context?.state === 'running') return;
		if (!context) wokenAt = performance.now();
		play();
	};
	for (const gesture of ['click', 'keydown', 'touchend'])
		document.addEventListener(gesture, wake, { capture: true, passive: true });

	let from = { x: 0, y: 0 };
	let lastAt = 0;
	document.addEventListener('pointerdown', ({ clientX, clientY }) => (from = { x: clientX, y: clientY }), {
		capture: true,
		passive: true
	});
	document.addEventListener(
		'click',
		(event) => {
			const pressed = event.target instanceof Element ? event.target.closest(PRESSED) : null;
			if (!pressed || !ticking || pressed.matches(':disabled, [aria-disabled="true"]')) return;
			// (from the keyboard, a click has no place)
			const placed = event.detail > 0;
			if (placed && Math.hypot(event.clientX - from.x, event.clientY - from.y) > DRAGGED) return;
			// (a label's click, sent on to its field : one sound)
			if (event.timeStamp - lastAt < 60) return;
			lastAt = event.timeStamp;
			const opened = pressed.getAttribute('aria-expanded') ?? pressed.getAttribute('aria-pressed');
			const name = opened ? (opened === 'true' ? 'off' : 'on') : pressed.matches('a[href]') ? 'link' : 'tap';
			scape?.play(name, placed ? (event.clientX / innerWidth) * 2 - 1 : 0);
		},
		{ capture: true, passive: true }
	);
};
