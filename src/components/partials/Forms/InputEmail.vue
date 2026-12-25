<script setup lang="ts">
import { useTemplateRef } from 'vue';

import Field from '#components/partials/Forms/Field.vue';
import type { FieldProps } from '#components/partials/Forms/types.ts';

import { useTextInput } from '#composables/useTextInput.ts';

// Props :
const model = defineModel<string>({ default: '' });

const { noCheck, ...props } = defineProps<FieldProps>();

// Refs :
const inputEl = useTemplateRef<HTMLInputElement>('input');

defineExpose(useTextInput(inputEl, model));
</script>

<template>
	<Field v-bind="props" :value="model">
		<template #default="slotProps">
			<input
				v-bind="{ ...$attrs, ...slotProps }"
				ref="input"
				v-model="model"
				:aria-label="slotProps.ariaLabel"
				type="email"
			/>
		</template>
	</Field>
</template>
