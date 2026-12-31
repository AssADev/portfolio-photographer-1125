<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';

import { t } from '#utils/i18n.ts';

import Icon from '#components/utils/Icon.vue';

import { $gardenQuads } from '#stores/garden.ts';

import type { GardenItem, ScreenQuad } from '../../garden/Garden';
import { frameShares } from '../../garden/config';
import { quadTransform } from '../../garden/quad';
import { drawNoteInk, drawTagInk } from '../../garden/world/noteTexture';

/**
 * The links of what lies in the garden : laid exactly over its prints, its labels and its tags (a projective transform
 * per frame), focusable ; their words, sharp ; and a plain list of prints when the garden can't run (no GPU, no
 * JavaScript)
 */
const { items, thumbnails, live } = defineProps<{
	items: GardenItem[];
	thumbnails: string[];
	/** What each print shows, for the search engines (the links say their own names aloud) */
	alts?: string[];
	/** The garden runs : over it */
	live: boolean;
	/** What the cursor says over it */
	label: (item: GardenItem) => string;
}>();

defineEmits<{
	/** Focused from the keyboard */
	reach: [index: number];
	follow: [event: MouseEvent, item: GardenItem];
}>();

let unsubscribe: (() => void) | undefined;
const printLinks = ref<(HTMLAnchorElement | null)[]>([]);
const noteLinks = ref<(HTMLAnchorElement | null)[]>([]);
const tagLinks = ref<(HTMLAnchorElement | null)[]>([]);
const inks = ref<(HTMLCanvasElement | null)[]>([]);
const tagInks = ref<(HTMLCanvasElement | null)[]>([]);
const lineInks = ref<(HTMLCanvasElement | null)[]>([]);

/** The links' box, mapped onto the sheets */
const BOX = 100;

const outside = (href: string) => /^https?:/.test(href);
const named = ({ title, line, service, date, href }: GardenItem) =>
	[title || line, `${service} ${date}`.trim(), outside(href) && t('linkNewWindow')].filter(Boolean).join(', ');

/**
 * A note's words, drawn here over its sheet : sharp at the screen's own resolution, whatever the scene's. Drawn at
 * the size it shows at (its pixels per unit, in steps : redrawn only when that changes by a step)
 */
const INK_STEP = 1.08;
const inked = new Map<HTMLCanvasElement, number>();
const ink = (quad: ScreenQuad, shown: Set<HTMLElement>) => {
	const canvas = (quad.kind === 'tag' ? tagInks : quad.kind === 'line' ? lineInks : inks).value[quad.index];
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
		if (quad.kind === 'tag') drawTagInk(canvas, item, 'service', width, height, scale);
		else if (quad.kind === 'line') drawTagInk(canvas, item, 'line', width, height, scale);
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
		if (quad.kind === 'extra' || quad.kind === 'lawn') continue;
		if (quad.ink) ink(quad, shown);
		if (quad.kind === 'line') continue;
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

onMounted(() => (unsubscribe = $gardenQuads.listen(place)));
onBeforeUnmount(() => unsubscribe?.());
</script>

<template>
	<ol class="garden-sheets" :class="{ 'is-live': live }">
		<li v-for="(item, index) in items" :key="item.id" class="garden-sheets-item" data-sheet>
			<a
				:ref="(element) => (printLinks[index] = element as HTMLAnchorElement | null)"
				class="garden-sheets-print"
				:class="{ 'is-product': item.product }"
				:style="item.product ? frameShares(1, 1) : frameShares(item.width, item.height)"
				:href="item.href"
				draggable="false"
				:target="outside(item.href) ? '_blank' : undefined"
				:rel="outside(item.href) ? 'noopener noreferrer' : undefined"
				:data-cursor-label="label(item)"
				:aria-label="named(item)"
				@focus="live && $emit('reach', index)"
				@click="$emit('follow', $event, item)"
			>
				<img
					v-develop
					class="garden-sheets-photo"
					:src="thumbnails[index]"
					:width="item.width"
					:height="item.height"
					loading="lazy"
					:alt="alts?.[index] ?? ''"
					draggable="false"
				/>
			</a>
			<a
				v-if="item.title"
				:ref="(element) => (noteLinks[index] = element as HTMLAnchorElement | null)"
				class="garden-sheets-note"
				:href="item.href"
				:target="outside(item.href) ? '_blank' : undefined"
				:rel="outside(item.href) ? 'noopener noreferrer' : undefined"
				tabindex="-1"
				aria-hidden="true"
				@click="$emit('follow', $event, item)"
			>
				<span class="garden-sheets-note-number" :class="{ 'is-line': item.line }">{{
					item.line ?? `N° ${item.number}`
				}}</span>
				<span class="garden-sheets-note-title">{{ item.title }}</span>
			</a>
			<canvas
				v-if="live && item.title"
				:ref="(element) => (inks[index] = element as HTMLCanvasElement | null)"
				class="garden-sheets-ink"
				aria-hidden="true"
			/>
			<canvas
				v-if="live && item.line && item.title"
				:ref="(element) => (lineInks[index] = element as HTMLCanvasElement | null)"
				class="garden-sheets-ink"
				aria-hidden="true"
			/>
			<canvas
				v-if="live && item.service"
				:ref="(element) => (tagInks[index] = element as HTMLCanvasElement | null)"
				class="garden-sheets-ink"
				aria-hidden="true"
			/>
			<a
				v-if="item.service"
				:ref="(element) => (tagLinks[index] = element as HTMLAnchorElement | null)"
				class="garden-sheets-tag"
				:href="item.serviceHref ?? item.href"
				:target="outside(item.serviceHref ?? item.href) ? '_blank' : undefined"
				:rel="outside(item.serviceHref ?? item.href) ? 'noopener noreferrer' : undefined"
				:tabindex="item.at ? -1 : undefined"
				:aria-hidden="item.at ? 'true' : undefined"
				:aria-label="`${$t('service')} : ${item.service}`"
				@click="$emit('follow', $event, item)"
			>
				<Icon name="square-small" />
				<span>{{ item.service }}</span>
				<Icon name="square-small" />
			</a>
		</li>
	</ol>
</template>

<style lang="scss" scoped>
$paper: #f6f0e3;
$ink: #2a2622;
$mute: #756d64;

// The plain list : the prints and their notes, one under the other
.garden-sheets {
	display: flex;
	flex-direction: column;
	gap: 96px;
	align-items: center;
	padding: 0;
	margin: 0;
	list-style: none;

	&.is-live {
		position: fixed;
		inset: 0;
		z-index: 2;
		display: block;
		pointer-events: none;
	}
}

.garden-sheets-item {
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

.garden-sheets-print {
	--wide: min(78vw, 420px);

	@include print-frame(var(--wide));

	display: block;
	width: var(--wide);
	background: #fbfaf6;
	box-shadow:
		0 30px 60px -20px rgb(0 0 0 / 45%),
		0 2px 6px rgb(0 0 0 / 18%);
	transform: rotate(-1.2deg);

	.garden-sheets-item:nth-child(even) & {
		transform: rotate(1.4deg);
	}
}

.garden-sheets-photo {
	display: block;
	width: 100%;
	height: auto;
}

.garden-sheets-note {
	position: relative;
	display: flex;
	flex-direction: column;
	gap: 6px;
	min-width: 220px;

	@include label-room;

	color: $ink;
	text-decoration: none;
	background: $paper;
	box-shadow: 0 20px 40px -18px rgb(0 0 0 / 40%);
	transform: rotate(2deg);
}

.garden-sheets-note-number {
	@include roobert(500, uppercase, 0.12em);

	align-self: flex-end;
	font-size: 10px;
	color: $mute;

	// (what it is : a coloured tag over its upper edge)
	&.is-line {
		position: absolute;
		top: -13px;
		left: 14px;
		padding: 6px 8px;
		font-size: 12px;
		line-height: 1;
		color: $ink;
		letter-spacing: 0;
		white-space: nowrap;
		background: $whiteChoco;
		border-radius: 3px;
		transform: rotate(-1.8deg);
	}
}

.garden-sheets-note-title {
	@include romie(400);

	font-size: 44px;
	font-style: italic;
	line-height: 0.95;
	letter-spacing: -0.02em;
}

// (cut out of its picture : on a studio paper, as in the garden)
.is-product .garden-sheets-photo {
	box-sizing: border-box;
	aspect-ratio: 1;
	padding: 10%;
	object-fit: contain;
	background: radial-gradient(#e9e1d3, #d9cebd 55%, #b9ab98);
}

// The service's tag : one of the site's dark « dot » buttons, over the band's lower edge
.garden-sheets-tag {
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
	.garden-sheets-print,
	.garden-sheets-note,
	.garden-sheets-tag {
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
.garden-sheets-ink {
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
	.is-live .garden-sheets-tag {
		overflow: visible;

		&::after {
			content: '';
			position: absolute;
			inset: -130% -14%;
		}
	}
}
</style>

<style lang="scss">
// The garden there or on its way, the page just come : its plain list is hidden until it wakes up
html.expects-garden .garden-sheets:not(.is-live),
body.has-garden .garden-sheets:not(.is-live) {
	visibility: hidden;
}

// (the garden draws its own prints : the plain list's pictures not shown, so never loaded ; `expects-garden`, set
// before the page is laid out where it should run, lifted if it cannot)
html.expects-garden .garden-sheets-photo,
body.has-garden .garden-sheets-photo,
.garden-sheets.is-live .garden-sheets-photo {
	display: none;
}
</style>
