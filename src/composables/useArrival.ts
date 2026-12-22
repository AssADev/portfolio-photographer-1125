import { onBeforeUnmount, onMounted, watch } from 'vue';

import { reducedMotion } from '#utils/device.ts';

/** A little before it is in sight : scrolled quickly, it is there when it is looked at */
const AHEAD = '0px 0px 6% 0px';

/**
 * They land one a frame, whichever scene they are of : each takes the page a few milliseconds (its lines told apart, its
 * photo decoded), several at once dropped frames as the page was scrolled
 */
const landing: (() => void)[] = [];
let isLanding = false;
const landNext = () => {
	const next = landing.shift();
	isLanding = !!next;
	if (!next) return;
	requestAnimationFrame(landNext);
	next();
};
const inTurn = (land: () => void) => {
	landing.push(land);
	if (!isLanding) landNext();
};

/** What can be made ready before it is in sight, a piece at a time while the page is idle */
const readying: (() => void)[] = [];
let isReadying = false;
/** The time left in an idle moment for one more (ms) */
const ROOM = 6;
const readyNext = (deadline?: IdleDeadline) => {
	do readying.shift()?.();
	while (readying.length && deadline && deadline.timeRemaining() > ROOM);
	isReadying = readying.length > 0;
	if (isReadying) whenIdle();
};
const whenIdle = () => {
	if (window.requestIdleCallback) window.requestIdleCallback(readyNext);
	else setTimeout(readyNext, 50);
};
const whileIdle = (make: () => void) => {
	readying.push(make);
	if (isReadying) return;
	isReadying = true;
	whenIdle();
};

/**
 * What comes in once it is in sight : each of `elements` the first time it enters the screen, as soon as `ready` (the
 * loader gone). It has `is-seen` as long as it is on screen. `prepare` : what of it can be made ready beforehand
 */
export function useArrival(
	elements: () => HTMLElement[],
	ready: () => boolean,
	land: (element: HTMLElement) => void,
	prepare?: (element: HTMLElement) => void
) {
	const seen = new Set<HTMLElement>();
	const landed = new Set<HTMLElement>();
	let observer: IntersectionObserver | undefined;

	const arrive = () => {
		if (!ready()) return;
		seen.forEach((element) => {
			if (landed.has(element)) return;
			landed.add(element);
			inTurn(() => element.isConnected && land(element));
		});
	};
	const makeReady = async () => {
		if (!prepare || !ready() || reducedMotion()) return;
		// (its lines are those of the site's own letters)
		await document.fonts.ready;
		elements().forEach((element) =>
			whileIdle(() => element.isConnected && !landed.has(element) && prepare(element))
		);
	};
	watch(ready, () => {
		arrive();
		void makeReady();
	});

	onMounted(() => {
		observer = new IntersectionObserver(
			(entries) => {
				entries.forEach(({ target, isIntersecting }) => {
					target.classList.toggle('is-seen', isIntersecting);
					if (isIntersecting) seen.add(target as HTMLElement);
					else seen.delete(target as HTMLElement);
				});
				arrive();
			},
			{ rootMargin: AHEAD }
		);
		elements().forEach((element) => observer!.observe(element));
		void makeReady();
	});
	onBeforeUnmount(() => observer?.disconnect());
}
