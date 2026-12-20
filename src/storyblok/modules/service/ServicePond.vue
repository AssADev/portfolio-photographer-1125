<script setup lang="ts">
import { computed, provide, useTemplateRef } from 'vue';

import { usePondPage } from '#composables/usePondPage.ts';
import type { PondProject } from '#storyblok/helpers/pondPrints.ts';
import type { ServicePageData, ServicePrint } from '#storyblok/helpers/servicePage.ts';
import ServiceContact from '#storyblok/partials/service/ServiceContact.vue';
import ServiceFAQ from '#storyblok/partials/service/ServiceFAQ.vue';
import ServiceHero from '#storyblok/partials/service/ServiceHero.vue';
import ServiceOffers from '#storyblok/partials/service/ServiceOffers.vue';
import ServiceOthers from '#storyblok/partials/service/ServiceOthers.vue';
import ServiceSteps from '#storyblok/partials/service/ServiceSteps.vue';
import ServiceVoices from '#storyblok/partials/service/ServiceVoices.vue';

/** A service, on the pond : its name in the water, then all that is said of it laid on it, or pegged over it */
const { page } = defineProps<{ page: ServicePageData }>();

// (the forms opened from here know what they are about)
provide('serviceName', page.name);

const rootRef = useTemplateRef<HTMLElement>('root');
const isProject = (print: ServicePrint | null): print is PondProject => !!print?.href;
const prints = computed(() => [page.cover, ...page.sides, ...page.souvenirs].filter(isProject));

const { dry, plainWater, ready } = usePondPage(rootRef, { prints: () => prints.value });
</script>

<template>
	<div ref="root" class="service-pond" :class="{ 'is-dry': dry, 'is-plain-water': plainWater }">
		<ServiceHero :page :ready data-component-name="ServiceHero" />
		<ServiceSteps v-if="page.steps.length" :steps="page.steps" :ready data-component-name="ServiceSteps" />
		<ServiceVoices v-if="page.voices.length" :voices="page.voices" :ready data-component-name="ServiceVoices" />
		<ServiceOffers v-if="page.offers.items.length" :page :ready data-component-name="ServiceOffers" />
		<ServiceFAQ v-if="page.faq.sections.length" :faq="page.faq" :ready data-component-name="ServiceFAQ" />
		<ServiceOthers
			v-if="page.others.items.length"
			:others="page.others"
			:ready
			data-component-name="ServiceOthers"
		/>
		<ServiceContact
			v-if="page.booking"
			:prints="page.souvenirs"
			:booking="page.booking"
			:ready
			data-component-name="ServiceContact"
		/>
	</div>
</template>

<style lang="scss" scoped>
// Everything is sized by `--u` : a pixel of a 1440 × 810 screen, never so large that a thing no longer fits its height
.service-pond {
	--u: clamp(0.82px, min(100vw / 1440, 100svh / 810), 1.7px);
	--on-water: #{$card};
	--on-water-shadow: 0 1px 2px rgb(6 28 38 / 30%), 0 2px 22px rgb(6 28 38 / 55%);
	--in-water: transparent;

	position: relative;
	display: flex;
	flex-direction: column;
	gap: calc(350 * var(--u));
	overflow-x: clip;

	@include mq($until: tablet) {
		--u: clamp(0.82px, 100vw / 390, 1.5px);

		gap: 216px;
	}

	// (on a very large screen, what is read grows too, less than the rest)
	@media (width >= 1920px) and (height >= 1000px) {
		--read: calc(0.4px + 0.6 * var(--u));

		:deep(
			:is(
				.pond-note-text,
				.service-hero-facts,
				.service-question-text,
				.service-offer-text,
				.service-offer-items,
				.service-offer-duration
			)
		) {
			font-size: calc(17 * var(--read));
		}

		:deep(
			:is(
				.service-hero-kicker,
				.service-voices-kicker,
				.service-voices-name,
				.service-offer-book,
				.service-faq-subject,
				.service-others-line
			)
		) {
			font-size: calc(12 * var(--read));
		}
	}

	// (no water to write in : on the page's paper)
	&.is-dry {
		--on-water: #{$ink};
		--on-water-shadow: none;
		--in-water: #{$ink};
	}

	&.is-plain-water {
		--on-water: #{$card};
		--in-water: #{$card};
	}

	@media (scripting: none) {
		--on-water: #{$ink};
		--on-water-shadow: none;
		--in-water: #{$ink};
	}
}
</style>
