<script setup lang="ts">
import gsap from 'gsap';
import type { SplitText } from 'gsap/SplitText';
import { onBeforeUnmount, useTemplateRef, watch } from 'vue';

import { THROWN } from '#utils/afloat.ts';
import { reducedMotion } from '#utils/device.ts';
import { prepareWriting, writeOn } from '#utils/pondWords.ts';

import { useArrival } from '#composables/useArrival.ts';
import { $waterLanding } from '#stores/pond.ts';

/**
 * Something laid on the pond's water : as it enters the screen it comes gliding on it from past the edge nearest to it
 * (as it leaves : `makeWay`), turning a little, slowing down until the water holds it, rings leaving from its edges ;
 * then it rides it, barely moving. Its place in its scene is its parent's (`--x`, `--y`, `--w`, `--turn`)
 */
const {
	delay = 0,
	ready = true,
	from = 'side',
	shown = true,
	thrown = false
} = defineProps<{
	/** After how long it comes, once in sight (s) */
	delay?: number;
	/** Nothing comes before (the loader still there) */
	ready?: boolean;
	/** Past which edge it comes from ; `under` : there at once, under another that hides it (its parent brings it out) */
	from?: 'side' | 'top' | 'bottom' | 'under';
	/** No longer, it goes off again, past the side it is nearest to */
	shown?: boolean;
	/** Thrown there rather than gliding : quicker, from lower (never higher : seen from what is over its scene) */
	thrown?: boolean;
}>();

const rootRef = useTemplateRef<HTMLElement>('root');
const sheetRef = useTemplateRef<HTMLElement>('sheet');
let tween: gsap.core.Timeline | undefined;
let written: SplitText | undefined;

/** How long it glides (s), and when the water has it (a share of it) */
const GLIDE = 1.6;
const HELD = 0.5;
/** Thrown : how much it turns (deg), from how much lower at most (px) */
const SPIN = 16;
const SKEW = 260;
/** How long it takes to go off again (s) */
const GOING = 0.62;
/** When what is written on it begins to come (a share of it) */
const WRITTEN = 0.14;

/** Its place on screen, read as it sets off, and how far the page was scrolled then (px) */
let place = { left: 0, top: 0, width: 0, height: 0, scrolled: 0 };

/** Past the edge it comes from : how far from its place (px), and how much it is turned (deg) */
const beyond = (sheet: HTMLElement) => {
	const { left, right, top, bottom, width, height } = sheet.getBoundingClientRect();
	place = { left, top, width, height, scrolled: scrollY };
	if (from === 'top') return { x: 0, y: -(bottom + 60), rotation: 7 };
	if (from === 'bottom') return { x: 0, y: Math.max(innerHeight - top, 0) + 60, rotation: -7 };
	// (in the middle, near no edge : the side its scene leans it to)
	const off = (left + right) / 2 / innerWidth - 0.5;
	const leaning = Number(getComputedStyle(sheet).getPropertyValue('--x'));
	const side = Math.sign(Math.abs(off) > 0.04 ? off : leaning) || 1;
	const x = side < 0 ? -(right + 60) : innerWidth - left + 60;
	if (thrown) return { x: x + side * 120, y: gsap.utils.random(0, SKEW), rotation: side * SPIN };
	return { x, y: 46, rotation: side * 11 };
};

let gone = false;
/** Off again, the way it would have come */
const leave = () => {
	const sheet = sheetRef.value;
	if (!sheet || !tween) return;
	tween.kill();
	tween = undefined;
	gone = true;
	if (reducedMotion()) {
		gsap.set(sheet, { autoAlpha: 0 });
		return;
	}
	const { x, y, rotation } = beyond(sheet);
	gsap.to(sheet, {
		x: `+=${x}`,
		y: `+=${y / 2}`,
		rotation: rotation * 0.7,
		duration: GOING,
		delay: delay / 2,
		ease: 'power2.in',
		overwrite: true,
		onComplete: () => void gsap.set(sheet, { autoAlpha: 0 })
	});
};

const land = () => {
	const sheet = sheetRef.value;
	if (!sheet || tween) return;
	if (reducedMotion()) {
		tween = gsap.timeline().to(sheet, { autoAlpha: 1, duration: 0.4 });
		return;
	}
	// (back before it was off : from where it is)
	const isBack = gone && gsap.isTweening(sheet) && getComputedStyle(sheet).visibility === 'visible';
	gsap.killTweensOf(sheet);
	if (gone && !isBack) gsap.set(sheet, { clearProps: 'transform' });
	gone = false;
	// (its photo ready to be painted : it never comes blank)
	sheet.querySelectorAll('img').forEach((image) => void image.decode().catch(() => {}));
	tween = gsap.timeline({ delay });
	if (from === 'under') {
		tween.set(sheet, { autoAlpha: 1 });
		return;
	}
	// (across, along and round each at its own pace : a thing adrift, not one on a rail)
	const glide = thrown ? THROWN : GLIDE;
	// (from past the edge as the page lies then : it may have gone by a good deal since)
	if (!isBack) tween.call(() => void gsap.set(sheet, { autoAlpha: 1, ...beyond(sheet) }), undefined, 0);
	tween
		.to(sheet, { x: 0, duration: glide, ease: 'power3.out' }, 0)
		.to(sheet, { y: 0, duration: glide, ease: from === 'side' && !thrown ? 'sine.inOut' : 'power3.out' }, 0)
		.to(sheet, { rotation: 0, duration: glide * 1.2, ease: 'power2.out' }, 0)
		.set(sheet, { clearProps: 'transform' })
		.call(
			() => {
				// (told by the scroll since it set off : measured, the page would be laid out again in the middle of a frame)
				const { left, width, height } = place;
				const top = place.top + place.scrolled - scrollY;
				if (top + height > 0 && top < innerHeight) $waterLanding.set({ left, top, width, height });
			},
			undefined,
			glide * HELD
		);
	// (held level meanwhile : its lines are told apart by where their words lie on screen)
	rootRef.value?.classList.add('is-level');
	if (!written) written = writeOn(tween, sheet, glide * WRITTEN);
	rootRef.value?.classList.remove('is-level');
};

/** What is written on it, told apart beforehand (held level, as it lands) */
const prepare = (root: HTMLElement) => {
	if (from === 'under' || !sheetRef.value) return;
	root.classList.add('is-level');
	prepareWriting(sheetRef.value);
	root.classList.remove('is-level');
};

useArrival(
	() => (rootRef.value ? [rootRef.value] : []),
	() => ready && shown,
	land,
	prepare
);
watch(
	() => shown,
	(here) => {
		if (!here) leave();
		else if (gone) land();
	}
);
onBeforeUnmount(() => {
	tween?.kill();
	written?.kill();
	gsap.killTweensOf(sheetRef.value);
});
</script>

<template>
	<div ref="root" class="pond-afloat" data-afloat>
		<div ref="sheet" class="pond-afloat-sheet" data-sheet>
			<div class="pond-afloat-ride">
				<slot />
			</div>
		</div>
	</div>
</template>

<style lang="scss" scoped>
.pond-afloat {
	rotate: var(--turn, 0deg);

	&.is-level {
		rotate: none;
	}
}

.pond-afloat-sheet {
	visibility: hidden;
	opacity: 0;

	@media (scripting: none) {
		visibility: visible;
		opacity: 1;
	}
}

// (riding the water : each its own pace, `--pace` ; only while in sight)
.pond-afloat-ride {
	animation: ride var(--pace, 9s) ease-in-out infinite alternate paused;

	.is-seen & {
		animation-play-state: running;
	}

	.is-level & {
		transform: none !important;
	}

	@media (prefers-reduced-motion: reduce) {
		animation: none;
	}
}

@keyframes ride {
	0% {
		transform: translate3d(-3px, -4px, 0) rotate(-0.5deg);
	}

	35% {
		transform: translate3d(2px, 3px, 0) rotate(0.35deg);
	}

	70% {
		transform: translate3d(4px, -2px, 0) rotate(-0.15deg);
	}

	100% {
		transform: translate3d(-1px, 5px, 0) rotate(0.6deg);
	}
}
</style>
