<script setup lang="ts">
import { useStore } from '@nanostores/vue';
import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import gsap from 'gsap';
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';

import locales from '#utils/locales.json';

import { $garden, $lawnCircle, type LawnCircle } from '#stores/garden.ts';
import { $global } from '#stores/global.ts';
import { $seamless } from '#stores/transit.ts';

import { probeGPU } from '../../garden/gpu';
import type { Season } from '../../garden/seasons';
import type { Pond } from '../../pond/Pond';
import { SHORE } from '../../pond/shore';

/**
 * The pond's canvas. It lies under the page as the garden does (over it : the two kept from page to page, outside the
 * page swapped), its season and its night those of the garden, the page's scroll moving it. It runs on the pages that ask for it (`[data-pond]`, the
 * biography's). From the home, it opens from the middle as the lawn withdraws there ; back to it, it withdraws from the
 * middle as the lawn spreads there : on the lawn's own round (`$lawnCircle`), frame by frame.
 */
const canvas = useTemplateRef<HTMLCanvasElement>('canvas');
const garden = useStore($garden);
const season = ref<Season>($garden.get().season);
const night = ref($garden.get().dusk);
/**
 * `off` (not there), `arriving` (opening on the lawn's round), `shown`, `leaving` (withdrawing as the lawn
 * spreads) ; `plain` : on its own (a first visit, or after the panels), opening in its round from the middle
 */
const phase = ref<'off' | 'plain' | 'arriving' | 'shown' | 'leaving'>('off');
const visible = computed(() => phase.value !== 'off');
const turning = computed(() => phase.value === 'arriving' || phase.value === 'leaving');
let pond: Pond | null = null;
let creating: Promise<Pond | null> | null = null;
let giveUp: ReturnType<typeof setTimeout> | undefined;
/** Leaving : the lawn's round seen still short of the screen's corners (not the one it withdrew on, kept since) */
let shoreSeen = false;
/** The round's last front and when (ms) : it is drawn a little ahead, as far as it goes until the screen shows it */
let lastFront: { at: number; front: number } | null = null;

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const active = () => phase.value !== 'off';

const onResize = () => pond?.resize(window.innerWidth, window.innerHeight);
const onMove = (event: PointerEvent) => active() && pond?.pointerMove(event.clientX, event.clientY);
const onLeave = () => pond?.pointerLeave();
const onScroll = () => active() && pond?.setScroll(window.scrollY / window.innerHeight);
const onDown = (event: PointerEvent) => {
	if (!active()) return;
	if (event.target instanceof Element && event.target.closest('button, a, input, textarea, select, label')) return;
	pond?.press(event.clientX, event.clientY);
};
const onUp = () => pond?.release();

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
const ensure = () =>
	(creating ??= (async () => {
		const gpu = await probeGPU();
		if (!gpu.ok || !canvas.value) return null;
		const { Pond } = await import('../../pond/Pond');
		if (!canvas.value) return null;
		const created = await Pond.create(canvas.value, gpu.device, season.value, { reducedMotion: reducedMotion() });
		if (!canvas.value) {
			created.dispose();
			return null;
		}
		pond = created;
		if (night.value) created.setNight(true, false);
		if (import.meta.env.DEV) (window as Window & { pond?: Pond }).pond = created;
		onResize();
		created.setScroll(window.scrollY / window.innerHeight);
		window.addEventListener('resize', onResize);
		window.addEventListener('pointermove', onMove, { passive: true });
		window.addEventListener('pointerdown', onDown);
		window.addEventListener('pointerup', onUp);
		window.addEventListener('pointercancel', onUp);
		document.documentElement.addEventListener('pointerleave', onLeave);
		return created;
	})());

/** How far ahead it is drawn (ms of the round's way) */
const LEAD = 24;

/**
 * The ragged round it is drawn in (`arriving`) or out of (`leaving`), on the lawn's : none yet, nothing of it, or all
 * of it. Its front wanders by `SHORE.ragged` either way : it is held so that it never leaves the paper between them
 */
const clip = (circle: LawnCircle | null) => {
	if (!pond || !turning.value) return;
	const mode = phase.value === 'arriving' ? 1 : -1;
	if (!circle) {
		lastFront = null;
		pond.shore(mode, innerWidth / 2, innerHeight / 2, -1);
		return;
	}
	const height = Math.max(1, innerHeight);
	const corner = Math.hypot(Math.max(circle.x, innerWidth - circle.x), Math.max(circle.y, innerHeight - circle.y)) / height;
	// (its own round shows a frame after the lawn's : opening, ahead by as much as the lawn goes in one, never behind it
	// on the paper ; closing, a frame late is only a little more pond)
	const now = performance.now();
	const lawn = phase.value === 'arriving' ? circle.inner : circle.outer;
	const ahead =
		lastFront && now > lastFront.at ? Math.min(Math.max(((lawn - lastFront.front) / (now - lastFront.at)) * LEAD, 0), 160) : 0;
	lastFront = { at: now, front: lawn };
	const reach = SHORE.ragged + SHORE.soft;
	// (it covers wherever the lawn is not, over the ragged blades at its front : never the paper between them)
	const front =
		phase.value === 'arriving'
			? (circle.inner + circle.band * 0.3 + ahead) / height + reach
			: (circle.outer - circle.band * 0.6) / height - reach;
	if (phase.value === 'leaving' && !shoreSeen) {
		if (front - reach > corner) return;
		shoreSeen = true;
	}
	if (front - reach > corner) return settle(phase.value === 'arriving' ? 'shown' : 'off');
	pond.shore(mode, circle.x, circle.y, front);
};

const settle = (next: typeof phase.value) => {
	clearTimeout(giveUp);
	if (next === 'off' || next === 'leaving') gsap.killTweensOf(opening);
	phase.value = next;
	if (!turning.value && next !== 'plain') pond?.shore(0);
	if (next === 'off') {
		pond?.stop();
		if ($seamless.get() === 'shore') $seamless.set(null);
		$lawnCircle.set(null);
		if (garden.value.pond) $garden.setKey('pond', false);
	} else if (!garden.value.pond) $garden.setKey('pond', true);
};

const wanted = () => !!document.querySelector('#app [data-pond]');

let unwaitLoaded: (() => void) | undefined;

/** How long it takes to open on its own, as the garden's lawn spreads (s) */
const OPEN_DURATION = 4.2;
const opening = { front: 0 };

/** On its own (no lawn withdrawing for it) : it opens from the middle in its ragged round, out past the corners */
const openRound = (created: Pond) => {
	gsap.killTweensOf(opening);
	const x = innerWidth / 2;
	const y = innerHeight / 2;
	const beyond = Math.hypot(x, y) / Math.max(1, innerHeight) + SHORE.ragged + SHORE.soft;
	if (reducedMotion()) return created.shore(0);
	opening.front = 0;
	gsap.to(opening, {
		front: beyond,
		duration: OPEN_DURATION,
		ease: 'power2.out',
		onUpdate: () => created.shore(1, x, y, opening.front),
		onComplete: () => created.shore(0)
	});
};

/**
 * Its life comes once it shows : at once from the home, once the loader or the panels open otherwise (`round` : it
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

/** A page is there : the pond comes (opening on the lawn's round if the lawn is withdrawing for it), or goes */
const onPage = async () => {
	if (!wanted()) {
		// (to another page than the home : under the panels)
		if (phase.value !== 'leaving' && phase.value !== 'off') settle('off');
		return;
	}
	if (phase.value === 'plain' || phase.value === 'shown' || phase.value === 'arriving') return;
	const created = await ensure();
	if (!created || !wanted()) {
		if ($seamless.get() === 'pond') $seamless.set(null);
		return;
	}
	created.setScroll(window.scrollY / window.innerHeight);
	// (it comes to be as the garden does, once it shows : the water first, then all that lives in it)
	created.hold();
	created.start();
	const fromLawn = $seamless.get() === 'pond' && !reducedMotion();
	// (alone : nothing of it until it opens)
	if (!fromLawn) created.shore(1, innerWidth / 2, innerHeight / 2, -1);
	unfoldOnceShown(created, !fromLawn);
	if (fromLawn) {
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

/** Leaving for the home : it stays, and withdraws from the middle as the lawn spreads there */
const onLeaving = (event: TransitionBeforePreparationEvent) => {
	if (phase.value === 'off' || phase.value === 'leaving') return;
	const path = event.to.pathname.replace(/\/$/, '');
	const toHome = path === '' || locales.slice(1).some((locale) => path === `/${locale}`);
	if (!toHome || reducedMotion() || garden.value.status === 'unsupported') return;
	$seamless.set('shore');
	$lawnCircle.set(null);
	gsap.killTweensOf(opening);
	shoreSeen = false;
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
/** The visitor's last move (pointer, scroll, key) */
let stirred = 0;
const stir = () => (stirred = performance.now());
/** Resolves once the visitor has been still for a moment */
const QUIET = 900;
const whenQuiet = async () => {
	while (performance.now() - stirred < QUIET) await new Promise((resolve) => setTimeout(resolve, QUIET - (performance.now() - stirred) + 20));
};

const warmUp = () => {
	if (creating) return;
	const run = async () => {
		if (creating) return;
		await whenQuiet();
		void ensure().then(async (created) => {
			if (created && phase.value === 'off') await created.warm(whenQuiet);
		});
	};
	if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 4000 });
	else setTimeout(run, 1200);
};

watch(
	() => garden.value.grown,
	(grown) => grown && warmUp()
);

let unlisten: (() => void) | null = null;
let unlistenSeamless: (() => void) | null = null;

const STIRS = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart', 'scroll'] as const;

onMounted(() => {
	STIRS.forEach((name) => window.addEventListener(name, stir, { passive: true }));
	window.addEventListener('scroll', onScroll, { passive: true });
	document.addEventListener('astro:page-load', onPage);
	document.addEventListener('astro:before-preparation', onLeaving);
	unlisten = $lawnCircle.subscribe(clip);
	// (the lawn gone : it is all there, whatever round was seen last)
	unlistenSeamless = $seamless.listen((now) => {
		if (phase.value === 'arriving' && now !== 'pond') settle('shown');
	});
	void onPage();
});

onBeforeUnmount(() => {
	$garden.setKey('pond', false);
	clearTimeout(giveUp);
	unwaitLoaded?.();
	unlisten?.();
	unlistenSeamless?.();
	document.removeEventListener('astro:page-load', onPage);
	document.removeEventListener('astro:before-preparation', onLeaving);
	window.removeEventListener('scroll', onScroll);
	STIRS.forEach((name) => window.removeEventListener(name, stir));
	window.removeEventListener('resize', onResize);
	window.removeEventListener('pointermove', onMove);
	window.removeEventListener('pointerdown', onDown);
	window.removeEventListener('pointerup', onUp);
	window.removeEventListener('pointercancel', onUp);
	document.documentElement.removeEventListener('pointerleave', onLeave);
	pond?.dispose();
	pond = null;
});
</script>

<template>
	<div class="pond" :class="{ 'is-visible': visible }">
		<canvas ref="canvas" class="pond-canvas" aria-hidden="true" />
	</div>
</template>

<style lang="scss" scoped>
.pond-canvas {
	position: fixed;
	inset: 0;
	z-index: 0;
	display: block;
	width: 100%;
	height: 100%;
	pointer-events: none;
	opacity: 0;

	.is-visible & {
		opacity: 1;
	}
}
</style>
