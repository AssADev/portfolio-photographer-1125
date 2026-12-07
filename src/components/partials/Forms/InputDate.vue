<script setup lang="ts">
import { ref, useTemplateRef } from 'vue';

import Field from '#components/partials/Forms/Field.vue';
import type { FieldProps } from '#components/partials/Forms/types.ts';

// Props :
const model = defineModel<string>({ default: '' });

// (`withTime` : the day and the hour — the form's « InputDatetime » fields)
const { noCheck, withTime, ...props } = defineProps<FieldProps & { withTime?: boolean }>();

// Refs :
const isFocused = ref(false);
const inputEl = useTemplateRef('input');

// Methods :
const focus = () => {
	inputEl.value?.focus();
	isFocused.value = true;
};
const blur = () => {
	inputEl.value?.blur();
	isFocused.value = false;
};

const clear = () => ((model.value = ''), focus());

defineExpose({ focus, blur, clear });
</script>

<template>
	<Field v-bind="props" :value="model">
		<template #default="slotProps">
			<div class="date-wrapper">
				<input
					v-bind="{ ...$attrs, ...slotProps }"
					ref="input"
					v-model="model"
					:aria-label="slotProps.ariaLabel"
					:type="withTime ? 'datetime-local' : 'date'"
					:class="{ 'is-active': model || isFocused }"
					@focus="focus"
					@blur="blur"
				/>
				<span v-if="!model && !isFocused" class="placeholder">{{ slotProps.placeholder }}</span>
			</div>
		</template>
	</Field>
</template>

<style scoped lang="scss">
.date-wrapper {
	position: relative;
	width: 100%;
}

input {
	position: relative;
	z-index: 1;
	background: transparent;

	// Hide native placeholder text when empty :
	&:not(.is-active) {
		color: transparent;

		&::-webkit-datetime-edit {
			color: transparent;
		}
	}

	// Ensure calendar icon remains visible/clickable :
	&::-webkit-calendar-picker-indicator {
		cursor: pointer;
		opacity: 1;
	}
}

.placeholder {
	@include roobert-14;

	position: absolute;
	top: 50%;
	left: 0;
	z-index: 0;
	width: 100%;
	overflow: hidden;
	text-overflow: ellipsis;
	color: $mute;
	white-space: nowrap;
	pointer-events: none;
	user-select: none;
	transform: translateY(-50%);
}
</style>
