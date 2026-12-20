<script setup lang="ts">
import type { TextRun } from '#utils/richTextRuns.ts';

import TextRuns from '#components/utils/TextRuns.vue';

import PondAfloat from '#storyblok/partials/pond/PondAfloat.vue';
import PondNote from '#storyblok/partials/pond/PondNote.vue';

/**
 * The title of a part of a page on the pond, written in its water (`usePondPage`) and going by with the page ; perhaps
 * a few words, on a label beside it, a dark tag at its foot (the `tag` slot)
 */
const { ready = true } = defineProps<{ title: TextRun[]; text?: string; ready?: boolean; centered?: boolean }>();
</script>

<template>
	<div class="pond-heading" :class="{ 'is-centered': centered }" data-scene="scrolls">
		<h2 class="pond-heading-title" data-title><TextRuns :runs="title" /></h2>
		<PondAfloat v-if="text || $slots.tag" class="pond-heading-note" :delay="0.05" :ready>
			<PondNote :text>
				<template v-if="$slots.tag" #tag><slot name="tag" /></template>
			</PondNote>
		</PondAfloat>
	</div>
</template>

<style lang="scss" scoped>
.pond-heading {
	display: flex;
	gap: calc(60 * var(--u));
	align-items: flex-end;
	justify-content: space-between;

	&.is-centered {
		justify-content: center;
		text-align: center;
	}
}

.pond-heading-title {
	@include romie(400, none, -0.02em);

	margin: 0;
	font-size: calc(124 * var(--u));
	line-height: 0.94;

	// (written in the water, unless there is none)
	color: var(--in-water);
	text-wrap: balance;

	:deep(em) {
		font-style: italic;
	}
}

.pond-heading-note {
	--turn: 2deg;
	--x: 1;
	--pace: 10s;

	flex: none;
	width: max(290px, 372 * var(--u));
	margin-bottom: calc(14 * var(--u));
}

@include mq($until: desktop) {
	.pond-heading {
		flex-direction: column;
		gap: 34px;
		align-items: flex-start;

		&.is-centered {
			align-items: center;
		}
	}

	.pond-heading-title {
		font-size: calc(112 * var(--u));
	}

	.pond-heading-note {
		align-self: flex-end;
	}
}

@include mq($until: tablet) {
	.pond-heading-title {
		font-size: calc(66 * var(--u));
	}

	.pond-heading-note {
		width: min(310px, 100%);
	}
}
</style>
