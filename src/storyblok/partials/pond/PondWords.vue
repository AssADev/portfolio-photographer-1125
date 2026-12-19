<script setup lang="ts">
import gsap from 'gsap';
import type { SplitText } from 'gsap/SplitText';
import { onBeforeUnmount, useTemplateRef } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { writeWords } from '#utils/pondWords.ts';

import { useArrival } from '#composables/useArrival.ts';

/** A few words over the water : their lines rise one after the other as they come in sight */
const { delay = 0, ready = true } = defineProps<{
	/** After how long they come, once in sight (s) */
	delay?: number;
	ready?: boolean;
}>();

const rootRef = useTemplateRef<HTMLElement>('root');
let timeline: gsap.core.Timeline | undefined;
let split: SplitText | undefined;

useArrival(
	() => (rootRef.value ? [rootRef.value] : []),
	() => ready,
	(root) => {
		if (!reducedMotion()) {
			timeline = gsap.timeline();
			split = writeWords(timeline, root.children, delay);
		}
		root.classList.add('is-here');
	}
);
onBeforeUnmount(() => {
	timeline?.kill();
	split?.kill();
});
</script>

<template>
	<div ref="root" class="pond-words" data-sheet="flat"><slot /></div>
</template>

<style lang="scss" scoped>
.pond-words {
	@include pond-words;

	visibility: hidden;

	&.is-here {
		visibility: visible;
	}

	@media (scripting: none) {
		visibility: visible;
	}
}
</style>
