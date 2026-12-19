<script setup lang="ts" generic="Item">
import gsap from 'gsap';
import { onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';

import { reducedMotion } from '#utils/device.ts';

import { useArrival } from '#composables/useArrival.ts';

/**
 * A clothesline over the pond, from one edge of the screen to the other whatever its width, things pegged on it. It is
 * strung as it comes in sight, then they slide along it to their place, and sway there. Those that do not fit side by
 * side hang on a line of their own, one over the other. `lifts` : looked at, one is raised, the line with it, and
 * straightens
 */
const { items, ready = true, lifts = false } = defineProps<{ items: Item[]; ready?: boolean; lifts?: boolean }>();
defineSlots<{ default: (props: { item: Item; index: number }) => unknown }>();

const rootRef = useTemplateRef<HTMLElement>('root');
const hungRefs = useTemplateRef<HTMLElement[]>('hung');

type Point = { x: number; y: number };
/** A line : what hangs on it, where each is pegged, how high it is at `x` */
type Row = { hung: HTMLElement[]; pegs: Point[]; at: (x: number) => number };
let rows: Row[] = [];
const paths = ref<string[]>([]);
const strung = ref<boolean[]>([]);

/** Where the line passes on a peg (a share of its height, from its top) */
const GRIP = 0.4;
/** Past the screen's edges (px) */
const PAST = 24;
/** How much it sinks at its middle, and how much higher one of its ends is (shares of its width, at most : px) */
const SAG = 0.06;
const SAG_MOST = 190;
const SLANT = 0.022;
const SLANT_MOST = 60;
/** How finely it is drawn (px), and how far on either side one raised lifts it (px) */
const STEP = 16;
const LIFTED = 260;

/** How long it takes to be strung, a thing to slide to its place, and how far apart they leave (s) */
const SLIDE = 1.8;
const SLIDE_AFTER = 0.35;
const SLIDE_APART = 0.14;
/** How high one is raised (px) */
const LIFT = 18;

const landed = new Set<HTMLElement>();
const tweens: gsap.core.Animation[] = [];

/** One smooth curve from an edge to the other ; one raised lifts it around its peg, as smoothly */
const draw = () => {
	const width = rootRef.value?.clientWidth ?? 0;
	const steps = Math.ceil((width + 2 * PAST) / STEP);
	paths.value = rows.map(({ hung, pegs, at }) => {
		const raised = hung.flatMap((element, index) => {
			const up = landed.has(element) ? Number(gsap.getProperty(element, 'y')) : 0;
			return up ? [{ x: pegs[index].x, up }] : [];
		});
		const points = Array.from({ length: steps + 1 }, (_, step) => {
			const x = -PAST + step * STEP;
			const lift = raised.reduce((sum, { x: peg, up }) => {
				const far = Math.min(Math.abs(x - peg) / LIFTED, 1);
				return sum + (up * (1 + Math.cos(far * Math.PI))) / 2;
			}, 0);
			return `${x} ${(at(x) + lift).toFixed(2)}`;
		});
		return `M ${points.join(' L ')}`;
	});
};

/** Where each is pegged, as the page lays them out (wherever they are on their way) */
const measure = () => {
	const root = rootRef.value;
	if (!root || !hungRefs.value?.length) return;
	const width = root.clientWidth;
	const found: { hung: HTMLElement[]; pegs: Point[]; bottom: number }[] = [];
	hungRefs.value.forEach((hung) => {
		const peg = hung.querySelector<HTMLElement>('.pond-line-peg')!;
		const point = {
			x: hung.offsetLeft + hung.offsetWidth / 2,
			y: hung.offsetTop + peg.offsetTop + peg.offsetHeight * GRIP
		};
		const row = found[found.length - 1];
		if (!row || hung.offsetTop >= row.bottom) {
			found.push({ hung: [hung], pegs: [point], bottom: hung.offsetTop + hung.offsetHeight });
			return;
		}
		row.hung.push(hung);
		row.pegs.push(point);
		row.bottom = Math.max(row.bottom, hung.offsetTop + hung.offsetHeight);
	});
	rows = found.map(({ hung, pegs }, index) => {
		const sag = Math.min(width * SAG, SAG_MOST);
		// (from one line to the next, the higher end changes sides)
		const slant = Math.min(width * SLANT, SLANT_MOST) * (index % 2 ? -1 : 1);
		const curve = (x: number) => {
			const along = x / width;
			return 4 * sag * along * (1 - along) + slant * (along - 0.5);
		};
		// (as high as the page lays the one it lifts the most ; the others hang lower, each on the line)
		const highest = Math.max(...pegs.map(({ x, y }) => y - curve(x)));
		const at = (x: number) => curve(x) + highest;
		const onLine = pegs.map(({ x, y }, rank) => {
			hung[rank].style.setProperty('--drop', `${(at(x) - y).toFixed(2)}px`);
			return { x, y: at(x) };
		});
		return { hung, pegs: onLine, at };
	});
	draw();
};

const land = (hung: HTMLElement) => {
	const index = rows.findIndex((row) => row.hung.includes(hung));
	const row = rows[index];
	if (!row) return;
	strung.value[index] = true;
	if (reducedMotion()) {
		gsap.set(hung, { autoAlpha: 1 });
		landed.add(hung);
		return;
	}
	const rank = row.hung.indexOf(hung);
	const peg = row.pegs[rank];
	// (a line after the other, from one edge then from the other)
	const from = index % 2 ? -(peg.x + hung.offsetWidth) : rootRef.value!.clientWidth - peg.x + hung.offsetWidth;
	const place = { x: from };
	const follow = () => gsap.set(hung, { x: place.x, y: row.at(peg.x + place.x) - peg.y });
	follow();
	gsap.set(hung, { autoAlpha: 1 });
	// (behind its peg as it slides, straight down once there)
	tweens.push(
		gsap
			.timeline({
				delay: SLIDE_AFTER + rank * SLIDE_APART,
				onComplete: () => {
					landed.add(hung);
					gsap.set(hung, { x: 0, y: 0, rotation: 0 });
				}
			})
			.to(place, { x: 0, duration: SLIDE, ease: 'power3.out', onUpdate: follow }, 0)
			.fromTo(hung, { rotation: Math.sign(from) * -9 }, { rotation: 0, duration: SLIDE, ease: 'sine.inOut' }, 0)
	);
};

const raise = (hung: HTMLElement, up: boolean) => {
	if (!lifts || reducedMotion() || !landed.has(hung)) return;
	hung.classList.toggle('is-raised', up);
	gsap.to(hung, { y: up ? -LIFT : 0, duration: 0.7, ease: 'power3.out', overwrite: true, onUpdate: draw });
};
const onOver = (event: PointerEvent, up: boolean) =>
	event.pointerType !== 'touch' && raise(event.currentTarget as HTMLElement, up);

let observer: ResizeObserver | undefined;
onMounted(() => {
	measure();
	observer = new ResizeObserver(measure);
	observer.observe(rootRef.value!);
});
useArrival(
	() => hungRefs.value ?? [],
	() => ready,
	land
);
onBeforeUnmount(() => {
	observer?.disconnect();
	tweens.forEach((tween) => tween.kill());
	gsap.killTweensOf(hungRefs.value ?? []);
});
</script>

<template>
	<div ref="root" class="pond-line" data-sheet="flat">
		<svg class="pond-line-rope" aria-hidden="true">
			<path
				v-for="(path, index) in paths"
				:key="index"
				:d="path"
				:class="{ 'is-strung': strung[index], 'is-back': index % 2 }"
				pathLength="1"
			/>
		</svg>
		<ul class="pond-line-items">
			<li
				v-for="(item, index) in items"
				ref="hung"
				:key="index"
				class="pond-line-item"
				data-afloat
				@pointerenter="onOver($event, true)"
				@pointerleave="onOver($event, false)"
				@focusin="raise($event.currentTarget as HTMLElement, true)"
				@focusout="raise($event.currentTarget as HTMLElement, false)"
			>
				<div class="pond-line-hang">
					<div class="pond-line-sway">
						<span class="pond-line-peg" aria-hidden="true" />
						<slot :item="item" :index="index" />
					</div>
				</div>
			</li>
		</ul>
	</div>
</template>

<style lang="scss" scoped>
.pond-line {
	--peg: max(30px, 34 * var(--u));

	position: relative;
	width: 100%;
}

.pond-line-rope {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	overflow: visible;
	pointer-events: none;

	path {
		fill: none;
		stroke: #d9d2c2;
		stroke-opacity: 0.7;
		stroke-width: 1.4;
		stroke-dasharray: 1;
		stroke-dashoffset: 1;
		transition: stroke-dashoffset 1.3s $power2InOut;

		// (strung from the other edge)
		&.is-back {
			stroke-dashoffset: -1;
		}

		&.is-strung {
			stroke-dashoffset: 0;
		}
	}
}

.pond-line-items {
	padding: 0;
	margin: 0;
	list-style: none;
}

.pond-line-item {
	visibility: hidden;

	// (it turns about its peg)
	transform-origin: 50% calc(var(--peg) * -0.36 + var(--drop, 0px));

	@media (scripting: none) {
		visibility: visible;
	}
}

.pond-line-hang {
	transform-origin: 50% calc(var(--peg) * -0.36);
	rotate: var(--turn, 0deg);
	translate: 0 var(--drop, 0);
	transition: rotate 0.7s $power4Out;

	.is-raised & {
		rotate: 0deg;
	}
}

.pond-line-sway {
	position: relative;
	transform-origin: 50% calc(var(--peg) * -0.36);
	animation: sway var(--pace, 7s) ease-in-out infinite alternate paused;

	.is-seen & {
		animation-play-state: running;
	}

	@media (prefers-reduced-motion: reduce) {
		animation: none;
	}
}

.pond-line-peg {
	position: absolute;
	top: calc(var(--peg) * -0.76);
	left: 50%;
	z-index: 1;
	width: calc(var(--peg) * 0.35);
	height: var(--peg);
	background: #b89b74;
	border-radius: 2px;
	box-shadow: 0 2px 3px rgb(0 0 0 / 35%);
	translate: -50% 0;
}

@keyframes sway {
	0% {
		transform: rotate(-0.7deg);
	}

	45% {
		transform: rotate(0.5deg);
	}

	100% {
		transform: rotate(0.9deg);
	}
}
</style>
