<script setup lang="ts">
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { computed, onMounted, onUnmounted, ref } from 'vue';

import { breakPointsNoUnits } from '#utils/breakpoints.ts';
import locales from '#utils/locales.json';

import { useDeferredLoading } from '#composables/useDeferredLoading.ts';
import { useRouter } from '#composables/useRouter.ts';
import { $garden } from '#stores/garden.ts';
import { $global } from '#stores/global.ts';
import { $seamless } from '#stores/transit.ts';

// Constants :
const ANIMATION_DURATION = 1500; // ms

// Refs :
const isTablet = ref(false);
const isDesktop = ref(false);

// Leaving the garden, its own transition plays (the lawn withdraws to the paper) : no panels then
const fromGarden = ref(false);
const gardenOnScreen = () => {
	const { items, status } = $garden.get();
	return !!items?.length && status === 'ready';
};
// A project over the veiled lawn going back home : the garden plays its own way
// back (the page fades, the garden opens) — decided here, whichever of the two hears the navigation first
const gardenBack = (to: URL) => {
	const { backdrop, status } = $garden.get();
	const path = to.pathname.replace(/\/$/, '');
	const toHome = path === '' || locales.slice(1).some((locale) => path === `/${locale}`);
	return status === 'ready' && toHome && backdrop;
};
// From the pond to the home : the pond withdraws as the lawn spreads (`Pond`)
const pondBack = (to: URL) => {
	const path = to.pathname.replace(/\/$/, '');
	const toHome = path === '' || locales.slice(1).some((locale) => path === `/${locale}`);
	return toHome && $garden.get().pond && $garden.get().status !== 'unsupported';
};

// Composables :
const { loading } = useRouter({
	beforePreparation: (event) => {
		fromGarden.value = gardenOnScreen() || gardenBack(event.to) || pondBack(event.to) || $seamless.get() !== null;
	},
	beforeLoad: () =>
		fromGarden.value ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ANIMATION_DURATION))
});

const deferredLoading = useDeferredLoading(loading, {
	loadDuration: ANIMATION_DURATION,
	delayAfterLoad: 50,
	delayBeforeLoad: 0
});

// Methods :
const checkBreakpoint = () => {
	isTablet.value = window.innerWidth >= breakPointsNoUnits.tablet;
	isDesktop.value = window.innerWidth >= breakPointsNoUnits.desktop;
};

// Computed :
const visible = computed(() => deferredLoading.value && !fromGarden.value);
const panelCount = computed(() => (isDesktop.value ? 13 : isTablet.value ? 9 : 7));

// Animations :
const ANIMATION_OPTS = {
	duration: 1.1,
	stagger: 0.05,
	ease: 'power2.inOut'
};

const onEnter = (el: Element, done: () => void) => {
	$global.setKey('lockScroll', true);
	$global.setKey('isSiteLoaded', false);

	const container = el as HTMLElement;
	const topPanels = container.querySelectorAll('.panel-top');
	const bottomPanels = container.querySelectorAll('.panel-bottom');

	gsap.timeline({
		defaults: ANIMATION_OPTS,
		onComplete: done
	})
		.fromTo(topPanels, { scaleY: 0, transformOrigin: 'top' }, { scaleY: 1.05 }, 0)
		.fromTo(bottomPanels, { scaleY: 0, transformOrigin: 'bottom' }, { scaleY: 1.05 }, 0);
};

const onLeave = (el: Element, done: () => void) => {
	const container = el as HTMLElement;
	const topPanels = container.querySelectorAll('.panel-top');
	const bottomPanels = container.querySelectorAll('.panel-bottom');

	setTimeout(() => {
		$global.setKey('isSiteLoaded', true);
	}, 200);

	gsap.timeline({
		defaults: ANIMATION_OPTS,
		onComplete: () => {
			$global.setKey('lockScroll', false);
			ScrollTrigger.refresh();
			done();
		}
	})
		.to(topPanels, { scaleY: 0, transformOrigin: 'top' }, 0)
		.to(bottomPanels, { scaleY: 0, transformOrigin: 'bottom' }, 0);
};

// Attach & Detach :
onMounted(() => {
	checkBreakpoint();
	window.addEventListener('resize', checkBreakpoint);
});

onUnmounted(() => {
	window.removeEventListener('resize', checkBreakpoint);
});
</script>

<template>
	<Transition :css="false" @enter="onEnter" @leave="onLeave">
		<div v-if="visible" aria-hidden="true" class="interloader-container">
			<div class="interloader">
				<div v-for="i in panelCount" :key="i" class="panel-wrapper">
					<div class="panel-top"></div>
					<div class="panel-bottom"></div>
				</div>
			</div>
		</div>
	</Transition>
</template>

<style lang="scss" scoped>
.interloader-container {
	position: fixed;
	inset: 0;
	z-index: 40;
	overflow: hidden;
	touch-action: none;
}

.interloader {
	position: relative;
	display: flex;
	width: 100%;
	height: 100%;

	@include lvh(100);
}

.panel-wrapper {
	display: flex;
	flex: 1;
	flex-direction: column;
	height: 100%;
	overflow: hidden;
}

.panel-top,
.panel-bottom {
	width: 105%;
	height: 100%;
	background: $whiteChoco;
}
</style>
