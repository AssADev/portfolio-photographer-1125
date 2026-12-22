<script setup lang="ts">
import { useTemplateRef } from 'vue';

import { CARD_LEAN, useLean } from '#utils/lean.ts';

/** A large label of the page (an offer, a subject's questions) : it leans toward the mouse as the small ones do, less */
const { is = 'div' } = defineProps<{ is?: 'div' | 'article' | 'section' }>();

const rootRef = useTemplateRef<HTMLElement>('root');
const { onMove, onLeave } = useLean(rootRef, { ...CARD_LEAN, x: 5, y: 6, lift: 0.015 });
</script>

<template>
	<component :is ref="root" @pointermove="onMove" @pointerleave="onLeave"><slot /></component>
</template>
