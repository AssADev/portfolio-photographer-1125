<script setup lang="ts">
import { ref, useId } from 'vue';

import IconPlusMinus from '#components/partials/IconPlusMinus.vue';
import RichText from '#components/utils/RichText.vue';

import { typeset } from '#utils/typeset.ts';

import type { StoryblokServiceFAQSectionItem } from '#types/component-types-sb.js';

/** A question on a label, its answer unfolding under it */
defineProps<{ blok: StoryblokServiceFAQSectionItem }>();

const id = useId();
const isToggled = ref(false);
</script>

<template>
	<div class="service-question" data-rule :class="{ 'is-open': isToggled }">
		<h4 class="service-question-title">
			<button type="button" :aria-expanded="isToggled" :aria-controls="id" @click="isToggled = !isToggled">
				<span data-written>{{ typeset(blok.question ?? '') }}</span>
				<IconPlusMinus :active="isToggled" aria-hidden="true" data-unrolled />
			</button>
		</h4>
		<div :id class="service-question-answer" :inert="!isToggled">
			<div class="service-question-wrapper">
				<RichText class="service-question-text" :doc="blok.answer" />
			</div>
		</div>
	</div>
</template>

<style lang="scss" scoped>
.service-question {
	@include drawn-rule(100%);

	&:last-child {
		background: none;
	}
}

.service-question-title {
	margin: 0;
	font-weight: 400;

	button {
		@include romie(400);
		@include a11y-focus(3px);

		position: relative;
		display: flex;
		gap: 20px;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		padding: max(13px, 14 * var(--u)) 0;
		font-size: max(20px, 23 * var(--u));
		line-height: 1.15;
		color: $ink;
		text-align: left;
	}

	:deep(.partials-icon-plus-minus) {
		flex: none;
		width: 14px;
		height: 14px;
	}
}

.service-question-answer {
	display: grid;
	grid-template-rows: 0fr;
	overflow: hidden;
	transition: grid-template-rows 0.6s $power2InOut;

	.is-open & {
		grid-template-rows: 1fr;
		transition: grid-template-rows 0.6s $power2Out;
	}

	@media (prefers-reduced-motion: reduce) {
		transition-duration: 0.01s !important;
	}

	@media (scripting: none) {
		grid-template-rows: 1fr;
	}
}

.service-question-wrapper {
	min-height: 0;
}

.service-question-text {
	@include roobert-16;

	padding-bottom: 20px;
	color: rgba($ink, 0.82);

	:deep(> * + *) {
		margin-top: 10px;
	}

	:deep(a) {
		text-decoration: underline;
		text-underline-offset: 0.2em;
	}

	:deep(ol),
	:deep(ul) {
		all: revert;
		padding-inline-start: 18px;
		margin-block: 0;
	}

	:deep(ul) {
		list-style: square;
	}
}
</style>
