<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';

import { useLean } from '#utils/lean.ts';
import { PROJECT_WIDTHS, storyblokImage, storyblokSrcset } from '#utils/storyblokImage.ts';

import type { PondPicture } from '#storyblok/helpers/pondPrints.ts';

import { frameShares } from '../../../garden/config';

/** A white print laid on the water : a picture, the page it leads to if it has one ; a few words in its chin (its slot) */
const {
	picture,
	sizes,
	ratio,
	href,
	action,
	eager = false
} = defineProps<{
	picture: PondPicture & { title?: string };
	/** How wide it shows (an `<img>`'s `sizes`) */
	sizes: string;
	/** The shape of its photo (width / height), by default its own */
	ratio?: number;
	href?: string;
	/** What the cursor says over it, if it leads somewhere : by default, to its project */
	action?: string;
	eager?: boolean;
}>();

const rootRef = useTemplateRef<HTMLElement>('root');
const { onMove, onLeave } = useLean(rootRef, { x: 9, y: 12, lift: 0.025, depth: 1000 });

const shape = computed(() => ratio ?? picture.width / picture.height);
const widths = [320, ...PROJECT_WIDTHS.filter((width) => width <= 1440)];
</script>

<template>
	<component
		:is="href ? 'a' : 'div'"
		ref="root"
		class="pond-print"
		:style="frameShares(shape, 1)"
		:draggable="href ? false : undefined"
		:href="href"
		:data-file="href ? picture.file : undefined"
		:data-cursor-label="href ? (action ?? $t('discoverProject')) : undefined"
		:aria-label="href && !$slots.default ? `${$t('pondSeeProject')} : ${picture.title ?? picture.alt}` : undefined"
		@pointermove="onMove"
		@pointerleave="onLeave"
	>
		<img
			v-develop
			class="pond-print-photo"
			:src="storyblokImage(picture.file, 768)"
			:srcset="storyblokSrcset(picture.file, widths)"
			:sizes="sizes"
			:width="picture.width"
			:height="picture.height"
			:style="{ aspectRatio: shape }"
			:alt="picture.alt"
			:loading="eager ? 'eager' : 'lazy'"
			decoding="async"
			draggable="false"
		/>
		<slot />
	</component>
</template>

<style lang="scss" scoped>
.pond-print {
	@include print-on-water;

	position: relative;
	display: block;
	width: 100%;
}

.pond-print-photo {
	display: block;
	width: 100%;
	height: auto;
	object-fit: cover;
}
</style>
