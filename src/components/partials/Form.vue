<script setup lang="ts">
import type { ISbStoryData } from '@storyblok/vue';
import { useResizeObserver } from '@vueuse/core';
import { PUBLIC_WEB3FORMS_ACCESS_KEY } from 'astro:env/client';
import { useForm } from 'vee-validate';
import { type Component, type Ref, computed, ref, useTemplateRef, watch } from 'vue';

import { answerFor, offerLine } from '#utils/booking.ts';
import { escapeHtml } from '#utils/escapeHtml.ts';
import { getFieldConfig, mapToProps } from '#utils/form.ts';
import { formatDateForSubmission } from '#utils/formatDate.ts';
import { formatIndex } from '#utils/formatIndex.ts';
import { pagePath } from '#utils/homePath.ts';
import { sleep } from '#utils/sleep.ts';

import Button from '#components/utils/Button.vue';

import type { StoryblokForms, StoryblokInputRadiosItem } from '#types/component-types-sb.js';

import { useDeferredLoading } from '#composables/useDeferredLoading.ts';
import { useLabelSwap } from '#composables/useLabelSwap.ts';
import { $global } from '#stores/global.ts';

import { cue } from '../../sound/cues';

// Dynamic imports (Inputs) :
const formInputs = Object.fromEntries(
	Object.entries(import.meta.glob<{ default: Component }>('./Forms/*.vue', { eager: true })).map(([path, mod]) => [
		path.split('/').pop()?.replace('.vue', '') || '',
		mod.default
	])
);
// (a date with its time is the same field : `InputDate`, `withTime`)
formInputs.InputDatetime = formInputs.InputDate;

// Props & Model :
const { form, language } = defineProps<{ form: ISbStoryData<StoryblokForms>; language: string }>();

// The inputs of the form, with the optional settings read by `getFieldConfig` :
type FormField = {
	name: string;
	label: string;
	component: string;
	placeholder?: string;
	items?: StoryblokInputRadiosItem[];
	defaultValue?: string;
};

const inputs = form.content.inputs as FormField[];

// Refs :
const formEl = useTemplateRef('formEl');
const submitCtaRef = useTemplateRef('submitCtaRef');
const formContentContainerRef = useTemplateRef('formContentContainerRef');

// Variables :
const MIN_SUBMIT_DURATION = 2000;

// What it is about, opened from the page of a service : its answer is given, the offer picked goes with the message
const SERVICES = 'services';
const { booking } = $global.get();
const answers = inputs.find(({ name }) => name === SERVICES)?.items?.map(({ label }) => label ?? '') ?? [];
const bookedService = booking && answerFor(booking.service, answers);
const offer = ref(answers.length ? booking?.offer : undefined);

// Form :
const { meta, errors, defineField, isSubmitting, handleSubmit } = useForm({
	validationSchema: computed(() => {
		const schema: Record<string, string> = {};
		inputs.forEach((field) => {
			const config = getFieldConfig(field);
			if (config.validation) schema[field.name] = config.validation;
		});
		return schema;
	}),
	initialValues: inputs.reduce(
		(acc: Record<string, string>, field) => {
			acc[field.name] = (field.name === SERVICES && bookedService) || field.defaultValue || '';
			return acc;
		},
		{} as Record<string, string>
	)
});

const emit = defineEmits<{
	(e: 'status', value: 'idle' | 'success' | 'error'): void;
}>();

const isAnimating = ref(false);
const submitError = ref(false);
const submitSuccess = ref(false);
const loading = useDeferredLoading(isSubmitting);

// Anti-spam :
const botcheck = ref(false);

//// Fields :
const fields: Record<string, { model: Ref<string>; props: Ref<Record<string, unknown>> }> = {};
inputs.forEach((field) => {
	const config = getFieldConfig(field);
	const [model, props] = defineField(field.name, mapToProps(field.label, config.options));
	fields[field.name] = { model, props };
});

//// Computed :
// The identity is typed by the user, so it must be escaped before being injected in the HTML :
const identityHtml = computed(() => `<span class="identity">${escapeHtml(fields['identity']?.model.value)}</span>`);

const formError = form.content.formError![0];
const formErrorSubtitle = computed(() => formError.subtitle.replace('{%i}', identityHtml.value));

const formSuccess = form.content.formSuccess![0];
const formSuccessSubtitle = computed(() => formSuccess.subtitle.replace('{%i}', identityHtml.value));

const totalFields = computed(() => Object.keys(fields).length);
const validFieldsCount = computed(() => {
	return Object.keys(fields).filter((fieldName) => {
		const hasError = errors.value[fieldName];
		const hasValue = fields[fieldName].model.value;
		return !hasError && hasValue;
	}).length;
});

// (another service picked : the offer is none of its own)
if (bookedService)
	watch(fields[SERVICES].model, (service) => {
		if (service !== bookedService) offer.value = undefined;
	});

//// Submit :
const onSubmit = async () => {
	await handleSubmit(async (values) => {
		// Honeypot : only bots can check this hidden field, so we fake a success without sending anything :
		if (botcheck.value) {
			await sleep(MIN_SUBMIT_DURATION);
			submitSuccess.value = true;
			return;
		}

		try {
			// Prepare form data for Web3Forms :
			const web3FormData = new FormData();
			web3FormData.append('access_key', PUBLIC_WEB3FORMS_ACCESS_KEY);
			web3FormData.append('user_language', language.toUpperCase());
			web3FormData.append(
				'subject',
				`[${language.toUpperCase()}] Portfolio photographe : ${form.content.id.charAt(0).toUpperCase() + form.content.id.slice(1)}`
			);

			// Format form values :
			Object.entries(values).forEach(([key, value]) => {
				const field = inputs.find((f) => f.name === key);
				let formattedValue = value as string;

				// Format date & datetime fields :
				if (field?.component === 'InputDate' || field?.component === 'InputDatetime') {
					formattedValue = formatDateForSubmission(value as string, field?.component === 'InputDatetime');
				}

				web3FormData.append(key, formattedValue);
			});

			if (offer.value) web3FormData.append('offer', offerLine(offer.value));

			// Submit to Web3Forms :
			const [response] = await Promise.all([
				fetch('https://api.web3forms.com/submit', {
					method: 'POST',
					body: web3FormData
				}),
				sleep(MIN_SUBMIT_DURATION)
			]);

			const data = await response.json();

			if (data.success) {
				submitSuccess.value = true;
				submitError.value = false;
			} else {
				throw new Error(data.message || 'Form submission failed');
			}
		} catch (error) {
			console.error('Form submission error:', error);
			submitError.value = true;
			submitSuccess.value = false;
		}
	})();
	// When the form isn't valid focus the first invalid field :
	if (!meta.value.valid) {
		formEl.value?.querySelector<HTMLElement>(`[name="${Object.keys(errors.value)[0]}"]`)?.focus();
		return;
	}
};

// Resize observers :
useResizeObserver(submitCtaRef, () => {
	const submitCtaHeight = submitCtaRef.value?.$el?.offsetHeight || 0;
	formContentContainerRef.value?.style.setProperty('--submit-cta-height', `${submitCtaHeight}px`);
});

// Watchers :
watch(submitSuccess, (val: boolean) => {
	if (val) cue('sent');
	if (val) emit('status', 'success');
});

watch(submitError, (val: boolean) => {
	if (val) emit('status', 'error');
	else if (!submitSuccess.value) emit('status', 'idle');
});

// Animations :
const { onLabelLeave, onLabelEnter } = useLabelSwap(isAnimating);
</script>

<template>
	<div class="form-container">
		<div class="inner-form-container">
			<transition name="fade" mode="out-in">
				<div v-if="submitSuccess" key="success" class="form-message success">
					<p class="title" v-html="formSuccessSubtitle"></p>
					<p class="description">{{ formSuccess.description }}</p>
				</div>
				<div v-else-if="submitError" key="error" class="form-message error">
					<p class="title" v-html="formErrorSubtitle"></p>
					<p class="description">{{ formError.description }}</p>
					<Button theme="dot-khaki" :text="$t('tryAgain')" @click="submitError = false" />
				</div>
				<form v-else ref="formEl" key="form" @submit.prevent="onSubmit">
					<div ref="formContentContainerRef" class="form-content-container">
						<transition name="unfold">
							<div v-if="offer" class="unfold">
								<div>
									<div class="form-offer">
										<p>
											<span class="form-offer-label">{{ $t('formOffer') }}</span>
											<em>{{ offer.title }}</em>
											<span>{{ offer.duration }}, {{ offer.price }}</span>
										</p>
										<button type="button" class="form-offer-remove" @click="offer = undefined">
											{{ $t('formOfferRemove') }}
										</button>
									</div>
								</div>
							</div>
						</transition>
						<component
							v-bind="fields[field.name].props.value"
							:is="formInputs[field.component]"
							v-for="(field, index) in inputs"
							:key="field.name"
							v-model="fields[field.name].model.value"
							:name="field.name"
							:with-time="field.component === 'InputDatetime' || undefined"
							:placeholder="field.placeholder"
							:index="Number(index) + 1"
							:autocomplete="getFieldConfig(field).autocomplete"
							:items="field.items"
						/>
						<p class="form-privacy">
							{{ $t('formPrivacy') }}
							<a :href="pagePath('privacy', language)">{{ $t('privacy') }}</a>
						</p>
					</div>

					<Button ref="submitCtaRef" type="submit" class="submit-cta" :disabled="loading || isAnimating">
						<div class="inner-submit-cta">
							<transition mode="out-in" :css="false" @leave="onLabelLeave" @enter="onLabelEnter">
								<div :key="loading ? 'sending' : 'submit'" class="label-submit">
									<span>{{ loading ? $t('contactIsSending') : form.content.submitLabel }}</span>
								</div>
							</transition>
							<span class="total-wrapper">
								{{ formatIndex(validFieldsCount) }} /{{ formatIndex(totalFields) }}
							</span>
						</div>
					</Button>

					<input
						v-model="botcheck"
						type="checkbox"
						name="botcheck"
						class="botcheck"
						tabindex="-1"
						autocomplete="off"
						aria-hidden="true"
					/>
				</form>
			</transition>
		</div>
	</div>
</template>

<style scoped lang="scss">
.botcheck {
	display: none;
}

.form-message {
	padding: 16px var(--menu-padding-inline);

	.title {
		@include roobert-20;

		:deep(span) {
			@include romie-20-italic;
		}
	}

	.description {
		@include roobert-14;

		margin-block-start: 8px;
		color: $khaki;
	}

	.partials-button {
		margin-block-start: 22px;
	}
}

.form-content-container {
	@include hide-scrollbar;

	max-height: calc(
		100svh - var(--drawer-socials-height) - var(--drawer-title-height) - var(--submit-cta-height) - var(
				--header-height
			) -
			(var(--gutter) * 2)
	);
	overflow-y: auto;
	border-top: 1px solid rgba($eerieBlack, 0.08);

	:deep(.field-container:last-of-type .field-wrapper) {
		border-bottom: none;
	}
}

.form-offer {
	@include roobert-14;

	display: flex;
	gap: 16px;
	align-items: flex-end;
	justify-content: space-between;
	padding: var(--menu-padding-inline);
	border-bottom: 1px solid rgba($eerieBlack, 0.08);

	.form-offer-label {
		@include roobert-16;

		display: block;
		margin-bottom: 6px;
	}

	em {
		@include romie-20-italic;

		margin-inline-end: 8px;
	}
}

.form-offer-remove {
	@include a11y-focus(3px);

	flex: none;
	text-decoration: underline;
	text-underline-offset: 3px;
}

.form-privacy {
	@include roobert-12;

	padding: 12px var(--menu-padding-inline);
	color: $mute;

	a {
		text-decoration: underline;
		text-underline-offset: 0.2em;
	}
}

.submit-cta {
	@include roobert-16-uppercase;

	position: relative;
	width: 100%;
	border-top: 1px solid rgba($eerieBlack, 0.08);

	@include hover {
		&::before {
			opacity: 1;
		}
	}

	&::before {
		content: '';
		position: absolute;
		inset: 0;
		background: linear-gradient(180deg, rgba($khaki, 0.2) 0%, rgba($khaki, 0) 100%);
		opacity: 0.5;
		transition: opacity 0.4s $power2Out;
	}

	.inner-submit-cta {
		position: relative;
		display: flex;
		gap: var(--menu-padding-inline);
		align-items: center;
		justify-content: space-between;
		width: 100%;
		padding: 16px var(--menu-padding-inline);

		.label-submit {
			display: flex;
			white-space: nowrap;
		}
	}

	.total-wrapper {
		@include roobert-16;

		color: $khaki;
	}
}
</style>
