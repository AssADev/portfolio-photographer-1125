import gsap from 'gsap';
import { type InjectionKey, type Ref, inject, onBeforeUnmount } from 'vue';

import { reducedMotion } from '#utils/device.ts';
import { clamp } from '#utils/math.ts';
import { type Spring, spring } from '#utils/spring.ts';

type Lean = { x: Spring; y: Spring; lift: Spring };
/** How far it leans : its turns at the edges (deg), how much it rises (scale), its depth (px) */
type Strength = { x: number; y: number; lift: number; depth: number };

export const createLean = (): Lean => ({
	x: { value: 0, velocity: 0 },
	y: { value: 0, velocity: 0 },
	lift: { value: 0, velocity: 0 }
});

/** As the home's prints lean toward the pointer (Hz, damping) */
const [FREQUENCY, DAMPING] = [1.4, 0.9];

/** Toward the pointer (`x`, `y` : -1 to 1 across it), or back to rest (null) : whether it is at rest */
export const leanToward = (lean: Lean, pointer: { x: number; y: number } | null, delta: number) => {
	spring(lean.x, pointer ? -pointer.y : 0, delta, FREQUENCY, DAMPING);
	spring(lean.y, pointer ? pointer.x : 0, delta, FREQUENCY, DAMPING);
	spring(lean.lift, pointer ? 1 : 0, delta, FREQUENCY, DAMPING);
	return !pointer && Math.abs(lean.x.value) + Math.abs(lean.y.value) + Math.abs(lean.lift.value) < 0.0005;
};

export const leanTransform = ({ x, y, lift }: Lean, strength: Strength) =>
	`perspective(${strength.depth}px) rotateX(${(x.value * strength.x).toFixed(3)}deg) rotateY(${(y.value * strength.y).toFixed(3)}deg) scale(${(1 + lift.value * strength.lift).toFixed(4)})`;

/** What is held by something that leans with it all (a peg) does not lean on its own */
export const LEANS_AS_ONE: InjectionKey<boolean> = Symbol('leansAsOne');

/** `element` leans toward the mouse over it (its `transform` : its turn and place stay in `rotate` and `translate`) */
export function useLean(element: Readonly<Ref<HTMLElement | null>>, strength: Strength) {
	const isHeld = inject(LEANS_AS_ONE, false);
	const lean = createLean();
	let pointer: { x: number; y: number } | null = null;
	let last = 0;
	const tick = () => {
		const now = performance.now();
		const delta = Math.min((now - (last || now)) / 1000, 1 / 20);
		last = now;
		const rest = leanToward(lean, pointer, delta);
		if (element.value) element.value.style.transform = rest ? '' : leanTransform(lean, strength);
		if (rest) stop();
	};
	const stop = () => {
		gsap.ticker.remove(tick);
		last = 0;
	};
	const onMove = (event: PointerEvent) => {
		if (isHeld || event.pointerType !== 'mouse' || !element.value) return;
		if (reducedMotion()) return;
		const rect = element.value.getBoundingClientRect();
		const across = (value: number) => clamp(value * 2 - 1, -1, 1);
		if (!pointer && !last) gsap.ticker.add(tick);
		pointer = {
			x: across((event.clientX - rect.left) / rect.width),
			y: across((event.clientY - rect.top) / rect.height)
		};
	};
	const onLeave = () => (pointer = null);
	onBeforeUnmount(stop);
	return { onMove, onLeave };
}

/** A little card of the page, hovered (Jardin, the count) : more turned than a picture, closer */
export const CARD_LEAN: Strength = { x: 9, y: 12, lift: 0.03, depth: 1100 };
