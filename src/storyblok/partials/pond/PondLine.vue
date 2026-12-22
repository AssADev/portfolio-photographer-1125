<script setup lang="ts" generic="Item">
import gsap from 'gsap';
import type { SplitText } from 'gsap/SplitText';
import { onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { prepareWriting, writeOn } from '#utils/pondWords.ts';

import { useArrival } from '#composables/useArrival.ts';
import PondPeg from '#storyblok/partials/pond/PondPeg.vue';

/**
 * A clothesline over the pond, from one edge of the screen to the other whatever its width, things pegged on it. It is
 * strung as it comes in sight, then they slide along it to their place, and sway there. Those that do not fit side by
 * side hang on a line of their own, one over the other
 */
const { items, ready = true } = defineProps<{ items: Item[]; ready?: boolean }>();
defineSlots<{ default: (props: { item: Item; index: number }) => unknown }>();

const rootRef = useTemplateRef<HTMLElement>('root');
const hungRefs = useTemplateRef<HTMLElement[]>('hung');

type Point = { x: number; y: number };
/** A line : what hangs on it, where each is pegged, how high it is at `x` */
type Row = { hung: HTMLElement[]; pegs: Point[]; at: (x: number) => number };
let rows: Row[] = [];
const paths = ref<string[]>([]);
const strung = ref<boolean[]>([]);

/** Where the line passes on a peg, between its jaws (a share of its height, from its top) */
const GRIP = 0.68;
/** How much of it is over what it holds (a share of its height) */
const OVER = 0.8;
/** Past the screen's edges (px) */
const PAST = 24;
/** How much it sinks at its middle, and how much higher one of its ends is (shares of its width, at most : px) */
const SAG = 0.06;
const SAG_MOST = 190;
const SLANT = 0.022;
const SLANT_MOST = 60;
/** How finely it is drawn (px) */
const STEP = 16;

/** How long it takes to be strung, a thing to slide to its place, and how far apart they leave (s) */
const SLIDE = 1.6;
const SLIDE_AFTER = 0;
const SLIDE_APART = 0.08;
/** When what is written on it begins to come, as it slides (s) */
const WRITTEN = 0.05;

const tweens: gsap.core.Animation[] = [];
const written: SplitText[] = [];

/** One smooth curve from an edge to the other */
const draw = () => {
	const width = rootRef.value?.clientWidth ?? 0;
	const steps = Math.ceil((width + 2 * PAST) / STEP);
	paths.value = rows.map(({ at }) => {
		const points = Array.from({ length: steps + 1 }, (_, step) => {
			const x = -PAST + step * STEP;
			return `${x} ${at(x).toFixed(2)}`;
		});
		return `M ${points.join(' L ')}`;
	});
};

/** Where each is pegged, as the page lays them out (wherever they are on their way) */
const measure = () => {
	const root = rootRef.value;
	if (!root || !hungRefs.value?.length) return;
	const width = root.clientWidth;
	const peg = root.querySelector('.pond-peg-wood')!.clientHeight;
	const found: { hung: HTMLElement[]; pegs: Point[]; bottom: number }[] = [];
	hungRefs.value.forEach((hung) => {
		const point = {
			x: hung.offsetLeft + hung.offsetWidth / 2,
			y: hung.offsetTop + (GRIP - OVER) * peg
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
		// (as high as the page lays the highest ; the others hang lower, each on the line)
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
	const timeline = gsap.timeline({
		delay: SLIDE_AFTER + rank * SLIDE_APART,
		onComplete: () => void gsap.set(hung, { x: 0, y: 0, rotation: 0 })
	});
	// (held level meanwhile : its lines are told apart by where their words lie on screen)
	hung.classList.add('is-level');
	written.push(writeOn(timeline, hung, WRITTEN));
	hung.classList.remove('is-level');
	// (behind its peg as it slides, straight down once there)
	tweens.push(
		timeline
			.to(place, { x: 0, duration: SLIDE, ease: 'power3.out', onUpdate: follow }, 0)
			.fromTo(hung, { rotation: Math.sign(from) * -9 }, { rotation: 0, duration: SLIDE, ease: 'sine.inOut' }, 0)
	);
};

let observer: ResizeObserver | undefined;
onMounted(() => {
	measure();
	observer = new ResizeObserver(measure);
	observer.observe(rootRef.value!);
});
useArrival(
	() => hungRefs.value ?? [],
	() => ready,
	land,
	(hung) => {
		hung.classList.add('is-level');
		prepareWriting(hung);
		hung.classList.remove('is-level');
	}
);
onBeforeUnmount(() => {
	observer?.disconnect();
	tweens.forEach((tween) => tween.kill());
	written.forEach((split) => split.kill());
	gsap.killTweensOf(hungRefs.value ?? []);
});
</script>

<template>
	<div ref="root" class="pond-line" data-sheet="flat">
		<svg class="pond-line-rope" aria-hidden="true">
			<g
				v-for="(path, index) in paths"
				:key="index"
				:class="{ 'is-strung': strung[index], 'is-back': index % 2 }"
			>
				<path :d="path" pathLength="1" />
				<path :d="path" class="is-lit" pathLength="1" />
			</g>
		</svg>
		<ul class="pond-line-items">
			<li v-for="(item, index) in items" ref="hung" :key="index" class="pond-line-item" data-afloat>
				<div class="pond-line-hang">
					<div class="pond-line-sway">
						<PondPeg><slot :item="item" :index="index" /></PondPeg>
					</div>
				</div>
			</li>
		</ul>
	</div>
</template>

<style lang="scss" scoped>
.pond-line {
	--peg: max(46px, 54 * var(--u));

	// (where the line passes, over what it holds)
	--held: calc(var(--peg) * -0.12);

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
		stroke: #8d7c5c;
		stroke-width: 2.4;
		stroke-dasharray: 1;
		stroke-dashoffset: 1;
		transition: stroke-dashoffset 1s $power2InOut;

		// (the light on its upper side)
		&.is-lit {
			stroke: #cfc09c;
			stroke-width: 1.1;
			translate: 0 -0.5px;
		}
	}

	// (strung from the other edge)
	.is-back path {
		stroke-dashoffset: -1;
	}

	.is-strung path {
		stroke-dashoffset: 0;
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
	transform-origin: 50% calc(var(--held) + var(--drop, 0px));

	@media (scripting: none) {
		visibility: visible;
	}
}

.pond-line-hang {
	transform-origin: 50% var(--held);
	rotate: var(--turn, 0deg);
	translate: 0 var(--drop, 0);

	.is-level & {
		rotate: none;
	}
}

.pond-line-sway {
	position: relative;
	transform-origin: 50% var(--held);
	animation: sway var(--pace, 7s) ease-in-out infinite alternate paused;

	.is-seen & {
		animation-play-state: running;
	}

	.is-level & {
		transform: none !important;
	}

	@media (prefers-reduced-motion: reduce) {
		animation: none;
	}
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
