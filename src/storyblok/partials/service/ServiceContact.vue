<script setup lang="ts">
import { starredRuns } from '#utils/richTextRuns.ts';

import type { StoryblokLabelLink } from '#types/component-types-sb.js';

import { fitIn } from '#storyblok/helpers/pondPrints.ts';
import type { ServicePrint } from '#storyblok/helpers/servicePage.ts';
import PondAfloat from '#storyblok/partials/pond/PondAfloat.vue';
import PondNote from '#storyblok/partials/pond/PondNote.vue';
import PondPrint from '#storyblok/partials/pond/PondPrint.vue';
import ServiceFormTag from '#storyblok/partials/service/ServiceFormTag.vue';

/**
 * The last screen : a label at its middle to write to the photographer, a few prints thrown all around it, the water
 * showing between it and them
 */
defineProps<{ prints: ServicePrint[]; booking: StoryblokLabelLink; ready: boolean }>();

/** Where each comes from : the left (-1), the right (1) or below (0) */
const SIDES = [-1, 1, -1, 0, 1, 0];
</script>

<template>
	<section class="service-contact">
		<PondAfloat
			v-for="(print, index) in prints"
			:key="print.file"
			class="service-contact-print"
			:class="`is-at-${index}`"
			:style="{ '--x': SIDES[index], '--pace': `${8 + (index % 3)}s`, '--fit': fitIn(print) }"
			:delay="index * 0.06"
			:from="SIDES[index] ? 'side' : 'bottom'"
			:ready
		>
			<PondPrint :picture="print" :href="print.href" sizes="(max-width: 767px) 48vw, 22vw" />
		</PondAfloat>
		<PondAfloat class="service-contact-label" :delay="0.12" from="bottom" :ready>
			<PondNote
				:title="starredRuns($t('serviceContactTitle'))"
				heading="h2"
				:text="$t('serviceContactText')"
				ruled
			>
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
	height: max(100svh, 800 * var(--u));
	margin-inline: auto;
}

.service-contact-label {
	--turn: -1deg;
	--pace: 11s;

	z-index: 1;
	width: calc(392 * var(--u));
}

// (thrown there, each its own size and its own way. `--across` and `--down` : from the middle of the screen, the edge it
// turns to the label, by which it is held (`--hold`) : whatever its shape, as much water lies between the two)
.service-contact-print {
	position: absolute;
	top: calc(50% + var(--down) * var(--u));
	left: calc(50% + var(--across) * var(--u));
	width: calc(var(--wide) * var(--fit) * var(--u));
	translate: var(--hold);

	&.is-at-0 {
		--across: -236;
		--down: -24;
		--hold: -100% -54%;
		--wide: 236;
		--turn: -9deg;
	}

	&.is-at-1 {
		--across: 136;
		--down: -126;
		--hold: -50% -100%;
		--wide: 178;
		--turn: 7deg;
	}

	&.is-at-2 {
		--across: -92;
		--down: -118;
		--hold: -50% -100%;
		--wide: 146;
		--turn: -4deg;
	}

	&.is-at-3 {
		--across: -118;
		--down: 120;
		--hold: -50% 0%;
		--wide: 176;
		--turn: 6deg;
	}

	&.is-at-4 {
		--across: 238;
		--down: 20;
		--hold: 0% -44%;
		--wide: 226;
		--turn: 8deg;
	}

	&.is-at-5 {
		--across: 104;
		--down: 138;
		--hold: -50% 0%;
		--wide: 148;
		--turn: -8deg;
	}
}

@include mq($until: tablet) {
	.service-contact {
		height: max(100svh, 780px);
	}

	.service-contact-label {
		width: 286px;
	}

	.service-contact-print {
		&.is-at-0 {
			--across: -86;
			--down: -124;
			--hold: -50% -100%;
			--wide: 146;
			--turn: -7deg;
		}

		&.is-at-1 {
			--across: 92;
			--down: -142;
			--wide: 134;
		}

		&.is-at-3 {
			--across: -92;
			--down: 134;
			--wide: 134;
		}

		&.is-at-4 {
			--across: 88;
			--down: 126;
			--hold: -50% 0%;
			--wide: 146;
			--turn: -6deg;
		}

		&.is-at-2,
		&.is-at-5 {
			display: none;
		}
	}
}
</style>
