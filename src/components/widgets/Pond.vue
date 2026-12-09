<script setup lang="ts">
import { useStore } from '@nanostores/vue';
import Lenis from 'lenis';
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';

import { $garden } from '#stores/garden.ts';

import { probeGPU } from '../../garden/gpu';
import { SEASONS, type Season } from '../../garden/seasons';
import { WATERS, type WaterName } from '../../pond/looks';
import type { Pond } from '../../pond/Pond';

/**
 * The pond's canvas. On its test page it brings its own scroll and buttons ; on the site (`site`), it lies under the
 * page as the garden does, its season and its night those of the garden, the page's scroll moving it.
 */
const { site = false } = defineProps<{ site?: boolean }>();

const LABELS: Record<Season, string> = { spring: 'Printemps', summer: 'Été', autumn: 'Automne', winter: 'Hiver' };

const canvas = useTemplateRef<HTMLCanvasElement>('canvas');
const garden = useStore($garden);
const season = ref<Season>(site ? $garden.get().season : 'spring');
const failed = ref(false);
const night = ref(site ? $garden.get().dusk : false);
const visible = ref(!site);
const water = ref<WaterName>('clear');
let pond: Pond | null = null;
let lenis: Lenis | null = null;

const onResize = () => pond?.resize(window.innerWidth, window.innerHeight);
const onMove = (event: PointerEvent) => pond?.pointerMove(event.clientX, event.clientY);
const onLeave = () => pond?.pointerLeave();
const onScroll = () => pond?.setScroll(window.scrollY / window.innerHeight);
const onDown = (event: PointerEvent) => {
	if (event.target instanceof Element && event.target.closest('button, a, input, textarea, select, label')) return;
	pond?.press(event.clientX, event.clientY);
};
const onUp = () => pond?.release();

const toggleNight = () => {
	night.value = !night.value;
	pond?.setNight(night.value);
};

const pour = (next: WaterName) => {
	water.value = next;
	pond?.setWater(next);
};

const choose = (next: Season) => {
	season.value = next;
	pond?.setSeason(next);
};

if (site) {
	watch(
		() => garden.value.season,
		(next) => choose(next)
	);
	watch(
		() => garden.value.dusk,
		(dusk) => {
			night.value = dusk;
			pond?.setNight(dusk);
		}
	);
}

onMounted(async () => {
	if (site) window.addEventListener('scroll', onScroll, { passive: true });
	else {
		lenis = new Lenis({ autoRaf: true });
		lenis.on('scroll', ({ scroll }: { scroll: number }) => pond?.setScroll(scroll / window.innerHeight));
	}

	const gpu = await probeGPU();
	if (!gpu.ok || !canvas.value) {
		failed.value = !site;
		return;
	}
	const { Pond } = await import('../../pond/Pond');
	if (!canvas.value) return;
	pond = await Pond.create(canvas.value, gpu.device, season.value, {
		reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches
	});
	if (!canvas.value) {
		pond.dispose();
		pond = null;
		return;
	}
	pond.setWater(water.value);
	if (night.value) pond.setNight(true, false);
	if (import.meta.env.DEV) (window as Window & { pond?: Pond }).pond = pond;
	onResize();
	pond.setScroll(window.scrollY / window.innerHeight);
	pond.start();
	visible.value = true;
	if (site) $garden.setKey('pond', true);
	window.addEventListener('resize', onResize);
	window.addEventListener('pointermove', onMove, { passive: true });
	window.addEventListener('pointerdown', onDown);
	window.addEventListener('pointerup', onUp);
	window.addEventListener('pointercancel', onUp);
	document.documentElement.addEventListener('pointerleave', onLeave);
});

onBeforeUnmount(() => {
	if (site) $garden.setKey('pond', false);
	window.removeEventListener('scroll', onScroll);
	window.removeEventListener('resize', onResize);
	window.removeEventListener('pointermove', onMove);
	window.removeEventListener('pointerdown', onDown);
	window.removeEventListener('pointerup', onUp);
	window.removeEventListener('pointercancel', onUp);
	document.documentElement.removeEventListener('pointerleave', onLeave);
	lenis?.destroy();
	pond?.dispose();
	pond = null;
});
</script>

<template>
	<div class="pond" :class="{ 'is-site': site, 'is-visible': visible }">
		<canvas ref="canvas" class="pond-canvas" aria-hidden="true" />
		<p v-if="failed" class="pond-failed">WebGPU n'est pas disponible dans ce navigateur.</p>
		<div v-if="!site" class="pond-seasons" role="group" aria-label="Saison">
			<button
				v-for="name in SEASONS"
				:key="name"
				type="button"
				:class="{ 'is-active': name === season }"
				:aria-pressed="name === season"
				@click="choose(name)"
			>
				{{ LABELS[name] }}
			</button>
			<button type="button" class="pond-night" :aria-pressed="night" @click="toggleNight">
				{{ night ? 'Nuit' : 'Jour' }}
			</button>
		</div>
		<div v-if="!site" class="pond-seasons pond-waters" role="group" aria-label="Eau">
			<button
				v-for="(style, name) in WATERS"
				:key="name"
				type="button"
				:class="{ 'is-active': name === water }"
				:aria-pressed="name === water"
				@click="pour(name)"
			>
				{{ style.label }}
			</button>
		</div>
	</div>
</template>

<style lang="scss" scoped>
.pond-canvas {
	position: fixed;
	inset: 0;
	display: block;
	width: 100%;
	height: 100%;

	.is-site & {
		z-index: 0;
		pointer-events: none;
		opacity: 0;
		transition: opacity 0.8s $power2InOut;
	}

	.is-site.is-visible & {
		opacity: 1;
	}
}

.pond-failed {
	position: fixed;
	top: 50%;
	left: 50%;
	margin: 0;
	color: #ede7db;
	transform: translate(-50%, -50%);
}

.pond-seasons {
	position: fixed;
	bottom: 20px;
	left: 20px;
	z-index: 2;
	display: flex;
	gap: 4px;

	&.pond-waters {
		bottom: 64px;
	}

	button {
		padding: 10px 14px;
		font: inherit;
		font-size: 13px;
		color: #ede7db;
		text-transform: uppercase;
		letter-spacing: 0.02em;
		cursor: pointer;
		background: #1a1a1a;
		border: 0;
		transition: background 0.3s;

		&.pond-night {
			margin-left: 12px;
		}

		&.is-active,
		&:hover {
			color: #1a1a1a;
			background: #ede7db;
		}
	}
}
</style>
