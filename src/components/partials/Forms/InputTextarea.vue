<script setup lang="ts">
import { useTemplateRef } from 'vue';

import Field from '#components/partials/Forms/Field.vue';
import type { FieldProps } from '#components/partials/Forms/types.ts';

import { useTextInput } from '#composables/useTextInput.ts';

// Props :
const model = defineModel<string>({ default: '' });

const { noCheck, ...props } = defineProps<FieldProps>();

// Refs :
const inputEl = useTemplateRef<HTMLTextAreaElement>('input');

defineExpose(useTextInput(inputEl, model));
</script>

<template>
	<Field v-bind="props" :value="model">
		<template #default="slotProps">
			<textarea
				v-bind="{ ...$attrs, ...slotProps }"
				ref="input"
				v-model="model"
				:aria-label="slotProps.ariaLabel"
				data-lenis-prevent
			/>
		</template>
	</Field>
</template>

<style scoped lang="scss">
textarea {
	@include roobert-14;
	@include hide-scrollbar;

	height: 95px;
	margin-block-start: 6px;
	resize: none;
}
</style>
