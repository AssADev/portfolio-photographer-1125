<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { useLean } from '#utils/lean.ts';
import { storyblokSources } from '#utils/storyblokImage.ts';
import { trackNavigationClick } from '#utils/tracking.ts';

import Button from '#components/utils/Button.vue';

import type { BiographyFilm } from '#storyblok/helpers/biographyPage.ts';

/**
 * A film in a white print : it plays by itself, silent, while it is in sight. Behind it, the photo taken that day :
 * hovered (on a touch screen, come to the middle), the photo slides out, the way to its project's page with it, and the
 * print leans toward the mouse, the photo behind it a little less
 */
const { film, side = 1 } = defineProps<{
	film: BiographyFilm;
	/** Which side its photo slides out to */
	side?: 1 | -1;
}>();

const rootRef = useTemplateRef<HTMLAnchorElement>('root');
const printRef = useTemplateRef<HTMLElement>('print');
const photoRef = useTemplateRef<HTMLElement>('photo');
const videoRef = useTemplateRef<HTMLVideoElement>('video');
const playing = ref(false);
const out = ref(false);
/** Held only near the screen (several megabytes each) : past it, let go of, its poster back in its place */
const near = ref(false);
const observers: IntersectionObserver[] = [];

const leans = [
	useLean(printRef, { x: 9, y: 12, lift: 0.025, depth: 1000 }),
	useLean(photoRef, { x: 5, y: 7, lift: 0, depth: 1000 })
];
const onMove = (event: PointerEvent) => {
	if (reducedMotion()) return;
	leans.forEach((lean) => lean.onMove(event));
};
const onLeave = () => leans.forEach((lean) => lean.onLeave());

const observe = (margin: string, onChange: (inside: boolean) => void) => {
	const observer = new IntersectionObserver(([{ isIntersecting }]) => onChange(isIntersecting), {
		rootMargin: margin
	});
	observer.observe(rootRef.value!);
	observers.push(observer);
};

onMounted(() => {
	if (!rootRef.value) return;
	// (less motion asked for : its first picture, still)
	if (!reducedMotion()) {
		observe('60% 0px 60% 0px', (inside) => {
			near.value = inside;
			if (inside) return;
			playing.value = false;
			// (its address gone, it keeps what it had until told to load again)
			void nextTick(() => videoRef.value?.load());
		});
		observe('-5% 0px -5% 0px', (inside) => {
			const video = videoRef.value;
			if (!video) return;
			if (!inside) return video.pause();
			near.value = true;
			// (its address given this very moment, perhaps : at the next frame)
			requestAnimationFrame(() => video.play().catch(() => undefined));
		});
	}
	if (matchMedia('(hover: none)').matches) observe('-38% 0px -38% 0px', (inside) => (out.value = inside));
});

onBeforeUnmount(() => observers.forEach((observer) => observer.disconnect()));
</script>

<template>
	<a
		ref="root"
		class="biography-film"
		:class="{ 'is-out': out }"
		:style="{ '--side': side }"
		:href="film.href"
		draggable="false"
		:target="film.external ? '_blank' : undefined"
		:rel="film.external ? 'noopener noreferrer' : undefined"
		:aria-label="film.title ? `${$t('biographySeeProject')} : ${film.title}` : $t('watchVideo')"
		@click="trackNavigationClick"
		@pointermove="onMove"
		@pointerleave="onLeave"
	>
		<span v-if="film.photo" ref="photo" class="biography-film-photo">
			<img
				v-bind="storyblokSources(film.photo.file, 480, 768)"
				:width="film.photo.width"
				:height="film.photo.height"
				alt=""
				loading="lazy"
				decoding="async"
				draggable="false"
			/>
		</span>
		<span ref="print" class="biography-film-print">
			<span class="biography-film-frame">
				<span class="biography-film-screen">
					<img
						v-if="film.poster"
						v-bind="storyblokSources(film.poster, 480, 768)"
						alt=""
						loading="lazy"
						decoding="async"
						draggable="false"
					/>
					<video
						ref="video"
						:class="{ 'is-playing': playing }"
						:src="near ? film.video : undefined"
						preload="metadata"
						muted
						loop
						playsinline
						disablepictureinpicture
						tabindex="-1"
						aria-hidden="true"
						@playing="playing = true"
					/>
				</span>
				<span v-if="film.title" class="biography-film-tag" aria-hidden="true">
					<Button is="span" theme="dot-white" :text="$t('biographySeeProject')" />
				</span>
			</span>
		</span>
	</a>
</template>

<style lang="scss" scoped>
// (hovered : its photo beside it, the way to its project)
@mixin photo-out {
	.biography-film-photo {
		rotate: calc(var(--side) * 9deg);
		translate: calc(var(--side) * 46%) -7%;
	}

	.biography-film-print {
		rotate: calc(var(--side) * -1.5deg);
		translate: calc(var(--side) * -7%) 0;
	}

	.biography-film-tag {
		opacity: 1;
		transform: translate3d(0, 0, 28px);
	}
}

.biography-film {
	position: relative;
	display: block;
	width: 100%;

	@include hover {
		@include photo-out;
	}

	&.is-out,
	&:focus-visible {
		@include photo-out;
	}
}

.biography-film-print,
.biography-film-photo {
	@include print-on-water;

	display: block;
	width: 100%;
}

.biography-film-print {
	position: relative;
	transform-style: preserve-3d;
	transition:
		translate 0.8s $power3Out,
		rotate 0.8s $power3Out;
}

// (what is laid on the picture stands a little off it, as the print leans)
.biography-film-frame {
	position: relative;
	display: block;
	transform-style: preserve-3d;
}

// (their place and their turn in `translate` and `rotate` : `transform` is the mouse's)
// (at rest, its edge shows past the film's, turned a little)
.biography-film-photo {
	position: absolute;
	top: 0;
	left: 0;
	rotate: calc(var(--side) * 6deg);
	scale: 0.96;
	translate: calc(var(--side) * 9%) -4%;
	transition:
		translate 0.9s $power3Out,
		rotate 0.9s $power3Out;

	img {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: 3 / 5;
		object-fit: cover;
	}
}

.biography-film-screen {
	position: relative;
	display: block;
	aspect-ratio: 3 / 5;
	overflow: hidden;
	background: #20363c;

	img,
	video {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	video {
		opacity: 0;
		transition: opacity 0.5s linear;

		&.is-playing {
			opacity: 1;
		}
	}
}

.biography-film-tag {
	// (light, as the print : dark, it was lost on the films shot at night)
	position: absolute;
	bottom: 14px;
	left: 14px;
	display: flex;
	opacity: 0;
	transform: translate3d(0, 8px, 0);
	transition:
		opacity 0.35s linear,
		transform 0.7s $power3Out;
}

// (on a phone, no room beside it : it comes out less)
@include mq($until: tablet) {
	.biography-film.is-out .biography-film-photo {
		rotate: calc(var(--side) * 8deg);
		translate: calc(var(--side) * 34%) -6%;
	}
}

@media (prefers-reduced-motion: reduce) {
	.biography-film-print,
	.biography-film-photo,
	.biography-film-tag {
		transition-duration: 0.01s;
	}
}
</style>
