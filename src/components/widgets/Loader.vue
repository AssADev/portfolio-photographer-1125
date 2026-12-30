<script setup lang="ts">
import gsap from 'gsap';
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { cornersOf, hideUnder, printCorners } from '#utils/hideUnderPrint.ts';

import { $garden } from '#stores/garden.ts';
import { $global } from '#stores/global.ts';
import { $pondStatus } from '#stores/pond.ts';

import { insideQuad } from '../../garden/quad';

const { identity } = defineProps<{
	identity: string;
}>();

/**
 * The first arrival : on the loader's paper, the two initials, side by side. They part, the first to the left, the
 * second to the right, and the loading bar shows between them, empty ; then it fills as the page loads. Always in the
 * middle of the screen. On the home, where the garden runs, its first print falls there once everything is loaded,
 * from the top of the screen, and hides them (they are cut out where it passes : they go under it), the lawn bursting
 * out from under it at its impact. Elsewhere the bar closes, the initials come back together and the paper fades.
 */
const isVisible = ref(true);
/** The paper is the garden's own from now on (the canvas shows under the loader) */
const cleared = ref(false);
const containerRef = useTemplateRef<HTMLElement>('container');
const contentRef = useTemplateRef<HTMLElement>('content');
// The initials of the name : « Téo Gravel » → T, G
const initials = computed(() => {
	const letters = identity
		.split(/[\s-]+/)
		.filter(Boolean)
		.map((word) => word[0].toLocaleUpperCase('fr'));
	return [letters[0] ?? '', letters.at(-1) ?? ''];
});

// Never more than this (a slow picture, a third party script) ; the garden has longer, however slow its GPU is to come :
// it is what one comes to see
const MAX_LOADING_DURATION = 7000;
const MAX_GARDEN_DURATION = 25_000;
/** The scene under another page (a project's lawn, the pond) : its page can be read without it, it is waited for less */
const MAX_SCENE_DURATION = 9000;
/** The bar is seen filling for at least this long once it has set off (ms) */
const MINIMUM = 1000;
/** How far past the print's edge its initials are cut out (px) : they go under it a frame early, never show over it */
const MARGIN = 10;

const progress = { value: 0 };
let parting: gsap.core.Timeline | null = null;
const unsubscribers: (() => void)[] = [];
let timeout: ReturnType<typeof setTimeout> | undefined;
let giveUp: ReturnType<typeof setTimeout> | undefined;

const showApp = () => {
	(window as Window & { isSiteLoaded?: boolean }).isSiteLoaded = true;
	document.documentElement.classList.remove('is-site-loading');
};

const clearAppVisibility = () => {
	if ($global.get().isSiteLoaded) showApp();
};

const setProgress = (value: number) => {
	progress.value = value;
	containerRef.value?.style.setProperty('--progress', String(value));
};

const parts = () => {
	const content = contentRef.value;
	if (!content) return null;
	return {
		content,
		left: content.querySelector<HTMLElement>('.loader-letter.is-left')!,
		right: content.querySelector<HTMLElement>('.loader-letter.is-right')!,
		bar: content.querySelector<HTMLElement>('.loader-bar')!
	};
};

/** How far each initial stands from its place while they are together, in the middle (px) */
const together = (bar: HTMLElement, content: HTMLElement) =>
	bar.offsetWidth / 2 + parseFloat(getComputedStyle(content).columnGap || '0');

/**
 * The initials apart by `share` (0 together, 1 at their places) : the bar between them always the same gap from each,
 * the gap they keep from it at rest ; it shows only once there is room for it
 */
const spread = ({ content, left, right, bar }: NonNullable<ReturnType<typeof parts>>, share: number) => {
	const gap = parseFloat(getComputedStyle(content).columnGap || '0');
	const offset = together(bar, content);
	gsap.set(left, { x: offset * (1 - share) });
	gsap.set(right, { x: -offset * (1 - share) });
	gsap.set(bar, { scaleX: Math.max(0, (offset * share - gap) / Math.max(bar.offsetWidth / 2, 1)) });
};

/**
 * Resolves on the first calm frames (`frames` in a row under `CALM` ms), or after `wait` ms whatever : the page starting
 * holds the first frames up, and an entrance played through them is skipped ; its last works do the same as it leaves
 */
const CALM = 40;
const calm = (frames = 2, wait = 900) =>
	new Promise<void>((resolve) => {
		const since = performance.now();
		let last = since;
		let quiet = 0;
		const tick = (now: number) => {
			quiet = now - last < CALM ? quiet + 1 : 0;
			last = now;
			if (quiet >= frames || now - since > wait) resolve();
			else requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});

/** gsap's own : a frame over 500 ms counts as 33 ms */
const LAG = { default: [500, 33], entrance: [50, 20] } as const;

/** The initials part, the first to the left, the second to the right : the bar shows between them */
const part = async () => {
	// (hidden until then : never shown still, then played)
	if (!reducedMotion()) await calm();
	const elements = parts();
	if (!elements) return;
	const { content, left, right, bar } = elements;
	const offset = together(bar, content);
	gsap.set(left, { x: offset });
	gsap.set(right, { x: -offset });
	gsap.set(bar, { scaleX: 0, transformOrigin: '50% 50%' });
	gsap.set(content, { autoAlpha: 1 });
	if (reducedMotion()) {
		gsap.set([left, right], { x: 0 });
		gsap.set(bar, { scaleX: 1 });
		fill();
		return;
	}
	// (a long frame while they come in does not skip them on : their entrance is seen whole, slowed at worst)
	gsap.ticker.lagSmoothing(...LAG.entrance);
	gsap.from([left, right], {
		autoAlpha: 0,
		yPercent: 30,
		duration: 0.7,
		delay: 0.15,
		ease: 'power3.out',
		stagger: 0.08
	});
	// (they part only once the bar's length is known : it never changes as it shows)
	await Promise.all([sized(), new Promise((resolve) => setTimeout(resolve, 600))]);
	if (!parts()) return;
	parted = true;
	parting = gsap
		.timeline({ onComplete: () => gsap.ticker.lagSmoothing(...LAG.default) })
		.to(
			{ share: 0 },
			{
				share: 1,
				duration: 1.1,
				ease: 'power3.inOut',
				onUpdate() {
					spread(elements, this.targets()[0].share);
				}
			},
			0
		)
		.add(fill, 0.3);
};

/** Resolves once the bar has been seen filling for a while (it starts empty, as the initials part) */
let filled: () => void = () => {};
const whenFilled = new Promise<void>((resolve) => (filled = resolve));

/**
 * How much is there (0..1) : the page, then the scene it lies on, as it is being made. (Between two of its steps the bar
 * creeps on, by `CREEP` at the most : never still, never full before its time)
 */
const CREEP = 0.09;
const FULLEST = 0.94;
const there = () => {
	const { items, backdrop, status, made, primed } = $garden.get();
	const page = document.readyState === 'complete' ? 0.3 : document.readyState === 'interactive' ? 0.18 : 0.08;
	const gardened = !!items?.length || backdrop;
	if (gardened && status !== 'unsupported') return page + (primed ? 1 : made * 0.95) * (FULLEST - 0.3);
	return document.querySelector('[data-pond]') && !isPondThere() ? page + 0.3 : page * (FULLEST / 0.3);
};
/** The bar fills toward it, from nothing */
const chase = (_time: number, delta: number) => {
	const seconds = Math.min(delta, 60) / 1000;
	const goal = Math.min(FULLEST, there() + CREEP);
	const pull = Math.max(0, goal - progress.value) * (1 - Math.exp(-1.7 * seconds));
	setProgress(progress.value + pull);
};
const fill = () => {
	gsap.ticker.add(chase);
	setTimeout(filled, MINIMUM);
};

/**
 * The loader stays in the middle of the screen ; the garden's first print lands there (`landing` : its sheet's corners
 * on screen). Its bar is only made as short as it must be to lie wholly under the print : the widest that fits, the
 * initials at its ends
 */
const WIDEST = 170;
let hides = true;
/** The initials have started to part : the bar shows, its length kept (unless the screen changes) */
let parted = false;
let fittedTo = '';
const fit = (landing: readonly (readonly [number, number])[] | null) => {
	const elements = parts();
	const screen = `${innerWidth}×${innerHeight}`;
	if (!elements || !landing?.length || (parted && screen === fittedTo)) return;
	fittedTo = screen;
	// (together still : they stay together, in the middle, whatever the bar's new length)
	if (!parted) requestAnimationFrame(() => parted || spread(elements, 0));
	const { content, left, right } = elements;
	const gap = parseFloat(getComputedStyle(content).columnGap || '0');
	const letters = left.offsetWidth + right.offsetWidth + gap * 2;
	const [cx, cy] = [innerWidth / 2, innerHeight / 2];
	const half = content.offsetHeight / 2 + MARGIN;
	for (let bar = WIDEST; bar >= 50; bar -= 10) {
		const reach = (bar + letters) / 2 + MARGIN * 2;
		const under = [
			[cx - reach, cy - half],
			[cx + reach, cy - half],
			[cx + reach, cy + half],
			[cx - reach, cy + half]
		].every(([x, y]) => insideQuad(landing, x, y));
		if (!under) continue;
		hides = true;
		content.style.setProperty('--bar', `${bar}px`);
		return;
	}
	hides = false;
	content.style.setProperty('--bar', `${WIDEST}px`);
};

/**
 * Resolves once the bar's length is known : the garden's first print has landed somewhere (`landing`), or there is no
 * garden print to wait for (no garden, or a page without prints once loaded) ; at worst after `SIZE_WAIT` ms
 */
const SIZE_WAIT = 2500;
const sized = () =>
	new Promise<void>((resolve) => {
		const since = performance.now();
		const check = () => {
			const { landing, status, items } = $garden.get();
			const known =
				!!landing?.length ||
				status === 'unsupported' ||
				(document.readyState === 'complete' && !items?.length) ||
				performance.now() - since > SIZE_WAIT;
			if (known) resolve();
			else setTimeout(check, 50);
		};
		check();
	});

const end = () => {
	clearTimeout(giveUp);
	isVisible.value = false;
	$global.setKey('lockScroll', false);
};

const open = () => {
	showApp();
	$garden.setKey('opened', true);
	setTimeout(() => $global.setKey('isSiteLoaded', true), 200);
};

/**
 * A print falls on the loader (`quad` : its corners on screen) : the garden's first, or the first picture of a
 * project's page, in its frame. The paper is the canvas' from then on ; the initials and the bar go under the print
 * as it comes over them. Should it not hide them all (it lands aside, on a narrow screen), what is left fades after
 * `timeout` (ms)
 */
const fallOn = (quad: () => [number, number][] | null, timeout: number) => {
	const content = contentRef.value;
	const container = containerRef.value;
	if (!content || !container) return end();
	open();
	requestAnimationFrame(() => requestAnimationFrame(() => (cleared.value = true)));
	const unlisten = hideUnder(content, quad, end, MARGIN);
	unsubscribers.push(unlisten);
	giveUp = setTimeout(() => {
		gsap.to(container, {
			autoAlpha: 0,
			duration: 0.35,
			ease: 'sine.inOut',
			onComplete: () => {
				unlisten();
				end();
			}
		});
	}, timeout);
};

/** The garden's print in front */
const fallOnGarden = () => {
	const front = $garden.get().items?.[0]?.at ? 0 : Math.round($garden.get().progress);
	// (a print landing aside hides nothing : they go as it comes)
	fallOn(() => printCorners(front), hides ? 1250 : 60);
};

/** The first picture of a project's page, in its frame (`ProjectStage` drops it once `opened`) */
const fallOnStage = () => {
	const sheet = document.querySelector<HTMLElement>('.project-stage-item:first-child .project-stage-sheet');
	const tilt = sheet?.parentElement;
	fallOn(() => (sheet && tilt ? cornersOf(sheet, tilt) : null), 2200);
};

/** No garden here : the bar closes on its middle, the initials come back together, the paper fades */
const close = () => {
	const elements = parts();
	const container = containerRef.value;
	if (!elements || !container) return end();
	const { left, right } = elements;
	gsap.timeline({ onComplete: end })
		.to(
			{ share: 1 },
			{
				share: 0,
				duration: 0.75,
				ease: 'power3.inOut',
				onUpdate() {
					spread(elements, this.targets()[0].share);
				}
			},
			0
		)
		.add(open, 0.55)
		.to([left, right], { autoAlpha: 0, yPercent: -30, duration: 0.5, ease: 'power2.in', stagger: 0.05 }, 0.7)
		.to(container, { autoAlpha: 0, duration: 0.6, ease: 'sine.inOut' }, 0.85);
};

const animateOut = () => {
	gsap.ticker.remove(chase);
	// The first arrival is always at the top of the page (whatever the browser restored meanwhile)
	scrollTo(0, 0);
	const { items, status, visible, landing, meadow, backdrop } = $garden.get();
	const live = !!items?.length && status === 'ready' && visible && !!landing && !meadow && !reducedMotion();
	const stage = !live && backdrop && !!document.querySelector('.project-stage') && !reducedMotion();
	// (the page shown already, under the paper while the bar ends : the canvas has been on the screen for a while once
	// the paper clears, never seen through it on its very first frame, a blink)
	if (live || stage) showApp();
	gsap.to(progress, {
		value: 1,
		duration: 0.5,
		ease: 'power2.out',
		onUpdate: () => setProgress(progress.value),
		onComplete: () => {
			parting?.progress(1);
			gsap.delayedCall(0.2, live ? fallOnGarden : stage ? fallOnStage : close);
		}
	});
};

/** Waits for the garden's store to say yes (true) or no (false) ; after `timeout` ms, `fallback` */
const whenGarden = (decide: () => boolean | null, wait: number, fallback: boolean) =>
	new Promise<boolean>((resolve) => {
		const now = decide();
		if (now !== null) return resolve(now);
		const timer = setTimeout(() => finish(fallback), wait);
		const ask = () => {
			const answer = decide();
			if (answer !== null) finish(answer);
		};
		const unlistens = [$garden.listen(ask), $pondStatus.listen(ask)];
		const unlisten = () => unlistens.forEach((stop) => stop());
		const finish = (answer: boolean) => {
			clearTimeout(timer);
			unlisten();
			resolve(answer);
		};
		unsubscribers.push(unlisten);
	});

/** The pond made, waiting for the loader to open ; or not to be had */
const isPondThere = () => $garden.get().pond || ['unsupported', 'lost'].includes($pondStatus.get());

// Each page waits for the scene it lies on, made whole and at its pace (`Garden.rehearse`), or for its plain fallback :
// gone sooner, the loader left the scene still being made, jolting, in plain sight
const whenSceneSettled = () => {
	const { items, backdrop } = $garden.get();
	const lawn = !!items?.length;
	if (!lawn && !backdrop && !document.querySelector('[data-pond]')) return true;
	return whenGarden(
		() => {
			const { status, primed } = $garden.get();
			const settled =
				lawn || backdrop ? (status === 'ready' && primed) || status === 'unsupported' : isPondThere();
			return settled || null;
		},
		lawn ? MAX_GARDEN_DURATION : MAX_SCENE_DURATION,
		true
	);
};

const whenLoaded = () =>
	new Promise<void>((resolve) => {
		if (document.readyState === 'complete') resolve();
		else addEventListener('load', () => resolve(), { once: true });
	});

onMounted(() => {
	document.addEventListener('astro:page-load', clearAppVisibility);
	// (it takes over from the paper laid in the page until it came : `BaseLayout`)
	document.documentElement.classList.add('has-loader');

	if ($global.get().isSiteLoaded) {
		isVisible.value = false;
		showApp();
		$garden.setKey('opened', true);
		setTimeout(() => $global.setKey('isSiteLoaded', true), 200);
		return;
	}

	scrollTo(0, 0);
	$global.setKey('lockScroll', true);
	$global.setKey('isSiteLoaded', false);
	void part();
	// Its bar as wide as the garden's first print leaves it, as soon as that is known (and should the screen change)
	unsubscribers.push($garden.subscribe(({ landing }) => fit(landing)));

	let started = false;
	const start = () => {
		if (started) return;
		started = true;
		requestAnimationFrame(() => requestAnimationFrame(animateOut));
	};
	timeout = setTimeout(start, MAX_LOADING_DURATION + MAX_GARDEN_DURATION);

	void Promise.all([whenLoaded(), whenFilled])
		.then(whenSceneSettled)
		.then(() => calm(8, 2500))
		.then(start);
});

onUnmounted(() => {
	document.removeEventListener('astro:page-load', clearAppVisibility);
	unsubscribers.forEach((unlisten) => unlisten());
	clearTimeout(timeout);
	clearTimeout(giveUp);
	gsap.ticker.remove(chase);
	parting?.kill();
	gsap.ticker.lagSmoothing(...LAG.default);
});
</script>

<template>
	<div v-if="isVisible" ref="container" aria-hidden="true" class="loader-container" :class="{ 'is-clear': cleared }">
		<div ref="content" class="loader-content">
			<span class="loader-letter is-left">{{ initials[0] }}</span>
			<span class="loader-bar"><span class="loader-bar-fill" /></span>
			<span class="loader-letter is-right">{{ initials[1] }}</span>
		</div>
	</div>
</template>

<style lang="scss" scoped>
.loader-container {
	--progress: 0;

	position: fixed;
	inset: 0;
	z-index: 50;
	overflow: hidden;
	color: $ink;
	touch-action: none;
	background: $page;

	// The garden opens : its canvas shows under the loader, on the same paper (at once : as one faded into the other, the
	// whole screen shimmered by a shade) ; the print falls on what is left of it
	&.is-clear {
		pointer-events: none;
		background-color: rgba($page, 0);
	}
}

// The initials and the bar between them : in the middle of the screen, always
.loader-content {
	--bar: min(150px, 34vw);

	position: absolute;
	top: 50%;
	left: 50%;
	display: flex;
	visibility: hidden;
	column-gap: clamp(12px, 1.2vw, 18px);
	align-items: center;
	translate: -50% -50%;
}

.loader-letter {
	@include romie(400);

	display: block;
	font-size: clamp(30px, 3.2vw, 44px);
	font-style: italic;
	line-height: 1;
	will-change: transform;
}

// The bar : its track, its whole length always there, filling from the left
.loader-bar {
	position: relative;
	display: block;
	width: var(--bar);
	height: 2px;
	overflow: hidden;
	background: rgba($ink, 0.16);
	border-radius: 2px;
}

.loader-bar-fill {
	position: absolute;
	inset: 0;
	background: $ink;
	border-radius: inherit;
	transform: scaleX(var(--progress));
	transform-origin: left;
}
</style>
