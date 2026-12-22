<script setup lang="ts">
import Button from '#components/utils/Button.vue';
import TextRuns from '#components/utils/TextRuns.vue';

import type { ServicePageData } from '#storyblok/helpers/servicePage.ts';
import PondHeading from '#storyblok/partials/pond/PondHeading.vue';
import PondLine from '#storyblok/partials/pond/PondLine.vue';
import PondPrint from '#storyblok/partials/pond/PondPrint.vue';

/** The other services : a print of each pegged on a line over the water, its name under it, whom it is for on its tag */
defineProps<{ others: ServicePageData['others']; ready: boolean }>();
</script>

<template>
	<section class="service-others">
		<PondHeading :title="others.title" :ready centered />
		<PondLine v-slot="{ item }" :items="others.items" :ready>
			<PondPrint
				:picture="item"
				:href="item.href"
				:action="$t('discoverService')"
				sizes="(max-width: 767px) 57vw, 22vw"
			>
				<span class="service-others-words">
					<span class="service-others-name" data-written><TextRuns :runs="item.name" /></span>
				</span>
				<span v-if="item.line" class="service-others-tag">
					<Button is="span" theme="dot-dark" :text="item.line" />
				</span>
			</PondPrint>
		</PondLine>
	</section>
</template>

<style lang="scss" scoped>
.service-others {
	:deep(.pond-line-items) {
		display: flex;
		gap: calc(76 * var(--u));
		align-items: flex-start;
		justify-content: center;
		padding: calc(96 * var(--u)) 5vw 0;
	}

	:deep(.pond-line-item) {
		--turn: -3deg;

		flex: 0 1 calc(282 * var(--u));

		&:nth-child(2) {
			--turn: 2deg;
			--pace: 8.5s;
		}

		&:nth-child(3) {
			--turn: -1.4deg;
			--pace: 6.4s;
		}
	}

	:deep(.pond-print) {
		padding-bottom: max(20px, 22 * var(--u));

		@include hover {
			.partials-button {
				@include dot-button-hovered;
			}
		}
	}
}

.service-others-words {
	display: block;
	padding: max(14px, 18 * var(--u)) 2px 0;
	color: $ink;
}

.service-others-name {
	@include romie(400);

	display: block;
	font-size: max(22px, 31 * var(--u));
	font-style: italic;
	line-height: 1;

	:deep(em) {
		font-style: inherit;
	}
}

.service-others-tag {
	@include label-tag(8%);
	@include label-tag-sheet(76%);

	display: flex;
}

// On a phone : each on its own line, on one side then on the other
@include mq($until: tablet) {
	.service-others {
		:deep(.pond-line-items) {
			flex-direction: column;
			gap: 88px;
			padding: 84px 26px 0;
		}

		:deep(.pond-line-item) {
			flex: none;
			width: 57vw;

			&:nth-child(even) {
				align-self: flex-end;
			}
		}
	}
}
</style>
