<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';

import { CARD_LEAN, useLean } from '#utils/lean.ts';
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
	text = '',
	heading = 'p',
	tag,
	ruled = false
} = defineProps<{
	title?: string | TextRun[];
	/** The level of its title, if it is one of the page's headings */
	heading?: 'h2' | 'h3' | 'p';
	text?: string;
	tag?: string;
	/** Its title larger, over a thin line ; under it, its words smaller */
	ruled?: boolean;
}>();

const titleRuns = computed(() => (typeof title === 'string' ? starredRuns(title) : title));

const rootRef = useTemplateRef<HTMLElement>('root');
const { onMove, onLeave } = useLean(rootRef, { ...CARD_LEAN, x: 7, y: 9 });
</script>

<template>
	<div ref="root" class="pond-note" :class="{ 'is-ruled': ruled }" @pointermove="onMove" @pointerleave="onLeave">
		<component
			:is="heading"
			v-if="titleRuns.length"
			class="pond-note-title"
			data-written
			:data-rule="ruled || undefined"
			><TextRuns :runs="titleRuns"
		/></component>
		<p v-for="line in text.split('\n').filter(Boolean)" :key="line" class="pond-note-text" data-written>
			{{ line }}
		</p>
		<slot name="words" />
		<div v-if="$slots.default" class="pond-note-action"><slot /></div>
		<div v-if="tag || $slots.tag" class="pond-note-tag" :class="{ 'is-still': !$slots.tag }">
			<slot name="tag"><Button is="span" theme="dot-dark" :text="tag" /></slot>
		</div>
	</div>
</template>

<style lang="scss" scoped>
.pond-note {
	@include museum-card(5px, $water-shadow);

	position: relative;
	padding: clamp(22px, 1.9vw, 32px) clamp(22px, 2vw, 34px);
	color: $ink;
}

.pond-note-text {
	@include roobert-18;

	margin: 0;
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

.pond-note.is-ruled {
	--unit: var(--u, 1px);

	padding: max(22px, 25 * var(--unit)) max(22px, 26 * var(--unit)) max(28px, 31 * var(--unit));

	.pond-note-title {
		@include romie(400, none, -0.015em);
		@include drawn-rule(100%, 0.16);

		padding-bottom: max(13px, 15 * var(--unit));
		margin-bottom: max(13px, 15 * var(--unit));
		font-size: max(32px, 38 * var(--unit));
		line-height: 1;
	}

	.pond-note-text {
		@include roobert-16;

		line-height: 1.42;
		color: rgba($ink, 0.82);
	}
}
</style>
