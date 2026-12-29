import { MathUtils, TimestampQuery } from 'three/webgpu';

import { isHandheld } from '#utils/device.ts';

import type { Renderer } from './Renderer';
import { drawnBySoftware } from './gpu';
import { pacesHeld } from './paceHold';

/**
 * Its thresholds, as shares of a frame's time : frames `late` by that much, or `missed` of them in a second (a
 * frame shown later than the next one should : a jolt, even at fifty a second), the GPU's timings not showing it idle,
 * too slow ; frames `onPace` and under `busy` of it on the GPU, room to spare ; when too slow, drawn so it takes `eased`
 * of it. A GPU busy but the frames on time is left as it is : the frames are what is seen. A frame over
 * `hitch` (s) is a stall (a shader compiling, a tab coming back), not its pace ; a frame missed by more than `overrun`
 * frames, alone, too. After `retry` seconds with room to
 * spare, a level it was too slow at is tried again (it may have been slow for another reason : another tab, a stall) ;
 * after `retryUntimed`, when the frames alone tell (each try, a second of jolts). Held `steady` seconds, its level is
 * kept for the next time (`remembered`). At its least and still late by `strain` (under forty a second), it is drawn under it
 * after all (`STRAINED`) ; `crawl` : so late that a second of it is enough to tell ; `alike` : drawn smaller and as late
 * all the same, its pixels were not the reason : as fine as it was, and left so for `unmoved` seconds. A level only guessed under
 * the loader (`found`) is tried again after `doubted`. At thirty a second (`halved`), sixty are tried
 * again after `whole`, three times as long after each time they were too many. What was kept is trusted for `kept` (ms) : a phone too hot, or saving its battery, is not
 * so for good
 */
const PACE = {
	hitch: 0.1,
	busy: 0.85,
	eased: 0.6,
	spare: 0.45,
	late: 1.2,
	onPace: 1.06,
	retry: 30,
	missed: 4,
	retryUntimed: 45,
	steady: 8,
	overrun: 2.6,
	strain: 1.5,
	crawl: 3,
	alike: 0.95,
	unmoved: 120,
	doubted: 6,
	whole: 12,
	kept: 7_200_000
};

/**
 * How far under its least a scene is drawn where that is still too much : a little blurred, but it moves. On a screen of
 * one pixel per CSS px, most PCs', its least is its finest : there was nothing to give up, it crawled for good. Never on a
 * phone, held close, its pixels three to a CSS px : its prints were a smear. It draws thirty frames a second instead, as sharp
 */
const STRAINED = 0.6;

/**
 * The most images a second a scene draws, and at rest, left alone for `after` (ms). A powerful Mac drew as many as its
 * screen shows (120), untouched too : a tenth of its battery gone in ten minutes or so. Grass sways and water moves
 * slowly : thirty are as smooth to the eye
 */
const MOST = { moving: 60, resting: 30, after: 2500 };

const memoryOf = (name: string) => `pace4:${name}:${screen.width}×${screen.height}@${devicePixelRatio}`;

/**
 * What a scene's pace kept on this device, the last visit or page : the level it held steadily. It starts there, not
 * at a level it cannot keep (on an iPhone, the pond at ×2 : its first seconds stuttering), and refines from there
 */
export const remembered = (name: string): { level: number; strained: boolean } | null => {
	try {
		const kept = JSON.parse(localStorage.getItem(memoryOf(name)) ?? 'null') as {
			level?: number;
			strained?: boolean;
			at?: number;
		} | null;
		if (!kept || !Number.isFinite(kept.level) || Date.now() - (kept.at ?? 0) > PACE.kept) return null;
		return { level: kept.level!, strained: !!kept.strained };
	} catch {
		return null;
	}
};

/** What the pace sets : how finely a scene is drawn */
type PaceLevel = {
	/** Its level now (a pixel ratio, or the share of the finest it draws at) and the least and finest it may take */
	level(): number;
	least(): number;
	finest(): number;
	/** Drawn at this level from now on */
	set(level: number): void;
	/** At its least and still too slow : something else given up (`afford`, the share of its time it can keep) ; true if it could */
	shed?(afford: number): boolean;
	/** Room to spare : something given up taken back first ; true if there was */
	regain?(): boolean;
};

/**
 * Keeps a scene's frame rate (the garden's, the pond's) : drawn smaller in one step when the GPU is too busy (by its
 * own timings, or the frames coming late), finer again when there is room, never back to a level it was too slow at
 */
export class Pace {
	/** The screen's refresh interval (s), as the frames show it */
	public vsync = 1 / 60;
	/** The GPU's own time per frame (ms), where the device can tell it */
	public gpuTime: number | null = null;
	private frameTimes = 0;
	private frameCount = 0;
	/** Frames this second shown a refresh late or more */
	private missed = 0;
	private steadySeconds = 0;
	/** Frames past `hitch` one after the other */
	private hitches = 0;
	private slowSeconds = 0;
	private spareSeconds = 0;
	/** Made finer lately, from this level : on trial for a few seconds, back to it at once if the frames slow down */
	private raisedFrom: number | null = null;
	private trialSeconds = 0;
	/** The finest it was too slow at : not tried again for a while (`PACE.retry`) */
	private ceiling = Infinity;
	private calmSeconds = 0;
	private measuring = false;
	/** Its least was too much, now or the last time (`STRAINED`) */
	private strained = false;
	private readonly handheld = isHandheld();
	/** Its level was guessed before it was seen */
	private guessed = false;
	/** Drawn smaller for nothing : not again for so long (s) */
	private unmoved = 0;
	/** Seconds at thirty a second before sixty are tried again, those left ; and of that try */
	private halfWait = PACE.whole;
	private halfLeft = PACE.whole;
	private wholeTrial = 0;
	/** The GPU's timings shown wrong here (more than a frame's time, the frames on time) : the frames alone decide */
	private untimed = false;
	/** The last frame was one at rest */
	private rested = false;
	/** Before it was drawn smaller : its level, and how long its frames took (s) */
	private before: { level: number; average: number } | null = null;
	/** The device shows no more than thirty frames a second (saving its battery) : nothing it draws would change that */
	private capped = false;

	constructor(
		private readonly renderer: Renderer,
		private readonly scene: PaceLevel,
		/** Whether the GPU can be asked for its timings now */
		private readonly measurable: () => boolean = () => true,
		/** Its name, for what it keeps on this device from one time to the next (`remembered`) */
		private readonly name?: string
	) {
		this.strained = !!name && !!remembered(name)?.strained;
	}

	/** The least it may be drawn at, as a share of the scene's own */
	public get floor() {
		return this.strained ? this.lowest : 1;
	}

	/** The least that share may ever be */
	public get lowest() {
		return this.handheld || drawnBySoftware() ? 1 : STRAINED;
	}

	/** A phone its least was too much for : thirty frames a second, evenly */
	private get halved() {
		return this.strained && this.handheld;
	}

	/** Its level found before it was ever seen : not tried finer for a while, if it was brought down to it */
	public found(level: number, lowered: boolean) {
		if (!this.handheld) this.strained = level < this.scene.least() - 0.01;
		if (!lowered) return;
		this.ceiling = level;
		this.guessed = true;
	}

	private refreshedAt = 0;
	private stirredAt = 0;

	/** Something of it asked for, or touched : it leaves its rest at once */
	public stir() {
		this.stirredAt = performance.now();
	}

	/** Nobody has touched it for a while */
	public isLeft(now: number) {
		return now - this.stirredAt > MOST.after;
	}

	/** A frame to be drawn now, `elapsed` (s) after the last ; else it is let go by (`MOST`), a whole number of refreshes apart */
	public isDue(elapsed: number, resting: boolean) {
		// (a tenth more : the screen's pace is never known to the bit)
		const refreshes = Math.floor(1 / (resting || this.halved ? MOST.resting : MOST.moving) / this.vsync + 0.1);
		return elapsed > this.vsync * (refreshes - 0.5);
	}

	/** The screen refreshed (`now`, ms), a frame drawn or not : its own pace, as fast as it goes */
	public beat(now: number) {
		const interval = (now - this.refreshedAt) / 1000;
		this.refreshedAt = now;
		if (interval > 0.002) this.vsync = Math.min(this.vsync * 1.0005, Math.max(interval, 1 / 250));
	}

	/**
	 * A frame drawn, `elapsed` (s) after the last. (At rest its pace is its own choice, up to the first one after it : they say
	 * nothing of its frame rate. That one, taken for a late one at every touch, never let a phone be drawn finer again)
	 */
	public frame(elapsed: number, resting: boolean) {
		const chosen = resting || this.rested;
		this.rested = resting;
		if (chosen) return;
		if (pacesHeld()) {
			this.frameTimes = this.frameCount = this.missed = this.hitches = 0;
			this.slowSeconds = this.spareSeconds = this.steadySeconds = 0;
			return;
		}
		// (a lone stall is let go of ; one after the other, they are its pace : at a few frames a second, every frame is one)
		if (elapsed > PACE.hitch) {
			if (++this.hitches < 3) return;
		} else this.hitches = 0;
		this.frameTimes += elapsed;
		this.frameCount++;
		// (a refresh or so late : the GPU over its frame, what a smaller frame helps. Later still, alone, it is a stall —
		// a photo sent to the GPU, a page laid out : drawn smaller, it would come as late, only blurred)
		const frame = this.aim;
		if (elapsed > frame * 1.5 && elapsed < frame * PACE.overrun) this.missed++;
		if (this.frameCount % 20 === 0) void this.measure();
		if (this.frameTimes < 1) return;
		const average = this.frameTimes / this.frameCount;
		const missed = this.missed;
		this.frameTimes = this.frameCount = this.missed = 0;
		this.judge(average, missed);
	}

	/** How long a frame should take (s) */
	private get aim() {
		if (drawnBySoftware()) return 1 / 24;
		return this.capped || this.halved ? 1 / 30 : Math.max(this.vsync, 1 / 60);
	}

	private judge(average: number, missed: number) {
		const { scene } = this;
		if (average < 1 / 40) this.capped = false;
		const { aim } = this;
		const late = average / aim;
		const timed = this.gpuTime === null ? null : this.gpuTime / 1000 / aim;
		// (more than a whole frame on the GPU while the frames come on time : not its time. Apple's GPUs (an iPhone, Safari)
		// time each pass from its start to its end, overlapping the others : added up, twice or thrice the frame's own ;
		// trusted, they had the scene drawn at its least, blurred, at 60 frames a second all the same)
		if (timed !== null && timed > 1 && late < PACE.onPace) this.untimed = true;
		const load = this.untimed ? null : timed;
		// (frames late while the GPU's own timings show it idle : held up elsewhere, by the main thread or shaders being
		// compiled ; drawn smaller, they would be no faster, only blurred. Busy but on time : the frames are what is seen,
		// it stays as it is)
		this.unmoved--;
		const slow =
			(late > PACE.late || missed >= PACE.missed) && (load === null || load > PACE.spare) && this.unmoved < 0;
		// (one frame missed, a photo coming in : it still has room. A middling second takes one back, not all of them : a
		// phone never had four in a row without a fault, and stayed blurred for good)
		const spare = late < PACE.onPace && missed <= 1 && (load === null || load < PACE.busy);
		const counted = (seconds: number) => (spare ? seconds + 1 : slow ? 0 : Math.max(seconds - 1, 0));
		this.slowSeconds = slow ? this.slowSeconds + 1 : 0;
		this.spareSeconds = counted(this.spareSeconds);
		this.calmSeconds = counted(this.calmSeconds);
		this.steadySeconds = slow || this.raisedFrom !== null ? 0 : this.steadySeconds + 1;
		if (this.steadySeconds === PACE.steady) this.keep();
		if (this.calmSeconds >= (this.guessed ? PACE.doubted : this.untimed ? PACE.retryUntimed : PACE.retry)) {
			this.calmSeconds = 0;
			this.guessed = false;
			this.ceiling = Infinity;
		}

		// (slow for a passing reason : at sixty again. Still too many, back to thirty at once, as sharp)
		if (this.wholeTrial > 0) {
			this.wholeTrial--;
			if (slow) {
				this.strained = true;
				this.wholeTrial = this.slowSeconds = this.spareSeconds = 0;
				this.halfLeft = this.halfWait *= 3;
				return;
			}
		} else if (this.halved && spare && --this.halfLeft <= 0) {
			this.strained = false;
			this.wholeTrial = 4;
			this.spareSeconds = 0;
			return;
		}

		if (this.raisedFrom !== null) {
			if (slow) {
				this.ceiling = Math.min(this.ceiling, this.raisedFrom);
				scene.set(this.raisedFrom);
				this.raisedFrom = null;
				this.slowSeconds = this.spareSeconds = 0;
				return;
			}
			if (++this.trialSeconds >= 3) this.raisedFrom = null;
		}

		if (this.slowSeconds >= 2 || (slow && late > PACE.crawl)) {
			this.slowSeconds = this.spareSeconds = 0;
			const afford = MathUtils.clamp(
				load !== null && load > PACE.busy ? PACE.eased / load : 0.85 / late,
				0.3,
				0.85
			);
			const level = scene.level();
			const { before } = this;
			// (at its least and no sooner there, thirty a second to the bit : the device's own limit. As fine as it was)
			if (
				before &&
				level <= scene.least() + 0.01 &&
				average > before.average * PACE.alike &&
				Math.abs(average * 30 - 1) < 0.04
			) {
				this.capped = true;
				this.strained = false;
				this.before = null;
				this.ceiling = Infinity;
				scene.set(before.level);
				return;
			}
			this.before ??= { level, average };
			// (at its least, and far from it still)
			if (level <= scene.least() + 0.01 && late > PACE.strain && !this.strained) {
				this.strained = true;
				// (thirty a second from now on, and judged by that)
				if (this.handheld) {
					this.before = null;
					this.ceiling = Infinity;
					this.keep();
					return;
				}
			}
			const least = scene.least() * this.floor;
			// (drawn at the very least, and as late as before : held up by something else, only blurred)
			if (
				level <= least + 0.01 &&
				this.before.level > level + 0.02 &&
				average > this.before.average * PACE.alike
			) {
				scene.set(this.before.level);
				this.before = null;
				this.ceiling = Infinity;
				this.unmoved = PACE.unmoved;
				return;
			}
			this.ceiling = Math.min(this.ceiling, level * 0.95);
			if (level > least + 0.01) scene.set(Math.max(least, level * Math.sqrt(afford)));
			// (nothing more to give up : it starts from there the next time)
			else if (!scene.shed?.(afford)) this.keep();
			return;
		}

		if (this.spareSeconds < (load === null ? 4 : 3)) return;
		this.spareSeconds = 0;
		this.before = null;
		if (scene.regain?.()) return;
		// (by the GPU's timings : straight to what it can afford ; without them, a small step)
		const gain = load === null ? 1.2 : Math.min(Math.sqrt(PACE.eased / Math.max(load, 0.05)), 1.5);
		const now = scene.level();
		const level = Math.min(scene.finest(), this.ceiling, now * gain);
		if (level > now + 0.02) {
			this.raisedFrom = now;
			this.trialSeconds = 0;
			scene.set(level);
		}
	}

	/** Its level and ceiling now, kept on this device for the next time */
	private keep() {
		if (!this.name) return;
		try {
			const level = +this.scene.level().toFixed(3);
			const strained = this.halved || level < this.scene.least() - 0.01;
			localStorage.setItem(memoryOf(this.name), JSON.stringify({ level, strained, at: Date.now() }));
		} catch {
			// (no storage : private browsing)
		}
	}

	private async measure() {
		if (!this.renderer.timed || this.measuring || !this.measurable()) return;
		this.measuring = true;
		try {
			const render = await this.renderer.resolveTimestampsAsync(TimestampQuery.RENDER);
			if (render) this.gpuTime = this.gpuTime === null ? render : MathUtils.lerp(this.gpuTime, render, 0.35);
		} catch {
			// (the timings are a hint : without them, the frames' pace alone decides)
		}
		this.measuring = false;
	}
}
