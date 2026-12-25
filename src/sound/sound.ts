import { onceQuiet } from '#utils/stillness.ts';

import { $garden } from '#stores/garden.ts';
import { $global } from '#stores/global.ts';

import type { Soundscape } from './Soundscape';
import { type Cue, setPlayer } from './cues';

/** (short : nothing in it goes on, and the gesture that lets it play is to be heard) */
const FADE_IN = 0.12;
const FADE_OUT = 0.5;
/** Between two moves of the wind and the water (ms) */
const EVERY = 120;
/** A click further than this from where it was pressed is a drag (px) */
const DRAGGED = 6;
const PRESSED = 'a[href], button, summary, [role="button"]';
/** What a button says of itself : another one once it is pressed, it did something */
const STATES = ['aria-expanded', 'aria-pressed', 'aria-current', 'aria-label'];
/** The time a button's new state takes to show (ms) */
const SETTLED = 40;
/** The least time between two sounds of the interface, whatever is clicked, and between two of the same link (ms) */
const APART = 120;
const SAME_LINK = 1500;
/** The lawn clicked again and again, nothing moved there : heard once in a while (ms) */
const GROUND: Partial<Record<Cue, number>> = { grass: 350, snow: 350 };

let context: AudioContext | null = null;
let scape: Soundscape | null = null;
let making: Promise<void> | null = null;
let ticking: ReturnType<typeof setInterval> | undefined;
let resting: ReturnType<typeof setTimeout> | undefined;
/** Another tab, another window, the desktop : nothing is heard */
let away = false;
/** What happened as the sound was starting, on the very gesture that let it : heard as soon as it can be (ms) */
const LATE = 600;
let missed: { name: Cue; x?: number; at: number } | null = null;

/** What is on screen : the garden once it has opened, the pond, or neither (the plain pages : what is done there alone) */
const setTheScene = () => {
	const { pond, visible, backdrop, meadow, opened, season, dusk } = $garden.get();
	const lawn = opened && (visible || backdrop || meadow);
	const place = !$global.get().isSiteLoaded ? null : pond ? 'pond' : lawn ? 'garden' : null;
	scape?.setScene({ place, season, night: dusk, veiled: backdrop });
};

const rest = () => {
	if (!context) return;
	clearInterval(ticking);
	ticking = undefined;
	clearTimeout(resting);
	scape?.fade(0, FADE_OUT);
	setPlayer(null);
	// (nothing left running, once unheard)
	resting = setTimeout(() => void context?.suspend(), FADE_OUT * 1000 * 1.6);
};

const lastPlayed = new Map<Cue, number>();
const answer = (name: Cue, x?: number) => {
	const now = performance.now();
	if (now - (lastPlayed.get(name) ?? -Infinity) < (GROUND[name] ?? 0)) return;
	lastPlayed.set(name, now);
	scape?.play(name, x === undefined ? 0 : (x / innerWidth) * 2 - 1);
};

/** How long after the loader it is made ready (ms) : its first page has come in */
const ONCE_IN = 4500;
/** A gesture let it play once */
let asked = false;
const open = () => {
	if (context) return context;
	// (on an iPhone : under the visitor's own music, never instead of it, and silent as the phone is)
	const { audioSession } = navigator as Navigator & { audioSession?: { type: string } };
	if (audioSession) audioSession.type = 'ambient';
	return (context = new AudioContext({ latencyHint: 'interactive' }));
};
/** Between two parts of it made : a frame of the page goes by, unless a gesture is waiting to be heard */
const giveWay = () => (asked ? undefined : new Promise<void>((resolve) => setTimeout(resolve, 32)));
const make = () =>
	(making ??= import('./Soundscape').then(async ({ Soundscape, makeMaterial }) => {
		const context = open();
		await giveWay();
		scape = new Soundscape(context, await makeMaterial(context, giveWay));
	}));

/** Plays, from a gesture (browsers allow no sound before one ; Safari, only what is asked for in the gesture itself) */
const play = () => {
	if (away || document.hidden) return;
	clearTimeout(resting);
	asked = true;
	const resumed = open().resume();
	if (!ticking) setPlayer((name, x) => (missed = { name, x, at: performance.now() }));
	void Promise.all([resumed, make()])
		.then(() => {
			if (!scape || away || document.hidden || ticking) return;
			clearTimeout(resting);
			setTheScene();
			scape.fade(1, FADE_IN);
			let last = performance.now();
			ticking = setInterval(() => {
				const now = performance.now();
				scape?.tick(Math.min(1, (now - last) / 1000));
				last = now;
			}, EVERY);
			setPlayer(answer);
			if (missed && last - missed.at < LATE) answer(missed.name, missed.x);
			missed = null;
		})
		.catch((error) => {
			making = null;
			console.error('[Sound] It could not start', error);
		});
};

/** Where the last click was (CSS px) ; none, from the keyboard */
let clickedAt: number | undefined;
let lastAt = -Infinity;
/** The interface's : one for what was done, however many things it moved */
const tell = (name: Cue) => {
	const now = performance.now();
	if (now - lastAt < APART) return;
	lastAt = now;
	if (ticking) answer(name, clickedAt);
	else missed = { name, x: clickedAt, at: now };
};

/** What is done on the interface is heard, never the click itself : one that does nothing is silent */
const listenToTheInterface = () => {
	let from = { x: 0, y: 0 };
	document.addEventListener('pointerdown', ({ clientX, clientY }) => (from = { x: clientX, y: clientY }), {
		capture: true,
		passive: true
	});

	// The menu, the contact, one of its forms
	$global.listen((now, was) => {
		const opened = (['isMenuToggled', 'isContactToggled'] as const).filter((panel) => now[panel] !== was?.[panel]);
		if (opened.length) tell(opened.some((panel) => now[panel]) ? 'on' : 'off');
		else if (now.isContactFormActive && !was?.isContactFormActive) tell('tap');
	});
	// A project picked in the index
	$garden.listen(({ target }, was) => void (target !== null && target !== was?.target && tell('tap')));

	// A field's choice
	document.addEventListener(
		'change',
		({ target }) => void (target instanceof HTMLInputElement && /radio|checkbox/.test(target.type) && tell('tap')),
		{ capture: true, passive: true }
	);

	let lastLink = { href: '', at: -Infinity };
	document.addEventListener(
		'click',
		(event) => {
			// (from the keyboard, a click has no place)
			const placed = event.detail > 0;
			clickedAt = placed ? event.clientX : undefined;
			const pressed = event.target instanceof Element ? event.target.closest(PRESSED) : null;
			if (!pressed || pressed.matches(':disabled, [aria-disabled="true"]')) return;
			if (placed && Math.hypot(event.clientX - from.x, event.clientY - from.y) > DRAGGED) return;

			if (pressed instanceof HTMLAnchorElement) {
				const { href } = pressed;
				// (to the page already there : it leads nowhere)
				if (href === location.href || href === location.href.replace(/\/$/, '')) return;
				if (href === lastLink.href && event.timeStamp - lastLink.at < SAME_LINK) return;
				lastLink = { href, at: event.timeStamp };
				return tell('link');
			}
			const state = () => STATES.map((name) => pressed.getAttribute(name)).join('|');
			const before = state();
			setTimeout(() => {
				if (state() === before) return;
				const opened = pressed.getAttribute('aria-expanded') ?? pressed.getAttribute('aria-pressed');
				tell(opened === null ? 'tap' : opened === 'true' ? 'on' : 'off');
			}, SETTLED);
		},
		{ capture: true, passive: true }
	);
};

/**
 * Once a visit. No button : the site is heard from the visitor's first gesture on, very low, and only as long as they are
 * there. Another tab, another window over it : it falls silent, and comes back with them
 */
export const startSound = () => {
	if (!('AudioContext' in window)) return;
	$garden.listen(setTheScene);
	$global.listen(setTheScene);
	listenToTheInterface();
	// (there before the first gesture, silent : it answers that one too, and made only then it held the page for a tenth of
	// a second, right on the visitor's first click)
	// (a while after the loader has gone : that same tenth of a second would be seen on the first page coming in)
	const unwait = $global.subscribe(({ isSiteLoaded }) => {
		if (!isSiteLoaded) return;
		queueMicrotask(() => unwait());
		setTimeout(() => onceQuiet(() => void make().catch(() => (making = null)), 4000), ONCE_IN);
	});

	const leave = () => {
		away = true;
		rest();
	};
	const comeBack = () => {
		if (document.hidden) return;
		away = false;
		// (not before a first gesture)
		if (asked) play();
	};
	document.addEventListener('visibilitychange', () => (document.hidden ? leave() : comeBack()));
	addEventListener('pagehide', leave);
	addEventListener('pageshow', comeBack);
	addEventListener('focus', comeBack);
	// (a frame in the page taking the focus is no leaving : the page has it still)
	addEventListener('blur', () => setTimeout(() => !document.hasFocus() && leave()));

	// (a page opened from another of the site : some browsers let it be heard at once)
	if (navigator.userActivation?.hasBeenActive) play();

	// The first gesture, or one after the system took the sound (a call, on a phone)
	const wake = () => {
		away = false;
		if (context?.state !== 'running' || !ticking) play();
	};
	for (const gesture of ['pointerdown', 'click', 'keydown', 'touchend'])
		document.addEventListener(gesture, wake, { capture: true, passive: true });
};
