<script setup lang="ts">
import gsap from 'gsap';
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';

import { layCard } from '#utils/layCard.ts';
import { CARD_LEAN, useLean } from '#utils/lean.ts';
import { storyblokImage } from '#utils/storyblokImage.ts';

/** The way back to the garden : a little label, a stack of the project's prints beside its words */
const { href, files } = defineProps<{ href: string; files: string[] }>();

const rootRef = useTemplateRef<HTMLElement>('root');
const cardRef = useTemplateRef<HTMLElement>('card');
const { onMove, onLeave } = useLean(rootRef, { ...CARD_LEAN, x: 15, y: 20, lift: 0.045 });

/** Its prints, at rest : their turn and offset (as in the CSS) */
const PRINTS = [
	{ rotation: -9, x: -2, y: 1 },
	{ rotation: 3, x: 0, y: 0 },
	{ rotation: 8, x: 2, y: 2 }
];

/**
 * Laid down : the label, its prints rising into their places one after the other (the one at the back first), its
 * words, the letters of its title rising
 */
let laid = false;
const enter = (timeline: gsap.core.Timeline, at: number) => {
	const card = cardRef.value;
	if (!card) return;
	laid = true;
	layCard(timeline, card, at, 2.2, false)
		.fromTo(
			card.querySelectorAll('.project-stage-back-prints > span'),
			{
				autoAlpha: 0,
				x: (index) => PRINTS[index].x,
				y: 26,
				scale: 0.82,
				rotation: (index) => PRINTS[index].rotation * 0.4
			},
			{
				autoAlpha: 1,
				x: (index) => PRINTS[index].x,
				y: (index) => PRINTS[index].y,
				scale: 1,
				rotation: (index) => PRINTS[index].rotation,
				duration: 0.85,
				ease: 'back.out(1.4)',
				stagger: 0.12,
				clearProps: 'transform'
			},
			at + 0.2
		)
		.fromTo(
			card.querySelector('.project-stage-back-kicker'),
			{ autoAlpha: 0, y: 16 },
			{ autoAlpha: 1, y: 0, duration: 0.85, ease: 'back.out(1.4)', clearProps: 'transform' },
			at + 0.38
		)
		.fromTo(
			card.querySelectorAll('.project-stage-back-title > span'),
			{ yPercent: 110, rotation: 8 },
			{ yPercent: 0, rotation: 0, duration: 0.8, ease: 'power3.out', stagger: 0.045, clearProps: 'transform' },
			at + 0.45
		);
};

/**
 * Its prints : another project's (the page staying), those there are lifted off, the front one first ; the new ones,
 * once their files are there, rise into their places as when the card was laid
 */
const prints = ref(files.slice(0, 3));
const pile = ref(0);
let piling = 0;
const printsOf = () => [...(cardRef.value?.querySelectorAll<HTMLElement>('.project-stage-back-prints > span') ?? [])];
const wanted = computed(() => files.slice(0, 3).join(' '));
watch(wanted, async () => {
	const now = files.slice(0, 3);
	if (!laid || !cardRef.value) return void (prints.value = now);
	const turn = ++piling;
	const going = printsOf().reverse();
	gsap.killTweensOf(going);
	const loaded = Promise.race([
		Promise.all(now.map((file) => Object.assign(new Image(), { src: storyblokImage(file, 120) }).decode().catch(() => undefined))),
		new Promise((resolve) => setTimeout(resolve, 1200))
	]);
	await Promise.all([
		gsap
			.to(going, { autoAlpha: 0, y: -22, scale: 0.9, rotation: '+=6', duration: 0.4, ease: 'power2.in', stagger: 0.06 })
			.then(),
		loaded
	]);
	if (turn !== piling) return;
	pile.value = turn;
	prints.value = now;
	await nextTick();
	gsap.fromTo(
		printsOf(),
		{ autoAlpha: 0, x: (index) => PRINTS[index].x, y: 26, scale: 0.82, rotation: (index) => PRINTS[index].rotation * 0.4 },
		{
			autoAlpha: 1,
			x: (index) => PRINTS[index].x,
			y: (index) => PRINTS[index].y,
			scale: 1,
			rotation: (index) => PRINTS[index].rotation,
			duration: 0.85,
			ease: 'back.out(1.4)',
			stagger: 0.12,
			clearProps: 'transform'
		}
	);
});

defineExpose({ enter });
</script>

<template>
	<a
		ref="root"
		class="project-stage-back"
		:href="href"
		:aria-label="`${$t('projectBackKicker')} ${$t('projectBack')}`"
		@pointermove="onMove"
		@pointerleave="onLeave"
	>
		<span ref="card" class="project-stage-back-card">
			<span class="project-stage-back-prints" aria-hidden="true">
				<span v-for="file in prints" :key="`${pile}-${file}`">
					<img :src="storyblokImage(file, 120)" alt="" loading="lazy" decoding="async" draggable="false" />
				</span>
			</span>
			<span class="project-stage-back-words" aria-hidden="true">
				<span class="project-stage-back-kicker">{{ $t('projectBackKicker') }}</span>
				<span class="project-stage-back-title">
					<span v-for="(letter, index) in $t('projectBack')" :key="index">{{ letter }}</span>
				</span>
			</span>
		</span>
	</a>
</template>

<style scoped lang="scss">
// (hovered, it leans toward the pointer, its prints fanning out)
.project-stage-back {
	position: absolute;
	top: clamp(20px, 2.6vw, 36px);
	left: var(--margin);
	z-index: 2;
	display: block;
	color: inherit;
	text-decoration: none;
	cursor: pointer;
	rotate: -1.6deg;

	@include hover {
		.project-stage-back-card {
			@include museum-card(3px, 0 22px 40px -22px rgba($eerieBlack, 0.55));
		}

		.project-stage-back-prints > span:nth-child(1) {
			transform: translate3d(-5px, 1px, 0) rotate(-16deg);
		}

		.project-stage-back-prints > span:nth-child(3) {
			transform: translate3d(5px, 1px, 0) rotate(14deg);
		}
	}
}

.project-stage-back-card {
	@include museum-card(3px, 0 14px 30px -20px rgba($eerieBlack, 0.5));

	display: flex;
	gap: 14px;
	align-items: center;
	padding: 10px 16px 10px 12px;

	// (its prints and words rise from under its lower edge : never seen off it)
	overflow: hidden;
	transition: box-shadow 0.6s $power3Out;
}

.project-stage-back-prints {
	position: relative;
	width: 30px;
	height: 34px;

	> span {
		position: absolute;
		inset: 3px 5px;
		background: $sheet;
		border: 2.5px solid $sheet;
		border-bottom-width: 7px;
		border-radius: 1px;
		box-shadow: 0 3px 8px -3px rgba($eerieBlack, 0.45);
		transition: transform 0.6s $power3Out;

		&:nth-child(1) {
			transform: translate3d(-2px, 1px, 0) rotate(-9deg);
		}

		&:nth-child(2) {
			transform: rotate(3deg);
		}

		&:nth-child(3) {
			transform: translate3d(2px, 2px, 0) rotate(8deg);
		}
	}

	img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
}

.project-stage-back-words {
	display: flex;
	flex-direction: column;
	gap: 3px;
}

.project-stage-back-kicker {
	@include caps(8.5px);

	display: flex;
	gap: 7px;
	align-items: center;
	color: $mute;

	&::before {
		content: '';
		width: 12px;
		height: 1px;
		background: currentColor;
		opacity: 0.6;
	}
}

// (its letters rise each in its window)
.project-stage-back-title {
	@include romie(400);

	display: flex;
	font-size: 21px;
	font-style: italic;
	line-height: 1;
	letter-spacing: -0.01em;
	clip-path: inset(-0.1em -0.3em -0.2em);

	> span {
		display: inline-block;
		white-space: pre;
	}
}
</style>
