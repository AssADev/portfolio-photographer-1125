<script setup lang="ts">
import { useTemplateRef } from 'vue';

import { formIdOf } from '#utils/link.ts';
import { trackFormOpenClick } from '#utils/tracking.ts';

import Button from '#components/utils/Button.vue';
import Icon from '#components/utils/Icon.vue';

import type { ServicePageData } from '#storyblok/helpers/servicePage.ts';
import PondAfloat from '#storyblok/partials/pond/PondAfloat.vue';
import PondHeading from '#storyblok/partials/pond/PondHeading.vue';
import RingsOnPaper from '#storyblok/partials/pond/RingsOnPaper.vue';
import ServiceOffersSummary from '#storyblok/partials/service/ServiceOffersSummary.vue';

/** The offers of a service, each on its label ; everything they hold, side by side, in a panel */
defineProps<{ page: ServicePageData; ready: boolean }>();

const summaryRef = useTemplateRef('summary');
</script>

<template>
	<section class="service-offers">
		<div class="service-offers-head">
			<PondHeading :title="page.offers.title" :text="page.offers.text" :ready />
			<div class="service-offers-tabs" data-sheet="flat">
				<span class="service-offers-tab is-there">{{ $t('serviceOffersTab') }}</span>
				<button type="button" class="service-offers-tab" aria-haspopup="dialog" @click="summaryRef?.open()">
					{{ $t('serviceSummaryTab') }}
				</button>
			</div>
		</div>
		<ul class="service-offers-cards">
			<li v-for="(offer, index) in page.offers.items" :key="offer.id">
				<PondAfloat
					class="service-offers-card"
					:class="{ 'is-popular': offer.isPopular }"
					:style="{ '--x': index - 1, '--pace': `${9 + index}s` }"
					:delay="index * 0.12"
					from="side"
					:ready
				>
					<article class="service-offer">
						<p v-if="offer.isPopular" class="service-offer-tag">{{ $t('servicePopular') }}</p>
						<RingsOnPaper />
						<div class="service-offer-head">
							<h3 class="service-offer-title">{{ offer.title }}</h3>
							<p class="service-offer-text">{{ offer.text }}</p>
							<p class="service-offer-price">
								<span>{{ offer.price }}<small>€</small></span>
								<span class="service-offer-duration">/{{ offer.duration }}h</span>
							</p>
						</div>
						<ul class="service-offer-items">
							<li v-for="item in offer.items" :key="item">
								<Icon name="checkmark" aria-hidden="true" />
								<span>{{ item }}</span>
							</li>
						</ul>
						<Button
							v-if="page.booking"
							class="service-offer-book"
							:link="page.booking.link"
							@click="trackFormOpenClick($event, { formId: formIdOf(page.booking.link) })"
						>
							{{ page.booking.label || $t('bookYourPhotoSession') }}
						</Button>
					</article>
				</PondAfloat>
			</li>
		</ul>
		<ServiceOffersSummary ref="summary" :overview="page.overview" :offers="page.offers.items" />
	</section>
</template>

<style lang="scss" scoped>
.service-offers {
	width: calc(1240 * var(--u));
	max-width: calc(100% - 8vw);
	margin-inline: auto;
}

.service-offers-head {
	margin-bottom: calc(88 * var(--u));

	:deep(.pond-heading-title) {
		max-width: 9.5em;
	}
}

.service-offers-tabs {
	display: flex;
	gap: 8px;
	margin-top: calc(44 * var(--u));
}

.service-offers-tab {
	@include caps(12px, 0.08em);
	@include a11y-focus(3px);

	position: relative;
	padding: 12px 16px;
	color: $white;
	background: rgb(16 44 50 / 62%);
	border-radius: 3px;
	transition: background 0.4s $power2Out;

	@include hover {
		&:not(.is-there) {
			background: rgb(16 44 50 / 92%);
		}
	}

	&.is-there {
		color: $ink;
		background: $whiteChoco;
	}
}

.service-offers-cards {
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: calc(44 * var(--u));
	align-items: start;
	padding: 0;
	margin: 0;
	list-style: none;

	& > li:nth-child(1) {
		--turn: -1.2deg;

		padding-top: calc(16 * var(--u));
	}

	& > li:nth-child(2) {
		--turn: 0.6deg;

		margin-top: calc(-24 * var(--u));
	}

	& > li:nth-child(3) {
		--turn: 1.4deg;

		padding-top: calc(30 * var(--u));
	}
}

.service-offer {
	@include museum-card(5px, $water-shadow);

	position: relative;
	padding: max(26px, 32 * var(--u)) max(24px, 30 * var(--u)) max(24px, 30 * var(--u));
	color: $ink;
}

.service-offer-tag {
	@include paper-tag;

	margin: 0;
}

.service-offer-head {
	position: relative;
}

.service-offer-title {
	@include romie(400, none, -0.01em);

	position: relative;
	margin: 0;
	font-size: max(42px, 54 * var(--u));
	font-style: italic;
	line-height: 1;
}

.service-offer-text {
	@include roobert-16;

	position: relative;
	min-height: 3em;
	margin: 12px 0 0;
	text-wrap: pretty;
}

.service-offer-price {
	@include roobert(400, none, -0.03em);

	position: relative;
	display: flex;
	gap: 10px;
	align-items: baseline;
	margin: max(22px, 28 * var(--u)) 0 max(14px, 18 * var(--u));
	font-size: max(52px, 64 * var(--u));
	line-height: 1;

	small {
		font-size: 0.42em;
	}
}

.service-offer-duration {
	font-size: 0.38em;
	color: $mute;
	letter-spacing: 0;
}

.service-offer-items {
	@include roobert-16;

	padding: 0;
	margin: 0;
	list-style: none;

	li {
		display: flex;
		gap: 14px;
		align-items: center;
		padding: max(12px, 14 * var(--u)) 0;
		border-top: 1px solid rgba($ink, 0.12);
	}

	svg {
		flex: none;
		width: 20px;
		height: 20px;
		color: $eerieBlack;
	}
}

.service-offer-book {
	@include roobert(500, uppercase, 0.04em);
	@include a11y-focus(3px);

	position: relative;
	display: block;
	width: 100%;
	padding: 17px;
	margin-top: 10px;
	font-size: 13px;
	line-height: 1;
	color: $card;
	text-align: center;
	background: $eerieBlack;
	border-radius: 3px;
	transition: background 0.4s $power2Out;

	@include hover {
		background: #000;
	}
}

@include mq($until: desktop) {
	.service-offers-cards {
		grid-template-columns: minmax(0, 440px);
		gap: 44px;
		justify-content: center;

		& > li {
			padding: 0 !important;
			margin: 0 !important;
		}
	}
}

@include mq($until: tablet) {
	.service-offers {
		width: auto;
		max-width: none;
		padding-inline: 22px;
	}

	.service-offers-head {
		margin-bottom: 48px;
	}

	.service-offer-text {
		min-height: 0;
	}
}
</style>
