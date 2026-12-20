<script setup lang="ts">
import { inject } from 'vue';

import { formIdOf } from '#utils/link.ts';
import { trackFormOpenClick } from '#utils/tracking.ts';

import Button from '#components/utils/Button.vue';

import type { StoryblokLabelLink } from '#types/component-types-sb.js';

import { $global } from '#stores/global.ts';

/** The dark tag on a label that opens a form, which knows which service it is about */
const { link } = defineProps<{ link: StoryblokLabelLink; text: string }>();

const service = inject('serviceName', '');

const onClick = (event: MouseEvent) => {
	$global.setKey('booking', service ? { service } : undefined);
	trackFormOpenClick(event, { formId: formIdOf(link.link) });
};
</script>

<template>
	<Button theme="dot-dark" :text :link="link.link" @click="onClick" />
</template>
