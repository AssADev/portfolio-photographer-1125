import gsap from 'gsap';
import {
	Color,
	type Group,
	MathUtils,
	Matrix4,
	type Mesh,
	type NodeMaterial,
	type Object3D,
	PerspectiveCamera,
	Plane,
	Raycaster,
	Scene,
	Vector2,
	Vector3,
	Vector4
} from 'three/webgpu';

import { air } from '../sound/cues';
import { type DebugInfo, debugScenes } from '../utils/debug';
import { isHandheld } from '../utils/device';
import { feast, guestNow } from '../utils/secrets';
import { sleep } from '../utils/sleep';
import { Renderer } from './Renderer';
import type { GardenSecrets } from './Secrets';
import type { Visitor } from './Visitor';
import { Slices, drawables, drawnAlone, drawnInBackground, nextFrame, writtenInSlices } from './background';
import {
	AHEAD_RATIO,
	CAMERA,
	FIELD,
	MODEST_SETTINGS,
	PATH,
	QUALITY_SETTINGS,
	type Quality,
	WIND,
	finestRatio,
	isDense,
	meadowRadius,
	ratiosWithin
} from './config';
import { DUSK_TIME } from './dusk';
import { type FoundGPU, compiledIn, drawnBySoftware, isFeebleGPU, isShaken, isSmallGPU } from './gpu';
import { type GardenItem, dwell } from './layout';
import { Pace, remembered } from './pace';
import { Post } from './post/Post';
import { PRESSED } from './pressed';
import { insideQuad } from './quad';
import { SEASON_LOOKS, SPECIES, type Season, type SeasonLook, airWeights, mixLooks } from './seasons';
import {
	FALL_BAND,
	GROWTH_BAND,
	GROWTH_RAGGED,
	MAX_GLOWS,
	SEASON_BAND,
	canopy,
	noise,
	seasonUniforms,
	setSeasonUniforms,
	u
} from './shared';
import { sky } from './sky';
import { gardenImage, loadTiled } from './textures';
import { Air } from './world/Air';
import { Fauna } from './world/Fauna';
import { Field } from './world/Field';
import { Grass } from './world/Grass';
import { Ground } from './world/Ground';
import { Litter, setLeaves, setMeadow } from './world/Litter';
import { DEPARTURE, LAMP, Prints, SURROUNDINGS_START, type ScreenQuad } from './world/Prints';
import { Snow } from './world/Snow';
import { Wind } from './world/Wind';
import { Writing } from './world/Writing';
import { disposeAtlases, loadAtlases } from './world/atlases';

export type { GardenItem, ScreenQuad };

type GardenOptions = {
	quality?: Quality;
	/** A small GPU starts with less */
	gpu?: Omit<FoundGPU, 'device'>;
	reducedMotion?: boolean;
	/** Made ahead, unseen : small until it first shows */
	ahead?: boolean;
	season: Season;
	/** The print it opens on, if known : its shaders made with the others, not as it first shows (one : all of them, it opened a second later) */
	front?: GardenItem;
	/** How much of it is made so far (0..1) */
	onMade?: (share: number) => void;
	onFrame?: (quads: ScreenQuad[]) => void;
	onHover?: (index: number | null) => void;
	onLost?: () => void;
	/** Nearly the whole screen : the site's buttons may come */
	onGrown?: (grown: boolean) => void;
	/** The middle of the screen, round the print in front : what the page writes there may come */
	onRooted?: (rooted: boolean) => void;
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
		sun: [1.0, 0.92, 0.82],
		sunPower: 2.7,
		sunHeight: 0.33,
		sky: [0.42, 0.6, 0.95],
		skyPower: 0.5,
		bounce: [0.2, 0.22, 0.26],
		exposure: 0.88,
		shade: 0.3,
		bare: 1
	}
};

/** What the hour makes of a season's day : its sun and its sky drawn toward these, how strong, how high */
const TINTS = {
	dawn: {
		sun: [1, 0.76, 0.6],
		sky: [0.76, 0.66, 0.74],
		sunPower: 1.22,
		skyPower: 1.1,
		sunHeight: 0.72,
		exposure: 1.06
	},
	golden: {
		sun: [1, 0.68, 0.36],
		sky: [0.7, 0.56, 0.56],
		sunPower: 1.34,
		skyPower: 1.02,
		sunHeight: 0.62,
		exposure: 1.09
	}
} as const;

const DUSK = {
	// (a clear moon : its light in pools between the leaves, the shade under them deep and blue)
	sunColor: new Color(0.5, 0.66, 1.0).multiplyScalar(0.95),
	skyColor: new Color(0.12, 0.2, 0.46).multiplyScalar(0.46),
	bounceColor: new Color(0.06, 0.07, 0.1).multiplyScalar(0.5),
	sun: new Vector3(-0.3, 0.62, -0.5).normalize(),
	exposure: 1.08,
	shade: 0.3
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
const LAWN_LIFE = 16;
const SPREAD_DURATION = 4.2;
/** It covers nearly all the screen by then, slowing to its edges */
const GROWN_AT = 0.5;
/** The home opening from its first print : a little sooner, the site's buttons came late */
const GROWN_AT_HOME = 0.4;
/** It covers the middle of the screen by then, round the print it spreads from : what is written there may come */
const ROOTED_AT = 0.2;
const LEAF_FALL = 34;
/** What is made last (`makeLate`) : so long after the lawn opens ; without it opening at all (ms) */
const LATE = { after: 1400, unopened: 6000 };
/**
 * Before the lawn is first seen (`rehearse`). `patience` : what is made late is waited for this long at most ; `frames`
 * timed at once, a frame taking under `ease` is quick enough, over it is brought down to `aim`, in so many `tries` at the
 * most ; drawn smaller, it must take less than `alike` of what it took ; where a small GPU has room to spare (under `spare`), drawn finer at once (ms)
 */
const REHEARSAL = { patience: 9000, frames: 4, ease: 12.5, aim: 10.5, spare: 6, tries: 3, alike: 0.92 };
/** Until the last leaves have come down there (units) */
const FRONT_PAST = SEASON_BAND * FALL_BAND + 1.6;

const _ray = new Raycaster();
const _plane = new Plane(new Vector3(0, 1, 0), -PRESSED);
const _hit = new Vector3();
const _ndc = new Vector2();
const _project = new Vector3();
const _viewProjection = new Matrix4();
const _pointerScreen = new Vector2();
const _target = new Vector3();
/** Scratch vectors : nothing allocated every frame */
const _still = new Vector2();
const _strokeFrom = new Vector2();
const _strokeTo = new Vector2();
const _airWeights: number[] = [];

const detectQuality = (gpu?: GardenOptions['gpu']): Quality => {
	const coarse = isHandheld();
	const cores = navigator.hardwareConcurrency ?? 4;
	// (saveData : a device sparing itself)
	const sparing = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
	// (not a phone's, asleep when it is asked how fast it is, and its edges smoothed for next to nothing)
	if (drawnBySoftware() || (isFeebleGPU(gpu) && !coarse)) return 'light';
	if (coarse || sparing || cores < 6 || isShaken() || isSmallGPU(gpu)) return 'low';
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
	/** What the page writes on its first screen's lawn, under the leaves */
	private readonly writing = new Writing();
	private readonly flowers: Litter | null;
	private readonly snow: Snow;
	private readonly air: Air;
	private readonly post: Post;
	private readonly quality: Quality;
	private readonly reducedMotion: boolean;
	private readonly maxPixelRatio: number;
	/** The finest and the least it is drawn at, its size being what it is */
	private ratios = { finest: 1, least: 1 };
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
	/** Its frame rate kept : its pixel ratio, then its blades */
	private readonly pace: Pace;
	private proven = false;
	private readonly kept = remembered('garden')?.level ?? Infinity;
	/** Never shown yet (`AHEAD_RATIO`) */
	private ahead: boolean;
	/** A small GPU (`isSmallGPU`) : its grass plainer, its first frames at their least */
	private readonly modest: boolean;
	private readonly airWeights: Record<string, number> = {};
	private calm = 0;
	private lampPlaced = false;
	/** Winter's rime on the prints, as it comes and goes (0..1) */
	private rime = 0;
	private readonly fauna: Fauna;
	private readonly duskState = { value: 0 };
	private readonly day: DayLight;
	/** The hour's light, as it shows now : each easing toward `sky` */
	private readonly weather = { dawn: 0, golden: 0 };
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
	private queuedSeason: Season | null = null;
	private leafSeason: Season;
	private meadowing = false;
	private meadowFrom = SPREAD.none;
	/** Its round is the screen's own middle, not the nearest print's : it gives way to the pond, or takes over from it */
	private centred = false;
	/** Kept while the lawn draws in and spreads again : leaves and flowers go only as its edge passes them */
	private lifeHeld = false;
	private spreadCall: gsap.core.Tween | null = null;
	private grownCall: gsap.core.Tween | null = null;
	private grown = false;
	private rootedCall: gsap.core.Tween | null = null;
	private rooted = false;

	private constructor(
		private readonly renderer: Renderer,
		private readonly options: GardenOptions
	) {
		// (WebGL costs the processor more : fewer blades there)
		const quality = detectQuality(options.gpu);
		this.quality = options.quality ?? (renderer.webgl && quality === 'high' ? 'low' : quality);
		this.reducedMotion = options.reducedMotion ?? false;
		this.modest = this.quality !== 'high' && isSmallGPU(options.gpu);
		const settings = {
			...QUALITY_SETTINGS[this.quality],
			...(this.modest && MODEST_SETTINGS)
		};
		this.ahead = !!options.ahead;
		this.maxPixelRatio = finestRatio(settings.pixelRatio);
		this.pixelRatio = this.maxPixelRatio;
		// (its pixel ratio only)
		this.pace = new Pace(
			renderer,
			{
				level: () => this.pixelRatio,
				least: () => this.ratios.least,
				finest: () => this.ratios.finest,
				set: (level) => {
					this.pixelRatio = level;
					this.proven = true;
					this.resize();
				}
				// (never its blades : fewer of them, the lawn was laid out anew at once, every blade elsewhere — a jolt in
				// plain sight, for less than a millisecond)
			},
			() => !this.lost,
			'garden'
		);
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

		this.field = new Field(settings.press);
		this.wind = new Wind();
		const inputs = {
			press: this.field.press,
			trail: () => this.field.trail,
			track: () => this.field.track,
			wind: this.wind
		};
		this.inputs = inputs;
		this.ground = new Ground(this.field.press);
		const litter = this.modest ? MODEST_SETTINGS.litter : 1;
		this.grass = new Grass(inputs, settings.density, this.modest, settings.wider);
		if (drawnBySoftware()) this.grass.thin();
		this.leaves = new Litter('leaves', inputs, litter, true, this.modest);
		this.flowers = new Litter('flowers', inputs, litter, this.quality === 'high', this.modest);
		this.snow = new Snow(inputs, this.modest);
		void loadAtlases(renderer, this.quality === 'high' && isDense());
		this.air = new Air(settings.flying, settings.motes, inputs);
		this.fauna = new Fauna(this.season, inputs.trail, this.wind, this.field.press.texture);
		this.prints = new Prints(this.field.press.texture, renderer.getMaxAnisotropy());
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
			this.prints.group,
			this.writing.mesh
		);
		if (this.flowers) this.scene.add(this.flowers.mesh);
		if (this.flowers?.shadows) this.scene.add(this.flowers.shadows);
		this.scene.background = u.paper.value;

		this.post = new Post(renderer, this.scene, this.camera, {
			taps: settings.dofTaps,
			occlusionTaps: settings.occlusionTaps,
			// (one is still a smoothed target, copied out at every frame)
			samples: drawnBySoftware() ? 0 : settings.samples,
			plain: drawnBySoftware()
		});
		if (this.reducedMotion) u.windStrength.value = 0.35;

		document.addEventListener('visibilitychange', this.onVisibility);
		renderer.onLost = () => this.fail();

		debugScenes.add(this);
	}

	public static async create(canvas: HTMLCanvasElement, device: GPUDevice | null, options: GardenOptions) {
		const renderer = new Renderer({ canvas, device });
		await renderer.init();
		options.onMade?.(0.12);

		[noise.texture, canopy.texture] = await Promise.all([
			loadTiled(gardenImage('noise'), 4),
			loadTiled(gardenImage('canopy'), 8)
		]);

		// (a frame of the page between two of its steps : the loader's bar goes on meanwhile)
		await nextFrame();
		const garden = new Garden(renderer, options);
		if (import.meta.env.DEV) (window as Window & { gardenShared?: unknown }).gardenShared = { u, canopy };
		garden.resize();
		await nextFrame();
		options.onMade?.(0.24);
		if (options.front) garden.setItems([options.front]);
		await nextFrame();
		await garden.warm();
		options.onMade?.(0.62);
		garden.late = garden.makeLate();
		return garden;
	}

	/** What is made late, once it all is */
	private late: Promise<void> = Promise.resolve();
	/** Nothing of it is seen yet, the loader waits for it : what is made late is made at once */
	private hurried = false;

	/**
	 * Under the loader : what was to be made as the lawn opens is made now, then the lawn is drawn whole, unseen, and
	 * timed. Too slow, it gives up blades, then pixels, before anyone looks at it : it found its pace in plain sight, its
	 * first seconds jolting on every PC drawn by its processor's own chip
	 */
	public async rehearse() {
		if (this.hurried || this.opened || this.lost || this.ahead || drawnBySoftware()) return;
		this.hurried = true;
		await Promise.race([this.late, sleep(REHEARSAL.patience)]);
		if (this.opened || this.lost || this.gone) return;
		const { tweens, running } = this;
		const before = { ...tweens };
		this.stop();
		Object.assign(tweens, { reveal: 1, growth: GROWTH.full, spread: SPREAD.full, vignette: 1 });
		try {
			await this.findPace();
		} catch (error) {
			console.warn('[Garden] It could not be timed ahead', error);
		}
		if (this.gone || this.lost) return;
		// (opened meanwhile : its spreading is its own)
		if (!this.opened) Object.assign(tweens, before);
		if (running) this.start();
	}

	private async findPace() {
		const { renderer, pace, ratios } = this;
		const time = async (frames: number) => {
			this.update(1 / 60);
			await renderer.done();
			const since = performance.now();
			for (let i = 0; i < frames; i++) {
				renderer.turn();
				this.draw(1 / 60);
			}
			await renderer.done();
			return (performance.now() - since) / frames;
		};
		// (the first ones send all they need to the GPU)
		await time(2);
		let took = await time(REHEARSAL.frames);
		if (took > REHEARSAL.ease && !this.opened) {
			this.grass.thin();
			await time(1);
			took = await time(REHEARSAL.frames);
		}
		const finest = Math.min(ratios.finest, this.kept);
		let lowered = false;
		for (let i = 0; i < REHEARSAL.tries && !this.opened; i++) {
			const slow = took > REHEARSAL.ease;
			if (!slow && (!this.modest || took > REHEARSAL.spare)) break;
			const share = MathUtils.clamp(Math.sqrt(REHEARSAL.aim / took), 0.6, 1.4);
			const least = ratios.least * pace.lowest;
			const level = MathUtils.clamp(this.pixelRatio * share, least, Math.max(finest, least));
			if (Math.abs(level - this.pixelRatio) < 0.02) break;
			const before = { level: this.pixelRatio, took };
			lowered ||= slow;
			this.pixelRatio = level;
			this.proven = true;
			this.resize();
			await time(1);
			took = await time(REHEARSAL.frames);
			// (smaller, and hardly sooner : its pixels are not what takes so long)
			if (level < before.level && took > before.took * REHEARSAL.alike) {
				this.pixelRatio = before.level;
				this.resize();
				break;
			}
		}
		pace.found(this.pixelRatio, lowered);
	}

	public get tier() {
		return this.quality;
	}

	public setItems(items: GardenItem[]) {
		this.called = false;
		this.still = false;
		this.count = items.length;
		// (the home's page lays its notes' words over them : `HomeGarden`)
		this.prints.inking = items.length > 0;
		this.prints.setItems(items);
		this.prints.setScreen(this.portrait, this.unitPixels());
		this.computePathX();
	}

	/**
	 * Back from a page the lawn lay under : its prints again, the path resting on `progress`, laid where the lawn
	 * is. Gone from one project to another meanwhile, the lawn jumped to the last one's place
	 */
	public rejoin(items: GardenItem[], progress: number) {
		const here = this.focusPoint();
		this.setItems(items);
		this.setProgress(progress, true);
		this.resize();
		this.prints.shift(here.sub(this.focusPoint()));
		this.computePathX();
	}

	/** Where the print `index` lies on screen (its sheet's corners, and its photo's) once the path rests on it */
	public restingSheet(index: number) {
		if (index < 0 || index >= this.count) return null;
		// (the camera's drift as it is now : it barely moves meanwhile)
		this.placeCamera(this.focusPoint(this.rest(this.prints.along(index))), this.sway, 0);
		this.camera.updateMatrixWorld();
		return this.prints.landing(index, this.camera);
	}

	public landing() {
		if (!this.count) return null;
		const front = this.prints.nearest(this.progress);
		this.placeCamera(this.focusPoint(), _still.set(0, 0), 0);
		this.camera.updateMatrixWorld();
		return this.prints.landing(front, this.camera)?.points ?? null;
	}

	/**
	 * How the print `index` shows its photo, in linear light, as it is now or (`resting`) once the path rests on it :
	 * none without it
	 */
	public printLook(index: number, resting = false) {
		if (resting && !this.restingSheet(index)) return null;
		return this.prints.look(
			index,
			this.camera,
			this.post.vignette.value,
			resting,
			this.post.glows.array as Vector4[]
		);
	}

	/** The corners on screen of the note lying over the print `index` : none once it is clear of it */
	public noteOver(index: number) {
		if (!this.prints.noteOver(index)) return null;
		return this.quads.find((quad) => quad.kind === 'note' && quad.index === index)?.points ?? null;
	}

	/** The file of a print's photo, as it came (null : not there yet) */
	public photoFile(index: number) {
		return this.prints.fileOf(index);
	}

	public preload(timeout = 3000) {
		const front = this.prints.nearest(this.progress);
		return Promise.race([this.prints.preload(front), new Promise<void>((done) => setTimeout(done, timeout))]);
	}

	/** The photo of the print `index`, there (or `timeout` passed) */
	public ready(index: number, timeout = 2500) {
		return Promise.race([this.prints.preload(index), new Promise<void>((done) => setTimeout(done, timeout))]);
	}

	public setProgress(progress: number, immediate = false) {
		const next = MathUtils.clamp(progress, 0, this.prints.end);
		if (next !== this.progress) this.pace.stir();
		this.progress = next;
		if (immediate) this.position = this.rest(this.progress);
	}

	public setPointer(x: number, y: number, active = true) {
		this.pointer.set((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1);
		this.pointerActive = active;
		this.pace.stir();
	}

	/** The lawn all over the screen, all there : only then are flowers planted (nothing kept from before, to come at once) */
	private get lawnEverywhere() {
		return this.opened && !this.meadowing && this.tweens.spread >= SPREAD.full - 1e-3;
	}

	/** Held down, the pointer sows flowers as it moves */
	public setSowing(sowing: boolean) {
		this.sowing = sowing && !this.reducedMotion && !this.easter;
		this.sownValid = false;
	}

	/** On a picture : its index ; on the lawn, a bed of flowers grows there */
	public click(x: number, y: number) {
		// (on the 404's round, the home's prints are there already, but none is seen)
		const picked = this.meadowing ? null : this.pickAt(x, y);
		if (picked) return picked.index;
		const point = this.groundAt(x, y);
		if (point && !this.reducedMotion) {
			this.field.impulse(point.x, point.z, 0.62, 0.5);
			this.visitor?.press(point.x, point.z, this.camera.position, x);
			if (this.lawnEverywhere && !this.secrets?.press(point.x, point.z, x, y, this.camera))
				this.fauna.plant(point.x, point.z);
		}
		return null;
	}

	/** The print in front falls ; the lawn spreads from it as its note and pictures slide out ; the other prints come in */
	public open(delay = 0) {
		this.opened = true;
		this.called = true;
		this.centred = false;
		gsap.killTweensOf(this.tweens, 'reveal,growth,spread,vignette');
		this.stopSpread();
		// (the camera never travels while the print falls)
		this.position = this.rest(this.progress);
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
			this.growIn(SPREAD_DURATION, GROWN_AT_HOME);
		});
	}

	private stopSpread() {
		this.spreadCall?.kill();
		this.grownCall?.kill();
		this.rootedCall?.kill();
		this.setGrown(false);
		this.setRooted(false);
	}

	private growIn(duration: number, grownAt = GROWN_AT) {
		this.grownCall?.kill();
		this.grownCall = gsap.delayedCall(duration * grownAt, () => this.setGrown(true));
		this.rootedCall?.kill();
		this.rootedCall = gsap.delayedCall(duration * ROOTED_AT, () => this.setRooted(true));
	}

	private setGrown(grown: boolean) {
		if (grown === this.grown) return;
		this.grown = grown;
		this.options.onGrown?.(grown);
	}

	private setRooted(rooted: boolean) {
		if (rooted === this.rooted) return;
		this.rooted = rooted;
		this.options.onRooted?.(rooted);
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
		this.position = this.rest(this.progress);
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
		this.progress = this.prints.along(this.prints.nearest(this.progress));
		// (beyond the screen's farthest corner the drawing in would not be seen)
		this.meadowFrom = Math.min(this.tweens.spread, 1 + this.tweens.band);
		this.meadowing = true;
		this.lifeHeld = true;
		Object.assign(this.tweens, { reveal: 1, growth: GROWTH.full, meadow: 0 });
		this.prints.dismiss(this.position);
		this.fauna.leave(this.camera);
		gsap.to(this.tweens, { vignette: 0, duration: 1.2, ease: 'sine.inOut' });
		gsap.to(this.tweens, { band: MEADOW_BAND, duration: 1.2, ease: 'sine.inOut' });
		return new Promise<void>((resolve) => {
			gsap.to(this.tweens, { meadow: 1, duration: 1.6, ease: 'power2.inOut', onComplete: resolve });
		});
	}

	public fall() {
		this.prints.drop(this.position, 0);
		this.widen(SURROUNDINGS_START);
	}

	/** The 404 meadow's round spreads into the whole lawn (nothing, where the lawn is not drawn in) */
	public widen(delay = 0) {
		if (!this.meadowing) return;
		this.meadowing = false;
		this.meadowFrom = SPREAD.none;
		gsap.killTweensOf(this.tweens, 'meadow');
		this.fauna.wake();
		this.stopSpread();
		const duration = this.reducedMotion ? 0.6 : SPREAD_DURATION;
		this.spreadCall = gsap.delayedCall(delay, () => {
			gsap.to(this.tweens, { spread: SPREAD.full, duration, ease: 'power2.out', onUpdate: this.loosen() });
			gsap.to(this.tweens, { vignette: 1, duration, ease: 'sine.inOut' });
			this.growIn(duration);
		});
	}

	/**
	 * As it spreads from here, a clean edge (the 404 meadow's) breaks up at once into the loader's scattered blades : the
	 * front runs ahead, what stands already never draws back. Widened in its own time, a neat round grew over most of
	 * the screen
	 */
	private loosen() {
		const { band, spread } = this.tweens;
		return () => {
			const ahead = (this.tweens.spread - spread + band) / (1 + GROWTH_RAGGED / 2 / GROWTH_BAND);
			this.tweens.band = MathUtils.clamp(ahead, band, GROWTH_BAND);
		};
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
		this.position = this.rest(this.progress);
		Object.assign(this.tweens, {
			reveal: 1,
			growth: GROWTH.full,
			spread: SPREAD.none,
			vignette: 0,
			band: GROWTH_BAND
		});
		this.centre();
		this.fauna.wake();
		// (as slowly as the 404's meadow opens on the home)
		const duration = this.reducedMotion ? 0.3 : SPREAD_DURATION;
		const onComplete = () => (this.centred = false);
		gsap.to(this.tweens, { spread: SPREAD.full, duration, ease: 'power2.out', onComplete });
		gsap.to(this.tweens, { vignette: 1, duration, ease: 'sine.inOut' });
		this.growIn(duration);
		this.prints.drop(this.position, this.reducedMotion ? 0 : duration * 0.3);
	}

	/** From here on, its round is in the middle of the screen (at once : the lawn is whole, or not there yet, none is seen) */
	private centre() {
		this.centred = true;
		const { growth, spread } = this.tweens;
		if (spread <= SPREAD.none || (spread >= SPREAD.full && growth <= GROWTH.full)) u.growthCenter.value.set(0, 0);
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
			band: u.growthBand.value * reach,
			whole: this.tweens.spread >= SPREAD.full - 0.01 && Math.abs(this.tweens.growth - GROWTH.full) < 0.01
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
		if (slow) this.centre();
		if (!this.reducedMotion) this.prints.dismiss(this.position, taken);
		const duration = this.reducedMotion ? 0.3 : slow ? SPREAD_DURATION : 1.3;
		gsap.to(this.tweens, { vignette: 0, duration, ease: 'sine.inOut' });
		return new Promise<void>((resolve) => {
			gsap.to(this.tweens, {
				growth: GROWTH.bare,
				duration,
				ease: slow ? 'power2.out' : 'power2.inOut',
				onComplete: resolve
			});
		});
	}

	/**
	 * The prints leave, the lawn stays (a project page lies over it). `toward` : the print opened, which the
	 * path glides on to as on any snap, under the picture flying off it (it stays until then : `take`) : back home, the
	 * lawn already lies there
	 */
	public scatter(taken: number | null = null, toward: number | null = null) {
		this.still = true;
		this.stillAt = this.position;
		gsap.killTweensOf(this, 'stillAt');
		if (toward !== null) {
			const goal = this.rest(MathUtils.clamp(toward, 0, this.prints.end));
			const distance = Math.abs(goal - this.position);
			// (the home's own snap : `HomeGarden`'s `settle`)
			if (distance > 1e-3)
				gsap.to(this, {
					stillAt: goal,
					duration: this.reducedMotion ? 0 : Math.min(2.2, 1.3 + distance),
					ease: 'sine.inOut'
				});
		}
		this.prints.dismiss(toward ?? this.position, taken, toward);
	}

	/**
	 * The prints go at once, the page left for still loading (what the lawn does then is only known once it is there).
	 * Resolves once the last of them is off the screen
	 */
	public seeOff() {
		this.prints.dismiss(this.position);
		return new Promise<void>((resolve) => setTimeout(resolve, this.reducedMotion ? 0 : DEPARTURE * 930));
	}

	/** The print `index` is gone at once : its photo flies to its project page */
	public take(index: number) {
		this.prints.take(index);
	}

	/** Back home from a project : `taken` lies in place unseen while its picture flies back onto it */
	public settle(taken: number) {
		this.still = false;
		this.opened = true;
		this.position = this.rest(this.progress);
		this.prints.settle(this.position, taken);
	}

	/**
	 * The lawn whole again, wherever it was stopped : another page asked for while it withdrew or spread, it stayed so,
	 * the pond waiting for ever to give way to it (nothing, where it is whole)
	 */
	public restore() {
		if (this.meadowing) return this.widen();
		const { growth, spread } = this.tweens;
		// (on its way there already)
		const spreading = gsap.getTweensOf(this.tweens).some(({ vars }) => vars.spread === SPREAD.full);
		if (spreading && growth === GROWTH.full) return;
		const missing = Math.max(
			Math.min(1, Math.abs(growth - GROWTH.full) / Math.abs(GROWTH.bare - GROWTH.full)),
			Math.min(1, (SPREAD.full - spread) / (SPREAD.full - SPREAD.none))
		);
		if (missing < 0.01) {
			this.centred = false;
			return;
		}
		gsap.killTweensOf(this.tweens, 'growth,spread,vignette');
		this.stopSpread();
		this.fauna.wake();
		const duration = this.reducedMotion ? 0.3 : Math.max(1, SPREAD_DURATION * missing);
		const onComplete = () => (this.centred = false);
		gsap.to(this.tweens, {
			growth: GROWTH.full,
			spread: SPREAD.full,
			duration,
			ease: 'power2.out',
			onUpdate: this.loosen(),
			onComplete
		});
		gsap.to(this.tweens, { vignette: 1, duration, ease: 'sine.inOut' });
		this.growIn(duration);
	}

	/** The print laid by `settle` shows (its picture has landed on it) */
	public reveal(index: number) {
		this.prints.reveal(index);
	}

	public gather(delay = 0) {
		this.still = false;
		this.opened = true;
		this.position = this.rest(this.progress);
		this.prints.drop(this.position, delay);
	}

	/** The lawn without prints, under a project page : `spread` false holds it, true spreads it */
	public bare(spread: boolean) {
		this.meadowing = false;
		this.meadowFrom = SPREAD.none;
		this.lifeHeld = false;
		this.position = this.rest(this.progress);
		this.prints.dismiss(this.position);
		if (!spread) {
			this.centred = false;
			gsap.killTweensOf(this.tweens, 'reveal,growth,spread,vignette,meadow');
			this.stopSpread();
			Object.assign(this.tweens, {
				reveal: 1,
				growth: GROWTH.full,
				spread: SPREAD.none,
				vignette: 0,
				band: GROWTH_BAND
			});
			return;
		}
		this.opened = true;
		this.fauna.wake();
		gsap.to(this.tweens, {
			spread: SPREAD.full,
			duration: this.reducedMotion ? 0.6 : SPREAD_DURATION,
			ease: 'power2.out'
		});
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
		if (this.ahead) {
			this.ahead = false;
			this.resize();
		}
		this.running = true;
		this.last = performance.now();
		void this.renderer.setAnimationLoop(this.frame);
	}

	public stop() {
		this.running = false;
		void this.renderer.setAnimationLoop(null);
	}

	public resize() {
		this.pace.stir();
		const canvas = this.renderer.domElement;
		this.width = canvas.clientWidth || innerWidth;
		this.height = canvas.clientHeight || innerHeight;
		Object.assign(this.prints.viewport, { width: this.width, height: this.height });
		const { pixels, pixelRatio } = QUALITY_SETTINGS[this.quality];
		this.ratios = ratiosWithin(pixels, this.width, this.height, pixelRatio, true);
		const { finest, least } = this.ratios;
		if (this.proven) this.pixelRatio = Math.min(this.pixelRatio, finest);
		else {
			// (a small GPU : its least, refined from there ; at ease or not, it drew its first twenty seconds at twice what it could)
			const eased = this.modest || isShaken() ? least : finest;
			// (never finer than it held here last time)
			this.pixelRatio = Math.min(eased, Math.max(this.kept, least * this.pace.floor));
		}
		// (unchanged, the canvas is left as it is : setting its size again reconfigures it and reallocates its targets, at every
		// page change)
		const ratio = this.ahead ? Math.min(AHEAD_RATIO, this.pixelRatio) : this.pixelRatio;
		const drawn =
			this.renderer.getPixelRatio() === ratio &&
			canvas.width === Math.floor(this.width * ratio) &&
			canvas.height === Math.floor(this.height * ratio);
		if (!drawn) {
			this.renderer.setPixelRatio(ratio);
			this.renderer.setSize(this.width, this.height, false);
			this.resized = true;
		}
		this.post.setSize(this.width, this.height, ratio, this.view.fov);
		this.camera.aspect = this.width / this.height;
		this.camera.updateProjectionMatrix();
		this.prints.setScreen(this.portrait, this.unitPixels());
		this.computePathX();
		this.computeRig();
	}

	public dispose() {
		this.stop();
		this.gone = true;
		this.secrets?.dispose();
		this.visitor?.dispose();
		debugScenes.delete(this);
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
		this.writing.dispose();
		this.air.dispose();
		this.fauna.dispose();
		disposeAtlases();
		this.post.dispose();
		this.renderer.dispose();
	}

	/** Its canvas given another size, emptied : drawn at the very next frame, whatever its pace */
	private resized = false;
	/** Until then, on a phone, thirty frames a second (`ease`) */
	private easedUntil = 0;

	/**
	 * For `ms`, on a phone, thirty frames a second, as at rest : a page coming in over the lawn (its pictures sent
	 * to the GPU, its cards laid) left it no room for sixty, and every other frame was late
	 */
	public ease(ms: number) {
		this.easedUntil = Math.max(this.easedUntil, performance.now() + ms);
	}

	/**
	 * Where the GPU is small, the lawn drawn once and left as it is while the pictures of a project's page slide over it :
	 * both together, neither came at more than forty a second on an Android phone (Mali)
	 */
	public freeze(frozen: boolean) {
		this.frozen = frozen && this.modest;
	}
	private frozen = false;

	/** Its lawn there, nothing of it spreading nor withdrawing */
	private get settled() {
		return (
			this.opened &&
			this.tweens.spread >= SPREAD.full - 0.001 &&
			this.tweens.front <= FRONT_IDLE + 1 &&
			this.tweens.fall <= FRONT_IDLE + 1
		);
	}

	private resting(now: number) {
		// (an animal about hops too quickly for thirty a second)
		return this.settled && this.lawnLife >= 1 && !this.secrets?.isLively && this.pace.isLeft(now);
	}

	/** Draws every shader once while the loader hides the canvas, so compiling never stalls in sight */
	private async warm() {
		this.waiting = drawables(this.scene).filter((object) => this.isLate(object));
		this.waiting.forEach((object) => object.layers.disableAll());
		const since = performance.now();
		await this.everything(() => this.precompile());
		compiledIn(performance.now() - since);
		this.everything(() => {
			try {
				this.draw(1 / 60);
			} catch (error) {
				console.warn('[Garden] Its first frame could not be drawn ahead', error);
			}
		});
	}

	/** What is not made yet, kept out of its frames */
	private waiting: Object3D[] = [];
	/** Nothing of it is seen as the lawn opens : what flies, what lives there, its flower beds, the snow out of its season */
	private isLate(object: Object3D) {
		const { air, fauna, snow } = this;
		if (object === snow.mesh) return this.season !== 'winter';
		for (let up: Object3D | null = object; up; up = up.parent)
			if (up === fauna.group || up === fauna.bedsMesh || up === air.mesh || up === air.resting) return true;
		return object === air.motes || object === air.fireflies;
	}

	/**
	 * Then made one after the other, as it runs, each there as soon as it is : all of it waited for, a first visit was kept
	 * a third longer behind the loader
	 */
	private async makeLate() {
		const { renderer, scene } = this;
		// (the lawn spreading first ; one made ahead, or lying under a page, opens nothing)
		const since = performance.now();
		while (!this.ahead && !this.opened && !this.hurried && performance.now() - since < LATE.unopened)
			await sleep(100);
		if (this.opened) await sleep(LATE.after);
		const all = drawables(scene);
		// (behind the loader, nothing moves but its bar)
		const slices = this.hurried ? new Slices(10, 1) : new Slices();
		const { length } = this.waiting;
		for (const [index, object] of this.waiting.splice(0).entries()) {
			const geometry = (object as Mesh).geometry as unknown as { instanceCount?: number };
			const draw = () => {
				const empty = geometry.instanceCount === 0;
				if (empty) geometry.instanceCount = 1;
				drawnAlone(renderer, scene, this.camera, this.post.target, object, all);
				if (empty) geometry.instanceCount = 0;
			};
			try {
				if (this.lost || this.gone) return;
				await writtenInSlices(renderer, draw, slices);
				if (this.lost || this.gone) return;
				await drawnInBackground(renderer, draw);
			} catch (error) {
				console.warn('[Garden] A shader could not be compiled ahead', error);
			}
			object.layers.enable(0);
			this.options.onMade?.(0.62 + (0.33 * (index + 1)) / length);
			await nextFrame();
		}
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
			scene: Mesh | Scene;
			camera: PerspectiveCamera;
			material?: NodeMaterial;
			vertexNode?: NodeMaterial['vertexNode'];
		};
		const calls: Call[] = [];
		const { render } = renderer;
		const own = renderer as unknown as Record<'render', unknown>;
		own.render = (scene: Mesh | Scene, camera: PerspectiveCamera) => {
			const material = (scene as Mesh).material as NodeMaterial | undefined;
			calls.push({ ...state(), scene, camera, material, vertexNode: material?.vertexNode });
		};
		const before = state();
		const materials = new Map<Mesh, Mesh['material']>();
		const vertices = new Map<NodeMaterial, NodeMaterial['vertexNode']>();
		try {
			this.draw(1 / 60);
			apply(before);
			for (const call of calls) {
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
				apply(before);
			}
		} catch (error) {
			console.warn('[Garden] Its shaders could not be compiled ahead', error);
		} finally {
			own.render = render;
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
		[
			[-1, 1],
			[1, 1],
			[1, -1],
			[-1, -1]
		].forEach(([x, y], corner) => {
			_ray.setFromCamera(_ndc.set(x, y), this.camera);
			const hit = _ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -PATH.rest), _hit);
			if (hit) this.firstScreen[corner].copy(hit);
		});
		this.writing.lay(
			this.firstScreen,
			_viewProjection.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse)
		);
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

	/** Where the first screen lies on the lawn : the ground under its corners, from where the free path starts */
	private readonly firstScreen = [0, 1, 2, 3].map(() => new Vector3());

	/** Further screens the page writes on (how far along the path each lies, units) : its titles */
	private writings: readonly Readonly<Record<'wide' | 'narrow', number>>[] = [];
	public setWritings(writings: readonly Readonly<Record<'wide' | 'narrow', number>>[]) {
		this.writings = writings;
	}

	/**
	 * The screens the page writes on as they lie on the lawn now : the first (`index` -1), then each of its `writings`,
	 * while near enough to be seen
	 */
	private layLawn() {
		if (!this.prints.free) return;
		const { start } = this.prints;
		const screen = this.portrait ? 'narrow' : 'wide';
		const lay = (index: number, along: number) => {
			if (Math.abs(this.position - along / PATH.spacing) > 2.4) return;
			const points = this.firstScreen.map((corner): [number, number] => {
				_project.copy(corner);
				_project.x += start.x;
				_project.z += start.y + along;
				_project.project(this.camera);
				return [(_project.x * 0.5 + 0.5) * this.width, (0.5 - _project.y * 0.5) * this.height];
			});
			this.quads.push({ index, kind: 'lawn', points, depth: Infinity });
		};
		lay(-1, 0);
		this.writings.forEach((at, index) => lay(index, at[screen]));
	}

	private frontEdge() {
		const screen = this.prints.screenOf(this.prints.nearest(this.position));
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

	/** Where the path rests for a scroll to `progress` : it lingers at each evenly spaced print */
	private rest(progress: number) {
		return this.prints.free ? progress : dwell(progress);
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
		if (this.prints.free) return this.prints.start.clone().add(new Vector2(0, position * PATH.spacing));
		const index = Math.floor(position);
		const local = position - index;
		const [ia, ib] = [MathUtils.clamp(index, 0, this.count - 1), MathUtils.clamp(index + 1, 0, this.count - 1)];
		const a = this.prints.placement(ia);
		const b = this.prints.placement(ib);
		if (!a || !b) return new Vector2(this.pathX, position * PATH.spacing);
		const first = this.prints.placement(0);
		const across = first
			? MathUtils.lerp(first.print.x, this.pathX, MathUtils.smoothstep(position, 0, 1))
			: this.pathX;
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

	/** The season's day at this hour */
	private daylight() {
		const day = structuredClone(this.day);
		for (const name of ['dawn', 'golden'] as const) {
			const share = this.weather[name];
			if (share < 1e-3) continue;
			const tint = TINTS[name];
			for (const key of ['sun', 'sky'] as const)
				day[key] = day[key].map((value, i) =>
					MathUtils.lerp(value, tint[key][i], share * 0.9)
				) as DayLight['sun'];
			for (const key of ['sunPower', 'skyPower', 'sunHeight', 'exposure'] as const)
				day[key] *= MathUtils.lerp(1, tint[key], share);
		}
		return day;
	}

	/** The hour turning : slowly, or at once the first time (nobody has seen it yet) */
	private followSky(delta: number) {
		let moved = false;
		for (const key of ['dawn', 'golden'] as const) {
			const before = this.weather[key];
			if (before === sky[key]) continue;
			const next = this.opened ? MathUtils.damp(before, sky[key], 1.2, delta) : sky[key];
			this.weather[key] = Math.abs(next - sky[key]) < 1e-3 ? sky[key] : next;
			moved = true;
		}
		if (moved) this.applyLight();
	}

	private applyLight(t = this.duskState.value) {
		const day = this.daylight();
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
		u.canopyShade.value = MathUtils.lerp(day.shade, DUSK.shade, t);
		u.canopyBare.value = day.bare;
	}

	private frame = (now: number) => {
		this.pace.beat(now);
		// (its canvas just emptied : drawn all the same, or its paper would blink through)
		if (this.renderer.isSwamped && !this.resized) return;
		if (this.frozen && this.settled && !this.resized) return;
		const elapsed = (now - this.last) / 1000;
		// (at rest, thirty a second : at sixty, a phone ran hot within minutes. Touched, scrolled, sixty again at once)
		const atRest = this.resting(now) || (this.quality !== 'high' && now < this.easedUntil);
		if (!this.pace.isDue(elapsed, atRest) && !this.resized) return;
		this.resized = false;
		const delta = Math.min(elapsed, 1 / 20);
		this.last = now;
		this.time += delta;
		this.pace.frame(elapsed, atRest);
		this.update(delta);

		try {
			this.draw(delta);
			this.renderer.drawn();
		} catch (error) {
			console.error('[Garden]', error);
			this.fail();
		}
	};

	private draw(delta: number) {
		this.field.update(this.renderer, delta);
		this.wind.update(this.renderer, delta);
		this.readFields();
		this.grass.sort();
		this.post.render();
	}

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
		this.followSky(delta);

		const gust = 0.5 + 0.5 * Math.sin(this.time * 0.37) * Math.sin(this.time * 0.23 + 1.3);
		air.gust = gust;
		air.at = performance.now();
		u.time.value = this.time;
		u.windStrength.value = (0.4 + gust * 0.4) * motion;
		u.windTravel.value += delta * WIND.speed * (0.6 + gust * 0.5) * motion;

		const target = this.still ? this.stillAt : this.rest(this.progress);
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
		this.layLawn();
		this.writing.update(delta, this.prints.start.x, this.prints.start.y, this.prints.free);
		this.options.onFrame?.(this.quads);

		const focused = this.hovered ?? this.prints.nearest(this.position);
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
		this.post.golden.value = this.weather.golden;
		// (the lawn all there, no paper is left bare)
		this.post.papered.value = MathUtils.damp(
			this.post.papered.value,
			lawnShare > 0.999 && !this.meadowing ? 0 : 1,
			lawnShare > 0.999 ? 5 : 60,
			delta
		);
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
			const shown = !this.meadowing && !(litter === this.flowers && this.easter);
			litter.mesh.visible = shown;
			if (litter.shadows) litter.shadows.visible = shown;
		}
		u.growthBand.value = this.tweens.band;
		// (centred on the print as it lies, not as it falls)
		const lying = this.prints.placement(this.prints.nearest(this.position));
		// (to the pond or from it, or no print at all, a project's page come to first : in the middle. Its shape follows the
		// screen all the same : left as it was, the lawn withdrew in an oval, wider than the pond's round, the paper showing
		// between the two)
		if (lying && !this.centred) _project.set(lying.print.x, PATH.rest, lying.print.y).project(this.camera);
		else _project.set(0, 0, 0);
		const middle = u.growthCenter.value;
		middle.x = MathUtils.damp(middle.x, MathUtils.clamp(_project.x, -0.7, 0.7), 4, delta);
		middle.y = MathUtils.damp(middle.y, MathUtils.clamp(_project.y, -0.7, 0.7), 4, delta);
		const aspect = this.width / this.height;
		u.growthAspect.value = aspect;
		u.growthReach.value = Math.hypot((1 + Math.abs(middle.x)) * aspect, 1 + Math.abs(middle.y));
		u.front.value = this.tweens.front;
		u.fallFront.value = this.tweens.fall;
		_target.set(focus.x, 0, focus.y);
		this.calm = MathUtils.damp(this.calm, this.hovered !== null ? 1 : 0, 2, delta);
		this.air.update(this.time, delta, this.calm, _target, this.camera, standing);
		const lamped = this.prints.placement(this.prints.nearest(this.position));
		// (the lamp glides over to the print come in front, its pool following it across the grass : moved at once, it
		// would light the new one all of a sudden)
		if (lamped) {
			const lamp = u.lamp.value;
			const [x, z] = [lamped.print.x + LAMP.x, lamped.print.y + LAMP.z];
			const glide = this.lampPlaced
				? (k: number, to: number) => MathUtils.damp(k, to, 1.8, delta)
				: (_: number, to: number) => to;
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
					? _pointerScreen.set(
							(this.pointer.x * 0.5 + 0.5) * this.width,
							(0.5 - this.pointer.y * 0.5) * this.height
						)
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
			const [x, y] = [_project.x * 0.5 + 0.5, 0.5 - _project.y * 0.5];
			const over = this.quads.find(
				({ kind, points }) => kind === 'print' && insideQuad(points, x * this.width, y * this.height)
			);
			(this.post.glows.array[i] as Vector4).set(
				x,
				y,
				0.11 / Math.max(depth, 0.5),
				_project.z < 1 ? glow.w * (over ? this.prints.haloOver(over.index) : 1) : 0
			);
		}

		this.ground.update();
		this.leaves.update();
		this.flowers?.update();
		const snowing =
			(seasonUniforms.snow.from.value as number) > 0.001 || (seasonUniforms.snow.to.value as number) > 0.001;
		this.field.snowing = snowing;
		this.grass.snowing.value = snowing ? 1 : 0;
		this.snow.update(snowing);
		this.keepSecrets(delta, snowing);
	}

	/** Its secrets, fetched and made ready once the lawn is all there, a moment nothing else happens */
	private keepSecrets(delta: number, snowing: boolean) {
		const { later, tread } = this;
		const open = this.lawnEverywhere && this.lawnLife >= 1;
		if (open && !this.fetching && !this.reducedMotion) {
			this.fetching = true;
			void import('./Secrets')
				.then(async ({ GardenSecrets }) => {
					if (this.gone) return;
					const secrets = new GardenSecrets(
						this.inputs,
						this.fauna,
						() => this.sheetBoxes(),
						() => this.middlePrint(),
						tread
					);
					await secrets.ready(later);
					await this.readySecrets(secrets.group);
					if (this.gone) return secrets.dispose();
					this.secrets = secrets;
					this.scene.add(secrets.group);
				})
				.catch((error: unknown) => console.warn('[Garden] Its secrets could not come', error));
		}
		this.receive(delta);
		if (!this.secrets) return;
		this.secrets.group.visible = open;
		this.secrets.update({
			delta,
			time: this.time,
			camera: this.camera,
			open,
			night: u.dusk.value > 0.6,
			snowing,
			focus: _target,
			pointer: this.pointerActive && this.pointerGroundValid ? this.pointerGround : null,
			places: Array.from({ length: this.count }, (_, i) => this.prints.placement(i)?.print).filter(
				(place) => !!place
			)
		});
	}

	/** On the 404's round, someone comes to sit by one who keeps getting lost */
	private receive(delta: number) {
		const { later, tread } = this;
		// (the page left : they go back down in the ground first)
		if (this.visitor && (!this.meadowing || this.visitor.leaving)) {
			if (!this.visitor.leaving) this.visitor.leave();
			if (this.visitor.run(delta, this.time, this.camera)) return;
			this.scene.remove(this.visitor.group);
			this.visitor.dispose();
			this.visitor = null;
			this.inviting = false;
		}
		if (!this.meadowing) return void (this.inviting = false);
		const radius = meadowRadius(this.width, this.height) / this.unitPixels();
		if (!this.inviting && guestNow() >= 0 && !this.reducedMotion) {
			this.inviting = true;
			void import('./Visitor')
				.then(async (module) => {
					const visitor = new module.Visitor(guestNow(), radius, tread);
					await visitor.ready(later);
					await this.readySecrets(visitor.group);
					if (this.gone || !this.meadowing || this.visitor) return visitor.dispose();
					this.visitor = visitor;
					this.scene.add(visitor.group);
				})
				.catch((error: unknown) => console.warn('[Garden] No one could come', error));
		}
		if (!this.visitor) return;
		// (on the ground, where the camera at rest looks at it : swaying, it turns round them as round the grass)
		const { x, y: z } = this.focusPoint();
		const middle = _hit.set(
			x,
			0,
			z - (PATH.rest + _plane.constant) / Math.tan(MathUtils.degToRad(this.view.pitch))
		);
		this.visitor.update(
			delta,
			this.time,
			middle,
			this.tweens.meadow,
			this.field.snowing,
			this.pointerActive && this.pointerGroundValid ? this.pointerGround : null,
			this.camera
		);
	}

	/** Their shaders written and made a little at a time, between the frames : nothing stalls as one first shows */
	private async readySecrets(group: Group) {
		const { renderer, scene, camera } = this;
		const draw = () => {
			const shown = scene.children.map((child) => [child, child.visible] as const);
			shown.forEach(([child]) => (child.visible = false));
			const own: [Object3D, boolean][] = [];
			group.traverse((object) => {
				own.push([object, object.visible]);
				object.visible = true;
			});
			scene.add(group);
			const before = renderer.getRenderTarget();
			renderer.setRenderTarget(this.post.target);
			renderer.render(scene, camera);
			renderer.setRenderTarget(before);
			scene.remove(group);
			own.forEach(([object, visible]) => (object.visible = visible));
			shown.forEach(([child, visible]) => (child.visible = visible));
		};
		await writtenInSlices(renderer, draw, new Slices());
		if (!this.gone) await drawnInBackground(renderer, draw);
	}

	/** The print the path rests on, its corners on the screen */
	private middlePrint() {
		const middle = this.prints.nearest(this.position);
		return this.quads.find(({ kind, index }) => kind === 'print' && index === middle)?.points ?? null;
	}

	/** What lies on the screen now (CSS px) */
	private sheetBoxes() {
		return this.quads
			.filter(({ kind }) => kind !== 'lawn')
			.map(({ points }) => {
				const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
				return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
			});
	}

	private readonly later = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
	/** The grass gives under someone standing in it : where they hide it from the eye, a little beyond their feet */
	private readonly tread = (x: number, z: number, radius: number, strength: number) => {
		const { x: ex, y: ey, z: ez } = this.camera.position;
		const beyond = 0.26 / Math.max(1, ey - 0.26);
		this.field.weigh(x + (x - ex) * beyond, z + (z - ez) * beyond, radius, strength);
	};
	private visitor: Visitor | null = null;
	private inviting = false;
	private secrets: GardenSecrets | null = null;
	/** The flowers give their place to painted eggs */
	private readonly easter = feast() === 'easter';
	private fetching = false;
	private gone = false;
	private readonly inputs;

	/** The note under the pointer (or its tag, pinned on it) : where on it the pointer is, for it to lean toward it */
	private leanNote(under: ScreenQuad | null) {
		const note =
			under && (under.kind === 'note' || under.kind === 'tag')
				? this.quads.find((quad) => quad.kind === 'note' && quad.index === under.index)
				: null;
		this.hoveredNote = note ? note.index : null;
		if (note) this.pointerOn(note, this.noteCursor);
	}

	/** Where the pointer is on a sheet, from its middle (-1..1 across and down) */
	private pointerOn({ points: [tl, tr, br, bl] }: ScreenQuad, cursor: Vector2) {
		const x = (this.pointer.x * 0.5 + 0.5) * this.width - (tl[0] + tr[0] + br[0] + bl[0]) / 4;
		const y = (-this.pointer.y * 0.5 + 0.5) * this.height - (tl[1] + tr[1] + br[1] + bl[1]) / 4;
		const across = [(tr[0] - tl[0] + br[0] - bl[0]) / 2, (tr[1] - tl[1] + br[1] - bl[1]) / 2];
		const down = [(bl[0] - tl[0] + br[0] - tr[0]) / 2, (bl[1] - tl[1] + br[1] - tr[1]) / 2];
		const span = (axis: number[]) => axis[0] * axis[0] + axis[1] * axis[1] || 1;
		cursor.set(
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
			quad.index === other.index &&
			(quad.kind === 'tag') !== (other.kind === 'tag') &&
			(quad.kind === 'note' || other.kind === 'note')
				? quad.kind === 'tag'
				: quad.depth < other.depth;
		for (const quad of this.quads) {
			// (a label's line leads nowhere : what is under it answers)
			if (quad.kind === 'lawn' || quad.kind === 'line' || !insideQuad(quad.points, x, y)) continue;
			if (!best || over(quad, best)) best = quad;
		}
		return best;
	}

	/** The GPU's own time per frame (ms), where the device can tell it */
	public get gpuTime() {
		return this.pace.gpuTime;
	}

	/** For `?debug` : its GPU time, resolution, blades and photos */
	public debugInfo(): DebugInfo | null {
		if (!this.running) return null;
		const canvas = this.renderer.domElement;
		const photos = this.prints.memory;
		return {
			kind: 'garden',
			gpu: this.gpuTime,
			ratio: this.pixelRatio,
			finest: this.ratios.finest,
			density: this.density,
			text: [
				`jardin · écran ${(1 / this.pace.vsync).toFixed(0)} Hz · GPU ${this.gpuTime === null ? 'non mesurable' : `${this.gpuTime.toFixed(1)} ms`}`,
				`${canvas.width}×${canvas.height} (×${this.pixelRatio.toFixed(2)} sur ×${this.ratios.finest.toFixed(2)}) · qualité ${this.quality}`,
				`brins ${(this.density * 100).toFixed(0)} % · photos ${photos.count} / ${(photos.bytes / 1e6).toFixed(0)} Mo`
			].join('\n')
		};
	}
}
