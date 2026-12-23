<script setup lang="ts">
import gsap from 'gsap';
import { onBeforeUnmount, useTemplateRef, watch } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { letterPainter, offsetIn } from '#utils/paintLetters.ts';
import type { TextRun } from '#utils/richTextRuns.ts';

import { lawnWriting } from '../../../garden/lawnWriting';

/**
 * Their name, as large as the screen takes it, written on the lawn : its letters rise from the grass one after the
 * other once it has spread. Cream, its shadow deeper on the snow by day (`snowy`) ; in
 * ink where there is no lawn (`plain`). On the garden's lawn (`drawn`), the garden draws it, the leaves and the flowers
 * over it : its letters here only lay it out and move, unseen, painted for it on each change
 */
const { name, drawn } = defineProps<{ name: TextRun[]; snowy: boolean; plain: boolean; drawn: boolean }>();

const rootRef = useTemplateRef<HTMLElement>('root');
const words = name
	.flatMap(({ text, em }) => text.split(/(?<=\s)/).map((word) => ({ letters: [...word.trim()], em })))
	.filter(({ letters }) => letters.length);
const whole = words.map(({ letters }) => letters.join('')).join(' ');

const letters = () => rootRef.value?.querySelectorAll<HTMLElement>('.links-name-letter') ?? [];

let painter: ReturnType<typeof letterPainter> | null = null;
const paint = () => {
	if (!painter?.paint()) return;
	const frame = rootRef.value?.offsetParent;
	if (frame instanceof HTMLElement) {
		const { offsetWidth: wide, offsetHeight: high } = frame;
		const shown = rootRef.value?.querySelectorAll<HTMLElement>('.links-name-word') ?? [];
		lawnWriting.words = [...shown].map((word) => {
			const [x, y] = offsetIn(word, frame);
			return [x / wide, y / high, word.offsetWidth / wide, word.offsetHeight / high];
		});
	}
	lawnWriting.canvas = painter.canvas;
	lawnWriting.version++;
};
const stopPainting = () => {
	gsap.ticker.remove(paint);
	if (painter && lawnWriting.canvas === painter.canvas) lawnWriting.canvas = null;
	painter = null;
};
watch(
	() => drawn,
	(now) => {
		const frame = rootRef.value?.offsetParent;
		if (!now || !(frame instanceof HTMLElement)) return stopPainting();
		painter ??= letterPainter(frame, letters);
		gsap.ticker.add(paint);
	},
	{ flush: 'post' }
);
const enter = () => {
	if (reducedMotion()) return void gsap.set(letters(), { autoAlpha: 1 });
	gsap.fromTo(
		letters(),
		{ autoAlpha: 0, yPercent: 34, rotation: 5 },
		{ autoAlpha: 1, yPercent: 0, rotation: 0, duration: 1.5, ease: 'power3.out', stagger: 0.07, overwrite: true }
	);
};
const leave = () => {
	if (reducedMotion()) return;
	gsap.to(letters(), {
		autoAlpha: 0,
		yPercent: 22,
		duration: 0.5,
		ease: 'power2.in',
		stagger: 0.025,
		overwrite: true
	});
};
onBeforeUnmount(() => {
	gsap.killTweensOf(letters());
	stopPainting();
});

defineExpose({ enter, leave });
</script>

<template>
	<h1 ref="root" class="links-name" :class="{ 'is-snowy': snowy, 'is-plain': plain, 'is-drawn': drawn }">
		<span class="sr-only">{{ whole }}</span>
		<span
			v-for="(word, rank) in words"
			:key="rank"
			class="links-name-word"
			:class="[`is-${rank ? 'last' : 'first'}`, { 'is-em': word.em }]"
			aria-hidden="true"
		>
			<span v-for="(letter, index) in word.letters" :key="index" class="links-name-letter">{{ letter }}</span>
		</span>
	</h1>
</template>

<style lang="scss" scoped>
.links-name {
	@include romie(400);

	margin: 0;
	line-height: 0.8;
	color: #f4eee0;
	letter-spacing: -0.02em;

	// (the garden shows it : its letters still move here, as they are painted for it)
	&.is-drawn {
		opacity: 0;
	}
}

.links-name-word {
	position: absolute;
	white-space: nowrap;

	&.is-em {
		font-style: italic;
	}
}

.links-name-letter {
	display: inline-block;
	visibility: hidden;
	text-shadow:
		0 0.012em 0.02em rgb(14 22 4 / 45%),
		0 0.05em 0.13em rgb(14 22 4 / 42%);
	transition:
		color 3s linear,
		text-shadow 3s linear;

	@media (scripting: none) {
		visibility: visible;
		color: $ink;
		text-shadow: none;
	}

	.is-plain & {
		color: $ink;
		text-shadow: none;
		transition: none;
	}

	.is-snowy & {
		color: #fffdf7;
		text-shadow:
			0 0.01em 0.018em rgb(24 34 46 / 80%),
			0 0.03em 0.1em rgb(24 34 46 / 75%),
			0 0.06em 0.3em rgb(24 34 46 / 45%);
	}
}
</style>
