import gsap from 'gsap';
import {
	Color,
	LinearMipmapLinearFilter,
	MathUtils,
	type Mesh,
	NoColorSpace,
	type NodeMaterial,
	PerspectiveCamera,
	Plane,
	Raycaster,
	RepeatWrapping,
	Scene,
	TextureLoader,
	TimestampQuery,
	Vector2,
	Vector3,
	Vector4
} from 'three/webgpu';

import { Wind } from './world/Wind';
import { DUSK_TIME } from './dusk';
import { Renderer } from './Renderer';
import { CAMERA, FIELD, PATH, QUALITY_SETTINGS, type Quality, WIND, meadowRadius, leastRatio } from './config';
import { type GardenItem, dwell } from './layout';
import { Post } from './post/Post';
import { insideQuad } from './quad';
import { SEASON_LOOKS, SPECIES, type Season, type SeasonLook, airWeights, mixLooks } from './seasons';
import { FALL_BAND, GROWTH_BAND, MAX_GLOWS, SEASON_BAND, canopy, noise, seasonUniforms, setSeasonUniforms, u } from './shared';
import { Air } from './world/Air';
import { Fauna } from './world/Fauna';
import { Field } from './world/Field';
import { Grass } from './world/Grass';
import { Ground } from './world/Ground';
import { Litter, setLeaves, setMeadow } from './world/Litter';
import { Prints, SURROUNDINGS_START, type ScreenQuad } from './world/Prints';
import { Snow } from './world/Snow';
import { disposeAtlases, loadAtlases } from './world/atlases';

export type { GardenItem, ScreenQuad };

export type GardenOptions = {
	quality?: Quality;
	/** A small GPU starts with less */
	gpu?: { vendor: string; architecture: string };
	reducedMotion?: boolean;
	season: Season;
	onFrame?: (quads: ScreenQuad[]) => void;
	onHover?: (index: number | null) => void;
	onLost?: () => void;
	/** Nearly the whole screen : the site's buttons may come */
	onGrown?: (grown: boolean) => void;
};

type DayLight = {
	sun: [number, number, number];
	sunPower: number;
	sunHeight: number;
	sky: [number, number, number];
	skyPower: number;
	bounce: [number, number, number];
	exposure: number;
	shade: number;
	bare: number;
};

const DAYS: Record<Season, DayLight> = {
	spring: {
		sun: [1.0, 0.9, 0.74],
		sunPower: 2.5,
		sunHeight: 0.62,
		sky: [0.5, 0.62, 0.8],
		skyPower: 0.46,
		bounce: [0.22, 0.3, 0.1],
		exposure: 0.92,
		shade: 0.24,
		bare: 0
	},
	summer: {
		sun: [1.0, 0.86, 0.6],
		sunPower: 2.9,
		sunHeight: 0.78,
		sky: [0.5, 0.58, 0.7],
		skyPower: 0.42,
		bounce: [0.3, 0.3, 0.1],
		exposure: 0.88,
		shade: 0.16,
		bare: 0
	},
	autumn: {
		sun: [1.0, 0.7, 0.38],
		sunPower: 2.9,
		sunHeight: 0.36,
		sky: [0.5, 0.5, 0.62],
		skyPower: 0.36,
		bounce: [0.34, 0.24, 0.1],
		exposure: 0.95,
		shade: 0.22,
		bare: 0.3
	},
	winter: {
		sun: [1.0, 0.86, 0.7],
		sunPower: 2.1,
		sunHeight: 0.33,
		sky: [0.5, 0.62, 0.86],
		skyPower: 0.5,
		bounce: [0.2, 0.22, 0.26],
		exposure: 0.82,
		shade: 0.34,
		bare: 1
	}
};

const DUSK = {
	sunColor: new Color(0.55, 0.66, 1.0).multiplyScalar(0.5),
	skyColor: new Color(0.16, 0.22, 0.42).multiplyScalar(0.62),
	bounceColor: new Color(0.06, 0.07, 0.1).multiplyScalar(0.5),
	sun: new Vector3(-0.3, 0.62, -0.5).normalize(),
	exposure: 1.05
};

/** Shadows fall the same small way aside whatever the sun's height */
const SHADOW_REACH = 1;

/** The inner front withdraws from the centre, the outer one spreads from it */
const GROWTH = { full: -0.65, bare: 1.2 };
const SPREAD = { none: -0.15, full: 1.6 };
/** The 404 meadow's outer front : thin, a clean round edge */
const MEADOW_BAND = 0.05;
const SEASON_TIME = 8;
const REST_DELAY = 1.6;
const SOW_STEP = 0.2;
const FRONT_IDLE = -1000;
/** GPU busy over `busy` of a frame : draw smaller, to about `eased` ; under `spare`, finer again. No GPU timings : frames `late` */
const LOAD = { busy: 0.85, eased: 0.6, spare: 0.45, late: 1.2, onPace: 1.06 };
const LAWN_LIFE = 16;
const SPREAD_DURATION = 4.2;
/** It covers nearly all the screen by then, slowing to its edges */
const GROWN_AT = 0.5;
const LEAF_FALL = 34;
/** A small GPU halves its pace after this long untouched (ms), to save the battery */
const REST_AFTER = 2500;
/** A frame this long (s) is a hitch (a shader compiled, a tab coming back), not the GPU's pace */
const HITCH = 0.1;
/** Until the last leaves have come down there (units) */
const FRONT_PAST = SEASON_BAND * FALL_BAND + 1.6;

const _ray = new Raycaster();
const _plane = new Plane(new Vector3(0, 1, 0), -0.22);
const _hit = new Vector3();
const _ndc = new Vector2();
const _project = new Vector3();
const _target = new Vector3();
/** Scratch vectors : nothing allocated every frame */
const _still = new Vector2();
const _toward = new Vector3();
/** The window in the gloss of a print held up in front : how much it lifts its photo (linear) */
const PRINT_GLOSS = 0.03;
const _strokeFrom = new Vector2();
const _strokeTo = new Vector2();
const _airWeights: number[] = [];

const SMALL_GPUS = /intel|qualcomm|arm|img|imagination|samsung|mediatek|broadcom/;

const detectQuality = (gpu?: GardenOptions['gpu']): Quality => {
	const coarse = matchMedia('(pointer: coarse)').matches;
	const cores = navigator.hardwareConcurrency ?? 4;
	// (saveData : a device sparing itself)
	const sparing = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
	if (coarse || sparing || cores < 6 || (gpu && SMALL_GPUS.test(gpu.vendor.toLowerCase()))) return 'low';
	return 'high';
};

/** The garden : a lawn the project prints lie in, along a path the scroll follows. Adapts its resolution to keep its frame rate. */
export class Garden {
	/** Where the eye stands : degrees from the horizon, the lens's field */
	private readonly view: { pitch: number; fov: number } = { pitch: CAMERA.pitch, fov: CAMERA.fov };
	public readonly camera = new PerspectiveCamera(CAMERA.fov, 1, 0.1, 80);
	public readonly prints: Prints;
	public season: Season;
	public dusk = false;
	private readonly scene = new Scene();
	private readonly field: Field;
	private readonly wind: Wind;
	private readonly grass: Grass;
	private readonly ground: Ground;
	private readonly leaves: Litter;
	private readonly flowers: Litter | null;
	private readonly snow: Snow;
	private readonly air: Air;
	private readonly post: Post;
	private readonly quality: Quality;
	private readonly reducedMotion: boolean;
	private readonly maxPixelRatio: number;
	private pixelRatio: number;
	private density = 1;
	private width = 1;
	private height = 1;

	private progress = 0;
	private position = 0;
	private count = 0;
	private readonly pointer = new Vector2();
	private readonly pointerSmooth = new Vector2();
	private readonly pointerVelocity = new Vector2();
	private readonly sway = new Vector2();
	private pointerActive = false;
	private readonly pointerGround = new Vector3();
	private pointerGroundValid = false;
	private pointerSpeed = 0;
	private restTime = 0;
	private rested = false;
	private sowing = false;
	private readonly sownAt = new Vector3();
	private sownValid = false;
	private hovered: number | null = null;
	private hoveredTag: number | null = null;
	private hoveredNote: number | null = null;
	/** Its prints sent off to a project : the path holds still under them (the page may scroll as it goes) */
	private still = false;
	/** Where the path holds while `still` */
	private stillAt = 0;
	private readonly noteCursor = new Vector2();
	private quads: ScreenQuad[] = [];
	private readonly footprint = { min: new Vector2(), size: new Vector2(10, 8) };
	private distance = 6;
	private focusDistance = 5;
	/** The camera keeps to the path's middle, never swaying sideways */
	private pathX = 0;

	private running = false;
	private time = 0;
	private last = 0;
	private lastTick = 0;
	private vsync = 1 / 60;
	private frameTimes = 0;
	private frameCount = 0;
	private worstFrame = 0;
	private slowSeconds = 0;
	/** Frames past `HITCH` one after the other */
	private hitches = 0;
	/** Made finer lately, from this size : on trial for a few seconds, back to it at once if the frames slow down */
	private raisedFrom: number | null = null;
	private trialSeconds = 0;
	private spareSeconds = 0;
	private gpuTime: number | null = null;
	private measuring = false;
	/** The finest it was too slow at : never tried again without GPU timings */
	private ceiling = Infinity;
	private proven = false;
	private readonly meter: HTMLElement | null = null;
	private readonly airWeights: Record<string, number> = {};
	private calm = 0;
	private lampPlaced = false;
	/** Winter's rime on the prints, as it comes and goes (0..1) */
	private rime = 0;
	private readonly fauna: Fauna;
	private readonly duskState = { value: 0 };
	private readonly day: DayLight;
	/** Tweened here, copied to their uniforms (gsap can't tween a TSL node) */
	private readonly tweens = {
		reveal: 1,
		front: FRONT_IDLE,
		fall: FRONT_IDLE,
		growth: GROWTH.full,
		spread: SPREAD.none,
		meadow: 0,
		band: GROWTH_BAND,
		vignette: 0
	};
	private fromLook: SeasonLook;
	private frontEnd = 20;
	private lost = false;
	private lightTween: gsap.core.Tween | null = null;
	private frontTween: gsap.core.Tween | null = null;
	private opened = false;
	/** Its prints, since they were last set, have been called in by `open` */
	private called = false;
	public get isOpen() {
		return this.called;
	}
	private aired = 0;
	private lawnLife = 0;
	private activeAt = 0;
	private queuedSeason: Season | null = null;
	private leafSeason: Season;
	private meadowing = false;
	private meadowFrom = SPREAD.none;
	/** Kept while the lawn draws in and spreads again : leaves and flowers go only as its edge passes them */
	private lifeHeld = false;
	private spreadCall: gsap.core.Tween | null = null;
	private grownCall: gsap.core.Tween | null = null;
	private grown = false;

	private constructor(
		private readonly renderer: Renderer,
		private readonly options: GardenOptions
	) {
		this.quality = options.quality ?? detectQuality(options.gpu);
		this.reducedMotion = options.reducedMotion ?? false;
		const settings = QUALITY_SETTINGS[this.quality];
		this.maxPixelRatio = Math.min(devicePixelRatio, settings.pixelRatio);
		this.pixelRatio = this.maxPixelRatio;
		this.season = options.season;
		this.fromLook = SEASON_LOOKS[this.season];

		setSeasonUniforms('from', SEASON_LOOKS[this.season]);
		setSeasonUniforms('to', SEASON_LOOKS[this.season]);
		setMeadow('from', this.season);
		setMeadow('to', this.season);
		this.leafSeason = this.season;
		setLeaves('from', this.season);
		setLeaves('to', this.season);
		u.front.value = FRONT_IDLE;
		u.fallFront.value = FRONT_IDLE;
		u.fallLife.value = 1;
		airWeights(this.season).forEach((weight, index) => (this.airWeights[SPECIES[index]] = weight));
		this.day = structuredClone(DAYS[this.season]);
		this.applyLight(0);
		u.windDirection.value.set(Math.cos(WIND.direction), Math.sin(WIND.direction));

		this.field = new Field();
		this.wind = new Wind();
		const inputs = { press: this.field.press, trail: () => this.field.trail, track: () => this.field.track, wind: this.wind };
		this.ground = new Ground(this.field.press);
		this.grass = new Grass(inputs, settings.density);
		this.leaves = new Litter('leaves', inputs);
		this.flowers = new Litter('flowers', inputs, 1, this.quality === 'high');
		this.snow = new Snow(inputs);
		void loadAtlases(this.quality === 'high');
		this.air = new Air(this.quality === 'high' ? 26 : 18, this.quality === 'high' ? 260 : 140, inputs);
		this.fauna = new Fauna(this.season, inputs.trail, this.wind);
		this.prints = new Prints(renderer.getMaxAnisotropy());
		this.prints.onLanded((x, z) => {
			this.field.impulse(x, z, 0.75, 0.45);
		});

		this.scene.add(
			this.ground.mesh,
			this.grass.mesh,
			this.leaves.mesh,
			this.leaves.shadows!,
			this.snow.mesh,
			this.air.mesh,
			this.air.fireflies,
			this.air.resting,
			this.air.motes,
			this.fauna.group,
			this.fauna.bedsMesh,
			this.prints.group
		);
		if (this.flowers) this.scene.add(this.flowers.mesh);
		if (this.flowers?.shadows) this.scene.add(this.flowers.shadows);
		this.scene.background = u.paper.value;

		this.post = new Post(renderer, this.scene, this.camera, { taps: settings.dofTaps, samples: settings.samples });
		if (this.reducedMotion) u.windStrength.value = 0.35;

		document.addEventListener('visibilitychange', this.onVisibility);
		renderer.onLost = () => this.fail();

		// `?perf` (kept for the visit) : frame rate, GPU time, resolution, photo memory
		try {
			if (new URLSearchParams(location.search).has('perf')) sessionStorage.setItem('garden-perf', '1');
			if (sessionStorage.getItem('garden-perf')) {
				this.meter = document.createElement('pre');
				this.meter.style.cssText =
					'position:fixed;left:8px;bottom:8px;z-index:99999;margin:0;padding:6px 8px;font:11px/1.45 ui-monospace,monospace;color:#fff;background:rgba(0,0,0,.72);pointer-events:none;white-space:pre';
				document.body.append(this.meter);
			}
		} catch {
		}
	}

	public static async create(canvas: HTMLCanvasElement, device: GPUDevice, options: GardenOptions) {
		const renderer = new Renderer({ canvas, device });
		await renderer.init();

		const map = await new TextureLoader().loadAsync('/assets/garden/noise.webp');
		map.wrapS = map.wrapT = RepeatWrapping;
		map.colorSpace = NoColorSpace;
		map.minFilter = LinearMipmapLinearFilter;
		map.generateMipmaps = true;
		map.anisotropy = 4;
		noise.texture = map;

		const shade = await new TextureLoader().loadAsync('/assets/garden/canopy.webp');
		shade.wrapS = shade.wrapT = RepeatWrapping;
		shade.colorSpace = NoColorSpace;
		shade.minFilter = LinearMipmapLinearFilter;
		shade.generateMipmaps = true;
		shade.anisotropy = 8;
		canopy.texture = shade;

		const garden = new Garden(renderer, options);
		if (import.meta.env.DEV) (window as Window & { gardenShared?: unknown }).gardenShared = { u, canopy };
		garden.resize();
		await garden.warm();
		return garden;
	}

	public get tier() {
		return this.quality;
	}

	public setItems(items: GardenItem[]) {
		this.called = false;
		this.still = false;
		this.count = items.length;
		this.prints.setItems(items);
		this.prints.setScreen(this.portrait, this.unitPixels());
		this.computePathX();
	}

	/** Where the print `index` lies on screen (its sheet's corners, and its photo's) once the path rests on it */
	public restingSheet(index: number) {
		if (index < 0 || index >= this.count) return null;
		// (the camera's drift as it is now : it barely moves meanwhile)
		this.placeCamera(this.focusPoint(dwell(index)), this.sway, 0);
		this.camera.updateMatrixWorld();
		return this.prints.landing(index, this.camera);
	}

	public landing() {
		if (!this.count) return null;
		const front = MathUtils.clamp(Math.round(this.progress), 0, this.count - 1);
		this.placeCamera(this.focusPoint(), _still.set(0, 0), 0);
		this.camera.updateMatrixWorld();
		return this.prints.landing(front, this.camera)?.points ?? null;
	}

	/**
	 * How the print held up in front shows its photo, in linear light (as `paperMaterial` lights it) : the warm cast of
	 * the instant film, the light of the day (or the lamp's, by night), and the window in its gloss lifting its blacks
	 */
	public printLook() {
		const dusk = u.dusk.value;
		const day = [
			MathUtils.lerp(1.02, 1.03, dusk),
			MathUtils.lerp(1.0, 0.96, dusk),
			MathUtils.lerp(0.97, 0.86, dusk)
		];
		this.camera.getWorldDirection(_toward).negate();
		const facing = MathUtils.clamp(_toward.dot(u.sunDirection.value) * 0.5 + 0.5, 0, 1);
		const light = MathUtils.lerp(MathUtils.lerp(0.86, 1.03, facing), 1, dusk);
		const film = [1, 0.985, 0.95];
		return {
			gain: day.map((value, i) => value * light * film[i]) as [number, number, number],
			lift: day.map((value) => 0.004 + value * PRINT_GLOSS) as [number, number, number]
		};
	}

	public photoUrl(index: number) {
		return this.prints.sourceOf(index);
	}

	public preload(timeout = 3000) {
		const front = MathUtils.clamp(Math.round(this.progress), 0, Math.max(0, this.count - 1));
		return Promise.race([this.prints.preload(front), new Promise<void>((done) => setTimeout(done, timeout))]);
	}

	/** The photo of the print `index`, there (or `timeout` passed) */
	public ready(index: number, timeout = 2500) {
		return Promise.race([this.prints.preload(index), new Promise<void>((done) => setTimeout(done, timeout))]);
	}

	public setProgress(progress: number, immediate = false) {
		const next = MathUtils.clamp(progress, 0, Math.max(0, this.count - 1));
		if (next !== this.progress) this.activeAt = performance.now();
		this.progress = next;
		if (immediate) this.position = dwell(this.progress);
	}

	public setPointer(x: number, y: number, active = true) {
		this.pointer.set((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1);
		this.pointerActive = active;
		this.activeAt = performance.now();
	}

	/** The lawn all over the screen, all there : only then are flowers planted (nothing kept from before, to come at once) */
	private get lawnEverywhere() {
		return this.opened && !this.meadowing && this.tweens.spread >= SPREAD.full - 1e-3;
	}

	/** Held down, the pointer sows flowers as it moves */
	public setSowing(sowing: boolean) {
		this.sowing = sowing && !this.reducedMotion;
		this.sownValid = false;
	}

	/** On a picture : its index ; on the lawn, a bed of flowers grows there */
	public click(x: number, y: number) {
		const picked = this.pickAt(x, y);
		if (picked) return picked.index;
		const point = this.groundAt(x, y);
		if (point && !this.reducedMotion) {
			this.field.impulse(point.x, point.z, 0.62, 0.5);
			if (this.lawnEverywhere) this.fauna.plant(point.x, point.z);
		}
		return null;
	}

	/** The print in front falls ; the lawn spreads from it as its note and pictures slide out ; the other prints come in */
	public open(delay = 0) {
		this.opened = true;
		this.called = true;
		gsap.killTweensOf(this.tweens, 'reveal,growth,spread,vignette');
		this.stopSpread();
		// (the camera never travels while the print falls)
		this.position = dwell(this.progress);
		const start = delay;
		this.tweens.reveal = 0;
		this.tweens.spread = SPREAD.none;
		this.tweens.vignette = 0;
		this.tweens.growth = GROWTH.full;
		if (this.reducedMotion) {
			this.tweens.spread = SPREAD.full;
			gsap.to(this.tweens, { reveal: 1, vignette: 1, duration: 0.6, delay: start });
			this.growIn(start + 0.6);
			return;
		}
		gsap.to(this.tweens, { reveal: 1, duration: 0.6, delay: start, ease: 'sine.out' });
		this.prints.drop(this.position, start);
		// (from the print's hidden edge, not its middle : lawn and pictures start softly together)
		this.spreadCall = gsap.delayedCall(start + SURROUNDINGS_START, () => {
			this.tweens.spread = Math.max(this.tweens.spread, this.frontEdge());
			gsap.to(this.tweens, { spread: SPREAD.full, duration: SPREAD_DURATION, ease: 'power2.out' });
			gsap.to(this.tweens, { vignette: 1, duration: SPREAD_DURATION, ease: 'sine.inOut' });
			this.growIn(SPREAD_DURATION);
		});
	}

	private stopSpread() {
		this.spreadCall?.kill();
		this.grownCall?.kill();
		this.setGrown(false);
	}

	private growIn(duration: number) {
		this.grownCall?.kill();
		this.grownCall = gsap.delayedCall(duration * GROWN_AT, () => this.setGrown(true));
	}

	private setGrown(grown: boolean) {
		if (grown === this.grown) return;
		this.grown = grown;
		this.options.onGrown?.(grown);
	}

	/**
	 * The 404 meadow : a round of lawn, its prints held above the screen, until `fall` lets them down. `grow` false :
	 * no lawn yet (the loader still over it), the round only grows at `growMeadow`
	 */
	public meadow(grow = true) {
		this.opened = true;
		// (already drawn in by `shrink` : it stays, its prints held up there)
		if (this.meadowing && this.meadowFrom !== SPREAD.none) {
			this.prints.hold(this.progress);
			return;
		}
		this.position = dwell(this.progress);
		gsap.killTweensOf(this.tweens, 'reveal,growth,spread,vignette');
		this.stopSpread();
		this.meadowFrom = SPREAD.none;
		this.lifeHeld = false;
		Object.assign(this.tweens, {
			reveal: 1,
			growth: GROWTH.full,
			spread: SPREAD.none,
			vignette: 0,
			meadow: 0,
			band: MEADOW_BAND
		});
		this.meadowing = true;
		if (grow) this.growMeadow(0.2);
		this.prints.hold(this.position);
	}

	/** The meadow's round grows from nothing (once : already growing or grown, it is left as it is) */
	public growMeadow(delay = 0) {
		const growing = gsap.getTweensOf(this.tweens).some((tween) => 'meadow' in tween.vars);
		if (!this.meadowing || this.meadowFrom !== SPREAD.none || this.tweens.meadow > 0 || growing) return;
		gsap.to(this.tweens, { meadow: 1, duration: this.reducedMotion ? 0 : 1.8, ease: 'power3.out', delay });
	}

	/** Home → 404 : the lawn draws in to the meadow's round instead of withdrawing, as its prints fly off */
	public shrink() {
		this.opened = true;
		gsap.killTweensOf(this.tweens, 'reveal,growth,spread,vignette,meadow,band');
		this.stopSpread();
		this.progress = MathUtils.clamp(Math.round(this.progress), 0, Math.max(0, this.count - 1));
		// (beyond the screen's farthest corner the drawing in would not be seen)
		this.meadowFrom = Math.min(this.tweens.spread, 1 + this.tweens.band);
		this.meadowing = true;
		this.lifeHeld = true;
		Object.assign(this.tweens, { reveal: 1, growth: GROWTH.full, meadow: 0 });
		this.prints.dismiss();
		this.fauna.leave(this.camera);
		gsap.to(this.tweens, { vignette: 0, duration: 1.2, ease: 'sine.inOut' });
		gsap.to(this.tweens, { band: MEADOW_BAND, duration: 1.2, ease: 'sine.inOut' });
		return new Promise<void>((resolve) => {
			gsap.to(this.tweens, { meadow: 1, duration: 1.6, ease: 'power2.inOut', onComplete: resolve });
		});
	}

	public fall() {
		this.meadowing = false;
		this.meadowFrom = SPREAD.none;
		gsap.killTweensOf(this.tweens, 'meadow');
		this.prints.drop(this.position, 0);
		this.fauna.wake();
		this.stopSpread();
		this.spreadCall = gsap.delayedCall(SURROUNDINGS_START, () => {
			gsap.to(this.tweens, { spread: SPREAD.full, duration: SPREAD_DURATION, ease: 'power2.out' });
			gsap.to(this.tweens, { band: GROWTH_BAND, duration: 1.6, ease: 'sine.inOut' });
			gsap.to(this.tweens, { vignette: 1, duration: SPREAD_DURATION, ease: 'sine.inOut' });
			this.growIn(SPREAD_DURATION);
		});
	}

	/**
	 * Back from the pond : the lawn spreads from the middle as the pond withdraws (from the same round), the prints
	 * falling once it is well out, no paper first
	 */
	public emerge() {
		this.opened = true;
		this.called = true;
		this.meadowing = false;
		this.meadowFrom = SPREAD.none;
		this.lifeHeld = false;
		gsap.killTweensOf(this.tweens, 'reveal,growth,spread,vignette,meadow');
		this.stopSpread();
		this.position = dwell(this.progress);
		Object.assign(this.tweens, { reveal: 1, growth: GROWTH.full, spread: SPREAD.none, vignette: 0, band: GROWTH_BAND });
		this.fauna.wake();
		// (as slowly as the 404's meadow opens on the home)
		const duration = this.reducedMotion ? 0.3 : SPREAD_DURATION;
		gsap.to(this.tweens, { spread: SPREAD.full, duration, ease: 'power2.out' });
		gsap.to(this.tweens, { vignette: 1, duration, ease: 'sine.inOut' });
		this.growIn(duration);
		this.prints.drop(this.position, this.reducedMotion ? 0 : duration * 0.3);
	}

	/** The lawn's round on screen (CSS px) : `LawnCircle` */
	public lawnCircle() {
		const center = u.growthCenter.value;
		const reach = u.growthReach.value * (this.height / 2);
		return {
			x: ((center.x + 1) / 2) * this.width,
			y: ((1 - center.y) / 2) * this.height,
			// (this frame's, not the last one drawn's : its round never lags behind the lawn's)
			inner: this.tweens.growth * reach,
			outer: this.tweens.spread * reach,
			band: u.growthBand.value * reach
		};
	}

	/**
	 * `taken` : the print whose photo flies to its project page (its sheet is gone). `slow` : to the pond, withdrawing as
	 * slowly as the 404's meadow opens
	 */
	public leave(taken: number | null = null, slow = false) {
		this.meadowing = false;
		this.meadowFrom = SPREAD.none;
		this.lifeHeld = false;
		this.fauna.wake();
		this.tweens.band = GROWTH_BAND;
		gsap.killTweensOf(this.tweens, 'growth,spread,vignette,meadow');
		this.stopSpread();
		if (!this.reducedMotion) this.prints.dismiss(taken);
		const duration = this.reducedMotion ? 0.3 : slow ? SPREAD_DURATION : 1.3;
		gsap.to(this.tweens, { vignette: 0, duration, ease: 'sine.inOut' });
		return new Promise<void>((resolve) => {
			gsap.to(this.tweens, { growth: GROWTH.bare, duration, ease: slow ? 'power2.out' : 'power2.inOut', onComplete: resolve });
		});
	}

	/**
	 * The prints leave, the lawn stays (a project page lies veiled over it). `toward` : the print opened, which the
	 * path glides on to as on any snap, under the picture flying off it : back home, the lawn already lies there
	 */
	public scatter(taken: number | null = null, toward: number | null = null) {
		this.still = true;
		this.stillAt = this.position;
		gsap.killTweensOf(this, 'stillAt');
		if (toward !== null) {
			const goal = dwell(MathUtils.clamp(toward, 0, Math.max(0, this.count - 1)));
			const distance = Math.abs(goal - this.position);
			// (the home's own snap : `HomeGarden`'s `settle`)
			if (distance > 1e-3)
				gsap.to(this, {
					stillAt: goal,
					duration: this.reducedMotion ? 0 : Math.min(2.2, 1.3 + distance),
					ease: 'sine.inOut'
				});
		}
		this.prints.dismiss(taken);
	}

	/** The print `index` is gone at once : its photo flies to its project page */
	public take(index: number) {
		this.prints.take(index);
	}

	/** Back home from a project : `taken` lies in place unseen while its picture flies back onto it */
	public settle(taken: number) {
		this.still = false;
		this.opened = true;
		this.position = dwell(this.progress);
		this.prints.settle(this.position, taken);
	}

	/** The print laid by `settle` shows (its picture has landed on it) */
	public reveal(index: number) {
		this.prints.reveal(index);
	}

	public gather(delay = 0) {
		this.still = false;
		this.opened = true;
		this.position = dwell(this.progress);
		this.prints.drop(this.position, delay);
	}

	/** The lawn without prints, under a veiled project page : `spread` false holds it, true spreads it */
	public bare(spread: boolean) {
		this.meadowing = false;
		this.meadowFrom = SPREAD.none;
		this.lifeHeld = false;
		this.position = dwell(this.progress);
		this.prints.dismiss();
		if (!spread) {
			gsap.killTweensOf(this.tweens, 'reveal,growth,spread,vignette,meadow');
			this.stopSpread();
			Object.assign(this.tweens, { reveal: 1, growth: GROWTH.full, spread: SPREAD.none, vignette: 0, band: GROWTH_BAND });
			return;
		}
		this.opened = true;
		this.fauna.wake();
		gsap.to(this.tweens, { spread: SPREAD.full, duration: this.reducedMotion ? 0.6 : SPREAD_DURATION, ease: 'power2.out' });
		gsap.to(this.tweens, { vignette: 1, duration: this.reducedMotion ? 0.6 : SPREAD_DURATION, ease: 'sine.inOut' });
		this.growIn(this.reducedMotion ? 0.6 : SPREAD_DURATION);
	}

	/** Asked for while one is still coming, it waits for it to end : the lawn never jumps */
	public setSeason(season: Season, animate = true) {
		if (animate && !this.reducedMotion && this.tweens.front > FRONT_IDLE + 1) {
			this.queuedSeason = season;
			this.frontTween?.timeScale(3);
			return;
		}
		this.queuedSeason = null;
		if (season === this.season) return;
		const running = this.tweens.front > FRONT_IDLE + 1;
		const from = running
			? mixLooks(
					this.fromLook,
					SEASON_LOOKS[this.season],
					MathUtils.clamp((this.frontEnd - this.tweens.front) / (this.frontEnd + FRONT_PAST), 0, 1)
				)
			: SEASON_LOOKS[this.season];
		this.fromLook = from;
		setSeasonUniforms('from', from);
		setSeasonUniforms('to', SEASON_LOOKS[season]);
		setMeadow('from', this.season);
		setMeadow('to', season);
		this.season = season;
		const origin = this.focusPoint();
		u.frontOrigin.value.set(origin.x, origin.y);
		const weights = Object.fromEntries(airWeights(season).map((weight, index) => [SPECIES[index], weight]));
		this.fauna.setSeason(season);
		gsap.killTweensOf(this.tweens, 'front');
		gsap.killTweensOf(this.airWeights);
		this.lightTween?.kill();
		const light = DAYS[season];
		if (!animate || this.reducedMotion) {
			this.tweens.front = FRONT_IDLE;
			this.turnLeaves(false);
			Object.assign(this.airWeights, weights);
			Object.assign(this.day, structuredClone(light));
			this.applyLight();
			this.fauna.wither(() => 0);
			return;
		}
		const before = structuredClone(this.day);
		const turn = { t: 0 };
		const blend = (a: number, b: number) => MathUtils.lerp(a, b, turn.t);
		this.lightTween = gsap.to(turn, {
			t: 1,
			duration: 5,
			ease: 'sine.inOut',
			onUpdate: () => {
				for (const key of ['sun', 'sky', 'bounce'] as const)
					this.day[key] = before[key].map((value, i) => blend(value, light[key][i])) as [
						number,
						number,
						number
					];
				for (const key of ['sunPower', 'sunHeight', 'skyPower', 'exposure', 'shade', 'bare'] as const)
					this.day[key] = blend(before[key], light[key]);
				this.applyLight();
			}
		});
		const far = this.farthest();
		this.frontEnd = far;
		this.tweens.front = this.frontEnd;
		// The last season's flowers close as the front reaches them
		this.fauna.wither((x, z) => {
			const reached = (far - Math.hypot(x - origin.x, z - origin.y)) / (far + FRONT_PAST);
			return SEASON_TIME * (2 / Math.PI) * Math.asin(MathUtils.clamp(reached, 0, 1)) - 0.5;
		});
		this.frontTween = gsap.to(this.tweens, {
			front: -FRONT_PAST,
			duration: SEASON_TIME,
			ease: 'sine.out',
			onComplete: () => {
				this.tweens.front = FRONT_IDLE;
				const queued = this.queuedSeason;
				this.queuedSeason = null;
				if (queued) this.setSeason(queued);
			}
		});
		this.turnLeaves(true);
		gsap.to(this.airWeights, { ...weights, duration: 4.5, ease: 'sine.inOut' });
	}

	/** The leaves turn after the lawn, on a slower front of their own : never a shower of them */
	private turnLeaves(animate: boolean) {
		if (!animate || this.reducedMotion) {
			gsap.killTweensOf(this.tweens, 'fall');
			this.leafSeason = this.season;
			setLeaves('from', this.season);
			setLeaves('to', this.season);
			u.fallLife.value = 1;
			this.tweens.fall = FRONT_IDLE;
			return;
		}
		if (this.tweens.fall > FRONT_IDLE + 1 || this.leafSeason === this.season) return;
		setLeaves('from', this.leafSeason);
		setLeaves('to', this.season);
		this.leafSeason = this.season;
		u.fallLife.value = this.lawnLife;
		const origin = this.focusPoint();
		u.fallOrigin.value.set(origin.x, origin.y);
		const far = this.farthest();
		this.tweens.fall = far;
		gsap.to(this.tweens, {
			fall: -FRONT_PAST,
			duration: LEAF_FALL,
			ease: 'none',
			onComplete: () => {
				this.tweens.fall = FRONT_IDLE;
				this.turnLeaves(true);
			}
		});
	}

	/** Where a front starts : the farthest corner on screen from the print in front (units) */
	private farthest() {
		const { min, size } = this.footprint;
		return Math.max(
			Math.hypot(min.x, min.y),
			Math.hypot(min.x + size.x, min.y),
			Math.hypot(min.x, min.y + size.y),
			Math.hypot(min.x + size.x, min.y + size.y)
		);
	}

	public setDusk(dusk: boolean, animate = true) {
		this.dusk = dusk;
		gsap.killTweensOf(this.duskState);
		gsap.to(this.duskState, {
			value: dusk ? 1 : 0,
			duration: animate && !this.reducedMotion ? DUSK_TIME : 0,
			ease: 'sine.inOut',
			onUpdate: () => this.applyLight(this.duskState.value)
		});
	}

	public start() {
		if (this.running || this.lost) return;
		this.running = true;
		this.last = performance.now();
		void this.renderer.setAnimationLoop(this.frame);
	}

	public stop() {
		this.running = false;
		void this.renderer.setAnimationLoop(null);
	}

	public resize() {
		this.activeAt = performance.now();
		const canvas = this.renderer.domElement;
		this.width = canvas.clientWidth || innerWidth;
		this.height = canvas.clientHeight || innerHeight;
		// (until its frame rate is known, no more pixels than its tier draws at ease)
		if (!this.proven) {
			const settings = QUALITY_SETTINGS[this.quality];
			const fitting = Math.sqrt(settings.pixels / Math.max(this.width * this.height, 1));
			this.pixelRatio = Math.min(this.maxPixelRatio, Math.max(leastRatio(this.maxPixelRatio), fitting));
		}
		// (unchanged, the canvas is left as it is : setting its size again reconfigures it and reallocates its targets, at every
		// page change)
		const drawn = this.renderer.getPixelRatio() === this.pixelRatio && canvas.width === Math.floor(this.width * this.pixelRatio) && canvas.height === Math.floor(this.height * this.pixelRatio);
		if (!drawn) {
			this.renderer.setPixelRatio(this.pixelRatio);
			this.renderer.setSize(this.width, this.height, false);
		}
		this.post.setSize(this.width, this.height, this.pixelRatio, this.view.fov);
		this.camera.aspect = this.width / this.height;
		this.camera.updateProjectionMatrix();
		this.prints.setScreen(this.portrait, this.unitPixels());
		this.computePathX();
		this.computeRig();
	}

	public dispose() {
		this.stop();
		this.meter?.remove();
		document.removeEventListener('visibilitychange', this.onVisibility);
		gsap.killTweensOf([this, this.tweens, this.airWeights, this.duskState]);
		this.stopSpread();
		this.lightTween?.kill();
		this.prints.dispose();
		this.field.dispose();
		this.wind.dispose();
		this.grass.dispose();
		this.ground.dispose();
		this.leaves.dispose();
		this.flowers?.dispose();
		this.snow.dispose();
		this.air.dispose();
		this.fauna.dispose();
		disposeAtlases();
		this.post.dispose();
		this.renderer.dispose();
	}

	private resting(now: number) {
		return (
			this.opened &&
			this.lawnLife >= 1 &&
			this.tweens.front <= FRONT_IDLE + 1 &&
			this.tweens.fall <= FRONT_IDLE + 1 &&
			now - this.activeAt > REST_AFTER
		);
	}

	/** Draws every shader once while the loader hides the canvas, so compiling never stalls in sight */
	private async warm() {
		await this.everything(() => this.precompile());
		this.everything(() => {
			try {
				this.field.update(this.renderer, 1 / 60);
				this.readFields();
				this.grass.compute(this.renderer);
				this.post.render();
			} catch (error) {
				console.warn('[Garden] Its first frame could not be drawn ahead', error);
			}
		});
	}

	/** Compiles each pass's pipelines asynchronously : drawn at once they would hold the GPU, and the loader, for a second or more */
	private async precompile() {
		const renderer = this.renderer;
		const state = () => ({
			target: renderer.getRenderTarget(),
			mrt: renderer.getMRT(),
			toneMapping: renderer.toneMapping,
			outputColorSpace: renderer.outputColorSpace,
			depth: renderer.depth,
			stencil: renderer.stencil
		});
		type State = ReturnType<typeof state>;
		const apply = (to: State) => {
			renderer.setRenderTarget(to.target);
			renderer.setMRT(to.mrt);
			renderer.toneMapping = to.toneMapping;
			renderer.outputColorSpace = to.outputColorSpace;
			renderer.depth = to.depth;
			renderer.stencil = to.stencil;
		};
		type Call = State & {
			compute?: Parameters<Renderer['compute']>[0];
			scene?: Mesh | Scene;
			camera?: PerspectiveCamera;
			material?: NodeMaterial;
			vertexNode?: NodeMaterial['vertexNode'];
		};
		const calls: Call[] = [];
		const { render, compute } = renderer;
		const own = renderer as unknown as Record<'render' | 'compute', unknown>;
		own.render = (scene: Mesh | Scene, camera: PerspectiveCamera) => {
			const material = (scene as Mesh).material as NodeMaterial | undefined;
			calls.push({ ...state(), scene, camera, material, vertexNode: material?.vertexNode });
		};
		own.compute = (nodes: Call['compute']) => calls.push({ ...state(), compute: nodes });
		const before = state();
		const materials = new Map<Mesh, Mesh['material']>();
		const vertices = new Map<NodeMaterial, NodeMaterial['vertexNode']>();
		try {
			this.field.update(renderer, 1 / 60);
			this.readFields();
			this.grass.compute(renderer);
			this.post.render();
			apply(before);
			for (const call of calls) {
				if (call.compute) await renderer.compileComputeAsync(call.compute);
				else if (call.scene && call.camera) {
					const { scene, material } = call;
					if (material && 'material' in scene) {
						if (!materials.has(scene)) materials.set(scene, scene.material);
						if (!vertices.has(material)) vertices.set(material, material.vertexNode);
						scene.material = material;
						material.vertexNode = call.vertexNode ?? null;
					}
					apply(call);
					// (compiling takes the renderer's own, whatever the target)
					if (call.target) {
						renderer.depth = call.target.depthBuffer;
						renderer.stencil = call.target.stencilBuffer;
					}
					await renderer.compileAsync(scene, call.camera);
				}
				apply(before);
			}
		} catch (error) {
			console.warn('[Garden] Its shaders could not be compiled ahead', error);
		} finally {
			own.render = render;
			own.compute = compute;
			materials.forEach((material, mesh) => (mesh.material = material));
			vertices.forEach((vertexNode, material) => (material.vertexNode = vertexNode));
			apply(before);
		}
	}

	private everything<T>(draw: () => T): T {
		const hidden: { visible: boolean }[] = [];
		const counts: [{ instanceCount: number }, number][] = [];
		this.update(1 / 60);
		this.scene.traverse((object) => {
			if (!object.visible) hidden.push(object);
			object.visible = true;
			const geometry = (object as Mesh).geometry as unknown as { instanceCount?: number } | undefined;
			if (geometry && geometry.instanceCount === 0) {
				counts.push([geometry as { instanceCount: number }, 0]);
				geometry.instanceCount = 1;
			}
		});
		const reveal = this.post.reveal.value;
		this.post.reveal.value = 0;
		const restore = () => {
			this.post.reveal.value = reveal;
			hidden.forEach((object) => (object.visible = false));
			counts.forEach(([geometry, count]) => (geometry.instanceCount = count));
		};
		const result = draw();
		if (result instanceof Promise) void result.finally(restore);
		else restore();
		return result;
	}

	private unitPixels() {
		const tan = Math.tan(MathUtils.degToRad(this.view.fov / 2));
		const aspect = this.width / Math.max(this.height, 1);
		const atFocus = this.portrait
			? CAMERA.portraitWidth / (2 * tan * aspect)
			: Math.max(CAMERA.minHeight / (2 * tan), CAMERA.minWidth / (2 * tan * aspect));
		return this.height / (2 * tan * atFocus);
	}

	/** 1 on a portrait screen (the notes under the prints, the camera closer), 0 in landscape */
	private get portrait() {
		return this.width / this.height < 0.8 ? 1 : 0;
	}

	private onVisibility = () => {
		if (document.hidden) void this.renderer.setAnimationLoop(null);
		else if (this.running) {
			this.last = performance.now();
			void this.renderer.setAnimationLoop(this.frame);
		}
	};

	private computeRig() {
		const tan = Math.tan(MathUtils.degToRad(this.view.fov / 2));
		const atFocus = this.height / (2 * tan * this.unitPixels());
		this.distance = atFocus + PATH.lift;
		this.focusDistance = atFocus;

		this.placeCamera(new Vector2(0, 0), new Vector2(), 0);
		this.camera.updateMatrixWorld();
		const min = new Vector2(Infinity, Infinity);
		const max = new Vector2(-Infinity, -Infinity);
		for (const [x, y] of [
			[-1, -1],
			[1, -1],
			[1, 1],
			[-1, 1]
		]) {
			_ray.setFromCamera(_ndc.set(x * 1.06, y * 1.06), this.camera);
			const hit = _ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), _hit);
			if (!hit) continue;
			min.min(new Vector2(hit.x, hit.z));
			max.max(new Vector2(hit.x, hit.z));
		}
		// (well past the screen : a leaf swept in from beyond its edge is still one of the window's)
		const margin = 1.3;
		this.footprint.min.set(min.x - margin, min.y - margin);
		this.footprint.size.set(max.x - min.x + margin * 2, max.y - min.y + margin * 2);
		u.fieldSize.value.copy(this.footprint.size);
		this.prints.detail = this.unitPixels() * this.maxPixelRatio;
	}

	private frontEdge() {
		const screen = this.prints.screenOf(MathUtils.clamp(Math.round(this.position), 0, this.count - 1));
		if (!screen) return SPREAD.none;
		const aspect = u.growthAspect.value;
		return (Math.min(screen.z * aspect, screen.w) / u.growthReach.value) * 0.9;
	}

	/** The first print is faced squarely : the garden opens on it, in the middle of the screen */
	private centerOf(p: NonNullable<ReturnType<Prints['placement']>>, index: number) {
		if (index === 0) return p.print.clone();
		return new Vector2(
			MathUtils.lerp((p.print.x + p.note.x) / 2, p.print.x, this.portrait ? 0.85 : 0.35),
			MathUtils.lerp((p.print.y + p.note.y) / 2, p.print.y, this.portrait ? 0.6 : 0.85)
		);
	}

	private computePathX() {
		let sum = 0;
		for (let i = 0; i < this.count; i++) {
			const placement = this.prints.placement(i);
			if (placement) sum += this.centerOf(placement, i).x;
		}
		this.pathX = this.count ? sum / this.count : 0;
	}

	/** Across, always the path's middle : the camera only moves forward and back */
	private focusPoint(position = this.position) {
		const index = Math.floor(position);
		const local = position - index;
		const [ia, ib] = [MathUtils.clamp(index, 0, this.count - 1), MathUtils.clamp(index + 1, 0, this.count - 1)];
		const a = this.prints.placement(ia);
		const b = this.prints.placement(ib);
		if (!a || !b) return new Vector2(this.pathX, position * PATH.spacing);
		const first = this.prints.placement(0);
		const across = first ? MathUtils.lerp(first.print.x, this.pathX, MathUtils.smoothstep(position, 0, 1)) : this.pathX;
		return new Vector2(across, MathUtils.lerp(this.centerOf(a, ia).y, this.centerOf(b, ib).y, local));
	}

	private placeCamera(target: Vector2, parallax: Vector2, height: number) {
		const pitch = MathUtils.degToRad(this.view.pitch);
		_target.set(target.x, PATH.rest + height, target.y);
		this.camera.position.set(
			target.x + parallax.x * CAMERA.parallax,
			_target.y + Math.sin(pitch) * this.distance + parallax.y * CAMERA.parallax * 0.6,
			target.y + Math.cos(pitch) * this.distance
		);
		this.camera.lookAt(_target);
		this.camera.rotateY(-parallax.x * CAMERA.parallaxTilt);
		this.camera.rotateX(parallax.y * CAMERA.parallaxTilt * 0.6);
	}

	private groundAt(x: number, y: number) {
		_ray.setFromCamera(_ndc.set((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1), this.camera);
		return _ray.ray.intersectPlane(_plane, _hit);
	}

	private applyLight(t = this.duskState.value) {
		const day = this.day;
		u.dusk.value = t;
		(u.sunColor.value as Color)
			.setRGB(...day.sun)
			.multiplyScalar(day.sunPower)
			.lerp(DUSK.sunColor, t);
		(u.skyColor.value as Color)
			.setRGB(...day.sky)
			.multiplyScalar(day.skyPower)
			.lerp(DUSK.skyColor, t);
		(u.bounceColor.value as Color)
			.setRGB(...day.bounce)
			.multiplyScalar(0.55)
			.lerp(DUSK.bounceColor, t);
		const flat = Math.sqrt(Math.max(0, 1 - day.sunHeight * day.sunHeight));
		u.sunDirection.value
			.set(-0.52 * flat, day.sunHeight, -0.855 * flat)
			.lerp(DUSK.sun, t)
			.normalize();
		const sun = u.sunDirection.value;
		(u.shadowCast.value as Vector2).set(sun.x, sun.z).normalize().multiplyScalar(SHADOW_REACH);
		u.exposure.value = MathUtils.lerp(day.exposure, DUSK.exposure, t);
		u.canopyShade.value = MathUtils.lerp(day.shade, 0.62, t);
		u.canopyBare.value = day.bare;
	}

	private frame = (now: number) => {
		const tick = (now - this.lastTick) / 1000;
		this.lastTick = now;
		if (tick > 0.002) this.vsync = Math.min(this.vsync * 1.0005, Math.max(tick, 1 / 250));
		const elapsed = (now - this.last) / 1000;
		if (this.quality === 'low' && this.vsync < 1 / 100 && elapsed < this.vsync * 1.5) return;
		const atRest = this.quality === 'low' && this.resting(now);
		if (atRest && elapsed < 1 / 34) return;
		const delta = Math.min(elapsed, 1 / 20);
		this.last = now;
		this.time += delta;
		// (its pace at rest is its own choice : it says nothing of its frame rate)
		if (!atRest) this.adapt(elapsed);
		this.update(delta);

		try {
			this.field.update(this.renderer, delta);
			this.wind.update(this.renderer, delta);
			this.readFields();
			this.grass.compute(this.renderer);
			this.post.render();
		} catch (error) {
			console.error('[Garden]', error);
			this.fail();
		}
	};

	/** Read after the fields are drawn : otherwise leaves swept by the pointer blinked back for a frame as the window stepped */
	private readFields() {
		this.grass.read();
		this.leaves.read();
		this.flowers?.read();
		this.snow.read();
		this.air.read();
		this.fauna.read();
	}

	private fail() {
		if (this.lost) return;
		this.lost = true;
		this.stop();
		this.options.onLost?.();
	}

	private update(delta: number) {
		const motion = this.reducedMotion ? 0.3 : 1;

		const gust = 0.5 + 0.5 * Math.sin(this.time * 0.37) * Math.sin(this.time * 0.23 + 1.3);
		u.time.value = this.time;
		u.windStrength.value = (0.4 + gust * 0.4) * motion;
		u.windTravel.value += delta * WIND.speed * (0.6 + gust * 0.5) * motion;

		const target = this.still ? this.stillAt : dwell(this.progress);
		const before = this.position;
		this.position = MathUtils.damp(this.position, target, 4, delta);
		if (Math.abs(this.position - target) < 1e-4) this.position = target;
		const speed = (this.position - before) / Math.max(delta, 1e-4);

		// (a critically damped spring : it eases in and out, even when the pointer comes back from far away)
		const parallaxTarget = this.pointerActive && !this.reducedMotion ? this.pointer : _still.set(0, 0);
		const omega = Math.PI * 2 * CAMERA.parallaxFrequency;
		for (const axis of ['x', 'y'] as const) {
			const accel =
				(parallaxTarget[axis] - this.pointerSmooth[axis]) * omega * omega -
				this.pointerVelocity[axis] * 2 * omega;
			this.pointerVelocity[axis] += accel * delta;
			this.pointerSmooth[axis] += this.pointerVelocity[axis] * delta;
		}
		const t = this.time * CAMERA.idlePace;
		const idle = this.reducedMotion ? 0 : CAMERA.idle / CAMERA.parallax;
		this.sway.set(
			this.pointerSmooth.x + (Math.sin(t) * 0.7 + Math.sin(t * 0.43 + 2.1) * 0.3) * idle,
			this.pointerSmooth.y + (Math.sin(t * 0.77 + 1.3) * 0.7 + Math.sin(t * 0.31 + 0.4) * 0.3) * idle
		);

		const focus = this.focusPoint();
		this.placeCamera(focus, this.sway, 0);
		this.camera.updateMatrixWorld();
		u.viewProjection.value.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
		u.eye.value.copy(this.camera.position);

		// The fields' window steps two texels at a time : the snow has a vertex every two, and one-texel steps made its
		// tracks flicker
		const stepX = (this.footprint.size.x / FIELD.resolution) * 2;
		const stepY = (this.footprint.size.y / FIELD.resolution) * 2;
		u.fieldOrigin.value.set(
			Math.round((focus.x + this.footprint.min.x) / stepX) * stepX,
			Math.round((focus.y + this.footprint.min.y) / stepY) * stepY
		);

		if (this.pointerActive) {
			_ray.setFromCamera(this.pointer, this.camera);
			const hit = _ray.ray.intersectPlane(_plane, _hit);
			if (hit) {
				if (this.pointerGroundValid) {
					const moved = hit.distanceTo(this.pointerGround);
					this.pointerSpeed = MathUtils.damp(this.pointerSpeed, moved / Math.max(delta, 1e-4), 10, delta);
					if (moved > 1e-4) {
						this.field.stroke(
							_strokeFrom.set(this.pointerGround.x, this.pointerGround.z),
							_strokeTo.set(hit.x, hit.z),
							MathUtils.clamp(this.pointerSpeed / 3, 0, 1) * motion
						);
					}
				}
				const still = this.pointerGroundValid && hit.distanceTo(this.pointerGround) < 0.02;
				this.restTime = still ? this.restTime + delta : 0;
				if (!still) this.rested = false;
				if (this.restTime > REST_DELAY && !this.rested && !this.reducedMotion) {
					this.rested = true;
					if (!this.pick() && this.lawnEverywhere) this.fauna.plant(hit.x, hit.z);
				}
				if (!this.lawnEverywhere) this.sownValid = false;
				else if (this.sowing) {
					if (!this.sownValid) {
						this.sownAt.copy(hit);
						this.sownValid = true;
					} else if (hit.distanceTo(this.sownAt) > SOW_STEP) {
						this.fauna.plant(hit.x, hit.z, true);
						this.sownAt.copy(hit);
					}
				}
				this.pointerGround.copy(hit);
				this.pointerGroundValid = true;
			}
		} else this.pointerGroundValid = false;

		this.quads = [];
		// (winter's rime comes over the prints slowly, as the garden opens or the snow sets in : never all at once)
		const rimeGoal = MathUtils.clamp((this.airWeights.snow ?? 0) / 1.4, 0, 1) * (this.opened ? 1 : 0);
		this.rime = this.reducedMotion ? rimeGoal : MathUtils.damp(this.rime, rimeGoal, 0.9, delta);
		this.prints.update(
			{
				camera: this.camera,
				position: this.position,
				delta,
				time: this.time,
				pointer: this.pointerSmooth,
				cursor: this.pointer,
				hovered: this.hovered,
				hoveredTag: this.hoveredTag,
				hoveredNote: this.hoveredNote,
				noteCursor: this.noteCursor,
				speed,
				winter: this.rime
			},
			this.quads
		);
		this.prints.held(u.held.array as Vector4[]);
		const under = this.pointerActive ? this.pick() : null;
		// (a note, a tag or a small picture never hovers its print)
		const hovered = under?.kind === 'print' ? under.index : null;
		this.hoveredTag = under?.kind === 'tag' ? under.index : null;
		this.leanNote(under);
		if (hovered !== this.hovered) {
			this.hovered = hovered;
			this.options.onHover?.(hovered);
		}
		this.options.onFrame?.(this.quads);

		const focused = this.hovered ?? Math.round(this.position);
		const focusTarget = this.prints.distance(focused, this.camera) ?? this.focusDistance;
		this.post.focus.value = MathUtils.damp(this.post.focus.value, focusTarget, 6, delta);
		this.post.aperture.value = MathUtils.damp(
			this.post.aperture.value,
			4 + Math.min(Math.abs(speed), 2) * 2,
			3,
			delta
		);
		_target.set(focus.x, 0, focus.y);
		const ground = this.camera.position.distanceTo(_target);
		this.post.range.value.set(0.6, Math.max(ground - this.post.focus.value, 0) + 2.2);
		this.air.sharpFrom.value = this.post.focus.value - this.post.range.value.x;

		// Nothing in the air before the garden opens, and nothing on the lawn before it is all there (the sliding
		// pictures would push it about)
		const spread = MathUtils.clamp((this.tweens.spread - SPREAD.none) / (SPREAD.full - SPREAD.none), 0, 1);
		const lawnFull = this.opened && spread >= 0.999 && !this.meadowing;
		if (lawnFull) this.lifeHeld = false;
		this.lawnLife =
			this.reducedMotion && this.opened
				? 1
				: lawnFull
					? Math.min(1, this.lawnLife + delta / LAWN_LIFE)
					: this.lifeHeld
						? this.lawnLife
						: 0;
		u.lawnLife.value = this.lawnLife;
		this.aired = lawnFull
			? Math.min(1, this.aired + delta / 2.5)
			: this.lifeHeld
				? Math.max(0, this.aired - delta / 1.2)
				: 0;
		const lawnShare = this.opened
			? Math.min(
					1 - MathUtils.clamp((this.tweens.growth - GROWTH.full) / (GROWTH.bare - GROWTH.full), 0, 1),
					spread
				)
			: 0;
		const standing = Math.min(
			1 - MathUtils.clamp((this.tweens.growth - GROWTH.full) / (GROWTH.bare - GROWTH.full), 0, 1),
			MathUtils.clamp((this.tweens.spread - SPREAD.none) / (SPREAD.full - SPREAD.none), 0, 1),
			this.aired
		);
		const airShare = standing * (1 - u.dusk.value * 0.45);
		SPECIES.forEach((name, index) => (_airWeights[index] = (this.airWeights[name] ?? 0) * airShare));
		this.air.setWeights(_airWeights);
		this.post.reveal.value = this.tweens.reveal;
		const winter = MathUtils.clamp((this.airWeights.snow ?? 0) / 1.4, 0, 1);
		this.air.winter.value = winter;
		this.air.motes.visible = standing > 0.02;
		// (none on the loader's paper : it creeps in from the edges as the grass spreads)
		this.post.frostAmount.value = (this.reducedMotion ? winter * 0.6 : winter) * lawnShare;
		this.post.frost.update(
			delta,
			this.pointerActive ? { x: this.pointer.x * 0.5 + 0.5, y: 0.5 - this.pointer.y * 0.5 } : null,
			this.post.frostAmount.value > 0.001
		);
		this.post.vignette.value = (0.42 + u.dusk.value * 0.22) * this.tweens.vignette;
		u.growth.value = this.tweens.growth;
		// (the 404 meadow : as wide on screen whatever the screen's shape)
		if (this.meadowing)
			this.tweens.spread = MathUtils.lerp(
				this.meadowFrom,
				meadowRadius(this.width, this.height) / (this.height / 2) / Math.max(u.growthReach.value, 1e-3),
				this.tweens.meadow
			);
		u.growthOuter.value = this.tweens.spread;
		// (the 404 meadow is grass only : its leaves and flowers come with the lawn, once it is let down)
		for (const litter of [this.leaves, this.flowers]) {
			if (!litter) continue;
			litter.mesh.visible = !this.meadowing;
			if (litter.shadows) litter.shadows.visible = !this.meadowing;
		}
		u.growthBand.value = this.tweens.band;
		// (centred on the print as it lies, not as it falls)
		const lying = this.prints.placement(MathUtils.clamp(Math.round(this.position), 0, this.count - 1));
		if (lying) {
			_project.set(lying.print.x, PATH.rest, lying.print.y).project(this.camera);
			const center = u.growthCenter.value;
			center.x = MathUtils.damp(center.x, MathUtils.clamp(_project.x, -0.7, 0.7), 4, delta);
			center.y = MathUtils.damp(center.y, MathUtils.clamp(_project.y, -0.7, 0.7), 4, delta);
			const aspect = this.width / this.height;
			u.growthAspect.value = aspect;
			u.growthReach.value = Math.hypot((1 + Math.abs(center.x)) * aspect, 1 + Math.abs(center.y));
		}
		u.front.value = this.tweens.front;
		u.fallFront.value = this.tweens.fall;
		_target.set(focus.x, 0, focus.y);
		this.calm = MathUtils.damp(this.calm, this.hovered !== null ? 1 : 0, 2, delta);
		this.air.update(this.time, delta, this.calm, _target, this.camera);
		const lamped = this.prints.placement(MathUtils.clamp(Math.round(this.position), 0, this.count - 1));
		// (the lamp glides over to the print come in front, its pool following it across the grass : moved at once, it
		// would light the new one all of a sudden)
		if (lamped) {
			const lamp = u.lamp.value;
			const [x, z] = [lamped.print.x + 0.3, lamped.print.y + 0.55];
			const glide = this.lampPlaced ? (k: number, to: number) => MathUtils.damp(k, to, 1.8, delta) : (_: number, to: number) => to;
			lamp.set(glide(lamp.x, x), 1.7, glide(lamp.z, z), u.dusk.value * 2.4);
			this.lampPlaced = true;
		}
		// (the flowers sown open at once, on the lawn as soon as it is there : not with the insects, which wait for it all)
		const bedsMesh = this.fauna.bedsMesh;
		bedsMesh.visible = (this.opened && !this.meadowing && spread > 0.05) || this.lifeHeld;
		if (bedsMesh.visible && !this.reducedMotion) this.fauna.bloom(delta);
		this.fauna.group.visible = (standing > 0.3 || this.lifeHeld) && this.lawnLife > 0.45;
		if (this.fauna.group.visible && !this.reducedMotion)
			this.fauna.update({
				delta,
				time: this.time,
				camera: this.camera,
				pointer: this.pointerActive
					? new Vector2((this.pointer.x * 0.5 + 0.5) * this.width, (0.5 - this.pointer.y * 0.5) * this.height)
					: null,
				pointerGround: this.pointerActive && this.pointerGroundValid ? this.pointerGround : null,
				width: this.width,
				height: this.height,
				focus: _target,
				focusDistance: this.post.focus.value,
				hovered: this.hovered,
				position: this.position,
				prints: this.prints,
				glows: this.air.glowPositions
			});
		for (let i = 0; i < MAX_GLOWS; i++) {
			const glow = u.glows.array[i] as Vector4;
			_project.copy(this.air.glowPositions[i]).project(this.camera);
			const depth = this.air.glowPositions[i].distanceTo(this.camera.position);
			(this.post.glows.array[i] as Vector4).set(
				_project.x * 0.5 + 0.5,
				0.5 - _project.y * 0.5,
				0.11 / Math.max(depth, 0.5),
				_project.z < 1 ? glow.w * standing : 0
			);
		}

		this.grass.update();
		this.ground.update();
		this.leaves.update();
		this.flowers?.update();
		const snowing =
			(seasonUniforms.snow.from.value as number) > 0.001 || (seasonUniforms.snow.to.value as number) > 0.001;
		this.field.snowing = snowing;
		this.grass.snowing.value = snowing ? 1 : 0;
		this.snow.update(snowing);
	}

	/** The note under the pointer (or its tag, pinned on it) : where on it the pointer is, for it to lean toward it */
	private leanNote(under: ScreenQuad | null) {
		const note =
			under && (under.kind === 'note' || under.kind === 'tag')
				? this.quads.find((quad) => quad.kind === 'note' && quad.index === under.index)
				: null;
		this.hoveredNote = note ? note.index : null;
		if (!note) return;
		const [tl, tr, br, bl] = note.points;
		const x = (this.pointer.x * 0.5 + 0.5) * this.width - (tl[0] + tr[0] + br[0] + bl[0]) / 4;
		const y = (-this.pointer.y * 0.5 + 0.5) * this.height - (tl[1] + tr[1] + br[1] + bl[1]) / 4;
		const across = [(tr[0] - tl[0] + br[0] - bl[0]) / 2, (tr[1] - tl[1] + br[1] - bl[1]) / 2];
		const down = [(bl[0] - tl[0] + br[0] - tr[0]) / 2, (bl[1] - tl[1] + br[1] - tr[1]) / 2];
		const span = (axis: number[]) => axis[0] * axis[0] + axis[1] * axis[1] || 1;
		this.noteCursor.set(
			MathUtils.clamp(((x * across[0] + y * across[1]) / span(across)) * 2, -1, 1),
			MathUtils.clamp(((x * down[0] + y * down[1]) / span(down)) * 2, -1, 1)
		);
	}

	private pick() {
		return this.pickAt((this.pointer.x * 0.5 + 0.5) * this.width, (-this.pointer.y * 0.5 + 0.5) * this.height);
	}

	private pickAt(x: number, y: number) {
		let best: ScreenQuad | null = null;
		// (a tag lies flat on its note, as deep : over it, whatever their middles' depths)
		const over = (quad: ScreenQuad, other: ScreenQuad) =>
			quad.index === other.index && (quad.kind === 'tag') !== (other.kind === 'tag') && (quad.kind === 'note' || other.kind === 'note')
				? quad.kind === 'tag'
				: quad.depth < other.depth;
		for (const quad of this.quads) {
			if (!insideQuad(quad.points, x, y)) continue;
			if (!best || over(quad, best)) best = quad;
		}
		return best;
	}

	/** Keeps the frame rate : smaller in one step when the GPU is too busy, fewer blades past the smallest, finer again when there is room */
	private adapt(elapsed: number) {
		this.worstFrame = Math.max(this.worstFrame, elapsed);
		// (a lone stall, a shader compiling or a page loading, is let go of ; one after the other, they are its pace : at a
		// few frames a second, every frame is one)
		if (elapsed > HITCH) {
			if (++this.hitches < 3) return;
		} else this.hitches = 0;
		this.frameTimes += elapsed;
		this.frameCount++;
		if (this.frameCount % 20 === 0) void this.measure();
		if (this.frameTimes < 1) return;
		const average = this.frameTimes / this.frameCount;
		const worst = this.worstFrame;
		this.frameTimes = this.frameCount = this.worstFrame = 0;
		this.report(average, worst);

		const aim = Math.max(this.vsync, 1 / 60);
		const late = average / aim;
		const load = this.gpuTime === null ? null : this.gpuTime / 1000 / aim;
		const slow = late > LOAD.late || (load !== null && load > LOAD.busy);
		const spare = load === null ? late < LOAD.onPace : load < LOAD.spare && late < LOAD.late;
		this.slowSeconds = slow ? this.slowSeconds + 1 : 0;
		this.spareSeconds = spare ? this.spareSeconds + 1 : 0;
		const settings = QUALITY_SETTINGS[this.quality];

		if (this.raisedFrom !== null) {
			if (slow) {
				this.pixelRatio = this.raisedFrom;
				this.ceiling = Math.min(this.ceiling, this.raisedFrom);
				this.raisedFrom = null;
				this.slowSeconds = this.spareSeconds = 0;
				this.resize();
				return;
			}
			if (++this.trialSeconds >= 3) this.raisedFrom = null;
		}

		if (this.slowSeconds >= 2) {
			this.slowSeconds = this.spareSeconds = 0;
			const afford = MathUtils.clamp(
				load !== null && load > LOAD.busy ? LOAD.eased / load : 0.85 / late,
				0.3,
				0.85
			);
			this.ceiling = Math.min(this.ceiling, this.pixelRatio * 0.95);
			const least = leastRatio(this.maxPixelRatio);
			if (this.pixelRatio > least + 0.01) {
				this.pixelRatio = Math.max(least, this.pixelRatio * Math.sqrt(afford));
				this.proven = true;
				this.resize();
			} else if (this.density > settings.minDensity) {
				this.density = Math.max(settings.minDensity, this.density * Math.max(afford, 0.6));
				this.grass.setDensity(settings.density * this.density);
			}
			return;
		}

		if (this.spareSeconds < (load === null ? 6 : 3)) return;
		this.spareSeconds = 0;
		if (this.density < 1) {
			this.density = Math.min(1, this.density * 1.25);
			this.grass.setDensity(settings.density * this.density);
			return;
		}
		// (never back to a size it was too slow at : its GPU timings can miss what the frames pay, and it would fall again)
		const finest = Math.min(this.maxPixelRatio, this.ceiling);
		// (by the GPU's timings : straight to what it can afford ; without them, a small step)
		const gain = load === null ? 1.12 : Math.min(Math.sqrt(LOAD.eased / Math.max(load, 0.05)), 1.5);
		const ratio = Math.min(finest, this.pixelRatio * gain);
		if (ratio > this.pixelRatio + 0.02) {
			this.raisedFrom = this.pixelRatio;
			this.trialSeconds = 0;
			this.pixelRatio = ratio;
			this.proven = true;
			this.resize();
		}
	}

	private async measure() {
		if (!this.renderer.timed || this.measuring || this.lost) return;
		this.measuring = true;
		try {
			const render = await this.renderer.resolveTimestampsAsync(TimestampQuery.RENDER);
			const compute = await this.renderer.resolveTimestampsAsync(TimestampQuery.COMPUTE);
			const total = (render ?? 0) + (compute ?? 0);
			if (total > 0) this.gpuTime = this.gpuTime === null ? total : MathUtils.lerp(this.gpuTime, total, 0.35);
		} catch {
		}
		this.measuring = false;
	}

	private report(average: number, worst: number) {
		if (!this.meter) return;
		const canvas = this.renderer.domElement;
		const photos = this.prints.memory;
		this.meter.textContent = [
			`${(1 / average).toFixed(0)} fps (worst frame ${(worst * 1000).toFixed(0)} ms) · screen ${(1 / this.vsync).toFixed(0)} Hz`,
			`GPU ${this.gpuTime === null ? 'n/a' : `${this.gpuTime.toFixed(1)} ms`} · ${canvas.width}×${canvas.height} (×${this.pixelRatio.toFixed(2)} of ×${this.maxPixelRatio.toFixed(2)})`,
			`${this.quality} · blades ${(this.density * 100).toFixed(0)} % · photos ${photos.count} / ${(photos.bytes / 1e6).toFixed(0)} MB`
		].join('\n');
	}
}
