<script setup lang="ts">
import gsap from 'gsap';
import { nextTick, shallowRef, useTemplateRef, watch } from 'vue';

import { layCard } from '#utils/layCard.ts';
import { CARD_LEAN, useLean } from '#utils/lean.ts';

import Button from '#components/utils/Button.vue';

import type { ProjectPageData } from '#storyblok/helpers/projectPage.ts';

/** The project's museum label, under the line : its number and date, its name, its place, its service's tag */
const { project } = defineProps<{ project: ProjectPageData }>();

/** Longer than this, a name goes on two lines : smaller, the card stays over the bar at the screen's foot */
const TITLE_LONG = 22;

const rootRef = useTemplateRef<HTMLElement>('root');
const cardRef = useTemplateRef<HTMLElement>('card');
const { onMove, onLeave } = useLean(rootRef, { ...CARD_LEAN, x: 8, y: 11 });
let laid = false;
const enter = (timeline: gsap.core.Timeline, at: number) => {
	laid = true;
	return layCard(timeline, cardRef.value, at);
};

/**
 * What the card says : another project (the page staying), its words go up out of the card and its tag folds away ;
 * the card takes the size of the new words, which rise in from under its lower edge, the tag unfolding after
 */
const said = shallowRef(project);
let saying = 0;
watch(
	() => project,
	async (now) => {
		const card = cardRef.value;
		if (!laid || !card || now.href === said.value.href) return void (said.value = now);
		const turn = ++saying;
		const words = () => card.querySelectorAll('[data-word]');
		const tag = () => card.querySelector('[data-tag] .project-stage-label-tag-sheet');
		gsap.killTweensOf([...words(), tag(), card].filter(Boolean));
		card.querySelector<HTMLElement>('.project-stage-label-words')?.style.removeProperty('width');
		card.style.removeProperty('overflow-x');
		await Promise.all([
			gsap.to(words(), { yPercent: -120, opacity: 0, duration: 0.42, ease: 'power2.in', stagger: 0.05 }).then(),
			tag() && gsap.to(tag(), { scale: 0, duration: 0.35, ease: 'power2.in' }).then()
		]);
		if (turn !== saying) return;
		const width = card.offsetWidth;
		const height = card.offsetHeight;
		said.value = now;
		await nextTick();
		// (the new words laid out at once as they will be, the card opening over them : never wrapped to the old width,
		// then unwrapped as it widens ; its exact width, not offsetWidth's rounded one, a pixel short of the title's)
		const block = card.querySelector<HTMLElement>('.project-stage-label-words');
		if (block) block.style.width = getComputedStyle(block).width;
		card.style.overflowX = 'clip';
		gsap.fromTo(
			card,
			{ width, height },
			{
				width: card.offsetWidth,
				height: card.offsetHeight,
				duration: 0.6,
				ease: 'power3.inOut',
				clearProps: 'width,height',
				onComplete: () => {
					block?.style.removeProperty('width');
					card.style.removeProperty('overflow-x');
				}
			}
		);
		gsap.fromTo(
			words(),
			{ yPercent: 120, opacity: 0 },
			{ yPercent: 0, opacity: 1, duration: 0.8, ease: 'power3.out', stagger: 0.07, delay: 0.25, clearProps: 'transform,opacity' }
		);
		if (tag())
			gsap.fromTo(tag(), { scale: 0 }, { scale: 1, duration: 0.7, ease: 'back.out(1.6)', delay: 0.55, clearProps: 'transform' });
	}
);

defineExpose({ enter });
</script>

<template>
	<div ref="root" class="project-stage-label" @pointermove="onMove" @pointerleave="onLeave">
		<div ref="card" class="project-stage-label-card">
			<div class="project-stage-label-words">
				<p class="project-stage-label-number" data-word>
					<span>N° {{ said.number }}</span>
					<span>{{ said.date }}</span>
				</p>
				<h1 class="project-stage-label-title" :class="{ 'is-long': said.title.length > TITLE_LONG }" data-word>{{ said.title }}</h1>
				<p v-if="said.location" class="project-stage-label-meta" data-word>{{ said.location }}</p>
				<p class="sr-only">{{ said.summary }}</p>
			</div>
			<div v-if="said.service" class="project-stage-label-tag" data-tag>
				<span class="project-stage-label-tag-sheet">
					<Button :to="said.serviceHref" theme="dot-dark" :text="said.service" />
				</span>
			</div>
		</div>
	</div>
</template>

<style scoped lang="scss">
.project-stage-label {
	position: absolute;
	top: calc(var(--line-bottom) + clamp(18px, 3vh, 40px));
	left: var(--margin);
	z-index: 1;
	width: max-content;
	min-width: 230px;
	max-width: min(380px, 84vw);
	cursor: auto;
	rotate: -1deg;

	@include mq($until: tablet) {
		top: calc(var(--line-bottom) + 18px);
		left: 50%;
		translate: -50% 0;
	}
}

.project-stage-label-card {
	@include museum-card;

	position: relative;
	transform-origin: 50% 0;
}

// (its words rise from under its lower edge : never seen off it)
.project-stage-label-words {
	padding: 18px 22px 20px;
	overflow: hidden;

	// (low on a phone : its tag well clear of the bar at the screen's foot)
	@include mq($until: tablet) {
		padding: 15px 20px 16px;
	}
}

.project-stage-label-number {
	@include caps(10px);

	display: flex;
	gap: 16px;
	justify-content: space-between;
	margin: 0 0 10px;
	color: $mute;
}

.project-stage-label-title {
	@include romie-36-italic;

	margin: 0 0 4px;
	text-wrap: balance;

	&.is-long {
		@include romie-28-italic;
	}
}

.project-stage-label-meta {
	@include roobert-14;

	margin: 0;
	color: #6b645b;
}

.project-stage-label-tag {
	@include label-tag;
}

.project-stage-label-tag-sheet {
	@include label-tag-sheet;
}
</style>
