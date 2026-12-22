import { type PerspectiveCamera, Vector3 } from 'three/webgpu';

const _p = new Vector3();
/** Where the screen's edges begin, from its middle (0) to them (1) */
const EDGE = 0.78;
/** Where the page's title lies : a band across the screen's middle, this far up and down from it (0..1) */
const TITLE = 0.24;

/** The water in sight : whether a place on it shows, and where its edges lie */
export class PondView {
	public x = 0;
	public z = 0;

	constructor(private readonly camera: PerspectiveCamera) {}

	public update(x: number, z: number) {
		this.x = x;
		this.z = z;
	}

	private shows(x: number, z: number) {
		_p.set(x, 0, z).project(this.camera);
		return Math.abs(_p.x) < 1 && Math.abs(_p.y) < 1;
	}

	/** (x, z) lies past the screen's edges by `margin` (m) at least */
	public outside(x: number, z: number, margin = 0) {
		const dx = this.x - x;
		const dz = this.z - z;
		const away = Math.hypot(dx, dz);
		if (away <= margin) return false;
		return !this.shows(x + (dx / away) * margin, z + (dz / away) * margin);
	}

	/** Where (x, z) is across the screen (CSS px) : a sound is heard from there */
	public across(x: number, z: number) {
		return (_p.set(x, 0, z).project(this.camera).x * 0.5 + 0.5) * window.innerWidth;
	}

	/** Taller than it is wide : a phone's */
	public get narrow() {
		return this.camera.aspect < 0.8;
	}

	/** Somewhere in sight, as likely anywhere on the screen, whatever its shape */
	public somewhere(): [number, number] {
		const { position } = this.camera;
		_p.set(Math.random() * 1.8 - 0.9, Math.random() * 1.8 - 0.9, 0.5).unproject(this.camera).sub(position);
		const far = -position.y / Math.min(_p.y, -1e-3);
		return [position.x + _p.x * far, position.z + _p.z * far];
	}

	/** (x, z) lies where the page's title is */
	public onTitle(x: number, z: number) {
		_p.set(x, 0, z).project(this.camera);
		return Math.abs(_p.y) < TITLE;
	}

	/** How far from (x, z) along `angle` the screen ends (m) */
	public reach(x: number, z: number, angle: number) {
		const dx = Math.sin(angle);
		const dz = Math.cos(angle);
		let d = 0;
		while (d < 6 && this.shows(x + dx * d, z + dz * d)) d += 0.08;
		return d;
	}

	/** (x, z) lies by the screen's edges (or past them), not in its middle : whatever the screen's shape */
	public byEdge(x: number, z: number) {
		_p.set(x, 0, z).project(this.camera);
		return Math.abs(_p.x) > EDGE || Math.abs(_p.y) > EDGE;
	}

	/** A place past the edge, `margin` (m) out of sight, toward `angle` from the middle */
	public beyond(angle: number, margin: number): [number, number] {
		const d = this.reach(this.x, this.z, angle) + margin;
		return [this.x + Math.sin(angle) * d, this.z + Math.cos(angle) * d];
	}

	/** The way out from (x, z) : the nearest edge, without turning back on its `heading` if it can */
	public wayOut(x: number, z: number, heading: number) {
		let best = heading;
		let least = Infinity;
		for (let i = -6; i <= 6; i++) {
			const turn = (i / 6) * Math.PI;
			const cost = this.reach(x, z, heading + turn) + Math.abs(turn) * 0.35;
			if (cost < least) [best, least] = [heading + turn, cost];
		}
		return best;
	}
}
