import { type PerspectiveCamera, Vector3 } from 'three/webgpu';

import { between, ease } from '#utils/math.ts';

import { Glows } from './Glows';

/** How many, on a wide screen ; on a narrow one */
const MANY = [170, 90] as const;
/** A halo's size on the screen (CSS px) */
const HALO = 15;

const _v = new Vector3();

type Fly = { home: Vector3; seed: number; lit: number; placed: boolean; late: number; rate: number; high: number };

/**
 * On the longest day of the year, once it is dark at last : fireflies by the dozen, low and high, near and far, each
 * drifting its own way, each lit a while then dark a while, over the lawn as over the water
 */
export class Midsummer {
	private readonly many = MANY[innerWidth < 768 ? 1 : 0];
	private readonly glows: Glows;
	private readonly flies: Fly[];
	private shown = 0;

	/** `height` : about how high they fly ; `bright` ; `mirrored` : seen in the water too */
	constructor(
		private readonly height: number,
		private readonly bright: number,
		private readonly mirrored = false
	) {
		this.glows = new Glows(this.many * (mirrored ? 2 : 1), 1, [1, 0.79, 0.33], 3);
		this.flies = Array.from({ length: this.many }, () => ({
			home: new Vector3(),
			seed: Math.random() * 100,
			lit: 0,
			placed: false,
			late: Math.random() * 7,
			rate: between(0.35, 0.8),
			high: between(0.35, 1.5)
		}));
		this.mesh.visible = false;
		this.mesh.name = 'Midsummer';
	}

	public get mesh() {
		return this.glows.mesh;
	}

	public update({
		delta,
		time,
		camera,
		night,
		open = true
	}: {
		delta: number;
		time: number;
		camera: PerspectiveCamera;
		night: boolean;
		open?: boolean;
	}) {
		const on = night && open;
		this.shown += ((on ? 1 : 0) - this.shown) * (1 - Math.exp(-delta * 1.1));
		this.mesh.visible = this.shown > 0.01;
		if (!this.mesh.visible) return;
		// (as large on the screen, whichever the scene)
		const across = 2 * Math.tan((camera.fov * Math.PI) / 360) * camera.position.y;
		this.glows.size.value = (across / innerHeight) * HALO;
		this.flies.forEach((fly, i) => {
			const { home, seed } = fly;
			_v.copy(home).project(camera);
			const gone = !on || Math.abs(_v.x) > 1.2 || Math.abs(_v.y) > 1.25;
			fly.late -= delta;
			// (gone from sight, it lights elsewhere : never one that appears at once)
			if ((!fly.placed || (gone && fly.lit <= 0)) && on) {
				const { position } = camera;
				_v.set(between(-1.12, 1.12), between(-1.12, 1.12), 0.5).unproject(camera).sub(position);
				const high = this.height * fly.high;
				home.copy(position).addScaledVector(_v, (high - position.y) / Math.min(_v.y, -1e-3));
				fly.placed = true;
			}
			fly.lit = Math.max(0, Math.min(1, fly.lit + (gone || fly.late > 0 ? -delta / 0.9 : delta / 2)));
			const wide = this.height;
			const x =
				home.x +
				(Math.sin(time * 0.23 + seed) * 0.8 +
					Math.sin(time * 0.71 + seed * 2.3) * 0.28 +
					Math.sin(time * 1.9 + seed * 5) * 0.06) *
					wide;
			const z =
				home.z +
				(Math.cos(time * 0.19 + seed * 1.7) * 0.8 +
					Math.cos(time * 0.63 + seed * 3.1) * 0.28 +
					Math.sin(time * 1.6 + seed * 7) * 0.06) *
					wide;
			const y = Math.max(
				wide * 0.18,
				home.y + (Math.sin(time * 0.47 + seed * 4.1) * 0.22 + Math.sin(time * 1.3 + seed) * 0.06) * wide
			);
			// (a slow swell of light, then dark for a while)
			const pulse = Math.max(0, Math.sin(time * fly.rate + seed * 9) * 0.75 + 0.35) ** 1.5;
			const small = 0.35 + 0.65 * ((seed * 7.13) % 1) ** 2;
			const light = ease(fly.lit) * pulse * small * this.shown * this.bright;
			this.glows.set(i, x, y, z, light);
			if (this.mirrored) this.glows.set(this.many + i, x, -y, z, light * 0.28);
		});
	}

	public dispose() {
		this.glows.dispose();
	}
}
