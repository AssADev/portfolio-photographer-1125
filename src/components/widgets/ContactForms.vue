<script setup lang="ts">
import type { ISbStoryData } from '@storyblok/vue';
import gsap from 'gsap';
import { computed, defineAsyncComponent, inject, nextTick, ref, useTemplateRef, watch } from 'vue';

import { animations } from '#utils/Animations.ts';
import { formatIndex } from '#utils/formatIndex.ts';
import { nl2br } from '#utils/nl2br.ts';

import DrawerMenu from '#components/partials/DrawerMenu.vue';
import Button from '#components/utils/Button.vue';

import type { StoryblokForms, StoryblokSiteConfig } from '#types/component-types-sb.js';

import { $global } from '#stores/global.ts';

// The form (validation, captcha, inputs...) is only loaded when needed, as the header is in every page :
const loadForm = () => import('#components/partials/Form.vue');
const Form = defineAsyncComponent(loadForm);

// Injections :
// The forms are resolved relations, so they are always stories :
const siteConfig = inject<
	Pick<StoryblokSiteConfig, 'titleContact' | 'descriptionContact'> & { formsContact?: ISbStoryData<StoryblokForms>[] }
>('siteConfig')!;

// Props & Model :
const { language, formId } = defineProps<{
	language: string;
	formId?: string;
}>();

const toggled = defineModel<boolean>('toggled', { default: false });

const { titleContact, descriptionContact, formsContact } = siteConfig;

// Refs :
const showTransition = ref(true);
const drawerMenuRef = ref<InstanceType<typeof DrawerMenu> | null>(null);
const selectedForm = ref<ISbStoryData<StoryblokForms> | null>(null);
const formStatus = ref<'idle' | 'success' | 'error'>('idle');

const titleRef = useTemplateRef('titleRef');
const descriptionRef = useTemplateRef('descriptionRef');
const formsRef = useTemplateRef('formsRef');

let tl: gsap.core.Timeline | null = null;

// Computed :
const forms = computed(() => {
	return formsContact || [];
});

const currentTitle = computed(() => {
	if (selectedForm.value) {
		if (formStatus.value === 'success') return selectedForm.value.content.formSuccess![0].title;
		if (formStatus.value === 'error') return selectedForm.value.content.formError![0].title;
		return selectedForm.value.content.title;
	}
	return titleContact;
});

const currentDescription = computed(() => {
	if (selectedForm.value) {
		if (formStatus.value !== 'idle') return '';
		return selectedForm.value.content.description;
	}
	return descriptionContact;
});

// Methods :
const openForm = (form: ISbStoryData<StoryblokForms>) => {
	selectedForm.value = form;
	formStatus.value = 'idle';
	$global.setKey('isContactFormActive', true);
};

const backToChoices = () => {
	selectedForm.value = null;
	formStatus.value = 'idle';
	$global.setKey('isContactFormActive', false);
};

const onFormStatusChange = (status: 'idle' | 'success' | 'error') => {
	formStatus.value = status;
};

// Watchers :
watch(toggled, async (val) => {
	// Preload the form while the drawer opens :
	if (val) loadForm().catch(() => {});

	if (!val) {
		selectedForm.value = null;
		$global.setKey('isContactFormActive', false);
	}
});

watch(
	() => formId,
	async (newId) => {
		if (newId) {
			const found = forms.value.find((f) => f.content.id === newId);
			if (found) {
				showTransition.value = false;
				selectedForm.value = found;
				formStatus.value = 'idle';
				$global.setKey('isContactFormActive', true);
				await nextTick();
				showTransition.value = true;
			}
		}
	},
	{ immediate: true }
);

// Animatinon :
const onOpen = () => {
	tl?.kill();
	tl = gsap.timeline();

	if (titleRef.value) tl.add(animations['reveal-paragraphs'](titleRef.value, { delay: 0.45 }), 0);
	if (descriptionRef.value) tl.add(animations['reveal-paragraphs'](descriptionRef.value, { delay: 0.475 }), 0);

	formsRef.value?.forEach((form, index) => {
		const reverseIndex = formsRef.value!.length - 1 - index;

		const title = form.querySelector('.title') as HTMLElement;
		const number = form.querySelector('.number') as HTMLElement;
		const description = form.querySelector('.description') as HTMLElement;

		tl!.add(animations['reveal-paragraphs'](title, { delay: 0.125 + reverseIndex * 0.1 }), 0);
		tl!.add(animations['reveal-letters'](number, { delay: 0.3 + reverseIndex * 0.1 }), 0);
		tl!.add(animations['reveal-paragraphs'](description, { delay: 0.2 + reverseIndex * 0.1 }), 0);
	});

	return tl;
};

// Expose :
defineExpose({
	onOpen,
	backToChoices,
	drawerRef: computed(() => drawerMenuRef.value?.drawerRef),
	containerRef: computed(() => drawerMenuRef.value?.containerRef),
	openDrawer: () => drawerMenuRef.value?.openDrawer(),
	closeDrawer: () => drawerMenuRef.value?.closeDrawer()
});
</script>

<template>
	<DrawerMenu
		id="site-contact"
		ref="drawerMenuRef"
		v-model:toggled="toggled"
		:label="$t('contactLabel')"
		theme="light"
		:has-error="formStatus === 'error'"
		:prevent-click-outside="!!selectedForm && formStatus !== 'success'"
	>
		<template #title>
			<transition v-if="showTransition" name="fade" mode="out-in">
				<div
					:key="selectedForm ? `${selectedForm.content.id}-${formStatus}` : 'default'"
					class="text-container"
				>
					<p key="title" ref="titleRef" class="title">{{ currentTitle }}</p>
					<p
						v-if="currentDescription"
						key="description"
						ref="descriptionRef"
						class="description"
						v-html="nl2br(currentDescription)"
					></p>
				</div>
			</transition>
			<div v-else class="text-container">
				<p class="title">{{ currentTitle }}</p>
				<p v-if="currentDescription" class="description" v-html="nl2br(currentDescription)"></p>
			</div>
		</template>
		<div class="content-container">
			<transition v-if="showTransition" name="fade" mode="out-in">
				<div v-if="selectedForm" class="form-detail">
					<Form :form="selectedForm" :language="language" @status="onFormStatusChange" />
				</div>
				<ul v-else class="forms-container">
					<li v-for="(form, index) in forms" :key="form.content.id" ref="formsRef">
						<Button @click="openForm(form)">
							<div class="title-wrapper">
								<p class="title">{{ form.content.title }}</p>
								<span class="number">/{{ formatIndex(Number(index) + 1) }}</span>
							</div>
							<p class="description" v-html="nl2br(form.content.description)"></p>
						</Button>
					</li>
				</ul>
			</transition>
			<div v-else>
				<div v-if="selectedForm" class="form-detail">
					<Form :form="selectedForm" :language="language" @status="onFormStatusChange" />
				</div>
				<ul v-else class="forms-container">
					<li v-for="(form, index) in forms" :key="form.content.id">
						<Button @click="openForm(form)">
							<div class="title-wrapper">
								<p class="title">{{ form.content.title }}</p>
								<span class="number">/{{ formatIndex(Number(index) + 1) }}</span>
							</div>
							<p class="description" v-html="nl2br(form.content.description)"></p>
						</Button>
					</li>
				</ul>
			</div>
		</div>
	</DrawerMenu>
</template>

<style scoped lang="scss">
@use 'sass:map';

$border: 1px solid rgba($eerieBlack, 0.08);

.text-container {
	display: flex;
	flex-direction: column;
	gap: 10px;
	transform: translate3d(0, 0, 0);
}

.forms-container {
	display: flex;
	flex-direction: column;
	border-top: $border;

	li {
		position: relative;
		border-bottom: $border;

		&:last-child {
			border-bottom: none;
		}

		@include hover {
			&::before {
				opacity: 1;
				transform: translate3d(0, 0, 0);
				transition:
					opacity 0.4s $power2Out,
					transform 0.4s $power2Out;
			}
		}

		&::before {
			content: '';
			position: absolute;
			inset: 0;
			pointer-events: none;
			background: map.get($gradients, 'menu-khaki');
			opacity: 0;
			transform: translate3d(-50%, 0, 0);
			transition:
				opacity 0.4s $power2Out,
				transform 0.4s $power2Out 0.3s;
		}

		button {
			position: relative;
			display: flex;
			flex-direction: column;
			gap: 8px;
			width: 100%;
			padding: 20px var(--menu-padding-inline) 16px;
		}

		.title-wrapper {
			display: flex;
			gap: var(--menu-padding-inline);
			justify-content: space-between;

			.title {
				@include roobert-16-uppercase;

				width: 100%;
			}

			.number {
				@include roobert-16-uppercase;

				flex-shrink: 0;
				color: $khaki;
			}
		}

		.description {
			@include roobert-14;

			width: 100%;
			padding-inline-end: var(--menu-padding-inline);
			color: $khaki;
		}
	}
}

:deep(.drawer-footer) {
	button {
		display: flex;
		align-items: center;
		width: 100%;
		height: 100%;

		span {
			@include roobert-14-uppercase;
		}
	}
}
</style>
