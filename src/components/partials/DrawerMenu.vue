<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core';
import gsap from 'gsap';
import { onUnmounted, useTemplateRef, watch } from 'vue';

import { animations } from '#utils/Animations.ts';

import MenuSocials from '#components/partials/MenuSocials.vue';

import { useAnimateHeight } from '#composables/useAnimateHeight.ts';
import { $global } from '#stores/global.ts';

// Props & Model :
const {
	theme = 'dark',
	hasError = false,
	id,
	label
} = defineProps<{
	theme?: 'dark' | 'light';
	hasError?: boolean;
	/** Its id, named by the button that opens it (`aria-controls`) ; its name, said as it opens */
	id?: string;
	label?: string;
}>();

const toggled = defineModel<boolean>('toggled', { default: false });

// Refs :
let tl: gsap.core.Timeline | null = null;

const drawerRef = useTemplateRef('drawerRef');
const containerRef = useTemplateRef('containerRef');
const titleContainerRef = useTemplateRef('titleContainerRef');
const socialsRef = useTemplateRef('socialsRef');
const footRef = useTemplateRef('footRef');

// Composables :
const [innerEl, outerEl] = useAnimateHeight();

// Animations :
const openDrawer = () => {
	$global.setKey('lockScroll', true);

	drawerRef.value!.style.display = 'block';

	// Animation :
	tl?.kill();
	tl = gsap.timeline({
		onStart: () => {
			drawerRef.value!.classList.add('is-open');
		}
	});

	tl.to(
		containerRef.value,
		{
			clipPath: 'inset(0% 0% 0% 0%)',
			duration: 0.8,
			ease: 'power2.inOut'
		},
		0
	);

	// (the lists of its foot side by side, each from its last line up)
	footRef.value?.querySelectorAll('ul').forEach((list) => {
		const links = list.querySelectorAll<HTMLElement>('a span');
		links.forEach((link, index) => {
			const reverseIndex = links.length - 1 - index;

			tl!.add(animations['reveal-letters-speed'](link, { delay: 0.25 + reverseIndex * 0.125 }), 0);
		});
	});

	return tl;
};

const closeDrawer = () => {
	if (!toggled.value && tl?.vars?.isClosing) return tl;

	toggled.value = false;
	$global.setKey('lockScroll', false);
	drawerRef.value!.classList.remove('is-open');

	// Animation :
	tl?.kill();
	tl = gsap.timeline({
		isClosing: true,
		onComplete: () => {
			drawerRef.value!.style.display = 'none';
		}
	});

	tl.to(containerRef.value, { clipPath: 'inset(100% 0% 0% 0%)', duration: 0.6, ease: 'power2.inOut' });

	return tl;
};

// Watchers :
watch(toggled, (isToggled) => {
	if (!isToggled && tl && tl.progress() > 0 && !tl.vars.isClosing) closeDrawer();
});

// Resize observers :
useResizeObserver(titleContainerRef, () => {
	const titleHeight = titleContainerRef.value?.offsetHeight || 0;
	drawerRef.value!.style.setProperty('--drawer-title-height', `${titleHeight}px`);
});

useResizeObserver(socialsRef, () => {
	const socialsHeight = socialsRef.value?.$el?.offsetHeight || 0;
	drawerRef.value!.style.setProperty('--drawer-socials-height', `${socialsHeight}px`);
});

// Detach :
onUnmounted(() => {
	tl?.kill();
	$global.setKey('lockScroll', false);
});

// Expose :
defineExpose({
	drawerRef,
	containerRef,
	openDrawer,
	closeDrawer
});
</script>

<template>
	<div ref="drawerRef" class="drawer-menu">
		<div class="overlay" aria-hidden="true" @click="toggled = false" />
		<div :id ref="containerRef" class="drawer-container" :class="theme" role="dialog" :aria-label="label">
			<div ref="outerEl" class="drawer-body" :class="{ 'form-error': hasError }">
				<div ref="innerEl" class="drawer-inner-body">
					<div v-if="$slots.title" ref="titleContainerRef" class="drawer-title-container">
						<slot name="title" />
					</div>
					<div class="drawer-content-container" data-lenis-prevent>
						<slot />
					</div>
				</div>
			</div>
			<div ref="footRef" class="drawer-foot">
				<MenuSocials ref="socialsRef" />
				<slot name="foot" />
			</div>
		</div>
	</div>
</template>

<style scoped lang="scss">
@use 'sass:map';

.drawer-menu {
	--menu-padding-inline: 14px;

	position: fixed;
	inset: 0;
	z-index: -1;
	display: none;
	pointer-events: none;

	&.is-open {
		pointer-events: auto;
	}
}

.overlay {
	position: absolute;
	inset: 0;
}

.drawer-container {
	position: absolute;
	right: var(--gutter);
	bottom: var(--gutter);
	z-index: 2;
	width: 100%;
	height: fit-content;
	overflow: hidden;
	border-radius: var(--border-radius);
	clip-path: inset(100% 0% 0% 0%);

	@include mq($until: tablet) {
		max-width: calc(100vw - var(--gutter) * 2);
	}

	@include mq(tablet) {
		max-width: var(--drawer-max-width);
	}

	&.dark {
		$border: 1px solid rgba($white, 0.08);

		color: $white;
		background: $eerieBlack;

		:deep(.menu-socials-container) {
			border-top: $border;
			border-bottom: $border;
		}
	}

	&.light {
		$border: 1px solid rgba($eerieBlack, 0.08);

		color: $eerieBlack;
		background: $whiteChoco;

		:deep(.menu-socials-container) {
			border-top: $border;
			border-bottom: $border;
		}
	}
}

.drawer-foot {
	display: grid;

	& > * {
		grid-area: 1 / 1;
	}
}

.drawer-title-container {
	display: flex;
	flex-direction: column;
	gap: 10px;
	padding: 20px var(--menu-padding-inline) 16px;

	:deep(.title) {
		@include roobert-20-uppercase;
	}

	:deep(.description) {
		@include roobert-14;

		opacity: 0.5;
	}

	.light & :deep(.description) {
		color: $soft;
		opacity: 1;
	}
}

.drawer-body {
	position: relative;
	overflow: hidden;
	transition: height 0.4s $power2Out;

	&.form-error {
		&::before {
			@include sweep-in;
		}
	}

	&::before {
		@include sweep(map.get($gradients, 'form-error-drawer-body'), translate3d(0, -50%, 0));
	}

	.drawer-inner-body {
		position: relative;
		max-height: calc(100svh - var(--header-height) - var(--drawer-socials-height) - var(--gutter) * 2);
	}

	.drawer-content-container {
		@include hide-scrollbar;

		max-height: calc(
			100svh - var(--header-height) - var(--drawer-socials-height) - var(--drawer-title-height) - var(--gutter) *
				2
		);
		overflow-y: auto;
	}
}
</style>
