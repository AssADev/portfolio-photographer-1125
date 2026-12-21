<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import { useTemplateRef } from 'vue';

import { formIdOf } from '#utils/link.ts';
import { trackFormOpenClick } from '#utils/tracking.ts';

import Button from '#components/utils/Button.vue';
import Icon from '#components/utils/Icon.vue';

import { $global } from '#stores/global.ts';
import type { ServiceOffer, ServicePageData } from '#storyblok/helpers/servicePage.ts';
import PondAfloat from '#storyblok/partials/pond/PondAfloat.vue';
import PondHeading from '#storyblok/partials/pond/PondHeading.vue';
import ServiceOffersSummary from '#storyblok/partials/service/ServiceOffersSummary.vue';
import ServicePrice from '#storyblok/partials/service/ServicePrice.vue';

/** The offers of a service, each on its label ; everything they hold, side by side, in a panel */
const { page } = defineProps<{ page: ServicePageData; ready: boolean }>();

const summaryRef = useTemplateRef('summary');

/** The form opens on the offer picked */
const book = (event: MouseEvent, { title, price, duration }: ServiceOffer) => {
	$global.setKey('booking', { service: page.name, offer: { title, price, duration } });
	trackFormOpenClick(event, { formId: formIdOf(page.booking?.link) });
};

/** Side by side (one over the other under it) : the middle one comes from below, the others each from its side */
const sideBySide = useMediaQuery('(width >= 1024px)');
</script>

<template>
	<section class="service-offers">
		<div class="service-offers-head">
			<PondHeading :title="page.offers.title" :text="page.offers.text" :ready>
				<template #tag>
					<Button
						theme="dot-dark"
						aria-haspopup="dialog"
						:text="$t('serviceCompareOffers')"
						@click="summaryRef?.open()"
					/>
				</template>
			</PondHeading>
		</div>
		<ul class="service-offers-cards">
			<li v-for="(offer, index) in page.offers.items" :key="offer.id">
				<PondAfloat
					class="service-offers-card"
					:style="{ '--x': index - 1, '--pace': `${9 + index}s` }"
					:delay="index * 0.08"
					:from="sideBySide && index === 1 ? 'bottom' : 'side'"
					:ready
				>
					<article class="service-offer" :class="{ 'is-popular': offer.isPopular }">
						<div class="service-offer-head">
							<h3 class="service-offer-title" data-written>{{ offer.title }}</h3>
							<p class="service-offer-text" data-written>{{ offer.text }}</p>
							<p class="service-offer-price">
								<span data-written><ServicePrice :price="offer.price" /></span>
								<span class="service-offer-duration" data-written>{{ offer.duration }}</span>
							</p>
						</div>
						<ul class="service-offer-items">
							<li v-for="item in offer.items" :key="item" data-rule>
								<Icon name="checkmark" aria-hidden="true" data-unrolled />
								<span data-written>{{ item }}</span>
							</li>
						</ul>
						<Button
							v-if="page.booking"
							class="service-offer-book"
							data-unrolled
							:link="page.booking.link"
							@click="book($event, offer)"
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

	&.is-popular {
		@include museum-card(5px, $water-shadow, $whiteChoco);
	}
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
}

.service-offer-price {
	@include label-price;

	position: relative;
	justify-content: space-between;
	margin: max(20px, 24 * var(--u)) 0 max(12px, 14 * var(--u));
}

.service-offer-duration {
	@include roobert-16;

	color: $mute;
}

.service-offer-items {
	@include roobert-16;

	padding: 0;
	margin: 0;
	list-style: none;

	li {
		@include drawn-rule($opacity: 0.12);

		display: flex;
		gap: 14px;
		align-items: center;
		padding: max(12px, 14 * var(--u)) 0;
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
		background: #45433f;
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
