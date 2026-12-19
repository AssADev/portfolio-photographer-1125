<script setup lang="ts">
import { useEventListener } from '@vueuse/core';
import { onBeforeUnmount, ref, useTemplateRef } from 'vue';

import { trackNavigationClick } from '#utils/tracking.ts';

import TextRuns from '#components/utils/TextRuns.vue';

import { $global } from '#stores/global.ts';
import type { ServiceOffer, ServicePageData } from '#storyblok/helpers/servicePage.ts';
import RingsOnPaper from '#storyblok/partials/pond/RingsOnPaper.vue';

/**
 * Everything the offers hold, side by side, on a panel that slides in from the right, the pond darkened beside it : a
 * click on the water, Escape or its cross closes it
 */
const { overview } = defineProps<{ overview: ServicePageData['overview']; offers: ServiceOffer[] }>();

/** What comes after the panel : its rows, each a little after the one over it (those past the screen's foot together) */
const ROWS_APART = 16;
const HEAD_ROWS = 2;
const firstRow = (part: number) =>
	overview.parts.slice(0, part).reduce((sum, { rows }) => sum + rows.length + 1, HEAD_ROWS);
const rowAt = (row: number) => ({ '--row': Math.min(row, ROWS_APART) });

const dialogRef = useTemplateRef<HTMLDialogElement>('dialog');
const panelRef = useTemplateRef<HTMLElement>('panel');
const closeRef = useTemplateRef<HTMLButtonElement>('cross');
const shown = ref(false);
/** How long it slides away (ms) */
const SLIDE = 700;
let closing: ReturnType<typeof setTimeout> | undefined;

const open = () => {
	clearTimeout(closing);
	if (!dialogRef.value?.open) dialogRef.value?.showModal();
	dialogRef.value?.scrollTo(0, 0);
	panelRef.value?.scrollTo(0, 0);
	closeRef.value?.focus({ preventScroll: true });
	$global.setKey('lockScroll', true);
	// (laid out past the edge first, then slid in)
	requestAnimationFrame(() => requestAnimationFrame(() => (shown.value = true)));
};
const close = () => {
	shown.value = false;
	$global.setKey('lockScroll', false);
	clearTimeout(closing);
	closing = setTimeout(() => dialogRef.value?.close(), SLIDE);
};
defineExpose({ open });
// (the water beside the panel : the dialog itself, which Escape closes from the keyboard)
useEventListener(dialogRef, 'click', ({ target }) => target === dialogRef.value && close());

onBeforeUnmount(() => {
	clearTimeout(closing);
	if (shown.value) $global.setKey('lockScroll', false);
});
</script>

<template>
	<dialog
		ref="dialog"
		class="service-summary"
		:class="{ 'is-shown': shown }"
		:style="{ '--offers': offers.length }"
		aria-labelledby="service-summary-title"
		@cancel.prevent="close"
	>
		<div ref="panel" class="service-summary-panel" data-lenis-prevent>
			<RingsOnPaper class="service-summary-rings" />
			<button
				ref="cross"
				type="button"
				class="service-summary-close"
				:aria-label="$t('serviceSummaryClose')"
				@click="close"
			>
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
			</button>
			<header class="service-summary-head">
				<h2 id="service-summary-title" class="service-summary-title">
					<span class="service-summary-rise"><TextRuns :runs="overview.title" /></span>
				</h2>
				<a
					v-if="overview.brochure"
					class="service-summary-brochure"
					:href="overview.brochure"
					target="_blank"
					rel="noopener noreferrer"
					@click="trackNavigationClick"
					>{{ $t('downloadTheBrochure') }}</a
				>
			</header>
			<table class="service-summary-table">
				<thead>
					<tr :style="rowAt(1)">
						<td class="is-label" />
						<th
							v-for="(offer, index) in offers"
							:key="offer.id"
							scope="col"
							:style="{ '--column': index + 1 }"
							:class="{ 'is-popular': offer.isPopular }"
						>
							<span v-if="offer.isPopular" class="service-summary-popular">{{
								$t('servicePopular')
							}}</span>
							<span class="service-summary-rise">
								<em class="service-summary-offer">{{ offer.title }}</em>
								<span class="service-summary-price">{{ offer.price }}<small>€</small></span>
							</span>
						</th>
					</tr>
				</thead>
				<tbody v-for="(part, rank) in overview.parts" :key="part.title">
					<tr class="is-part" :style="rowAt(firstRow(rank))">
						<th :colspan="offers.length + 1" scope="rowgroup">
							<span class="service-summary-rise">
								<span class="service-summary-part">{{ part.title }}</span>
								<span v-if="part.text" class="service-summary-text">{{ part.text }}</span>
							</span>
						</th>
					</tr>
					<tr
						v-for="(row, line) in part.rows"
						:key="row.label"
						:class="{ 'is-same': !row.values }"
						:style="rowAt(firstRow(rank) + line + 1)"
					>
						<th scope="row" class="is-label" :colspan="row.values || row.same ? 1 : offers.length + 1">
							<span class="service-summary-rise">{{ row.label }}</span>
						</th>
						<template v-if="row.values">
							<td
								v-for="(value, index) in row.values"
								:key="index"
								:class="{ 'is-popular': offers[index].isPopular }"
								:style="{ '--column': index + 1 }"
							>
								<span class="service-summary-rise">{{ value }}</span>
							</td>
						</template>
						<td v-else-if="row.same" :colspan="offers.length" :style="{ '--column': 1 }">
							<span class="service-summary-rise">{{ row.same }}</span>
						</td>
					</tr>
				</tbody>
			</table>
		</div>
	</dialog>
</template>

<style lang="scss" scoped>
.service-summary {
	position: fixed;
	inset: 0;
	width: 100%;
	max-width: none;
	height: 100%;
	max-height: none;
	padding: 0;
	margin: 0;

	// (never scrolled sideways to what has the focus, its panel still past the edge)
	overflow: hidden;
	overflow: clip;
	color: $ink;
	background: none;
	border: 0;

	// (the pond darkened)
	&::backdrop {
		background: rgb(6 16 18 / 0%);
		transition: background 0.7s $power2Out;
	}

	&.is-shown::backdrop {
		background: rgb(6 16 18 / 70%);
	}
}

.service-summary-panel {
	--put-back: 0s linear 0.7s;

	position: absolute;
	inset: 0 0 0 auto;
	width: min(820px, 100%);
	padding: 64px 52px 40px;
	overflow: hidden auto;
	overscroll-behavior: contain;
	background: $card;
	box-shadow: -30px 0 60px -30px rgb(0 0 0 / 70%);
	transform: translate3d(106%, 0, 0);
	transition: transform 0.7s $power3InOut;

	.is-shown & {
		transform: none;
		transition: transform 0.9s $power4Out;
	}

	@media (prefers-reduced-motion: reduce) {
		transition-duration: 0.01s !important;
	}
}

/*
 * What is on the panel comes once it is nearly there, from its top to its foot (`--row`), each row from its left to its
 * right (`--column`) : its line is drawn, its words rise from under their own foot. Closed, all goes away with the panel,
 * then is put back for the next time
 */

.service-summary-rise {
	display: block;
	transform: translate3d(0, calc(100% + 36px), 0) rotate(3deg);
	transform-origin: 0 50%;
	transition: transform var(--put-back);

	.is-shown & {
		transform: none;
		transition: transform 1.2s $power4Out;
		transition-delay: calc(0.36s + var(--row, 0) * 0.075s + var(--column, 0) * 0.07s);
	}
}

// (its rings spread from their middle, one after the other)
.service-summary-rings {
	width: 300px;
	height: 300px;

	:deep(circle) {
		transform: scale(0);
		transform-origin: 160px 40px;
		transition: transform var(--put-back);

		@for $ring from 1 through 5 {
			&:nth-child(#{$ring}) {
				--ring: #{$ring};
			}
		}
	}

	.is-shown & :deep(circle) {
		transform: none;
		transition: transform 1.6s $power4Out calc(0.25s + var(--ring) * 0.09s);
	}
}

.service-summary-close {
	@include control-button;

	position: absolute;
	top: 20px;
	right: 20px;
	z-index: 1;
	rotate: -90deg;
	scale: 0;
	transition:
		scale var(--put-back),
		rotate var(--put-back);

	.is-shown & {
		rotate: 0deg;
		scale: 1;
		transition:
			scale 0.8s $power4Out 0.45s,
			rotate 0.8s $power4Out 0.45s;
	}

	svg {
		width: 18px;
		height: 18px;
		fill: none;
		stroke: currentcolor;
		stroke-width: 1.6;
		stroke-linecap: round;
		transition: scale 0.5s $elasticOut;
	}

	@include hover {
		svg {
			scale: 1.12;
		}
	}
}

.service-summary-head {
	position: relative;
	display: flex;
	gap: 20px;
	align-items: flex-end;
	justify-content: space-between;
	margin-bottom: 40px;
}

.service-summary-title {
	@include romie(400, none, -0.01em);

	max-width: 8em;

	// (cut under its letters' tails)
	padding-bottom: 0.2em;
	margin: 0 0 -0.2em;
	overflow: hidden;
	font-size: 52px;
	line-height: 1;

	:deep(em) {
		font-style: italic;
	}
}

.service-summary-brochure {
	@include caps(11px, 0.08em);
	@include a11y-focus(3px);

	position: relative;
	flex: none;
	padding: 12px 14px;
	color: $ink;
	background: $whiteChoco;
	border-radius: 3px;
	clip-path: inset(0 100% 0 0);
	transition: clip-path var(--put-back);

	.is-shown & {
		clip-path: inset(-6px);
		transition:
			background 0.4s $power2Out,
			clip-path 0.9s $power4Out 0.6s;
	}

	@include hover {
		background: #e2dacb;
	}
}

.service-summary-table {
	@include roobert(400);

	position: relative;
	width: 100%;
	font-size: 14px;
	line-height: 1.4;
	table-layout: fixed;
	border-collapse: collapse;

	// (the line over it, and the tint of its column : drawn from one edge to the other)
	td,
	th {
		--line: transparent;
		--tint: transparent;

		padding: 11px 8px;
		overflow: hidden;
		font-weight: 400;
		vertical-align: middle;
		text-align: center;
		background:
			linear-gradient(var(--line), var(--line)) no-repeat 0 0 / 0 1px,
			linear-gradient(var(--tint), var(--tint)) no-repeat 0 0 / 100% 0;
		transition: background-size var(--put-back);
	}

	.is-label {
		width: 37%;
		padding-left: 0;
		text-align: left;
	}

	.is-popular {
		--tint: #{rgba($ink, 0.05)};
	}

	thead th {
		padding: 10px 8px 18px;
		vertical-align: bottom;
	}

	tbody tr:not(.is-part) > * {
		--line: #{rgba($ink, 0.12)};
	}

	.is-part th {
		padding: 30px 0 12px;
		text-align: left;
	}

	tbody td {
		font-size: 16px;
	}
}

.service-summary-popular {
	@include caps(9px, 0.08em);

	display: block;
	width: fit-content;
	padding: 4px 7px;
	margin: 0 auto 10px;
	color: $card;
	background: $eerieBlack;
	border-radius: 3px;
	scale: 0;
	transition: scale var(--put-back);

	.is-shown & {
		scale: 1;
		transition: scale 0.8s $power4Out 0.75s;
	}
}

.service-summary-offer {
	@include romie(400);

	display: block;
	font-size: 26px;
	font-style: italic;
	line-height: 1;
}

.service-summary-price {
	@include roobert(400, none, -0.03em);

	display: block;
	margin-top: 10px;
	font-size: 30px;
	line-height: 1;

	small {
		font-size: 0.5em;
	}
}

.service-summary-part {
	@include romie(400);

	display: block;
	font-size: 24px;
	line-height: 1.1;
}

.service-summary-text {
	display: block;
	max-width: 40em;
	margin-top: 6px;
	color: $mute;
}

.is-shown .service-summary-table :is(td, th) {
	background-size:
		100% 1px,
		100% 100%;
	transition: background-size 0.9s $power3InOut;
	transition-delay: calc(0.25s + var(--row, 0) * 0.075s + var(--column, 0) * 0.07s);
}

@media (prefers-reduced-motion: reduce) {
	.service-summary *,
	.service-summary-rings :deep(circle) {
		transition-delay: 0s !important;
		transition-duration: 0.01s !important;
	}
}

// On a phone : the whole screen, what a row is about over its values
@include mq($until: tablet) {
	.service-summary-panel {
		padding: 76px 18px 40px;
	}

	.service-summary-head {
		flex-direction: column;
		gap: 22px;
		align-items: flex-start;
		margin-bottom: 30px;
	}

	.service-summary-title {
		font-size: 42px;
	}

	.service-summary-table {
		display: block;

		thead,
		tbody {
			display: block;
		}

		tr {
			display: grid;
			grid-template-columns: repeat(var(--offers), minmax(0, 1fr));
		}

		thead .is-label {
			display: none;
		}

		thead th {
			display: flex;
			flex-direction: column;
			justify-content: flex-end;
			padding: 10px 4px 14px;
		}

		.is-label {
			grid-column: 1 / -1;
			width: auto;
			padding: 12px 0 2px;
		}

		tbody tr:not(.is-part) > td {
			--line: transparent;

			padding: 6px 4px 12px;
		}

		.is-part th {
			grid-column: 1 / -1;
		}

		// (the same for all : written once, on its line)
		tbody tr.is-same {
			grid-template-columns: minmax(0, 1fr) auto;

			& > .is-label {
				grid-column: auto;
				padding: 12px 12px 12px 0;
			}

			& > td {
				--line: #{rgba($ink, 0.12)};

				padding: 12px 0;
			}
		}
	}

	.service-summary-offer {
		font-size: 22px;
	}

	.service-summary-popular {
		font-size: 8px;
	}
}
</style>
