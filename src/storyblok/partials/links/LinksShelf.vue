<script setup lang="ts">
import gsap from 'gsap';
import { onBeforeUnmount, useTemplateRef } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { layCard } from '#utils/layCard.ts';
import type { TextRun } from '#utils/richTextRuns.ts';

/**
 * A shelf of the gear's own label, a museum label lying in the grass : its title, what it holds. Laid down as its
 * screen comes, once
 */
defineProps<{ title: TextRun[]; description?: string }>();

const cardRef = useTemplateRef<HTMLElement>('card');
let laid = false;
const enter = () => {
	const card = cardRef.value;
	if (laid || !card) return;
	laid = true;
	if (reducedMotion()) return void gsap.set(card, { autoAlpha: 1 });
	layCard(gsap.timeline(), card, 0);
};
const leave = () => {
	if (!laid || reducedMotion()) return;
	gsap.to(cardRef.value ?? [], { autoAlpha: 0, y: 24, duration: 0.45, ease: 'power2.in', overwrite: true });
};
onBeforeUnmount(() => gsap.killTweensOf(cardRef.value ?? []));

defineExpose({ enter, leave });
</script>

<template>
	<div class="links-shelf-place">
		<div ref="card" class="links-shelf">
			<div class="links-shelf-words">
				<h2 class="links-shelf-title" data-word>
					<span v-for="({ text, em }, index) in title" :key="index" :class="{ 'is-em': em }">{{ text }}</span>
				</h2>
				<p v-if="description" class="links-shelf-description" data-word>{{ description }}</p>
			</div>
		</div>
	</div>
</template>

<style lang="scss" scoped>
// (where it lies and how it is turned : its parent's, never what GSAP takes over as it comes)
.links-shelf-place {
	display: flex;
}

// (as wide as what is written on it)
.links-shelf {
	@include museum-card(5px, (0 2px 6px rgb(16 22 4 / 22%), 0 26px 50px -18px rgb(16 22 4 / 60%)));

	position: relative;
	visibility: hidden;
	color: $ink;
}

// (its words rise from under its lower edge : never seen off it)
.links-shelf-words {
	padding: max(18px, var(--unit) * 0.07) max(20px, var(--unit) * 0.08) max(17px, var(--unit) * 0.065);
	overflow: hidden;
}

.links-shelf-title {
	@include romie(400);

	// (its line holds room over its capitals : as much space shows over them as under it)
	margin: -0.22em 0 0;
	font-size: max(30px, var(--unit) * 0.16);
	line-height: 1;
	letter-spacing: -0.015em;
	white-space: pre-wrap;

	.is-em {
		font-style: italic;
	}
}

.links-shelf-description {
	@include roobert-16;

	max-width: 30em;
	margin: max(8px, var(--unit) * 0.03) 0 0;
	font-size: max(12.5px, var(--unit) * 0.04);
	color: $mute;
}
</style>
