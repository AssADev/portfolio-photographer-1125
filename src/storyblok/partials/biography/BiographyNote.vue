<script setup lang="ts">
import { useTemplateRef } from 'vue';

import { CARD_LEAN, useLean } from '#utils/lean.ts';

import Button from '#components/utils/Button.vue';

/** A museum's label on the water : a few words, perhaps its own title, a dark tag at its foot, a button */
defineProps<{ title?: string; text: string; tag?: string }>();

const rootRef = useTemplateRef<HTMLElement>('root');
const { onMove, onLeave } = useLean(rootRef, { ...CARD_LEAN, x: 7, y: 9 });
</script>

<template>
	<div ref="root" class="biography-note" @pointermove="onMove" @pointerleave="onLeave">
		<p v-if="title" class="biography-note-title">{{ title }}</p>
		<p class="biography-note-text">{{ text }}</p>
		<div v-if="$slots.default" class="biography-note-action"><slot /></div>
		<div v-if="tag" class="biography-note-tag">
			<Button is="span" theme="dot-dark" :text="tag" />
		</div>
	</div>
</template>

<style lang="scss" scoped>
.biography-note {
	@include museum-card(5px, $water-shadow);

	position: relative;
	padding: clamp(22px, 1.9vw, 32px) clamp(22px, 2vw, 34px);
	color: $ink;
}

.biography-note-text {
	@include roobert-18;

	margin: 0;
	text-wrap: pretty;
}

.biography-note-title {
	@include romie-36-italic;

	margin: 0 0 12px;
	text-wrap: balance;
}

.biography-note-action {
	margin-top: 20px;
}

.biography-note-tag {
	@include label-tag(10%);
	@include label-tag-sheet(62%);

	display: flex;

	// (it leads nowhere : it does not answer the mouse)
	pointer-events: none;
}
</style>
