import { Color, type PerspectiveCamera, Raycaster, Vector2, type Vector4 } from 'three/webgpu';

import { between } from '#utils/math.ts';

import { cue } from '../sound/cues';
import { FIRES, pu } from './looks';

/** Their colours : as they burst, as they die down */
const COLORS: readonly [string, string][] = [
	['#ffb347', '#ff7a1c'],
	['#ff3560', '#ff7a4a'],
	['#4a8dff', '#9cc8ff'],
	['#a052ff', '#ff5fb4'],
	['#35e08a', '#ffd35c']
];
/** One in so many a willow : gold, its long branches falling slowly */
const WILLOW = 0.3;
/** How long one rises, then burns (s) ; a round, how long, then a rest (s) */
const RISES = 1.05;
const BURNS = [2.3, 3] as const;
const ROUND = 22;
const REST = [35, 60] as const;
/** The pond first opens, seen whole, before any (s) */
const OPENING = 3.5;
/** How much of the page's scroll carries them along (1 : as the water's plants ; less : from farther) */
const CARRIED = 0.75;

type Fire = {
	at: number;
	burns: number;
	from: Vector2;
	/** Where the page was scrolled to as it was shot (screens) */
	scroll: number;
	size: number;
	seed: number;
	willow: number;
	hot: Color;
	cold: Color;
};

const _ray = new Raycaster();
const _from = new Vector2();
const _color = new Color();

/** Fireworks, far off behind the trees : only ever seen in the water, which rocks and breaks them. Each lights up the pond a little.
 * Some nights they are shot by themselves, a round after another (`often`) ; any other, one round for who asks the moon */
export class Fireworks {
	/** The light they shed now */
	public readonly glow = new Color(0, 0, 0);
	private readonly fires: Fire[] = Array.from({ length: FIRES }, () => ({
		at: Infinity,
		burns: 1,
		from: new Vector2(),
		scroll: 0,
		size: 0,
		seed: 0,
		willow: 0,
		hot: new Color(),
		cold: new Color()
	}));
	private round = 0;
	private wait = 1.5;
	private side = 1;
	private shoots: boolean;
	/** The pond is there to be seen : not behind the loader */
	private open = false;

	constructor(private readonly often: boolean) {
		this.shoots = often;
	}

	/** The pond about to come : none before it has (`unfold`) */
	public hold() {
		this.open = false;
	}

	public unfold() {
		if (this.open) return;
		this.open = true;
		this.wait = Math.max(this.wait, OPENING);
	}

	/** A round, now (one already on : it goes on) */
	public start() {
		if (!this.open) return;
		if (this.shoots && this.wait < 5) return;
		this.shoots = true;
		this.round = 0;
		this.wait = 0.5;
	}

	/** Whether any is in the sky, or just was ; `scroll` : where the page is (screens), they go by with it */
	public update(delta: number, camera: PerspectiveCamera, may: boolean, scroll: number) {
		const was = this.glow.r + this.glow.g + this.glow.b > 0;
		if (may && this.open && this.shoots) {
			this.round += delta;
			if (this.round > ROUND) {
				this.round = 0;
				this.wait = between(...REST);
				this.shoots = this.often;
			}
			if (this.shoots && (this.wait -= delta) < 0) this.launch(scroll);
		}
		this.glow.setRGB(0, 0, 0);
		let brightest = 0;
		this.fires.forEach((fire, i) => {
			const [place, how, color] = [pu.fires, pu.fireHow, pu.fireColors].map(({ array }) => array[i] as Vector4);
			const rising = fire.at < 0;
			fire.at += delta;
			if (rising && fire.at >= 0) cue('firework', ((fire.from.x + 1) / 2) * innerWidth);
			const t = fire.at / fire.burns;
			if (t >= 1) {
				how.w = 0;
				return;
			}
			const gone = (scroll - fire.scroll) * 2 * CARRIED;
			// (well past the edge it is unseen : no farther, its way would rise over the horizon)
			_from.set(fire.from.x, Math.max(-1.9, Math.min(1.9, fire.from.y + gone)));
			_ray.setFromCamera(_from, camera);
			const { x, y, z } = _ray.ray.direction;
			place.set(x, -y, z, fire.size);
			_color.copy(fire.hot).lerp(fire.cold, Math.max(0, t));
			color.set(_color.r, _color.g, _color.b, fire.willow);
			const light = t < 0 ? 0.25 : (1 - t ** 1.7) ** 1.4;
			how.set(t < 0 ? fire.at / RISES : t, fire.seed, fire.burns, light);
			brightest = Math.max(brightest, light);
			if (t > 0) this.glow.add(_color.multiplyScalar(Math.exp(-t * 4.2) * Math.min(1, t * 30) * fire.size * 1.5));
		});
		pu.fireLight.value = brightest;
		return was || brightest > 0;
	}

	private launch(scroll: number) {
		const fire = this.fires.find(({ at, burns }) => at >= burns);
		// (few at first, more and more, then all at once to end with)
		const far = this.round / ROUND;
		this.wait = far > 0.8 ? between(0.18, 0.5) : between(0.9, 2.1) * (1.25 - far * 0.6);
		if (!fire) return;
		const willow = Math.random() < WILLOW ? 1 : 0;
		const [hot, cold] = COLORS[willow ? 0 : Math.floor(Math.random() * COLORS.length)];
		this.side = -this.side;
		fire.at = -RISES;
		fire.burns = between(...BURNS) * (willow ? 1.25 : 1);
		fire.from.set(this.side * between(0.12, 0.82), between(-0.15, 0.7));
		fire.scroll = scroll;
		fire.size = between(0.1, 0.17);
		fire.seed = Math.random();
		fire.willow = willow;
		fire.hot.set(hot);
		fire.cold.set(cold);
	}
}
