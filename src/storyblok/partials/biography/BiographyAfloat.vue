<script setup lang="ts">
import gsap from 'gsap';
import { onBeforeUnmount, onMounted, provide, useTemplateRef } from 'vue';

import { type Arrival, ON_ARRIVAL } from '#utils/afloat.ts';
import { reducedMotion } from '#utils/device.ts';

import { $waterLanding } from '#stores/pond.ts';

/**
 * Something laid on the pond's water : as it enters the screen it comes gliding on it from past the edge nearest to it
 * (as it leaves : `makeWay`), turning a little, slowing down until the water holds it, rings leaving from its edges ;
 * then it rides it, barely moving. Its place in its scene is its parent's (`--x`, `--y`, `--w`, `--turn`)
 */
const { delay = 0, ready = true, from = 'side' } = defineProps<{
	/** After how long it comes, once in sight (s) */
	delay?: number;
	/** Nothing comes before (the loader still there) */
	ready?: boolean;
	/** Past which edge it comes from ; `under` : there at once, under another that hides it (its parent brings it out) */
	from?: 'side' | 'top' | 'bottom' | 'under';
}>();

const rootRef = useTemplateRef<HTMLElement>('root');
const sheetRef = useTemplateRef<HTMLElement>('sheet');
let observer: IntersectionObserver | undefined;
let tween: gsap.core.Timeline | undefined;
let waiting: ReturnType<typeof setInterval> | undefined;

/** How long it glides (s), and when the water has it (a share of it) */
const GLIDE = 1.9;
const HELD = 0.5;
/** When what is written on it begins to come (a share of it) */
const WRITTEN = 0.34;

/** What comes on it once it is there (a label's words) */
const arrivals: Arrival[] = [];
provide(ON_ARRIVAL, (arrival) => void arrivals.push(arrival));

/** Past the edge it comes from : how far from its place (px), and how much it is turned (deg) */
const beyond = (sheet: HTMLElement) => {
	const { left, right, top, bottom } = sheet.getBoundingClientRect();
	if (from === 'top') return { x: 0, y: -(bottom + 60), rotation: 7 };
	if (from === 'bottom') return { x: 0, y: Math.max(innerHeight - top, 0) + 60, rotation: -7 };
	// (in the middle, near no edge : the side its scene leans it to)
	const off = (left + right) / 2 / innerWidth - 0.5;
	const leaning = Number(getComputedStyle(sheet).getPropertyValue('--x'));
	const side = Math.sign(Math.abs(off) > 0.04 ? off : leaning) || 1;
	return { x: side < 0 ? -(right + 60) : innerWidth - left + 60, y: 46, rotation: side * 11 };
};

const land = () => {
	const sheet = sheetRef.value;
	if (!sheet || tween) return;
	if (reducedMotion()) {
		tween = gsap.timeline().to(sheet, { autoAlpha: 1, duration: 0.4 });
		return;
	}
	tween = gsap.timeline({ delay });
	if (from === 'under') {
		tween.set(sheet, { autoAlpha: 1 });
		return;
	}
	// (across, along and round each at its own pace : a thing adrift, not one on a rail)
	const { x, y, rotation } = beyond(sheet);
	tween
		.set(sheet, { autoAlpha: 1, x, y, rotation })
		.to(sheet, { x: 0, duration: GLIDE, ease: 'power3.out' }, 0)
		.to(sheet, { y: 0, duration: GLIDE, ease: from === 'side' ? 'sine.inOut' : 'power3.out' }, 0)
		.to(sheet, { rotation: 0, duration: GLIDE * 1.2, ease: 'power2.out' }, 0)
		.set(sheet, { clearProps: 'transform' })
		.call(
			() => {
				const { left, top, width, height } = sheet.getBoundingClientRect();
				if (top + height > 0 && top < innerHeight) $waterLanding.set({ left, top, width, height });
			},
			undefined,
			GLIDE * HELD
		);
	// (held level meanwhile : its lines are told apart by where their words lie on screen)
	rootRef.value?.classList.add('is-level');
	arrivals.forEach((arrival) => arrival(tween!, GLIDE * WRITTEN));
	rootRef.value?.classList.remove('is-level');
};

onMounted(() => {
	const root = rootRef.value;
	if (!root) return;
	observer = new IntersectionObserver(
		([{ isIntersecting }]) => {
			root.classList.toggle('is-seen', isIntersecting);
			clearInterval(waiting);
			if (!isIntersecting || tween) return;
			if (ready) return land();
			waiting = setInterval(() => {
				if (!ready) return;
				clearInterval(waiting);
				land();
			}, 80);
		},
		{ rootMargin: '0px 0px -16% 0px' }
	);
	observer.observe(root);
});

onBeforeUnmount(() => {
	observer?.disconnect();
	clearInterval(waiting);
	tween?.kill();
});
</script>

<template>
	<div ref="root" class="biography-afloat" data-afloat>
		<div ref="sheet" class="biography-afloat-sheet">
			<div class="biography-afloat-ride">
				<slot />
			</div>
		</div>
	</div>
</template>

<style lang="scss" scoped>
.biography-afloat {
	rotate: var(--turn, 0deg);

	&.is-level {
		rotate: none;
	}
}

.biography-afloat-sheet {
	visibility: hidden;
	opacity: 0;
}

// (riding the water : each its own pace, `--pace` ; only while in sight)
.biography-afloat-ride {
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
