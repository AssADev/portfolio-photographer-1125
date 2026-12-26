import { useStore } from '@nanostores/vue';
import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import gsap from 'gsap';
import { type Ref, computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { cancelFlight, cornersOnScreen, paperCorners, startFlight } from '#utils/flight.ts';
import { isProjectUrl } from '#utils/homePath.ts';
import { smoothstep } from '#utils/math.ts';
import { frameFractions, stageLanding, stageSources } from '#utils/projectStage.ts';
import { sheetsAside, sheetsUp } from '#utils/sheets.ts';
import { storyblokImage } from '#utils/storyblokImage.ts';
import { ROOM, drawTitleInk } from '#utils/titleInk.ts';

import { $garden, setProjectFirst } from '#stores/garden.ts';
import { $global } from '#stores/global.ts';
import { $pondStatus, $waterLanding, $waterRest, $waterTitle, type WaterTitle } from '#stores/pond.ts';
import { $seamless } from '#stores/transit.ts';
import type { PondProject } from '#storyblok/helpers/pondPrints.ts';

/** A title comes while its scene nears the top of the screen, goes as it leaves it (screen heights) */
const COMES = [0.42, 0.04];
const GOES = [0.12, 0.5];
/** One that scrolls with its page : where its middle is on screen as it comes up, then as it goes (screen heights) */
const SCROLLED_IN = [1.1, 0.86];
const SCROLLED_OFF = [0.1, -0.12];

/**
 * How long after a project is opened its lawn begins to spread (s) : under the photo coming to the middle, it shows past
 * its edges once it is there, however long the page takes to come
 */
const LAWN_AFTER = 0.4;
/** The paper of the prints laid on the water (`$card`) */
const CARD = [252, 251, 247];

type Scene = {
	top: number;
	height: number;
	title: WaterTitle | null;
	/** Scrolling with the page : what it is written in, how high that was on screen as it was drawn, where it lies on the page */
	within?: HTMLElement;
	from: number;
	place: number;
};

/** Its title drawn at once if it is this near the screen, else once the page is idle (screen heights) */
const NEAR = 1.2;
const whenIdle = (task: () => void) =>
	window.requestIdleCallback ? window.requestIdleCallback(task, { timeout: 600 }) : setTimeout(task, 60);

const isOnScreen = ({ left, top, right, bottom }: DOMRect) =>
	right > 0 && left < innerWidth && bottom > 0 && top < innerHeight;

/** A print's photo, and its white frame around it (fractions of the photo : left, top, right, bottom) */
const photoIn = (print: HTMLElement) => {
	const image = print.querySelector('img');
	if (!image) return null;
	const { offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height } = image;
	const side = left / width;
	const frame: [number, number, number, number] = [
		side,
		top / height,
		side,
		(print.offsetHeight - top - height) / height
	];
	return { image, frame, aspect: width / height };
};

/**
 * A page lying on the pond (`root`) : the titles of its scenes (`[data-scene]`, `[data-title]`) are written in the
 * water, at the middle of the screen, or, `data-scene="scrolls"`, going by with the page ; what lies on it
 * (`[data-sheet]`) goes off before the next page comes : up, the water running on to another page of the pond or the lawn
 * spreading over it, or aside, making way for the print opened (`prints`, those that lead to a project). `onBegin` : the
 * pond is there and the loader gone
 */
export function usePondPage(
	root: Readonly<Ref<HTMLElement | null>>,
	{ prints, onBegin, onLeave }: { prints: () => PondProject[]; onBegin?: () => void; onLeave?: () => void }
) {
	const pondStatus = useStore($pondStatus);
	/** No pond to run (or it was lost, its plain water under the page) : the page shows its titles itself */
	// (said once the page is mounted only : come from another page, it is known before the hydration, which leaves the
	// classes as the server wrote them)
	const mounted = ref(false);
	const dry = computed(() => mounted.value && (pondStatus.value === 'unsupported' || pondStatus.value === 'lost'));
	const plainWater = computed(() => mounted.value && pondStatus.value === 'lost');
	/** Nothing comes before the loader has gone, the pond opening */
	const ready = ref(false);

	const scenes = () => [...(root.value?.querySelectorAll<HTMLElement>('[data-scene]') ?? [])];

	/** Where each scene lies on the page and its title's words (px) */
	let stage: Scene[] = [];
	/** The first one comes up by itself, as the pond opens */
	const opening = { amount: 0 };
	/** The title there goes with the page's things (`depart`) */
	const staying = { amount: 1 };

	/** `drawn` : its words too (drawing them all as the page came in held it a frame or two) */
	const sceneOf = (scene: HTMLElement, drawn: (top: number, height: number) => boolean): Scene => {
		const heading = scene.querySelector<HTMLElement>('[data-title]');
		const within = heading?.parentElement;
		const { top, height } = scene.getBoundingClientRect();
		const scrolls = scene.dataset.scene === 'scrolls';
		const frame = within?.getBoundingClientRect();
		const middle =
			scrolls && frame
				? { x: frame.left + frame.width / 2, y: frame.top + frame.height / 2 }
				: { x: document.documentElement.clientWidth / 2, y: (frame?.height ?? innerHeight) / 2 };
		return {
			top: top + scrollY,
			height,
			title: heading && within && drawn(top, height) ? drawTitleInk(heading, within, middle) : null,
			within: scrolls && within ? within : undefined,
			from: frame?.top ?? 0,
			place: (frame?.top ?? 0) + scrollY
		};
	};

	let alive = true;
	let measured = 0;
	const measure = () => {
		if (!root.value) return;
		const all = scenes();
		const isNear = (top: number, height: number) =>
			top < innerHeight * NEAR && top + height > innerHeight * (1 - NEAR);
		stage = all.map((scene) => sceneOf(scene, isNear));
		write();
		rest();
		// (the others one at a time, between the page's frames)
		const now = ++measured;
		const left = all.map((_, index) => index).filter((index) => !stage[index].title);
		const drawNext = () => {
			const index = left.shift();
			if (index === undefined || now !== measured || !alive || !all[index].isConnected) return;
			stage[index] = sceneOf(all[index], () => true);
			write();
			rest();
			whenIdle(drawNext);
		};
		whenIdle(drawNext);
	};

	/** Its last title, if it stays there as the page ends : no plant is to stay over it */
	const rest = () => {
		const last = stage.at(-1);
		if (!last?.title || last.within) return;
		const room = ROOM * innerHeight;
		const { left, top, width, height } = last.title;
		$waterRest.set({
			left: left + room,
			top: top + room,
			width: width - room * 2,
			height: height - room * 2,
			scroll: last.top + last.height - innerHeight
		});
	};

	/** Where those that scroll with the page lie on it, told again (something opened, or closed, over them) */
	const locate = () =>
		stage.forEach((scene) => {
			if (scene.within) scene.place = scene.within.getBoundingClientRect().top + scrollY;
		});

	/** The title of the scene on screen, as far as it has come */
	const write = () => {
		// (a scene put there anew : its old heading, off the page, would read as lying at the top of the screen)
		if (root.value?.isConnected && stage.some(({ within }) => within && !within.isConnected)) return measure();
		const high = innerHeight;
		let title: WaterTitle | null = null;
		let amount = 0;
		stage.forEach((scene, index) => {
			if (scene.within && scene.title) {
				const { within, from } = scene;
				const drawnAt = scene.title.top;
				// (where it is now : told by the scroll, never measured on the page at each of its frames)
				const now = () => (within.isConnected ? drawnAt + scene.place - scrollY - from : null);
				const top = now();
				if (top === null) return;
				const middle = (top + scene.title.height / 2) / high;
				const come = index === 0 ? opening.amount : smoothstep(-SCROLLED_IN[0], -SCROLLED_IN[1], -middle);
				const gone = smoothstep(-SCROLLED_OFF[0], -SCROLLED_OFF[1], -middle);
				const here = come * (1 - gone) * staying.amount;
				if (here > amount || (!title && middle > SCROLLED_OFF[1] && middle < 2)) {
					title = { ...scene.title, top, now };
					amount = here;
				}
				return;
			}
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

	const unlisteners: (() => void)[] = [];

	/** The pond there and the loader gone : the first title comes up, the first things come in */
	const begin = () => {
		if (ready.value) return;
		ready.value = true;
		onBegin?.();
		gsap.to(opening, { amount: 1, duration: 2.4, delay: 0.5, ease: 'sine.inOut', onUpdate: write });
	};

	/** The title on screen comes apart in the water */
	const dissolve = () => gsap.to(staying, { amount: 0, duration: 0.9, ease: 'sine.inOut', onUpdate: write });

	let spreading: gsap.core.Tween | undefined;
	const spreadLawn = () => {
		spreading = gsap.delayedCall(LAWN_AFTER, () => $garden.setKey('backdrop', true));
	};

	const allPrints = (selector = '.pond-print') => [...(root.value?.querySelectorAll<HTMLElement>(selector) ?? [])];

	/** Whether `paper` is drawn over `print`, wherever both show (a few points of where their boxes meet) */
	const isOver = (paper: HTMLElement, print: HTMLElement) => {
		const [a, b] = [paper.getBoundingClientRect(), print.getBoundingClientRect()];
		const [left, right] = [Math.max(a.left, b.left, 0), Math.min(a.right, b.right, innerWidth)];
		const [top, bottom] = [Math.max(a.top, b.top, 0), Math.min(a.bottom, b.bottom, innerHeight)];
		if (left >= right || top >= bottom) return false;
		const shares = [0.1, 0.3, 0.5, 0.7, 0.9];
		return shares.some((x) =>
			shares.some((y) => {
				const stack = document.elementsFromPoint(left + (right - left) * x, top + (bottom - top) * y);
				const [above, below] = [paper, print].map((one) => stack.findIndex((element) => one.contains(element)));
				return above >= 0 && above < below;
			})
		);
	};

	/** What lies over `print` (other prints, notes, their tags) : the corners of each on screen, until it has left it */
	const lyingOver = (print: HTMLElement) => {
		// (a tag goes with its note : it doesn't always answer the mouse, which this test asks for)
		const over = allPrints('.pond-print, .pond-note, .pond-note-tag').filter(
			(paper) => paper !== print && isOver(paper.closest<HTMLElement>('.pond-note') ?? paper, print)
		);
		return () =>
			over.map((paper) =>
				paper.isConnected && isOnScreen(paper.getBoundingClientRect()) ? paperCorners(paper) : null
			);
	};

	/** The print that leads to a page, on screen : the one clicked, else (through the history) the one lying there */
	const printTo = (event: TransitionBeforePreparationEvent) => {
		const clicked = event.sourceElement?.closest<HTMLElement>('.pond-print');
		if (clicked) return clicked;
		const path = event.to.pathname.replace(/\/$/, '');
		return (
			allPrints('.pond-print[href]').find(
				(print) => print.getAttribute('href') === path && isOnScreen(print.getBoundingClientRect())
			) ?? null
		);
	};

	/**
	 * A print opened : it is lifted off the water, rings leaving from where it lay, and flies to the middle of the screen,
	 * where it becomes the first picture of its project (`ProjectStage`), in its white frame all the way. Returns its sheet
	 */
	const takeOff = (print: HTMLElement) => {
		const photo = photoIn(print);
		const sheet = print.closest<HTMLElement>('[data-sheet]');
		const cover = prints().find(
			({ href, file }) => href === print.getAttribute('href') && file === print.dataset.file
		);
		if (!photo || !sheet || !cover) return null;
		const { image, frame, aspect } = photo;
		const ratio = cover.width / cover.height;
		$seamless.set('shore');
		document.body.classList.add('is-flight-landing');
		// (its project opens on it, whichever of its pictures was looked at last there)
		const { file, width, height } = cover;
		const apart = cover.isApart && { order: [file], cover: { image: storyblokImage(file, 2560), width, height } };
		setProjectFirst(cover.href, apart || undefined);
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
		if (reducedMotion()) return;
		onLeave?.();
		const toProject = isProjectUrl(event.to);
		const print = toProject ? printTo(event) : null;
		if (toProject) spreadLawn();
		dissolve();
		const gone = toProject ? sheetsAside(root.value, print ? takeOff(print) : null) : sheetsUp(root.value);
		const load = event.loader;
		event.loader = async () => {
			await Promise.all([gone, load()]);
		};
	};

	onMounted(async () => {
		mounted.value = true;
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
			const moved = scenes().some(
				(scene, index) => Math.abs(scene.offsetHeight - (stage[index]?.height ?? 0)) > 1
			);
			if (moved) return measure();
			locate();
			write();
		});
		// (an answer opened : what is under it moves down)
		if (root.value) observer.observe(root.value);
		scenes().forEach((scene) => observer.observe(scene));
		unlisteners.push(() => observer.disconnect());

		const check = () => {
			const opened = $garden.get().pond || dry.value;
			if (opened && $global.get().isSiteLoaded) begin();
		};
		unlisteners.push($garden.listen(check), $pondStatus.listen(check), $global.listen(check));
		check();
	});

	onBeforeUnmount(() => {
		alive = false;
		clearTimeout(resizing);
		gsap.killTweensOf([opening, staying]);
		document.removeEventListener('astro:before-preparation', onLeaving, { capture: true });
		unlisteners.forEach((unlisten) => unlisten());
		removeEventListener('scroll', write);
		removeEventListener('resize', onResize);
		$waterTitle.set({ title: null, amount: 0 });
		$waterRest.set(null);
	});

	return { dry, plainWater, ready };
}
