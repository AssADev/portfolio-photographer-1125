<script lang="ts">
/** The page that veiled the garden's lawn last (the next one may mount before the one before is gone) */
let gardenOwner = 0;
</script>

<script setup lang="ts">
import { useEventListener } from '@vueuse/core';
import { navigate } from 'astro:transitions/client';
import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import gsap from 'gsap';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { fitQuote } from '#utils/fitQuote.ts';
import { cancelFlight, flying, landFlight } from '#utils/flight.ts';
import { isProjectUrl } from '#utils/homePath.ts';
import { createLean, leanToward, leanTransform } from '#utils/lean.ts';
import { clamp } from '#utils/math.ts';
import { frameFractions, pad, sizeIn, stageMetrics, stageSources } from '#utils/projectStage.ts';
import { storyblokImage } from '#utils/storyblokImage.ts';

import Button from '#components/utils/Button.vue';

import { $garden, setProjectFirst } from '#stores/garden.ts';
import { $global } from '#stores/global.ts';
import { $seamless } from '#stores/transit.ts';
import type { ProjectPageData, ProjectPicture, ProjectQuote } from '#storyblok/helpers/projectPage.ts';
import ProjectStageBack from '#storyblok/modules/project/ProjectStageBack.vue';
import ProjectStageCount from '#storyblok/modules/project/ProjectStageCount.vue';
import ProjectStageLabel from '#storyblok/modules/project/ProjectStageLabel.vue';
import ProjectStageQuote from '#storyblok/modules/project/ProjectStageQuote.vue';

import { frameOf } from '../../../garden/config';
import { lawnVeil } from '../../../garden/veil';
import { cue } from '../../../sound/cues';

/**
 * A project's page : the line of its pictures across the screen, over the home's lawn veiled under it. The one in the
 * middle is the one looked at : it wears a print's white frame, and leans toward the pointer, as the others do. Walked through with a
 * drag, the wheel, the arrows, a click, the count's range ; the next project waits at the end of the line. Back on the
 * home, the picture looked at last is the one its print shows, and the first of this page from then on.
 * From one project to the next, the page stays (`transition:persist`) : its line moves on to the next one, which comes
 * in its place, its cards changing what they say (`chain`, then `arrive` once its data is there).
 */
const { project, next } = defineProps<{ project: ProjectPageData; next: ProjectPageData | null }>();

const rootRef = useTemplateRef<HTMLElement>('root');
const veilRef = useTemplateRef<HTMLElement>('veil');
const countRef = useTemplateRef<InstanceType<typeof ProjectStageCount>>('count');
const backRef = useTemplateRef<InstanceType<typeof ProjectStageBack>>('back');
const labelRef = useTemplateRef<InstanceType<typeof ProjectStageLabel>>('label');

/** Its pictures, the one looked at last first (`$garden.orders`) */
const order = ref<string[] | null>(null);
const pictures = computed(() => {
	if (!order.value) return project.pictures;
	const rank = new Map(order.value.map((file, index) => [file, index]));
	const at = (file: string) => rank.get(file) ?? Number.MAX_SAFE_INTEGER;
	return [...project.pictures].sort((a, b) => at(a.file) - at(b.file));
});
const nextCover = computed(() => next?.pictures[0] ?? null);
type Entry = { key: string; picture: ProjectPicture | null; quote: ProjectQuote | null; next: boolean };
/** Its pictures, what its clients said among them, where the CMS has it (never first : the home's print lands there) */
const slides = computed<Entry[]>(() =>
	pictures.value.flatMap((picture, index) => [
		{ key: picture.file, picture, quote: null, next: false },
		...project.quotes
			.filter(({ after }) => Math.min(after, pictures.value.length) === index + 1)
			.map((quote) => ({ key: quote.id, picture: null, quote, next: false }))
	])
);
/** The line : its slides, then the next project's cover (the same element as its first picture, once it is there) */
const line = computed<Entry[]>(() => [
	...slides.value,
	...(next && nextCover.value
		? [{ key: nextCover.value.file, picture: nextCover.value, quote: null, next: true }]
		: [])
]);
const count = computed(() => line.value.length);
/** The networks a film can be watched on too, by their names */
const networks = { instagram: 'Instagram', tiktok: 'TikTok' } as const;
/** A film's networks, as tags on its print : TikTok on its top left corner, Instagram on its bottom right one */
const socials = (links?: Partial<Record<keyof typeof networks, string>>) =>
	(['tiktok', 'instagram'] as const).flatMap((name) => (links?.[name] ? [{ name, href: links[name] }] : []));
/** A click just around a network's tag (its margin : the print leans under the pointer) opens it all the same */
const onSocialMargin = (event: MouseEvent) => {
	const margin = event.target as HTMLElement | null;
	if (margin?.classList?.contains('project-stage-social')) margin.querySelector('a')?.click();
};
const pictureAt = (index: number) => line.value[index]?.picture ?? null;
/** What its label says : the next project's, as soon as the line moves on to it */
const labelled = shallowRef(project);

// The elements of the line, in the order they lie (read from the page : its order may change once mounted)
let items: HTMLElement[] = [];
let frames: (HTMLElement | null)[] = [];
let sheets: (HTMLElement | null)[] = [];
let tilts: (HTMLElement | null)[] = [];
let videos: (HTMLVideoElement | null)[] = [];
/** How wide each quote's label is (px), sized to its words (`fitQuote`) ; by its place in the line */
let quoted: number[] = [];
const fitQuotes = () => {
	quoted = [];
	line.value.forEach(({ quote }, index) => {
		if (quote && items[index]) quoted[index] = fitQuote(items[index], metrics.value.main, metrics.value.widest);
	});
};
const collect = () => {
	items = [...(rootRef.value?.querySelectorAll<HTMLElement>('.project-stage-item') ?? [])];
	const find = <T extends HTMLElement>(selector: string) => items.map((item) => item.querySelector<T>(selector));
	frames = find('.project-stage-frame');
	sheets = find('.project-stage-sheet');
	tilts = find('.project-stage-tilt');
	videos = find<HTMLVideoElement>('video');
	fitQuotes();
};

const ready = ref(false);
const current = ref(0);
const shown = computed(() => Math.min(current.value, slides.value.length - 1));
/** The number the count shows, held as the line moves to another project : it changes once, when that one is there */
const held = ref<number | null>(null);
const dragging = ref(false);

const metrics = ref(stageMetrics(1440, 900));
// (the lawn's blur follows the line of pictures : `lawnVeil`)
watch(metrics, ({ centre, main, bottom }) => Object.assign(lawnVeil, { top: centre - main / 2, bottom }), {
	immediate: true
});
const sizeAt = (index: number) => {
	if (line.value[index]?.quote) {
		const high = metrics.value.main;
		return { width: quoted[index] ?? Math.min(high * 0.84, metrics.value.widest), height: high };
	}
	const picture = pictureAt(index);
	return sizeIn(picture ? picture.width / picture.height : 1, metrics.value.main, metrics.value.widest);
};
/**
 * Its files, at each width they are served at, and how wide it shows (`sizes`) : the browser takes the one this screen
 * needs from the first paint, its density counted. (A file chosen once mounted came after the server's : two downloads)
 */
const sourcesOf = (index: number) => {
	const picture = pictureAt(index);
	if (!picture) return { src: '' };
	return stageSources((width) => storyblokImage(picture.file, width), picture.width / picture.height);
};

// The line : where it is (an index, fractional between two pictures), where it goes
let position = 0;
let aim = 0;
/** How far each picture still is from its place, coming in from the right (px) */
let entering: { x: number }[] = [];
/** How much of its white frame each picture wears (0..1) */
let framing: { amount: number }[] = [];
/** Its pictures' middles along the line, the first at 0 (px) */
let middles: number[] = [0];
let laid = false;

const clampAim = (value: number) => clamp(value, 0, count.value - 1);
/** Where `at` (an index) lies along the line (px), and back */
const pixelsAt = (at: number) => {
	const from = clamp(Math.floor(at), 0, middles.length - 1);
	const to = Math.min(from + 1, middles.length - 1);
	return middles[from] + (middles[to] - middles[from]) * (at - from);
};
const indexAt = (pixels: number) => {
	const last = middles.length - 1;
	if (pixels <= 0 || !last) return 0;
	if (pixels >= middles[last]) return last;
	const from = middles.findIndex((_, index) => pixels < middles[index + 1]);
	return from + (pixels - middles[from]) / (middles[from + 1] - middles[from]);
};

/** Lays the line out, `position` in the middle ; the frame of each picture opens into the gaps, which never move */
const layout = () => {
	const { gap, centre } = metrics.value;
	const sizes = Array.from({ length: count.value }, (_, index) => sizeAt(index));
	middles = sizes.map(() => 0);
	for (let index = 1; index < sizes.length; index++)
		middles[index] = middles[index - 1] + sizes[index - 1].width / 2 + gap + sizes[index].width / 2;
	const focus = pixelsAt(position);
	const lefts = sizes.map((size, index) => innerWidth / 2 + middles[index] - focus - size.width / 2);
	sizes.forEach((size, index) => {
		const element = items[index];
		if (!element) return;
		const left = lefts[index] + (entering[index]?.x ?? 0);
		element.style.width = `${size.width.toFixed(2)}px`;
		element.style.height = `${size.height.toFixed(2)}px`;
		element.style.transform = `translate3d(${left.toFixed(2)}px, ${(centre - size.height / 2).toFixed(2)}px, 0)`;
		const sheet = sheets[index];
		if (!sheet) return;
		const amount = framing[index]?.amount ?? 0;
		const { border, chin } = frameOf(size.width, size.height);
		// (a quote's label is its own paper : always there, it opens as a frame does, the same on every side)
		if (line.value[index]?.quote) {
			sheet.style.inset = `${(-border * 0.75 * amount).toFixed(2)}px`;
			element.style.zIndex = amount > 0.002 ? `${sizes.length + 1}` : rightward ? `${sizes.length - index}` : '';
			return;
		}
		sheet.style.inset = `${(-border * amount).toFixed(2)}px ${(-border * amount).toFixed(2)}px ${(-chin * amount).toFixed(2)}px`;
		sheet.style.visibility = amount > 0.002 ? 'inherit' : 'hidden';
		// (the links under a film lie in its chin, uncovered as it opens)
		element.style.setProperty('--chin', `${(chin * amount).toFixed(2)}px`);
		element.style.setProperty('--side', `${border.toFixed(2)}px`);
		// (pushed off to the right, each over the one after it : the one leading the way under)
		element.style.zIndex = amount > 0.002 ? `${sizes.length + 1}` : rightward ? `${sizes.length - index}` : '';
		// (its own shadow, bare, comes as the white frame goes : only once it is all but gone)
		element.style.setProperty('--bare', ((1 - amount) ** 2).toFixed(3));
	});
	return lefts;
};

// Any picture of the line, hovered, leans toward the pointer with the whole of its print (the home's springs) ; the one
// left settles back flat meanwhile
const LEAN = { x: 7, y: 10, lift: 0.018, depth: 1600 };
/** Where the mouse is on the screen (px), on which picture (its place in the line, or -1), where on it (-1 to 1) */
const pointer = { left: 0, top: 0, on: -1, x: 0, y: 0 };
const finePointer = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
/** Those leaning, by their place in the line : their transforms are the lean's (otherwise left to the entrance) */
const leans = new Map<number, ReturnType<typeof createLean>>();
const point = (target: Element | null) => {
	const item = target?.closest<HTMLElement>('.project-stage-item') ?? null;
	pointer.on = item ? items.indexOf(item) : -1;
	if (!item) return;
	const rect = item.getBoundingClientRect();
	pointer.x = clamp(((pointer.left - rect.left) / rect.width) * 2 - 1, -1, 1);
	pointer.y = clamp(((pointer.top - rect.top) / rect.height) * 2 - 1, -1, 1);
};
/** Its page going : the pictures lean no more, their transforms are the leaving's (`leave`) */
const departing = ref(false);
/** The line has moved under the mouse, held still : what is under it is looked for again as it rests */
let slid = false;
const tilt = (delta: number) => {
	if (departing.value || !finePointer) return;
	const still = laid && !drag && !scrub && Math.abs(aim - position) < 0.01;
	if (still && slid && pointer.on >= 0) point(document.elementFromPoint(pointer.left, pointer.top));
	slid = !still;
	if (still && pointer.on >= 0 && !leans.has(pointer.on)) leans.set(pointer.on, createLean());
	leans.forEach((lean, index) => {
		const rest = leanToward(lean, still && index === pointer.on ? pointer : null, delta);
		const element = tilts[index];
		if (element) element.style.transform = rest ? '' : leanTransform(lean, LEAN);
		if (rest) leans.delete(index);
	});
};
const onHover = (event: PointerEvent) => {
	if (event.pointerType !== 'mouse') return;
	pointer.left = event.clientX;
	pointer.top = event.clientY;
	point(event.target as Element | null);
};

/**
 * The line goes to `aim` on a spring, along it (px) : its speed carries over when `aim` changes (a wheel let go, a
 * throw), it never jumps into a new pace
 */
const GLIDE = 7.5;
let speed = 0;
const glide = (delta: number) => {
	const goal = pixelsAt(aim);
	let at = pixelsAt(position);
	for (let left = delta; left > 0; left -= 1 / 120) {
		const step = Math.min(left, 1 / 120);
		speed += (GLIDE * GLIDE * (goal - at) - 2 * GLIDE * speed) * step;
		at += speed * step;
	}
	if (Math.abs(goal - at) < 0.3 && Math.abs(speed) < 6) {
		position = aim;
		speed = 0;
	} else position = indexAt(at);
};

let last = 0;
const tick = () => {
	const now = performance.now();
	const delta = Math.min((now - (last || now)) / 1000, 1 / 20);
	last = now;
	if (drag?.moved) {
		position = aim;
		speed = 0;
	} else if (scrub) {
		position += (aim - position) * (1 - Math.exp(-delta * 8));
		speed = 0;
	} else glide(delta);
	layout();
	tilt(delta);
	current.value = Math.round(position);
	// (gone to a picture from afar : its number shown at once, until the line is there or heads elsewhere)
	if (headingTo !== null && (current.value === headingTo || drag || scrub || Math.round(aim) !== headingTo)) {
		headingTo = null;
		held.value = null;
	}
	const resting = drag || scrub ? framed : Math.round(aim);
	if (resting !== framed) frameOn(resting);
	countRef.value?.place(position);
};

// The picture looked at wears the white frame : the one before closes, then, a moment after, the new one opens
let framed = 0;
const frameOn = (index: number) => {
	framed = index;
	framing.forEach((frame, other) =>
		gsap.to(
			frame,
			other === index
				? { amount: 1, duration: 0.8, delay: 0.24, ease: 'power3.out', overwrite: true }
				: { amount: 0, duration: 0.42, ease: 'power3.in', overwrite: true }
		)
	);
};

/** The films of the line play as soon as they are on screen (looping, muted), whichever is looked at ; off it, they stop */
let watcher: IntersectionObserver | null = null;
const playVideos = () => {
	watcher?.disconnect();
	watcher = new IntersectionObserver((entries) =>
		entries.forEach(({ target, isIntersecting }) => {
			const video = target as HTMLVideoElement;
			// (it may not play, on a phone saving its battery : its photo then, plain)
			if (isIntersecting)
				void video
					.play()
					.catch((error) => error?.name === 'NotAllowedError' && video.classList.add('is-known'));
			else video.pause();
		})
	);
	videos.forEach((video) => {
		if (!video) return;
		watcher?.observe(video);
		// (shown once it plays : it fades in over its poster, and away onto it going home)
		video.onplaying = () => video.classList.add('is-playing', 'is-known');
	});
};
// (the focus on a picture of the line follows the one looked at : what Enter acts on is what is shown)
watch(current, (index) => {
	const focused = document.activeElement;
	if (!(focused instanceof HTMLElement) || !focused.closest('.project-stage-line')) return;
	const item = rootRef.value?.querySelectorAll('.project-stage-item')[index];
	item?.querySelector<HTMLElement>('.project-stage-next, .project-stage-frame:not([tabindex="-1"])')?.focus({
		preventScroll: true
	});
});

// Walking through it
let settle: ReturnType<typeof setTimeout> | undefined;
/**
 * The wheel stops (no turn for a moment) : the line, still going, carries on to the picture it was heading for (the one
 * it is on, if it barely left it), as a carousel let go ; turned again on the way, it goes on from where it is
 */
const SETTLE_DELAY = 160;
/** How far past a picture the line must have gone (an index) to carry on to the next */
const CARRY_ON = 0.12;
let drifting = false;
let heading = 0;
const stopGliding = () => {
	clearTimeout(settle);
	drifting = false;
};
/** Gone to from afar (a tick, a picture clicked) : the picture the line heads to, its number shown already */
let headingTo: number | null = null;
const goTo = (index: number) => {
	stopGliding();
	aim = clampAim(index);
	const target = Math.round(aim);
	// (its figures roll once, to it : not through every picture on the way, one roll over the other)
	if (Math.abs(target - current.value) > 1 && (held.value === null || headingTo !== null)) {
		headingTo = target;
		held.value = Math.min(target, slides.value.length - 1);
	}
};
/** A quote too long for its label, looked at : its words, scrolled before the line moves on */
const longQuote = () => items[current.value]?.querySelector<HTMLElement>('.is-long .project-stage-quote-words') ?? null;
const canScroll = (words: HTMLElement, way: number) =>
	way > 0 ? words.scrollTop + words.clientHeight < words.scrollHeight - 1 : words.scrollTop > 1;
/** Scrolled to its end, the same turn of the wheel does not carry on to the next picture (ms) */
const READ_PAUSE = 260;
let readAt = -Infinity;
const onWheel = (event: WheelEvent) => {
	if (!laid) return;
	const words = longQuote();
	if (words?.contains(event.target as Node) && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
		const reading = canScroll(words, event.deltaY);
		if (reading || performance.now() - readAt < READ_PAUSE) {
			readAt = performance.now();
			if (!reading) event.preventDefault();
			return;
		}
	}
	event.preventDefault();
	const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
	if (!delta) return;
	if (drifting) aim = position;
	stopGliding();
	heading = Math.sign(delta);
	aim = clampAim(indexAt(pixelsAt(aim) + (event.deltaMode === 1 ? delta * 32 : delta)));
	settle = setTimeout(() => {
		drifting = true;
		aim = clampAim(heading > 0 ? Math.ceil(aim - CARRY_ON) : Math.floor(aim + CARRY_ON));
	}, SETTLE_DELAY);
};

/** A drag : where it set off along the line (px), the pointer's last moves (its speed, px/ms) */
let drag: { x: number; from: number; last: number; time: number; speed: number; moved: boolean } | null = null;
let dragged = false;
const onPointerDown = (event: PointerEvent) => {
	if (
		!laid ||
		event.button !== 0 ||
		(event.target as HTMLElement).closest('a, .project-stage-social, .project-stage-label, .project-stage-count')
	)
		return;
	stopGliding();
	aim = position;
	drag = {
		x: event.clientX,
		from: pixelsAt(position),
		last: event.clientX,
		time: performance.now(),
		speed: 0,
		moved: false
	};
	dragged = false;
	dragging.value = true;
};
const onPointerMove = (event: PointerEvent) => {
	onHover(event);
	if (!drag) return;
	const now = performance.now();
	drag.speed = drag.speed * 0.6 + ((event.clientX - drag.last) / Math.max(now - drag.time, 1)) * 0.4;
	drag.last = event.clientX;
	drag.time = now;
	if (!drag.moved && Math.abs(event.clientX - drag.x) > 6) {
		drag.moved = true;
		drag.x = event.clientX;
	}
	if (drag.moved) aim = clampAim(indexAt(drag.from - (event.clientX - drag.x)));
};
const onPointerUp = () => {
	dragging.value = false;
	if (!drag) return;
	dragged = drag.moved;
	const thrownAt = performance.now() - drag.time > 90 ? 0 : drag.speed;
	// (it goes on at the pace it was thrown at)
	if (drag.moved) speed = -thrownAt * 1000;
	const start = indexAt(drag.from);
	const thrown = indexAt(pixelsAt(aim) - thrownAt * 260);
	const moved = thrown - start;
	aim = clampAim(
		drag.moved && Math.abs(moved) > 0.18 && Math.abs(moved) < 1
			? Math.round(start) + Math.sign(moved)
			: Math.round(thrown)
	);
	drag = null;
};
/** Asked for by a click : heard, if it is another one */
const pick = (index: number) => {
	if (index !== current.value) cue('tap');
	goTo(index);
};
const onItemClick = (index: number) => {
	if (dragged) dragged = false;
	else if (index !== current.value) pick(index);
};
/** A quote clicked : the line goes to it, as to a picture (the count's ticks do it from the keyboard) */
const onQuoteClick = (event: MouseEvent) => {
	const item = (event.target as Element).closest('.project-stage-quote')?.closest<HTMLElement>('.project-stage-item');
	if (item) onItemClick(items.indexOf(item));
};
const onKey = (event: KeyboardEvent) => {
	if (!laid || event.metaKey || event.ctrlKey || event.altKey) return;
	// (keys typed in a field, or in a panel over the page — the menu, the contact form — are theirs)
	const target = event.target as HTMLElement | null;
	if (
		target?.closest?.(
			'input, textarea, select, [contenteditable="true"], [role="dialog"], dialog, [aria-modal="true"]'
		)
	)
		return;
	// (on the next project's cover, Enter opens it : not the picture, or the tick, last clicked, still holding the focus)
	if (event.key === 'Enter' && current.value === count.value - 1 && next) {
		const link = rootRef.value?.querySelector<HTMLAnchorElement>('.project-stage-next');
		const focused = document.activeElement;
		const elsewhere = focused && focused !== document.body && !rootRef.value?.contains(focused);
		if (link && focused !== link && !elsewhere) {
			event.preventDefault();
			link.focus({ preventScroll: true });
			link.click();
			return;
		}
	}
	const keys: Record<string, number> = {
		ArrowRight: Math.round(aim) + 1,
		ArrowDown: Math.round(aim) + 1,
		ArrowLeft: Math.round(aim) - 1,
		ArrowUp: Math.round(aim) - 1,
		Home: 0,
		End: count.value - 1
	};
	if (!(event.key in keys)) return;
	event.preventDefault();
	const way = { ArrowDown: 1, ArrowUp: -1 }[event.key];
	const words = longQuote();
	if (way && words && canScroll(words, way))
		return void words.scrollBy({ top: way * words.clientHeight * 0.6, behavior: 'smooth' });
	goTo(keys[event.key]);
};
/** The count's range held (fractional), or let go (null) : the line follows it, then rests on the nearest */
let scrub = false;
const onScrub = (at: number | null) => {
	if (!laid) return;
	stopGliding();
	scrub = at !== null;
	aim = at ?? clampAim(Math.round(aim));
};

const onResize = () => {
	metrics.value = stageMetrics();
	fitQuotes();
	layout();
	countRef.value?.measure();
};

/** Leaving : the picture looked at becomes the one its print shows on the home, and the first here next time */
const onBeforePreparation = (event: TransitionBeforePreparationEvent) => {
	const path = event.to.pathname.replace(/\/$/, '');
	// (through the history too : forward to the next project, back to the one moved on from)
	if (!chaining && !unchaining && !reducedMotion()) {
		if (path === next?.href && event.navigationType === 'traverse') chain();
		else if (path === behinds.get(project.href)?.project.href) unchain();
	}
	// (to the next project, or back : the page stays, its line moving meanwhile ; the new one comes once it has)
	if ((chaining && path === next?.href) || (unchaining && path === returning?.project.href)) {
		const load = event.loader;
		event.loader = async () => {
			await Promise.all([moved, load()]);
		};
		return;
	}
	chaining = unchaining = rightward = false;
	// (home, over its lawn : the picture looked at flies back to it, `Garden` ; anywhere else, it goes last, the lawn after)
	const { status, covering } = $garden.get();
	const flies = path === project.home.replace(/\/$/, '') && status === 'ready' && covering;
	const gone = leave(flies ? 'home' : isProjectUrl(event.to) ? 'project' : 'away');
	if (!flies) {
		const load = event.loader;
		event.loader = async () => {
			await Promise.all([gone, load()]);
		};
	}
	remember(shown.value);
};
/**
 * Home from the next project's cover, or from a client's words : the line goes back to the last of its own pictures
 * before it first, which then flies home onto its print (the one it shows from then on) ; not the next project's cover
 * flying onto it
 */
const BACK_MOST = 800;
let backing = false;
const pathOf = (href: string) => new URL(href, location.href).pathname.replace(/\/$/, '');
const onHomeClick = (event: MouseEvent) => {
	const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]');
	if (
		!link ||
		event.defaultPrevented ||
		event.button !== 0 ||
		event.metaKey ||
		event.ctrlKey ||
		event.shiftKey ||
		event.altKey
	)
		return;
	const own = ownPicture(current.value);
	if (!laid || own === current.value || reducedMotion() || pathOf(link.href) !== pathOf(project.home)) return;
	event.preventDefault();
	event.stopPropagation();
	if (backing) return;
	backing = true;
	goTo(own);
	const since = performance.now();
	const wait = () => {
		if (Math.abs(position - aim) > 0.06 && performance.now() - since < BACK_MOST)
			return void requestAnimationFrame(wait);
		backing = false;
		void navigate(link.href);
	};
	requestAnimationFrame(wait);
};

/** The project's own picture at `index` of the line, or the nearest before (a quote, the next project's cover) */
const ownPicture = (index: number) => {
	let at = Math.min(index, slides.value.length - 1);
	while (at > 0 && !line.value[at].picture) at--;
	return at;
};
/** The picture `index` was looked at last : back on the home, its print shows it, and it comes first here next time */
const remember = (index: number) => {
	$garden.setKey('returnTo', project.href);
	const picture = pictureAt(ownPicture(index));
	if (!picture || picture === pictures.value[0]) return;
	const files = [picture.file, ...pictures.value.map(({ file }) => file).filter((file) => file !== picture.file)];
	const { file, width, height } = picture;
	const own = file === project.pictures[0]?.file;
	const cover = own ? undefined : { image: storyblokImage(file, 2560), width, height };
	setProjectFirst(project.href, { order: files, cover });
};

const ownerId = ++gardenOwner;
let entrance: gsap.core.Timeline | null = null;
/**
 * Its cards, the way back home first, then the label, then the count, a moment apart : they wait for the lawn to have
 * spread (white on the bare paper, they would read as nothing)
 */
let cards: gsap.core.Timeline[] = [];
let dealing: gsap.core.Tween[] = [];
/** Between one card and the next, coming in and going (s) ; how long each takes to go */
const CARDS_APART = { in: 0.2, out: 0.07 };
/** After the loader : how long after the pictures close in the cards come (s) */
const CARDS_AFTER_DROP = 1;
const CARD_OUT = 0.4;
const deal = (each: (card: gsap.core.Timeline) => void, apart: number) => {
	dealing.forEach((call) => call.kill());
	dealing = cards.map((card, index) => gsap.delayedCall(index * apart, () => each(card)));
};
// (with the pictures, as soon as they close in : not once the lawn has grown, which came too late after the loader)
const dealCards = () => deal((card) => card.play(), CARDS_APART.in);
/** A print's fall, as the home's (`Prints`) : its ease, its length, when the lawn bursts from under it (s) */
const falling = (t: number) => 1 - (1 - t) ** 3 * (1 + 3 * t);
const FALL = 1.93;
const IMPACT = 1.51;
/** The longest the line waits for its pictures before closing in all the same (ms) */
const PICTURES_WAIT = 1500;

/**
 * The pictures that close in first, `from` on (the ones loaded at once : the others, lazy, load as they come in),
 * decoded, or `PICTURES_WAIT` passed : the line closes in with its photos, not with empty frames filling in after
 */
const picturesReady = (from: number) =>
	Promise.race([
		Promise.all(
			items.slice(from, from + 3).map((item) =>
				item
					.querySelector('img')
					?.decode()
					.catch(() => undefined)
			)
		),
		new Promise((resolve) => setTimeout(resolve, PICTURES_WAIT))
	]);
/** The others closing in, once their pictures are there (`picturesReady`) */
let closingIn: gsap.core.Tween[] = [];
const closeIn = (targets: { x: number }[], from: number) => {
	const tween = gsap.to(targets, { x: 0, duration: 1.6, ease: 'power3.out', stagger: 0.1, paused: true });
	closingIn.push(tween);
	if (reducedMotion()) tween.progress(1);
	else
		void picturesReady(from).then(() => {
			if (closingIn.includes(tween)) tween.play();
		});
};

/**
 * Coming in : the first picture is where the home's print lands (`flight`), or falls from above the screen onto the
 * loader (`drop`, the site's first page), or comes up from under the screen (`plain`) ; the others close in from beyond the right edge, one
 * after the other ; then the cards are laid down
 */
const enter = (mode: 'flight' | 'drop' | 'plain') => {
	framing = Array.from({ length: count.value }, (_, index) => ({ amount: index === 0 ? 1 : 0 }));
	entering = [];
	const lefts = layout();
	const beyond = lefts.length > 1 ? Math.max(0, innerWidth - lefts[1]) + 80 : 0;
	entering = lefts.map((_, index) => ({ x: index && beyond + (index - 1) * 70 }));
	layout();
	entrance = gsap.timeline({ paused: mode === 'drop', onComplete: () => (laid = true) });
	if (mode === 'drop' && tilts[0])
		entrance
			.fromTo(
				tilts[0],
				{ y: -(tilts[0].getBoundingClientRect().bottom + 60), rotation: -6 },
				{ y: 0, rotation: 0, duration: FALL, ease: falling, clearProps: 'transform' },
				0
			)
			.call(() => $garden.setKey('lawnHeld', false), [], IMPACT);
	else if (mode === 'plain' && tilts[0])
		entrance.fromTo(
			tilts[0],
			{ y: innerHeight - tilts[0].getBoundingClientRect().top + 80, rotation: 6 },
			{ y: 0, rotation: 0, duration: 1.2, ease: 'power3.out', clearProps: 'transform' },
			0
		);
	// (its tint here, its blur in the garden's own depth of field : `lawnVeil`)
	// (from another project, gone to through the history : there already)
	entrance.to(veilRef.value, { '--veil': 1, duration: 1.4, ease: 'sine.inOut' }, 0);
	entrance.to(lawnVeil, { amount: 1, duration: 1.4, ease: 'sine.inOut' }, 0);
	const others = { flight: 0.15, drop: IMPACT - 0.2, plain: 0.65 }[mode];
	closingIn.forEach((tween) => tween.kill());
	closingIn = [];
	if (entering.length > 1) entrance.call(() => closeIn(entering.slice(1), 1), [], others);
	cards = [backRef, labelRef, countRef].map((card) => {
		const timeline = gsap.timeline({ paused: true });
		card.value?.enter(timeline, 0);
		return timeline;
	});
	// (the cards with the pictures, not after them : the page is all there at once)
	// (after the loader, a moment after the print has landed and the lawn burst out : between that and its growing in)
	entrance.call(dealCards, [], others + (mode === 'drop' ? CARDS_AFTER_DROP : 0));
	entrance.call(() => (laid = true), [], others + 0.55);
	if (reducedMotion()) {
		entrance.progress(1);
		cards.forEach((card) => card.progress(1));
	}
};

/** How long the page takes to go (s) : the garden waits that long before the next one comes (`Garden`) */
const LEAVING = 0.55;
/** Between two pictures going (s) */
const LEAVING_APART = 0.06;
/** How long the picture looked at then takes to go, the last (s) */
const LAST_OFF = 0.6;

/**
 * Going : its cards go the way they came, backwards ; its pictures slide off the screen, those before the one looked at
 * to the left, those after it to the right. The one looked at flies back `home`, or, to any other page, the next
 * project's cover too, goes last, alone : up off the screen, as the prints of the home do. Resolves once it has (to
 * another `project`, the lawn stays veiled)
 */
/** It has gone, or is going, for another page */
let gone = false;
const leave = async (toward: 'home' | 'project' | 'away') => {
	if (reducedMotion()) {
		lawnVeil.amount = 0;
		return;
	}
	gone = true;
	laid = false;
	stopGliding();
	entrance?.kill();
	cards.forEach((card) => card.pause());
	deal((card) => {
		if (card.time() > 0) card.timeScale(Math.max(1, card.time() / CARD_OUT)).reverse();
	}, CARDS_APART.out);
	if (toward !== 'project') {
		gsap.to(veilRef.value, { '--veil': 0, duration: LEAVING + 0.15, ease: 'sine.inOut', overwrite: true });
		gsap.to(lawnVeil, { amount: 0, duration: LEAVING + 0.15, ease: 'sine.inOut', overwrite: true });
	}
	const lefts = layout();
	entering = lefts.map((_, index) => entering[index] ?? { x: 0 });
	const looked = Math.round(aim);
	const last = toward === 'home' ? -1 : looked;
	departing.value = last >= 0;
	const before = (index: number) => index < looked || (index === looked && looked === count.value - 1);
	const edges = lefts.map((left, index) => {
		const x = left + entering[index].x;
		return [x, x + (items[index]?.offsetWidth ?? 0)];
	});
	const lefter = edges.filter((_, index) => index !== last && before(index)).map(([, right]) => right);
	const righter = edges.filter((_, index) => index !== last && !before(index)).map(([left]) => left);
	const toLeft = -Math.max(0, ...lefter) - 60;
	const toRight = innerWidth - Math.min(innerWidth, ...righter) + 60;
	// (those on screen one after the other, the farthest first ; those off it go with the first, unseen)
	const seen = (index: number) => edges[index][1] > 0 && edges[index][0] < innerWidth;
	const farthest = (side: boolean) =>
		Math.max(
			0,
			...entering.map((_, index) => (seen(index) && before(index) === side ? Math.abs(index - looked) : 0))
		);
	const reach = { left: farthest(true), right: farthest(false) };
	// (home, a film playing on the picture looked at stays where it is : it fades onto its poster, which then flies)
	const staying =
		toward === 'home'
			? items.findIndex((item) => item.classList.contains('is-current') && item.querySelector('video.is-playing'))
			: -1;
	entering.forEach((offset, index) => {
		if (index === staying || index === last) return;
		const away = before(index);
		const far = away ? reach.left : reach.right;
		const rank = seen(index) ? far - Math.abs(index - looked) : 0;
		gsap.to(offset, {
			x: offset.x + (away ? toLeft : toRight),
			duration: LEAVING - 0.15,
			delay: Math.min(Math.max(0, rank), 3) * LEAVING_APART,
			ease: 'power3.in',
			overwrite: true
		});
	});
	const sheet = tilts[last];
	if (!sheet) return;
	await gsap.to(sheet, {
		y: -(sheet.getBoundingClientRect().bottom + 80),
		rotation: -6,
		duration: LAST_OFF,
		delay: LEAVING - 0.1,
		ease: 'power2.in',
		overwrite: true
	});
};

/** Moving on to the next project : its page is on its way ; the line on its cover */
let chaining = false;
/** Back to the project moved on from (the history) : its page is on its way ; the line on the cover it left on */
let unchaining = false;
let moved: Promise<void> = Promise.resolve();
/** How long the line takes to move on to the next project, or back (s) */
const CHAIN = 0.8;
/** The project moved on from, as it was (its line's order), by the project moved on to : the way back */
type Behind = { project: ProjectPageData; order: string[] | null };
const behinds = new Map<string, Behind>();
let returning: Behind | null = null;
/** The pictures going off to the right (`unchain`) : stacked the other way round */
let rightward = false;

/** Sets out to `target` : the line glides to it, which wears the white frame alone ; the count folds */
const setOut = (target: number) => {
	headingTo = null;
	held.value = shown.value;
	$seamless.set('continue');
	remember(shown.value);
	laid = false;
	stopGliding();
	scrub = false;
	drag = null;
	aim = target;
	framed = target;
	framing.forEach((frame, index) =>
		gsap.to(
			frame,
			index === target
				? { amount: 1, duration: 0.7, ease: 'power3.out', overwrite: true }
				: { amount: 0, duration: 0.42, ease: 'power3.in', overwrite: true }
		)
	);
	countRef.value?.fold();
	moved = new Promise((resolve) => gsap.delayedCall(CHAIN, resolve));
	// (each where it will be once the line rests on `target` : its left edge, its width)
	const lefts = layout();
	entering = lefts.map((_, index) => entering[index] ?? { x: 0 });
	const shift = pixelsAt(target) - pixelsAt(position);
	return lefts.map((left, index) => [left - shift, items[index]?.offsetWidth ?? 0]);
};
/** How far the next project's name sinks under the bottom of its cover, out of sight (no fade) */
const sunk = (label: HTMLElement) => label.offsetHeight + 20;
/** Pushes the pictures but `target` past an edge of the screen (`away`, for each), the farthest first */
const pushAway = (target: number, away: (index: number) => number) => {
	const seen = Math.min(count.value - 2, 5);
	entering.forEach((offset, index) => {
		if (index === target) return;
		gsap.to(offset, {
			x: away(index),
			duration: CHAIN - 0.2,
			delay: (seen - Math.min(Math.abs(target - index) - 1, seen)) * 0.04,
			ease: 'power2.inOut',
			overwrite: true
		});
	});
};

/**
 * To the next project, without leaving the page : its cover, at the end of the line, comes to the middle in the white
 * frame ; the pictures before it slide off to the left, the farthest first ; the label says the next project
 */
const chain = () => {
	if (chaining || unchaining || !next) return;
	chaining = true;
	behinds.set(next.href, { project, order: order.value });
	const target = count.value - 1;
	const rests = setOut(target);
	const label = items[target]?.querySelector<HTMLElement>('.project-stage-next-label');
	if (label) gsap.to(label, { y: sunk(label), duration: 0.45, ease: 'power2.in' });
	pushAway(target, (index) => Math.min(0, -(rests[index][0] + rests[index][1]) - 60));
	labelled.value = next;
};
/**
 * Back to the project moved on from : this one's cover, first in its line, comes to the middle in the white frame ; the
 * pictures after it slide off to the right, the farthest first ; the label says the project gone back to
 */
const unchain = () => {
	const behind = behinds.get(project.href);
	if (chaining || unchaining || !behind) return;
	unchaining = true;
	returning = behind;
	rightward = true;
	const rests = setOut(0);
	pushAway(0, (index) => Math.max(0, innerWidth - rests[index][0] + 60));
	labelled.value = behind.project;
};
const onNextClick = (event: MouseEvent) => {
	if (dragged || !laid) {
		dragged = false;
		event.preventDefault();
		return;
	}
	if (!reducedMotion()) chain();
};

/**
 * The new project is there (its data, the page staying), the line on `at` : the picture there is the cover already in
 * the middle, in its frame (the next project's, moved on to ; the one gone back to, at the end of its line) ; the others
 * close in from beyond the edge on their side, the nearest first ; the count unfolds
 */
const land = (at: number) => {
	gsap.killTweensOf(framing);
	gsap.killTweensOf(entering);
	rightward = false;
	const carried = framing[framed]?.amount ?? 1;
	// (where the cover is, its glide maybe not over yet : it carries on from there, never snapped to the middle)
	const cover = items[at];
	const was = cover ? new DOMMatrixReadOnly(getComputedStyle(cover).transform).m41 : null;
	position = aim = at;
	speed = 0;
	current.value = at;
	framed = at;
	leans.clear();
	framing = Array.from({ length: count.value }, (_, index) => ({ amount: index === at ? carried : 0 }));
	if (carried < 1) gsap.to(framing[at], { amount: 1, duration: 0.5, ease: 'power3.out' });
	entering = [];
	const lefts = layout();
	const right = (index: number) => lefts[index] + (items[index]?.offsetWidth ?? 0);
	const after = at + 1 < lefts.length ? Math.max(0, innerWidth - lefts[at + 1]) + 80 : 0;
	const before = at > 0 ? Math.max(0, right(at - 1)) + 80 : 0;
	entering = lefts.map((_, index) => ({
		x: index > at ? after + (index - at - 1) * 70 : index < at ? -(before + (at - 1 - index) * 70) : 0
	}));
	if (was !== null && Math.abs(was - lefts[at]) > 0.5) {
		entering[at].x = was - lefts[at];
		gsap.to(entering[at], { x: 0, duration: 0.5, ease: 'power3.out' });
	}
	layout();
	closingIn.forEach((tween) => tween.kill());
	closingIn = [];
	if (at + 1 < entering.length) closeIn(entering.slice(at + 1), at + 1);
	if (at > 0) closeIn(entering.slice(0, at).reverse(), Math.max(0, at - 3));
	const label = items[at]?.querySelector<HTMLElement>('.project-stage-next-label');
	if (label)
		gsap.fromTo(
			label,
			{ y: sunk(label) },
			{ y: 0, duration: 0.7, delay: 0.5, ease: 'power3.out', clearProps: 'transform' }
		);
	held.value = null;
	countRef.value?.measure();
	void countRef.value?.unfold();
	gsap.delayedCall(0.55, () => (laid = true));
	playVideos();
};

/** All of it comes in anew, whatever was on its way */
const comeAgain = () => {
	gone = false;
	gsap.killTweensOf(entering);
	gsap.killTweensOf(framing);
	departing.value = false;
	gsap.killTweensOf(tilts);
	gsap.set(tilts, { clearProps: 'transform' });
	leans.clear();
	items.forEach((item) => item.removeAttribute('data-flown'));
	position = aim = 0;
	speed = 0;
	entrance?.kill();
	cards.forEach((card) => card.kill());
	held.value = null;
	enter('plain');
};
/**
 * Left for another page, then asked for again before that one had come : the page is the same, kept as it is
 * (`transition:persist`), everything on it gone. It comes back
 */
const onPageBack = () => {
	if (!rootRef.value?.isConnected || !(gone || chaining || unchaining)) return;
	if (window.location.pathname.replace(/\/$/, '') !== project.href) return;
	chaining = unchaining = rightward = false;
	returning = null;
	labelled.value = project;
	cancelFlight();
	document.body.classList.remove('is-returning', 'is-flight-returning', 'is-flight-landing');
	comeAgain();
	$seamless.set(null);
};

// Another project's data, the page staying : moved on to it from the line, back to it, or any other way (the history)
watch(
	() => project.href,
	async (href, was) => {
		if (href === was) return;
		const chained = chaining;
		const back = unchaining ? returning : null;
		chaining = unchaining = rightward = false;
		returning = null;
		labelled.value = project;
		order.value = chained ? null : back ? back.order : ($garden.get().orders[href] ?? null);
		await nextTick();
		collect();
		if (chained) land(0);
		else if (back) land(count.value - 1);
		else {
			cancelFlight();
			document.body.classList.remove('is-flight-landing');
			comeAgain();
		}
		gone = false;
		$seamless.set(null);
	},
	{ flush: 'post' }
);

let stopWaiting: (() => void) | undefined;
if (typeof window !== 'undefined') {
	useEventListener('wheel', onWheel, { passive: false });
	useEventListener(rootRef, 'click', onSocialMargin);
	useEventListener(rootRef, 'click', onQuoteClick);
	useEventListener('pointermove', onPointerMove, { passive: true });
	useEventListener(['pointerup', 'pointercancel'], onPointerUp, { passive: true });
	useEventListener('keydown', onKey);
	useEventListener(document, 'click', onHomeClick, { capture: true });
	useEventListener('resize', onResize);
	// (heard before the garden does, whose lawn goes after the page)
	useEventListener(document, 'astro:before-preparation', onBeforePreparation, { capture: true });
	useEventListener(document, 'astro:page-load', onPageBack);
}

onMounted(async () => {
	metrics.value = stageMetrics();
	order.value = $garden.get().orders[project.href] ?? null;
	await nextTick();
	collect();
	// (a print of the home, or one laid on the pond)
	const landing = ['flight', 'shore'].includes($seamless.get() ?? '') && flying();
	// (one flying to another page, given up for this one : it has nowhere to land)
	if (!landing) cancelFlight();
	// (the site's first page : its first picture falls on the loader, the lawn bursts out at its impact)
	const first = !landing && !$global.get().isSiteLoaded && !$garden.get().opened;
	gardenOwner = ownerId;
	$garden.set({ ...$garden.get(), backdrop: true, lawnHeld: first && !reducedMotion() });
	gsap.ticker.add(tick);
	enter(landing ? 'flight' : first ? 'drop' : 'plain');
	countRef.value?.measure();
	ready.value = true;
	if (first) {
		stopWaiting = $garden.subscribe(({ opened }) => {
			if (!opened) return;
			entrance?.play();
			queueMicrotask(() => stopWaiting?.());
		});
	}
	if (landing) {
		// The print opened lands on the first picture (hidden until then : `is-flight-landing`), once its file is there
		const frame = frames[0];
		const image = frame?.querySelector('img');
		await Promise.race([
			image?.decode().catch(() => undefined),
			new Promise((resolve) => setTimeout(resolve, 2500))
		]);
		if (frame) await landFlight(frame, frameFractions(frame.offsetWidth, frame.offsetHeight));
		else cancelFlight();
	}
	document.body.classList.remove('is-flight-landing', 'is-seamless');
	$seamless.set(null);
	playVideos();
	// (sized again once its fonts are there)
	void document.fonts?.ready.then(() => rootRef.value && fitQuotes());
});

onBeforeUnmount(() => {
	watcher?.disconnect();
	gsap.ticker.remove(tick);
	entrance?.kill();
	cards.forEach((card) => card.kill());
	dealing.forEach((call) => call.kill());
	closingIn.forEach((tween) => tween.kill());
	stopWaiting?.();
	gsap.killTweensOf(framing);
	clearTimeout(settle);
	if (gardenOwner === ownerId) $garden.set({ ...$garden.get(), backdrop: false, lawnHeld: false });
	// (gone however it went : the lawn never kept blurred under the next page)
	if (lawnVeil.amount > 0) gsap.to(lawnVeil, { amount: 0, duration: 0.5, ease: 'sine.inOut', overwrite: true });
});
</script>

<template>
	<section
		ref="root"
		class="project-stage"
		:class="{ 'is-ready': ready, 'is-dragging': dragging, 'is-departing': departing }"
		:style="{ '--line-bottom': `${metrics.bottom}px`, '--line-top': `${metrics.centre - metrics.main / 2}px` }"
		:aria-label="project.title"
		@pointerdown="onPointerDown"
	>
		<div ref="veil" class="project-stage-veil" aria-hidden="true" />

		<ProjectStageBack
			ref="back"
			class="project-stage-card"
			:href="project.home"
			:files="project.pictures.filter(({ twin }) => !twin).map(({ file }) => file)"
		/>

		<ol class="project-stage-line">
			<li
				v-for="(entry, index) in line"
				:key="entry.key"
				class="project-stage-item"
				:class="{ 'is-current': index === current, 'is-next': entry.next }"
			>
				<div v-if="entry.quote" class="project-stage-tilt">
					<ProjectStageQuote :quote="entry.quote" />
				</div>
				<span v-else-if="entry.picture" class="project-stage-tilt">
					<span class="project-stage-sheet" aria-hidden="true" />
					<button
						type="button"
						class="project-stage-frame"
						:aria-label="entry.next ? undefined : `${pad(index + 1)} / ${pad(slides.length)}`"
						:aria-current="index === current ? 'true' : undefined"
						:tabindex="entry.next || index !== current ? -1 : undefined"
						@click="onItemClick(index)"
					>
						<img
							v-bind="sourcesOf(index)"
							:width="entry.picture.width"
							:height="entry.picture.height"
							:alt="entry.next ? '' : entry.picture.alt"
							:loading="index < 4 || entry.next ? 'eager' : 'lazy'"
							:fetchpriority="index === 0 ? 'high' : undefined"
							decoding="async"
							draggable="false"
						/>
						<video
							v-if="entry.picture.video && !entry.next"
							:class="{ 'is-twin': entry.picture.twin && index > 0 }"
							:src="entry.picture.video"
							muted
							loop
							playsinline
							preload="none"
						/>
					</button>
					<span
						v-for="network in socials(entry.picture.links)"
						:key="network.name"
						class="project-stage-social"
						:class="`is-${network.name}`"
						:inert="entry.next || index !== current"
					>
						<Button
							:to="network.href"
							target="_blank"
							theme="dot-dark"
							:text="networks[network.name]"
							:aria-label="`${$t('projectWatchOn')} ${networks[network.name]}`"
							draggable="false"
						/>
					</span>
					<a
						v-if="entry.next && next"
						class="project-stage-next"
						:href="next.href"
						:aria-label="`${$t('projectNext')} ${next.title}`"
						:data-cursor-label="$t('discoverProject')"
						draggable="false"
						@click="onNextClick"
					>
						<span class="project-stage-next-label">
							<span>{{ $t('projectNext') }}</span>
							<span class="project-stage-next-title">{{ next.title }}</span>
						</span>
					</a>
				</span>
			</li>
		</ol>

		<ProjectStageLabel ref="label" class="project-stage-card" :project="labelled" />
		<ProjectStageCount
			ref="count"
			class="project-stage-card"
			:shown="held ?? shown"
			:total="slides.length"
			@go="pick"
			@scrub="onScrub"
		/>
	</section>
</template>

<style scoped lang="scss">
.project-stage {
	--margin: max(20px, 6.67vw);

	position: relative;
	height: 100vh;

	// (clipped, never scrolled : a picture off screen taking the focus would slide the whole stage to it)
	overflow: clip;
	color: $ink;
	touch-action: none;
	cursor: grab;
	user-select: none;

	&.is-dragging {
		cursor: grabbing;
	}

	&:not(.is-ready) .project-stage-card {
		visibility: hidden;
	}
}

// The lawn under a veil, as through a lens : soft in a band behind the line, sharp above and below it
.project-stage-veil {
	--band:
		transparent calc(var(--line-top) - 170px), #000 calc(var(--line-top) - 20px),
		#000 calc(var(--line-bottom) - 20px), transparent calc(var(--line-bottom) + 150px);
	--veil: 0;

	position: fixed;
	inset: 0;
	background: rgb(247 245 241 / calc(16% * var(--veil)));
	mask-image: linear-gradient(180deg, var(--band));
}

.project-stage-line {
	position: absolute;
	inset: 0;
	padding: 0;
	margin: 0;
	list-style: none;
}

.project-stage-item {
	position: absolute;
	top: 0;
	left: 0;
	visibility: hidden;
	will-change: transform;

	.is-ready & {
		visibility: visible;
	}
}

.project-stage-tilt {
	position: absolute;
	inset: 0;
	display: block;
	transform-origin: 50% 55%;
}

// The white frame of a print, worn by the picture looked at (its size : `layout`)
.project-stage-sheet {
	position: absolute;
	inset: 0;
	visibility: hidden;
	background: $sheet;
	border-radius: 2px;
	box-shadow: 0 18px 40px -18px rgba($eerieBlack, 0.5);
}

.project-stage-frame {
	position: relative;
	display: block;
	width: 100%;
	height: 100%;
	padding: 0;
	margin: 0;
	overflow: hidden;
	cursor: inherit;
	background: rgba($ink, 0.06);
	border: 0;

	img,
	video {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
		pointer-events: none;
		object-fit: cover;
	}

	// (a film, over its poster : faded in once it plays, away onto it going home — `Garden`'s `FILM_FADE`)
	video {
		opacity: 0;
		transition: opacity 0.38s $sineInOut;

		&.is-playing {
			opacity: 1;
		}
	}

	// (its poster another of the pictures of the line : never shown twice, only its colours until the film is there ; the
	// film over it, it is whole again, unseen, for the way home)
	img {
		transition: filter 0s 0.4s;
	}

	&:has(video.is-twin:not(.is-known)) img {
		filter: blur(28px);
		scale: 1.15;
	}

	// (as much as it is bare : `--bare`, from `layout`)
	box-shadow: 0 24px 50px -28px #{'rgb(28 27 25 / calc(0.55 * var(--bare, 1)))'};
}

// The networks a film is on too : tags laid on its print as the service's is on the label, a little askew, TikTok on
// its top left corner, Instagram on the bottom right one of its chin ; they come once the print is the one looked at
.project-stage-social {
	position: absolute;
	z-index: 1;
	padding: 9px 12px;
	margin: -9px -12px;
	cursor: pointer;
	scale: 0;
	transition: scale 0.3s $power2In;

	&.is-tiktok {
		top: calc(var(--side, 0px) * -1);
		left: calc(var(--side, 0px) * -1);
		rotate: -3deg;
		translate: -18% -45%;
	}

	&.is-instagram {
		top: calc(100% + var(--chin, 0px));
		right: calc(var(--side, 0px) * -1);
		rotate: 2.5deg;
		translate: 18% -55%;
	}

	.is-current & {
		scale: 1;
		transition: scale 0.7s cubic-bezier(0.34, 1.56, 0.64, 1) 0.55s;
	}

	.is-current &.is-instagram {
		transition-delay: 0.68s;
	}
}

// The next project, at the end of the line : its cover as it is, its name over it
.project-stage-next {
	position: absolute;
	inset: 0;
	display: block;
	overflow: hidden;
	color: #fff;
	text-decoration: none;
}

.project-stage-next-label {
	position: absolute;
	right: 18px;
	bottom: 16px;
	left: 18px;
	display: flex;
	flex-direction: column;
	gap: 6px;

	> span:first-child {
		@include caps(10px);
	}
}

.project-stage-next-title {
	@include romie(400);

	font-size: clamp(22px, 2.2vw, 34px);
	font-style: italic;
	line-height: 1;
}
</style>

<style lang="scss">
body.is-flight-landing .project-stage-item:first-child > *,
body.is-flight-returning .project-stage-item[data-flown] > * {
	visibility: hidden;
}

// Leaving for the home, or with the lawn : its cards and its pictures go (`leave`), nothing is to be touched any more
body.is-returning .project-stage,
.project-stage.is-departing {
	pointer-events: none;
}
</style>
