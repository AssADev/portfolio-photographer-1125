<script setup lang="ts">
import { computed } from 'vue';

import { formatIndex } from '#utils/formatIndex.ts';

import type { FieldProps } from '#components/partials/Forms/types.ts';

// Props & Model :
defineOptions({ inheritAttrs: false });

const { id, name, label, placeholder, noCheck, index } = defineProps<FieldProps & { value?: string }>();

// Form :
const _id = id || `input-${name}`;
const accessibleLabel = computed(() => label || placeholder || name);
</script>

<template>
	<div
		class="field-container"
		:class="[
			$props.class,
			{
				'field-disabled': disabled,
				'field-invalid': invalid || !!error,
				'field-empty': !placeholder && (value == null || value == '')
			}
		]"
	>
		<div class="field-wrapper">
			<div class="input-wrapper">
				<span class="input-number">/{{ formatIndex(index) }}</span>
				<label v-if="label" class="label" :for="_id">
					{{ label }}
				</label>
				<slot
					v-bind="{
						id: _id,
						ariaLabel: accessibleLabel,
						ariaInvalid: error ? true : null,
						ariaDescribedby: error ? _id + '-error' : null,
						name,
						noCheck,
						placeholder
					}"
				/>
				<transition name="unfold">
					<div v-if="error" class="unfold">
						<div>
							<p :id="_id + '-error'" class="error-message">{{ error }}</p>
						</div>
					</div>
				</transition>
			</div>
		</div>
	</div>
</template>

<style scoped lang="scss">
@use 'sass:map';

.field-container {
	position: relative;
	width: 100%;

	&::before {
		content: '';
		position: absolute;
		inset: 0;
		pointer-events: none;
		background: map.get($gradients, 'form-error');
		opacity: 0;
		transform: translate3d(-50%, 0, 0);
		transition:
			opacity 0.4s $power2Out,
			transform 0.4s $power2Out 0.3s;
	}

	&.field-invalid {
		&::before {
			opacity: 1;
			transform: translate3d(0, 0, 0);
			transition:
				opacity 0.4s $power2Out,
				transform 0.4s $power2Out;
		}

		:deep(input) {
			color: $red;
		}
	}
}

.field-wrapper {
	position: relative;
	display: flex;
	width: 100%;
	padding: var(--menu-padding-inline);
	border-bottom: 1px solid rgba($eerieBlack, 0.08);

	@include focus-within {
		border: 1px solid currentColor;
	}

	&:focus-within {
		:deep(input),
		:deep(textarea) {
			color: currentColor;
		}
	}
}

.input-wrapper {
	position: relative;
	width: 100%;

	:deep(input),
	:deep(textarea) {
		@include roobert-14-input;

		width: 100%;
		min-height: 24px;
		transition: color 0.4s $power2Out;

		&::placeholder {
			color: $mute;
		}
	}
}

.input-number {
	@include roobert-16;

	position: absolute;
	top: 0;
	right: 0;
	color: $mute;
}

.label {
	@include roobert-16;

	display: block;
	max-width: calc(100% - var(--menu-padding-inline) - 18px);

	.field-empty:not(:focus-within) & {
		pointer-events: none;
	}
}

.error-message {
	@include roobert-12;

	padding-block-start: 8px;
	color: $red;
}
</style>
