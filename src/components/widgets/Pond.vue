<script setup lang="ts">
import { useStore } from '@nanostores/vue';
import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import gsap from 'gsap';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { isOnLawn, isOnPond } from '#utils/homePath.ts';
import { onceHeadedFor } from '#utils/intent.ts';
import { clamp } from '#utils/math.ts';
import { onceQuiet, whenQuiet } from '#utils/stillness.ts';

import { $garden, $lawnCircle, type LawnCircle } from '#stores/garden.ts';
import { $global } from '#stores/global.ts';
import { $pondOpening, $pondStatus, $pondWithdraws, $waterLanding, $waterRest, $waterTitle } from '#stores/pond.ts';
import { $seamless } from '#stores/transit.ts';

import { awaitGPU, isLaboured, isShaken, isWithheld, probeGPU, recoverGPU, settleForWebGL } from '../../garden/gpu';
import { holdPaces, releasePaces } from '../../garden/paceHold';
import type { Season } from '../../garden/seasons';
import { startSky } from '../../garden/sky';
import type { Pond } from '../../pond/Pond';
import { SHORE } from '../../pond/shore';

/**
 * The pond's canvas. It lies under the page as the garden does (over it : the two kept from page to page, outside the
 * page swapped), its season and its night those of the garden, the page's scroll moving it. It runs on the pages that ask for it (`[data-pond]`, the
 * biography's, the services') and runs on from one to another. From the home, it opens from the middle as the lawn withdraws there ; back to it, it withdraws from the
 * middle as the lawn spreads there : on the lawn's own round (`$lawnCircle`), frame by frame.
 */
const canvas = useTemplateRef<HTMLCanvasElement>('canvas');
/** Another canvas each time : one drawn on by WebGPU, or whose GPU was lost, can't be drawn on by WebGL */
const canvasKey = ref(0);
/**
 * Its height, as the garden's : the screen's with Safari's bar at its smallest (`100lvh`), so the bar growing or
 * shrinking never resizes it (the scene jumped by half the difference, as a page came in)
 */
const stageHeight = () => canvas.value?.clientHeight || window.innerHeight;
startSky();
const garden = useStore($garden);
const season = ref<Season>($garden.get().season);
const night = ref($garden.get().dusk);
/**
 * `off` (not there), `arriving` (opening on the lawn's round), `shown`, `leaving` (withdrawing as the lawn
 * spreads) ; `plain` : on its own (no lawn before it), opening in its round from the middle ; `receding` : on its own too,
 * withdrawing from the middle (to a page without the lawn)
 */
const phase = ref<'off' | 'plain' | 'arriving' | 'shown' | 'leaving' | 'receding'>('off');
const visible = computed(() => phase.value !== 'off');
/** The GPU lost, the pond made again : the water's plain colour meanwhile, never the bare paper */
const recovering = ref(false);
/** The page shown is one of the pond's */
const onWater = ref(false);
const status = useStore($pondStatus);
watch(phase, (now) => $pondWithdraws.set(now === 'leaving'), { flush: 'sync' });
const turning = computed(() => phase.value === 'arriving' || phase.value === 'leaving');
let pond: Pond | null = null;
let creating: Promise<Pond | null> | null = null;
let giveUp: ReturnType<typeof setTimeout> | undefined;
/**
 * Leaving : the lawn seen spreading again from the middle, short of the screen's corners. Until then its round is the one
 * it withdrew on, still going if the page is left soon after it came : on a phone, no wider than its corners by the
 * pond's own round, the whole pond was gone at once, the bare paper in its place
 */
let spreadSeen = false;
/** Leaving : since when the lawn is seen whole, never having spread anew (it had not left yet : a page asked for in haste) */
let wholeSince = 0;
const WHOLE_LONG = 700;
/** The round's last front and when (ms) : it is drawn a little ahead, as far as it goes until the screen shows it */
let lastFront: { at: number; front: number } | null = null;

const active = () => phase.value !== 'off';

/** When the screen last changed (ms) : what follows from it may move under the eye */
let resized = -Infinity;
const RESIZING = 1000;
const onResize = () => {
	resized = performance.now();
	pond?.resize(window.innerWidth, stageHeight());
};
// (a finger draws no wake across the water, as it combs no grass in the garden : it scrolls ; only its tap answers)
const onMove = (event: PointerEvent) =>
	event.pointerType !== 'touch' && active() && pond?.pointerMove(event.clientX, event.clientY);
const onLeave = () => pond?.pointerLeave();
/**
 * Where the top of the page lies along the water (screens). From one of its pages to another, the water runs on : it
 * carries over what was scrolled of the page left (`kept`), and slides a little further as its things go up (`slid`)
 */
const along = { kept: 0, slid: 0 };
const follow = () => pond?.setScroll(along.kept + along.slid + window.scrollY / stageHeight());
/** The page's last title stays on screen as it ends : no plant over it there */
const keepClear = () => {
	const rest = $waterRest.get();
	pond?.keepClear(
		rest,
		rest ? along.kept + along.slid + rest.scroll / stageHeight() : 0,
		performance.now() - resized < RESIZING
	);
};
// (leaving, its page gone : the next one starts from its top, the water stays where it was rather than sweep back)
const onScroll = () => active() && (phase.value !== 'leaving' || wanted()) && follow();
const INTERACTIVE = 'button, a, input, textarea, select, label, [data-afloat]';
/** The last press was a finger's : it answers once it is a tap (a click), never as it starts a scroll */
let touched = false;
/** A finger held still on the water this long (ms), moving no farther than this (CSS px) : it feeds the fish */
const LONG_PRESS = 460;
const LONG_PRESS_STILL = 9;
let pressing: { timeout: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
const letGo = () => {
	if (pressing) clearTimeout(pressing.timeout);
	pressing = null;
};
const onDrag = (event: PointerEvent) => {
	if (!pressing || event.pointerType !== 'touch') return;
	if (Math.hypot(event.clientX - pressing.x, event.clientY - pressing.y) > LONG_PRESS_STILL) letGo();
};
const onDown = (event: PointerEvent) => {
	touched = event.pointerType === 'touch';
	letGo();
	if (!active()) return;
	if (event.target instanceof Element && event.target.closest(INTERACTIVE)) return;
	if (touched) {
		const { clientX: x, clientY: y } = event;
		const feed = () => {
			// (no longer a tap)
			touched = false;
			pressing = null;
			if (active()) pond?.press(x, y, true);
		};
		pressing = { timeout: setTimeout(feed, LONG_PRESS), x, y };
		return;
	}
	pond?.press(event.clientX, event.clientY);
};
const onTap = (event: MouseEvent) => {
	if (!touched || !active()) return;
	touched = false;
	if (event.target instanceof Element && event.target.closest(INTERACTIVE)) return;
	pond?.press(event.clientX, event.clientY);
	pond?.release();
};
const onUp = () => {
	letGo();
	pond?.release();
};

watch(
	() => garden.value.season,
	(next) => {
		season.value = next;
		pond?.setSeason(next);
	}
);
watch(
	() => garden.value.dusk,
	(dusk) => {
		night.value = dusk;
		pond?.setNight(dusk);
	}
);

/** Made once, the first time a page asks for it : kept afterwards, stopped while it is not there */
const ensure = (): Promise<Pond | null> =>
	(creating ??= (async () => {
		const gpu = await probeGPU();
		if (!gpu.ok && $pondStatus.get() !== 'lost') {
			if (isWithheld(gpu)) void awaitWithheld();
			else $pondStatus.set('unsupported');
		}
		if (!gpu.ok || !canvas.value) return null;
		const { Pond } = await import('../../pond/Pond');
		if (!canvas.value) return null;
		const created = await Pond.create(canvas.value, gpu, season.value, {
			reducedMotion: reducedMotion()
		}).catch((error) => {
			if (!gpu.device) throw error;
			console.error('[Pond] It could not start by WebGPU', error);
			return null;
		});
		if (!created) {
			settleForWebGL();
			canvasKey.value++;
			await nextTick();
			creating = null;
			return ensure();
		}
		if (!canvas.value) {
			created.dispose();
			return null;
		}
		pond = created;
		created.onLost = () => void comeBack(created);
		if (night.value) created.setNight(true, false);
		if (import.meta.env.DEV) (window as Window & { pond?: Pond }).pond = created;
		onResize();
		follow();
		created.write($waterTitle.get().title, $waterTitle.get().amount);
		keepClear();
		$pondStatus.set('ready');
		window.addEventListener('resize', onResize);
		window.addEventListener('pointermove', onMove, { passive: true });
		window.addEventListener('pointermove', onDrag, { passive: true });
		window.addEventListener('pointerdown', onDown);
		window.addEventListener('click', onTap);
		window.addEventListener('pointerup', onUp);
		window.addEventListener('pointercancel', onUp);
		document.documentElement.addEventListener('pointerleave', onLeave);
		return created;
	})().catch((error) => {
		console.error('[Pond] It could not start', error);
		$pondStatus.set('unsupported');
		return null;
	}));

/**
 * The GPU lost (the system restarted it) : the pond is made again on another device and opens over its plain water. Not
 * to be had for now : its pages are read over that water, until it is
 */
const comeBack = async (lost: Pond) => {
	recovering.value = active();
	canvasKey.value++;
	pond = null;
	creating = null;
	// (one scene giving way to the other : over)
	if (phase.value === 'leaving') settle('off');
	else if (phase.value === 'arriving') settle('shown');
	try {
		lost.dispose();
	} catch {
		// (its GPU is gone : nothing left to free there)
	}
	let gpu = await recoverGPU();
	if (!gpu.ok) {
		$pondStatus.set('lost');
		gpu = await awaitGPU();
		// (its pages stay on their plain water)
		if (!gpu.ok) return;
		$pondStatus.set('idle');
	}
	creating = null;
	const created = active() && wanted() ? await ensure() : null;
	if (!created || !active() || !wanted()) {
		recovering.value = false;
		// (another of its pages came meanwhile)
		return void onPage();
	}
	created.hold();
	created.start();
	created.shore(1, innerWidth / 2, stageHeight() / 2, -1);
	settle('plain');
	unfoldOnceShown(created, true);
	setTimeout(() => (recovering.value = false), OPEN_DURATION * 1000);
};

/** The page loaded while the browser keeps the 3D from it : its pages over the plain water, the pond as soon as it may */
const awaitWithheld = async () => {
	$pondStatus.set('lost');
	const gpu = await awaitGPU();
	if (!gpu.ok) return;
	recovering.value = wanted();
	$pondStatus.set('idle');
	creating = null;
	await onPage();
	setTimeout(() => (recovering.value = false), OPEN_DURATION * 1000);
};

/** How far ahead it is drawn (ms of the round's way) ; drawn every other frame (`Pond.cross`), a frame more */
const LEAD = 24;
const LEAD_HALVED = 42;

/**
 * The ragged round it is drawn in (`arriving`) or out of (`leaving`), on the lawn's : none yet, nothing of it, or all
 * of it. Its front wanders by `SHORE.ragged` either way : it is held so that it never leaves the paper between them
 */
const clip = (circle: LawnCircle | null) => {
	if (!pond || !turning.value) return;
	const mode = phase.value === 'arriving' ? 1 : -1;
	if (!circle) {
		lastFront = null;
		pond.shore(mode, innerWidth / 2, stageHeight() / 2, -1);
		return;
	}
	const height = Math.max(1, stageHeight());
	const corner =
		Math.hypot(Math.max(circle.x, innerWidth - circle.x), Math.max(circle.y, stageHeight() - circle.y)) / height;
	// (its own round shows a frame after the lawn's : opening, ahead by as much as the lawn goes in one, never behind it
	// on the paper ; closing, a frame late is only a little more pond)
	const now = performance.now();
	const lawn = phase.value === 'arriving' ? circle.inner : circle.outer;
	const lead = pond.cross(true) ? LEAD_HALVED : LEAD;
	const ahead =
		lastFront && now > lastFront.at ? clamp(((lawn - lastFront.front) / (now - lastFront.at)) * lead, 0, 160) : 0;
	lastFront = { at: now, front: lawn };
	const reach = SHORE.ragged + SHORE.soft;
	// (it covers wherever the lawn is not, over the ragged blades at its front : never the paper between them)
	const front =
		phase.value === 'arriving'
			? (circle.inner + circle.band * 0.3 + ahead) / height + reach
			: (circle.outer - circle.band * 0.6) / height - reach;
	// Leaving : once the lawn has spread as far as it goes, the pond is all under it, unseen. Its own round, held a
	// little inside the lawn's ragged front, never reaches the farthest corner, wider than tall even less : it went on
	// drawing, unseen, until `giveUp` (nine seconds of both scenes drawn at once, the home's first ones)
	if (phase.value === 'leaving') {
		if (circle.outer < corner * height) spreadSeen = true;
		else if (spreadSeen && circle.whole) return settle('off');
		if (!circle.whole) wholeSince = 0;
		else if (now - (wholeSince ||= now) > WHOLE_LONG && !wanted()) return settle('off');
	}
	if (phase.value === 'leaving' && !spreadSeen) return;
	if (front - reach > corner) return settle(phase.value === 'arriving' ? 'shown' : 'off');
	pond.shore(mode, circle.x, circle.y, front);
};

let missing: ReturnType<typeof setTimeout> | undefined;
const settle = (next: typeof phase.value) => {
	clearTimeout(giveUp);
	// (one of the two scenes alone again : their paces judge their frames again)
	if (next !== 'arriving' && next !== 'leaving') pond?.cross(false);
	if (next !== 'arriving' && next !== 'leaving' && turning.value) releasePaces();
	if (next === 'off' || next === 'leaving') gsap.killTweensOf(opening);
	phase.value = next;
	if (!turning.value && next !== 'plain') pond?.shore(0);
	if (next === 'off') {
		pond?.stop();
		if ($seamless.get() === 'shore') $seamless.set(null);
		$lawnCircle.set(null);
		if (garden.value.pond) $garden.setKey('pond', false);
		// (gone while a page of its own had come back meanwhile : it is there for it all the same)
		clearTimeout(missing);
		missing = setTimeout(() => phase.value === 'off' && wanted() && void onPage(), 500);
	} else if (!garden.value.pond) $garden.setKey('pond', true);
};

const wanted = () => !!document.querySelector('#app [data-pond]');

let unwaitLoaded: (() => void) | undefined;

/** How long it takes to open on its own, as the garden's lawn spreads (s) */
const OPEN_DURATION = 4.2;
/** How long it takes to withdraw so (s) */
const RECEDE_DURATION = 2.4;
const opening = { front: 0 };
/** How long after it starts opening the site's buttons come (s) : its page's first prints there, the water nearly out to them */
const BUTTONS_AFTER = 1.8;
/** How long they wait for it at most, the loader gone (ms) */
const BUTTONS_WAIT = 9000;
let unwaitButtons: (() => void) | undefined;
/** The site's first page is its own : the buttons come as it opens, or once it is known not to be had */
const keepButtons = () => {
	if (!wanted() || reducedMotion()) return;
	$pondOpening.set(true);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const stops = [
		$pondOpening.listen((waiting) => !waiting && unwaitButtons?.()),
		$pondStatus.subscribe((now) => ['unsupported', 'lost'].includes(now) && $pondOpening.set(false)),
		$global.subscribe(({ isSiteLoaded }) => {
			if (isSiteLoaded) timer ??= setTimeout(() => $pondOpening.set(false), BUTTONS_WAIT);
		})
	];
	unwaitButtons = () => {
		clearTimeout(timer);
		stops.forEach((stop) => stop());
		unwaitButtons = undefined;
	};
	if (!$pondOpening.get()) unwaitButtons();
};
// (left before that)
watch(phase, (next) => next !== 'plain' && $pondOpening.set(false));

/** On its own (no lawn withdrawing for it) : it opens from the middle in its ragged round, out past the corners */
const openRound = (created: Pond) => {
	if (reducedMotion()) return created.shore(0);
	gsap.delayedCall(BUTTONS_AFTER, () => $pondOpening.set(false));
	drawRound(created, 1, { duration: OPEN_DURATION, ease: 'power2.out', onComplete: () => created.shore(0) });
};
const drawRound = (created: Pond, mode: 1 | -1, options: gsap.TweenVars) => {
	gsap.killTweensOf(opening);
	const x = innerWidth / 2;
	const y = stageHeight() / 2;
	const beyond = Math.hypot(x, y) / Math.max(1, stageHeight()) + SHORE.ragged + SHORE.soft;
	opening.front = 0;
	gsap.to(opening, { front: beyond, onUpdate: () => created.shore(mode, x, y, opening.front), ...options });
};

/** To a page without the lawn : it withdraws by itself, from the middle, off the paper of that page */
const recede = () => {
	if (!pond || reducedMotion()) return settle('off');
	clearTimeout(giveUp);
	phase.value = 'receding';
	$garden.setKey('pond', false);
	drawRound(pond, -1, {
		duration: RECEDE_DURATION,
		ease: 'sine.inOut',
		onComplete: () => phase.value === 'receding' && settle('off')
	});
};

/**
 * Its life comes once it shows : at once from another page, once the loader opens otherwise (`round` : it
 * opens in its round then too, on its own)
 */
const unfoldOnceShown = (created: Pond, round: boolean) => {
	unwaitLoaded?.();
	const go = () => {
		created.unfold();
		if (round) openRound(created);
	};
	if ($seamless.get() === 'pond' || $global.get().isSiteLoaded) return go();
	unwaitLoaded = $global.subscribe(({ isSiteLoaded }) => {
		if (!isSiteLoaded) return;
		queueMicrotask(() => unwaitLoaded?.());
		go();
	});
};

/** How long it is waited for, at most, while the pond's shaders are made (ms) */
const LONGEST_WAIT = 8000;

const isThere = () => ['plain', 'shown', 'arriving'].includes(phase.value);

/** A page is there : the pond comes (opening on the lawn's round if the lawn is withdrawing for it), or goes */
const onPage = async () => {
	onWater.value = wanted();
	if (!wanted()) {
		$pondOpening.set(false);
		if (active() && phase.value !== 'leaving' && phase.value !== 'receding') recede();
		return;
	}
	if (isThere()) return;
	const created = await ensure();
	// (from the home the lawn still there meanwhile, else the loader moving : never the page frozen)
	await created?.hurry(LONGEST_WAIT);
	if (!created || !wanted()) {
		if ($seamless.get() === 'pond') $seamless.set(null);
		return;
	}
	// (another of its pages came meanwhile, and opened it)
	if (isThere()) return;
	// (it may have been going, for a page given up for this one)
	clearTimeout(giveUp);
	gsap.killTweensOf(opening);
	gsap.killTweensOf(along);
	along.kept = along.slid = 0;
	keepClear();
	follow();
	// (it comes to be as the garden does, once it shows : the water first, then all that lives in it)
	created.hold();
	created.start();
	const fromLawn = $seamless.get() === 'pond' && !reducedMotion();
	// (alone : nothing of it until it opens)
	if (!fromLawn) created.shore(1, innerWidth / 2, stageHeight() / 2, -1);
	unfoldOnceShown(created, !fromLawn);
	if (fromLawn) {
		// (the lawn withdrawing over it : both drawn, for a while)
		holdPaces(8000);
		phase.value = 'arriving';
		clip($lawnCircle.get());
		// (its first frame drawn, unseen : then the lawn withdraws)
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				settle('arriving');
				giveUp = setTimeout(() => phase.value === 'arriving' && settle('shown'), 6000);
			})
		);
		return;
	}
	settle('plain');
};

/** To another of its pages : it stays, and runs on under the things going up (screens, s) */
const RUN = 0.9;
const RUN_DURATION = 1.9;
const runOn = () => {
	if (reducedMotion()) return;
	gsap.to(along, {
		slid: `+=${RUN}`,
		duration: RUN_DURATION,
		ease: 'power2.inOut',
		onUpdate: follow,
		onComplete: keepClear
	});
};
// (the page swapped, back at its top : the water where it was)
const onSwap = () => {
	if (active() && phase.value !== 'leaving') along.kept += window.scrollY / stageHeight();
};

/** Leaving for the home, or for a project : it stays, and withdraws from the middle as the lawn spreads there */
const onLeaving = (event: TransitionBeforePreparationEvent) => {
	// (to it : made ready from the click on, as the page loads, not only once it is there)
	if (!active() && isOnPond(event.to)) void ensure().then((created) => created?.hurry(LONGEST_WAIT));
	if (!isThere()) return;
	if (isOnPond(event.to)) return runOn();
	if (!isOnLawn(event.to) || reducedMotion() || garden.value.status === 'unsupported') return;
	$seamless.set('shore');
	$lawnCircle.set(null);
	gsap.killTweensOf(opening);
	spreadSeen = false;
	wholeSince = 0;
	// (the lawn spreading over it : both drawn, for a while)
	holdPaces(10000);
	phase.value = 'leaving';
	$garden.setKey('pond', false);
	clip(null);
	// (no lawn after all : it goes)
	giveUp = setTimeout(() => phase.value === 'leaving' && settle('off'), 9000);
};

/**
 * Made and its shaders compiled once the lawn has grown, while nothing happens : going to its page then holds nothing
 * up (made only then, its first frames would)
 */
/**
 * It waits for quiet, but not for ever : before it is made (ms), then between two of its shaders (twice as long as the
 * last one held the page : a fast machine is soon done, a slow one keeps its frames)
 */
const WARM_WAIT = 1500;
const WARM_REST = 2;
const warmUp = () => {
	// (a GPU lost here : one scene at a time)
	if (creating || isShaken()) return;
	const make = async () => {
		const created = await ensure();
		if (created && phase.value === 'off') await created.warm((held) => whenQuiet(held * WARM_REST));
	};
	unheed?.();
	// (a machine that laboured over the garden : only once a link to it is about to be followed)
	if (isLaboured()) unheed = onceHeadedFor(isOnPond, () => void make());
	else onceQuiet(make, WARM_WAIT);
};
let unheed: (() => void) | null = null;

watch(
	() => garden.value.grown,
	(grown) => grown && warmUp()
);

let unlisten: (() => void) | null = null;
let unlistenSeamless: (() => void) | null = null;
let unlistenTitle: (() => void) | null = null;
let unlistenLanding: (() => void) | null = null;
let unlistenRest: (() => void) | null = null;

onMounted(() => {
	window.addEventListener('scroll', onScroll, { passive: true });
	document.addEventListener('astro:page-load', onPage);
	document.addEventListener('astro:before-preparation', onLeaving);
	document.addEventListener('astro:before-swap', onSwap);
	unlisten = $lawnCircle.subscribe(clip);
	unlistenTitle = $waterTitle.listen(({ title, amount }) => pond?.write(title, amount));
	unlistenRest = $waterRest.listen(keepClear);
	unlistenLanding = $waterLanding.listen((box) => box && active() && pond?.land(box));
	// (the lawn gone : it is all there, whatever round was seen last)
	unlistenSeamless = $seamless.listen((now) => {
		if (phase.value === 'arriving' && now !== 'pond') settle('shown');
	});
	keepButtons();
	void onPage();
});

onBeforeUnmount(() => {
	$pondOpening.set(false);
	$garden.setKey('pond', false);
	clearTimeout(giveUp);
	clearTimeout(missing);
	unwaitLoaded?.();
	unheed?.();
	unlisten?.();
	unlistenSeamless?.();
	unlistenTitle?.();
	unlistenLanding?.();
	unlistenRest?.();
	document.removeEventListener('astro:page-load', onPage);
	document.removeEventListener('astro:before-preparation', onLeaving);
	document.removeEventListener('astro:before-swap', onSwap);
	gsap.killTweensOf(along);
	window.removeEventListener('scroll', onScroll);
	window.removeEventListener('resize', onResize);
	letGo();
	window.removeEventListener('pointermove', onMove);
	window.removeEventListener('pointermove', onDrag);
	window.removeEventListener('pointerdown', onDown);
	window.removeEventListener('click', onTap);
	window.removeEventListener('pointerup', onUp);
	window.removeEventListener('pointercancel', onUp);
	document.documentElement.removeEventListener('pointerleave', onLeave);
	pond?.dispose();
	pond = null;
});
</script>

<template>
	<div
		class="pond"
		:class="{
			'is-visible': visible,
			'is-recovering': recovering || (status === 'lost' && onWater),
			'is-lost': status === 'lost',
			'is-night': night
		}"
	>
		<canvas ref="canvas" :key="canvasKey" class="pond-canvas" aria-hidden="true" />
	</div>
</template>

<style lang="scss" scoped>
.pond-canvas {
	position: fixed;
	inset: 0;
	z-index: 0;
	display: block;
	width: 100%;

	// (the screen with Safari's bar at its smallest : its bar growing or shrinking never resizes the scene)
	height: 100lvh;
	pointer-events: none;
	opacity: 0;

	.is-visible & {
		opacity: 1;
	}

	.is-lost & {
		opacity: 0;
	}
}

// (its plain water, under it, while it is made again)
.pond::before {
	content: '';
	position: fixed;
	inset: 0;
	pointer-events: none;
	background: linear-gradient(160deg, #3d7480, #2a6478 45%, #1f5a72);
	opacity: 0;
	transition: opacity 0.6s linear;
}

.pond.is-recovering::before {
	opacity: 1;
	transition-duration: 0s;
}

.pond.is-night::before {
	background: linear-gradient(160deg, #12242f, #0d1d29);
}
</style>
