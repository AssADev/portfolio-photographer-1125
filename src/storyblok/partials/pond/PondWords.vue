<script setup lang="ts">
import gsap from 'gsap';
import type { SplitText } from 'gsap/SplitText';
import { onBeforeUnmount, useTemplateRef } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { prepareWriting, writeOn } from '#utils/pondWords.ts';

import { useArrival } from '#composables/useArrival.ts';

/** A few words, or tags, over the water : they come one after the other (`writeOn`) as they are in sight */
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
			split = writeOn(timeline, root, delay);
		}
		root.classList.add('is-here');
	},
	prepareWriting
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
	visibility: hidden;

	&.is-here {
		visibility: visible;
	}

	@media (scripting: none) {
		visibility: visible;
	}
}
</style>
