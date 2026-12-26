<script setup lang="ts">
import { useStore } from '@nanostores/vue';
import { onClickOutside, onKeyStroke, useEventListener } from '@vueuse/core';
import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import gsap from 'gsap';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';

import { isOnLawn, isOnPond, isProjectUrl } from '#utils/homePath.ts';
import { resized } from '#utils/storyblokImage.ts';

import { $garden, setGardenSeason } from '#stores/garden.ts';
import { $pondOpening } from '#stores/pond.ts';

import { $eclipsed, endEclipse, pressSky } from '../../garden/eclipse';
import { SEASONS, type Season } from '../../garden/seasons';

/**
 * The garden's own buttons, top right (on the home only) : the season (it spreads from the print in front of you),
 * the dusk (and its fireflies), the index of the projects. Over the pond (the biography), its season and its dusk only
 */
const garden = useStore($garden);
const eclipsed = useStore($eclipsed);
const pondOpening = useStore($pondOpening);
const hydrated = ref(false);
onMounted(() => (hydrated.value = true));
const listed = computed(() => (hydrated.value ? garden.value.items || [] : []));
// (the last projects listed stay in the index while it goes)
const items = shallowRef<typeof listed.value>([]);
watch(listed, (next) => next.length && (items.value = next), { immediate: true });
const pond = computed(() => hydrated.value && garden.value.pond);
const there = computed(
	() =>
		// (once the pond opens)
		(pond.value && !pondOpening.value) ||
		(!!listed.value.length &&
			garden.value.status === 'ready' &&
			garden.value.opened &&
			garden.value.grown &&
			!garden.value.meadow)
);
/**
 * On the way to another page, from the click on : the season and the dusk stay, if the next one has them too, however long
 * its own scene takes to come ; else they all go then (gone with the page left, they were cut off in a frame : the
 * header, moved to the next page, loses its transitions)
 */
const way = ref<'stays' | 'goes' | null>(null);
const shown = computed(
	() => way.value !== 'goes' && (there.value || (way.value === 'stays' && garden.value.status !== 'unsupported'))
);
/** Without the index, the projects' only (the pond, the links' page) : the others in its place, it back once the lawn is */
const short = computed(() => pond.value || listed.value.length < 2 || !!listed.value[0].at || way.value === 'stays');
/** (come already : they slide aside for the index. As they come, each is at its place) */
const settled = ref(false);
watch(shown, (now) => {
	if (!now) settled.value = false;
	else requestAnimationFrame(() => requestAnimationFrame(() => (settled.value = shown.value)));
});
watch(there, (now) => {
	if (now && way.value === 'stays') way.value = null;
});
useEventListener(
	() => (hydrated.value ? document : null),
	'astro:before-preparation',
	({ to }: TransitionBeforePreparationEvent) => {
		const has = isOnPond(to) || (isOnLawn(to) && !isProjectUrl(to));
		way.value = !has ? 'goes' : shown.value ? 'stays' : null;
	}
);
useEventListener(
	() => (hydrated.value ? document : null),
	'astro:page-load',
	() => {
		// (no scene there after all : an address that does not exist)
		if (way.value === 'goes' || there.value || !document.querySelector('#app :is([data-pond], [data-lawn])'))
			way.value = null;
	}
);
const indexOpen = ref(false);
const panelRef = useTemplateRef<HTMLElement>('panel');
const rootRef = useTemplateRef<HTMLElement>('root');
const previewRef = useTemplateRef<HTMLElement>('cover');
/** The project whose cover shows beside the index (the row under the pointer) */
const previewed = ref<number | null>(null);
const previewItem = computed(() => (previewed.value === null ? null : (items.value[previewed.value] ?? null)));
/** Its cover, small */
const current = computed(() => Math.round(garden.value.progress));

/**
 * The choice shows at once on the buttons ; the garden only follows once the clicks have settled (clicked through in a
 * row, it changes once, smoothly, to the last one)
 */
const SETTLE = 220;
// (the day and the hour are the visitor's, not those of the build : told once the page has woken up, not while it does,
// the season built would have kept its drawing)
const season = ref<Season>('winter');
const dusk = ref(false);
onMounted(() => {
	season.value = garden.value.season;
	dusk.value = garden.value.dusk;
});
/** What the button shows : the night, as long as an eclipse lasts */
const dark = computed(() => dusk.value || eclipsed.value);
let seasonTimeout: ReturnType<typeof setTimeout> | undefined;
let duskTimeout: ReturnType<typeof setTimeout> | undefined;

const nextSeason = () => {
	const index = SEASONS.indexOf(season.value);
	season.value = SEASONS[(index + 1) % SEASONS.length];
	clearTimeout(seasonTimeout);
	seasonTimeout = setTimeout(() => setGardenSeason(season.value), SETTLE);
};

const toggleDusk = () => {
	// (an eclipse is seen in the water only)
	const kept = pond.value ? pressSky(dusk.value) : null;
	dusk.value = kept ?? !dusk.value;
	clearTimeout(duskTimeout);
	duskTimeout = setTimeout(() => $garden.setKey('dusk', dusk.value), SETTLE);
};

watch(pond, (there) => !there && endEclipse());
watch(
	() => garden.value.season,
	(value) => {
		clearTimeout(seasonTimeout);
		season.value = value;
	}
);
watch(
	() => garden.value.dusk,
	(value) => {
		clearTimeout(duskTimeout);
		dusk.value = value;
	}
);
onBeforeUnmount(() => {
	clearTimeout(seasonTimeout);
	clearTimeout(duskTimeout);
	clearTimeout(previewTimeout);
	timeline?.kill();
});

const goTo = (index: number) => {
	$garden.setKey('target', index);
	indexOpen.value = false;
};

/**
 * The index opens as a sheet unrolled from under its button, from its top down ; then what it holds comes in it one
 * after the other : its title, the rule under it drawn from the left, its rows from the first in sight to the last,
 * each rising a little as it fades in. It closes as it opened, the other way : the sheet rolls back up from its
 * bottom while what it holds fades away, all at once
 */
let timeline: gsap.core.Timeline | null = null;
let closing: gsap.core.Timeline | null = null;
/** `inset` clip paths of the sheet, rolled up and down (round its corners) */
const sheet = (panel: HTMLElement) => {
	const radius = getComputedStyle(panel).borderRadius || '0px';
	return { closed: `inset(0% 0% 100% 0% round ${radius})`, opened: `inset(0% 0% 0% 0% round ${radius})` };
};
const CONTENT = '.index-title, .index-rule, .index-list';
const build = (panel: HTMLElement) => {
	const { closed, opened } = sheet(panel);
	const list = panel.querySelector('.index-list')!.getBoundingClientRect();
	const rows = [...panel.querySelectorAll<HTMLElement>('li')].filter((row) => {
		const rect = row.getBoundingClientRect();
		return rect.bottom > list.top && rect.top < list.bottom;
	});
	return gsap
		.timeline({ paused: true })
		.fromTo(panel, { clipPath: closed }, { clipPath: opened, duration: 0.7, ease: 'power3.inOut' }, 0)
		.fromTo(
			panel.querySelectorAll('.index-title > *'),
			{ autoAlpha: 0, y: 10 },
			{ autoAlpha: 1, y: 0, duration: 0.6, ease: 'power3.out', stagger: 0.06 },
			0.2
		)
		.fromTo(
			panel.querySelector('.index-rule'),
			{ scaleX: 0 },
			{ scaleX: 1, duration: 0.7, ease: 'power3.inOut' },
			0.2
		)
		.fromTo(
			rows,
			{ autoAlpha: 0, y: 14 },
			{ autoAlpha: 1, y: 0, duration: 0.6, ease: 'power3.out', stagger: 0.04 },
			0.28
		);
};

watch(indexOpen, async (open) => {
	await nextTick();
	const panel = panelRef.value;
	if (!panel) return;
	if (open) {
		closing?.kill();
		timeline?.kill();
		gsap.set(panel, { autoAlpha: 1 });
		gsap.set(panel.querySelectorAll(`li, .index-title > *, ${CONTENT}`), { clearProps: 'all' });
		panel.querySelector<HTMLElement>('li.is-current')?.scrollIntoView({ block: 'center' });
		timeline = build(panel);
		timeline.play();
	} else {
		previewed.value = null;
		timeline?.pause();
		closing = gsap
			.timeline({
				onComplete: () => {
					gsap.set(panel, { autoAlpha: 0 });
					timeline?.kill();
					timeline = null;
				}
			})
			.fromTo(
				panel,
				{ clipPath: sheet(panel).opened },
				{ clipPath: sheet(panel).closed, duration: 0.5, ease: 'power3.inOut' },
				0
			)
			.to(panel.querySelectorAll(CONTENT), { autoAlpha: 0, duration: 0.45, ease: 'sine.inOut' }, 0);
	}
});

/** The cover of the row under the pointer, a small print beside the index, following it down the list */
let previewY: gsap.QuickToFunc | null = null;
let previewTimeout: ReturnType<typeof setTimeout> | undefined;
const unpreview = () => {
	clearTimeout(previewTimeout);
	previewTimeout = setTimeout(() => (previewed.value = null), 90);
};
/** Which way the pointer went from one row to the next (1 down the list, -1 up) : the way the new cover slides in */
const heading = ref(1);
const preview = (index: number, event: Event) => {
	clearTimeout(previewTimeout);
	const root = rootRef.value;
	const print = previewRef.value;
	const row = event.currentTarget as HTMLElement | null;
	if (!root || !print || !row) return;
	const y = row.getBoundingClientRect().top + row.offsetHeight / 2 - root.getBoundingClientRect().top;
	const from = previewed.value;
	if (from === null) gsap.set(print, { y });
	// (it glides up and down the list after the pointer, and only that : no tilt, no scale, no overshoot)
	previewY ??= gsap.quickTo(print, 'y', { duration: 0.9, ease: 'power3.out' });
	previewY(y);
	if (from !== null && from !== index) heading.value = index > from ? 1 : -1;
	previewed.value = index;
};

/**
 * The wheel over the index scrolls its list only : past its ends, or over its title, the site under it holds still
 * (the list itself never hands its scroll on : `overscroll-behavior`)
 */
const holdWheel = (event: WheelEvent) => {
	if (!(event.target as Element | null)?.closest('.index-list')) event.preventDefault();
};

watch([shown, short], () => {
	if (!shown.value || short.value) indexOpen.value = false;
});

onClickOutside(rootRef, () => (indexOpen.value = false));
onKeyStroke('Escape', () => (indexOpen.value = false));
</script>

<template>
	<div ref="root" class="garden-controls" :class="{ 'is-shown': shown, 'is-short': short, 'is-settled': settled }">
		<div class="buttons">
			<button
				class="control"
				type="button"
				:inert="!shown"
				:aria-label="$t('gardenSeason', { season: $t(`season-${season}`) })"
				@click="nextSeason"
			>
				<transition name="season">
					<svg v-if="season === 'spring'" key="spring" viewBox="0 0 24 24">
						<path d="M5.6 18.4C4.6 10.9 9.6 4.6 19.4 4.6c0 9.8-6.3 14.8-13.8 13.8zM3.6 20.4 13.6 10.4" />
					</svg>
					<svg v-else-if="season === 'summer'" key="summer" viewBox="1.2 0.8 21.6 21.6">
						<path d="M12 6v16.5M12 22.5c-.3-2.2-2.2-3.5-5-3.6M12 22.5c.3-2.2 2.2-3.5 5-3.6" />
						<path
							class="fill"
							transform="translate(12 6.5)"
							d="M0 0C-2.4 -1.36 -2.4 -4.84 0 -6.2 2.4 -4.84 2.4 -1.36 0 0Z"
						/>
						<path
							class="fill"
							transform="translate(12 10.8) rotate(-50)"
							d="M0 0C-2.3 -1.5 -2.3 -5.3 0 -6.8 2.3 -5.3 2.3 -1.5 0 0Z"
						/>
						<path
							class="fill"
							transform="translate(12 10.8) rotate(50)"
							d="M0 0C-2.3 -1.5 -2.3 -5.3 0 -6.8 2.3 -5.3 2.3 -1.5 0 0Z"
						/>
						<path
							class="fill"
							transform="translate(12 16.4) rotate(-50)"
							d="M0 0C-2.3 -1.5 -2.3 -5.3 0 -6.8 2.3 -5.3 2.3 -1.5 0 0Z"
						/>
						<path
							class="fill"
							transform="translate(12 16.4) rotate(50)"
							d="M0 0C-2.3 -1.5 -2.3 -5.3 0 -6.8 2.3 -5.3 2.3 -1.5 0 0Z"
						/>
					</svg>
					<svg v-else-if="season === 'autumn'" key="autumn" viewBox="0 0 24 24">
						<path
							d="M18.11 16.05Q18.82 15.69 19.54 15.33L20.81 14.7Q21.49 14.36 20.95 13.82L20.85 13.72Q20.31 13.18 20.65 12.5L21.13 11.54Q21.49 10.82 20.69 10.82L19.93 10.82Q19.13 10.82 19.13 10.02L19.13 9.26Q19.13 8.46 18.41 8.81L15.08 10.47Q14.36 10.82 14.52 10.04L15.38 5.69Q15.54 4.91 14.82 5.27L13.9 5.73Q13.18 6.09 12.93 5.33L12.25 3.27Q12 2.51 11.75 3.27L11.07 5.33Q10.82 6.09 10.1 5.73L9.18 5.27Q8.46 4.91 8.62 5.69L9.48 10.04Q9.64 10.82 8.92 10.47L5.59 8.81Q4.87 8.46 4.87 9.26L4.87 10.02Q4.87 10.82 4.07 10.82L3.31 10.82Q2.51 10.82 2.87 11.54L3.35 12.5Q3.69 13.18 3.15 13.72L3.05 13.82Q2.51 14.36 3.19 14.7L6.52 16.37Q7.24 16.73 6.99 17.49L6.3 19.51Q6.05 20.27 6.79 19.98L11.26 18.2Q12 17.91 12.74 18.2L17.21 19.98Q17.95 20.27 17.7 19.51L17.01 17.49Q16.76 16.73 17.47 16.37z"
						/>
					</svg>
					<svg v-else key="winter" viewBox="0 0 24 24">
						<path
							d="M12 12L12 2.6M9.7 4.4L12 6.7L14.3 4.4M12 12L20.14 7.3M17.43 6.21L16.59 9.35L19.73 10.19M12 12L20.14 16.7M19.73 13.81L16.59 14.65L17.43 17.79M12 12L12 21.4M14.3 19.6L12 17.3L9.7 19.6M12 12L3.86 16.7M6.57 17.79L7.41 14.65L4.27 13.81M12 12L3.86 7.3M4.27 10.19L7.41 9.35L6.57 6.21"
						/>
					</svg>
				</transition>
			</button>

			<button
				class="control"
				:class="{ 'is-dusk': dark }"
				type="button"
				:inert="!shown"
				:aria-pressed="dark"
				:aria-disabled="eclipsed"
				:aria-label="$t(dark ? 'gardenDay' : 'gardenDusk')"
				@click="toggleDusk"
			>
				<transition name="icon">
					<svg v-if="!dark" key="sun" viewBox="0 0 24 24">
						<circle class="fill" cx="12" cy="12" r="4.2" />
						<path
							d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"
						/>
					</svg>
					<svg v-else key="moon" viewBox="0 0 24 24">
						<path class="fill" d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />
						<circle class="fill" cx="18" cy="5" r="0.9" />
						<circle class="fill" cx="20.5" cy="9" r="0.6" />
					</svg>
				</transition>
			</button>

			<button
				class="control is-index"
				:class="{ 'is-on': indexOpen }"
				type="button"
				:inert="!shown || short"
				:aria-expanded="indexOpen"
				aria-controls="garden-index"
				:aria-label="$t('gardenIndex')"
				@click="indexOpen = !indexOpen"
			>
				<svg class="stack" viewBox="0 0 24 24">
					<path class="stack-back" d="M9 4.8 17.6 3.3a1 1 0 0 1 1.15.8l1.9 10.7a1 1 0 0 1-.8 1.15l-1.35.24" />
					<rect class="stack-front" x="4" y="7" width="11.5" height="14" rx="1" />
					<path class="stack-front" d="M4 17.4h11.5" />
				</svg>
			</button>
		</div>

		<nav
			id="garden-index"
			ref="panel"
			class="index"
			:inert="!indexOpen"
			:aria-label="$t('gardenIndex')"
			data-lenis-prevent
			@wheel="holdWheel"
		>
			<p class="index-title">
				<span class="name">{{ $t('gardenIndexTitle') }}</span>
				<span class="count">{{ String(items.length).padStart(2, '0') }}</span>
			</p>
			<span class="index-rule" aria-hidden="true" />
			<ol class="index-list" data-lenis-prevent>
				<li v-for="(item, index) in items" :key="item.id" :class="{ 'is-current': index === current }">
					<button
						type="button"
						:aria-current="index === current ? 'true' : undefined"
						@click="goTo(index)"
						@mouseenter="preview(index, $event)"
						@focus="preview(index, $event)"
						@mouseleave="unpreview"
						@blur="unpreview"
					>
						<span class="number">{{ item.number }}</span>
						<span class="title">{{ item.title }}</span>
						<span class="meta">{{ item.service }}</span>
					</button>
				</li>
			</ol>
		</nav>

		<div ref="cover" class="index-preview" :class="{ 'is-shown': previewItem && indexOpen }" aria-hidden="true">
			<div class="index-drift">
				<div class="index-sway">
					<div class="index-photo" :class="heading > 0 ? 'is-down' : 'is-up'">
						<transition name="cover">
							<img
								v-if="previewItem"
								:key="previewItem.id"
								:src="resized(previewItem.image, 360)"
								:width="previewItem.width"
								:height="previewItem.height"
								alt=""
								loading="lazy"
								decoding="async"
								draggable="false"
							/>
						</transition>
					</div>
				</div>
			</div>
		</div>
	</div>
</template>

<style scoped lang="scss">
.garden-controls {
	position: fixed;
	top: var(--ui-inset);
	right: var(--ui-inset);
	z-index: 31;
	display: flex;
	flex-direction: column;
	align-items: flex-end;
	pointer-events: none;

	&.is-shown .control {
		pointer-events: auto;
	}
}

.buttons {
	display: flex;
	gap: var(--ui-gap);
}

.control {
	@include control-button;

	// Its arrival : grown from its centre, one after the other from the corner (the index, the day, the seasons),
	// its icon growing in after it ; gone the other way round (the seasons first), quicker, its icon shrinking away with it
	scale: 0;
	transition:
		background 0.4s $power2Out,
		translate var(--slide, 0s) $power3InOut,
		scale 0.5s $power3InOut calc(var(--leave-order) * 0.06s);

	.is-settled & {
		--slide: 0.6s;
	}

	.is-short &:not(.is-index) {
		translate: calc(var(--header-height) + var(--ui-gap)) 0;
	}

	@for $i from 1 through 4 {
		&:nth-last-child(#{$i}) {
			--order: #{$i - 1};
		}

		&:nth-child(#{$i}) {
			--leave-order: #{$i - 1};
		}
	}

	.is-shown & {
		scale: 1;
		transition:
			background 0.4s $power2Out,
			translate var(--slide, 0s) $power3InOut,
			scale 0.8s $expoOut calc(0.2s + var(--order) * 0.1s);

		// (its growth on `transform`, the hover keeping `scale` with its own timing ; a transition, not an animation :
		// the buttons, moved across the pages, would else replay it, their icons gone in the meantime)
		svg {
			opacity: 1;
			transform: none;
			transition:
				opacity 0.7s $power4Out calc(0.32s + var(--order) * 0.1s),
				transform 0.7s $power4Out calc(0.32s + var(--order) * 0.1s),
				scale 0.5s $elasticOut;
		}
	}

	// (the index alone, as they all go : the others take its place meanwhile)
	.is-shown.is-short &.is-index {
		pointer-events: none;
		scale: 0;
		transition:
			background 0.4s $power2Out,
			scale 0.4s $power3InOut;

		svg {
			opacity: 0;
			transform: scale(0.5);
			transition:
				transform 0.3s $power2In,
				opacity 0.3s $power2In;
		}
	}

	@include hover {
		svg {
			scale: 1.12;
		}

		.stack-back {
			transform: translate3d(1px, -1px, 0) rotate(4deg);
		}
	}

	&.is-dusk,
	&.is-on {
		color: $eerieBlack;
		background: $whiteChoco;
	}

	svg {
		position: relative;
		width: 18px;
		height: 18px;
		overflow: visible;
		opacity: 0;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.6;
		stroke-linecap: round;
		stroke-linejoin: round;
		transform: scale(0.5);
		transition:
			transform 0.3s $power2In calc(var(--leave-order) * 0.06s),
			opacity 0.3s $power2In calc(var(--leave-order) * 0.06s),
			scale 0.5s $elasticOut;

		.fill {
			fill: currentColor;
			stroke: none;
		}
	}

	// The index : a little stack of prints, the one behind turning away on hover, open
	.stack-back {
		transform-origin: 12px 14px;
		transition: transform 0.5s $elasticOut;
	}

	&.is-on .stack-back {
		transform: translate3d(1.5px, -1px, 0) rotate(7deg);
	}
}

// The icons' changes (under `.buttons .control svg` : above its own transition, whatever the hover)
.buttons .control svg {
	&.season-enter-active {
		transition:
			opacity 0.35s $power2Out 0.28s,
			transform 0.7s $elasticOut 0.28s,
			scale 0.5s $elasticOut;
	}

	&.season-leave-active,
	&.icon-leave-active {
		position: absolute;
	}

	&.season-leave-active {
		transition:
			opacity 0.18s $power2In,
			transform 0.22s $power2In,
			scale 0.5s $elasticOut;
	}

	&.season-enter-from {
		opacity: 0;
		transform: translate3d(0, -9px, 0) scale(0.6);
	}

	&.season-leave-to {
		opacity: 0;
		transform: translate3d(0, 10px, 0) scale(0.7);
	}

	&.icon-enter-active {
		transition:
			opacity 0.3s $power2Out 0.28s,
			transform 0.75s $elasticOut 0.28s,
			scale 0.5s $elasticOut;
	}

	&.icon-leave-active {
		transition:
			opacity 0.18s $power2In,
			transform 0.22s $power2In,
			scale 0.5s $elasticOut;
	}

	&.icon-enter-from {
		opacity: 0;
		transform: translate3d(0, -8px, 0) scale(0.4);
	}

	&.icon-leave-to {
		opacity: 0;
		transform: translate3d(0, 8px, 0) scale(0.4);
	}
}

// The index : a sheet of the site's paper unrolled from under its button
.index {
	visibility: hidden;
	width: min(var(--drawer-max-width), calc(100vw - var(--ui-inset) * 2));
	margin-top: var(--ui-gap);
	overflow: hidden;
	color: $eerieBlack;
	pointer-events: auto;
	background: $whiteChoco;
	border-radius: var(--border-radius);
	box-shadow: 0 18px 50px -18px rgba($eerieBlack, 0.45);
}

.index-title {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	padding: 24px 22px 18px;

	// (its box down to the foot of its italic « j » : uncovered, its clip goes no lower than it)
	.name {
		@include romie(400);

		padding-bottom: 0.14em;
		margin-bottom: -0.14em;
		font-size: 28px;
		font-style: italic;
		line-height: 1.1;
		letter-spacing: -0.01em;
	}

	// (as the total of a project's page's count : italic figures, in grey)
	.count {
		@include romie(400);

		font-size: 20px;
		font-style: italic;
		font-variant-numeric: tabular-nums;
		line-height: 1;
		color: $mute;
		letter-spacing: -0.02em;
	}
}

// The rule under its title : the list is another part of the sheet
.index-rule {
	display: block;
	height: 1px;
	margin-inline: 22px;
	background: rgba($eerieBlack, 0.2);
	transform-origin: 0 50%;
}

.index-list {
	@include hide-scrollbar;

	max-height: min(60svh, 520px);
	padding: 6px 8px 12px;
	overflow-y: auto;
	overscroll-behavior: contain;
	mask-image: linear-gradient(to bottom, #000 calc(100% - 26px), transparent 100%);

	// (the rules between its rows, as the one under its title : as dark, as far in from the sheet's edges)
	li + li {
		position: relative;

		&::before {
			content: '';
			position: absolute;
			top: 0;
			right: 14px;
			left: 14px;
			height: 1px;
			background: rgba($eerieBlack, 0.2);
		}
	}

	// A row : its number, its name whole (on two lines if it must : never cut), its service under it
	button {
		@include a11y-focus(-2px);

		position: relative;
		display: grid;
		grid-template-columns: 24px 1fr;
		column-gap: 14px;
		align-items: start;
		width: 100%;
		padding: 13px 14px 12px;
		text-align: left;
		border-radius: var(--border-radius);
		transition:
			opacity 0.45s $power2Out,
			background 0.45s $power2Out;
	}

	// (its number as the pictures' count on a project's page : figures of the italic serif, the same width each)
	.number {
		@include romie(400);

		grid-row: 1 / span 2;
		padding-top: 6px;
		font-size: 17px;
		font-style: italic;
		font-variant-numeric: tabular-nums;
		line-height: 1;
		color: $mute;
		letter-spacing: -0.02em;
		transition: color 0.35s $power2Out;
	}

	.title {
		@include romie(400);

		font-size: 23px;
		font-style: italic;
		line-height: 1.1;
		text-wrap: balance;
		overflow-wrap: anywhere;
		transition: transform 0.6s $power4Out;
	}

	.meta {
		@include caps(9px);

		margin-top: 6px;
		color: $mute;
		transition:
			color 0.35s $power2Out,
			transform 0.6s $power4Out;
	}

	// The project in view : its row a shade of the sheet darker, its number and service in ink ; the row under the
	// pointer only darkens its figures, its name stepping aside
	.is-current button {
		background: rgba($eerieBlack, 0.06);
	}

	// (its shade a block of its own : the rules over and under it give way to it)
	li.is-current::before,
	li.is-current + li::before {
		opacity: 0;
	}

	.is-current button,
	button:focus-visible {
		.number,
		.meta {
			color: $eerieBlack;
		}
	}

	@media (hover: hover) and (pointer: fine) {
		button:hover {
			.title,
			.meta {
				transform: translate3d(7px, 0, 0);
			}

			.number,
			.meta {
				color: $eerieBlack;
			}
		}

		&:hover li:not(:hover) button {
			opacity: 0.36;
		}
	}
}

// The cover of the row under the pointer : a small print beside the index, following it
.index-preview {
	position: absolute;
	top: 0;
	right: calc(min(var(--drawer-max-width), 100vw - var(--ui-inset) * 2) + 16px);
	display: none;
	width: 168px;
	margin-top: -70px;
	pointer-events: none;
	opacity: 0;
	transition: opacity 0.45s $sineInOut;

	@media (hover: hover) and (pointer: fine) and (width >= 760px) {
		display: block;
	}

	&.is-shown {
		opacity: 1;
	}

	// While it is there it floats, as if on a breath of air : up and down, side to side and turning a little, each
	// at its own pace, so the three never meet in the same way twice
	.index-drift {
		animation: bob 5.6s $sineInOut -2.8s infinite alternate;
	}

	.index-sway {
		display: grid;
		padding: 7px 7px 26px;
		background: #f6f3ec;
		border-radius: 2px;
		box-shadow: 0 16px 40px -14px rgba($eerieBlack, 0.55);
		transform-origin: 50% 30%;
		animation:
			wander 8.2s $sineInOut -4.1s infinite alternate,
			tilt 6.8s $sineInOut -3.4s infinite alternate;
	}

	@media (prefers-reduced-motion: reduce) {
		.index-drift,
		.index-sway {
			animation: none;
		}
	}

	// Its photo's window : the new cover slides in the way the pointer went, pushing the one before out the other side
	.index-photo {
		display: grid;
		height: 118px;
		overflow: hidden;
		background: rgba($eerieBlack, 0.08);

		--enter: -100%;
		--leave: 100%;

		&.is-up {
			--enter: 100%;
			--leave: -100%;
		}
	}

	img {
		grid-area: 1 / 1;
		width: 100%;
		height: 118px;
		object-fit: cover;
	}

	.cover-enter-active,
	.cover-leave-active {
		transition: translate 0.55s $power3Out;
	}

	.cover-enter-from {
		translate: 0 var(--enter);
	}

	.cover-leave-to {
		translate: 0 var(--leave);
	}
}

@keyframes bob {
	from {
		translate: 0 -4px;
	}

	to {
		translate: 0 4px;
	}
}

@keyframes wander {
	from {
		translate: -4px 0;
	}

	to {
		translate: 4px 0;
	}
}

@keyframes tilt {
	from {
		rotate: -2.5deg;
	}

	to {
		rotate: 2.5deg;
	}
}
</style>

<style lang="scss">
// (a panel of the header open : on a low screen it comes up to them, over them)
body.has-panel-open .garden-controls {
	z-index: -1;
}
</style>
