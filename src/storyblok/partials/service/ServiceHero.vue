<script setup lang="ts">
import { computed } from 'vue';

import TextRuns from '#components/utils/TextRuns.vue';

import type { ServicePageData } from '#storyblok/helpers/servicePage.ts';
import PondAfloat from '#storyblok/partials/pond/PondAfloat.vue';
import PondNote from '#storyblok/partials/pond/PondNote.vue';
import PondPrint from '#storyblok/partials/pond/PondPrint.vue';
import PondWords from '#storyblok/partials/pond/PondWords.vue';
import ServiceFormTag from '#storyblok/partials/service/ServiceFormTag.vue';

/**
 * The first screen of a service, as a poster : its name written in the water (it goes by with the page), three prints
 * fanned under it, its label beside them
 */
const { page, ready } = defineProps<{ page: ServicePageData; ready: boolean }>();

/** About how many letters wide the name is : an « i » takes half the room of an « n », an « m » more */
const widthOf = (letter: string) => (/[\siltfj']/i.test(letter) ? 0.55 : /[\p{Lu}&mw]/u.test(letter) ? 1.35 : 1);
const letters = computed(() =>
	page.title.reduce((sum, { text }) => sum + [...text].reduce((width, letter) => width + widthOf(letter), 0), 0)
);
const LETTERS_A_LINE = 13;
</script>

<template>
	<section class="service-hero" data-scene="scrolls">
		<PondWords :delay="0.9" :ready>
			<p class="service-hero-kicker">{{ $t('service') }}</p>
		</PondWords>
		<h1
			class="service-hero-title"
			:class="{ 'is-long': letters > LETTERS_A_LINE }"
			:style="{ '--letters': letters }"
		>
			<span data-title><TextRuns :runs="page.title" /></span>
			<span class="sr-only"> : {{ page.kind }}</span>
		</h1>
		<div class="service-hero-prints">
			<PondAfloat v-if="page.summary" class="service-hero-about" :delay="1" :ready>
				<PondNote :text="page.summary" />
			</PondAfloat>
			<PondAfloat
				v-for="(print, index) in page.sides"
				:key="print.file"
				class="service-hero-print"
				:class="index ? 'is-right' : 'is-left'"
				:delay="0.75 + index * 0.12"
				:ready
			>
				<PondPrint
					:picture="print"
					:href="print.href"
					:ratio="0.8"
					sizes="(max-width: 767px) 42vw, 18vw"
					eager
				/>
			</PondAfloat>
			<PondAfloat v-if="page.cover" class="service-hero-print is-cover" :delay="0.5" from="bottom" :ready>
				<PondPrint
					:picture="page.cover"
					:href="page.cover.href"
					:ratio="0.8"
					sizes="(max-width: 767px) 56vw, 21vw"
					eager
				/>
			</PondAfloat>
			<PondAfloat class="service-hero-label" :delay="1.2" :ready>
				<PondNote :title="page.from.price" :text="page.from.text">
					<template v-if="page.booking" #tag>
						<ServiceFormTag :link="page.booking" :text="$t('serviceBook')" />
					</template>
				</PondNote>
			</PondAfloat>
		</div>
	</section>
</template>

<style lang="scss" scoped>
.service-hero {
	padding-top: max(96px, 108 * var(--u));
	text-align: center;
}

.service-hero-kicker {
	@include caps(12px, 0.12em);

	margin: 0;
	color: var(--on-water);
	text-shadow: var(--on-water-shadow);
}

.service-hero-title {
	@include romie(400, none, -0.02em);

	position: relative;
	margin: calc(22 * var(--u)) 0 0;

	// (as large as the longest of them lets it be on its line)
	font-size: min(164 * var(--u), 165vw / var(--letters));
	line-height: 0.95;

	// (written in the water, unless there is none)
	color: var(--in-water);
	white-space: nowrap;

	:deep(em) {
		font-style: italic;
	}
}

.service-hero-prints {
	position: relative;
	display: flex;
	align-items: flex-start;
	justify-content: center;
	margin-top: calc(58 * var(--u));
	text-align: left;
}

.service-hero-print {
	flex: none;
	width: calc(232 * var(--u));

	&.is-left {
		--turn: -7deg;
		--x: -1;

		order: 0;
		margin: calc(40 * var(--u)) calc(-30 * var(--u)) 0 0;
	}

	&.is-cover {
		--turn: 1deg;
		--pace: 10s;

		z-index: 1;
		order: 1;
		width: calc(276 * var(--u));
	}

	&.is-right {
		--turn: 6deg;
		--x: 1;
		--pace: 8s;

		order: 2;
		margin: calc(30 * var(--u)) 0 0 calc(-30 * var(--u));
	}
}

.service-hero-label {
	--turn: 3deg;
	--x: 1;
	--pace: 11s;

	position: absolute;
	top: calc(70 * var(--u));
	left: min(50% + 272 * var(--u), 100% - max(226px, 252 * var(--u)) - 20px);
	z-index: 2;
	width: max(226px, 252 * var(--u));

	:deep(.pond-note) {
		padding-bottom: 40px;
	}

	:deep(.pond-note-title) {
		margin-bottom: 8px;
		font-size: max(28px, 30 * var(--u));
	}

	:deep(.pond-note-text) {
		@include roobert-16;
	}
}

// (on the other side of the prints, lower)
.service-hero-about {
	--turn: -3deg;
	--x: -1;
	--pace: 9.5s;

	position: absolute;
	top: calc(212 * var(--u));
	right: min(50% + 262 * var(--u), 100% - max(250px, 286 * var(--u)) - 20px);
	z-index: 2;
	width: max(250px, 286 * var(--u));

	:deep(.pond-note-text) {
		@include roobert-16;
	}
}

// On a phone : the two on either side go past the screen's edges, the label on the middle one
@include mq($until: tablet) {
	.service-hero {
		padding-top: 92px;
	}

	.service-hero-title {
		font-size: min(82 * var(--u), 159vw / var(--letters));
		line-height: 0.92;

		// (a long name on two lines, its « & » opening the second)
		&.is-long {
			font-size: calc(82 * var(--u));
			white-space: normal;
		}
	}

	.service-hero-prints {
		margin-top: 126px;
		margin-bottom: 110px;
	}

	.service-hero-print {
		width: 44vw;

		&.is-left {
			margin: 46px -9vw 0 0;
		}

		&.is-cover {
			width: 52vw;
		}

		&.is-right {
			margin: 34px 0 0 -9vw;
		}
	}

	.service-hero-about {
		--turn: -2deg;

		inset: auto auto calc(100% - 26px) 50%;
		width: 296px;
		margin-left: -148px;
	}

	.service-hero-label {
		top: calc(100% - 46px);
		left: 50%;
		width: 250px;
		margin-left: -125px;
	}
}
</style>
