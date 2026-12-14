<script setup lang="ts">
import gsap from 'gsap';
import { SplitText } from 'gsap/SplitText';
import { computed, inject, onBeforeUnmount, useTemplateRef } from 'vue';

import { animations } from '#utils/Animations.ts';
import { type Arrival, ON_ARRIVAL } from '#utils/afloat.ts';
import { CARD_LEAN, useLean } from '#utils/lean.ts';

import Button from '#components/utils/Button.vue';

/**
 * A museum's label on the water : a few words, perhaps its own title (its words between asterisks in italics), a dark
 * tag at its foot, a button. It comes blank ; nearly still, its lines rise on it one after the other, each from under
 * its own foot, then its tag or its button unrolls
 */
const { title = '' } = defineProps<{ title?: string; text: string; tag?: string }>();

const titleRuns = computed(() => title.split('*').map((text, index) => ({ text, em: index % 2 === 1 })));

const rootRef = useTemplateRef<HTMLElement>('root');
const { onMove, onLeave } = useLean(rootRef, { ...CARD_LEAN, x: 7, y: 9 });

/** Between two lines (s) */
const LINE_APART = 0.09;
let split: SplitText | undefined;
const write: Arrival = (timeline, at) => {
	const root = rootRef.value;
	if (!root) return;
	split = new SplitText(root.querySelectorAll('.biography-note-title, .biography-note-text'), {
		type: 'lines',
		mask: 'lines',
		linesClass: 'biography-note-line'
	});
	const { lines } = split;
	// (hidden until then : the label comes blank)
	gsap.set(lines, { yPercent: 130, rotation: 6, transformOrigin: '0 50%' });
	timeline.to(
		lines,
		{ yPercent: 0, rotation: 0, duration: 1.1, ease: 'power4.out', stagger: LINE_APART, onComplete: () => split?.revert() },
		at
	);
	const button = root.querySelector<HTMLElement>('.partials-button');
	if (button) timeline.add(animations['reveal-button-dot'](button, {}), at + 0.1 + lines.length * LINE_APART);
};
inject(ON_ARRIVAL, undefined)?.(write);
onBeforeUnmount(() => split?.kill());
</script>

<template>
	<div ref="root" class="biography-note" @pointermove="onMove" @pointerleave="onLeave">
		<p v-if="title" class="biography-note-title">
			<template v-for="(run, rank) in titleRuns" :key="rank"
				><em v-if="run.em">{{ run.text }}</em
				><template v-else>{{ run.text }}</template></template
			>
		</p>
		<p class="biography-note-text">{{ text }}</p>
		<div v-if="$slots.default" class="biography-note-action"><slot /></div>
		<div v-if="tag" class="biography-note-tag">
			<Button is="span" theme="dot-dark" :text="tag" />
		</div>
	</div>
</template>

<style lang="scss" scoped>
.biography-note {
	@include museum-card(5px, $water-shadow);

	position: relative;
	padding: clamp(22px, 1.9vw, 32px) clamp(22px, 2vw, 34px);
	color: $ink;
}

.biography-note-text {
	@include roobert-18;

	margin: 0;
	text-wrap: pretty;
}

.biography-note-title {
	@include romie-36;

	margin: 0 0 14px;
	line-height: 1.1;
	text-wrap: balance;

	em {
		font-style: italic;
	}
}

// (its lines as they rise : room round each for its letters' tails, none of it cut ; each as high as it will be once whole
// again, the room over it given back under it : two margins under zero would not add up)
.biography-note :deep(.biography-note-line-mask) {
	position: relative;
	top: -0.14em;
	padding: 0.14em 0.1em 0.2em;
	margin: 0 -0.1em -0.34em;
}

.biography-note-action {
	margin-top: 20px;
}

.biography-note-tag {
	@include label-tag(10%);
	@include label-tag-sheet(62%);

	display: flex;

	// (it leads nowhere : it does not answer the mouse)
	pointer-events: none;
}
</style>
