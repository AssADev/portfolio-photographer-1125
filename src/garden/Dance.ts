import { type PerspectiveCamera, Vector3 } from 'three/webgpu';

import { between, ease, smoothstep } from '#utils/math.ts';
import { asked } from '#utils/secrets.ts';
import { stillFor } from '#utils/stillness.ts';

import { Glows } from './Glows';

/** A box on the screen (CSS px) : a print, a card, a title, the dance keeps off it */
export type Box = { left: number; top: number; right: number; bottom: number };
/** What they turn about : its corners on the screen (CSS px), round from its top left */
export type Around = [x: number, y: number][];

/** How many dance, the lights each trails behind it, how long between two of them (s) */
const FLIES = 46;
const TRAIL = 12;
const BEHIND = 0.02;
/** The visitor still for this long (s) : they come */
const STILL = 60;
/** They wake one by one over so long, each taking its time to rise to the others (s) */
const WAKES = 9;
const RISES = 4.5;
/** How long before the last of them turns away, how long each takes to go out (s) */
const TURNS = 1.1;
const FADES = [1.7, 3.2] as const;
/**
 * How they fly (in reaches, `place.reach`) : their pace a second, how soon they turn, how near they come to one another,
 * how far they see the others
 */
const FLIGHT = { slow: 0.3, fast: 0.62, keen: 2.1, apart: 0.24, sees: 0.5 } as const;
/** What they pass under (a card, another print) hides them by so much, over so many px from its edge */
const UNDER = { most: 0.97, soft: 16 } as const;

const _v = new Vector3();

type Fly = {
	/** How far it has come (0..1), how far it has gone (0..1), how long before each */
	risen: number;
	gone: number;
	late: number;
	fades: number;
	/** How bright it was as it turned away */
	last: number;
	seed: number;
	/** Where it is on the ground from the middle (reaches), how high over the others, where it is going */
	x: number;
	y: number;
	high: number;
	vx: number;
	vy: number;
	/** How far out from the edge it likes to turn, which way round */
	far: number;
	way: number;
	/** In a loop of its own : how long still (s), which way round */
	loop: number;
	hand: number;
	/** Where its own glow is in its beat (0..1), how fast it beats (Hz) */
	beat: number;
	rate: number;
	/** Where it has just been */
	trail: number[];
};

/**
 * By night, the page left alone for a minute : fireflies light up one by one in the grass about the print in the middle,
 * rise, and turn round it together. No figure is drawn : each has its own pace and its own way out from the edge, minds
 * its neighbours, now and then turns on itself ; their glows, each its own at first, slowly fall into step, as a real
 * swarm's do. At the first move they drift off, sink and go out, each in its time.
 */
export class Dance {
	private readonly glows = new Glows(FLIES * TRAIL, 0.07, [1, 0.8, 0.34], 3);
	public readonly mesh = this.glows.mesh;
	private readonly flies: Fly[] = Array.from({ length: FLIES }, () => ({
		risen: 0,
		gone: 1,
		late: 0,
		fades: 2,
		last: 0,
		seed: Math.random() * 100,
		x: 0,
		y: 0,
		high: 0,
		vx: 0,
		vy: 0,
		far: 0.4,
		way: 1,
		loop: 0,
		hand: 1,
		beat: Math.random(),
		rate: between(0.3, 0.42),
		trail: []
	}));
	private gathered = false;
	private since = 0;
	private clock = 0;
	private traced = 0;
	private covers: Box[] = [];
	private looked = 0;
	/** Where they dance : its middle and turn on the ground, half its size (reaches), how long a reach is (units) */
	private readonly place = { x: 0, z: 0, cos: 1, sin: 0, wide: 0, deep: 0, reach: 1 };

	/**
	 * `height` : how far over the ground they fly ; `level` : where they rise from ; `boxes` : what lies on the screen
	 * now ; `around` : what they turn about (none : the clearest place) ; `bright` : how bright they are there (the
	 * garden's light swallows them)
	 */
	constructor(
		private readonly height: number,
		private readonly level: number,
		private readonly boxes: () => Box[],
		private readonly around: () => Around | null = () => null,
		private readonly bright = 1
	) {
		this.mesh.visible = false;
		this.mesh.name = 'Dance';
	}

	/** Where the point (x, y) of the screen (-1..1) lies on the ground */
	private at(x: number, y: number, camera: PerspectiveCamera) {
		const { position } = camera;
		_v.set(x, y, 0.5).unproject(camera).sub(position);
		const far = (this.level - position.y) / Math.min(_v.y, -1e-3);
		return { x: position.x + _v.x * far, z: position.z + _v.z * far };
	}

	/** Round what lies in the middle ; else the clearest place on the screen, the nearer its middle the better */
	private settle(camera: PerspectiveCamera) {
		const { place } = this;
		const [w, h] = [innerWidth, innerHeight];
		const reach = Math.min(h * 0.19, w * 0.3);
		// (as large on the screen, whichever the scene)
		const unit = (this.at(0.1, 0, camera).x - this.at(0, 0, camera).x) / (w * 0.05);
		place.reach = reach * unit;
		this.glows.size.value = place.reach * 0.14;
		const around = this.around();
		if (around) {
			// (as it is seen : the one in the middle is held up, larger than it lies)
			const [a, b, c, d] = around.map(([x, y]) => this.at((x / w) * 2 - 1, 1 - (y / h) * 2, camera));
			place.x = (a.x + b.x + c.x + d.x) / 4;
			place.z = (a.z + b.z + c.z + d.z) / 4;
			const [across, along] = [b.x + c.x - a.x - d.x, b.z + c.z - a.z - d.z];
			const width = Math.hypot(across, along) / 2;
			const height = Math.hypot(d.x + c.x - a.x - b.x, d.z + c.z - a.z - b.z) / 2;
			place.cos = across / 2 / width;
			place.sin = -along / 2 / width;
			// (on a narrow screen it leaves no room at its sides : they pass over its border)
			place.wide = Math.min(width / 2, (w / 2 - 14) * unit - place.reach * 0.3) / place.reach;
			place.deep = height / 2 / place.reach;
			return;
		}
		const [halfW, halfH] = [reach * 1.3, reach];
		let least = Infinity;
		let [px, py] = [w / 2, h / 2];
		for (let i = 0; i <= 10; i++)
			for (let j = 0; j <= 10; j++) {
				const x = halfW + 16 + ((w - 2 * halfW - 32) * i) / 10;
				const y = halfH + 12 + ((h - 2 * halfH - 70) * j) / 10;
				const covered = this.covers.reduce((sum, box) => {
					const wide = Math.min(box.right, x + halfW) - Math.max(box.left, x - halfW);
					const high = Math.min(box.bottom, y + halfH) - Math.max(box.top, y - halfH);
					return sum + (wide > 0 && high > 0 ? wide * high : 0);
				}, 0);
				const cost = covered / (halfW * halfH * 4) + Math.hypot((x / w - 0.5) * 0.2, (y / h - 0.5) * 0.2);
				if (cost >= least) continue;
				least = cost;
				[px, py] = [x, y];
			}
		Object.assign(place, this.at((px / w) * 2 - 1, 1 - (py / h) * 2, camera), {
			cos: 1,
			sin: 0,
			wide: 0.12,
			deep: 0.06
		});
	}

	/** How far (x, y) is from the edge of what they turn about, its corners well rounded, and which way is out */
	private edge(x: number, y: number) {
		const { wide, deep } = this.place;
		const round = Math.min(wide, deep) * 0.7;
		const [qx, qy] = [Math.abs(x) - wide + round, Math.abs(y) - deep + round];
		const [ox, oy] = [Math.max(qx, 0), Math.max(qy, 0)];
		const beyond = Math.hypot(ox, oy);
		const far = beyond + Math.min(Math.max(qx, qy), 0) - round;
		const [nx, ny] = beyond > 1e-4 ? [ox / beyond, oy / beyond] : qx > qy ? [1, 0] : [0, 1];
		return { far, nx: nx * (x < 0 ? -1 : 1), ny: ny * (y < 0 ? -1 : 1) };
	}

	private wake() {
		const { wide, deep } = this.place;
		this.since = this.clock = this.traced = 0;
		this.flies.forEach((fly, i) => {
			// (a few first, then more and more ; each in the grass not far from where it will turn)
			fly.late = WAKES * (i / FLIES) ** 0.75 + between(0, 0.9);
			fly.risen = fly.gone = fly.last = fly.loop = fly.vx = fly.vy = 0;
			fly.far = 0.13 + Math.random() ** 1.8 * 0.5;
			fly.way = Math.random() < 0.92 ? 1 : -1;
			fly.beat = Math.random();
			fly.trail.length = 0;
			const angle = Math.random() * Math.PI * 2;
			let out = Math.max(wide, deep) + 1.4;
			const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
			const own = fly.far + between(0.05, 0.4);
			while (out > 0 && this.edge(cos * out, sin * out).far > own) out -= 0.03;
			fly.x = cos * out;
			fly.y = sin * out;
		});
	}

	/** How much it flies on its own wings : not before it leaves the grass */
	private static flying(fly: Fly) {
		return smoothstep(0.26, 0.75, fly.risen);
	}

	/** The swarm a moment later */
	private swarm(dt: number) {
		const t = this.clock;
		for (const fly of this.flies) {
			if (fly.risen <= 0 || fly.gone >= 1) continue;
			const { x, y, seed } = fly;
			const wings = Dance.flying(fly);
			const { far: out, nx, ny } = this.edge(x, y);
			const far = fly.far * (1 + 0.35 * Math.sin(t * 0.37 + seed));
			// (round the edge, drawn back to where it likes to turn ; going, it drifts away from it)
			const draw = fly.gone > 0 ? 0.55 : Math.max(-1.2, Math.min(1.2, (far - out) * 2.4));
			const round = fly.way * 0.85 * (1 - fly.gone * 0.7);
			let ax = -ny * round + nx * draw;
			let ay = nx * round + ny * draw;
			// (its own whims)
			ax += Math.sin(t * 1.7 + seed * 3.1) * 0.32 + Math.sin(t * 3.3 + seed * 7.7) * 0.2;
			ay += Math.cos(t * 1.5 + seed * 5.3) * 0.32 + Math.cos(t * 3.7 + seed * 2.9) * 0.2;
			let [mx, my, many, pull] = [0, 0, 0, 0];
			for (const other of this.flies) {
				if (other === fly || other.risen <= 0 || other.gone > 0) continue;
				const [ox, oy] = [other.x - x, other.y - y];
				const near = Math.hypot(ox, oy);
				if (near > FLIGHT.sees) continue;
				pull += Math.sin((other.beat - fly.beat) * Math.PI * 2);
				many++;
				if (other.way === fly.way) {
					mx += other.vx - fly.vx;
					my += other.vy - fly.vy;
				}
				if (near < FLIGHT.apart) {
					const push = (1 - near / FLIGHT.apart) * 1.6;
					ax -= (ox / (near || 1e-3)) * push;
					ay -= (oy / (near || 1e-3)) * push;
				}
			}
			if (many) {
				ax += (mx / many) * 0.5;
				ay += (my / many) * 0.5;
			}
			// (off in a loop : it turns on itself, and is back among the others)
			if (fly.loop <= 0 && wings >= 1 && Math.random() < dt * 0.07) {
				fly.loop = between(0.9, 1.7);
				fly.hand = Math.random() < 0.5 ? 1 : -1;
			}
			if (fly.loop > 0) {
				fly.loop -= dt;
				ax = ax * 0.25 - fly.vy * fly.hand * 5.2;
				ay = ay * 0.25 + fly.vx * fly.hand * 5.2;
			}
			fly.vx += ax * dt * FLIGHT.keen * 0.6 * wings;
			fly.vy += ay * dt * FLIGHT.keen * 0.6 * wings;
			const pace = Math.hypot(fly.vx, fly.vy) || 1e-3;
			const least = FLIGHT.slow * wings * (1 - fly.gone);
			const held = Math.max(least, Math.min(FLIGHT.fast * (1 - fly.gone * 0.6), pace)) / pace;
			fly.vx *= held;
			fly.vy *= held;
			fly.x += fly.vx * dt;
			fly.y += fly.vy * dt;
			fly.high = (Math.sin(t * 0.8 + seed * 2.3) * 0.6 + Math.sin(t * 1.9 + seed) * 0.4) * wings;
			fly.beat = (fly.beat + dt * (fly.rate + (many ? (pull / many) * 0.07 : 0)) + 1) % 1;
		}
		this.traced += dt;
		if (this.traced < BEHIND) return;
		this.traced %= BEHIND;
		for (const { trail, x, y, high } of this.flies) {
			trail.unshift(x, y, high);
			trail.length = Math.min(trail.length, TRAIL * 3);
		}
	}

	/** Its own light now : a first faint one in the grass, then its slow swell, dark a while between two */
	private static light(fly: Fly) {
		if (fly.gone > 0) return fly.last * (1 - ease(fly.gone)) ** 1.6;
		const first = Math.sin(Math.min(1, fly.risen / 0.34) * Math.PI) ** 2 * 0.4;
		const pulse = 0.38 + 0.95 * Math.max(0, Math.sin(fly.beat * Math.PI * 2) * 0.6 + 0.4) ** 1.6;
		return first + pulse * smoothstep(0.3, 0.85, fly.risen);
	}

	/** How much of it shows : passing by a card or another print, it goes under it */
	private shown(x: number, y: number) {
		let under = 0;
		for (const { left, top, right, bottom } of this.covers)
			under = Math.max(under, Math.min(x - left, right - x, y - top, bottom - y));
		return 1 - ease(under / UNDER.soft) * UNDER.most;
	}

	public update(delta: number, camera: PerspectiveCamera, night: boolean) {
		const still = night && stillFor() > (asked('fireflies') ? 3 : STILL);
		// (never called back while some are still going)
		const gather = still && (this.gathered || !this.mesh.visible);
		if (gather && !this.gathered) {
			this.covers = this.boxes();
			this.settle(camera);
			this.wake();
		}
		if (!gather && this.gathered) {
			this.since = 0;
			for (const fly of this.flies) {
				fly.last = Dance.light(fly);
				fly.late = Math.random() * TURNS;
				fly.fades = between(...FADES);
				if (fly.risen <= 0) fly.gone = 1;
			}
		}
		const going = !gather;
		this.gathered = gather;
		if (!gather && !this.mesh.visible) return;
		this.since += delta;
		this.clock += delta;
		// (the page moves as they go, hardly while they dance)
		this.looked += delta;
		if (going || this.looked > 0.5) {
			this.covers = this.boxes();
			this.looked = 0;
		}
		for (const fly of this.flies) {
			if (this.since < fly.late) {
				// (its light goes on beating until it turns away)
				if (going) fly.last = Dance.light(fly);
				continue;
			}
			if (going) fly.gone = Math.min(1, fly.gone + delta / fly.fades);
			else fly.risen = Math.min(1, fly.risen + delta / RISES);
		}
		this.swarm(Math.min(delta, 0.05));
		this.draw(camera);
		this.mesh.visible = gather || this.flies.some(({ gone }) => gone < 1);
	}

	private draw(camera: PerspectiveCamera) {
		const { x: cx, z: cz, cos, sin, reach } = this.place;
		const { x: ex, y: ey, z: ez } = camera.position;
		// (between two points kept of its trail : it flows on)
		const f = this.traced / BEHIND;
		this.flies.forEach((fly, i) => {
			const lit = fly.risen > 0 && fly.gone < 1;
			const light = lit ? Dance.light(fly) * this.bright : 0;
			const wings = Dance.flying(fly);
			const rise = ease((fly.risen - 0.26) / 0.74) * (1 - ease(fly.gone) * 0.85);
			for (let k = 0; k < TRAIL; k++) {
				const n = i * TRAIL + k;
				if (!lit) {
					this.glows.set(n, 0, -10, 0, 0);
					continue;
				}
				const read = (axis: number, now: number) => {
					if (!k) return now;
					const newer = k > 1 ? (fly.trail[(k - 2) * 3 + axis] ?? now) : now;
					const older = fly.trail[(k - 1) * 3 + axis] ?? newer;
					return older + (newer - older) * (k > 1 ? f : f * 0.5);
				};
				const [x, y, high] = [read(0, fly.x) * reach, read(1, fly.y) * reach, read(2, fly.high)];
				const [gx, gz] = [cx + x * cos + y * sin, cz - x * sin + y * cos];
				// (up the way of the eye : whatever its height, it is seen round what lies on the ground)
				const h = this.height * (rise + high * 0.16 * rise);
				const up = h / Math.max(1e-3, ey - this.level);
				const sway = high * 0.07 * reach;
				_v.set(gx + (ex - gx) * up, this.level + h, gz + (ez - gz) * up + sway);
				const [wx, wy, wz] = [_v.x, _v.y, _v.z];
				_v.project(camera);
				const shown = this.shown(((_v.x + 1) / 2) * innerWidth, ((1 - _v.y) / 2) * innerHeight);
				this.glows.set(n, wx, wy, wz, light * shown * (k ? 0.09 * (1 - k / TRAIL) ** 1.4 * wings : 1));
			}
		});
	}

	public dispose() {
		this.glows.dispose();
	}
}
