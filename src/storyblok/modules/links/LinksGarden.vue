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
import { $global } from '#stores/global.ts';
import type { LinksPageData } from '#storyblok/helpers/linksPage.ts';
import LinksCard from '#storyblok/partials/links/LinksCard.vue';
import LinksName from '#storyblok/partials/links/LinksName.vue';
import LinksShelf from '#storyblok/partials/links/LinksShelf.vue';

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
	const { items } = layLinks(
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
const laid = layLinks(page.path, first, words);
const items = ref<GardenItem[]>(laid.items);
/** The gear's shelves, each one's label on a screen of its own along the path */
const headings = laid.headings;
const thumbnails = computed(() => items.value.map(({ image }) => resized(image, 840)));

const garden = useStore($garden);
const lenis = useLenis();
const hydrated = ref(false);
const live = computed(() => hydrated.value && garden.value.status === 'ready');
const sectionRef = useTemplateRef<HTMLElement>('section');
const openingRef = useTemplateRef<HTMLElement>('opening');
const nameRef = useTemplateRef<InstanceType<typeof LinksName>>('name');
const writingRefs = useTemplateRef<HTMLElement[]>('writings');
const shelfRefs = useTemplateRef<InstanceType<typeof LinksShelf>[]>('shelves');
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
	const screen = narrow() ? 'narrow' : 'wide';
	const progress = clamp((scrollY - section.offsetTop) / range(), 0, 1) * reach(screen);
	$garden.setKey('progress', progress);
	// (a title once its screen is nearly there)
	headings.forEach(({ at }, index) => {
		if (Math.abs(progress - at[screen] / PATH.spacing) < 0.7) shelfRefs.value?.[index]?.enter();
	});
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

// What is written on the lawn follows it : the first screen, each title's
const lieOn = (element: HTMLElement | null | undefined, quad: ScreenQuad | undefined) => {
	if (!element) return;
	const transform = quad && quadTransform(element.offsetWidth, element.offsetHeight, quad.points);
	if (transform) element.style.transform = transform;
	element.classList.toggle('is-away', !transform);
};
const lay = (quads: readonly ScreenQuad[]) => {
	const lawns = quads.filter(({ kind }) => kind === 'lawn');
	lieOn(
		openingRef.value,
		lawns.find(({ index }) => index === -1)
	);
	writingRefs.value?.forEach((writing, index) =>
		lieOn(
			writing,
			lawns.find((quad) => quad.index === index)
		)
	);
};

const label = (item: GardenItem) =>
	item.product
		? t('viewProduct')
		: item.id === 'portrait'
			? t('linksAbout')
			: item.id === 'contact'
				? t('linksWrite')
				: t('discoverService');
/** The last print opens the site's contact forms (its mail only where nothing runs) */
const follow = (event: MouseEvent, item: GardenItem) => {
	trackNavigationClick(event, { buttonText: item.title || item.line });
	if (item.id !== 'contact') return;
	event.preventDefault();
	$global.setKey('isContactToggled', true);
};

// Their name once the lawn has spread round the portrait, the label after it (nothing to wait for where there is no
// garden)
let entered = false;
const enter = () => {
	const { rooted, status } = $garden.get();
	if (entered || !(rooted || status === 'unsupported')) return;
	entered = true;
	nameRef.value?.enter();
	cardRef.value?.enter();
};
const leave = () => {
	entered = true;
	nameRef.value?.leave();
	shelfRefs.value?.forEach((shelf) => shelf.leave());
	cardRef.value?.leave();
};

let unlisteners: (() => void)[] = [];
onMounted(() => {
	items.value = draw();
	onScroll();
	$garden.setKey('items', items.value);
	$garden.setKey(
		'writings',
		headings.map(({ at }) => at)
	);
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
	$garden.setKey('writings', []);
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
			<LinksName ref="name" class="links-garden-name" :name="page.name" :snowy :plain :drawn="live" />
			<LinksCard
				ref="card"
				class="links-garden-card"
				:about="page.about"
				:contacts="page.contacts"
				:biography="page.biography"
			/>
		</div>
		<template v-if="live">
			<div
				v-for="({ id, title, description }, index) in headings"
				:key="id"
				ref="writings"
				class="links-garden-writing is-away"
				:class="index % 2 ? 'is-right' : 'is-left'"
			>
				<LinksShelf ref="shelves" class="links-garden-shelf" :title="title" :description="description" />
			</div>
		</template>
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

// A title's screen, as it lies on the lawn
.links-garden-writing {
	--unit: min(23.25vw, 35.7svh);

	position: fixed;
	inset: 0 0 auto;
	z-index: 3;
	height: 100lvh;
	pointer-events: none;
	transform-origin: 0 0;

	&.is-away {
		visibility: hidden;
	}

	@media (max-aspect-ratio: 4 / 5) {
		--unit: 54vw;
	}
}

// (to one side, then the other, turned a little : across the screen it would fall under the prints by it)
.links-garden-shelf {
	position: absolute;
	top: 50%;
	width: max(300px, var(--unit) * 1.4);
	max-width: 80vw;
	translate: 0 -50%;

	.is-left & {
		left: 9vw;
		rotate: -1.6deg;
	}

	.is-right & {
		right: 9vw;
		justify-content: flex-end;
		rotate: 1.4deg;
	}

	@media (max-aspect-ratio: 4 / 5) {
		.is-left &,
		.is-right & {
			right: auto;
			left: 7vw;
			justify-content: flex-start;
			width: 76vw;
		}
	}
}

// Their name across the portrait, in the middle of the screen (where the loader is, which it falls on) : the first
// above it on its left, the last under it on its right, as signed. The portrait shows about 0.98 × 1.51 units
// (0.79 × 1.28 on a phone)
.links-garden-name {
	font-size: min(11vw, var(--unit) * 0.52);

	:deep(.is-first) {
		top: calc(50% - var(--unit) * 0.95);
		right: calc(50% + var(--unit) * 0.57);
	}

	:deep(.is-last) {
		top: calc(50% + var(--unit) * 0.875 - 0.8em);
		left: calc(50% + var(--unit) * 0.6);
	}

	&.is-plain {
		:deep(.is-first) {
			right: calc(50% + var(--unit) * 0.28);
		}

		:deep(.is-last) {
			left: calc(50% - var(--unit) * 0.12);
		}
	}

	// (too narrow : the first over the portrait, the last under it)
	@media (max-aspect-ratio: 4 / 5) {
		font-size: 30vw;

		&,
		&.is-plain {
			:deep(.is-first) {
				right: auto;
				left: 4.5vw;
			}

			:deep(.is-last) {
				right: 4.5vw;
				left: auto;
			}
		}

		:deep(.is-first) {
			top: calc(50% - var(--unit) * 0.71 - 0.8em);
		}

		:deep(.is-last) {
			top: calc(50% + var(--unit) * 0.67);
		}
	}
}

// (on the left, under their first name ; under it all on a phone)
.links-garden-card {
	position: absolute;
	top: calc(50% - var(--unit) * 0.25);
	right: calc(50% + var(--unit) * 0.6);
	width: max(330px, var(--unit) * 1.22);

	@media (max-aspect-ratio: 4 / 5) {
		top: calc(50% + var(--unit) * 0.67 + 30vw * 0.8 + 14px);
		right: auto;
		left: 7vw;
		width: min(84vw, 420px);
	}
}
</style>
