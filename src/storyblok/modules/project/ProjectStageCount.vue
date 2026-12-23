<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core';
import gsap from 'gsap';
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';

import { layCard } from '#utils/layCard.ts';
import { CARD_LEAN, useLean } from '#utils/lean.ts';
import { clamp } from '#utils/math.ts';
import { pad } from '#utils/projectStage.ts';

/**
 * The count of the pictures : the number of the one looked at (its figures rolling), over how many ; under it, a tick
 * for each (a click goes to it) and a cursor gliding with the line. Held and moved along, the ticks are a range
 * (`scrub` : where it is held, fractional ; null once let go)
 */
const { shown, total } = defineProps<{ shown: number; total: number }>();
const emit = defineEmits<{ go: [index: number]; scrub: [at: number | null] }>();

const rootRef = useTemplateRef<HTMLElement>('root');
const cardRef = useTemplateRef<HTMLElement>('card');
const { onMove: onHover, onLeave } = useLean(rootRef, { ...CARD_LEAN, x: 14, y: 18, lift: 0.04 });
const railRef = useTemplateRef<HTMLElement>('rail');
const cursorRef = useTemplateRef<HTMLElement>('cursor');
const digits = computed(() => pad(shown + 1).split(''));
const totalDigits = computed(() => pad(total).split(''));
const rolling = ref<'up' | 'down'>('up');
/** Changing project (`fold` to `unfold`) : its figures roll up, as when counting on */
let turning = false;
watch(
	() => shown,
	(index, was) => (rolling.value = turning || index >= was ? 'up' : 'down')
);

/** The card widens or narrows to its new figures (`ticks` : how many are drawn) */
const ticks = ref(total);
const resize = async (change: () => void) => {
	const card = cardRef.value;
	const from = card?.offsetWidth ?? 0;
	change();
	await nextTick();
	measure();
	if (!card) return;
	const to = card.offsetWidth;
	if (Math.abs(to - from) > 0.5)
		gsap.fromTo(
			card,
			{ width: from },
			{
				width: to,
				duration: 0.7,
				ease: 'power3.inOut',
				clearProps: 'width',
				// (the ticks spread with it : the cursor stays on its own)
				onUpdate: () => {
					measure();
					place(placed);
				}
			}
		);
};
watch(
	() => total,
	(now) => void resize(() => (ticks.value = now))
);
watch(totalDigits, (now, was) => {
	if (now.length !== was.length) void resize(() => undefined);
});

/**
 * Another project (the page staying) : the cursor sinks into the rail, the ticks go down one after the other (`fold`) ;
 * then, the new project's count there, its ticks rise one after the other, the cursor growing back where the line rests
 * (`unfold`). Folded, ticks drawn meanwhile stay down (`folded`)
 */
const folded = ref(false);
let folding: Promise<unknown> = Promise.resolve();
const tickElements = () => [...(railRef.value?.querySelectorAll<HTMLElement>('.project-stage-count-tick') ?? [])];
const fold = () => {
	turning = true;
	const all = tickElements();
	gsap.killTweensOf([...all, cursorRef.value].filter(Boolean));
	folding = Promise.all([
		gsap.to(cursorRef.value, { '--grow': 0, duration: 0.4, ease: 'power2.in' }).then(),
		gsap
			.to(all.reverse(), { scaleY: 0, duration: 0.32, ease: 'power2.in', stagger: 0.025, delay: 0.2 })
			.then(() => (folded.value = true))
	]);
};
const unfold = async () => {
	await folding;
	await nextTick();
	measure();
	const all = tickElements();
	gsap.set(all, { scaleY: 0 });
	folded.value = false;
	const grow = { duration: 0.6, ease: 'power3.out' };
	gsap.to(all, { scaleY: 1, stagger: 0.04, clearProps: 'transform', ...grow });
	await gsap.to(cursorRef.value, { '--grow': 1, delay: 0.25, ...grow }).then();
	turning = false;
};

let step = 0;
const measure = () => {
	const ticks = railRef.value?.querySelectorAll<HTMLElement>('button');
	// (spread out, they are a fraction of a pixel apart : from the first to the last, not the rounding of one gap)
	step =
		ticks && ticks.length > 1 ? (ticks[ticks.length - 1].offsetLeft - ticks[0].offsetLeft) / (ticks.length - 1) : 0;
};
/** The cursor at `position` (an index, fractional between two ; on the last tick over the next project, beyond) */
let placed = 0;
const place = (position: number) => {
	placed = position;
	const at = clamp(position, 0, ticks.value - 1);
	if (cursorRef.value) cursorRef.value.style.transform = `translate3d(${(at * step).toFixed(2)}px, 0, 0)`;
};
// (the card settling to its figures, once its font is there, spreads the ticks anew : the cursor stays on its own)
useResizeObserver(railRef, () => {
	measure();
	place(placed);
});

/**
 * How far the pointer, pressed on the ticks, must go (px) to hold them as a range : short of it, it is a click, going
 * straight to its tick (its figures shown at once), not the line easing after it through every picture on the way
 */
const SCRUB_FROM = 4;
const scrubbing = ref(false);
let left = 0;
let pressedAt = 0;
const at = (x: number) => clamp((x - left) / (step || 1), 0, ticks.value - 1);
const onMove = (event: PointerEvent) => {
	if (!scrubbing.value) {
		if (Math.abs(event.clientX - pressedAt) < SCRUB_FROM) return;
		scrubbing.value = true;
	}
	emit('scrub', at(event.clientX));
};
const onUp = (event: PointerEvent) => {
	removeEventListener('pointermove', onMove);
	removeEventListener('pointerup', onUp);
	removeEventListener('pointercancel', onUp);
	if (scrubbing.value) {
		scrubbing.value = false;
		emit('scrub', null);
	} else if (event.type === 'pointerup' && !(event.target as Element | null)?.closest?.('.project-stage-count-tick'))
		// (between two ticks : the nearest ; on one, its own click goes to it)
		emit('go', Math.round(at(event.clientX)));
};
const onDown = (event: PointerEvent) => {
	if (event.button !== 0 || !railRef.value) return;
	event.preventDefault();
	left = railRef.value.getBoundingClientRect().left + 0.5;
	pressedAt = event.clientX;
	addEventListener('pointermove', onMove);
	addEventListener('pointerup', onUp);
	addEventListener('pointercancel', onUp);
};

/**
 * Laid down : the card ; the figures of the one looked at rising in their windows one after the other, the slash
 * growing, then the figures of the total rising the same way ; the ticks growing one after the other, the cursor with
 * the first (it is a tick too)
 */
const enter = (timeline: gsap.core.Timeline, at: number) => {
	const card = cardRef.value;
	if (!card) return;
	const ticks = card.querySelectorAll('.project-stage-count-tick');
	const rise = { duration: 0.9, ease: 'power3.out', clearProps: 'transform' };
	// (each figure's own box, kept as it rolls : what it shows changes, not what rises)
	const figures = card.querySelectorAll('.project-stage-count-figure');
	const totals = card.querySelectorAll('.project-stage-count-total-digit > span > span');
	const after = at + 0.25 + figures.length * 0.09;
	const grow = { duration: 0.75, ease: 'power3.out' };
	layCard(timeline, card, at, 2.6, false)
		.fromTo(
			figures,
			{ yPercent: 110, rotation: 8 },
			{ yPercent: 0, rotation: 0, stagger: 0.09, ...rise },
			at + 0.25
		)
		.fromTo(
			card.querySelector('.project-stage-count-slash'),
			{ scaleY: 0, rotation: 22 },
			{ scaleY: 1, rotation: 22, duration: 0.6, ease: 'power3.inOut', clearProps: 'transform' },
			after - 0.05
		)
		.fromTo(
			totals,
			{ yPercent: 110, rotation: 8 },
			{ yPercent: 0, rotation: 0, stagger: 0.09, ...rise },
			after + 0.2
		)
		.fromTo(ticks, { scaleY: 0 }, { scaleY: 1, stagger: 0.045, clearProps: 'transform', ...grow }, at + 0.45)
		.fromTo(cursorRef.value, { '--grow': 0 }, { '--grow': 1, ...grow }, at + 0.45)
		.fromTo(
			cursorRef.value,
			{ opacity: 0 },
			{ opacity: 1, duration: 0.6, ease: 'power1.out', clearProps: 'opacity' },
			at + 0.45
		);
};

defineExpose({ measure, place, enter, fold, unfold });
</script>

<template>
	<div
		ref="root"
		class="project-stage-count"
		:class="{ 'is-scrubbing': scrubbing }"
		@pointermove="onHover"
		@pointerleave="onLeave"
	>
		<div ref="card" class="project-stage-count-card">
			<p class="project-stage-count-figures" :aria-live="scrubbing ? 'off' : 'polite'">
				<span class="project-stage-count-now" :aria-label="`${pad(shown + 1)} / ${pad(total)}`">
					<span
						v-for="(digit, index) in digits"
						:key="index"
						class="project-stage-count-digit"
						:style="{ '--digit': index }"
						aria-hidden="true"
					>
						<span class="project-stage-count-figure">
							<Transition :name="`roll-${rolling}`">
								<span :key="digit">{{ digit }}</span>
							</Transition>
						</span>
					</span>
				</span>
				<span class="project-stage-count-slash" aria-hidden="true" />
				<span class="project-stage-count-total" aria-hidden="true">
					<span
						v-for="(digit, index) in totalDigits"
						:key="index"
						class="project-stage-count-total-digit"
						:style="{ '--digit': index + 1 }"
					>
						<span>
							<Transition name="roll-up">
								<span :key="digit">{{ digit }}</span>
							</Transition>
						</span>
					</span>
				</span>
			</p>
			<div class="project-stage-count-ticks">
				<span
					ref="rail"
					class="project-stage-count-rail"
					:class="{ 'is-folded': folded }"
					@pointerdown="onDown"
				>
					<button
						v-for="index in ticks"
						:key="index"
						type="button"
						class="project-stage-count-tick"
						:class="{ 'is-passed': index - 1 <= shown }"
						:aria-label="`${pad(index)} / ${pad(total)}`"
						@click="emit('go', index - 1)"
					/>
					<span ref="cursor" class="project-stage-count-cursor" aria-hidden="true" />
				</span>
			</div>
		</div>
	</div>
</template>

<style scoped lang="scss">
.project-stage-count {
	position: absolute;
	top: calc(var(--line-bottom) + clamp(18px, 3vh, 40px));
	right: var(--margin);
	cursor: auto;
	rotate: 1.2deg;

	@include mq($until: tablet) {
		top: auto;
		bottom: calc(100% - var(--line-top) + 22px);
	}
}

.project-stage-count-card {
	@include museum-card;
	@include label-room;

	display: flex;
	flex-direction: column;
	gap: 12px;
	overflow: hidden;

	// (small, over the pictures)
	@include mq($until: tablet) {
		gap: 8px;
		padding: 10px 14px 9px;
	}
}

// (in the middle of its card, over ticks wider than it when there are many pictures)
.project-stage-count-figures {
	display: flex;
	align-items: flex-end;
	justify-content: center;
	margin: 0;
}

.project-stage-count-now {
	@include romie(400);

	display: flex;
	font-size: clamp(34px, 3.4vw, 52px);
	font-style: italic;
	font-variant-numeric: tabular-nums;
	line-height: 1;
	letter-spacing: -0.02em;

	@include mq($until: tablet) {
		font-size: 30px;
	}
}

.project-stage-count-digit {
	display: inline-grid;
	justify-items: center;
	width: 0.5em;
	clip-path: inset(-0.05em -0.3em);

	> span {
		display: grid;
		grid-area: 1 / 1;
		justify-items: center;

		> span {
			grid-area: 1 / 1;
		}
	}
}

.project-stage-count-slash {
	flex: none;
	align-self: stretch;
	width: 1px;
	margin: 4px 10px 2px 8px;
	background: rgba($ink, 0.35);
	transform: rotate(22deg);
	transform-origin: 50% 100%;
}

.project-stage-count-total {
	@include romie(400);

	display: flex;
	padding-bottom: 2px;
	font-size: 22px;
	font-style: italic;
	font-variant-numeric: tabular-nums;
	line-height: 0.9;
	color: $mute;
	letter-spacing: -0.02em;
}

// (each of its figures in its window, as those of the one looked at : as wide whatever it shows, never resizing as
// it rolls)
.project-stage-count-total-digit {
	display: inline-grid;
	justify-items: center;
	width: 0.52em;
	clip-path: inset(-0.1em -0.3em 0);

	> span {
		display: grid;
		grid-area: 1 / 1;
		justify-items: center;

		> span {
			grid-area: 1 / 1;
		}
	}
}

.project-stage-count-ticks {
	display: flex;
	padding: 6px 0 2px;
}

// (across the whole card, its ticks spread out : at least 7px apart)
.project-stage-count-rail {
	position: relative;
	display: flex;
	flex: 1;
	gap: 7px;
	justify-content: space-between;
	padding-block: 8px;
	margin-block: -8px;
	touch-action: none;
	cursor: grab;

	.is-scrubbing & {
		cursor: grabbing;
	}
}

.project-stage-count-tick {
	position: relative;
	display: block;
	width: 1px;
	height: 9px;
	padding: 0;
	cursor: pointer;
	background: rgba($ink, 0.2);
	border: 0;
	transform-origin: 50% 100%;
	transition:
		background-color 0.22s ease-out,
		transform 0.45s $power3Out;

	&::before {
		content: '';
		position: absolute;
		inset: -8px -4px;
	}

	&.is-passed {
		background: rgba($ink, 0.55);
	}

	.is-folded & {
		transform: scaleY(0);
	}

	@include hover {
		transform: scaleY(1.8);

		&:not(.is-passed) {
			background: $khaki;
		}
	}
}

.project-stage-count-cursor {
	position: absolute;
	top: 5px;
	left: -1px;
	width: 3px;
	height: 15px;
	pointer-events: none;
	background: $ink;
	border-radius: 2px;
	transform-origin: 50% 100%;
	scale: 1 var(--grow, 1);
	will-change: transform;
}

.roll-up-enter-active,
.roll-up-leave-active,
.roll-down-enter-active,
.roll-down-leave-active {
	transition:
		transform 0.7s $power3Out,
		opacity 0.7s $power3Out;

	// (figure by figure, from the left)
	transition-delay: calc(var(--digit, 0) * 0.08s);
}

.roll-up-enter-from,
.roll-down-leave-to {
	opacity: 0;
	transform: translate3d(0, 0.9em, 0) rotate(6deg);
}

.roll-up-leave-to,
.roll-down-enter-from {
	opacity: 0;
	transform: translate3d(0, -0.9em, 0) rotate(-6deg);
}
</style>
