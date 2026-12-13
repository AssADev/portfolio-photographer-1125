<script setup lang="ts">
import { useTemplateRef } from 'vue';

import { useLean } from '#utils/lean.ts';
import { PROJECT_WIDTHS, storyblokImage, storyblokSrcset } from '#utils/storyblokImage.ts';

import type { BiographyPicture } from '#storyblok/helpers/biographyPage.ts';

/** A white print laid on the water : a picture, and its project's page if it has one */
const {
	picture,
	sizes,
	ratio,
	href,
	eager = false
} = defineProps<{
	picture: BiographyPicture;
	/** How wide it shows (an `<img>`'s `sizes`) */
	sizes: string;
	/** The shape of its photo (width / height), by default its own */
	ratio?: number;
	href?: string;
	eager?: boolean;
}>();

const rootRef = useTemplateRef<HTMLElement>('root');
const { onMove, onLeave } = useLean(rootRef, { x: 9, y: 12, lift: 0.025, depth: 1000 });

const widths = [320, ...PROJECT_WIDTHS.filter((width) => width <= 1440)];
</script>

<template>
	<component
		:is="href ? 'a' : 'div'"
		ref="root"
		class="biography-print"
		:draggable="href ? false : undefined"
		:href="href"
		:data-cursor-label="href ? $t('discoverProject') : undefined"
		:aria-label="href ? `${$t('biographySeeProject')} : ${picture.alt}` : undefined"
		@pointermove="onMove"
		@pointerleave="onLeave"
	>
		<img
			class="biography-print-photo"
			:src="storyblokImage(picture.file, 768)"
			:srcset="storyblokSrcset(picture.file, widths)"
			:sizes="sizes"
			:width="picture.width"
			:height="picture.height"
			:style="{ aspectRatio: ratio ?? picture.width / picture.height }"
			:alt="picture.alt"
			:loading="eager ? 'eager' : 'lazy'"
			decoding="async"
			draggable="false"
		/>
	</component>
</template>

<style lang="scss" scoped>
.biography-print {
	@include print-on-water;

	position: relative;
	display: block;
	width: 100%;
}

.biography-print-photo {
	display: block;
	width: 100%;
	height: auto;
	object-fit: cover;
}
</style>
