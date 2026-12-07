<script setup lang="ts">
import Icon from '#components/utils/Icon.vue';
import RichText from '#components/utils/RichText.vue';

import type { StoryblokRichtext } from '#types/component-types-sb.js';

defineProps<{
	name: StoryblokRichtext;
}>();
</script>

<template>
	<div class="partials-label-name">
		<div class="dot-wrapper">
			<Icon name="square-small" />
			<RichText :doc="name" />
			<Icon name="square-small" />
		</div>
	</div>
</template>

<style lang="scss" scoped>
.partials-label-name {
	@include dot-button($eerieBlack, $whiteChoco, ':deep(.partials-rich-text)');

	position: absolute;
	bottom: var(--gutter);
	left: var(--gutter);
	z-index: 2;
	width: fit-content;
	pointer-events: none;

	.dot-wrapper {
		display: flex;

		:deep(.partials-rich-text) br {
			display: none;
		}
	}

	// (hovered by the link or the button it lies in)
	@at-root {
		@media (hover: hover) and (pointer: fine) {
			a:not(:disabled):hover &,
			button:not(:disabled):hover & {
				@include dot-button-hovered(':deep(.partials-rich-text)');

				:deep(.partials-rich-text) {
					transition: transform 0.4s $power2Out;
				}
			}
		}
	}
}
</style>
