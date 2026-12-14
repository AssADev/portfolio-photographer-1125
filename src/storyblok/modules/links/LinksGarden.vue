<script setup lang="ts">
import { useStore } from '@nanostores/vue';
import { useLenis } from 'lenis/vue';
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';

import { t } from '#utils/i18n.ts';
import { clamp } from '#utils/math.ts';
import { resized } from '#utils/storyblokImage.ts';
import { trackNavigationClick } from '#utils/tracking.ts';

import GardenSheets from '#components/partials/GardenSheets.vue';

import { $garden, $gardenQuads } from '#stores/garden.ts';
import type { LinksPageData } from '#storyblok/helpers/linksPage.ts';
import LinksCard from '#storyblok/partials/links/LinksCard.vue';
import LinksName from '#storyblok/partials/links/LinksName.vue';

import type { GardenItem, ScreenQuad } from '../../../garden/Garden';
import { PATH } from '../../../garden/config';
import { type LinksProject, layLinks } from '../../../garden/linksPath';
import { quadTransform } from '../../../garden/quad';

/**
 * The links' page, a walk through the garden : their name written on the lawn round their portrait, where to find them
 * on a label ; further along, what they photograph (each service shown by one of its projects, another at each visit),
 * what is in their bag, laid in the grass, then a last print to write to them
 */
const { page } = defineProps<{ page: LinksPageData }>();

const words = {
	service: t('linksServices'),
	see: t('linksDiscover'),
	buy: t('linksSee'),
	meet: t('linksMeet'),
	session: t('linksSession'),
	write: t('linksWrite')
};

/** The projects drawn last time, so that others are this time (by service) */
const DRAWN = 'links-projects';
const remembered = () => {
	try {
		return JSON.parse(localStorage.getItem(DRAWN) ?? '{}') as Record<string, string>;
	} catch {
		return {};
	}
};
/** Each service by another of its projects than last time, and never the same one twice along the path */
const draw = () => {
	const last = remembered();
	const drawn: Record<string, string> = {};
	const items = layLinks(
		page.path,
		(projects, key) => {
			const taken = new Set(Object.values(drawn));
			const free = projects.filter(({ id }) => !taken.has(id));
			const others = free.filter(({ id }) => id !== last[key]);
			const among = [others, free, projects].find((each) => each.length)!;
			const project = among[Math.floor(Math.random() * among.length)];
			drawn[key] = project.id;
			return project;
		},
		words
	);
	try {
		localStorage.setItem(DRAWN, JSON.stringify(drawn));
	} catch {
		// (no storage here : drawn all the same, only without a memory)
	}
	return items;
};

// (the same on the server and as the page wakes up : drawn once it has)
const first = (projects: LinksProject[]) => projects[0];
const items = ref<GardenItem[]>(layLinks(page.path, first, words));
const thumbnails = computed(() => items.value.map(({ image }) => resized(image, 840)));

const garden = useStore($garden);
const lenis = useLenis();
const hydrated = ref(false);
const live = computed(() => hydrated.value && garden.value.status === 'ready');
const sectionRef = useTemplateRef<HTMLElement>('section');
const openingRef = useTemplateRef<HTMLElement>('opening');
const nameRef = useTemplateRef<InstanceType<typeof LinksName>>('name');
const cardRef = useTemplateRef<InstanceType<typeof LinksCard>>('card');

/** Cream on the snow by day : a deeper shadow holds them out of it */
const snowy = computed(() => live.value && garden.value.season === 'winter' && !garden.value.dusk);

/** No garden to run here : the name on the bare page, and no portrait between its words */
const plain = computed(() => hydrated.value && garden.value.status === 'unsupported');

/** How long the path is, on each screen (the home's pace : 95 screen hundredths from one print's place to the next) */
const reach = (screen: 'wide' | 'narrow') => (items.value.at(-1)?.at?.[screen].z ?? 0) / PATH.spacing;
const lengths = computed(() => ({ '--wide': reach('wide'), '--narrow': reach('narrow') }));
/** (as the garden tells them apart) */
const narrow = () => innerWidth / innerHeight < 0.8;
const range = () => Math.max(1, (sectionRef.value?.offsetHeight ?? 0) - innerHeight);

const onScroll = () => {
	const section = sectionRef.value;
	if (!section) return;
	const share = clamp((scrollY - section.offsetTop) / range(), 0, 1);
	$garden.setKey('progress', share * reach(narrow() ? 'narrow' : 'wide'));
};

/** Scrolls to what is focused from the keyboard */
const goTo = (index: number) => {
	const section = sectionRef.value;
	const at = items.value[index]?.at;
	if (!section || !at) return;
	const screen = narrow() ? 'narrow' : 'wide';
	const top = section.offsetTop + (at[screen].z / PATH.spacing / reach(screen)) * range();
	if (lenis.value) lenis.value.scrollTo(top, { duration: 1.4 });
	else scrollTo({ top, behavior: 'smooth' });
};

// What is written on the lawn follows it
let lying = false;
const lay = (quads: readonly ScreenQuad[]) => {
	const opening = openingRef.value;
	if (!opening) return;
	const lawn = quads.find(({ kind }) => kind === 'lawn');
	const transform = lawn && quadTransform(opening.offsetWidth, opening.offsetHeight, lawn.points);
	if (transform) opening.style.transform = transform;
	if (!!transform === lying) return;
	lying = !!transform;
	opening.classList.toggle('is-away', !lying);
};

const label = (item: GardenItem) =>
	item.product
		? t('viewProduct')
		: item.id === 'portrait'
			? t('linksAbout')
			: item.id === 'contact'
				? t('linksWrite')
				: t('discoverService');
const follow = (event: MouseEvent, item: GardenItem) =>
	trackNavigationClick(event, { buttonText: item.title || item.line });

// Their name once the lawn has spread, the label after it (nothing to wait for where there is no garden)
let entered = false;
const enter = () => {
	const { grown, status } = $garden.get();
	if (entered || !(grown || status === 'unsupported')) return;
	entered = true;
	nameRef.value?.enter();
	cardRef.value?.enter();
};
const leave = () => {
	entered = true;
	nameRef.value?.leave();
	cardRef.value?.leave();
};

let unlisteners: (() => void)[] = [];
onMounted(() => {
	items.value = draw();
	onScroll();
	$garden.setKey('items', items.value);
	addEventListener('scroll', onScroll, { passive: true });
	addEventListener('resize', onScroll);
	document.addEventListener('astro:before-preparation', leave);
	hydrated.value = true;
	unlisteners = [$gardenQuads.listen(lay), $garden.listen(enter)];
	enter();
});
// (as tall as its path only once live)
watch(live, onScroll, { flush: 'post' });

onBeforeUnmount(() => {
	$garden.setKey('items', null);
	$garden.setKey('hovered', null);
	unlisteners.forEach((unlisten) => unlisten());
	removeEventListener('scroll', onScroll);
	removeEventListener('resize', onScroll);
	document.removeEventListener('astro:before-preparation', leave);
});
</script>

<template>
	<section ref="section" class="links-garden" data-lawn :class="{ 'is-live': live }" :style="lengths">
		<div ref="opening" class="links-garden-opening">
			<LinksName ref="name" class="links-garden-name" :name="page.name" :snowy :plain />
			<LinksCard
				ref="card"
				class="links-garden-card"
				:about="page.about"
				:contacts="page.contacts"
				:biography="page.biography"
			/>
		</div>
		<GardenSheets :items :thumbnails :live :label @reach="goTo" @follow="follow" />
	</section>
</template>

<style lang="scss" scoped>
.links-garden {
	position: relative;
	z-index: 1;
	padding-bottom: 160px;

	&.is-live {
		height: calc(100svh + var(--wide) * 95svh);
		padding: 0;

		@media (max-aspect-ratio: 4 / 5) {
			height: calc(100svh + var(--narrow) * 95svh);
		}
	}
}

// The first screen, as it lies on the lawn (`--unit` : how large the garden's unit shows on a print held up)
.links-garden-opening {
	--unit: min(23.25vw, 35.7svh);

	position: relative;
	z-index: 3;
	height: 100svh;
	pointer-events: none;
	transform-origin: 0 0;

	.is-live & {
		position: fixed;
		inset: 0 0 auto;
		height: 100lvh;
	}

	&.is-away {
		visibility: hidden;
	}

	@media (max-aspect-ratio: 4 / 5) {
		--unit: 54vw;
	}
}

// Their first name before the portrait, their last after it, on one line
.links-garden-name {
	font-size: min(14.7vw, var(--unit) * 0.8);

	:deep(.is-first) {
		top: 31%;
		right: calc(50% + var(--unit) * 0.89);
	}

	:deep(.is-last) {
		top: 31%;
		left: calc(50% + var(--unit) * 0.24);
	}

	&.is-plain {
		:deep(.is-first) {
			right: calc(50% + var(--unit) * 0.28);
		}

		:deep(.is-last) {
			left: calc(50% - var(--unit) * 0.12);
		}
	}

	// (too narrow : one under the other, the first beside the portrait)
	@media (max-aspect-ratio: 4 / 5) {
		font-size: 32.4vw;

		&,
		&.is-plain {
			:deep(.is-first) {
				right: auto;
				left: 4.5vw;
			}

			:deep(.is-last) {
				left: 4.5vw;
			}
		}

		:deep(.is-first) {
			top: calc(50% - var(--unit) * 1.25);
		}

		:deep(.is-last) {
			top: calc(50% - var(--unit) * 0.67);
		}
	}
}

.links-garden-card {
	position: absolute;
	top: 60%;
	left: calc(50% + var(--unit) * 0.11);
	width: max(330px, var(--unit) * 1.22);

	@media (max-aspect-ratio: 4 / 5) {
		top: calc(50% - var(--unit) * 0.02);
		right: 7vw;
		left: auto;
		width: min(84vw, 420px);
	}
}
</style>
