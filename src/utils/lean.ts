import gsap from 'gsap';
import { onBeforeUnmount, type Ref } from 'vue';

/** A spring, as the home's prints lean toward the pointer (1.4 Hz, damped 0.9) */
export type Spring = { value: number; velocity: number };
export type Lean = { x: Spring; y: Spring; lift: Spring };
/** How far it leans : its turns at the edges (deg), how much it rises (scale), its depth (px) */
export type Strength = { x: number; y: number; lift: number; depth: number };

export const createLean = (): Lean => ({
	x: { value: 0, velocity: 0 },
	y: { value: 0, velocity: 0 },
	lift: { value: 0, velocity: 0 }
});

const OMEGA = Math.PI * 2 * 1.4;
export const spring = (state: Spring, target: number, delta: number) => {
	state.velocity += ((target - state.value) * OMEGA * OMEGA - state.velocity * 2 * 0.9 * OMEGA) * delta;
	state.value += state.velocity * delta;
};

/** Toward the pointer (`x`, `y` : -1 to 1 across it), or back to rest (null) : whether it is at rest */
export const leanToward = (lean: Lean, pointer: { x: number; y: number } | null, delta: number) => {
	spring(lean.x, pointer ? -pointer.y : 0, delta);
	spring(lean.y, pointer ? pointer.x : 0, delta);
	spring(lean.lift, pointer ? 1 : 0, delta);
	return !pointer && Math.abs(lean.x.value) + Math.abs(lean.y.value) + Math.abs(lean.lift.value) < 0.0005;
};

export const leanTransform = ({ x, y, lift }: Lean, strength: Strength) =>
	`perspective(${strength.depth}px) rotateX(${(x.value * strength.x).toFixed(3)}deg) rotateY(${(y.value * strength.y).toFixed(3)}deg) scale(${(1 + lift.value * strength.lift).toFixed(4)})`;

/** `element` leans toward the mouse over it (its `transform` : its turn and place stay in `rotate` and `translate`) */
export function useLean(element: Readonly<Ref<HTMLElement | null>>, strength: Strength) {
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
		if (event.pointerType !== 'mouse' || !element.value) return;
		const rect = element.value.getBoundingClientRect();
		const across = (value: number) => Math.min(Math.max(value * 2 - 1, -1), 1);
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
