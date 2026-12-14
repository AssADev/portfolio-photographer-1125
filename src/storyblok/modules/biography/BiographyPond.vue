<script setup lang="ts">
import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';

import { useStore } from '@nanostores/vue';
import gsap from 'gsap';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';

import { smoothstep } from '#utils/math.ts';
import { reducedMotion } from '#utils/device.ts';
import { cancelFlight, cornersOnScreen, startFlight } from '#utils/flight.ts';
import { isOnLawn, isProjectUrl } from '#utils/homePath.ts';
import { frameFractions, stageLanding, stageSources } from '#utils/projectStage.ts';
import { storyblokImage } from '#utils/storyblokImage.ts';
import { drawTitleInk } from '#utils/titleInk.ts';

import Button from '#components/utils/Button.vue';

import { $garden } from '#stores/garden.ts';
import { $global } from '#stores/global.ts';
import { $pondStatus, $waterLanding, $waterTitle, type WaterTitle } from '#stores/pond.ts';
import { $seamless } from '#stores/transit.ts';
import type { BiographyPageData } from '#storyblok/helpers/biographyPage.ts';
import BiographyAfloat from '#storyblok/partials/biography/BiographyAfloat.vue';
import BiographyFilm from '#storyblok/partials/biography/BiographyFilm.vue';
import BiographyNote from '#storyblok/partials/biography/BiographyNote.vue';
import BiographyPrint from '#storyblok/partials/biography/BiographyPrint.vue';

/**
 * The biography, on the pond. Its titles are written in the water, at the middle of the screen, one after the other
 * along the scroll ; the prints, the films and the labels lie on the water and go by with it, over them. The page
 * keeps its headings (read by the screen readers and the search engines), each where its title shows, unseen while the
 * water has it ; without the pond, they are the titles, on the page's paper
 */
const { page, identity } = defineProps<{ page: BiographyPageData; identity: string }>();

const pondStatus = useStore($pondStatus);
const dry = computed(() => pondStatus.value === 'unsupported' || pondStatus.value === 'lost');

const rootRef = useTemplateRef<HTMLElement>('root');
const scenes = () => [...(rootRef.value?.querySelectorAll<HTMLElement>('[data-scene]') ?? [])];

/** Nothing comes before the loader (or the panels) has gone, the pond opening */
const ready = ref(false);

/** A title comes while its scene nears the top of the screen, goes as it leaves it (screen heights) */
const COMES = [0.42, 0.04];
const GOES = [0.12, 0.5];

/** Where each scene lies on the page and its title's words (px) */
let stage: { top: number; height: number; title: WaterTitle | null }[] = [];
/** The first one comes up by itself, as the pond opens */
const opening = { amount: 0 };
/** The title there goes with the page's things (`depart`) */
const staying = { amount: 1 };

const measure = () => {
	if (!rootRef.value) return;
	stage = scenes().map((scene) => {
		const heading = scene.querySelector<HTMLElement>('[data-title]');
		const within = heading?.parentElement;
		const { top, height } = scene.getBoundingClientRect();
		const middle = { x: document.documentElement.clientWidth / 2, y: (within?.offsetHeight ?? innerHeight) / 2 };
		return { top: top + scrollY, height, title: heading && within ? drawTitleInk(heading, within, middle) : null };
	});
	write();
};

/** The title of the scene on screen, as far as it has come */
const write = () => {
	const high = innerHeight;
	let title: WaterTitle | null = null;
	let amount = 0;
	stage.forEach((scene, index) => {
		const into = (scrollY - scene.top) / high;
		const past = (scrollY - (scene.top + scene.height - high)) / high;
		const come = index === 0 ? opening.amount : smoothstep(-COMES[0], -COMES[1], into);
		const gone = index === stage.length - 1 ? 0 : smoothstep(GOES[0], GOES[1], past);
		const here = come * (1 - gone) * staying.amount;
		// (the next one wanted as soon as none is there : its words are in the GPU before it shows)
		if (here > amount || (!title && into > -1.2 && past < GOES[1])) {
			title = scene.title;
			amount = here;
		}
	});
	$waterTitle.set({ title, amount });
};

let width = 0;
let height = 0;
let resizing: ReturnType<typeof setTimeout> | undefined;
const onResize = () => {
	// (Safari's bar growing or shrinking as the page scrolls : nothing of the layout moves)
	if (innerWidth === width && Math.abs(innerHeight - height) < 120) return;
	width = innerWidth;
	height = innerHeight;
	clearTimeout(resizing);
	resizing = setTimeout(measure, 160);
};

let alive = true;
const unlisteners: (() => void)[] = [];
let drift: gsap.Context | undefined;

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

/** The pond there and the loader gone : the first title comes up, the first prints come in */
const begin = () => {
	if (ready.value) return;
	ready.value = true;
	peek = gsap.delayedCall(PEEK_AFTER, () => (peeking.value = true));
	gsap.to(opening, { amount: 1, duration: 2.4, delay: 0.5, ease: 'sine.inOut', onUpdate: write });
};

/** How long a thing takes to go up off the screen, and how far apart they leave (s) */
const OFF = 0.65;
const OFF_APART = 0.07;

const sheetsOnScreen = () =>
	[...(rootRef.value?.querySelectorAll<HTMLElement>('.biography-afloat-sheet') ?? [])]
		.map((sheet) => ({ sheet, box: sheet.getBoundingClientRect() }))
		.filter(({ box }) => box.bottom > 0 && box.top < innerHeight);
/** The title on screen comes apart in the water */
const dissolve = () => gsap.to(staying, { amount: 0, duration: 0.9, ease: 'sine.inOut', onUpdate: write });

/**
 * Going home : what lies on the water goes up off the screen, the highest first (none crosses another), the title
 * coming apart meanwhile ; the lawn then spreads over an empty pond. Resolves once the last one is off
 */
const depart = () => {
	const sheets = sheetsOnScreen().sort((a, b) => a.box.top - b.box.top);
	dissolve();
	const going = sheets.map(({ sheet, box }, index) =>
		gsap.to(sheet, {
			y: -(box.bottom + 80),
			rotation: box.left + box.width / 2 < innerWidth / 2 ? -6 : 6,
			duration: OFF,
			delay: index * OFF_APART,
			ease: 'power2.in',
			overwrite: true
		})
	);
	return Promise.all(going);
};

/** How long what makes way for a photo takes to go off, and how far apart they leave (s) */
const ASIDE = 0.6;
const ASIDE_APART = 0.04;

/**
 * To a project : all that lies on the water makes way for the photo opened (`opened`, its sheet : none by the history),
 * each off the side of the screen it is nearest to, the farthest from the middle first (none crosses another) ; the
 * title comes apart meanwhile. Resolves once the last one is off
 */
const makeWay = (opened: HTMLElement | null) => {
	const sheets = sheetsOnScreen()
		.filter(({ sheet }) => sheet !== opened)
		.map(({ sheet, box }) => {
			const across = (box.left + box.width / 2) / innerWidth - 0.5;
			const down = (box.top + box.height / 2) / innerHeight - 0.5;
			return { sheet, box, across, down };
		})
		.sort((a, b) => Math.hypot(b.across, b.down) - Math.hypot(a.across, a.down));
	dissolve();
	const going = sheets.map(({ sheet, box, across, down }, index) => {
		const off =
			Math.abs(across) >= Math.abs(down)
				? { x: across < 0 ? -(box.right + 120) : innerWidth - box.left + 120 }
				: { y: down < 0 ? -(box.bottom + 80) : innerHeight - box.top + 80 };
		return gsap.to(sheet, {
			...off,
			rotation: across < 0 ? -7 : 7,
			duration: ASIDE,
			delay: index * ASIDE_APART,
			ease: 'power2.in',
			overwrite: true
		});
	});
	return Promise.all(going);
};

/**
 * How long after a project is opened its lawn begins to spread (s) : under the photo coming to the middle, it shows past
 * its edges once it is there, however long the page takes to come
 */
const LAWN_AFTER = 0.4;
let spreading: gsap.core.Tween | undefined;
const spreadLawn = () => {
	spreading = gsap.delayedCall(LAWN_AFTER, () => $garden.setKey('backdrop', true));
};

/** The paper of the prints laid on the water (`$card`) */
const CARD = [252, 251, 247];

/** A print's photo, and its white frame around it (fractions of the photo : left, top, right, bottom) */
const photoIn = (print: HTMLElement) => {
	const image = print.querySelector('img');
	if (!image) return null;
	const { offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height } = image;
	const side = left / width;
	const frame: [number, number, number, number] = [side, top / height, side, (print.offsetHeight - top - height) / height];
	return { image, frame, aspect: width / height };
};
const isOnScreen = ({ left, top, right, bottom }: DOMRect) => right > 0 && left < innerWidth && bottom > 0 && top < innerHeight;

/** The print lying over `print` (laid after it, and meeting it) : its corners on screen, until it has left it */
const lyingOver = (print: HTMLElement) => {
	const box = print.getBoundingClientRect();
	const over = [...(rootRef.value?.querySelectorAll<HTMLElement>('.biography-print') ?? [])].find((other) => {
		if (!(print.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
		const { left, top, right, bottom } = other.getBoundingClientRect();
		return right > box.left && left < box.right && bottom > box.top && top < box.bottom;
	});
	const photo = over && photoIn(over);
	if (!photo) return undefined;
	return () => (over.isConnected && isOnScreen(over.getBoundingClientRect()) ? cornersOnScreen(photo.image, photo.frame) : null);
};

/** The print that leads to a page, on screen : the one clicked, else (through the history) the one lying there */
const printTo = (event: TransitionBeforePreparationEvent) => {
	const clicked = event.sourceElement?.closest<HTMLElement>('.biography-print');
	if (clicked) return clicked;
	const path = event.to.pathname.replace(/\/$/, '');
	const prints = [...(rootRef.value?.querySelectorAll<HTMLElement>('.biography-print[href]') ?? [])];
	return prints.find((print) => print.getAttribute('href') === path && isOnScreen(print.getBoundingClientRect())) ?? null;
};

/**
 * A print opened : it is lifted off the water, rings leaving from where it lay, and flies to the middle of the screen,
 * where it becomes the first picture of its project (`ProjectStage`), in its white frame all the way. Returns its sheet
 */
const takeOff = (print: HTMLElement) => {
	const photo = photoIn(print);
	const sheet = print.closest<HTMLElement>('.biography-afloat-sheet');
	const cover = page.prints.find(({ href }) => href === print.getAttribute('href'));
	if (!photo || !sheet || !cover) return null;
	const { image, frame, aspect } = photo;
	const ratio = cover.width / cover.height;
	$seamless.set('shore');
	document.body.classList.add('is-flight-landing');
	// (its project opens on it, whichever of its pictures was looked at last there)
	const { covers, orders } = $garden.get();
	if (orders[cover.href] || covers[cover.href]) {
		const without = <T,>(record: Record<string, T>) =>
			Object.fromEntries(Object.entries(record).filter(([href]) => href !== cover.href));
		$garden.set({ ...$garden.get(), covers: without(covers), orders: without(orders) });
	}
	const box = print.getBoundingClientRect();
	$waterLanding.set({ left: box.left, top: box.top, width: box.width, height: box.height });
	// (the print goes once its photo shows over it : never a frame without either)
	void startFlight({
		src: image.currentSrc || image.src,
		sharp: stageSources((wide) => storyblokImage(cover.file, wide), ratio),
		points: cornersOnScreen(image),
		frame,
		under: lyingOver(print),
		paper: CARD,
		frameGoal: frameFractions(cover.width, cover.height),
		keepFrame: true,
		toward: stageLanding(ratio),
		aspect,
		aspectGoal: ratio
	}).then(() => requestAnimationFrame(() => gsap.set(sheet, { autoAlpha: 0, overwrite: true })));
	return sheet;
};

const onLeaving = (event: TransitionBeforePreparationEvent) => {
	// (another way taken while a project was coming : its photo lands nowhere, its lawn is no longer wanted)
	if (spreading) {
		spreading.kill();
		cancelFlight();
		document.body.classList.remove('is-flight-landing');
		$garden.setKey('backdrop', false);
	}
	// (to a page without the lawn : under the panels)
	const { pond, status } = $garden.get();
	if (!isOnLawn(event.to) || !pond || status === 'unsupported' || reducedMotion()) return;
	left = true;
	clearTimeout(folding);
	const toProject = isProjectUrl(event.to);
	const print = toProject ? printTo(event) : null;
	if (toProject) spreadLawn();
	const gone = toProject ? makeWay(print ? takeOff(print) : null) : depart();
	const load = event.loader;
	event.loader = async () => {
		await Promise.all([gone, load()]);
	};
};

onMounted(async () => {
	// (heard before the pond itself does, which says at once that it goes)
	document.addEventListener('astro:before-preparation', onLeaving, { capture: true });
	width = innerWidth;
	height = innerHeight;
	// (the words are drawn in the site's own letters : once they are there)
	const faces = ['400 100px Romie', 'italic 400 100px Romie'].map((font) =>
		document.fonts.load(font, 'Téo').catch(() => [])
	);
	await Promise.all(faces);
	await nextTick();
	if (!alive) return;
	measure();
	addEventListener('scroll', write, { passive: true });
	addEventListener('resize', onResize);
	// (a font late, a picture without its size : the scenes lie elsewhere)
	const observer = new ResizeObserver(() => {
		const moved = scenes().some((scene, index) => Math.abs(scene.offsetHeight - (stage[index]?.height ?? 0)) > 1);
		if (moved) measure();
	});
	scenes().forEach((scene) => observer.observe(scene));
	unlisteners.push(() => observer.disconnect());

	const check = () => {
		const opened = $garden.get().pond || dry.value;
		if (opened && $global.get().isSiteLoaded) begin();
	};
	unlisteners.push($garden.listen(check), $pondStatus.listen(check), $global.listen(check));
	check();

	// The last prints drift off to the screen's edges as the last question comes up
	if (rootRef.value && !reducedMotion())
		drift = gsap.context(() => {
			const scene = rootRef.value!.querySelector('.biography-scene.is-you');
			if (!scene) return;
			scene.querySelectorAll<HTMLElement>('[data-drift]').forEach((print) => {
				const away = Number(print.dataset.drift);
				gsap.fromTo(
					print,
					{ xPercent: away * -42, rotation: away * -5 },
					{
						xPercent: away * 30,
						rotation: away * 5,
						ease: 'none',
						scrollTrigger: { trigger: print, start: 'top bottom', end: 'bottom top', scrub: 0.8 }
					}
				);
			});
		}, rootRef.value);
});

onBeforeUnmount(() => {
	alive = false;
	clearTimeout(resizing);
	clearTimeout(folding);
	peek?.kill();
	gsap.killTweensOf([opening, staying]);
	document.removeEventListener('astro:before-preparation', onLeaving, { capture: true });
	drift?.revert();
	unlisteners.forEach((unlisten) => unlisten());
	removeEventListener('scroll', write);
	removeEventListener('resize', onResize);
	$waterTitle.set({ title: null, amount: 0 });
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
	note: Place;
	height: number;
};
const STORIES: Story[] = [
	{
		lay: 'sides',
		films: [
			{ x: -37.5, y: 92, w: 18.5, turn: -4, side: -1, pace: 10 },
			{ x: 37, y: 112, w: 16.5, turn: 5, side: 1, pace: 8 }
		],
		note: { x: -5, y: 152, w: 29, turn: -1.5, pace: 11 },
		height: 232
	},
	{
		lay: 'pair',
		films: [
			{ x: 18, y: 100, w: 19, turn: -5, side: -1, pace: 9 },
			{ x: 34, y: 126, w: 17.5, turn: 6, side: 1, pace: 11 }
		],
		note: { x: -25, y: 172, w: 33, turn: 1.5, pace: 10 },
		height: 256
	},
	{
		lay: 'close',
		films: [
			{ x: -28, y: 96, w: 25, turn: 3, side: -1, pace: 11 },
			{ x: -11, y: 148, w: 14, turn: -7, side: 1, pace: 8 }
		],
		note: { x: 25, y: 166, w: 26, turn: -2.5, pace: 9 },
		height: 250
	}
];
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
	<div ref="root" class="biography-pond" :class="{ 'is-dry': dry, 'is-plain-water': pondStatus === 'lost' }">
		<section class="biography-scene is-hero" data-scene>
			<div class="biography-title-frame">
				<h1 class="biography-title is-name" data-title>{{ identity }}</h1>
			</div>
			<div
				class="biography-things"
				:class="{ 'is-peeking': peeking, 'is-fanned': fanned }"
				@pointerover="onFanOver"
				@pointerout="onFanOut"
			>
				<BiographyAfloat
					v-for="(print, index) in heroPrints"
					:key="print.file"
					class="biography-thing is-behind"
					:style="{ ...place(HERO_PRINTS[index]), '--side': HERO_PRINTS[index].side }"
					:delay="PEEK_AFTER"
					from="under"
					:ready
					data-fan
				>
					<BiographyPrint
						:picture="print"
						:href="print.href"
						:ratio="0.8"
						sizes="(max-width: 767px) 30vw, 15vw"
						eager
					/>
				</BiographyAfloat>
				<BiographyAfloat
					v-if="page.portrait"
					class="biography-thing is-portrait"
					:style="place({ x: 0, y: 3.5, w: 16.6, turn: -2, pace: 10 })"
					:delay="PORTRAIT_AFTER"
					from="top"
					:ready
					data-fan
					@click="onFanTap"
				>
					<BiographyPrint
						:picture="{ ...page.portrait, alt: page.portrait.alt || identity }"
						:ratio="0.8"
						sizes="(max-width: 767px) 52vw, 19vw"
						eager
					/>
				</BiographyAfloat>
				<BiographyAfloat
					class="biography-thing is-note"
					:style="place({ x: 18, y: 78.5, w: 25, turn: 2, pace: 11 })"
					:delay="1.5"
					:ready
				>
					<BiographyNote :text="$t('biographyIntro')" :tag="$t('biographyPlaces')" />
				</BiographyAfloat>
			</div>
		</section>

		<section class="biography-scene is-learnt" data-scene>
			<div class="biography-title-frame">
				<h2 class="biography-title is-word" data-title>{{ $t('biographySelfTaught') }}</h2>
			</div>
			<div class="biography-things">
				<BiographyAfloat
					v-if="learntBehind"
					class="biography-thing is-behind"
					:style="place({ x: -41, y: 118, w: 14, turn: -7, pace: 8 })"
					:delay="0.12"
					:ready
				>
					<BiographyPrint
						:picture="learntBehind"
						:href="learntBehind.href"
						:ratio="0.8"
						sizes="(max-width: 767px) 40vw, 15vw"
					/>
				</BiographyAfloat>
				<BiographyAfloat
					v-if="learnt"
					class="biography-thing is-wide"
					:style="place({ x: -23, y: 100, w: 33, turn: 1.5, pace: 10 })"
					:ready
				>
					<BiographyPrint
						:picture="learnt"
						:href="learnt.href"
						:ratio="1.45"
						sizes="(max-width: 767px) 84vw, 36vw"
					/>
				</BiographyAfloat>
				<BiographyAfloat
					class="biography-thing is-note"
					:style="place({ x: 24, y: 138, w: 28, turn: -2, pace: 11 })"
					:ready
				>
					<BiographyNote :text="$t('biographySelfTaughtText')" />
				</BiographyAfloat>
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
					<template v-for="(run, rank) in story.title" :key="rank"
						><em v-if="run.em">{{ run.text }}</em
						><template v-else>{{ run.text }}</template></template
					>
				</h2>
			</div>
			<div class="biography-things">
				<BiographyAfloat
					v-for="(film, filmIndex) in story.films"
					:key="film.video"
					class="biography-thing is-film"
					:class="{ 'is-second': filmIndex % 2 === 1 }"
					:style="place(storyAt(index).films[filmIndex % 2])"
					:ready
				>
					<BiographyFilm :film="film" :side="storyAt(index).films[filmIndex % 2].side" />
				</BiographyAfloat>
				<BiographyAfloat
					class="biography-thing is-note"
					:style="place(storyAt(index).note)"
					:ready
				>
					<BiographyNote :text="story.text" />
				</BiographyAfloat>
			</div>
		</section>

		<section class="biography-scene is-you" data-scene>
			<div class="biography-title-frame">
				<h2 class="biography-title is-question" :style="{ '--letters': $t('biographyYou').length }" data-title>{{ $t('biographyYou') }}</h2>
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
					<BiographyAfloat :ready>
						<BiographyPrint
							:picture="print"
							:href="print.href"
							:ratio="print.width > print.height ? 1.35 : 0.8"
							sizes="(max-width: 767px) 44vw, 20vw"
						/>
					</BiographyAfloat>
				</div>
				<div
					class="biography-thing is-note is-contact"
					:style="place({ x: 0, y: 158, w: 28, turn: -1.5, pace: 10 })"
				>
					<BiographyAfloat class="biography-contact" from="bottom" :ready>
						<BiographyNote :title="$t('biographyYouTitle')" :text="$t('biographyYouText')">
							<Button
								v-if="page.contact"
								:link="page.contact.link"
								:text="page.contact.label || $t('biographyContact')"
								theme="dot-dark"
							/>
						</BiographyNote>
					</BiographyAfloat>
				</div>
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
		--height: 152;
	}

	&.is-learnt {
		--height: 214;
	}

	&.is-you {
		--height: 256;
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

	// (his name under his portrait, whole : its first letters behind it, it could hardly be read)
	.is-hero & {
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
	:deep(.biography-note),
	:deep(.biography-print) {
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

	// (the last label waits under its question until the page goes on)
	&.is-contact {
		bottom: 10svh;
	}

	&.is-note {
		z-index: 2;
		width: max(290px, var(--w) * 1vw);
		max-width: 480px;
		margin-left: calc(min(max(290px, var(--w) * 1vw), 480px) / -2);
	}
}

.biography-contact {
	position: sticky;
	top: 63svh;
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
		padding-bottom: 42svh;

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
		height: 150svh;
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
