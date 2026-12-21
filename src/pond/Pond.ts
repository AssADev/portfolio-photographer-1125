import gsap from 'gsap';
import {
	Color,
	DepthTexture,
	Group,
	HalfFloatType,
	type Line,
	MathUtils,
	Mesh,
	NoToneMapping,
	type Object3D,
	PerspectiveCamera,
	Plane,
	PlaneGeometry,
	type Points,
	Raycaster,
	RenderTarget,
	SRGBColorSpace,
	Scene,
	Vector2,
	Vector3,
	Vector4
} from 'three/webgpu';

import type { WaterTitle as Title } from '#stores/pond.ts';

import { Renderer } from '../garden/Renderer';
import { drawnInBackground } from '../garden/background';
import { leastRatio } from '../garden/config';
import { DUSK_TIME } from '../garden/dusk';
import { isSmallGPU } from '../garden/gpu';
import { Pace, remembered } from '../garden/pace';
import type { Season } from '../garden/seasons';
import type { Vec2 } from '../garden/shared';
import { gardenImage, loadTiled } from '../garden/textures';
import { type DebugInfo, debugScenes } from '../utils/debug';
import { isHandheld } from '../utils/device';
import { sleep } from '../utils/sleep';
import { Flora } from './Flora';
import { PondAir } from './PondAir';
import { PondFauna } from './PondFauna';
import { PondPost } from './PondPost';
import { Ripples } from './Ripples';
import { Shadows } from './Shadows';
import { SnowDrifts } from './SnowDrifts';
import { WaterDepths } from './WaterDepths';
import { WaterTitle } from './WaterTitle';
import { depthNode, driftAt, iceAt, iceNode, iceThreshold } from './field';
import { PondLife } from './life/PondLife';
import {
	MAX_HOLES,
	POND_LOOKS,
	type PondLook,
	TRAIL,
	TRAIL_LIFE,
	WATER,
	applyLook,
	mixLook,
	nightOf,
	pu,
	styled
} from './looks';
import { type PondMaps, createWaterMaterial, frayedIceField } from './water';

const POND_CAMERA = {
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
const POND_VIEW = { pitch: 60, fov: 30 };

/**
 * Keeping its pace : a frame longer than hitch (s) is a stall, not its pace ; the GPU's share of a frame past which it
 * is too busy, aimed at, and with room to spare ; how late the frames may come ; the least share of its resolution
 */
/** The least share of its finest it is drawn at, when the GPU can't keep up */
const LEAST_SHARPNESS = 0.5;

/** A held click : after how long a plant sprouts (s), then how often, how far apart */
const HOLD = { delay: 0.2, every: 0.22, jitter: 0.07, step: 0.12 };
/** Digging the snow : how much a kick widens a hole (m), the widest it gets (a click each : held down, nothing) */
const DIG = { step: 0.022, widest: 0.2 };
/** As in the garden : a click, or the pointer resting `delay` (s) within `still` (m), and a few plants sprout around it */
const BLOOM = { count: 3, reach: 0.14, stagger: 0.14, delay: 1.6, still: 0.02 };
/** The pointer's way : a mark every so often (s) or so far (m) */
const TRAIL_EVERY = 0.05;
const TRAIL_STEP = 0.035;
/** A picture or a label laid on the water : how deep it presses it, all around its edge (m) */
const LANDING = -0.0016;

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
	private readonly depths?: WaterDepths;
	/** The page's title, written in the water */
	private readonly title = new WaterTitle();
	/** What lies under the water's face (the stems), drawn first from the same eye : the water shows it through itself */
	private readonly underScene = new Scene();
	/** All that lives in the water, under its face */
	private readonly life: PondLife;
	private readonly under = new RenderTarget(1, 1, { type: HalfFloatType, depthTexture: new DepthTexture(1, 1) });
	private readonly drifts: SnowDrifts;
	private readonly flora: Flora;
	private readonly fauna: PondFauna;
	/** The frost on the lens, in winter */
	private readonly post: PondPost;
	/** What the air carries, by season */
	private readonly air: PondAir;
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
	/** The GPU took its device back : nothing can be drawn any more */
	private lost = false;
	public onLost?: () => void;
	/** The share of its finest resolution it draws at, and that finest (pixel ratio) */
	private sharpness = 1;
	private finestRatio = 1;
	/** Its frame rate kept, as the garden's : its resolution within what the GPU draws in time */
	private readonly pace: Pace;

	private constructor(
		private readonly renderer: Renderer,
		maps: PondMaps,
		modest: boolean
	) {
		renderer.toneMapping = NoToneMapping;
		renderer.outputColorSpace = SRGBColorSpace;
		renderer.onLost = () => this.fail();
		this.pace = new Pace(
			renderer,
			{
				level: () => this.sharpness,
				least: () =>
					Math.max(LEAST_SHARPNESS, leastRatio(Math.min(window.devicePixelRatio || 1, 2)) / this.finestRatio),
				finest: () => 1,
				set: (sharpness) => this.sharpen(sharpness)
			},
			undefined,
			'pond'
		);
		// (the level it held here last time ; a first time on a phone, its least : at its finest, an iPhone draws it at
		// forty frames a second, scrolled, its first seconds stuttering until its pace brings it down. It refines from there)
		const coarse = (this.handheld = isHandheld());
		this.sharpness = MathUtils.clamp(remembered('pond')?.level ?? (coarse ? 0.6 : 1), LEAST_SHARPNESS, 1);
		// (first : the materials built after it read its map)
		this.shadows = new Shadows();
		this.ripples = new Ripples((world: Vec2) =>
			iceNode(frayedIceField(maps, world, depthNode(world)), pu.iceThreshold)
		);
		this.drifts = new SnowDrifts(maps, this.shadows, this.title);
		this.water = new Mesh(new PlaneGeometry(80, 80));
		this.water.rotation.x = -Math.PI / 2;
		this.water.frustumCulled = false;
		// (its bottom and its sky drawn beforehand, coarser, where the whole of it is too much)
		if (modest) this.depths = new WaterDepths(this.ripples, maps, this.water);
		this.water.material = createWaterMaterial(
			this.ripples,
			maps,
			this.under.texture,
			this.under.depthTexture!,
			this.drifts,
			this.title,
			this.depths?.target.textures
		);
		this.flora = new Flora(this.ripples, maps, this.shadows, this.underScene, this.title);
		this.flora.castShadows();
		this.fauna = new PondFauna(this.ripples, maps, this.flora, this.shadows);
		const world = new Group();
		this.air = new PondAir(maps.noise);
		world.add(this.water, this.drifts.mesh, this.flora.group, this.fauna.group, this.air.mesh);
		this.scene.add(world);
		// (under the face, drawn with the stems : the water veils them)
		this.life = new PondLife(
			this.scene,
			this.underScene,
			this.camera,
			this.ripples,
			this.flora,
			this.shadows,
			maps
		);
		this.post = new PondPost(renderer, this.scene, this.camera, maps);
		// (they cast no shadow : too small and too quick to be seen in it)
		this.shadows.cast(this.air.mesh, null);
		applyLook(styled(this.look, WATER));
		// (its plants, its creatures : grown by `create`, for its season)
		debugScenes.add(this);
	}

	/** For `?debug` : its GPU time and resolution */
	public debugInfo(): DebugInfo | null {
		if (!this.running) return null;
		const canvas = this.renderer.domElement;
		return {
			kind: 'pond',
			gpu: this.gpuTime,
			ratio: this.renderer.getPixelRatio(),
			finest: this.finestRatio,
			sharpness: this.sharpness,
			text: [
				`étang · GPU ${this.gpuTime === null ? 'non mesurable' : `${this.gpuTime.toFixed(1)} ms`}`,
				`${canvas.width}×${canvas.height} (netteté ${(this.sharpness * 100).toFixed(0)} % de ×${this.finestRatio.toFixed(2)})`
			].join('\n')
		};
	}

	/**
	 * `reducedMotion` (the visitor asks for less motion), as in the garden : the season and the night change at once, the
	 * pointer makes nothing sprout nor ripple
	 */
	public static async create(
		canvas: HTMLCanvasElement,
		gpu: { device: GPUDevice | null; vendor: string },
		season: Season = 'spring',
		options: { reducedMotion?: boolean } = {}
	) {
		const renderer = new Renderer({ canvas, device: gpu.device, alpha: true });
		await renderer.init();
		// (the garden's own : loaded once for both)
		const [noise, canopy] = await Promise.all([
			loadTiled(gardenImage('noise'), 4),
			loadTiled(gardenImage('canopy'), 8)
		]);
		const pond = new Pond(renderer, { noise, canopy }, isSmallGPU(gpu.vendor));
		pond.reducedMotion = options.reducedMotion ?? false;
		// (its plants grown kind after kind, a task each : on a slow machine, a long task would hold the page)
		const later = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
		await later();
		const sowing = pond.flora.sowing(season);
		while (!sowing.next().done) await later();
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
			gsap.to(this.change, {
				freeze: winter ? 1 : 0,
				duration: winter ? 5.5 : 4,
				delay: winter ? 0 : 1.2,
				ease: 'sine.inOut'
			});
			gsap.to(this.change, {
				snow: winter ? 1 : 0,
				duration: winter ? 3.5 : 2.2,
				delay: winter ? 2.6 : 0,
				ease: 'sine.inOut'
			});
		}
		this.flora.setSeason(season, animate);
		this.fauna.setSeason(season);
		// (nobody looking : those of the season are there at once ; else the others swim off, the new ones in)
		this.life.setSeason(season, animate && this.running);
	}

	public get isNight() {
		return this.dusk.value > 0.5;
	}

	/** Day or night : the light turns over a few seconds */
	public setNight(night: boolean, animate = true) {
		gsap.killTweensOf(this.dusk);
		if (animate && !this.reducedMotion)
			gsap.to(this.dusk, { value: night ? 1 : 0, duration: DUSK_TIME, ease: 'sine.inOut' });
		else this.dusk.value = night ? 1 : 0;
		this.fauna.setNight(night);
	}

	/** The page's scroll, in screen heights */
	public setScroll(screens: number) {
		this.scroll = screens;
	}

	/** The title the page wants in the water (none : the one there goes), and how much of it has come (0..1) */
	public write(title: Title | null, amount: number) {
		this.title.ask(title, amount);
	}

	/** Something laid on the water (its box on screen, CSS px) : rings leave from all around it */
	public land({ left, top, width, height }: { left: number; top: number; width: number; height: number }) {
		if (this.reducedMotion || !this.running) return;
		const along = [0.2, 0.5, 0.8];
		const edge = along.flatMap((t) => [
			[left + width * t, top],
			[left + width * t, top + height],
			[left, top + height * t],
			[left + width, top + height * t]
		]);
		for (const [x, y] of edge) {
			const hit = this.groundAt(x, y);
			if (hit && iceAt(hit.x, hit.z, pu.iceThreshold.value) < 0.5) this.ripples.push(hit.x, hit.z, 0.04, LANDING);
		}
	}

	public resize(width: number, height: number) {
		this.resized = true;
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
		this.depths?.setSize(this.width * ratio, this.height * ratio);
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

	/** What the camera sees of the water : its middle, the side of a square around it, its edges */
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
		return {
			x: (minX + maxX) / 2,
			z: (minZ + maxZ) / 2,
			extent: Math.max(maxX - minX, maxZ - minZ) * 1.25,
			left: minX,
			right: maxX,
			top: minZ,
			bottom: maxZ
		};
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
		this.camera.position.set(
			x * POND_CAMERA.parallax,
			Math.sin(pitch) * this.distance + y * POND_CAMERA.parallax * 0.6,
			z + Math.cos(pitch) * this.distance
		);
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
		this.life.startle(hit.x, hit.z);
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
			const inside = slots
				.slice(0, Math.min(this.holes, MAX_HOLES))
				.some((hole, i) => Math.hypot(hole.x - x, hole.y - z) < this.holeSizes[i] * 0.7);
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
		if (iceAt(x, z, pu.iceThreshold.value) > 0.2 || this.life.taken(x, z)) return;
		if (this.flora.sprout(this.season, x, z, this.time)) this.ripples.push(x, z, 0.03, -0.0012);
	}

	/** A few plants around (x, z), one after another, on the open water only */
	private bloom(x: number, z: number) {
		for (let i = 0, grown = 0; i < BLOOM.count * 3 && grown < BLOOM.count; i++) {
			const angle = Math.random() * Math.PI * 2;
			const reach = grown === 0 && i === 0 ? 0 : 0.04 + Math.sqrt(Math.random()) * BLOOM.reach;
			const px = x + Math.sin(angle) * reach;
			const pz = z + Math.cos(angle) * reach;
			if (iceAt(px, pz, pu.iceThreshold.value) > 0.2 || this.life.taken(px, pz)) continue;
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
		this.life.hold();
		this.fauna.hold();
	}

	/**
	 * It comes to be, as the garden does : the water first, then its plants (their stems, leaves, flowers), the koi and the
	 * skaters coming in from past the edges
	 */
	public unfold() {
		const quick = this.reducedMotion;
		this.flora.unfold(quick ? 0 : 0.8);
		this.life.enter(quick ? 0 : 2.6);
		this.fauna.enter(quick ? 0 : 3.4);
	}

	/**
	 * Its shaders made beforehand, while the page is quiet : each object drawn alone where it is drawn (the scene's
	 * target, the water's underside), then the sun's pass, the ripples, the drifts and the pass to the screen, one at a
	 * time. Their pipelines are made off the GPU's own thread (`drawnInBackground`) : made on it, a shader compiling would
	 * hold every frame of the garden up. The pond's first frame then makes nothing
	 */
	public async warm(whenQuiet?: () => Promise<void>) {
		if (this.warming) return this.warming;
		this.warming = (async () => {
			const device = (this.renderer.backend as unknown as { device?: GPUDevice }).device;
			const making: Promise<unknown>[] = [];
			const make = (draw: () => void) => void making.push(drawnInBackground(this.renderer, draw));
			const settle = async () => {
				// (hurried : all of them being made at once, a task each, waited for together at the end)
				if (this.hurried) return sleep(0);
				await Promise.all(making.splice(0));
				await device?.queue.onSubmittedWorkDone();
				// (only while the visitor is still : a stutter as they move would be felt)
				await whenQuiet?.();
				await new Promise<void>((resolve) => {
					if (window.requestIdleCallback) window.requestIdleCallback(() => resolve(), { timeout: 250 });
					else setTimeout(resolve, 16);
				});
			};
			const drawn = (root: Object3D) => {
				const list: Object3D[] = [];
				root.traverse((object) => {
					if ((object as Mesh).isMesh || (object as Points).isPoints || (object as Line).isLine)
						list.push(object);
				});
				return list;
			};
			const places: [Scene, RenderTarget][] = [
				[this.scene, this.post.target],
				[this.underScene, this.under]
			];
			if (this.depths) places.push([this.depths.scene, this.depths.target]);
			for (const [scene, target] of places) {
				const all = drawn(scene);
				for (const object of all) {
					if (this.running) return;
					const states = all.map((other) => [other, other.visible, other.frustumCulled] as const);
					const lifted: Object3D[] = [];
					for (let up = object.parent; up && up !== scene; up = up.parent)
						if (!up.visible) {
							up.visible = true;
							lifted.push(up);
						}
					all.forEach((other) => (other.visible = other === object));
					object.frustumCulled = false;
					make(() => {
						const before = this.renderer.getRenderTarget();
						this.renderer.setRenderTarget(target);
						this.renderer.render(scene, this.camera);
						this.renderer.setRenderTarget(before);
					});
					states.forEach(([other, visible, culled]) => {
						other.visible = visible;
						other.frustumCulled = culled;
					});
					lifted.forEach((up) => (up.visible = false));
					await settle();
				}
			}
			const priming = this.shadows.prime(this.renderer, this.scene, [this.water]);
			for (let done = false; !done;) {
				if (this.running) return;
				make(() => (done = !!priming.next().done));
				await settle();
			}
			const view = this.footprint();
			_focus.set(view.x, 0, view.z);
			const steps = [
				() =>
					make(() =>
						this.shadows.update(
							this.renderer,
							this.scene,
							_focus,
							view.extent * 1.3,
							pu.sunDirection.value,
							[this.water]
						)
					),
				() => this.ripples.compile(this.renderer),
				() => this.drifts.compile(this.renderer),
				() => make(() => this.post.render())
			];
			for (const step of steps) {
				if (this.running) return;
				await step();
				await settle();
			}
			await Promise.all(making);
		})().catch((error) => {
			console.error('[Pond] Its shaders could not be made', error);
			this.fail();
		});
		return this.warming;
	}

	private warming: Promise<void> | null = null;
	private hurried = false;

	/**
	 * Its page asked for before all its shaders were made : the rest of them without waiting for quiet, for `most` (ms)
	 * at the longest, what was there before still moving. Started at once, its first frame made them all, the page frozen
	 * (six seconds on an Android phone, whose half-minute of quiet had not gone by)
	 */
	public async hurry(most: number) {
		this.hurried = true;
		await Promise.race([this.warm(), sleep(most)]);
	}

	public start() {
		if (this.running || this.lost) return;
		this.running = true;
		this.last = performance.now();
		void this.renderer.setAnimationLoop(this.draw);
	}

	public stop() {
		this.running = false;
		void this.renderer.setAnimationLoop(null);
	}

	/** On a phone or a tablet, where both scenes at once are too much (`cross`) */
	private readonly handheld: boolean = false;
	private halved = false;
	/** Its canvas given another size, emptied : drawn at the very next frame */
	private resized = false;

	/**
	 * The lawn and the pond both drawn, one opening on the other : there, on a phone, the pond every other frame (a warm
	 * iPhone drew both at forty a second ; its water, slow, shows nothing of it). Whether it is
	 */
	public cross(crossing: boolean) {
		this.halved = crossing && this.handheld;
		return this.halved;
	}

	private fail() {
		if (this.lost) return;
		this.lost = true;
		this.stop();
		this.onLost?.();
	}

	private readonly draw = () => {
		try {
			this.frame();
		} catch (error) {
			console.error('[Pond]', error);
			this.fail();
		}
	};

	private frame() {
		const now = performance.now();
		const elapsed = (now - this.last) / 1000;
		if (this.halved && elapsed < 1 / 40 && !this.resized) return;
		this.resized = false;
		const delta = Math.min(elapsed, 0.1);
		this.last = now;
		this.pace.beat(elapsed);
		this.pace.frame(elapsed);
		this.time += delta;
		pu.time.value = this.time;

		// The season changing, the night falling : its look, the ice setting or thawing
		if (this.change.t < 1 || this.look !== POND_LOOKS[this.season] || this.dusk.value !== this.applied) {
			this.look =
				this.change.t >= 1
					? POND_LOOKS[this.season]
					: mixLook(this.from, POND_LOOKS[this.season], this.change.t);
			this.applied = this.dusk.value;
			pu.night.value = this.dusk.value;
			const look = styled(this.look, WATER);
			applyLook(this.dusk.value > 0 ? mixLook(look, nightOf(look), this.dusk.value) : look);
		}
		pu.iceThreshold.value = this.change.freeze > 0.001 ? iceThreshold(this.change.freeze) : 2;
		pu.snow.value = this.change.snow;

		this.shown = MathUtils.damp(this.shown, this.scroll, 8, delta);
		this.title.update(delta, this.width, this.height, this.shown, this.viewHeight);
		const omega = Math.PI * 2 * POND_CAMERA.parallaxFrequency;
		for (const axis of ['x', 'y'] as const) {
			const accel =
				(this.leanTarget[axis] - this.lean[axis]) * omega * omega - this.leanVelocity[axis] * 2 * omega;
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
							if (iceAt(x, z, pu.iceThreshold.value) < 0.5)
								this.ripples.push(x, z, 0.025, strength / Math.sqrt(steps));
						}
						this.fauna.near(hit.x, hit.z);
						this.life.near(hit.x, hit.z);
						this.flora.sweep(this.previous.x, this.previous.z, hit.x, hit.z, speed);
						if (pu.snow.value > 0.01) this.drifts.stroke(this.previous.x, this.previous.z, hit.x, hit.z);
						// (its way marked : the plants it passes give way, and spring back)
						this.markClock += delta;
						if (!this.hasMark) {
							this.lastMark.copy(this.previous);
							this.hasMark = true;
						}
						if (this.markClock > TRAIL_EVERY || hit.distanceTo(this.lastMark) > TRAIL_STEP)
							this.mark(hit, speed);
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
		this.life.update(
			delta,
			this.time,
			view,
			this.pointerOn && this.hadPrevious ? this.previous : null,
			this.reducedMotion
		);
		const otter = this.life.passing;
		if (otter) this.fauna.makeWay(otter.x, otter.z);
		this.flora.update(delta, this.time);
		this.flora.look(view);
		this.ripples.update(this.renderer, delta, view.x, view.z);
		// (wider than the view : seen in perspective, the far edge of the screen takes in more than its footprint)
		this.drifts.update(this.renderer, delta, view.x, view.z, view.extent * 1.45);
		_focus.set(view.x, 0, view.z);
		this.shadows.update(this.renderer, this.scene, _focus, view.extent * 1.3, pu.sunDirection.value, [this.water]);
		this.renderUnder();
		this.depths?.render(this.renderer, this.camera);
		// (the frost creeps in with the snow, and the pointer wipes it)
		this.post.update(
			delta,
			this.change.snow,
			this.pointerOn ? { x: this.pointer.x / this.width, y: this.pointer.y / this.height } : null
		);
		// (always through its pass : one set of shaders, made beforehand, whether the frost or the shore's round is on or not)
		this.post.render();
	}

	private sharpen(sharpness: number) {
		this.sharpness = sharpness;
		this.resize(this.width, this.height);
	}

	/** The GPU's own time per frame (ms), where the device can tell it */
	public get gpuTime() {
		return this.pace.gpuTime;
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
		debugScenes.delete(this);
		this.post.dispose();
		this.air.dispose();
		gsap.killTweensOf(this.change);
		gsap.killTweensOf(this.dusk);
		this.ripples.dispose();
		this.title.dispose();
		this.drifts.dispose();
		this.shadows.dispose();
		this.flora.dispose();
		this.fauna.dispose();
		this.life.dispose();
		this.water.geometry.dispose();
		this.depths?.dispose();
		this.renderer.dispose();
	}
}
