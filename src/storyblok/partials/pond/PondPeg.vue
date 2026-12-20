<script setup lang="ts">
import { provide, useTemplateRef } from 'vue';

import { LEANS_AS_ONE, useLean } from '#utils/lean.ts';

/**
 * A wooden clothes peg and what it holds on its line : both lean toward the mouse as one, hinged on the line, which
 * stays where it is
 */
const rootRef = useTemplateRef<HTMLElement>('root');
const { onMove, onLeave } = useLean(rootRef, { x: 5, y: 8, lift: 0, depth: 1100 });
provide(LEANS_AS_ONE, true);

/** Its wood, painted as the pond's reeds and leaves are : flat and matt, a few strokes of the brush over it */
const WOOD =
	'M3.6 1.4C5 .2 8 .5 12 .4s7-.2 8.3 1L22 33.5 21.8 47 20.6 78.6c-2.4 1-5.6.7-8.6.8s-6.2.1-8.4-.7L2.2 47 2 34Z';
const SHADE = 'M3.6 1.4 2 34l.2 13 1.4 31.7c1.2.5 2.5.6 4 .7C6.4 66 7.2 55 6 44S7.6 14 6.2.7C5 .7 4.2.9 3.6 1.4Z';
/** Cut in one piece, its two legs apart : the line is held where they part */
const SLIT = 'M12 45.5C13 47 13.1 60 14.3 79.4L9.9 79.5C10.9 61 11 47 12 45.5Z';
</script>

<template>
	<div ref="root" class="pond-peg" @pointermove="onMove" @pointerleave="onLeave">
		<svg class="pond-peg-wood" viewBox="-4 0 32 80" aria-hidden="true">
			<path class="pond-peg-body" :d="WOOD" />
			<path class="pond-peg-shade" :d="SHADE" />
			<path class="pond-peg-light" d="M16.5 3C18 17 16.4 30 17.3 44S17 66 17.2 75" />
			<path
				class="pond-peg-strokes"
				d="M10 4C11 13 9.2 24 10.2 40M13.4 12C13 21 14 29 13.2 37M8.4 46C8 56 8.4 66 7.6 76"
			/>
			<path class="pond-peg-slit" :d="SLIT" />
		</svg>
		<slot />
	</div>
</template>

<style lang="scss" scoped>
// (the line passes between its jaws, `--held` over what it holds)
.pond-peg {
	position: relative;
	transform-origin: 50% var(--held);
}

.pond-peg-wood {
	position: absolute;
	top: calc(var(--peg) * -0.8);
	left: 50%;
	z-index: 1;
	width: calc(var(--peg) * 0.4);
	height: var(--peg);
	overflow: visible;
	pointer-events: none;
	filter: drop-shadow(0 2px 3px rgb(6 28 38 / 34%));
	rotate: var(--askew, 0deg);
	translate: -50% 0;
}

.pond-peg-body {
	fill: #a88a58;
}

.pond-peg-shade {
	fill: #86683d;
	fill-opacity: 0.75;
}

.pond-peg-light,
.pond-peg-strokes {
	fill: none;
	stroke-linecap: round;
}

.pond-peg-light {
	stroke: #c9ad78;
	stroke-opacity: 0.8;
	stroke-width: 3;
}

.pond-peg-strokes {
	stroke: #7a5d36;
	stroke-opacity: 0.45;
	stroke-width: 1;
}

.pond-peg-slit {
	fill: #4c3a22;
}
</style>
