<script setup lang="ts">
import { useStore } from '@nanostores/vue';
import { prefetch } from 'astro:prefetch';
import type Lenis from 'lenis';
import { useLenis } from 'lenis/vue';
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';

import { clamp } from '#utils/math.ts';

import GardenSheets from '#components/partials/GardenSheets.vue';

import { $garden } from '#stores/garden.ts';

import type { GardenItem } from '../../../garden/Garden';

/**
 * « Le fil au jardin » : the projects lie in the garden's lawn, one after the other along the scroll. The page only
 * holds their links (`GardenSheets`).
 */
const { items, thumbnails } = defineProps<{ items: GardenItem[]; thumbnails: string[]; alts: string[] }>();

const garden = useStore($garden);
const hydrated = ref(false);
const live = computed(() => hydrated.value && garden.value.status === 'ready');
const sectionRef = useTemplateRef<HTMLElement>('section');
const markers = ref<HTMLElement[]>([]);
const lenis = useLenis();

const progressOf = (scroll: number) => {
	const section = sectionRef.value;
	if (!section) return 0;
	const range = section.offsetHeight - innerHeight;
	const local = range > 0 ? (scroll - section.offsetTop) / range : 0;
	return clamp(local, 0, 1) * (items.length - 1);
};

/** Back from a project : the path stays on its print until the page is scrolled to it (the scroll restored first is not where it is) */
let pinned: number | null = null;
let pinnedSince = 0;
const toPinned = () => pinned !== null && goTo(pinned, true);
const onScroll = () => {
	const progress = progressOf(scrollY);
	if (pinned !== null) {
		if (Math.abs(progress - pinned) > 0.01 && performance.now() - pinnedSince < 1500) return;
		pinned = null;
	}
	$garden.setKey('progress', progress);
};

/** Scrolls to the print `index` (a link focused with the keyboard, the index panel) */
const goTo = (index: number, immediate = false) => {
	const marker = markers.value[index];
	if (!marker) return;
	// (lenis only measures the page a moment after its height has changed : just come back, it still took it for as short
	// as its plain list, and stopped far above the print)
	if (immediate) lenis.value?.resize();
	const top = marker.getBoundingClientRect().top + scrollY;
	if (lenis.value) lenis.value.scrollTo(top, { duration: immediate ? 0 : 1.4, immediate, force: immediate });
	else scrollTo({ top, behavior: immediate ? 'auto' : 'smooth' });
};

// The index asks for a print :
watch(
	() => garden.value.target,
	(target) => {
		if (target === null) return;
		goTo(target);
		$garden.setKey('target', null);
	}
);

/**
 * The settle : never while scrolling ; once the scroll has rested a moment, it drifts slowly to the nearest print
 * (any new scroll takes over at once)
 */
const SETTLE_DELAY = 420;
let settleTimeout: ReturnType<typeof setTimeout> | undefined;

const settle = () => {
	const instance = lenis.value;
	const section = sectionRef.value;
	if (!instance || !section || !markers.value.length || garden.value.status !== 'ready') return;
	const range = section.offsetHeight - innerHeight;
	const local = scrollY - section.offsetTop;
	if (range <= 0 || local < -2 || local > range + 2) return;
	const step = range / Math.max(1, items.length - 1);
	const target = section.offsetTop + Math.round(local / step) * step;
	const distance = Math.abs(target - scrollY);
	if (distance < 2) return;
	instance.scrollTo(target, {
		duration: Math.min(2.6, 1.5 + (distance / innerHeight) * 2),
		easing: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
		userData: { settle: true }
	});
};

const onLenisScroll = (instance: Lenis) => {
	clearTimeout(settleTimeout);
	if (instance.userData?.settle) return;
	settleTimeout = setTimeout(settle, SETTLE_DELAY);
};

// The project in the middle of the screen is fetched as soon as the path rests on it : opened, its page is there
watch(
	() => {
		const { progress } = garden.value;
		// (resting on it, not passing by it on the way to another)
		return live.value && Math.abs(progress - Math.round(progress)) < 0.02 ? Math.round(progress) : null;
	},
	(index) => {
		const href = index === null ? null : items[index]?.href;
		if (href) prefetch(href, { ignoreSlowConnection: false });
	}
);

// (as tall as its prints need only once live : the plain list before it is shorter)
watch(live, toPinned, { flush: 'post' });

let mounted = false;
let unlisten: (() => void) | undefined;
const listenLenis = (instance: Lenis) => {
	unlisten?.();
	unlisten = instance.on('scroll', onLenisScroll);
};
watch(lenis, (instance) => mounted && instance && listenLenis(instance));

onMounted(() => {
	// Back from a project's page : the home opens where its print lies (the lawn under that page was there), not at
	// its top
	const back = $garden.get().returnTo;
	const index = back ? items.findIndex((item) => item.href === back) : -1;
	$garden.setKey('returnTo', null);
	if (index >= 0) {
		pinned = index;
		pinnedSince = performance.now();
		toPinned();
		document.addEventListener('astro:page-load', toPinned, { once: true });
		$garden.setKey('progress', index);
	} else $garden.setKey('progress', progressOf(scrollY));
	$garden.setKey('items', items);
	addEventListener('scroll', onScroll, { passive: true });
	mounted = true;
	hydrated.value = true;
	if (lenis.value) listenLenis(lenis.value);
});

onBeforeUnmount(() => {
	$garden.setKey('items', null);
	$garden.setKey('hovered', null);
	unlisten?.();
	clearTimeout(settleTimeout);
	removeEventListener('scroll', onScroll);
	document.removeEventListener('astro:page-load', toPinned);
});

defineExpose({ goTo });
</script>

<template>
	<section
		ref="section"
		class="home-garden"
		data-lawn
		:class="{ 'is-live': live }"
		:style="{ '--count': items.length }"
		:aria-label="$t('gardenLabel')"
	>
		<GardenSheets :items :thumbnails :alts :live :label="() => $t('discoverProject')" @reach="goTo" />

		<div class="home-garden-track" aria-hidden="true">
			<div v-for="item in items" :key="item.id" ref="markers" class="home-garden-marker" />
		</div>
	</section>
</template>

<style lang="scss" scoped>
.home-garden {
	position: relative;
	z-index: 1;
	padding: 140px 20px 160px;

	&.is-live {
		height: calc(100svh + (var(--count) - 1) * 95svh);
		padding: 0;
	}
}

.home-garden-track {
	display: none;

	.is-live & {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		pointer-events: none;
	}
}

.home-garden-marker {
	flex: 0 0 95svh;
	height: 95svh;
}
</style>
