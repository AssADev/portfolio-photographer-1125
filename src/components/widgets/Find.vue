<script setup lang="ts">
import { useStore } from '@nanostores/vue';
import gsap from 'gsap';
import { nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { layCard } from '#utils/layCard.ts';
import { CARD_LEAN, useLean } from '#utils/lean.ts';

import { $find, type Find } from '#stores/secrets.ts';

/** What the visitor has just found (a clover of four leaves, the golden fish) : a small label laid beside it, a moment */
const STAYS = 6;
/** Its room on the screen, from its edges and from what was found (CSS px) */
const EDGE = 16;
const BESIDE = 26;
/** The menu's bar, at the bottom */
const BAR = 70;

const find = useStore($find);
const shown = ref<Find | null>(null);
const place = ref({ left: 0, top: 0 });
const placeRef = useTemplateRef<HTMLElement>('place');
const cardRef = useTemplateRef<HTMLElement>('card');
/** Hovered, it leans toward the mouse, as the other labels (its place : the label itself comes in) */
const { onMove, onLeave } = useLean(placeRef, { ...CARD_LEAN, x: 10 });
let timeline: gsap.core.Timeline | null = null;
let leaving: gsap.core.Tween | null = null;

const leave = () => {
	if (!shown.value) return;
	leaving?.kill();
	timeline?.kill();
	leaving = gsap.to(cardRef.value, {
		autoAlpha: 0,
		y: 14,
		duration: reducedMotion() ? 0 : 0.4,
		ease: 'power2.in',
		onComplete: () => {
			shown.value = null;
			$find.set(null);
		}
	});
};

watch(find, async (found) => {
	if (!found) return;
	leaving?.kill();
	timeline?.kill();
	shown.value = found;
	await nextTick();
	const box = placeRef.value;
	if (!box) return;
	const { offsetWidth: wide, offsetHeight: high } = box;
	// (beside it, over or under it : where it hides the least of the prints and of the page's words)
	const { x, y } = found;
	const taken = [
		...(found.prints ?? []),
		...[...document.querySelectorAll('[data-sheet], .pond-line')].map((element) => element.getBoundingClientRect())
	];
	const held = (value: number, most: number) => Math.max(EDGE, Math.min(most, value));
	const [mostLeft, mostTop] = [innerWidth - EDGE - wide, innerHeight - BAR - high];
	const spots = [
		{ left: x + BESIDE, top: y - high / 2 },
		{ left: x - BESIDE - wide, top: y - high / 2 },
		{ left: x - wide / 2, top: y + BESIDE },
		{ left: x - wide / 2, top: y - BESIDE - high }
	].map((spot) => {
		const [left, top] = [held(spot.left, mostLeft), held(spot.top, mostTop)];
		const over = (box: { left: number; top: number; right: number; bottom: number }) =>
			Math.max(0, Math.min(left + wide, box.right) - Math.max(left, box.left)) *
			Math.max(0, Math.min(top + high, box.bottom) - Math.max(top, box.top));
		// (never over what was found itself)
		const itself = over({ left: x - 14, top: y - 14, right: x + 14, bottom: y + 14 }) * 200;
		return { left, top, hides: taken.reduce((sum, box) => sum + over(box), itself) };
	});
	const best = spots.reduce((least, spot) => (spot.hides < least.hides ? spot : least));
	place.value = { left: best.left, top: best.top };
	timeline = gsap.timeline();
	layCard(timeline, cardRef.value, 0.1, best.left > x ? -2.6 : 2.6);
	if (reducedMotion()) timeline.progress(1);
	leaving = gsap.delayedCall(STAYS, leave);
});

const onScroll = () => shown.value && leave();
if (!import.meta.env.SSR) addEventListener('wheel', onScroll, { passive: true });
if (!import.meta.env.SSR) addEventListener('touchmove', onScroll, { passive: true });

onBeforeUnmount(() => {
	timeline?.kill();
	leaving?.kill();
	removeEventListener('wheel', onScroll);
	removeEventListener('touchmove', onScroll);
});
</script>

<template>
	<div class="find" role="status">
		<div
			v-if="shown"
			ref="place"
			class="find-place"
			:style="{ left: `${place.left}px`, top: `${place.top}px` }"
			@pointermove="onMove"
			@pointerleave="onLeave"
		>
			<div ref="card" class="find-card">
				<p class="find-title" data-word>{{ $t(`find-${shown.what}`) }}</p>
				<p class="find-text" data-word>{{ $t(`find-${shown.what}-text`) }}</p>
			</div>
		</div>
	</div>
</template>

<style scoped lang="scss">
.find-place {
	position: fixed;
	z-index: 6;
	width: min(284px, calc(100vw - 32px));
	pointer-events: none;
	rotate: 1.2deg;
}

.find-card {
	@include museum-card;
	@include label-room;

	visibility: hidden;
	overflow: hidden;
	color: $ink;

	@media (hover: hover) {
		pointer-events: auto;
	}
}

.find-title {
	@include romie-20-italic;

	margin: 0 0 4px;
}

.find-text {
	margin: 0;
	font-size: 14px;
	line-height: 1.45;
}
</style>
