<script setup lang="ts">
import type { ServiceStep } from '#storyblok/helpers/servicePage.ts';
import PondLine from '#storyblok/partials/pond/PondLine.vue';
import PondNote from '#storyblok/partials/pond/PondNote.vue';
import ServiceFormTag from '#storyblok/partials/service/ServiceFormTag.vue';

/** What a session is, in three labels pegged on a line over the water */
defineProps<{ steps: ServiceStep[]; ready: boolean }>();
</script>

<template>
	<section class="service-steps">
		<PondLine v-slot="{ item }" :items="steps" :ready>
			<PondNote :title="item.title" heading="h2" :text="item.text">
				<template v-if="item.link" #tag>
					<ServiceFormTag :link="item.link" :text="item.link.label || $t('serviceBookSession')" />
				</template>
			</PondNote>
		</PondLine>
	</section>
</template>

<style lang="scss" scoped>
.service-steps {
	:deep(.pond-line-items) {
		display: flex;
		gap: calc(40 * var(--u));
		align-items: flex-start;
		justify-content: center;
		width: calc(1240 * var(--u));
		max-width: calc(100% - 10vw);
		padding-top: calc(60 * var(--u));
		margin-inline: auto;
	}

	:deep(.pond-line-item) {
		--turn: -2.2deg;

		flex: 1 1 0;

		&:nth-child(2) {
			--turn: 1.4deg;
			--pace: 8.5s;
		}

		&:nth-child(3) {
			--turn: -1deg;
			--pace: 6.4s;
		}
	}

	:deep(.pond-note) {
		padding-bottom: max(36px, 40 * var(--u));
	}
}

@include mq($until: tablet) {
	.service-steps {
		:deep(.pond-line-items) {
			flex-direction: column;
			gap: 84px;
			align-items: stretch;
			width: auto;
			max-width: none;
			padding: 40px 30px 0;
			margin: 0;
		}
	}
}
</style>
