import gsap from 'gsap';
import {
	Color,
	Group,
	LinearMipmapLinearFilter,
	MathUtils,
	Mesh,
	NoColorSpace,
	NoToneMapping,
	PerspectiveCamera,
	Plane,
	PlaneGeometry,
	Raycaster,
	RepeatWrapping,
	SRGBColorSpace,
	Scene,
	TextureLoader,
	HalfFloatType,
	RenderTarget,
	Vector2,
	Vector3,
	Vector4,
	TimestampQuery
} from 'three/webgpu';

import { Renderer } from '../garden/Renderer';
import type { Season } from '../garden/seasons';

import { depthNode, driftAt, iceAt, iceNode, iceThreshold } from './field';
import { leastRatio } from '../garden/config';
import { DUSK_TIME } from '../garden/dusk';
import { MAX_HOLES, POND_LOOKS, TRAIL, TRAIL_LIFE, WATER, applyLook, mixLook, nightOf, pu, styled, type PondLook } from './looks';
import { Ripples } from './Ripples';
import { Shadows } from './Shadows';
import { SnowDrifts } from './SnowDrifts';
import { createWaterMaterial, frayedIceField, type PondMaps } from './water';
import { Flora } from './Flora';
import { PondAir } from './PondAir';
import { PondPost } from './PondPost';
import { Koi } from './Koi';
import { PondFauna } from './PondFauna';
import type { Vec2 } from '../garden/shared';

export const POND_CAMERA = {
	/** Metres of water seen at the focus, at least, across and down the screen */
	width: 1.15,
	height: 1.7,
	/** The pointer leans the eye : how far (m), how much it turns (rad), how quickly it follows (Hz) */
	parallax: 0.06,
	parallaxTilt: 0.012,
	parallaxFrequency: 0.45,
	/** Its slow drift when nothing moves (m), and its pace */
	idle: 0.03,
	idlePace: 0.21
} as const;

/** Where the eye stands : degrees from the horizon (lower, more of the pond seen far up the screen, the sky more in its
 * mirror), the lens's field (degrees) */
export const POND_VIEW = { pitch: 60, fov: 30 };

/**
 * Keeping its pace : a frame longer than hitch (s) is a stall, not its pace ; the GPU's share of a frame past which it
 * is too busy, aimed at, and with room to spare ; how late the frames may come ; the least share of its resolution
 */
const ADAPT = { hitch: 0.1, busy: 0.85, eased: 0.6, spare: 0.45, late: 1.2, onPace: 1.06, least: 0.5 };

/** A held click : after how long a plant sprouts (s), then how often, how far apart */
const HOLD = { delay: 0.2, every: 0.22, jitter: 0.07, step: 0.12 };
/** Digging the snow : how much a kick widens a hole (m), the widest it gets (a click each : held down, nothing) */
const DIG = { step: 0.022, widest: 0.2 };
/** As in the garden : a click, or the pointer resting `delay` (s) within `still` (m), and a few plants sprout around it */
const BLOOM = { count: 3, reach: 0.14, stagger: 0.14, delay: 1.6, still: 0.02 };
/** The pointer's way : a mark every so often (s) or so far (m) */
const TRAIL_EVERY = 0.05;
const TRAIL_STEP = 0.035;

const _ray = new Raycaster();
const _ndc = new Vector2();
const _hit = new Vector3();
const _plane = new Plane(new Vector3(0, 1, 0), 0);
const _focus = new Vector3();
const _clear = new Color();

/**
 * A pond seen from above, its banks never in sight : its water (the sky and the trees in it, its bottom through it),
 * the ripples the pointer draws, its plants and insects by season ; in winter partly frozen, snow on the ice that a
 * click breaks. The page's scroll carries the eye along it.
 */
export class Pond {
	public readonly scene = new Scene();
	private readonly view = { ...POND_VIEW };
	public readonly camera = new PerspectiveCamera(this.view.fov, 1, 0.05, 60);
	private readonly shadows: Shadows;
	private readonly ripples: Ripples;
	private readonly water: Mesh;
	/** What lies under the water's face (the stems), drawn first from the same eye : the water shows it through itself */
	private readonly underScene = new Scene();
	private readonly koi: Koi;
	private readonly under = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: true });
	private readonly drifts: SnowDrifts;
	private readonly flora: Flora;
	private readonly fauna: PondFauna;
	/** The frost on the lens, in winter */
	private readonly post: PondPost;
	/** What the air carries, by season */
	private readonly air = new PondAir();
	private width = 1;
	private height = 1;
	private distance = 4.5;
	private scroll = 0;
	private shown = 0;
	private viewHeight: number = POND_CAMERA.height;
	private time = 0;
	private last = 0;
	private season: Season = 'spring';
	private look: PondLook = POND_LOOKS.spring;
	private readonly change = { t: 1, freeze: 0, snow: 0 };
	private from: PondLook = POND_LOOKS.spring;
	private readonly pointer = new Vector2();
	private readonly previous = new Vector3();
	private pointerOn = false;
	private hadPrevious = false;
	private holes = 0;
	/** Each hole's width to come : it widens to it smoothly */
	private readonly holeSizes = new Float32Array(MAX_HOLES);
	/** The pointer's way : the last mark, the next slot */
	private readonly lastMark = new Vector3();
	/** The visitor asks for less motion : see `create` */
	private reducedMotion = false;
	/** Where the pointer rests, for how long, and whether it has bloomed there already */
	private readonly restAt = new Vector3();
	private restTime = 0;
	private rested = false;
	private markClock = 0;
	private markIndex = 0;
	private hasMark = false;
	/** The eye leaning toward the pointer : a critically damped spring (screen -1..1) */
	private readonly lean = new Vector2();
	private readonly leanVelocity = new Vector2();
	private readonly leanTarget = new Vector2();
	/** A click held down : where (screen), the next sprout */
	private held: { x: number; y: number; next: number; sownX: number; sownZ: number } | null = null;
	/** 0 day, 1 night ; the value last applied */
	private readonly dusk = { value: 0 };
	private applied = -1;
	private running = false;
	/** Its resolution kept within what the GPU draws in time (as the garden's) : the share of the finest it draws at, the
	 * most it may go back up to, the GPU's time per frame (ms) and the frames timed this second */
	private sharpness = 1;
	private ceiling = 1;
	private finestRatio = 1;
	private gpuTime: number | null = null;
	private measuring = false;
	private frameTimes = 0;
	private frameCount = 0;
	private hitches = 0;
	private slowSeconds = 0;
	private spareSeconds = 0;
	private raisedFrom: number | null = null;
	private trialSeconds = 0;
	private vsync = 1 / 60;

	private constructor(
		private readonly renderer: Renderer,
		maps: PondMaps
	) {
		renderer.toneMapping = NoToneMapping;
		renderer.outputColorSpace = SRGBColorSpace;
		// (first : the materials built after it read its map)
		this.shadows = new Shadows();
		this.ripples = new Ripples((world: Vec2) => iceNode(frayedIceField(maps, world, depthNode(world)), pu.iceThreshold));
		this.drifts = new SnowDrifts(maps, this.shadows);
		this.water = new Mesh(new PlaneGeometry(80, 80), createWaterMaterial(this.ripples, maps, this.under.texture, this.drifts));
		this.water.rotation.x = -Math.PI / 2;
		this.water.frustumCulled = false;
		this.flora = new Flora(this.ripples, maps, this.shadows, this.underScene);
		this.flora.castShadows();
		this.fauna = new PondFauna(this.ripples, maps, this.flora, this.shadows);
		// (the koi under the face, drawn with the stems : the water veils them)
		this.koi = new Koi(maps);
		this.underScene.add(this.koi.shadow, this.koi.mesh);
		const world = new Group();
		world.add(this.water, this.drifts.mesh, this.flora.group, this.fauna.group, this.air.mesh);
		this.scene.add(world);
		this.post = new PondPost(renderer, this.scene, this.camera, maps);
		// (they cast no shadow : too small and too quick to be seen in it)
		this.shadows.cast(this.air.mesh, null);
		applyLook(styled(this.look, WATER));
		this.flora.setSeason(this.season, false);
		this.fauna.setSeason(this.season);
		this.koi.setSeason(this.season);
	}

	/**
	 * `reducedMotion` (the visitor asks for less motion), as in the garden : the season and the night change at once, the
	 * pointer makes nothing sprout nor ripple
	 */
	public static async create(canvas: HTMLCanvasElement, device: GPUDevice, season: Season = 'spring', options: { reducedMotion?: boolean } = {}) {
		const renderer = new Renderer({ canvas, device, alpha: true });
		await renderer.init();
		const load = async (url: string, anisotropy: number) => {
			const map = await new TextureLoader().loadAsync(url);
			map.wrapS = map.wrapT = RepeatWrapping;
			map.colorSpace = NoColorSpace;
			map.minFilter = LinearMipmapLinearFilter;
			map.generateMipmaps = true;
			map.anisotropy = anisotropy;
			return map;
		};
		const [noise, canopy] = await Promise.all([load('/assets/garden/noise.webp', 4), load('/assets/garden/canopy.webp', 8)]);
		const pond = new Pond(renderer, { noise, canopy });
		pond.reducedMotion = options.reducedMotion ?? false;
		pond.setSeason(season, false);
		return pond;
	}

	public get currentSeason() {
		return this.season;
	}

	public setSeason(season: Season, animate = true) {
		if (season === this.season && animate) return;
		animate &&= !this.reducedMotion;
		this.from = this.look;
		this.season = season;
		const winter = season === 'winter';
		gsap.killTweensOf(this.change);
		if (!animate) {
			this.air.settle(season);
			this.change.t = 1;
			this.change.freeze = winter ? 1 : 0;
			this.change.snow = winter ? 1 : 0;
		} else {
			this.change.t = 0;
			gsap.to(this.change, { t: 1, duration: 4.5, ease: 'sine.inOut' });
			gsap.to(this.change, { freeze: winter ? 1 : 0, duration: winter ? 5.5 : 4, delay: winter ? 0 : 1.2, ease: 'sine.inOut' });
			gsap.to(this.change, { snow: winter ? 1 : 0, duration: winter ? 3.5 : 2.2, delay: winter ? 2.6 : 0, ease: 'sine.inOut' });
		}
		this.flora.setSeason(season, animate);
		this.fauna.setSeason(season);
		this.koi.setSeason(season);
	}

	public get isNight() {
		return this.dusk.value > 0.5;
	}

	/** Day or night : the light turns over a few seconds */
	public setNight(night: boolean, animate = true) {
		gsap.killTweensOf(this.dusk);
		if (animate && !this.reducedMotion) gsap.to(this.dusk, { value: night ? 1 : 0, duration: DUSK_TIME, ease: 'sine.inOut' });
		else this.dusk.value = night ? 1 : 0;
		this.fauna.setNight(night);
	}

	/** The page's scroll, in screen heights */
	public setScroll(screens: number) {
		this.scroll = screens;
	}

	public resize(width: number, height: number) {
		this.width = Math.max(1, width);
		this.height = Math.max(1, height);
		// (never under the screen's own pixels : under them, all of it is blurred)
		const finest = Math.min(window.devicePixelRatio || 1, 2);
		const least = leastRatio(finest);
		this.finestRatio = Math.max(least, Math.min(finest, Math.sqrt(4.2e6 / (this.width * this.height))));
		const ratio = Math.max(least, this.finestRatio * this.sharpness);
		this.renderer.setPixelRatio(ratio);
		this.renderer.setSize(this.width, this.height, false);
		this.under.setSize(Math.round(this.width * ratio), Math.round(this.height * ratio));
		this.post.setSize(this.width, this.height, ratio);
		const aspect = this.width / this.height;
		this.camera.aspect = aspect;
		const tan = Math.tan(MathUtils.degToRad(this.view.fov / 2));
		// (as much water seen down the screen, unless the screen is too narrow for its width)
		this.viewHeight = Math.max(POND_CAMERA.height, POND_CAMERA.width / aspect);
		this.distance = this.viewHeight / (2 * tan);
		this.camera.updateProjectionMatrix();
		this.place();
		this.ripples.resize(this.footprint().extent);
	}

	/** What the camera sees of the water : its middle and the side of a square around it */
	private footprint() {
		let minX = Infinity;
		let maxX = -Infinity;
		let minZ = Infinity;
		let maxZ = -Infinity;
		for (const [x, y] of [
			[-1, -1],
			[1, -1],
			[-1, 1],
			[1, 1]
		]) {
			_ray.setFromCamera(_ndc.set(x, y), this.camera);
			const hit = _ray.ray.intersectPlane(_plane, _hit);
			if (!hit) continue;
			minX = Math.min(minX, hit.x);
			maxX = Math.max(maxX, hit.x);
			minZ = Math.min(minZ, hit.z);
			maxZ = Math.max(maxZ, hit.z);
		}
		return { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, extent: Math.max(maxX - minX, maxZ - minZ) * 1.25 };
	}

	private place() {
		const pitch = MathUtils.degToRad(this.view.pitch);
		// (scrolling down, the pond slides up : the eye moves toward the screen's bottom, +z)
		const z = this.shown * this.viewHeight;
		// (the eye leans toward the pointer, and drifts slowly when nothing moves)
		const t = this.time * POND_CAMERA.idlePace;
		const idle = POND_CAMERA.idle / POND_CAMERA.parallax;
		const x = this.lean.x + (Math.sin(t) * 0.7 + Math.sin(t * 0.43 + 2.1) * 0.3) * idle;
		const y = this.lean.y + (Math.sin(t * 0.77 + 1.3) * 0.7 + Math.sin(t * 0.31 + 0.4) * 0.3) * idle;
		this.camera.position.set(x * POND_CAMERA.parallax, Math.sin(pitch) * this.distance + y * POND_CAMERA.parallax * 0.6, z + Math.cos(pitch) * this.distance);
		this.camera.lookAt(0, 0, z);
		this.camera.rotateY(-x * POND_CAMERA.parallaxTilt);
		this.camera.rotateX(y * POND_CAMERA.parallaxTilt * 0.6);
		this.camera.updateMatrixWorld();
		this.water.position.set(this.camera.position.x, 0, z);
	}

	private groundAt(x: number, y: number) {
		_ray.setFromCamera(_ndc.set((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1), this.camera);
		return _ray.ray.intersectPlane(_plane, _hit);
	}

	public pointerMove(x: number, y: number) {
		this.pointer.set(x, y);
		this.pointerOn = true;
		this.leanTarget.set((x / this.width) * 2 - 1, -((y / this.height) * 2 - 1));
		if (this.held) {
			this.held.x = x;
			this.held.y = y;
		}
	}

	public pointerLeave() {
		this.pointerOn = false;
		this.hadPrevious = false;
		this.hasMark = false;
		this.leanTarget.set(0, 0);
		this.held = null;
	}

	/**
	 * A click : on the water a drop ; on the thin snow a kick that pushes it aside (once in a place : the ice is bare
	 * there already) ; the drifts only take the print. Held down, plants sprout on the water ; over the ice, nothing (it
	 * never digs on).
	 */
	public press(x: number, y: number) {
		if (this.reducedMotion) return;
		const hit = this.groundAt(x, y);
		this.held = { x, y, next: this.time + HOLD.delay, sownX: hit?.x ?? 0, sownZ: hit?.z ?? 0 };
		if (!hit) return;
		const threshold = pu.iceThreshold.value;
		if (iceAt(hit.x, hit.z, threshold) > 0.5) {
			if (this.diggable(hit.x, hit.z)) this.dig(hit.x, hit.z);
			return;
		}
		this.ripples.push(hit.x, hit.z, 0.028, -0.0045);
		this.fauna.startle(hit.x, hit.z);
		this.bloom(hit.x, hit.z);
	}

	public release() {
		this.held = null;
	}

	/** On the thin snow over the ice (the drifts only take the print) */
	private diggable(x: number, z: number) {
		const threshold = pu.iceThreshold.value;
		return pu.snow.value > 0.5 && iceAt(x, z, threshold) > 0.5 && driftAt(x, z, threshold) < 0.02;
	}

	/**
	 * A kick into the snow : in a hole or at its edge, that hole widens where it is (it never moves : one clean hole,
	 * dug further at each kick) ; once at its widest, or elsewhere, a new one, which melds with any it meets
	 */
	private dig(x: number, z: number) {
		const slots = pu.holes.array as Vector4[];
		let nearest = -1;
		let best = Infinity;
		for (let i = 0; i < Math.min(this.holes, MAX_HOLES); i++) {
			const reach = Math.hypot(slots[i].x - x, slots[i].y - z) - this.holeSizes[i] * 1.15;
			if (reach < 0.025 && reach < best && this.holeSizes[i] < DIG.widest) {
				best = reach;
				nearest = i;
			}
		}
		if (nearest < 0) {
			const inside = slots.slice(0, Math.min(this.holes, MAX_HOLES)).some((hole, i) => Math.hypot(hole.x - x, hole.y - z) < this.holeSizes[i] * 0.7);
			if (!inside) this.kickSnow(x, z);
			return;
		}
		const hole = slots[nearest];
		const away = Math.hypot(x - hole.x, z - hole.y);
		this.holeSizes[nearest] = Math.min(Math.max(this.holeSizes[nearest] + DIG.step, away + 0.02), DIG.widest);
		this.fauna.burst(x, z, this.time);
	}

	private kickSnow(x: number, z: number) {
		const slots = pu.holes.array as Vector4[];
		// (never one reused : an old hole would close at once)
		if (this.holes >= MAX_HOLES) return;
		const index = this.holes;
		this.holeSizes[index] = MathUtils.randFloat(0.04, 0.05);
		slots[index].set(x, z, 0.001, this.time);
		this.holes++;
		pu.holeCount.value = Math.min(this.holes, MAX_HOLES);
		this.fauna.burst(x, z, this.time);
	}

	/** Held down : a plant sprouts under the pointer now and then, on the open water (over the ice, nothing) */
	private sprouting() {
		const held = this.held;
		if (!held) return;
		const hit = this.groundAt(held.x, held.y);
		if (!hit) return;
		// (as in the garden : drawn along, a plant every step ; held still, one now and then)
		const moved = Math.hypot(hit.x - held.sownX, hit.z - held.sownZ) > HOLD.step;
		if (!moved && this.time < held.next) return;
		held.next = this.time + HOLD.every;
		held.sownX = hit.x;
		held.sownZ = hit.z;
		const angle = Math.random() * Math.PI * 2;
		const reach = Math.sqrt(Math.random()) * HOLD.jitter;
		const x = hit.x + Math.sin(angle) * reach;
		const z = hit.z + Math.cos(angle) * reach;
		if (iceAt(x, z, pu.iceThreshold.value) > 0.2) return;
		if (this.flora.sprout(this.season, x, z, this.time)) this.ripples.push(x, z, 0.03, -0.0012);
	}

	/** A few plants around (x, z), one after another, on the open water only */
	private bloom(x: number, z: number) {
		for (let i = 0, grown = 0; i < BLOOM.count * 3 && grown < BLOOM.count; i++) {
			const angle = Math.random() * Math.PI * 2;
			const reach = grown === 0 && i === 0 ? 0 : 0.04 + Math.sqrt(Math.random()) * BLOOM.reach;
			const px = x + Math.sin(angle) * reach;
			const pz = z + Math.cos(angle) * reach;
			if (iceAt(px, pz, pu.iceThreshold.value) > 0.2) continue;
			if (this.flora.sprout(this.season, px, pz, this.time + grown * BLOOM.stagger)) {
				this.ripples.push(px, pz, 0.03, -0.0012);
				grown++;
			}
		}
	}

	/** The pointer held still a moment : plants sprout there, once */
	private resting(hit: Vector3, delta: number) {
		if (this.reducedMotion) return;
		if (hit.distanceTo(this.restAt) > BLOOM.still) {
			this.restAt.copy(hit);
			this.restTime = 0;
			this.rested = false;
			return;
		}
		this.restTime += delta;
		if (this.restTime > BLOOM.delay && !this.rested && !this.held) {
			this.rested = true;
			this.bloom(hit.x, hit.z);
		}
	}

	/** The pointer's way : a mark where it passes, which way it went, how fast */
	private mark(at: Vector3, speed: number) {
		const marks = pu.trail.array as Vector4[];
		const ways = pu.trailWay.array as Vector4[];
		// (the oldest still moving the plants : wait, rather than cut it short)
		if (this.time - marks[this.markIndex].z < TRAIL_LIFE) return;
		const dx = at.x - this.lastMark.x;
		const dz = at.z - this.lastMark.z;
		const length = Math.hypot(dx, dz) || 1;
		marks[this.markIndex].set(at.x, at.z, this.time, MathUtils.clamp(speed / 1.4, 0.15, 1));
		ways[this.markIndex].set(dx / length, dz / length, 0, 0);
		this.markIndex = (this.markIndex + 1) % TRAIL;
		this.lastMark.copy(at);
		this.markClock = 0;
	}

	private clearHoles() {
		this.holes = 0;
		pu.holeCount.value = 0;
	}

	/**
	 * The way in or out (`PondPost`'s `SHORE`) : `mode` 1 shown inside the round, -1 outside, 0 all of it. Centre in CSS
	 * px, front in screen heights
	 */
	public shore(mode: number, x = 0, y = 0, front = -1) {
		this.post.shoreMode.value = mode;
		this.post.shoreCenter.value.set(x / this.width, y / this.height);
		this.post.shoreFront.value = front;
	}

	/** The pond coming to be (before it shows) : the water alone, nothing in it yet */
	public hold() {
		this.flora.hold();
		this.koi.hold();
		this.fauna.hold();
	}

	/**
	 * It comes to be, as the garden does : the water first, then its plants (their stems, leaves, flowers), the koi and the
	 * skaters coming in from past the edges
	 */
	public unfold() {
		const quick = this.reducedMotion;
		this.flora.unfold(quick ? 0 : 0.8);
		this.koi.enter(quick ? 0 : 2.6);
		this.fauna.enter(quick ? 0 : 3.4);
	}

	/** Its shaders made beforehand, unseen and without holding the page up : the first frame shown is not a hitch */
	public async warm() {
		await this.renderer.compileAsync(this.scene, this.camera);
		await this.renderer.compileAsync(this.underScene, this.camera);
		// (one frame drawn as on the way in, nothing of it showing : what is left to make is made now)
		const mode = this.post.shoreMode.value;
		this.shore(1);
		this.last = performance.now();
		this.frame();
		this.shore(mode, this.post.shoreCenter.value.x * this.width, this.post.shoreCenter.value.y * this.height, this.post.shoreFront.value);
	}

	public start() {
		if (this.running) return;
		this.running = true;
		this.last = performance.now();
		void this.renderer.setAnimationLoop(this.frame);
	}

	public stop() {
		this.running = false;
		void this.renderer.setAnimationLoop(null);
	}

	private readonly frame = () => {
		const now = performance.now();
		const elapsed = (now - this.last) / 1000;
		const delta = Math.min(elapsed, 0.1);
		this.last = now;
		this.adapt(elapsed);
		this.time += delta;
		pu.time.value = this.time;

		// The season changing, the night falling : its look, the ice setting or thawing
		if (this.change.t < 1 || this.look !== POND_LOOKS[this.season] || this.dusk.value !== this.applied) {
			this.look = this.change.t >= 1 ? POND_LOOKS[this.season] : mixLook(this.from, POND_LOOKS[this.season], this.change.t);
			this.applied = this.dusk.value;
			pu.night.value = this.dusk.value;
			const look = styled(this.look, WATER);
			applyLook(this.dusk.value > 0 ? mixLook(look, nightOf(look), this.dusk.value) : look);
		}
		pu.iceThreshold.value = this.change.freeze > 0.001 ? iceThreshold(this.change.freeze) : 2;
		pu.snow.value = this.change.snow;

		this.shown = MathUtils.damp(this.shown, this.scroll, 8, delta);
		const omega = Math.PI * 2 * POND_CAMERA.parallaxFrequency;
		for (const axis of ['x', 'y'] as const) {
			const accel = (this.leanTarget[axis] - this.lean[axis]) * omega * omega - this.leanVelocity[axis] * 2 * omega;
			this.leanVelocity[axis] += accel * delta;
			this.lean[axis] += this.leanVelocity[axis] * delta;
		}
		this.place();

		// The pointer's wake : drops along its way since the last frame, stronger the faster it goes
		if (this.pointerOn) {
			const hit = this.groundAt(this.pointer.x, this.pointer.y);
			if (hit) {
				if (this.hadPrevious) {
					const length = hit.distanceTo(this.previous);
					const speed = length / Math.max(delta, 1e-3);
					if (length > 0.002) {
						const steps = Math.min(10, Math.ceil(length / 0.014));
						const strength = -0.0009 * MathUtils.clamp(speed / 1.1, 0.12, 1.5);
						for (let i = 1; i <= steps; i++) {
							const t = i / steps;
							const x = MathUtils.lerp(this.previous.x, hit.x, t);
							const z = MathUtils.lerp(this.previous.z, hit.z, t);
							if (iceAt(x, z, pu.iceThreshold.value) < 0.5) this.ripples.push(x, z, 0.025, strength / Math.sqrt(steps));
						}
						this.fauna.near(hit.x, hit.z);
						this.flora.sweep(this.previous.x, this.previous.z, hit.x, hit.z, speed);
						if (pu.snow.value > 0.01) this.drifts.stroke(this.previous.x, this.previous.z, hit.x, hit.z);
						// (its way marked : the plants it passes give way, and spring back)
						this.markClock += delta;
						if (!this.hasMark) {
							this.lastMark.copy(this.previous);
							this.hasMark = true;
						}
						if (this.markClock > TRAIL_EVERY || hit.distanceTo(this.lastMark) > TRAIL_STEP) this.mark(hit, speed);
					}
				}
				this.resting(hit, delta);
				this.previous.copy(hit);
				this.hadPrevious = true;
			}
		}
		this.sprouting();
		// (the holes broken in the snow stay as it melts away, forgotten only once it is gone : never filled in at once)
		if (this.holes && this.season !== 'winter' && this.change.snow < 0.001) this.clearHoles();
		// (the holes widen to their size, smoothly)
		const slots = pu.holes.array as Vector4[];
		const ease = 1 - Math.exp(-delta * 9);
		for (let i = 0; i < Math.min(this.holes, MAX_HOLES); i++) slots[i].z += (this.holeSizes[i] - slots[i].z) * ease;

		const view = this.footprint();
		this.air.update(delta, view.x, view.z, this.season);
		this.fauna.update(delta, this.time, this.camera);
		this.koi.update(delta, this.time, view.x, view.z, view.extent, pu.iceThreshold.value, this.reducedMotion);
		this.flora.update(delta, this.time);
		this.ripples.update(this.renderer, delta, view.x, view.z);
		// (wider than the view : seen in perspective, the far edge of the screen takes in more than its footprint)
		this.drifts.update(this.renderer, delta, view.x, view.z, view.extent * 1.45);
		_focus.set(view.x, 0, view.z);
		this.shadows.update(this.renderer, this.scene, _focus, view.extent * 1.3, pu.sunDirection.value, [this.water]);
		this.renderUnder();
		// (the frost creeps in with the snow, and the pointer wipes it)
		this.post.update(delta, this.change.snow, this.pointerOn ? { x: this.pointer.x / this.width, y: this.pointer.y / this.height } : null);
		if (this.post.active) this.post.render();
		else this.renderer.render(this.scene, this.camera);
	};

	/**
	 * Keeps the frame rate, as the garden does : drawn smaller in one step when the GPU is too busy (by its own timings,
	 * or the frames coming late), finer again when there is room, never back to a size it was too slow at
	 */
	private adapt(elapsed: number) {
		if (elapsed > 0.002) this.vsync = Math.min(this.vsync * 1.0005, Math.max(elapsed, 1 / 250));
		// (a lone stall, a shader compiling or the tab coming back, is let go of)
		if (elapsed > ADAPT.hitch) {
			if (++this.hitches < 3) return;
		} else this.hitches = 0;
		this.frameTimes += elapsed;
		this.frameCount++;
		if (this.frameCount % 20 === 0) void this.measure();
		if (this.frameTimes < 1) return;
		const average = this.frameTimes / this.frameCount;
		this.frameTimes = this.frameCount = 0;

		const aim = Math.max(this.vsync, 1 / 60);
		const late = average / aim;
		const load = this.gpuTime === null ? null : this.gpuTime / 1000 / aim;
		const slow = late > ADAPT.late || (load !== null && load > ADAPT.busy);
		const spare = load === null ? late < ADAPT.onPace : load < ADAPT.spare && late < ADAPT.late;
		this.slowSeconds = slow ? this.slowSeconds + 1 : 0;
		this.spareSeconds = spare ? this.spareSeconds + 1 : 0;

		if (this.raisedFrom !== null) {
			if (slow) {
				this.ceiling = Math.min(this.ceiling, this.raisedFrom);
				this.sharpen(this.raisedFrom);
				this.raisedFrom = null;
				this.slowSeconds = this.spareSeconds = 0;
				return;
			}
			if (++this.trialSeconds >= 3) this.raisedFrom = null;
		}
		if (this.slowSeconds >= 2) {
			this.slowSeconds = this.spareSeconds = 0;
			const afford = MathUtils.clamp(load !== null && load > ADAPT.busy ? ADAPT.eased / load : 0.85 / late, 0.3, 0.85);
			this.ceiling = Math.min(this.ceiling, this.sharpness * 0.95);
			const least = Math.max(ADAPT.least, leastRatio(Math.min(window.devicePixelRatio || 1, 2)) / this.finestRatio);
			if (this.sharpness > least + 0.01) this.sharpen(Math.max(least, this.sharpness * Math.sqrt(afford)));
			return;
		}
		if (this.spareSeconds < (load === null ? 6 : 3)) return;
		this.spareSeconds = 0;
		const gain = load === null ? 1.12 : Math.min(Math.sqrt(ADAPT.eased / Math.max(load, 0.05)), 1.5);
		const sharpness = Math.min(this.ceiling, this.sharpness * gain);
		if (sharpness > this.sharpness + 0.02) {
			this.raisedFrom = this.sharpness;
			this.trialSeconds = 0;
			this.sharpen(sharpness);
		}
	}

	private sharpen(sharpness: number) {
		this.sharpness = sharpness;
		this.resize(this.width, this.height);
	}

	/** The GPU's own time over the last frames (ms), where the device can tell it */
	private async measure() {
		if (!this.renderer.timed || this.measuring) return;
		this.measuring = true;
		try {
			const render = await this.renderer.resolveTimestampsAsync(TimestampQuery.RENDER);
			const compute = await this.renderer.resolveTimestampsAsync(TimestampQuery.COMPUTE);
			const total = (render ?? 0) + (compute ?? 0);
			if (total > 0) this.gpuTime = this.gpuTime === null ? total : MathUtils.lerp(this.gpuTime, total, 0.35);
		} catch {
			// (the timings are a hint : without them, the frames' pace alone decides)
		}
		this.measuring = false;
	}
	private renderUnder() {
		const before = this.renderer.getRenderTarget();
		this.renderer.getClearColor(_clear);
		const alpha = this.renderer.getClearAlpha();
		this.renderer.setClearColor(_clear, 0);
		this.renderer.setRenderTarget(this.under);
		this.renderer.clear();
		this.renderer.render(this.underScene, this.camera);
		this.renderer.setRenderTarget(before);
		this.renderer.setClearColor(_clear, alpha);
	}

	public dispose() {
		this.stop();
		this.post.dispose();
		this.air.dispose();
		gsap.killTweensOf(this.change);
		gsap.killTweensOf(this.dusk);
		this.ripples.dispose();
		this.drifts.dispose();
		this.shadows.dispose();
		this.flora.dispose();
		this.fauna.dispose();
		this.koi.dispose();
		this.water.geometry.dispose();
		this.renderer.dispose();
	}
}
