<script setup lang="ts">
import { inject } from 'vue';

import Button from '#components/utils/Button.vue';

import type { StoryblokLabelLink } from '#types/component-types-sb.js';

import { $global } from '#stores/global.ts';

/** The dark tag on a label that opens a form, which knows which service it is about */
const { link } = defineProps<{ link: StoryblokLabelLink; text: string }>();

const service = inject('serviceName', '');

const onClick = () => {
	$global.setKey('booking', service ? { service } : undefined);
};
</script>

<template>
	<Button theme="dot-dark" :text :link="link.link" @click="onClick" />
</template>
