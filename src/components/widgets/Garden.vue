<script setup lang="ts">
import { useStore } from '@nanostores/vue';
import { type TransitionBeforePreparationEvent, navigate } from 'astro:transitions/client';
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { cancelFlight, flying, landFlightOn, rectPoints, reshape, startFlight, wearLook } from '#utils/flight.ts';
import { isHomeUrl, isOnLawn, isProjectUrl } from '#utils/homePath.ts';
import { onceHeadedFor } from '#utils/intent.ts';
import { frameFractions, stageLanding, stageSources } from '#utils/projectStage.ts';
import { onceQuiet } from '#utils/stillness.ts';
import { resized } from '#utils/storyblokImage.ts';

import { $garden, $gardenQuads, $lawnCircle } from '#stores/garden.ts';
import { $global } from '#stores/global.ts';
import { $pondWithdraws } from '#stores/pond.ts';
import { $seamless } from '#stores/transit.ts';

import type { Garden, GardenItem } from '../../garden/Garden';
import { PRINT, frameOf } from '../../garden/config';
import { awaitGPU, isLaboured, isShaken, isWithheld, probeGPU, recoverGPU, settleForWebGL } from '../../garden/gpu';
import { unitToQuad } from '../../garden/quad';
import { startSky } from '../../garden/sky';
import { cue } from '../../sound/cues';

/**
 * The garden's canvas : one for the whole visit, under the pages (it lives outside `#app`, so it survives the
 * navigations). It wakes up when a page gives it prints (the home : its lawn) or lies on its paper (a project : the
 * lawn is gone, the pointer draws a little of it as it moves), and sleeps, faded out, on the others. three.js is only
 * loaded the first time, and only where there is a GPU to draw by.
 */
startSky();
const garden = useStore($garden);
const canvas = ref<HTMLCanvasElement | null>(null);
/** Another canvas each time : one drawn on by WebGPU, or whose GPU was lost, can't be drawn on by WebGL */
const canvasKey = ref(0);
const instance = shallowRef<Garden | null>(null);
const visible = ref(false);
let creating: Promise<Garden | null> | null = null;
let sleepTimeout: ReturnType<typeof setTimeout> | undefined;
/** How many times the garden has waited for the next page's scene, left on a seamless way (none : it is not waiting) */
let waits = 0;
/** (as long as a page takes to give its scene, at most : 15 × 200 ms) */
const MAX_WAITS = 15;
/** The pond's page : as long as its pond takes to start (the lawn stays meanwhile, withdrawing only as it opens) */
const MAX_POND_WAITS = 100;
/** The prints the garden shows now */
let shownItems: GardenItem[] | null = null;
/** Its lawn was kept under a page, its prints sent off (`backdrop`) : coming back, they only fall on it again */
let backdropped = false;
/** The lawn of the home stays under the next page (its print flew to a project laid over it) */
let lawnKept = false;
/** The project whose picture flies back to its print, back on the home (its address) */
let returning: string | null = null;
/**
 * The prints as last laid on the lawn (their pictures : `covered`), kept under the pages laid over it : the way back
 * from any project, opened from here or reached from another, heads for its print at once
 */
let laid: GardenItem[] = [];

/** The prints, each with the picture last looked at on its project's page instead of its cover, if another */
const covered = (items: GardenItem[]) => {
	const { covers } = $garden.get();
	return items.map((item) => (covers[item.href] ? { ...item, ...covers[item.href] } : item));
};

const create = (ahead = false): Promise<Garden | null> =>
	(creating ??= (async () => {
		if (!canvas.value) {
			creating = null;
			return null;
		}
		$garden.setKey('status', 'loading');
		// The GPU first, without three : without it, three is never downloaded
		const gpu = await probeGPU();
		if (!gpu.ok) {
			console.info('[Garden] No GPU here :', gpu.reason);
			$garden.setKey('status', 'unsupported');
			if (isWithheld(gpu)) void awaitGPU().then(({ ok }) => ok && startAnew());
			return null;
		}
		try {
			const { Garden } = await import('../../garden/Garden');
			if (!canvas.value) {
				creating = null;
				return null;
			}
			const created = await Garden.create(canvas.value, gpu.device, {
				season: $garden.get().season,
				front: covered($garden.get().items ?? [])[0],
				gpu,
				reducedMotion: reducedMotion(),
				ahead,
				onMade: (made) => $garden.setKey('made', made),
				onFrame: (quads) => {
					$gardenQuads.set(quads);
					// (the pond opening or closing on the lawn's round : the same, frame by frame)
					const seamless = $seamless.get();
					if (seamless === 'pond' || $pondWithdraws.get())
						$lawnCircle.set(instance.value?.lawnCircle() ?? null);
				},
				onHover: (index) => $garden.setKey('hovered', index),
				onGrown: (grown) => $garden.setKey('grown', grown),
				onRooted: (rooted) => $garden.setKey('rooted', rooted),
				onLost: () => void comeBack()
			});
			created.setDusk($garden.get().dusk, false);
			created.setWritings($garden.get().writings);
			instance.value = created;
			if (import.meta.env.DEV) (window as Window & { garden?: Garden }).garden = created;
			$garden.setKey('status', 'ready');
			return created;
		} catch (error) {
			console.error('[Garden] It could not start', error);
			if (gpu.device) {
				settleForWebGL();
				canvasKey.value++;
				await nextTick();
				creating = null;
				return create(ahead);
			}
			$garden.setKey('status', 'unsupported');
			return null;
		}
	})());

/** Under the loader : its first photo, all of it made, its pace found (`rehearse`) */
const prime = async (created: Garden) => {
	await Promise.all([created.preload(), garden.value.opened || created.rehearse()]);
};

/**
 * Arrived by the pond : made once it has opened, while nothing happens. A project or the home opened from there then
 * finds its lawn at once (made only then, it came seconds after the page)
 */
const POND_OPENS = 5000;
let warming: ReturnType<typeof setTimeout> | undefined;
const warmUp = () => {
	clearTimeout(warming);
	// (a GPU lost here : one scene at a time)
	if (creating || isShaken()) return;
	const make = () => $garden.get().pond && !creating && void create(true);
	unheed?.();
	// (a machine that laboured over the pond : only once a link to it is about to be followed)
	if (isLaboured()) unheed = onceHeadedFor(isOnLawn, make);
	else warming = setTimeout(() => onceQuiet(make), POND_OPENS);
};
let unheed: (() => void) | null = null;

/** The GPU lost (the system restarted it) : the garden is made again on another device, its scene set as a first time */
const comeBack = async () => {
	const lost = instance.value;
	canvasKey.value++;
	instance.value = null;
	creating = null;
	visible.value = false;
	shownItems = null;
	backdropped = lawnKept = false;
	returning = null;
	cancelFlight();
	document.body.classList.remove('is-returning', 'is-flight-returning', 'is-flight-landing');
	$gardenQuads.set([]);
	$garden.setKey('grown', false);
	$garden.setKey('rooted', false);
	$garden.setKey('status', 'loading');
	try {
		lost?.dispose();
	} catch {
		// (its GPU is gone : nothing left to free there)
	}
	let gpu = await recoverGPU();
	if (!gpu.ok) {
		$garden.setKey('status', 'unsupported');
		gpu = await awaitGPU();
		if (!gpu.ok) return;
	}
	startAnew();
};
/** Its GPU given back : made again, if a page wants it */
const startAnew = () => {
	creating = null;
	$garden.setKey('status', 'idle');
	void onScene();
};

// A page gives its prints, or lies over its lawn : the garden wakes up ; neither : it fades out, then sleeps
const onScene = async () => {
	clearTimeout(sleepTimeout);
	const wanted = () => {
		const { items, backdrop } = $garden.get();
		if (items?.length) return 'lawn' as const;
		return backdrop ? ('backdrop' as const) : null;
	};
	if (!wanted()) {
		// (left on a seamless way : the next page is coming with its own scene, however long it takes to start)
		if ($seamless.get() && waits < ($seamless.get() === 'pond' ? MAX_POND_WAITS : MAX_WAITS)) {
			waits++;
			sleepTimeout = setTimeout(onScene, 200);
			return;
		}
		waits = 0;
		visible.value = false;
		shownItems = null;
		backdropped = false;
		$garden.setKey('visible', false);
		$gardenQuads.set([]);
		sleepTimeout = setTimeout(() => instance.value?.stop(), 900);
		return;
	}
	waits = 0;
	const created = await create();
	const scene = wanted();
	if (!created || !scene) return;
	const { items } = $garden.get();

	// The page of a project, over the lawn : the lawn stays as it is, its prints gone
	if (scene === 'backdrop') {
		// (the page coming in over it, its pictures and cards : the lawn at half pace meanwhile)
		created.ease(1800);
		$gardenQuads.set([]);
		$garden.setKey('visible', false);
		shownItems = null;
		const already = backdropped;
		const kept = lawnKept;
		backdropped = true;
		lawnKept = false;
		if (visible.value && (kept || already)) {
			created.start();
			if (garden.value.opened && !garden.value.lawnHeld) created.restore();
			return;
		}
		created.setItems((laid = []));
		created.resize();
		created.bare(false);
		created.start();
		visible.value = true;
		if (!garden.value.opened) {
			// (the page come to first : its lawn made ready under the loader, spreading once that opens)
			await created.rehearse();
			$garden.setKey('primed', true);
		} else if (!garden.value.lawnHeld) created.bare(true);
		return;
	}

	if (items === shownItems) return;
	if ($seamless.get() === 'lawn') {
		$seamless.set(null);
		if (visible.value && sameItems(items!, shownItems)) {
			shownItems = items;
			created.restore();
			$garden.setKey('visible', true);
			return;
		}
	}
	if ($seamless.get() === 'meadow') {
		$seamless.set(null);
		if (visible.value && garden.value.meadow) {
			if (!sameItems(items!, shownItems)) created.setItems((laid = covered(items!)));
			shownItems = items;
			created.setProgress(garden.value.progress);
			created.meadow();
			$garden.setKey('visible', true);
			return;
		}
	}
	// Back from the pond : the lawn spreads from the middle as the pond withdraws there, its prints falling after
	if ($seamless.get() === 'shore') {
		shownItems = items;
		backdropped = false;
		created.setItems((laid = covered(items!)));
		created.setProgress(garden.value.progress, true);
		created.resize();
		created.start();
		created.emerge();
		visible.value = true;
		$garden.setKey('visible', true);
		if (!garden.value.primed) $garden.setKey('primed', true);
		return;
	}
	shownItems = items;
	// From one path to another : the lawn is there, where it was ; their prints fall on it
	if ($seamless.get() === 'stroll') {
		$seamless.set(null);
		if (visible.value) {
			backdropped = false;
			created.start();
			created.rejoin((laid = covered(items!)), garden.value.progress);
			created.restore();
			created.gather(0.1);
			$garden.setKey('visible', true);
			return;
		}
	}
	if ($seamless.get() === 'home') {
		$seamless.set(null);
		document.body.classList.remove('is-returning');
	}
	// (`lawnKept` : back before the project had come, its lawn never left)
	if (backdropped || lawnKept) {
		backdropped = lawnKept = false;
		if (visible.value) {
			const shown = (laid = covered(items!));
			created.start();
			created.rejoin(shown, garden.value.progress);
			created.restore();
			const index = returning ? items!.findIndex((item) => item.href === returning) : -1;
			returning = null;
			if (index >= 0 && flying()) {
				// Its print lies in its place already, unseen, its note and pictures sliding out from behind it, the prints
				// around coming in : the picture of the page is drawn onto it, in its frame, and gives way to it at once
				created.settle(index);
				const frame = photoOf(shown[index], index)?.frame;
				const target = () => photoOf(shown[index], index)?.points ?? null;
				// (its project's page come to first : what its print looks like is only known now)
				wearLook(() => created.printLook(index, true));
				void landFlightOn(target, frame, created.ready(index), true).then(() => {
					created.reveal(index);
					document.body.classList.remove('is-flight-returning');
				});
			} else {
				cancelFlight();
				document.body.classList.remove('is-flight-returning');
				created.gather(0.25);
			}
			$garden.setKey('visible', true);
			return;
		}
	}
	// (its lawn grown anew : no picture of another way lands here)
	cancelFlight();
	document.body.classList.remove('is-flight-returning', 'is-flight-landing');
	created.setItems((laid = covered(items!)));
	created.setProgress(garden.value.progress, true);
	created.resize();
	if (garden.value.meadow) {
		// (under the loader, no lawn yet : the round grows as it opens)
		created.meadow(garden.value.opened);
		created.start();
		visible.value = true;
		$garden.setKey('visible', true);
		if (!garden.value.primed) {
			await prime(created);
			$garden.setKey('primed', true);
		}
		return;
	}
	if (!garden.value.opened) $garden.setKey('landing', created.landing());
	created.start();
	visible.value = true;
	$garden.setKey('visible', true);
	if (!garden.value.primed) {
		await prime(created);
		$garden.setKey('primed', true);
	}
	// (opened meanwhile, or left for another page : its prints are not called in again)
	if (garden.value.opened && !created.isOpen && shownItems === items && !$seamless.get()) created.open(0.5);
};

watch(
	() => garden.value.progress,
	(progress) => instance.value?.setProgress(progress)
);
watch(visible, (shown) => $garden.setKey('covering', shown));
watch(
	() => garden.value.writings,
	(writings) => instance.value?.setWritings(writings)
);
// The pond is there, under its round : the lawn withdraws from the middle as it opens, then sleeps
watch(
	() => garden.value.pond,
	(pond) => {
		const created = instance.value;
		if (pond) warmUp();
		if (!pond || $seamless.get() !== 'pond' || !created) return;
		void created.leave(null, true).then(() => {
			if ($seamless.get() === 'pond') $seamless.set(null);
			$lawnCircle.set(null);
			void onScene();
		});
	}
);
// (a page coming with its prints shows them plain until it wakes up : with the garden there, not for a moment)
watch(
	() => garden.value.status === 'ready',
	(ready) => document.body.classList.toggle('has-garden', ready)
);
// (it cannot run : the home's plain list shows its pictures after all)
watch(
	() => garden.value.status === 'unsupported',
	(unsupported) => unsupported && document.documentElement.classList.remove('expects-garden')
);
watch(
	() => garden.value.season,
	(season) => instance.value?.setSeason(season)
);
watch(
	() => garden.value.dusk,
	(dusk) => instance.value?.setDusk(dusk)
);
watch(
	() => garden.value.sliding,
	(sliding) => instance.value?.freeze(sliding)
);
watch(
	() => [garden.value.opened, garden.value.lawnHeld] as const,
	([opened, held], [wasOpened, wasHeld]) => {
		// (a new array each time the store changes : only a change of either counts)
		if (opened === wasOpened && held === wasHeld) return;
		if (opened && !wasOpened && garden.value.items?.length && !garden.value.meadow) instance.value?.open(0.1);
		else if (opened && !wasOpened && garden.value.meadow) instance.value?.growMeadow(0.15);
		else if (opened && !held && garden.value.backdrop && backdropped) instance.value?.bare(true);
	}
);
watch(
	() => garden.value.meadow,
	(meadow, was) => {
		if (was && !meadow && garden.value.items?.length) instance.value?.fall();
	}
);

/** The same prints (the same projects, in the same order) */
const sameItems = (items: GardenItem[], others: GardenItem[] | null) =>
	!!others && items.length === others.length && items.every((item, index) => item.id === others[index].id);

/** The menu or the contact open : the lawn does not answer (no hover, no sowing, no print taken) until it closes */
const global = useStore($global);
const panelOpen = () => global.value.isMenuToggled || global.value.isContactToggled;

const onPointerMove = (event: PointerEvent) => {
	if (event.pointerType === 'touch' || panelOpen()) return;
	if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 6) dragged = true;
	instance.value?.setPointer(event.clientX, event.clientY);
};
const INTERACTIVE = 'a, button, input, textarea, select, [role="dialog"]';
/** The papers laid over a project's lawn : pressed, nothing under them is */
const PAPERS = '.project-stage-tilt, .project-stage-label, .project-stage-count';
/** Where it was last pressed, on any page : a click let go farther off was a drag */
let from = { x: 0, y: 0 };
/** The pointer held down on the lawn (it sows flowers as it moves) : where it was pressed, whether it has moved since */
let pressed: { x: number; y: number } | null = null;
let dragged = false;
const onPointerDown = (event: PointerEvent) => {
	onPointerMove(event);
	dragged = false;
	from = { x: event.clientX, y: event.clientY };
	if (
		event.pointerType === 'touch' ||
		panelOpen() ||
		event.button !== 0 ||
		!visible.value ||
		!garden.value.items?.length ||
		(event.target as HTMLElement).closest(INTERACTIVE)
	)
		return;
	pressed = { x: event.clientX, y: event.clientY };
	instance.value?.setSowing(true);
};
const onPointerUp = () => {
	if (pressed) instance.value?.setSowing(false);
	pressed = null;
};
// (as it opens : the print under the pointer lies down again, a sowing stops)
watch(panelOpen, (open) => {
	if (!open) return;
	if (pressed) instance.value?.setSowing(false);
	pressed = null;
	instance.value?.setPointer(0, 0, false);
	$garden.setKey('hovered', null);
});
const onSelectStart = (event: Event) => pressed && event.preventDefault();
const onPointerLeave = () => instance.value?.setPointer(0, 0, false);
/** Pressed while the menu or the contact was open : the click that closes it (on its veil) takes no print with it */
let pressedOpen = false;
const onPressCapture = () => (pressedOpen = panelOpen());
const onClick = (event: MouseEvent) => {
	if (pressedOpen) {
		pressedOpen = false;
		return;
	}
	if (dragged) {
		dragged = false;
		return;
	}
	if (panelOpen() || !visible.value || (event.target as HTMLElement).closest(INTERACTIVE)) return;
	// (the 404's round of lawn : no print on it, someone perhaps)
	if (garden.value.meadow) return void instance.value?.click(event.clientX, event.clientY);
	// (a project's own lawn, no print of the home on it : a rabbit, a hedgehog, perhaps)
	if (!garden.value.items?.length) {
		const still = Math.hypot(event.clientX - from.x, event.clientY - from.y) <= 6;
		if (garden.value.backdrop && still && !(event.target as HTMLElement).closest(PAPERS))
			instance.value?.click(event.clientX, event.clientY);
		return;
	}
	const index = instance.value?.click(event.clientX, event.clientY) ?? null;
	const item = index === null ? null : garden.value.items?.[index];
	cue(item ? 'link' : garden.value.season === 'winter' ? 'snow' : 'grass', event.clientX);
	// (an object, the mail : their own links, laid over them)
	if (item?.href.startsWith('/')) void navigate(item.href);
};
const onResize = () => {
	instance.value?.resize();
	if (instance.value && visible.value && garden.value.items?.length && !garden.value.opened)
		$garden.setKey('landing', instance.value.landing());
};

/** A print's photo within its sheet (`sheet` : its corners on screen), and its white frame (fractions of the photo) */
const photoIn = (sheet: [number, number][], landscape: boolean) => {
	const [width, height] = landscape ? PRINT.photoLandscape : PRINT.photoPortrait;
	const { border, chin } = frameOf(width, height);
	const whole = [width + border * 2, height + border + chin];
	const left = border / whole[0];
	const top = border / whole[1];
	const bottom = 1 - chin / whole[1];
	return {
		points: [
			unitToQuad(sheet, left, top),
			unitToQuad(sheet, 1 - left, top),
			unitToQuad(sheet, 1 - left, bottom),
			unitToQuad(sheet, left, bottom)
		],
		frame: [border / width, border / height, border / width, chin / height] as [number, number, number, number],
		aspect: width / height
	};
};
const landscapeOf = (width: number, height: number) => width > height * 1.05;
const photoOf = (item: GardenItem, index: number) => {
	const quad = $gardenQuads.get().find((candidate) => candidate.kind === 'print' && candidate.index === index);
	if (!quad) return null;
	// (its corners as the curled sheet holds them, rather than guessed within its flat outline)
	const photo = photoIn(quad.points, landscapeOf(item.width, item.height));
	return quad.photo ? { ...photo, points: quad.photo } : photo;
};

// Leaving the lawn : it withdraws to the edges before the next page comes in. For the page of one of its projects,
// the print's photo flies to it, and becomes its first picture
/** How long a film playing on the picture flown back takes to fade onto its poster (ms : `ProjectStage`'s) */
const FILM_FADE = 380;
/** The pages asked for so far : one given up for another, once loaded, has no say any more in what the lawn does */
let asked = 0;
/**
 * The lawn goes for the page loaded. To the page that does not exist, it does not withdraw : it draws in to the round in
 * the middle of the screen, where the 4 — 4 comes back. To the pond, it stays until the pond is there, then withdraws as
 * it opens (`watch` of `pond`). To a project whose print is not there, it stays, under it. To another path through the garden (`data-lawn`), it stays. All known once the page is there
 */
const goFor = async (created: Garden, event: TransitionBeforePreparationEvent, gone?: Promise<void>) => {
	if (!reducedMotion() && event.newDocument?.querySelector('.error-page')) {
		$seamless.set('meadow');
		$garden.setKey('progress', Math.round($garden.get().progress));
		await created.shrink();
	} else if (!reducedMotion() && event.newDocument?.querySelector('[data-pond]')) {
		$seamless.set('pond');
		created.scatter();
		// (its prints off the screen first : the pond opening under the one in the middle cut through it)
		await gone;
	} else if (!reducedMotion() && event.newDocument?.querySelector('.project-stage')) {
		$garden.setKey('backdrop', true);
		lawnKept = true;
		created.scatter();
		created.widen();
		await gone;
	} else if (!reducedMotion() && event.newDocument?.querySelector('[data-lawn]')) {
		$seamless.set('stroll');
		created.scatter();
		created.widen();
		await gone;
	} else await created.leave(null);
};

const onBeforePreparation = (event: TransitionBeforePreparationEvent) => {
	const way = ++asked;
	if ($seamless.get() === 'lawn') return;
	const toHome = isHomeUrl(event.to);
	// From a project over the lawn back to the home : its page fades away, and the picture looked at flies back,
	// in its white frame, onto its print (which takes it from then on), as the others fall on the lawn again
	if (instance.value && visible.value && $garden.get().backdrop && toHome && !reducedMotion()) {
		$seamless.set('home');
		returning = null;
		// (its project not even there yet : the picture flying to it is called off, the prints fall back)
		if (!document.querySelector('.project-stage')) {
			cancelFlight();
			document.body.classList.remove('is-flight-landing');
		}
		document.body.classList.add('is-returning');
		// (on the next project's cover, the last of its own pictures : the one its print shows from then on, not another
		// project's flying onto it)
		const current = document.querySelector<HTMLElement>('.project-stage-item.is-current');
		let item = current?.classList.contains('is-next')
			? (current.previousElementSibling as HTMLElement | null)
			: current;
		// (a client's words : the picture before them)
		while (item && !item.querySelector('.project-stage-frame'))
			item = item.previousElementSibling as HTMLElement | null;
		item?.setAttribute('data-flown', '');
		const frame = item?.querySelector<HTMLElement>('.project-stage-frame');
		const image = frame?.querySelector('img');
		// (a film playing on it fades away first onto its poster, the picture that flies)
		const film = frame?.querySelector<HTMLVideoElement>('video.is-playing');
		const garden = instance.value;
		const from = event.from.pathname.replace(/\/$/, '');
		const fly = () => {
			if (!frame || !image) return;
			const rect = frame.getBoundingClientRect();
			// (toward where its print will lie, the path resting on it ; another picture than the one taken, of another
			// shape : in its own shape)
			const index = laid.findIndex((item) => item.href === from);
			const sheet = garden.restingSheet(index);
			const landscape = landscapeOf(rect.width, rect.height);
			let print: { points: [number, number][]; frame: [number, number, number, number]; aspect: number } | null =
				null;
			if (sheet) {
				const lies = landscapeOf(laid[index].width, laid[index].height);
				const was = { ...photoIn(sheet.points, lies), points: sheet.photo };
				const shaped = photoIn(sheet.points, landscape);
				const points = lies === landscape ? was.points : (reshape(was.points, shaped.aspect) ?? was.points);
				print = { points, frame: shaped.frame, aspect: shaped.aspect };
			}
			// (it takes on the look of the print as it goes : where it gives way, they are the same. The page's own picture
			// goes once it shows over it : never a frame without either)
			void startFlight({
				src: image.currentSrc || image.src,
				points: rectPoints(rect),
				frame: frameFractions(rect.width, rect.height),
				toward: print?.points ?? rect,
				frameGoal: print?.frame,
				keepFrame: true,
				look: { from: null, to: garden.printLook(index, true) },
				aspect: rect.width / rect.height,
				aspectGoal: print?.aspect
			}).then(() => flying() && document.body.classList.add('is-flight-returning'));
		};
		if (frame && image) {
			returning = from;
			if (film) {
				film.classList.remove('is-playing');
				setTimeout(fly, FILM_FADE);
			} else fly();
		}
		const load = event.loader;
		event.loader = async () => {
			// (as long as the project's page takes to go : `ProjectStage`'s `leave`)
			await Promise.all([new Promise((resolve) => setTimeout(resolve, 600)), load()]);
		};
		return;
	}
	if ($seamless.get() === 'meadow' || $seamless.get() === 'stroll') $seamless.set(null);
	if ($seamless.get() === 'home') {
		// (gone elsewhere before the home came : the picture flying back to it has no print to land on)
		cancelFlight();
		returning = null;
		document.body.classList.remove('is-returning', 'is-flight-returning');
		$seamless.set(null);
	}
	if ($seamless.get() === 'flight') {
		cancelFlight();
		document.body.classList.remove('is-flight-landing');
		$seamless.set(null);
	}
	const created = instance.value;
	// From a project to another page than the home : its page has gone by itself first (`ProjectStage`, heard before),
	// then the lawn goes as from the home
	if (created && visible.value && $garden.get().backdrop && !toHome && !isProjectUrl(event.to)) {
		const load = event.loader;
		event.loader = async () => {
			await load();
			if (way === asked) await goFor(created, event);
		};
		return;
	}
	const items = $garden.get().items;
	if (!created || !visible.value || !items?.length) return;
	const index = isProjectUrl(event.to)
		? items.findIndex((item) => item.href === event.to.pathname.replace(/\/$/, ''))
		: -1;
	const shown = index < 0 ? null : covered(items)[index];
	const photo = !shown || reducedMotion() ? null : photoOf(shown, index);
	let flown: Promise<void> | null = null;
	if (shown && photo) {
		$seamless.set('flight');
		document.body.classList.add('is-flight-landing');
		const toward = stageLanding(shown.width / shown.height);
		const sharp = stageSources((width) => resized(shown.image, width), shown.width / shown.height);
		// (its photo is here already, in the file its print was made of : asked for again, it came late on a phone's network,
		// its print long gone. It leaves the look of the print as it goes, for the picture's own)
		const file = created.photoFile(index);
		const own = file && URL.createObjectURL(file);
		flown = startFlight({
			src: own ?? sharp.src,
			sharp,
			points: photo.points,
			frame: photo.frame,
			aspect: photo.aspect,
			aspectGoal: shown.width / shown.height,
			toward,
			keepFrame: true,
			// (its note slides out from over it, then under it)
			under: () => [created.noteOver(index)],
			look: { from: created.printLook(index), to: null }
		}).finally(() => own && URL.revokeObjectURL(own));
		// (back from it, the home opens on that print, in the middle : not wherever the path was when it was clicked)
		$garden.setKey('progress', index);
	}
	const load = event.loader;
	// To a project's page : the lawn stays under it, only the prints go
	if (photo) {
		$garden.setKey('backdrop', true);
		lawnKept = true;
		// (its print goes once its picture shows over it, the frame after : never a frame without either)
		created.scatter(null, index);
		created.widen();
		void flown?.then(() => requestAnimationFrame(() => created.take(index)));
		event.loader = async () => {
			await Promise.all([new Promise((resolve) => setTimeout(resolve, 280)), load()]);
		};
		return;
	}
	if (!photo && !reducedMotion()) {
		const gone = created.seeOff();
		event.loader = async () => {
			await load();
			if (way === asked) await goFor(created, event, gone);
		};
		return;
	}
	event.loader = async () => {
		await Promise.all([created.leave(photo ? index : null), load()]);
	};
};

/** A page is there : what the one asked for before it was to do, had it come, is called off */
const onPageThere = () => {
	const url = new URL(location.href);
	if (!isHomeUrl(url)) document.body.classList.remove('is-returning', 'is-flight-returning');
	if (!isProjectUrl(url)) document.body.classList.remove('is-flight-landing');
	if (!isHomeUrl(url) && !isProjectUrl(url)) cancelFlight();
	// (the same project again, its page kept : its lawn, leaving for the other page, comes back)
	const { backdrop, opened, lawnHeld } = $garden.get();
	if (isProjectUrl(url) && backdrop && visible.value && opened && !lawnHeld) instance.value?.restore();
};

onMounted(() => {
	watch(
		() => [garden.value.items, garden.value.backdrop] as const,
		(now, was) => {
			if (was && now[0] === was[0] && now[1] === was[1]) return;
			void onScene();
		},
		{ immediate: true }
	);
	addEventListener('pointermove', onPointerMove, { passive: true });
	addEventListener('pointerdown', onPressCapture, { capture: true, passive: true });
	addEventListener('pointerdown', onPointerDown, { passive: true });
	document.addEventListener('selectstart', onSelectStart);
	addEventListener('pointerup', onPointerUp, { passive: true });
	addEventListener('pointercancel', onPointerUp, { passive: true });
	document.documentElement.addEventListener('pointerleave', onPointerLeave);
	addEventListener('click', onClick);
	addEventListener('resize', onResize);
	document.addEventListener('astro:before-preparation', onBeforePreparation);
	document.addEventListener('astro:page-load', onPageThere);
});

onBeforeUnmount(() => {
	removeEventListener('pointermove', onPointerMove);
	removeEventListener('pointerdown', onPressCapture, { capture: true });
	removeEventListener('pointerdown', onPointerDown);
	document.removeEventListener('selectstart', onSelectStart);
	removeEventListener('pointerup', onPointerUp);
	removeEventListener('pointercancel', onPointerUp);
	document.documentElement.removeEventListener('pointerleave', onPointerLeave);
	removeEventListener('click', onClick);
	removeEventListener('resize', onResize);
	document.removeEventListener('astro:before-preparation', onBeforePreparation);
	document.removeEventListener('astro:page-load', onPageThere);
	clearTimeout(warming);
	unheed?.();
	instance.value?.dispose();
});
</script>

<template>
	<canvas ref="canvas" :key="canvasKey" class="garden" :class="{ 'is-visible': visible }" aria-hidden="true" />
</template>

<style lang="scss" scoped>
.garden {
	@include scene-canvas;

	transition: opacity 0.8s $power2InOut;

	&.is-visible {
		opacity: 1;
	}
}
</style>
