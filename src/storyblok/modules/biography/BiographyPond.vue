<script setup lang="ts">
import gsap from 'gsap';
import { computed, onBeforeUnmount, ref, useTemplateRef } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { clamp } from '#utils/math.ts';

import Button from '#components/utils/Button.vue';
import TextRuns from '#components/utils/TextRuns.vue';

import { usePondPage } from '#composables/usePondPage.ts';
import type { BiographyPageData } from '#storyblok/helpers/biographyPage.ts';
import BiographyFilm from '#storyblok/partials/biography/BiographyFilm.vue';
import PondAfloat from '#storyblok/partials/pond/PondAfloat.vue';
import PondNote from '#storyblok/partials/pond/PondNote.vue';
import PondPrint from '#storyblok/partials/pond/PondPrint.vue';

/**
 * The biography, on the pond. Its titles are written in the water, at the middle of the screen, one after the other
 * along the scroll ; the prints, the films and the labels lie on the water and go by with it, over them. The page
 * keeps its headings (read by the screen readers and the search engines), each where its title shows, unseen while the
 * water has it ; without the pond, they are the titles, on the page's paper
 */
const { page, identity } = defineProps<{ page: BiographyPageData; identity: string }>();

const rootRef = useTemplateRef<HTMLElement>('root');

/**
 * The portrait, with two prints under it, their edges showing : they come out on either side of it while the mouse is on
 * them (on a touch screen, the portrait touched ; touched again, they go back)
 */
const peeking = ref(false);
const fanned = ref(false);
let peek: gsap.core.Tween | undefined;
let folding: ReturnType<typeof setTimeout> | undefined;
/** Left for another page : they stay as they are, each going its own way off */
let left = false;
const inFan = (target: EventTarget | null) => target instanceof Element && !!target.closest('[data-fan]');
const onFanOver = (event: PointerEvent) => {
	if (event.pointerType === 'touch' || left || !inFan(event.target)) return;
	clearTimeout(folding);
	fanned.value = true;
};
const onFanOut = (event: PointerEvent) => {
	if (event.pointerType === 'touch' || left || inFan(event.relatedTarget)) return;
	clearTimeout(folding);
	// (the time to cross from one to the next)
	folding = setTimeout(() => (fanned.value = false), 160);
};
const onFanTap = () => {
	if (matchMedia('(hover: none)').matches) fanned.value = !fanned.value;
};

/** The last prints drift off to the screen's edges as the last question comes up */
let undrift: (() => void) | undefined;
/** Where it lies on the page, whatever its transform (px) */
const topOf = (element: HTMLElement) => {
	let top = 0;
	for (let at: HTMLElement | null = element; at; at = at.offsetParent as HTMLElement | null) top += at.offsetTop;
	return top;
};
const driftOff = () => {
	const root = rootRef.value;
	if (!root || reducedMotion()) return;
	const drifting = [...root.querySelectorAll<HTMLElement>('.biography-scene.is-you [data-drift]')].map((print) => ({
		print,
		away: Number(print.dataset.drift),
		/** How far it has gone up the screen (0 as it comes in at its foot, 1 as it leaves it), and as far as it is drawn */
		along: { value: -1 },
		wanted: -1,
		top: 0,
		height: 0
	}));
	const draw = ({ print, away, along }: (typeof drifting)[number]) =>
		gsap.set(print, { xPercent: away * (along.value * 72 - 42), rotation: away * (along.value * 10 - 5) });
	const follow = () =>
		drifting.forEach((one) => {
			const wanted = clamp((scrollY + innerHeight - one.top) / (innerHeight + one.height), 0, 1);
			if (wanted === one.wanted) return;
			const first = one.wanted < 0;
			one.wanted = wanted;
			gsap.to(one.along, {
				value: wanted,
				duration: first ? 0 : 0.8,
				ease: 'power3',
				overwrite: true,
				onUpdate: () => draw(one)
			});
		});
	// (measured only as the page is laid out, never as it scrolls)
	const observer = new ResizeObserver(() => {
		drifting.forEach((one) => Object.assign(one, { top: topOf(one.print), height: one.print.offsetHeight }));
		follow();
	});
	observer.observe(root);
	addEventListener('scroll', follow, { passive: true });
	undrift = () => {
		observer.disconnect();
		removeEventListener('scroll', follow);
		gsap.killTweensOf(drifting.map(({ along }) => along));
	};
};

const { dry, plainWater, ready } = usePondPage(rootRef, {
	prints: () => page.prints,
	onBegin: () => {
		peek = gsap.delayedCall(PEEK_AFTER, () => (peeking.value = true));
		driftOff();
	},
	onLeave: () => {
		left = true;
		clearTimeout(folding);
	}
});

onBeforeUnmount(() => {
	clearTimeout(folding);
	peek?.kill();
	undrift?.();
});

/** Where things lie in a scene : their middle across (vw from the screen's), their top (svh), their width (vw) */
type Place = { x: number; y: number; w: number; turn: number; pace?: number };
const place = ({ x, y, w, turn, pace = 9 }: Place) => ({
	'--x': x,
	'--y': y,
	'--w': w,
	'--turn': `${turn}deg`,
	'--pace': `${pace}s`
});

/**
 * Each story its own way of laying its title, its two films and its label : `sides` (the title in the middle, a film on
 * either side of it), `pair` (the title on the left, the films one over the other on the right), `close` (the title on the right, a large film on the left, a small one laid on its corner)
 */
type Story = {
	lay: 'sides' | 'pair' | 'close';
	films: (Place & { side: 1 | -1 })[];
	note: Omit<Place, 'y'>;
	height: number;
};
const STORIES: Story[] = [
	{
		lay: 'sides',
		films: [
			{ x: -37.5, y: 92, w: 18.5, turn: -4, side: -1, pace: 10 },
			{ x: 37, y: 112, w: 16.5, turn: 5, side: 1, pace: 8 }
		],
		note: { x: -5, w: 29, turn: -1.5, pace: 11 },
		height: 214
	},
	{
		lay: 'pair',
		films: [
			{ x: 18, y: 100, w: 19, turn: -5, side: -1, pace: 9 },
			{ x: 34, y: 126, w: 17.5, turn: 6, side: 1, pace: 11 }
		],
		note: { x: -25, w: 33, turn: 1.5, pace: 10 },
		height: 238
	},
	{
		lay: 'close',
		films: [
			{ x: -28, y: 96, w: 25, turn: 3, side: -1, pace: 11 },
			{ x: -11, y: 148, w: 14, turn: -7, side: 1, pace: 8 }
		],
		note: { x: 25, w: 26, turn: -2.5, pace: 9 },
		height: 228
	}
];
/** A scene's label lies so far above its end (svh) : it comes to its title once that one goes back to the water */
const LABEL_ABOVE = 10;
const LEARNT_HEIGHT = 200;
const storyAt = (index: number) => STORIES[index % STORIES.length];

/** Under the portrait, which side each comes out from */
const HERO_PRINTS: (Place & { side: 1 | -1 })[] = [
	{ x: 0, y: 6.5, w: 13.2, turn: 0, side: -1, pace: 8 },
	{ x: 0, y: 7, w: 12.8, turn: 0, side: 1, pace: 11 }
];
/** The portrait comes first (s) ; once it is there, the two under it show their edges */
const PORTRAIT_AFTER = 0.7;
const PEEK_AFTER = PORTRAIT_AFTER + 1.5;

/** The prints that part before the last question : which side each goes off to */
const PARTING: (Place & { away: 1 | -1 })[] = [
	{ x: -30, y: 84, w: 16, turn: -8, away: -1, pace: 9 },
	{ x: 22, y: 92, w: 20, turn: 6, away: 1, pace: 11 },
	{ x: -10, y: 100, w: 17, turn: 4, away: -1, pace: 8 },
	{ x: 38, y: 128, w: 14, turn: 9, away: 1, pace: 10 },
	{ x: -40, y: 134, w: 15, turn: 5, away: -1, pace: 12 }
];

/**
 * The last question's scene (svh), and how far down the screen its label lies as the question starts to go back to the
 * water : it goes by like any other, and only comes to the middle once that one is gone
 */
const YOU = { height: 214, under: 92 };

const heroPrints = computed(() => [page.prints.at(-1), page.prints.at(1)].filter((print) => !!print));
/** A wide one for the way he learnt, a small one behind it */
const learnt = computed(() => page.prints.find(({ width, height }) => width > height) ?? page.prints[0]);
const learntBehind = computed(() => page.prints.find((print) => print !== learnt.value && print.height > print.width));
const parting = computed(() => {
	// (one less than there are places for, the middle one left out : the first and the last stories both there)
	const prints = page.prints.filter((_, index) => page.prints.length <= PARTING.length || index !== 3);
	return PARTING.map((each, index) => ({ ...each, print: prints[index] })).filter(({ print }) => !!print);
});
</script>

<template>
	<div ref="root" class="biography-pond" :class="{ 'is-dry': dry, 'is-plain-water': plainWater }">
		<section class="biography-scene is-hero" data-scene="scrolls">
			<div class="biography-title-frame">
				<h1 class="biography-title is-name" data-title>{{ identity }}</h1>
			</div>
			<div
				class="biography-things"
				:class="{ 'is-peeking': peeking, 'is-fanned': fanned }"
				@pointerover="onFanOver"
				@pointerout="onFanOut"
			>
				<PondAfloat
					v-for="(print, index) in heroPrints"
					:key="print.file"
					class="biography-thing is-behind"
					:style="{ ...place(HERO_PRINTS[index]), '--side': HERO_PRINTS[index].side }"
					:delay="PEEK_AFTER"
					from="under"
					:ready
					data-fan
				>
					<PondPrint
						:picture="print"
						:href="print.href"
						:ratio="0.8"
						sizes="(max-width: 767px) 30vw, 15vw"
						eager
					/>
				</PondAfloat>
				<PondAfloat
					v-if="page.portrait"
					class="biography-thing is-portrait"
					:style="place({ x: 0, y: 3.5, w: 16.6, turn: -2, pace: 10 })"
					:delay="PORTRAIT_AFTER"
					from="top"
					:ready
					data-fan
					@click="onFanTap"
				>
					<PondPrint
						:picture="{ ...page.portrait, alt: page.portrait.alt || identity }"
						:ratio="0.8"
						sizes="(max-width: 767px) 52vw, 19vw"
						eager
					/>
				</PondAfloat>
				<PondAfloat
					class="biography-thing is-note"
					:style="place({ x: 18, y: 78.5, w: 25, turn: 2, pace: 11 })"
					:delay="1.5"
					:ready
				>
					<PondNote :text="$t('biographyIntro')" :tag="$t('biographyPlaces')" />
				</PondAfloat>
			</div>
		</section>

		<section class="biography-scene is-learnt" :style="{ '--height': LEARNT_HEIGHT }" data-scene>
			<div class="biography-title-frame">
				<h2 class="biography-title is-word" data-title>{{ $t('biographySelfTaught') }}</h2>
			</div>
			<div class="biography-things">
				<PondAfloat
					v-if="learntBehind"
					class="biography-thing is-behind"
					:style="place({ x: -41, y: 118, w: 14, turn: -7, pace: 8 })"
					:delay="0.12"
					:ready
				>
					<PondPrint
						:picture="learntBehind"
						:href="learntBehind.href"
						:ratio="0.8"
						sizes="(max-width: 767px) 40vw, 15vw"
					/>
				</PondAfloat>
				<PondAfloat
					v-if="learnt"
					class="biography-thing is-wide"
					:style="place({ x: -23, y: 100, w: 33, turn: 1.5, pace: 10 })"
					:ready
				>
					<PondPrint
						:picture="learnt"
						:href="learnt.href"
						:ratio="1.45"
						sizes="(max-width: 767px) 84vw, 36vw"
					/>
				</PondAfloat>
				<PondAfloat
					class="biography-thing is-note"
					:style="place({ x: 24, y: LEARNT_HEIGHT - LABEL_ABOVE, w: 28, turn: -2, pace: 11 })"
					:ready
				>
					<PondNote :text="$t('biographySelfTaughtText')" />
				</PondAfloat>
			</div>
		</section>

		<section
			v-for="(story, index) in page.stories"
			:key="story.id"
			class="biography-scene is-story"
			:class="`is-${storyAt(index).lay}`"
			:style="{ '--height': storyAt(index).height }"
			data-scene
		>
			<div class="biography-title-frame">
				<h2 class="biography-title" data-title>
					<TextRuns :runs="story.title" />
				</h2>
			</div>
			<div class="biography-things">
				<PondAfloat
					v-for="(film, filmIndex) in story.films"
					:key="film.video"
					class="biography-thing is-film"
					:class="{ 'is-second': filmIndex % 2 === 1 }"
					:style="place(storyAt(index).films[filmIndex % 2])"
					:ready
				>
					<BiographyFilm :film="film" :side="storyAt(index).films[filmIndex % 2].side" />
				</PondAfloat>
				<PondAfloat
					class="biography-thing is-note"
					:style="place({ ...storyAt(index).note, y: storyAt(index).height - LABEL_ABOVE })"
					:ready
				>
					<PondNote :text="story.text" />
				</PondAfloat>
			</div>
		</section>

		<section class="biography-scene is-you" :style="{ '--height': YOU.height }" data-scene>
			<div class="biography-title-frame">
				<h2 class="biography-title is-question" :style="{ '--letters': $t('biographyYou').length }" data-title>
					{{ $t('biographyYou') }}
				</h2>
			</div>
			<div class="biography-things">
				<div
					v-for="({ print, away, ...each }, index) in parting"
					:key="print.file"
					class="biography-thing is-parting"
					:class="`is-parting-${index}`"
					:style="place(each)"
					:data-drift="away"
				>
					<PondAfloat :ready>
						<PondPrint
							:picture="print"
							:href="print.href"
							:ratio="print.width > print.height ? 1.35 : 0.8"
							sizes="(max-width: 767px) 44vw, 20vw"
						/>
					</PondAfloat>
				</div>
				<PondAfloat
					class="biography-thing is-note is-contact"
					:style="place({ x: 0, y: YOU.height - 100 + YOU.under, w: 28, turn: -1.5, pace: 10 })"
					:ready
				>
					<PondNote :title="$t('biographyYouTitle')" :text="$t('biographyYouText')">
						<Button
							v-if="page.contact"
							:link="page.contact.link"
							:text="page.contact.label || $t('biographyContact')"
							theme="dot-dark"
						/>
					</PondNote>
				</PondAfloat>
			</div>
		</section>

		<section class="biography-scene is-signature" data-scene>
			<div class="biography-title-frame">
				<p class="biography-title is-signature" data-title>
					{{ $t('biographySignature') }} <em>{{ $t('biographySignatureEnd') }}</em>
				</p>
			</div>
		</section>
	</div>
</template>

<style lang="scss" scoped>
.biography-pond {
	position: relative;
	overflow-x: clip;
}

.biography-scene {
	position: relative;
	height: calc(var(--height) * 1svh);

	&.is-hero {
		--height: 110;
	}

	&.is-signature {
		--height: 150;
	}
}

// Its title stays at the middle of the screen all along its scene
.biography-title-frame {
	position: sticky;
	top: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	height: 100svh;
	padding-inline: 4vw;
	pointer-events: none;

	// (the water has its words : unseen, but read out. Only see-through letters, each of these kept a layer as large as the
	// screen, two hundred megabytes in all on a phone)
	opacity: 0;

	.is-dry &,
	.is-plain-water & {
		opacity: 1;
	}

	@media (scripting: none) {
		opacity: 1;
	}

	// (his name under his portrait, whole : its first letters behind it, it could hardly be read. It goes by with the page,
	// as its label does : held there, the label passed over it)
	.is-hero & {
		position: relative;

		@include mq($from: tablet) {
			padding-top: 17svh;
		}
	}

	// (held near its films on a wide screen : they are no wider than it is tall)
	.is-pair &,
	.is-close & {
		@include mq($from: tablet) {
			justify-content: flex-start;
			padding-inline: max(5vw, 50vw - 96svh);
		}
	}

	.is-close & {
		@include mq($from: tablet) {
			justify-content: flex-end;
		}
	}
}

.biography-title {
	@include romie(400);

	max-width: 92vw;
	margin: 0;
	font-size: min(11vw, 21svh);
	line-height: 0.94;
	color: transparent;
	text-align: center;
	letter-spacing: -0.03em;
	text-wrap: balance;

	&.is-name,
	&.is-question {
		font-size: min(17.5vw, 34svh);
		white-space: nowrap;
	}

	// (the largest there is : its letters need more room)
	&.is-name {
		letter-spacing: -0.01em;
	}

	em {
		font-style: italic;
	}

	// (on two lines or three between the films, rather than one long one lying under both)
	.is-story & {
		max-width: 72vw;
	}

	// (beside its films, not between them : smaller, its lines from its own edge)
	.is-pair &,
	.is-close & {
		@include mq($from: tablet) {
			max-width: 46vw;
			font-size: min(8.4vw, 17svh);
			text-align: left;
		}
	}

	// (a longer question, in another language : smaller, still on its line)
	&.is-question {
		font-size: min(17.5vw, 34svh, 184vw / var(--letters));
	}

	&.is-word {
		font-size: min(16vw, 32svh);
	}

	&.is-signature {
		max-width: 62vw;
		font-size: min(5.4vw, 10svh);
		line-height: 1.06;
		letter-spacing: -0.02em;

		em {
			display: block;
		}
	}

	// (no water to write them in : on the page's paper)
	.is-dry & {
		color: $ink;
	}

	.is-plain-water & {
		color: $card;
	}

	@media (scripting: none) {
		color: $ink;
	}
}

.biography-things {
	position: absolute;
	inset: 0;
	z-index: 1;
	pointer-events: none;
}

.biography-thing {
	position: absolute;
	top: calc(var(--y) * 1svh);
	left: calc(50% + var(--x) * 1vw);

	// (as wide as the screen asks for, never so tall that it fills it)
	width: min(var(--w) * 1vw, var(--w) * 1.85svh);
	margin-left: calc(min(var(--w) * 1vw, var(--w) * 1.85svh) / -2);

	:deep(a),
	:deep(button),
	:deep(.pond-note),
	:deep(.pond-print) {
		pointer-events: auto;
	}

	&.is-behind {
		z-index: 0;
	}

	&.is-portrait,
	&.is-wide,
	&.is-film {
		z-index: 1;
	}

	&.is-note {
		z-index: 2;
		width: max(290px, var(--w) * 1vw);
		max-width: 480px;
		margin-left: calc(min(max(290px, var(--w) * 1vw), 480px) / -2);
	}
}

// The two under the portrait : hidden by it, then their edges past it, then out on either side (× their own width)
.is-hero .biography-thing.is-behind {
	--out: 0;
	--lean: 0;
	--aside: calc(var(--side) * var(--out) * 1%);

	rotate: calc(var(--side) * var(--lean) * 1deg);
	translate: var(--aside) 0;
	transition:
		translate 0.9s $power3Out,
		rotate 0.9s $power3Out;

	@media (prefers-reduced-motion: reduce) {
		transition-duration: 0.01s;
	}
}

.biography-things.is-peeking .biography-thing.is-behind {
	--out: 25;
	--lean: 7;
}

.biography-things.is-peeking.is-fanned .biography-thing.is-behind,
.biography-things.is-peeking:has(.is-behind :deep(a:focus-visible)) .biography-thing.is-behind {
	--out: 111;
	--lean: 8;
}

// On a phone : one under the other, left then right, the water between them
@include mq($until: tablet) {
	.biography-scene {
		height: auto;
		padding-bottom: 4svh;

		&.is-signature {
			height: 130svh;
			padding: 0;
		}
	}

	.biography-title {
		font-size: min(17.5vw, 13svh);

		.is-story & {
			max-width: 92vw;
		}

		&.is-name {
			font-size: min(30.5vw, 19.5svh);
			line-height: 0.92;

			// (a word a line)
			word-spacing: 100vw;
			white-space: normal;
		}

		&.is-word {
			font-size: 16.6vw;
		}

		&.is-question {
			font-size: min(22vw, 16svh);
			white-space: normal;
		}

		&.is-signature {
			max-width: 88vw;
			font-size: min(10vw, 6.4svh);
		}
	}

	.biography-things {
		position: relative;
		inset: auto;
		display: flex;
		flex-direction: column;
		gap: 13svh;
		padding-inline: 6vw;
	}

	.biography-thing {
		position: relative;
		top: auto;
		left: auto;
		width: 62vw;
		margin: 0;

		&.is-note {
			align-self: center;
			width: min(84vw, 420px);
			margin: 0;
		}

		&.is-film {
			width: min(62vw, 46svh);
			margin-left: 2vw;

			// (its photo comes out toward the middle : no room on its own side)
			:deep(.biography-film) {
				--side: 1 !important;
			}

			&.is-second {
				align-self: flex-end;
				margin-right: 2vw;

				:deep(.biography-film) {
					--side: -1 !important;
				}
			}
		}

		&.is-wide {
			align-self: center;
			width: 84vw;
		}
	}

	// (the two films one over the other, the second laid on the first's corner)
	.is-pair .biography-thing.is-film {
		width: min(56vw, 42svh);

		&.is-second {
			margin-top: -42svh;
		}
	}

	// (one large, the other small on its corner)
	.is-close .biography-thing.is-film {
		align-self: center;
		width: min(74vw, 54svh);
		margin-inline: 0;

		&.is-second {
			align-self: flex-end;
			width: min(38vw, 28svh);
			margin-top: -32svh;
		}
	}

	.is-learnt .biography-thing.is-behind {
		align-self: flex-end;
		width: 40vw;
		margin-bottom: -22svh;
	}

	// (the first screen : the portrait over his name, the label under it)
	.is-hero {
		height: 116svh;
		padding: 0;

		.biography-things {
			position: absolute;
			inset: 0;
			display: block;
		}

		.biography-thing {
			position: absolute;

			&.is-portrait {
				top: 6svh;
				left: 50%;
				width: min(46vw, 21svh);
				translate: -50% 0;
			}

			&.is-behind {
				top: 8svh;
				left: 50%;
				width: min(34vw, 16svh);
				translate: calc(var(--aside) - 50%) 0;
			}

			&.is-note {
				top: 70.5svh;
				left: 50%;
				width: min(80vw, 380px);
				translate: -50% 0;
			}
		}
	}

	// (as far out as the screen lets them)
	.biography-things.is-peeking.is-fanned .biography-thing.is-behind {
		--out: 96;
	}

	.is-you {
		.biography-things {
			gap: 5svh;
		}

		.biography-thing.is-parting {
			width: 44vw;

			&:nth-child(even) {
				align-self: flex-end;
			}

			&:nth-child(n + 5) {
				display: none;
			}
		}

		.biography-thing.is-contact {
			margin-top: 46svh;
		}
	}
}

// (no pond : the titles are read on their paper, over nothing)
.is-dry .biography-title-frame {
	z-index: 0;
}
</style>
