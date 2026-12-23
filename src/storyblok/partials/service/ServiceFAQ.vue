<script setup lang="ts">
import { computed } from 'vue';

import { starredRuns } from '#utils/richTextRuns.ts';

import type { ServicePageData } from '#storyblok/helpers/servicePage.ts';
import PondAfloat from '#storyblok/partials/pond/PondAfloat.vue';
import PondCard from '#storyblok/partials/pond/PondCard.vue';
import PondHeading from '#storyblok/partials/pond/PondHeading.vue';
import PondNote from '#storyblok/partials/pond/PondNote.vue';
import ServiceFAQSectionItem from '#storyblok/partials/service/ServiceFAQSectionItem.vue';
import ServiceFormTag from '#storyblok/partials/service/ServiceFormTag.vue';

/** The questions, all in sight : a label by subject, in two columns ; under the last one, the way to ask another */
const { faq } = defineProps<{ faq: ServicePageData['faq']; ready: boolean }>();

/** What a label takes besides its questions, and how much lower the second column begins (questions) */
const LABEL = 1.6;
const LOWER = 1;

type Column = { height: number; sections: ServicePageData['faq']['sections'] };

/** Each subject in the column that is the shorter so far, in their order */
const columns = computed(() => {
	const sides: [Column, Column] = [
		{ height: 0, sections: [] },
		{ height: LOWER, sections: [] }
	];
	faq.sections.forEach((section) => {
		const side = sides[0].height <= sides[1].height ? sides[0] : sides[1];
		side.sections.push(section);
		side.height += LABEL + (section.questions?.length ?? 0);
	});
	return sides.map(({ sections }) => sections);
});

const TURNS = [-0.8, 0.6, -0.4, 0.9, -0.6, 0.4];
const place = (column: number, row: number) => ({
	'--turn': `${TURNS[(column + row * 2) % TURNS.length]}deg`,
	'--x': column ? 1 : -1,
	'--pace': `${9 + ((column + row) % 3)}s`
});
</script>

<template>
	<section id="faq" class="service-faq">
		<PondHeading :title="faq.title" :text="faq.text" :ready />
		<div class="service-faq-columns">
			<div v-for="(sections, column) in columns" :key="column" class="service-faq-column">
				<PondAfloat
					v-for="(section, row) in sections"
					:key="section._uid"
					:style="place(column, row)"
					:delay="column * 0.06"
					:ready
				>
					<PondCard is="section" class="service-faq-card">
						<h3 class="service-faq-subject" data-unrolled>{{ section.title }}</h3>
						<ServiceFAQSectionItem v-for="item in section.questions" :key="item._uid" :blok="item" />
					</PondCard>
				</PondAfloat>
				<PondAfloat
					v-if="column === 1 && faq.link"
					class="service-faq-ask"
					:style="place(column, sections.length)"
					:ready
				>
					<PondNote
						:title="starredRuns($t('serviceAskTitle'))"
						heading="h3"
						:text="$t('serviceAskText')"
						ruled
					>
						<template #tag><ServiceFormTag :link="faq.link" :text="$t('serviceAsk')" /></template>
					</PondNote>
				</PondAfloat>
			</div>
		</div>
	</section>
</template>

<style lang="scss" scoped>
.service-faq {
	width: calc(1240 * var(--u));
	max-width: calc(100% - 8vw);
	margin-inline: auto;
}

.service-faq-columns {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: calc(48 * var(--u));
	align-items: start;
	margin-top: calc(76 * var(--u));
}

.service-faq-column {
	display: flex;
	flex-direction: column;
	gap: calc(52 * var(--u));

	&:nth-child(2) {
		padding-top: calc(60 * var(--u));
	}
}

.service-faq-card {
	// (the room its first and last questions bring with them)
	--row: max(13px, 14 * var(--u));

	@include museum-card($shadow: $water-shadow);
	@include label-room(calc(13px - var(--row)), calc(var(--row) * -1));

	position: relative;
	color: $ink;
}

.service-faq-subject {
	@include paper-tag;

	margin: 0;
}

// (no larger than what it says)
.service-faq-ask {
	width: max(300px, 400 * var(--u));
	max-width: 100%;
}

@include mq($until: tablet) {
	.service-faq {
		width: auto;
		max-width: none;
		padding-inline: 20px;
	}

	.service-faq-columns {
		grid-template-columns: minmax(0, 1fr);
		gap: 44px;
		margin-top: 56px;
	}

	.service-faq-column {
		gap: 44px;

		&:nth-child(2) {
			padding-top: 0;
		}
	}
}
</style>
