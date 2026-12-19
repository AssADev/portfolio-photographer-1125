<script setup lang="ts">
import { starredRuns } from '#utils/richTextRuns.ts';

import type { StoryblokLabelLink } from '#types/component-types-sb.js';

import type { ServicePrint } from '#storyblok/helpers/servicePage.ts';
import PondAfloat from '#storyblok/partials/pond/PondAfloat.vue';
import PondNote from '#storyblok/partials/pond/PondNote.vue';
import PondPrint from '#storyblok/partials/pond/PondPrint.vue';
import ServiceFormTag from '#storyblok/partials/service/ServiceFormTag.vue';

/** The last screen : a label at its middle to write to the photographer, a few prints around it, partly under it */
defineProps<{ prints: ServicePrint[]; booking: StoryblokLabelLink; ready: boolean }>();

/** Which side each lies on, and the shape of its photo */
const SIDES = [-1, 1, -1, -1, 1];
const RATIOS = [0.8, 0.8, 1, 1, 0.8];
</script>

<template>
	<section class="service-contact">
		<PondAfloat
			v-for="(print, index) in prints"
			:key="print.file"
			class="service-contact-print"
			:class="`is-at-${index}`"
			:style="{ '--x': SIDES[index], '--pace': `${8 + (index % 3)}s` }"
			:delay="index * 0.1"
			:from="index === 2 ? 'top' : index > 2 ? 'bottom' : 'side'"
			:ready
		>
			<PondPrint
				:picture="print"
				:href="print.href"
				:ratio="RATIOS[index]"
				sizes="(max-width: 767px) 46vw, 18vw"
			/>
		</PondAfloat>
		<PondAfloat class="service-contact-label" :delay="0.35" from="bottom" :ready>
			<PondNote :title="starredRuns($t('serviceContactTitle'))" heading="h2" :text="$t('serviceContactText')">
				<template #tag><ServiceFormTag :link="booking" :text="$t('linksWrite')" /></template>
			</PondNote>
		</PondAfloat>
	</section>
</template>

<style lang="scss" scoped>
.service-contact {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: center;
	width: calc(1440 * var(--u));
	max-width: 100%;
	height: max(100svh, 720 * var(--u));
	margin-inline: auto;
}

.service-contact-label {
	--turn: -1deg;
	--pace: 11s;

	z-index: 1;
	width: calc(620 * var(--u));

	:deep(.pond-note) {
		padding: calc(58 * var(--u)) calc(50 * var(--u)) calc(66 * var(--u));
		text-align: center;
	}

	:deep(.pond-note-title) {
		margin-bottom: calc(18 * var(--u));
		font-size: max(52px, 72 * var(--u));
		line-height: 1;
	}

	:deep(.pond-note-text) {
		max-width: 23em;
		margin-inline: auto;
	}
}

// (thrown there, each its own size and its own way, one over another : where each lies, from the middle of the screen)
.service-contact-print {
	position: absolute;
	top: calc(50% + var(--down) * var(--u));
	left: calc(50% + var(--across) * var(--u));
	width: calc(var(--wide) * var(--u));

	@include print-picked(calc(var(--turn) * -0.2));

	// (it comes out from under the label)
	@include hover {
		z-index: 0;
		translate: calc(var(--x) * 16px) 0;
	}

	&.is-at-0 {
		--across: -568;
		--down: -300;
		--wide: 250;
		--turn: -12deg;
	}

	&.is-at-1 {
		--across: 236;
		--down: -364;
		--wide: 218;
		--turn: 10deg;
	}

	&.is-at-2 {
		--across: -346;
		--down: -348;
		--wide: 176;
		--turn: 8deg;
	}

	&.is-at-3 {
		--across: -424;
		--down: 96;
		--wide: 196;
		--turn: 9deg;
	}

	&.is-at-4 {
		--across: 326;
		--down: -44;
		--wide: 236;
		--turn: -9deg;
	}
}

@include mq($until: tablet) {
	.service-contact {
		height: max(100svh, 720px);
	}

	.service-contact-label {
		width: min(310px, 100vw - 56px);

		:deep(.pond-note) {
			padding: 40px 26px 54px;
		}
	}

	.service-contact-print {
		&.is-at-0 {
			--across: -206;
			--down: -330;
			--wide: 176;
		}

		&.is-at-1 {
			--across: 26;
			--down: -304;
			--wide: 152;
		}

		&.is-at-2 {
			--across: -54;
			--down: -344;
			--wide: 112;
			--turn: 5deg;
		}

		&.is-at-3 {
			--across: -178;
			--down: 128;
			--wide: 144;
		}

		&.is-at-4 {
			--across: 22;
			--down: 136;
			--wide: 168;
		}
	}
}
</style>
