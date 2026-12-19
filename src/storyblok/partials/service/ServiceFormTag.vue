<script setup lang="ts">
import { formIdOf } from '#utils/link.ts';
import { trackFormOpenClick } from '#utils/tracking.ts';

import Button from '#components/utils/Button.vue';

import type { StoryblokLabelLink } from '#types/component-types-sb.js';

/** The dark tag on a label that opens a form */
defineProps<{ link: StoryblokLabelLink; text: string }>();
</script>

<template>
	<Button
		theme="dot-dark"
		:text
		:link="link.link"
		@click="trackFormOpenClick($event, { formId: formIdOf(link.link) })"
	/>
</template>
