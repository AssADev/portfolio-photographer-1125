<script setup lang="ts">
import gsap from 'gsap';
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue';

import { reducedMotion } from '#utils/device.ts';

import { $waterLanding } from '#stores/pond.ts';

/**
 * Something laid on the pond's water : it comes down onto it as it enters the screen, rings leaving from its edges,
 * then rides it, barely moving. Its place in its scene is its parent's (`--x`, `--y`, `--w`, `--turn`)
 */
const { delay = 0, ready = true } = defineProps<{
	/** After how long it comes down, once in sight (s) */
	delay?: number;
	/** Nothing comes down before (the loader still there) */
	ready?: boolean;
}>();

const rootRef = useTemplateRef<HTMLElement>('root');
const sheetRef = useTemplateRef<HTMLElement>('sheet');
let observer: IntersectionObserver | undefined;
let tween: gsap.core.Timeline | undefined;
let waiting: ReturnType<typeof setInterval> | undefined;

/** When it touches the water (s) */
const TOUCH = 0.62;

const land = () => {
	const sheet = sheetRef.value;
	if (!sheet || tween) return;
	if (reducedMotion()) {
		tween = gsap.timeline().to(sheet, { autoAlpha: 1, duration: 0.4 });
		return;
	}
	tween = gsap
		.timeline({ delay })
		.fromTo(
			sheet,
			{ autoAlpha: 0, scale: 1.16, y: -34, rotation: -3.5 },
			{ autoAlpha: 1, scale: 1, y: 0, rotation: 0, duration: 1.15, ease: 'power3.out', clearProps: 'transform' }
		)
		.call(
			() => {
				const { left, top, width, height } = sheet.getBoundingClientRect();
				if (top + height > 0 && top < innerHeight) $waterLanding.set({ left, top, width, height });
			},
			undefined,
			TOUCH
		);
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
		{ rootMargin: '0px 0px -8% 0px' }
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
