<script setup lang="ts">
import gsap from 'gsap';
import type { SplitText } from 'gsap/SplitText';
import { onBeforeUnmount, ref, useTemplateRef } from 'vue';

import { THROWN } from '#utils/afloat.ts';
import { reducedMotion } from '#utils/device.ts';
import { TURNING, clearWords, writeWords } from '#utils/pondWords.ts';

import TextRuns from '#components/utils/TextRuns.vue';

import { useArrival } from '#composables/useArrival.ts';
import { fitIn } from '#storyblok/helpers/pondPrints.ts';
import type { ServiceVoice } from '#storyblok/helpers/servicePage.ts';
import PondAfloat from '#storyblok/partials/pond/PondAfloat.vue';
import PondPrint from '#storyblok/partials/pond/PondPrint.vue';
import PondWords from '#storyblok/partials/pond/PondWords.vue';

/**
 * What clients said, one at a time, large, the prints of their own session thrown on the water around it. From one to
 * another, the words go up line by line and the prints fly off, each past its side, as the next ones come
 */
const { voices, ready } = defineProps<{ voices: ServiceVoice[]; ready: boolean }>();

const rootRef = useTemplateRef<HTMLElement>('root');
const quoteRefs = useTemplateRef<HTMLElement[]>('quotes');
/** The one there (none before they come in sight) */
const current = ref(-1);
const here = ref(false);

/** When the next words begin to rise, and the next prints to come, those there on their way off (s) */
const WORDS_AFTER = 0.42;
const PRINTS_AFTER = 0.34;
const PRINTS_APART = 0.15;
/** Their names come after the first words (s) */
const NAMES_AFTER = 0.15;
/** How many prints at most around each */
const PRINTS = 3;

/** Each quote's lines, and what moves them */
type Writing = { timeline: gsap.core.Timeline; split: SplitText };
const writings = new Map<HTMLElement, Writing>();
const wordsOf = (quote: HTMLElement) => quote.querySelectorAll('p');

const write = (quote: HTMLElement, at: number) => {
	gsap.set(quote, { autoAlpha: 1 });
	if (reducedMotion()) return 0;
	const timeline = gsap.timeline();
	writings.set(quote, { timeline, split: writeWords(timeline, wordsOf(quote), at, TURNING) });
	return timeline.duration();
};
const clear = (quote: HTMLElement) => {
	if (reducedMotion()) {
		gsap.set(quote, { autoAlpha: 0 });
		return;
	}
	const timeline = gsap.timeline();
	const split = clearWords(timeline, wordsOf(quote), 0);
	timeline.set(quote, { autoAlpha: 0 }).call(() => split.revert());
	writings.set(quote, { timeline, split });
};

/** On the way from one to another : no other can be picked until the words and the prints are there */
const turning = ref(false);
let turned: gsap.core.Tween | undefined;

const show = (index: number) => {
	if (!here.value || turning.value || index === current.value) return;
	const before = quoteRefs.value?.[current.value];
	const next = quoteRefs.value?.[index];
	current.value = index;
	if (before) clear(before);
	const written = next ? write(next, before ? WORDS_AFTER : 0) : 0;
	if (reducedMotion()) return;
	const prints = Math.min(voices[index].pictures.length, PRINTS);
	const landed = prints ? (before ? PRINTS_AFTER : 0) + (prints - 1) * PRINTS_APART + THROWN : 0;
	turning.value = true;
	turned = gsap.delayedCall(Math.max(written, landed), () => (turning.value = false));
};

useArrival(
	() => (rootRef.value ? [rootRef.value] : []),
	() => ready,
	() => {
		here.value = true;
		show(0);
	}
);
onBeforeUnmount(() => {
	turned?.kill();
	writings.forEach(({ timeline, split }) => {
		timeline.kill();
		split.revert();
	});
});

/** The first prints come as soon as they are seen, the others once those there have left */
const changed = ref(false);
const pick = (index: number) => {
	if (turning.value) return;
	changed.value = true;
	show(index);
};

/** How many letters fill the quote at its full size : a longer one is written smaller */
const FULL = 230;
const fitOf = ({ length }: ServiceVoice) => Math.max(0.58, Math.min(1, Math.sqrt(FULL / length)));

const isWide = ({ width, height }: { width: number; height: number }) => width > height;
</script>

<template>
	<section ref="root" class="service-voices" :aria-label="$t('serviceVoices')">
		<PondWords :ready>
			<h2 class="service-voices-kicker" data-written>{{ $t('serviceVoices') }}</h2>
		</PondWords>
		<div class="service-voices-prints">
			<template v-for="(voice, index) in voices" :key="voice.id">
				<PondAfloat
					v-for="(picture, rank) in voice.pictures.slice(0, PRINTS)"
					:key="picture.file"
					class="service-voices-print"
					:class="[`is-at-${rank}`, { 'is-wide': isWide(picture), 'is-odd': index % 2 }]"
					:style="{ '--pace': `${8 + rank * 1.5}s`, '--fit': fitIn(picture, isWide(picture) ? 1.3 : 0.8) }"
					:aria-hidden="index !== current || undefined"
					:delay="(changed ? PRINTS_AFTER : 0) + rank * PRINTS_APART"
					:shown="index === current"
					:ready
					thrown
				>
					<PondPrint :picture sizes="(max-width: 767px) 42vw, 20vw" :eager="here" />
				</PondAfloat>
			</template>
		</div>
		<div class="service-voices-words" data-sheet="flat">
			<div class="service-voices-quotes">
				<figure
					v-for="(voice, index) in voices"
					:key="voice.id"
					ref="quotes"
					class="service-voices-quote"
					:style="{ '--fit': fitOf(voice) }"
					:aria-hidden="here && index !== current ? true : undefined"
				>
					<p class="service-voices-mark" aria-hidden="true">“</p>
					<blockquote>
						<p v-for="(paragraph, rank) in voice.paragraphs" :key="rank"><TextRuns :runs="paragraph" /></p>
					</blockquote>
					<figcaption class="sr-only">{{ voice.author }}</figcaption>
				</figure>
			</div>
			<PondWords class="service-voices-names" :delay="NAMES_AFTER" :ready>
				<span
					v-if="voices.length === 1"
					class="service-voices-name is-there"
					data-unrolled
					aria-hidden="true"
					>{{ voices[0].author }}</span
				>
				<button
					v-for="(voice, index) in voices.length > 1 ? voices : []"
					:key="voice.id"
					data-unrolled
					type="button"
					class="service-voices-name"
					:class="{ 'is-there': index === Math.max(current, 0) }"
					:aria-pressed="index === Math.max(current, 0)"
					:aria-disabled="turning || undefined"
					:aria-label="$t('serviceVoicesOf', { name: voice.author })"
					@click="pick(index)"
				>
					{{ voice.author }}
				</button>
			</PondWords>
		</div>
	</section>
</template>

<style lang="scss" scoped>
.service-voices {
	position: relative;
	width: calc(1240 * var(--u));
	max-width: calc(100% - 8vw);
	min-height: calc(600 * var(--u));
	margin-inline: auto;
}

.service-voices-kicker {
	@include caps(12px, 0.12em);

	margin: 0;
	color: var(--on-water);
	text-align: center;
	text-shadow: var(--on-water-shadow);
}

.service-voices-words {
	position: relative;
	width: 58%;
	margin: calc(34 * var(--u)) auto 0;
}

// (one on the other, its lines each behind its own edge)
.service-voices-quotes {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	align-items: center;
}

.service-voices-quote {
	@include romie(400, none, -0.01em);

	visibility: hidden;
	grid-area: 1 / 1;
	margin: 0;
	font-size: max(27px, 46 * var(--u) * var(--fit));
	line-height: 1.14;
	color: var(--on-water);
	text-align: center;
	text-shadow: var(--on-water-shadow);

	p {
		margin: 0;

		& + p {
			margin-top: 0.4em;
		}
	}

	:deep(em) {
		font-style: italic;
	}

	// (over what they said, rising with it : a line no higher than the mark itself)
	.service-voices-mark {
		margin: 0.12em 0 -0.06em;
		font-size: 3em;
		font-style: italic;
		line-height: 0.36;
	}

	@media (scripting: none) {
		visibility: visible;
		grid-area: auto;
	}
}

.service-voices-names {
	display: flex;
	flex-wrap: wrap;
	gap: 10px;
	justify-content: center;
	margin: calc(40 * var(--u)) 0 0;
}

.service-voices-name {
	@include caps(12px, 0.08em);
	@include a11y-focus(3px);

	position: relative;
	padding: 10px 14px;
	color: $white;
	background: rgb(16 44 50 / 62%);
	border-radius: 3px;
	transition:
		background 0.4s $power2Out,
		color 0.4s $power2Out;

	&.is-there {
		color: $ink;
		background: $whiteChoco;
	}
}

// Where each lies : its middle, from the middle of the section, how wide it is and how much it is turned
.service-voices-print {
	--size: 1;

	position: absolute;
	top: calc(50% + var(--down) * var(--u));
	left: calc(50% + var(--across) * var(--u));
	width: calc(var(--wide) * var(--size) * var(--fit) * var(--u));
	translate: -50% -50%;

	&.is-wide {
		--size: 1.04;
	}

	&.is-at-0 {
		--across: -540;
		--down: -84;
		--wide: 256;
		--turn: -11deg;
	}

	&.is-at-1 {
		--across: -452;
		--down: 192;
		--wide: 158;
		--turn: 13deg;
	}

	&.is-at-2 {
		--across: 546;
		--down: 52;
		--wide: 244;
		--turn: 9deg;
	}

	&.is-odd {
		&.is-at-0 {
			--across: -538;
			--down: 130;
			--wide: 240;
			--turn: -8deg;
		}

		&.is-at-1 {
			--across: 462;
			--down: -186;
			--wide: 166;
			--turn: -13deg;
		}

		&.is-at-2 {
			--across: 552;
			--down: 92;
			--wide: 256;
			--turn: 10deg;
		}

		@media (scripting: none) {
			display: none;
		}
	}

	// (less room on either side of the words)
	@include mq($until: desktop) {
		--size: 0.68;

		left: calc(50% + var(--across) * 0.86 * var(--u));

		&.is-wide {
			--size: 0.7;
		}
	}
}

// On a phone : the prints over the words, from one edge of the screen to the other
@include mq($until: tablet) {
	.service-voices {
		width: auto;
		max-width: none;
		min-height: 0;
		padding-inline: 24px;
	}

	.service-voices-prints {
		position: relative;
		height: calc(224 * var(--u));
		margin-top: 22px;
	}

	.service-voices-print {
		--size: 1;

		left: calc(50% + var(--across) * var(--u));

		&.is-wide {
			--size: 1.04;
		}

		&.is-at-0 {
			--across: -110;
			--down: -6;
			--wide: 144;
		}

		&.is-at-1 {
			--across: 4;
			--down: 32;
			--wide: 98;
		}

		&.is-at-2 {
			--across: 108;
			--down: -18;
			--wide: 138;
		}

		&.is-odd {
			&.is-at-0 {
				--across: -98;
				--down: -22;
				--wide: 144;
			}

			&.is-at-1 {
				--across: 26;
				--down: 30;
				--wide: 98;
			}

			&.is-at-2 {
				--across: 116;
				--down: 2;
				--wide: 136;
			}
		}
	}

	.service-voices-words {
		width: auto;
		margin-top: 16px;
	}

	.service-voices-quote {
		font-size: max(23px, 33px * var(--fit));
	}
}
</style>
