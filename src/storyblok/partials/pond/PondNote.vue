<script setup lang="ts">
import type { SplitText } from 'gsap/SplitText';
import { computed, inject, onBeforeUnmount, useTemplateRef } from 'vue';

import { animations } from '#utils/Animations.ts';
import { type Arrival, ON_ARRIVAL } from '#utils/afloat.ts';
import { CARD_LEAN, useLean } from '#utils/lean.ts';
import { LINE_APART, writeWords } from '#utils/pondWords.ts';
import { type TextRun, starredRuns } from '#utils/richTextRuns.ts';

import Button from '#components/utils/Button.vue';
import TextRuns from '#components/utils/TextRuns.vue';

/**
 * A museum's label on the water : a few words, perhaps its own title (its words between asterisks in italics), a dark
 * tag at its foot (the `tag` slot : one that leads somewhere), a button. It comes blank ; nearly still, its lines rise on it one after the other, each from under
 * its own foot, then its tag or its button unrolls
 */
const {
	title = '',
	heading = 'p',
	tag
} = defineProps<{
	title?: string | TextRun[];
	/** The level of its title, if it is one of the page's headings */
	heading?: 'h2' | 'h3' | 'p';
	text: string;
	tag?: string;
}>();

const titleRuns = computed(() => (typeof title === 'string' ? starredRuns(title) : title));

const rootRef = useTemplateRef<HTMLElement>('root');
const { onMove, onLeave } = useLean(rootRef, { ...CARD_LEAN, x: 7, y: 9 });

let split: SplitText | undefined;
const write: Arrival = (timeline, at) => {
	const root = rootRef.value;
	if (!root) return;
	// (hidden until then : the label comes blank)
	split = writeWords(timeline, root.querySelectorAll('.pond-note-title, .pond-note-text'), at);
	const button = root.querySelector<HTMLElement>('.partials-button');
	if (button) timeline.add(animations['reveal-button-dot'](button, {}), at + 0.1 + split.lines.length * LINE_APART);
};
inject(ON_ARRIVAL, undefined)?.(write);
onBeforeUnmount(() => split?.kill());
</script>

<template>
	<div ref="root" class="pond-note" @pointermove="onMove" @pointerleave="onLeave">
		<slot name="paper" />
		<component :is="heading" v-if="titleRuns.length" class="pond-note-title"><TextRuns :runs="titleRuns" /></component>
		<p v-for="line in text.split('\n')" :key="line" class="pond-note-text">{{ line }}</p>
		<div v-if="$slots.default" class="pond-note-action"><slot /></div>
		<div v-if="tag || $slots.tag" class="pond-note-tag" :class="{ 'is-still': !$slots.tag }">
			<slot name="tag"><Button is="span" theme="dot-dark" :text="tag" /></slot>
		</div>
	</div>
</template>

<style lang="scss" scoped>
.pond-note {
	@include museum-card(5px, $water-shadow);
	@include pond-words;

	position: relative;
	padding: clamp(22px, 1.9vw, 32px) clamp(22px, 2vw, 34px);
	color: $ink;
}

.pond-note-text {
	@include roobert-18;

	margin: 0;
	text-wrap: pretty;
}

.pond-note-title {
	@include romie-36;

	margin: 0 0 14px;
	line-height: 1.1;
	text-wrap: balance;

	:deep(em) {
		font-style: italic;
	}
}

.pond-note-action {
	margin-top: 20px;
}

.pond-note-tag {
	@include label-tag(10%);
	@include label-tag-sheet(62%);

	display: flex;

	// (it leads nowhere : it does not answer the mouse)
	&.is-still {
		pointer-events: none;
	}
}
</style>
