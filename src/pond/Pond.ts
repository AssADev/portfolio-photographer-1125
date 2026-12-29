import gsap from 'gsap';
import {
	Color,
	DepthTexture,
	Group,
	HalfFloatType,
	MathUtils,
	Mesh,
	NoToneMapping,
	type NodeMaterial,
	type Object3D,
	PerspectiveCamera,
	Plane,
	PlaneGeometry,
	Raycaster,
	RenderTarget,
	SRGBColorSpace,
	Scene,
	Vector2,
	Vector3,
	Vector4
} from 'three/webgpu';

import { between, ease as eased } from '#utils/math.ts';
import { asked, feast, hasFireworks, isChristmas, lucky } from '#utils/secrets.ts';

import type { WaterTitle as Title } from '#stores/pond.ts';
import { $find } from '#stores/secrets.ts';

import { type Around, Dance } from '../garden/Dance';
import { Glows } from '../garden/Glows';
import { Midsummer } from '../garden/Midsummer';
import { Renderer } from '../garden/Renderer';
import { Slices, drawables, drawnAlone, drawnInBackground, writtenInSlices } from '../garden/background';
import { AHEAD_RATIO, ratiosWithin } from '../garden/config';
import { DUSK_TIME } from '../garden/dusk';
import { eclipse } from '../garden/eclipse';
import { type FoundGPU, compiledIn, drawnBySoftware, isShaken, isSmallGPU } from '../garden/gpu';
import { Pace, remembered } from '../garden/pace';
import type { Season } from '../garden/seasons';
import type { Vec2 } from '../garden/shared';
import { sky } from '../garden/sky';
import { gardenImage, loadTiled } from '../garden/textures';
import { cue } from '../sound/cues';
import { type DebugInfo, debugScenes } from '../utils/debug';
import { isHandheld } from '../utils/device';
import { sleep } from '../utils/sleep';
import { Fireworks } from './Fireworks';
import { Flora } from './Flora';
import { PadEggs } from './PadEggs';
import { PaperBoat } from './PaperBoat';
import { PondAir } from './PondAir';
import { PondFauna } from './PondFauna';
import { PondPost } from './PondPost';
import { Ripples } from './Ripples';
import { Shadows } from './Shadows';
import { DRIFT_HEIGHT, SnowDrifts } from './SnowDrifts';
import { WaterDepths } from './WaterDepths';
import { WaterTitle } from './WaterTitle';
import { Weeds } from './Weeds';
import { Whirl } from './Whirl';
import { depthNode, driftAt, iceAt, iceNode, iceThreshold } from './field';
import { type Creatures, PondLife, shapeCreatures } from './life/PondLife';
import {
	MAX_HOLES,
	POND_LOOKS,
	type PondLook,
	STARS,
	TRAIL,
	TRAIL_LIFE,
	WATER,
	applyLook,
	dawnOf,
	eclipsedOf,
	goldenOf,
	isRareSky,
	mixLook,
	nightOf,
	pu,
	reddenedOf,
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

/** Where the moon is mirrored in the water, on the screen (-1..1) */
const MOON = [0.56, 0.52] as const;
/** Pressed this near its middle, it is the moon that is pressed (rad ; its disc : 0.02) */
const MOON_REACH = 0.045;

/**
 * A shooting star, by night : how long it takes across the screen (s), how much of its way its trail holds, how long
 * before the first, between two (s)
 */
const STAR = { lasts: [1.5, 2.1], trail: 0.42, first: [25, 60], next: [70, 160] } as const;
/** A whole shower of them, one night visit in so many, once : when (s), for how long (s), how far apart at its height (s) */
const SHOWER = { odds: 4, after: [40, 90], lasts: 16, apart: [0.1, 0.55] } as const;

/** The northern lights, some winter nights (one visit in so many) : how long they take to come, last, stay away (s) */
const AURORA = { odds: 3, first: [5, 14], fades: 9, lasts: [55, 95], away: [40, 90] } as const;
/** A paper boat, one visit in so many */
const BOAT_ODDS = 4;

/** A held click : after how long a plant sprouts (s), then how often, how far apart */
const HOLD = { jitter: 0.07, step: 0.12 };
/**
 * Held where it is this long (s), it throws food to the fish instead : a pinch every so often (s), so many grains in
 * each, this far around (m), so many at most. Moved farther than this (CSS px, by then or since), it is no longer held still
 */
const FEED = { after: 0.45, every: 0.62, pinch: [6, 11], around: 0.1, most: 84, still: 9, since: 20 } as const;
/** Its page asked for and waited for : its shaders written for longer at a time (ms) */
const HURRIED_SLICE = 10;
/**
 * And its objects made at once, at most : some fifty shaders asked for together, a small one drawing needs right away (a
 * title's mipmaps) waited behind them all, the page held with it for a second and a half
 */
const HURRIED_AT_ONCE = 3;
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
const _light = new Color();
const _clear = new Color();

/** What it is made of, a piece at a time : all its materials in one go would hold a slow machine's page */
function* shapeParts(maps: PondMaps, shadows: Shadows) {
	const title = new WaterTitle();
	const underScene = new Scene();
	const ripples = new Ripples((world: Vec2) =>
		iceNode(frayedIceField(maps, world, depthNode(world)), pu.iceThreshold)
	);
	yield;
	const drifts = new SnowDrifts(maps, shadows, title);
	yield;
	const flora = new Flora(ripples, maps, shadows, title);
	yield* flora.shape(underScene);
	yield;
	const weeds = new Weeds();
	underScene.add(weeds.mesh);
	return { title, underScene, ripples, drifts, flora, weeds };
}
type Parts = ReturnType<typeof shapeParts> extends Generator<unknown, infer Made> ? Made : never;

/** The sheet in the middle of the screen, if one is wholly there and leaves room around it */
const middleSheet = (): Around | null => {
	const [w, h] = [innerWidth, innerHeight];
	let nearest: DOMRect | null = null;
	let least = h * 0.42;
	for (const element of document.querySelectorAll('[data-sheet]')) {
		const box = element.getBoundingClientRect();
		if (box.top < 0 || box.bottom > h || box.height < h * 0.18 || box.width > w * 0.85) continue;
		// (a pile of them : the largest, on top)
		const away = Math.hypot(box.x + box.width / 2 - w / 2, box.y + box.height / 2 - h / 2) - box.height * 0.2;
		if (away >= least) continue;
		least = away;
		nearest = box;
	}
	if (!nearest) return null;
	const { left, top, right, bottom } = nearest;
	return [
		[left, top],
		[right, top],
		[right, bottom],
		[left, bottom]
	];
};

/**
 * A pond seen from above, its banks never in sight : its water (the sky and the trees in it, its bottom through it),
 * the ripples the pointer draws, its plants and insects by season ; in winter partly frozen, snow on the ice that a
 * click breaks. The page's scroll carries the eye along it.
 */
export class Pond {
	public readonly scene = new Scene();
	private readonly view = { ...POND_VIEW };
	public readonly camera = new PerspectiveCamera(this.view.fov, 1, 0.05, 60);
	private readonly ripples: Ripples;
	private readonly water: Mesh;
	/** Its bottom and its sky, drawn beforehand, coarser */
	private readonly depths: WaterDepths;
	/** The page's title, written in the water */
	private readonly title: WaterTitle;
	/** What lies under the water's face (the stems), drawn first from the same eye : the water shows it through itself */
	private readonly underScene: Scene;
	/** All that lives in the water, under its face */
	private readonly life: PondLife;
	private readonly under = new RenderTarget(1, 1, { type: HalfFloatType, depthTexture: new DepthTexture(1, 1) });
	/** Its face, and the same with the rare sights in it, taken only while there are any ; whether that one is `made` */
	private readonly faces: { plain: NodeMaterial; rare: NodeMaterial; made: boolean };
	private readonly drifts: SnowDrifts;
	private readonly flora: Flora;
	/** Rooted in its bed */
	private readonly weeds: Weeds;
	private readonly fauna: PondFauna;
	/** The frost on the lens, in winter */
	private readonly post: PondPost;
	/** What the air carries, by season */
	private readonly air: PondAir;
	/** By night, left alone, its fireflies dance */
	private readonly dance: Dance;
	/** The otter's flash */
	private readonly flash = new Glows(1, 0.46, [1, 0.97, 0.9], 0.9, 0.16);
	/** At Easter */
	private readonly eggs: PadEggs | null = null;
	private readonly whirl: Whirl;
	/** By themselves some nights of the year ; any night, for who presses the moon */
	private readonly fireworks = new Fireworks(hasFireworks());
	private readonly boat: PaperBoat | null = null;
	private readonly midsummer: Midsummer | null = null;
	private readonly aurora = {
		may: isChristmas() || lucky('aurora', AURORA.odds),
		on: false,
		left: asked('aurora') ? 1 : between(...AURORA.first),
		much: 0
	};
	/** The shooting stars : until the next (s), until the shower, how far into it (s ; below 0, none), the way they all fall in it */
	private readonly heavens = {
		wait: asked('star') ? 4 : between(...STAR.first),
		shower: asked('shower') ? 4 : lucky('shower', SHOWER.odds) ? between(...SHOWER.after) : Infinity,
		raining: -1,
		side: 1
	};
	/** Each of them : how far along it is (0..1 ; below 0, none), how long it takes (s), how bright, its way on the screen */
	private readonly stars = Array.from({ length: STARS }, () => ({
		at: -1,
		lasts: 1,
		bright: 1,
		from: new Vector2(),
		to: new Vector2()
	}));
	/** The hour's light, as it shows now : each easing toward `sky` */
	private readonly weather = { dawn: 0, golden: 0 };
	/** Its first frame drawn : from then on, the light turns slowly */
	private lit = false;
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
	private held: {
		x: number;
		y: number;
		fromX: number;
		fromY: number;
		/** When it began, when the next crumb falls (s), how many did */
		since: number;
		next: number;
		fed: number;
		sownX: number;
		sownZ: number;
		/** Not known yet ; moved : plants on its way ; still : crumbs */
		does: 'wait' | 'sow' | 'feed';
		/** It fell on open water */
		wet: boolean;
	} | null = null;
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
	/** The least it may be drawn at (pixel ratio) */
	private leastRatio = 1;
	/** Never shown yet (`AHEAD_RATIO`) */
	private ahead = true;
	/** Its frame rate kept, as the garden's : its resolution within what the GPU draws in time */
	private readonly pace: Pace;

	private constructor(
		private readonly renderer: Renderer,
		maps: PondMaps,
		small: boolean,
		private readonly shadows: Shadows,
		parts: Parts,
		creatures: Creatures
	) {
		({
			title: this.title,
			underScene: this.underScene,
			ripples: this.ripples,
			drifts: this.drifts,
			flora: this.flora,
			weeds: this.weeds
		} = parts);
		renderer.toneMapping = NoToneMapping;
		renderer.outputColorSpace = SRGBColorSpace;
		renderer.onLost = () => this.fail();
		this.pace = new Pace(
			renderer,
			{
				// (as it is drawn : its size never goes under its least, whatever was asked)
				level: () => Math.max(this.sharpness, (this.leastRatio / this.finestRatio) * this.pace.floor),
				least: () => Math.max(LEAST_SHARPNESS, this.leastRatio / this.finestRatio),
				finest: () => 1,
				set: (sharpness) => this.sharpen(sharpness)
			},
			undefined,
			'pond'
		);
		// (the level it held here last time ; a first time on a phone, its least : at its finest, an iPhone draws it at
		// forty frames a second, scrolled, its first seconds stuttering until its pace brings it down. It refines from there)
		const coarse = (this.handheld = isHandheld());
		this.sharpness = MathUtils.clamp(
			remembered('pond')?.level ?? (coarse || small || isShaken() ? 0.6 : 1),
			LEAST_SHARPNESS * this.pace.floor,
			1
		);
		// (where the processor draws, what changes slowly over it is worked out at its corners : one every 25 cm)
		const [wide, corners] = drawnBySoftware() ? [40, 160] : [80, 1];
		this.water = new Mesh(new PlaneGeometry(wide, wide, corners, corners));
		this.water.rotation.x = -Math.PI / 2;
		this.water.frustumCulled = false;
		this.depths = new WaterDepths(this.ripples, maps, this.water, small);
		const face = (rare: boolean) =>
			createWaterMaterial(
				this.ripples,
				maps,
				this.under.texture,
				this.under.depthTexture!,
				this.drifts,
				this.title,
				this.depths.target.textures,
				rare,
				small
			);
		this.faces = { plain: face(false), rare: face(true), made: false };
		this.water.material = this.faces.plain;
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
			creatures
		);
		this.dance = new Dance(
			0.16,
			0,
			() =>
				[...document.querySelectorAll('[data-sheet], .pond-line')].map((element) =>
					element.getBoundingClientRect()
				),
			middleSheet
		);
		this.whirl = new Whirl(maps);
		this.scene.add(this.whirl.mesh);
		this.shadows.cast(this.whirl.mesh, null);
		this.flash.mesh.visible = false;
		this.scene.add(this.dance.mesh, this.flash.mesh);
		this.shadows.cast(this.dance.mesh, null);
		this.shadows.cast(this.flash.mesh, null);
		if (feast() === 'easter') {
			this.eggs = new PadEggs(maps);
			this.scene.add(this.eggs.mesh);
			this.shadows.cast(this.eggs.mesh, this.eggs.caster);
		}
		if (lucky('boat', BOAT_ODDS)) {
			this.boat = new PaperBoat(maps);
			this.scene.add(this.boat.mesh);
			this.shadows.cast(this.boat.mesh, this.boat.caster);
		}
		if (feast() === 'solstice') {
			this.midsummer = new Midsummer(0.2, 2.6, true);
			this.scene.add(this.midsummer.mesh);
			this.shadows.cast(this.midsummer.mesh, null);
		}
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
		gpu: FoundGPU,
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
		// (its creatures shaped one after the other, its plants grown kind after kind, a task each : on a slow machine, a
		// long task would hold the page)
		const later = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
		const maps = { noise, canopy };
		// (first : the materials made after it read its map)
		const shadows = new Shadows();
		const inTurn = async <T>(work: Generator<unknown, T>) => {
			let made = work.next();
			for (; !made.done; made = work.next()) await later();
			await later();
			return made.value;
		};
		const creatures = await inTurn(shapeCreatures(maps));
		const parts = await inTurn(shapeParts(maps, shadows));
		const pond = new Pond(renderer, maps, isSmallGPU(gpu), shadows, parts, creatures);
		pond.reducedMotion = options.reducedMotion ?? false;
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
		this.fauna.setNight(night || this.darkened);
	}

	/** An eclipse passing over it, a frame ago ; so dark by day that it is night to what lives there */
	private eclipsed = false;
	private darkened = false;
	/** The eclipse in the water, as it goes. Whether anything of it moved */
	private followEclipse() {
		const { on, moon, at, dark, seen } = eclipse;
		if (!on && !this.eclipsed) return false;
		this.eclipsed = on;
		pu.eclipse.value.set(at, moon ? 0 : seen, dark, moon ? seen : 0);
		const darkened = !moon && dark > 0.55;
		if (darkened !== this.darkened) {
			this.darkened = darkened;
			this.fauna.setNight(this.isNight || darkened);
		}
		return true;
	}

	/** The page's scroll, in screen heights */
	public setScroll(screens: number) {
		if (screens !== this.scroll) this.pace.stir();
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
		const { finest, least } = ratiosWithin(4.2e6, this.width, this.height, 2);
		this.finestRatio = finest;
		this.leastRatio = least;
		// (under its least only where even that was too much : `STRAINED`)
		const own = Math.max(this.leastRatio * this.pace.floor, this.finestRatio * this.sharpness);
		const ratio = this.ahead ? Math.min(AHEAD_RATIO, own) : own;
		this.renderer.setPixelRatio(ratio);
		this.renderer.setSize(this.width, this.height, false);
		this.under.setSize(Math.round(this.width * ratio), Math.round(this.height * ratio));
		this.depths.setSize(this.width * ratio, this.height * ratio);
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
		// (the moon, as far as it is : it keeps its place on the screen as the page scrolls)
		_ray.setFromCamera(_ndc.set(...MOON), this.camera);
		const { x: mx, y: my, z: mz } = _ray.ray.direction;
		pu.moon.value.set(mx, -my, mz);
	}

	/**
	 * No plant over this box of the screen (CSS px) once the page is scrolled to `screens`, the eye at rest (none : they
	 * stand everywhere)
	 */
	public keepClear(
		box: { left: number; top: number; width: number; height: number } | null,
		screens: number,
		now: boolean
	) {
		const pitch = MathUtils.degToRad(this.view.pitch);
		const slope = 1 / Math.tan(pitch);
		if (!box) return this.flora.keepClear(null, null, slope, now);
		const eye = this.camera.clone();
		const z = screens * this.viewHeight;
		eye.position.set(0, Math.sin(pitch) * this.distance, z + Math.cos(pitch) * this.distance);
		eye.lookAt(0, 0, z);
		eye.updateMatrixWorld();
		const at = (x: number, y: number) => {
			_ray.setFromCamera(_ndc.set((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1), eye);
			return _ray.ray.intersectPlane(_plane, new Vector3()) ?? new Vector3();
		};
		const around = ({ left, top, width, height }: typeof box) => {
			const [right, bottom] = [left + width, top + height];
			const corners = [at(left, top), at(right, top), at(left, bottom), at(right, bottom)];
			const [xs, zs] = [corners.map(({ x }) => x), corners.map((corner) => corner.z)];
			return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...zs), bottom: Math.max(...zs) };
		};
		const view = around({ left: 0, top: 0, width: this.width, height: this.height });
		this.flora.keepClear(around(box), view, slope, now);
	}

	private groundAt(x: number, y: number) {
		_ray.setFromCamera(_ndc.set((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1), this.camera);
		return _ray.ray.intersectPlane(_plane, _hit);
	}

	public pointerMove(x: number, y: number) {
		this.pace.stir();
		this.pointer.set(x, y);
		this.pointerOn = true;
		this.leanTarget.set((x / this.width) * 2 - 1, -((y / this.height) * 2 - 1));
		const { held } = this;
		if (!held) return;
		held.x = x;
		held.y = y;
		if (Math.hypot(x - held.fromX, y - held.fromY) > (held.does === 'feed' ? FEED.since : FEED.still))
			held.does = 'sow';
	}

	public pointerLeave() {
		this.pointerOn = false;
		this.hadPrevious = false;
		this.hasMark = false;
		this.leanTarget.set(0, 0);
		this.held = null;
	}

	/**
	 * A click : on the water a drop ; on the snow a kick that pushes it aside, thin or heaped in a drift (once in a
	 * place : the ice is bare there already). Held and moved, plants sprout on its way over the water ; held still, it feeds
	 * the fish (`still` : it was held already) ; over the ice, nothing (it never digs on).
	 */
	public press(x: number, y: number, still = false) {
		this.pace.stir();
		if (this.reducedMotion) return;
		const hit = this.groundAt(x, y);
		// (the moon, where no ice hides it)
		if (this.isNight && !eclipse.on && hit && iceAt(hit.x, hit.z, pu.iceThreshold.value) < 0.5) {
			const { x: mx, y: my, z: mz } = _ray.ray.direction;
			const { x: ax, y: ay, z: az } = pu.moon.value;
			if (Math.hypot(mx - ax, my + ay, mz - az) < MOON_REACH) {
				// (nothing grows over it)
				this.held = null;
				this.fireworks.start();
				this.ripples.push(hit.x, hit.z, 0.028, -0.0045);
				return cue('drop', x);
			}
		}
		this.held = {
			x,
			y,
			fromX: x,
			fromY: y,
			since: still ? -Infinity : this.time,
			next: 0,
			fed: 0,
			sownX: hit?.x ?? 0,
			sownZ: hit?.z ?? 0,
			does: 'wait',
			wet: false
		};
		if (!hit) return;
		const threshold = pu.iceThreshold.value;
		if (iceAt(hit.x, hit.z, threshold) > 0.5) {
			// (heard only if some of it breaks : the bare ice is silent)
			if (this.diggable(hit.x, hit.z) && this.dig(hit.x, hit.z)) cue('dig', x);
			return;
		}
		cue('drop', x);
		this.ripples.push(hit.x, hit.z, 0.028, -0.0045);
		this.fauna.startle(hit.x, hit.z);
		if (this.life.startle(hit.x, hit.z)) {
			cue('found', x);
			$find.set({ what: 'fish', x, y });
		}
		this.held.wet = true;
	}

	/** Let go : a mere click, a few plants grow there */
	public release() {
		const { held } = this;
		this.held = null;
		if (held?.does === 'wait' && held.wet) this.bloom(held.sownX, held.sownZ);
	}

	/** On the snow over the ice */
	private diggable(x: number, z: number) {
		return pu.snow.value > 0.5 && iceAt(x, z, pu.iceThreshold.value) > 0.5;
	}

	/**
	 * A kick into the snow : in a hole or at its edge, that hole widens where it is (it never moves : one clean hole,
	 * dug further at each kick) ; once at its widest, or elsewhere, a new one, which melds with any it meets.
	 * Whether any broke
	 */
	private dig(x: number, z: number) {
		const slots = pu.holes.array as Vector4[];
		let nearest = -1;
		let best = Infinity;
		for (let i = 0; i < this.holes; i++) {
			const reach = Math.hypot(slots[i].x - x, slots[i].y - z) - this.holeSizes[i] * 1.15;
			if (reach < 0.025 && reach < best && this.holeSizes[i] < DIG.widest) {
				best = reach;
				nearest = i;
			}
		}
		if (nearest < 0) {
			const inside = slots
				.slice(0, this.holes)
				.some((hole, i) => Math.hypot(hole.x - x, hole.y - z) < this.holeSizes[i] * 0.7);
			return !inside && this.kickSnow(x, z);
		}
		const hole = slots[nearest];
		const away = Math.hypot(x - hole.x, z - hole.y);
		this.holeSizes[nearest] = Math.min(Math.max(this.holeSizes[nearest] + DIG.step, away + 0.02), DIG.widest);
		this.scatter(x, z);
		return true;
	}

	private kickSnow(x: number, z: number) {
		const slots = pu.holes.array as Vector4[];
		const farthest = () => {
			const away = slots.map((hole, i) => (this.holeSizes[i] ? Math.hypot(hole.x - x, hole.y - z) : 0));
			return away.indexOf(Math.max(...away));
		};
		const filled = this.holeSizes.indexOf(0);
		const index = this.holes < MAX_HOLES ? this.holes++ : filled < 0 ? farthest() : filled;
		this.holeSizes[index] = MathUtils.randFloat(0.04, 0.05);
		slots[index].set(x, z, 0.001, this.time);
		pu.holeCount.value = this.holes;
		// (none left for the next kick : the farthest one fills in again, slowly, rather than the snow no longer breaking)
		if (this.holes === MAX_HOLES && !this.holeSizes.includes(0)) this.holeSizes[farthest()] = 0;
		this.scatter(x, z);
		return true;
	}

	/** Bits of snow thrown up, from the top of the drift if there is one */
	private scatter(x: number, z: number) {
		this.fauna.burst(x, z, driftAt(x, z, pu.iceThreshold.value) * DRIFT_HEIGHT);
	}

	/** Held still : a pinch of crumbs, then another, on the open water, between the pads */
	private feeding() {
		const { held } = this;
		if (!held || held.does === 'sow' || !held.wet || this.time - held.since < FEED.after) return;
		held.does = 'feed';
		// (nothing sprouts there once it is let go)
		this.rested = true;
		if (held.fed >= FEED.most || this.time < held.next) return;
		held.next = this.time + FEED.every * MathUtils.randFloat(0.7, 1.4);
		const hit = this.groundAt(held.x, held.y);
		if (!hit) return;
		const [hx, hz] = [hit.x, hit.z];
		// (each pinch falls a little aside of the last, close together at its heart, a few grains farther)
		const [px, pz] = [hx + MathUtils.randFloatSpread(0.07), hz + MathUtils.randFloatSpread(0.07)];
		const pinch = MathUtils.randInt(...FEED.pinch);
		for (let i = 0, thrown = 0; i < pinch * 4 && thrown < pinch; i++) {
			const angle = Math.random() * Math.PI * 2;
			const reach = Math.random() ** 1.3 * FEED.around * (1 + i * 0.03);
			const x = px + Math.sin(angle) * reach;
			const z = pz + Math.cos(angle) * reach;
			if (iceAt(x, z, pu.iceThreshold.value) > 0.2 || this.life.taken(x, z)) continue;
			if (this.flora.pads.some(([ax, az, size]) => Math.hypot(ax - x, az - z) < size * 1.05)) continue;
			held.fed++;
			thrown++;
			this.life.feed(x, z, px, pz);
		}
	}

	/** Held and moved : plants sprout on its way, a step apart, on the open water (over the ice, nothing) */
	private sprouting() {
		const held = this.held;
		if (held?.does !== 'sow') return;
		const hit = this.groundAt(held.x, held.y);
		if (!hit) return;
		if (Math.hypot(hit.x - held.sownX, hit.z - held.sownZ) < HOLD.step) return;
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
		this.unfolding = null;
		this.fireworks.hold();
		this.flora.hold();
		this.life.hold();
		this.fauna.hold();
	}

	/**
	 * It comes to be, as the garden does : the water first, then its plants (their stems, leaves, flowers), the koi and the
	 * skaters coming in from past the edges
	 */
	public unfold() {
		if (this.waiting) {
			this.unfolding = () => this.unfold();
			return;
		}
		const quick = this.reducedMotion;
		this.fireworks.unfold();
		this.flora.unfold(quick ? 0 : 0.8);
		this.life.enter(quick ? 0 : 2.6);
		this.fauna.enter(quick ? 0 : 3.4);
	}

	/**
	 * Its shaders made beforehand, while the page is quiet : each object drawn alone where it is drawn (the scene's
	 * target, the water's underside), then its shadow, one at a time. Their pipelines are made off the GPU's own thread
	 * (`drawnInBackground`) : made on it, a shader compiling would hold every frame of the garden up.
	 *
	 * The water first (its face, its snow, its ripples, the pass to the screen : `afloat`), enough for the pond to open :
	 * all of it waited for, a slow machine kept the visitor on the bare lawn for eight seconds. What lives in it is then
	 * made as it runs, kept out of its frames until it is all there (`waiting`), and only comes up then.
	 * `pause` : between two of them, given how long the last one held the page (ms)
	 */
	public warm(pause?: (held: number) => Promise<void>) {
		return (this.warming ??= this.makeAll(pause).catch((error) => {
			console.error('[Pond] Its shaders could not be made', error);
			this.fail();
		}));
	}

	private async makeAll(pause?: (held: number) => Promise<void>) {
		const device = (this.renderer.backend as unknown as { device?: GPUDevice }).device;
		const making: Promise<unknown>[] = [];
		let underWay = 0;
		let held = 0;
		const calm = new Slices();
		const hasty = new Slices(HURRIED_SLICE, 1);
		// (`alone` : draws one object only, the others hidden, itself one kept out of the frames maybe. Its shaders are
		// written a slice at a time, then it is drawn)
		const make = async (draw: () => void, alone = true) => {
			const drawn = () => {
				if (alone) this.keepOut(false);
				draw();
				this.keepOut(true);
			};
			if (alone) await writtenInSlices(this.renderer, drawn, this.hurried && !this.running ? hasty : calm);
			if (this.lost) return;
			const from = performance.now();
			const made = drawnInBackground(this.renderer, drawn);
			const done = () => void underWay--;
			underWay++;
			made.then(done, done);
			making.push(made);
			held = performance.now() - from;
		};
		const settle = async () => {
			// (hurried : a few being made at once, a task each, waited for together at the end)
			if (this.hurried && !this.running) {
				do await sleep(0);
				while (underWay >= HURRIED_AT_ONCE && !this.lost);
				return;
			}
			await Promise.all(making.splice(0));
			// (the pond there already : its frames in between)
			if (this.running) return sleep(Math.max(16, held));
			await device?.queue.onSubmittedWorkDone();
			await pause?.(held);
			await new Promise<void>((resolve) => {
				if (window.requestIdleCallback) window.requestIdleCallback(() => resolve(), { timeout: 250 });
				else setTimeout(resolve, 16);
			});
		};
		const first = new Set<Object3D>([this.water, this.drifts.mesh, this.air.mesh]);
		const places: [Scene, RenderTarget][] = [
			[this.scene, this.post.target],
			[this.underScene, this.under]
		];
		this.waiting = places.flatMap(([scene]) => drawables(scene)).filter((object) => !first.has(object));
		this.keepOut(true);

		const objects = async (scene: Scene, target: RenderTarget, wanted: (object: Object3D) => boolean) => {
			const all = drawables(scene);
			for (const object of all) {
				if (!wanted(object)) continue;
				if (this.lost) return;
				// (as it draws it, then all of them as they were : its frames come in between)
				const alone = () => drawnAlone(this.renderer, scene, this.camera, target, object, all);
				await make(alone);
				await settle();
			}
		};
		const shadowsOf = async (wanted: (object: Object3D) => boolean) => {
			for (const draw of this.shadows.primers(this.renderer, this.scene, [this.water], wanted)) {
				if (this.lost) return;
				await make(draw);
				await settle();
			}
		};
		const isFirst = (object: Object3D) => first.has(object);
		const isAfter = (object: Object3D) => !first.has(object);

		await objects(this.scene, this.post.target, isFirst);
		await objects(this.depths.scene, this.depths.target, () => true);
		await shadowsOf(isFirst);
		const view = this.footprint();
		const steps = [
			() => this.ripples.compile(this.renderer),
			() => this.drifts.compile(this.renderer),
			() => make(() => this.post.render(), false),
			() => {
				_focus.set(view.x, 0, view.z);
				const sun = pu.sunDirection.value;
				make(
					() => this.shadows.update(this.renderer, this.scene, _focus, view.extent * 1.3, sun, [this.water]),
					false
				);
			}
		];
		for (const step of steps) {
			if (this.lost) break;
			await step();
			await settle();
		}
		await Promise.all(making.splice(0));
		this.isAfloat = true;
		this.setAfloat();

		// (its other face, before anything rare may come)
		if (this.lost) return;
		await make(() => {
			this.water.material = this.faces.rare;
			drawnAlone(this.renderer, this.scene, this.camera, this.post.target, this.water, drawables(this.scene));
			this.water.material = this.faces.plain;
		});
		await Promise.all(making.splice(0));
		this.faces.made = true;

		for (const [scene, target] of places) await objects(scene, target, isAfter);
		await shadowsOf(isAfter);
		await Promise.all(making);
		this.keepOut(false);
		this.waiting = null;
		this.unfolding?.();
		this.unfolding = null;
	}

	/** What is not made yet, out of its frames (a frame would make it all at once, the page frozen meanwhile) */
	private waiting: Object3D[] | null = null;
	private keepOut(out: boolean) {
		this.waiting?.forEach((object) => (object.layers.mask = out ? 0 : 1));
	}

	private warming: Promise<void> | null = null;
	private hurried = false;
	/** Its life asked for before it was made : it comes up as soon as it is */
	private unfolding: (() => void) | null = null;
	private isAfloat = false;
	private setAfloat!: () => void;
	private readonly afloat = new Promise<void>((resolve) => (this.setAfloat = resolve));

	/**
	 * Its page asked for before its shaders were made : those of its water without waiting for quiet, for `most` (ms) at
	 * the longest, what was there before still moving. Started at once, its first frame made them all, the page frozen
	 * (six seconds on an Android phone, whose half-minute of quiet had not gone by)
	 */
	public async hurry(most: number) {
		this.hurried = true;
		void this.warm();
		const since = performance.now();
		await Promise.race([this.afloat, sleep(most)]);
		compiledIn(performance.now() - since);
	}

	public start() {
		if (this.running || this.lost) return;
		if (this.ahead) {
			this.ahead = false;
			this.resize(this.width, this.height);
		}
		this.running = true;
		this.pace.stir();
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

	private readonly draw = (now?: number) => {
		const failed = (error: unknown) => {
			console.error('[Pond]', error);
			this.fail();
		};
		// (opened before its water was made, so long was it : what is not made yet is left out of its frames, never made in
		// one go, the page frozen for seconds)
		if (!this.isAfloat) return void drawnInBackground(this.renderer, () => this.frame(now)).catch(failed);
		try {
			this.frame(now);
		} catch (error) {
			failed(error);
		}
	};

	/** Its light or its season changing, fireworks over it : not at rest */
	private isTurning = false;

	/** `now` : when the screen shows it, not when it is reached (that wavers by a few ms : so did all that moves) */
	private frame(now = performance.now()) {
		this.pace.beat(now);
		if (this.renderer.isSwamped) return;
		const elapsed = Math.max(0, now - this.last) / 1000;
		if (this.halved && elapsed < 1 / 40 && !this.resized) return;
		const atRest = this.pace.isLeft(now) && !this.isTurning;
		if (!this.pace.isDue(elapsed, atRest) && !this.resized) return;
		this.resized = false;
		const delta = Math.min(elapsed, 0.1);
		this.last = now;
		this.pace.frame(elapsed, atRest);
		this.time += delta;
		pu.time.value = this.time;

		// The season changing, the night falling : its look, the ice setting or thawing
		const hidden = this.followEclipse();
		const lit = this.fireworks.update(delta, this.camera, this.isNight && !this.reducedMotion, this.shown);
		const turned = this.followSky(delta) || hidden || lit;
		this.isTurning = turned || this.change.t < 1 || this.dusk.value !== this.applied;
		if (turned || this.change.t < 1 || this.look !== POND_LOOKS[this.season] || this.dusk.value !== this.applied) {
			this.look =
				this.change.t >= 1
					? POND_LOOKS[this.season]
					: mixLook(this.from, POND_LOOKS[this.season], this.change.t);
			this.applied = this.dusk.value;
			const { dark, moon } = eclipse;
			pu.moonlit.value = this.dusk.value;
			pu.night.value = Math.max(this.dusk.value, moon ? 0 : dark * 0.86);
			let look = styled(this.look, WATER);
			const { dawn, golden } = this.weather;
			if (dawn > 0) look = mixLook(look, dawnOf(look), dawn);
			if (golden > 0) look = mixLook(look, goldenOf(look), golden);
			if (this.dusk.value > 0) look = mixLook(look, nightOf(look), this.dusk.value);
			if (dark > 0) look = mixLook(look, moon ? reddenedOf(look) : eclipsedOf(look), dark);
			applyLook(look);
			if (lit) {
				const { glow } = this.fireworks;
				pu.skyZenith.value.add(_light.copy(glow).multiplyScalar(0.16));
				pu.skyHorizon.value.add(_light.copy(glow).multiplyScalar(0.3));
				pu.sunColor.value.add(_light.copy(glow).multiplyScalar(0.75));
			}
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
						// (as much in a second whatever the screen : one of 240 images a second stirred it four times as much)
						const share = Math.min(1, delta * 60);
						const strength = -0.0009 * MathUtils.clamp(speed / 1.1, 0.12, 1.5) * share;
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
		this.feeding();
		// (the holes broken in the snow stay as it melts away, forgotten only once it is gone : never filled in at once)
		if (this.holes && this.season !== 'winter' && this.change.snow < 0.001) this.clearHoles();
		// (the holes widen to their size, smoothly ; one filling in, slower)
		const slots = pu.holes.array as Vector4[];
		for (let i = 0; i < this.holes; i++)
			slots[i].z = MathUtils.damp(slots[i].z, this.holeSizes[i], this.holeSizes[i] ? 9 : 3, delta);

		const view = this.footprint();
		this.air.update(delta, view.x, view.z, this.season, this.life.afloat);
		this.weeds.update(
			delta,
			this.season,
			view,
			this.pointerOn && this.hadPrevious && !this.reducedMotion ? this.previous : null
		);
		this.fauna.update(delta, this.time, this.camera);
		const { whirl } = this;
		whirl.update(
			delta,
			this.time,
			this.pointerOn && this.hadPrevious && !this.reducedMotion ? this.previous : null,
			this.season,
			this.camera.aspect < 0.8
		);
		const { turning } = whirl;
		turning.forEach((spin) => this.flora.whirl(spin, delta));
		// (nothing sprouts where the pointer rests after it)
		if (turning.length) this.rested = true;
		this.life.update(
			delta,
			this.time,
			view,
			this.pointerOn && this.hadPrevious ? this.previous : null,
			turning,
			this.reducedMotion
		);
		this.dance.update(delta, this.camera, this.isNight && !this.reducedMotion);
		this.eggs?.update(delta, this.flora.pads);
		this.midsummer?.update({
			delta,
			time: this.time,
			camera: this.camera,
			night: this.isNight && !this.reducedMotion
		});
		// (never among the ice)
		this.boat?.update(
			delta,
			this.life.surroundings,
			this.life.afloat,
			!this.reducedMotion && this.season !== 'winter' && pu.iceThreshold.value > 1.5
		);
		const { flash } = this.life;
		this.flash.mesh.visible = !!flash;
		if (flash) this.flash.set(0, flash.at.x, flash.at.y, flash.at.z, flash.bright ** 2 * 2.2);
		this.fallStars(delta);
		this.lightNorth(delta);
		const otter = this.life.passing;
		if (otter) this.fauna.makeWay(otter.x, otter.z, 0.5);
		else for (const { x, z, reach } of this.life.afloat) this.fauna.makeWay(x, z, reach + 0.16);
		const boat = this.boat?.at;
		if (boat) this.fauna.makeWay(boat.x, boat.z, 0.26);
		this.flora.update(delta, this.time);
		this.flora.look(view);
		this.ripples.update(this.renderer, delta, view.x, view.z);
		// (wider than the view : seen in perspective, the far edge of the screen takes in more than its footprint)
		this.drifts.update(this.renderer, delta, view.x, view.z, view.extent * 1.45);
		this.water.material = this.faces.made && isRareSky() ? this.faces.rare : this.faces.plain;
		_focus.set(view.x, 0, view.z);
		this.shadows.update(this.renderer, this.scene, _focus, view.extent * 1.3, pu.sunDirection.value, [this.water]);
		this.renderUnder();
		this.depths.render(this.renderer, this.camera);
		// (the frost creeps in with the snow, and the pointer wipes it)
		this.post.update(
			delta,
			this.change.snow,
			this.pointerOn ? { x: this.pointer.x / this.width, y: this.pointer.y / this.height } : null
		);
		// (always through its pass : one set of shaders, made beforehand, whether the frost or the shore's round is on or not)
		this.post.render();
		this.renderer.drawn();
	}

	/** Some winter nights, the northern lights come and go in the water */
	private lightNorth(delta: number) {
		const { aurora } = this;
		const night = aurora.may && this.isNight && this.season === 'winter';
		if (night && (aurora.left -= delta) < 0) {
			aurora.on = !aurora.on;
			const [least, most] = aurora.on ? AURORA.lasts : AURORA.away;
			aurora.left = between(least, most);
		}
		const toward = night && aurora.on ? 1 : 0;
		// (gone with the night, faster)
		const step = delta / (night ? AURORA.fades : 1.6);
		aurora.much = MathUtils.clamp(aurora.much + MathUtils.clamp(toward - aurora.much, -step, step), 0, 1);
		pu.aurora.value = eased(aurora.much) * (0.86 + Math.sin(this.time * 0.23) * 0.14);
	}

	/** By night, now and then, a shooting star crosses the sky in the water ; some nights, a whole shower */
	private fallStars(delta: number) {
		const { heavens, stars } = this;
		if (this.isNight && !this.reducedMotion) {
			if (heavens.raining < 0 && (heavens.shower -= delta) < 0) {
				heavens.shower = asked('shower') ? 8 : Infinity;
				heavens.raining = 0;
				heavens.wait = 0;
				heavens.side = Math.random() < 0.5 ? -1 : 1;
			}
			const raining = heavens.raining >= 0;
			if (raining && (heavens.raining += delta) > SHOWER.lasts) {
				heavens.raining = -1;
				heavens.wait = between(...STAR.next);
			}
			if ((heavens.wait -= delta) < 0) {
				this.throwStar(raining);
				// (a few at first, then many, then a few)
				const height = Math.sin((Math.max(0, heavens.raining) / SHOWER.lasts) * Math.PI);
				heavens.wait = raining
					? between(...SHOWER.apart) * (2.4 - height * 1.6)
					: asked('star')
						? 5
						: between(...STAR.next);
			}
		} else heavens.raining = -1;

		let brightest = 0;
		stars.forEach((star, i) => {
			const [head, tail] = [pu.stars.array[i] as Vector4, pu.starTails.array[i] as Vector4];
			if (star.at >= 0 && (star.at += delta / star.lasts) >= 1) star.at = -1;
			head.w = 0;
			if (star.at < 0 || !this.isNight) return;
			const toward = (k: number, out: Vector4) => {
				_ray.setFromCamera(_ndc.copy(star.from).lerp(star.to, k), this.camera);
				const { x, y, z } = _ray.ray.direction;
				out.set(x, -y, z, 0);
			};
			toward(star.at, head);
			toward(Math.max(0, star.at - STAR.trail), tail);
			head.w = star.bright * eased(star.at / 0.12) * eased((1 - star.at) / 0.3);
			brightest = Math.max(brightest, head.w);
		});
		pu.starLight.value = brightest;
	}

	/** One more : from beyond an edge of the screen to beyond the other ; in a shower, all the same way, some burning out early */
	private throwStar(raining: boolean) {
		const star = this.stars.find(({ at }) => at < 0);
		if (!star) return;
		const side = raining ? this.heavens.side : Math.random() < 0.5 ? -1 : 1;
		const long = raining ? between(0.5, 1) : 1;
		const start = raining ? between(-1.5, 0.5) : -1.25;
		star.from.set(side * start, raining ? between(0.55, 1.25) : between(0.45, 1.05));
		star.to.set(
			star.from.x + side * 2.7 * long,
			star.from.y - (raining ? between(1.25, 1.45) : between(0.8, 1.5)) * long
		);
		star.lasts = between(...STAR.lasts) * (raining ? long * 0.85 : 1);
		star.bright = raining ? between(0.4, 1) : 1;
		star.at = 0;
	}

	/** The hour turning : slowly, or at once the first time. Whether anything of it moved */
	private followSky(delta: number) {
		let moved = false;
		for (const key of ['dawn', 'golden'] as const) {
			const before = this.weather[key];
			if (before === sky[key]) continue;
			const next = this.lit ? MathUtils.damp(before, sky[key], 1.2, delta) : sky[key];
			this.weather[key] = Math.abs(next - sky[key]) < 1e-3 ? sky[key] : next;
			moved = true;
		}
		this.lit = true;
		return moved;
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
		this.weeds.dispose();
		this.whirl.dispose();
		this.fauna.dispose();
		this.life.dispose();
		this.boat?.dispose();
		this.midsummer?.dispose();
		this.water.geometry.dispose();
		this.depths.dispose();
		this.renderer.dispose();
	}
}
