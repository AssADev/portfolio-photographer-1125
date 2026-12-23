<script setup lang="ts">
import { useStore } from '@nanostores/vue';
import { navigate } from 'astro:transitions/client';
import gsap from 'gsap';
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { hideUnderPrint } from '#utils/hideUnderPrint.ts';
import { layCard } from '#utils/layCard.ts';
import { CARD_LEAN, useLean } from '#utils/lean.ts';
import { guestNow, loseWay } from '#utils/secrets.ts';
import { resized } from '#utils/storyblokImage.ts';

import Button from '#components/utils/Button.vue';

import { $garden } from '#stores/garden.ts';
import { $global } from '#stores/global.ts';
import { $seamless } from '#stores/transit.ts';

import type { GardenItem } from '../../../garden/Garden';

/**
 * The page that does not exist : on the loader's paper, a round of the home's lawn grows in the middle of the screen.
 * A short wait (a bar, in the middle of the round) ; at its end, or at the button, the home's first print falls on
 * the bar, the lawn bursts out all over the screen and the home carries on, the same lawn, its print already fallen.
 * The bar reads « 4 — 4 », as the loader's initials stand either side of its own ; the words on a museum's label
 * under the round. Without the garden (no WebGPU) : the round shows the first project's photo, the way home is a
 * plain one.
 */
const { items, home } = defineProps<{ items: GardenItem[]; home: string }>();

/** How long before the way home is taken on its own (s) */
const WAIT = 5;
/** Longer when someone comes to sit there : the time to be seen */
const COMPANY = 11;

const garden = useStore($garden);
const global = useStore($global);
const hydrated = ref(false);
const live = computed(() => hydrated.value && garden.value.status === 'ready');
const sectionRef = useTemplateRef<HTMLElement>('section');
const chipRef = useTemplateRef<HTMLElement>('chip');
const labelRef = useTemplateRef<HTMLElement>('label');
/** Hovered, the label leans toward the mouse, as the project's (its place : the label itself comes in) */
const labelPlaceRef = useTemplateRef<HTMLElement>('labelPlace');
const { onMove: onLabelMove, onLeave: onLabelLeave } = useLean(labelPlaceRef, { ...CARD_LEAN, x: 8, y: 11 });
/** The bar's paper too */
const chipPlaceRef = useTemplateRef<HTMLElement>('chipPlace');
const { onMove: onChipMove, onLeave: onChipLeave } = useLean(chipPlaceRef, { ...CARD_LEAN, x: 14 });
const cover = computed(() => (items[0] ? resized(items[0].image, 960) : null));

let wait: gsap.core.Tween | null = null;
let entrance: gsap.core.Timeline | null = null;
let leaving = false;
let started = false;
let unlisten: (() => void) | undefined;
let stopWatching: (() => void) | undefined;

const setProgress = (value: number) => sectionRef.value?.style.setProperty('--progress', String(value));
const words = () => [...(sectionRef.value?.querySelectorAll<HTMLElement>('[data-word], [data-tag]') ?? [])];

/**
 * The 0 flattened into the bar : how much it is squashed to be as thick as the bar (its ink, not its line box), from
 * where (the middle of its ink), and how far it then moves to lie on the bar's line
 */
const flatten = (glyph: HTMLElement | null | undefined, bar: HTMLElement | null | undefined) => {
	const context = document.createElement('canvas').getContext('2d');
	if (!glyph || !bar || !context) return null;
	const style = getComputedStyle(glyph);
	context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
	const metrics = context.measureText('0');
	const ink = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
	if (!ink) return null;
	const box = glyph.offsetHeight;
	const baseline =
		(box - (metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent)) / 2 + metrics.fontBoundingBoxAscent;
	const middle = baseline - (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
	const glyphBox = glyph.getBoundingClientRect();
	const barBox = bar.getBoundingClientRect();
	return {
		scale: barBox.height / ink,
		origin: `50% ${middle}px`,
		shift: barBox.top + barBox.height / 2 - (glyphBox.top + middle)
	};
};

/**
 * As the round grows, the loader once more : the bar's paper is laid down in the middle of the lawn, settling with a
 * little give ; « 404 » rises on it, then its 0 flattens into the bar, the two 4 parting, the paper widening with them,
 * the bar opening between them. The
 * label comes up under the round, settling as it is laid down (a little larger, a little more turned, then in its
 * place), its words one after the other ; then the wait
 */
const start = () => {
	const chip = chipRef.value;
	const paper = chip?.querySelector<HTMLElement>('.error-chip-paper');
	const [left, right] = [...(chip?.querySelectorAll<HTMLElement>('.error-chip-digit') ?? [])];
	const bar = chip?.querySelector<HTMLElement>('.error-bar');
	const ink = chip?.querySelector<HTMLElement>('.error-chip-ink');
	const zero = chip?.querySelector<HTMLElement>('.error-chip-zero');
	const glyph = zero?.firstElementChild as HTMLElement | null | undefined;
	const zeroWidth = glyph?.offsetWidth ?? 0;
	const barWidth = bar?.offsetWidth ?? 1;
	const gap = ink ? parseFloat(getComputedStyle(ink).columnGap || '0') : 0;
	// How far each 4 stands in from its place around the 0, as the word is written. From there to their places, the
	// line (the flattened 0, then the bar) widens from the 0's width to the bar's as they part, and the gaps from the
	// word's to the bar's : all in one, at the same pace
	const together = barWidth / 2 + gap - zeroWidth / 2 - 2;
	const width = chip?.offsetWidth ?? 1;
	const narrow = Math.max(0.2, 1 - (together * 2) / Math.max(width, 1));
	const flat = flatten(glyph, bar);
	const clip = () => {
		if (!ink || !paper) return;
		const inset = (width * (1 - Number(gsap.getProperty(paper, 'scaleX')))) / 2;
		ink.style.clipPath = `inset(0 ${Math.max(0, inset)}px round 3px)`;
	};
	entrance = gsap.timeline({
		delay: 0.45,
		onUpdate: clip,
		onComplete: () => ink?.style.removeProperty('clip-path')
	});
	if (chip && paper && left && right && bar && zero && glyph && flat)
		entrance
			.set(chip, { autoAlpha: 1 }, 0)
			.fromTo(chip, { y: 34, scale: 0.86 }, { y: 0, scale: 1, duration: 1.3, ease: 'back.out(1.6)' }, 0)
			.fromTo(
				paper,
				{ autoAlpha: 0, scaleX: narrow * 0.6 },
				{ autoAlpha: 1, scaleX: narrow, duration: 0.6, ease: 'power3.out' },
				0
			)
			.set([left, right], { x: (index) => (index ? -together : together) }, 0)
			.fromTo(
				[left, zero, right],
				{ autoAlpha: 0, yPercent: 70 },
				{ autoAlpha: 1, yPercent: 0, duration: 0.75, ease: 'power3.out', stagger: 0.07 },
				0.1
			)
			// The 0 flattens, onto the bar's line and into its tint, down to a thread (its ink, squashed, spreads a
			// little) ; the bar comes out of it, as wide
			.set(glyph, { transformOrigin: flat.origin }, 0)
			.to(glyph, { scaleY: flat.scale * 0.7, y: flat.shift, duration: 0.5, ease: 'power3.in' }, 0.8)
			.to(glyph, { opacity: 0.16, duration: 0.5, ease: 'power2.in' }, 0.8)
			.fromTo(
				bar,
				{ autoAlpha: 0, scaleX: zeroWidth / barWidth },
				{ autoAlpha: 1, duration: 0.12, ease: 'none' },
				1.18
			)
			.to(zero, { autoAlpha: 0, duration: 0.12, ease: 'none' }, 1.26)
			// Then all in one : the bar opens, the 4 part, the gaps widen, the paper with them
			.to(bar, { scaleX: 1, duration: 1.3, ease: 'power3.inOut' }, 1.18)
			.to([left, right], { x: 0, duration: 1.3, ease: 'power3.inOut' }, 1.18)
			.to(paper, { scaleX: 1, duration: 1.3, ease: 'power3.inOut' }, 1.18);
	else if (chip) entrance.set(chip, { autoAlpha: 1 }, 0);
	layCard(entrance, labelRef.value, 0.55);
	if (reducedMotion()) entrance.progress(1);
	const progress = { value: 0 };
	wait = gsap.to(progress, {
		value: 1,
		duration: guestNow() >= 0 && !reducedMotion() ? COMPANY : WAIT,
		delay: reducedMotion() ? 0 : 2,
		ease: 'none',
		onUpdate: () => setProgress(progress.value),
		onComplete: goHome
	});
};

/**
 * The way home : the bar fills, the home's first print falls on it, the lawn bursts out from under it, the home comes
 * (the same lawn : nothing is laid again)
 */
const goHome = () => {
	if (leaving) return;
	leaving = true;
	wait?.kill();
	entrance?.progress(1);
	const chip = chipRef.value;
	if (!chip || !live.value || !garden.value.visible || reducedMotion()) {
		void navigate(home);
		return;
	}
	const progress = { value: parseFloat(sectionRef.value?.style.getPropertyValue('--progress') || '0') };
	gsap.to(progress, { value: 1, duration: 0.3, ease: 'power2.out', onUpdate: () => setProgress(progress.value) });
	$garden.setKey('meadow', false);
	unlisten = hideUnderPrint(chip, Math.round(garden.value.progress), () => gsap.set(chip, { autoAlpha: 0 }));
	gsap.to(words(), { autoAlpha: 0, y: -10, duration: 0.45, ease: 'power2.in', stagger: 0.03 });
	gsap.to(labelRef.value, { autoAlpha: 0, y: -8, duration: 0.5, delay: 0.1, ease: 'power2.in' });
	gsap.delayedCall(1.5, () => {
		$seamless.set('lawn');
		void navigate(home);
	});
};

/** The button : the same way, at once (its link is only there without JavaScript) */
const onHome = (event: MouseEvent) => {
	if (event.metaKey || event.ctrlKey || event.shiftKey) return;
	event.preventDefault();
	goHome();
};

onMounted(() => {
	hydrated.value = true;
	loseWay();
	gsap.set([chipRef.value, labelRef.value], { autoAlpha: 0 });
	if ($seamless.get() !== 'meadow') $garden.setKey('progress', 0);
	$garden.setKey('meadow', true);
	$garden.setKey('items', items);
	stopWatching = watch(
		() => [global.value.isSiteLoaded, garden.value.visible, garden.value.status] as const,
		([loaded, visible, status]) => {
			if (started || !loaded || (!visible && status !== 'unsupported' && items.length)) return;
			started = true;
			stopWatching?.();
			start();
		},
		{ immediate: true }
	);
});

onBeforeUnmount(() => {
	stopWatching?.();
	wait?.kill();
	entrance?.kill();
	unlisten?.();
	$garden.setKey('items', null);
	$garden.setKey('meadow', false);
	$garden.setKey('hovered', null);
});
</script>

<template>
	<section ref="section" class="error-page" :class="{ 'is-live': live }" :aria-label="$t('pageNotFound')">
		<div class="error-round" data-sheet>
			<img v-if="hydrated && !live && cover" class="error-round-photo" :src="cover" alt="" draggable="false" />
			<div ref="chipPlace" class="error-chip-place" @pointermove="onChipMove" @pointerleave="onChipLeave">
				<div ref="chip" class="error-chip" aria-hidden="true">
					<span class="error-chip-paper" />
					<span class="error-chip-ink">
						<span class="error-chip-digit">4</span>
						<span class="error-bar"><span class="error-bar-fill" /></span>
						<span class="error-chip-zero"><span>0</span></span>
						<span class="error-chip-digit">4</span>
					</span>
				</div>
			</div>
		</div>

		<div
			ref="labelPlace"
			class="error-label-place"
			data-sheet
			@pointermove="onLabelMove"
			@pointerleave="onLabelLeave"
		>
			<div ref="label" class="error-label">
				<div class="error-words">
					<h1 class="error-title" data-word>{{ $t('errorTitle') }}</h1>
					<p class="error-text" data-word>{{ $t('errorSoon') }}</p>
				</div>
				<div class="error-tag" data-tag>
					<span class="error-tag-sheet">
						<Button :to="home" theme="dot-dark" :text="$t('errorHome')" @click="onHome" />
					</span>
				</div>
			</div>
		</div>
	</section>
</template>

<style scoped lang="scss">
// The page : over the garden's paper, the round of lawn in its middle (the garden's own : `meadowRadius`)
.error-page {
	--progress: 0;
	--meadow: min(40vw, 27vh);

	position: fixed;
	inset: 0;
	z-index: 1;
	overflow: hidden;
	color: $ink;
	pointer-events: none;

	// (until its garden runs : where it cannot, the site's paper, as on the other pages)
	.expects-garden &:not(.is-live) {
		background: $whiteChoco;
	}
}

// Where the lawn grows, in the middle of the screen (where the home's first print lands) : without the garden, the
// first project's photo in its place
.error-round {
	position: absolute;

	// (the garden's middle : its canvas is the screen with Safari's bar at its smallest, `100lvh`)
	top: 50lvh;
	left: 50%;
	width: calc(var(--meadow) * 2);
	height: calc(var(--meadow) * 2);
	translate: -50% -50%;
}

.error-round-photo {
	width: 100%;
	height: 100%;
	object-fit: cover;
	border-radius: 50%;
}

// The bar between its two 4, on the paper, in the middle of the round : the print falls on it (its place holds it
// there ; the bar itself is the one that comes in)
.error-chip-place {
	position: absolute;
	top: 50%;
	left: 50%;
	translate: -50% -50%;
}

.error-chip {
	position: relative;
	pointer-events: auto;
}

// Unseen until they come in (as the page shows before it wakes up : they would else stand there, then go and come back)
// ; without JavaScript, shown (`BaseLayout`)
.error-chip,
.error-label {
	visibility: hidden;
}

.error-chip-ink {
	position: relative;
	display: flex;
	column-gap: 14px;
	align-items: center;
	padding: 12px 18px;
}

.error-chip-paper {
	position: absolute;
	inset: 0;
	background: $whiteChoco;
	border-radius: 3px;
	box-shadow: 0 10px 30px -14px rgba($eerieBlack, 0.45);
}

.error-chip-digit {
	@include romie(400);

	position: relative;
	font-size: 30px;
	font-style: italic;
	line-height: 1;
}

.error-chip-zero {
	@include romie(400);

	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	font-size: 30px;
	font-style: italic;
	line-height: 1;
	opacity: 0;

	> span {
		display: inline-block;
	}
}

.error-bar {
	position: relative;
	display: block;
	width: 120px;
	height: 2px;
	overflow: hidden;
	background: rgba($ink, 0.16);
	border-radius: 2px;
}

.error-bar-fill {
	position: absolute;
	inset: 0;
	background: $ink;
	border-radius: inherit;
	transform: scaleX(var(--progress));
	transform-origin: left;
}

// The words, on a museum's label under the round (its place lays it there, turned ; the label is the one that
// comes in)
.error-label-place {
	position: absolute;
	top: calc(50% + var(--meadow) + clamp(22px, 3.6vh, 40px));
	left: 50%;
	width: min(400px, 84vw);
	pointer-events: auto;
	rotate: -1deg;
	translate: -50% 0;
}

.error-label {
	position: relative;

	@include museum-card;

	transform-origin: 50% 0;
}

// (its words rise from under its lower edge : never seen off it)
.error-words {
	@include label-room($below: $tag-room);

	display: flex;
	flex-direction: column;
	align-items: flex-start;
	overflow: hidden;
}

.error-title {
	@include romie-36-italic;

	margin: 0 0 4px;
}

.error-text {
	@include roobert-16;

	max-width: 34ch;
	margin: 0;
	color: #6b645b;
}

// The way home : laid over the label's lower edge, toward its end, turned a little the other way (as a print's
// service tag on its label, in the garden)
.error-tag {
	@include label-tag;
}

.error-tag-sheet {
	@include label-tag-sheet;
}

// On a phone : at the bottom, over the menu's bar, as a project's label is (its tag a little over the bar, never on its
// buttons)
@include mq($until: tablet) {
	.error-label-place {
		top: auto;
		bottom: calc(var(--header-height) + var(--gutter) * 2 + 8px);
	}
}
</style>
