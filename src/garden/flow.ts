/**
 * `most` : frames the GPU may have before it at once. `stuck` : one of them this long at it (ms), it hangs ; `known` :
 * frames it must have done first (its first ones wait for their shaders, seconds on a slow PC). `beat` : how often it is
 * looked at (ms), `slept` : the most one look counts for (a computer woken : the time it slept is not the GPU's). `held` :
 * how long a place is kept for the scene whose turn it is (ms ; gone to sleep meanwhile, it never comes for it)
 */
const FLOW = { most: 4, stuck: 6000, known: 60, beat: 500, slept: 1000, held: 200 };

/**
 * The frames given to a GPU, and those it is done with. A browser that shows frames without waiting for them (Safari)
 * let them pile up, some forty of them, on a GPU that took five times too long over each : the whole system hung
 */
export class Flow {
	private readonly queue: Pick<GPUQueue, 'onSubmittedWorkDone'>;
	private waiting = 0;
	private done = 0;
	private waited = 0;
	private looked = 0;
	private timer: ReturnType<typeof setInterval> | undefined;
	private next: { scene: object; until: number } | null = null;
	/** Called once, when the GPU hangs */
	public readonly onStuck = new Set<() => void>();

	constructor(queue: Pick<GPUQueue, 'onSubmittedWorkDone'>) {
		this.queue = queue;
	}

	/** It has enough before it : this frame is not to be drawn */
	public get isFull() {
		return this.waiting >= FLOW.most;
	}

	/**
	 * This frame of `scene` is not to be drawn : it is full, or the place left is another's, turned away before it. (Two
	 * scenes at once : the first asked took every place, the pond stood still for seconds as it opened on the lawn)
	 */
	public turnsAway(scene: object) {
		const now = performance.now();
		if (this.next && now > this.next.until) this.next = null;
		const isNext = !this.next || this.next.scene === scene;
		if (this.isFull) {
			if (isNext) this.next = { scene, until: now + FLOW.held };
			return true;
		}
		if (!isNext) return true;
		this.next = null;
		return false;
	}

	/** `scene` stops drawing : its turn is the other's at once */
	public leave(scene: object) {
		if (this.next?.scene === scene) this.next = null;
	}

	/** A frame just given to it */
	public sent() {
		this.waiting++;
		if (this.timer === undefined) {
			this.waited = 0;
			this.looked = performance.now();
			this.timer = setInterval(this.look, FLOW.beat);
		}
		this.queue.onSubmittedWorkDone().then(this.landed, this.landed);
	}

	private readonly landed = () => {
		this.waiting--;
		this.done++;
		this.waited = 0;
		if (!this.waiting) this.rest();
	};

	private readonly look = () => {
		const now = performance.now();
		// (a hidden tab : its frames may wait for as long as it is)
		if (!globalThis.document?.hidden) this.waited += Math.min(now - this.looked, FLOW.slept);
		this.looked = now;
		if (this.waited < FLOW.stuck || this.done < FLOW.known) return;
		this.rest();
		const told = [...this.onStuck];
		this.onStuck.clear();
		told.forEach((tell) => tell());
	};

	private rest() {
		clearInterval(this.timer);
		this.timer = undefined;
	}
}

const flows = new WeakMap<GPUDevice, Flow>();
/** The same for both scenes : they share their device */
export const flowOf = (device: GPUDevice) => {
	let flow = flows.get(device);
	if (!flow) flows.set(device, (flow = new Flow(device.queue)));
	return flow;
};
