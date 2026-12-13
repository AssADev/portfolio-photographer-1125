<script setup lang="ts">
import type { ProjectQuote } from '#storyblok/helpers/projectPage.ts';

/**
 * What a client said of the project : a museum label among the line's pictures, as high as they are. Looked at, its
 * paper opens as their white frame does (`.project-stage-sheet`, the line's `layout`) ; its words are sized to it
 * (`fitQuote`)
 */
defineProps<{ quote: ProjectQuote }>();
</script>

<template>
	<figure class="project-stage-quote">
		<span class="project-stage-sheet project-stage-quote-paper" aria-hidden="true" />
		<p class="project-stage-quote-kicker" aria-hidden="true">
			<span class="project-stage-quote-mark">“</span>
			<span>{{ $t('projectQuote') }}</span>
		</p>
		<blockquote class="project-stage-quote-words" data-lenis-prevent>
			<p v-for="(paragraph, index) in quote.paragraphs" :key="index">
				<template v-for="(run, rank) in paragraph" :key="rank"
					><em v-if="run.em">{{ run.text }}</em
					><template v-else>{{ run.text }}</template></template
				>
			</p>
		</blockquote>
		<figcaption v-if="quote.author" class="project-stage-quote-author">{{ quote.author }}</figcaption>
	</figure>
</template>

<style scoped lang="scss">
.project-stage-quote {
	position: absolute;
	inset: 0;
	display: flex;
	flex-direction: column;
	padding: clamp(16px, 2vw, 26px) clamp(18px, 2.2vw, 30px);
	margin: 0;
	color: $ink;
}

// (its inset is the line's : it opens once looked at)
.project-stage-quote-paper {
	@include museum-card;

	position: absolute;
	inset: 0;
}

.project-stage-quote-kicker {
	@include caps(10px);

	position: relative;
	display: flex;
	flex: none;
	align-items: flex-start;
	justify-content: space-between;
	margin: 0;
	color: $mute;
}

.project-stage-quote-mark {
	@include romie(400);

	height: 0.3em;
	margin: -0.15em 0 0 -0.09em;
	font-size: clamp(52px, 5vw, 76px);
	font-style: italic;
	line-height: 0.86;
	color: $ink;
	letter-spacing: 0;
}

// (a short one in the middle of its label ; `margin: auto`, not `justify-content` : a long one scrolls from its start)
.project-stage-quote-words {
	@include romie(400);

	position: relative;
	display: flex;
	flex: 1;
	flex-direction: column;
	min-height: 0;
	margin: clamp(16px, 1.6vw, 22px) 0 12px;
	overflow: hidden;
	font-size: var(--words, 20px);
	line-height: 1.24;
	letter-spacing: -0.012em;
	outline: none;

	p {
		margin: 0;
		text-wrap: pretty;

		&:first-child {
			margin-top: auto;
		}

		&:last-child {
			margin-bottom: auto;
		}

		& + p {
			margin-top: 0.6em;
		}
	}

	em {
		font-style: italic;
	}

	// (too long for its label, whatever the size : read by scrolling, fading out at both ends)
	.is-long & {
		padding: 10px 10px 30px 0;
		margin-block: 10px 4px;
		overflow: hidden auto;
		overscroll-behavior: contain;
		touch-action: pan-y;
		scrollbar-color: rgba($ink, 0.25) transparent;
		scrollbar-width: thin;
		mask-image: linear-gradient(180deg, transparent, #000 12px, #000 calc(100% - 32px), transparent);
	}
}

.project-stage-quote-author {
	@include caps(10px);

	position: relative;
	display: flex;
	flex: none;
	gap: 10px;
	align-items: center;

	&::before {
		content: '';
		flex: none;
		width: 22px;
		height: 1px;
		background: rgba($ink, 0.45);
	}
}
</style>
