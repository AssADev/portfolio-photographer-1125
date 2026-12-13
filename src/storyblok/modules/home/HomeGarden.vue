<script setup lang="ts">
import { useStore } from '@nanostores/vue';
import { prefetch } from 'astro:prefetch';
import type Lenis from 'lenis';
import { useLenis } from 'lenis/vue';
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';

import { clamp } from '#utils/math.ts';

import Icon from '#components/utils/Icon.vue';

import { $garden, $gardenQuads } from '#stores/garden.ts';

import type { GardenItem, ScreenQuad } from '../../../garden/Garden';
import { quadTransform } from '../../../garden/quad';
import { drawNoteInk, drawTagInk } from '../../../garden/world/noteTexture';

/**
 * « Le fil au jardin » : the projects lie in the garden's lawn, one after the other along the scroll. The page only
 * holds their links : laid exactly over the prints and their notes (a projective transform per frame), focusable,
 * and a plain list of prints when the garden can't run (no WebGL, no JavaScript).
 */
const { items, thumbnails } = defineProps<{ items: GardenItem[]; thumbnails: string[] }>();

const garden = useStore($garden);
const hydrated = ref(false);
const live = computed(() => hydrated.value && garden.value.status === 'ready');
const sectionRef = useTemplateRef<HTMLElement>('section');
const markers = ref<HTMLElement[]>([]);
const printLinks = ref<(HTMLAnchorElement | null)[]>([]);
const noteLinks = ref<(HTMLAnchorElement | null)[]>([]);
const tagLinks = ref<(HTMLAnchorElement | null)[]>([]);
const inks = ref<(HTMLCanvasElement | null)[]>([]);
const tagInks = ref<(HTMLCanvasElement | null)[]>([]);
const lenis = useLenis();
let unsubscribe: (() => void) | undefined;

/** The links' box, mapped onto the sheets */
const BOX = 100;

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

/**
 * A note's words, drawn here over its sheet : sharp at the screen's own resolution, whatever the scene's. Drawn at
 * the size it shows at (its pixels per unit, in steps : redrawn only when that changes by a step)
 */
const INK_STEP = 1.08;
const inked = new Map<HTMLCanvasElement, number>();
const ink = (quad: ScreenQuad, shown: Set<HTMLElement>) => {
	const canvas = (quad.kind === 'tag' ? tagInks : inks).value[quad.index];
	const item = items[quad.index];
	if (!canvas || !item || !quad.ink) return;
	const { width, height, lines, amount } = quad.ink;
	const points = quad.ink.points ?? quad.points;
	const [[x0, y0], [x1, y1]] = points;
	const across = Math.hypot(x1 - x0, y1 - y0) / width;
	if (!(across > 1)) return;
	const step = INK_STEP ** Math.round(Math.log(across) / Math.log(INK_STEP));
	if (inked.get(canvas) !== step) {
		const scale = step * Math.min(devicePixelRatio, 3);
		if (quad.kind === 'tag') drawTagInk(canvas, item, width, height, scale);
		else drawNoteInk(canvas, item, lines ?? [item.title], width, height, scale);
		canvas.style.width = `${width * step}px`;
		canvas.style.height = `${height * step}px`;
		inked.set(canvas, step);
	}
	const transform = quadTransform(width * step, height * step, points);
	if (!transform) return;
	canvas.style.transform = transform;
	canvas.style.opacity = `${amount}`;
	shown.add(canvas);
};

// The links follow their sheets, every frame
const visible = new Set<HTMLElement>();
const place = (quads: readonly ScreenQuad[]) => {
	const shown = new Set<HTMLElement>();
	for (const quad of quads) {
		if (quad.kind === 'extra') continue;
		if (quad.ink) ink(quad, shown);
		const links = quad.kind === 'print' ? printLinks : quad.kind === 'tag' ? tagLinks : noteLinks;
		const element = links.value[quad.index];
		if (!element) continue;
		const transform = quadTransform(BOX, BOX, quad.points);
		if (!transform) continue;
		element.style.transform = transform;
		shown.add(element);
	}
	for (const element of visible) {
		if (shown.has(element)) continue;
		element.classList.remove('is-shown');
		element.style.transform = '';
		if (element instanceof HTMLCanvasElement) element.style.opacity = '0';
	}
	for (const element of shown) if (!visible.has(element)) element.classList.add('is-shown');
	visible.clear();
	shown.forEach((element) => visible.add(element));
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
	unsubscribe = $gardenQuads.listen(place);
	addEventListener('scroll', onScroll, { passive: true });
	mounted = true;
	hydrated.value = true;
	if (lenis.value) listenLenis(lenis.value);
});

onBeforeUnmount(() => {
	$garden.setKey('items', null);
	$garden.setKey('hovered', null);
	unsubscribe?.();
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
		:class="{ 'is-live': live }"
		:style="{ '--count': items.length }"
		:aria-label="$t('gardenLabel')"
	>
		<ol class="home-garden-prints">
			<li v-for="(item, index) in items" :key="item.id" class="home-garden-item">
				<a
					:ref="(element) => (printLinks[index] = element as HTMLAnchorElement | null)"
					class="home-garden-print"
					:href="item.href"
					draggable="false"
					:data-cursor-label="$t('discoverProject')"
					:aria-label="`${item.title}, ${item.service} ${item.date}`"
					@focus="live && goTo(index)"
				>
					<img
						class="home-garden-photo"
						:src="thumbnails[index]"
						:width="item.width"
						:height="item.height"
						loading="lazy"
						alt=""
						draggable="false"
					/>
				</a>
				<a
					:ref="(element) => (noteLinks[index] = element as HTMLAnchorElement | null)"
					class="home-garden-note"
					:href="item.href"
					tabindex="-1"
					aria-hidden="true"
				>
					<span class="home-garden-note-number">N° {{ item.number }}</span>
					<span class="home-garden-note-title">{{ item.title }}</span>
				</a>
				<canvas
					v-if="live"
					:ref="(element) => (inks[index] = element as HTMLCanvasElement | null)"
					class="home-garden-ink"
					aria-hidden="true"
				/>
				<canvas
					v-if="live && item.service"
					:ref="(element) => (tagInks[index] = element as HTMLCanvasElement | null)"
					class="home-garden-ink"
					aria-hidden="true"
				/>
				<a
					v-if="item.service"
					:ref="(element) => (tagLinks[index] = element as HTMLAnchorElement | null)"
					class="home-garden-tag"
					:href="item.serviceHref ?? item.href"
					:aria-label="`${$t('service')} : ${item.service}`"
				>
					<Icon name="square-small" />
					<span>{{ item.service }}</span>
					<Icon name="square-small" />
				</a>
			</li>
		</ol>

		<div class="home-garden-track" aria-hidden="true">
			<div v-for="item in items" :key="item.id" ref="markers" class="home-garden-marker" />
		</div>
	</section>
</template>

<style lang="scss" scoped>
$paper: #f6f0e3;
$ink: #2a2622;
$mute: #756d64;
$blush: #d98ea4;

.home-garden {
	position: relative;
	z-index: 1;
	padding: 140px 20px 160px;

	&.is-live {
		height: calc(100svh + (var(--count) - 1) * 95svh);
		padding: 0;
	}
}

// The plain list : the prints and their notes, one under the other
.home-garden-prints {
	display: flex;
	flex-direction: column;
	gap: 96px;
	align-items: center;
	padding: 0;
	margin: 0;
	list-style: none;

	.is-live & {
		position: fixed;
		inset: 0;
		z-index: 2;
		display: block;
		pointer-events: none;
	}
}

.home-garden-item {
	display: flex;
	flex-wrap: wrap;
	gap: 18px;
	align-items: flex-end;
	justify-content: center;

	&:nth-child(even) {
		flex-direction: row-reverse;
	}

	.is-live & {
		display: contents;
	}
}

.home-garden-print {
	display: block;
	width: min(78vw, 420px);
	padding: 16px 16px 62px;
	background: #fbfaf6;
	box-shadow:
		0 30px 60px -20px rgb(0 0 0 / 45%),
		0 2px 6px rgb(0 0 0 / 18%);
	transform: rotate(-1.2deg);

	.home-garden-item:nth-child(even) & {
		transform: rotate(1.4deg);
	}
}

.home-garden-photo {
	display: block;
	width: 100%;
	height: auto;
}

.home-garden-note {
	position: relative;
	display: flex;
	flex-direction: column;
	gap: 6px;
	min-width: 220px;
	padding: 18px 22px 22px;
	color: $ink;
	text-decoration: none;
	background: $paper;
	box-shadow: 0 20px 40px -18px rgb(0 0 0 / 40%);
	transform: rotate(2deg);
}

.home-garden-note-number {
	@include roobert(500, uppercase, 0.12em);

	align-self: flex-end;
	font-size: 10px;
	color: $mute;
}

.home-garden-note-title {
	@include romie(400);

	font-size: 44px;
	font-style: italic;
	line-height: 0.95;
	letter-spacing: -0.02em;
}

// The service's tag : one of the site's dark « dot » buttons, over the band's lower edge
.home-garden-tag {
	@include dot-button($white, $eerieBlack);

	display: flex;
	margin: -14px 0 0 -36px;
	text-decoration: none;
	transform: rotate(-1.5deg);

	@include hover {
		@include dot-button-hovered;
	}
}

// Live : the links are boxes laid over the sheets of the garden, invisible but for the keyboard's focus
.is-live {
	.home-garden-print,
	.home-garden-note,
	.home-garden-tag {
		position: absolute;
		top: 0;
		left: 0;
		width: 100px;
		height: 100px;
		padding: 0;
		margin: 0;
		overflow: hidden;
		color: transparent;
		background: none;
		box-shadow: none;
		transform: translate3d(-300vw, 0, 0);
		transform-origin: 0 0;
		transition: none;

		&.is-shown {
			pointer-events: auto;
		}

		> * {
			visibility: hidden;
		}

		&:focus-visible {
			outline: 0.6px solid rgb(255 255 255 / 90%);
			outline-offset: 1.2px;
		}
	}
}

// A note's words, sharp over its sheet (the scene leaves them out of it there)
.home-garden-ink {
	position: absolute;
	top: 0;
	left: 0;
	pointer-events: none;
	opacity: 0;
	transform: translate3d(-300vw, 0, 0);
	transform-origin: 0 0;
}

// Under a finger the tag's few pixels are too small a target : its box reaches further out, above and below it
@media (pointer: coarse) {
	.is-live .home-garden-tag {
		overflow: visible;

		&::after {
			content: '';
			position: absolute;
			inset: -130% -14%;
		}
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

<style lang="scss">
// The garden there or on its way, the page just come : its plain list is hidden until it wakes up
html.expects-garden .home-garden:not(.is-live) .home-garden-prints,
body.has-garden .home-garden:not(.is-live) .home-garden-prints {
	visibility: hidden;
}

// (the garden draws its own prints : the plain list's pictures not shown, so never loaded ; `expects-garden`, set
// before the page is laid out where it should run, lifted if it cannot)
html.expects-garden .home-garden-photo,
body.has-garden .home-garden-photo,
.home-garden.is-live .home-garden-photo {
	display: none;
}
</style>
