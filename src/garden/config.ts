/** The garden's calibration. One world unit is 10 cm : a print is about one unit wide. */
import { isHandheld } from '#utils/device.ts';

import { drawnBySoftware } from './gpu';

/** `light` : the slowest GPUs, or none */
export type Quality = 'high' | 'low' | 'light';

/**
 * `pixelRatio` : the finest it draws at (a phone : 2 on its ×3 screen, sharp where 1.5 was soft, at 60 frames a second
 * on an iPhone, scrolled ; ×3 hardly finer for twice the pixels). `pixels` : the most it ever draws (a fast GPU was given finer and
 * finer ones, until it was busy all the time) ; `minDensity` : how far its blades may thin to keep its frame rate ;
 * `wider` : its blades, this much wider. Its pixels
 * never go under the screen's own (`leastRatio`) : under them, all of it is blurred.
 */
const TIERS = {
	// (half the blades it had, each a third wider : as full, for half the work, on a laptop its battery)
	high: {
		density: 1300,
		wider: 1.35,
		pixelRatio: 2,
		pixels: 4.2e6,
		minDensity: 0.45,
		dofTaps: 24,
		occlusionTaps: 10,
		samples: 4,
		press: 448,
		flying: 26,
		motes: 260
	},
	// (`press` : the lawn's press under the sheets, texels across ; smooth as it is, a third of them on a phone, whose
	// GPU spent more on it than on all the rest of the scene)
	low: {
		density: 1300,
		wider: 1,
		pixelRatio: 2,
		pixels: 2.4e6,
		minDensity: 0.4,
		dofTaps: 20,
		occlusionTaps: 10,
		samples: 4,
		press: 288,
		flying: 18,
		motes: 140
	},
	// (its blades fewer, each wider ; no smoothing of their edges, what costs a PC's own chip the most)
	light: {
		density: 800,
		wider: 1,
		pixelRatio: 1.5,
		pixels: 1.4e6,
		minDensity: 0.4,
		dofTaps: 10,
		occlusionTaps: 8,
		samples: 1,
		press: 192,
		flying: 8,
		motes: 40
	}
};

type Tuning = Partial<(typeof TIERS)['low']>;

/** (in development only : `localStorage['garden-tune']`, JSON over the tier's settings, to compare them on a device) */
export const TUNING: Tuning = (() => {
	if (!import.meta.env.DEV || typeof localStorage === 'undefined') return {};
	try {
		return JSON.parse(localStorage.getItem('garden-tune') ?? '{}') as Tuning;
	} catch {
		return {};
	}
})();

export const QUALITY_SETTINGS = {
	high: { ...TIERS.high, ...TUNING },
	low: { ...TIERS.low, ...TUNING },
	light: { ...TIERS.light, ...TUNING }
} as const;

/**
 * Over its tier's, where the GPU is small (`isSmallGPU` : an average phone, a PC with only its processor's own chip). Its
 * frame spent as long on its blur as on its grass, on an Android phone (Mali) ; and there, how many blades it draws is what
 * costs, not their shape : half as many, each `wider`, fewer leaves and flowers (`litter`, a share), some six more frames
 * a second as the home scrolls, its lawn as full
 */
export const MODEST_SETTINGS = { dofTaps: 10, occlusionTaps: 6, density: 650, wider: 1.3, litter: 0.6 } as const;

/** Pixels drawn per CSS px where no GPU draws, at the least and the finest : a few images a second, but never a smear */
const SOFTWARE_RATIO = { least: 0.75, finest: 1 };

/**
 * A scene made ahead, behind another : its shaders are the same whatever its size, so it is made small, and takes its
 * own size once, as it first shows (hundreds of megabytes held for nothing until then, on a large screen)
 */
export const AHEAD_RATIO = 0.25;

/** The most pixels drawn per CSS px, on this screen, up to `most` */
export const finestRatio = (most: number) =>
	drawnBySoftware() ? SOFTWARE_RATIO.finest : Math.min(window.devicePixelRatio || 1, most);

/** Drawn finely enough for the larger pictures to show */
export const isDense = () => finestRatio(2) >= 1.5;

/** The fewest pixels drawn per CSS px on a phone : under them, its prints' edges are stairs, its grass a smear */
const LEAST_ON_PHONE = 1.5;

/** The fewest pixels drawn per CSS px, out of `finest` : the screen's own, or on a dense screen 0.6 of its finest */
const leastRatio = (finest: number) =>
	drawnBySoftware() ? SOFTWARE_RATIO.least : Math.min(finest, Math.max(1, finest * 0.6));

/**
 * The finest and the least a scene of this size is drawn at (pixels per CSS px, up to `most`), within `pixels` in all. (On
 * a large dense screen, a 5K one, its finest was its least too : no room left to keep its pace.) `crisp` : on a phone, never under
 * `LEAST_ON_PHONE`, where its pixels allow it (a tablet has twice as many)
 */
export const ratiosWithin = (pixels: number, width: number, height: number, most: number, crisp = false) => {
	const whole = finestRatio(most);
	const fitting = Math.sqrt(pixels / Math.max(width * height, 1));
	const held = crisp && isHandheld() && fitting >= LEAST_ON_PHONE ? Math.min(whole, LEAST_ON_PHONE) : 0;
	const least = Math.max(leastRatio(whole), held);
	return {
		finest: Math.max(least, Math.min(whole, fitting)),
		least: fitting < least ? Math.min(least, 1) : least
	};
};

export const CAMERA = {
	fov: 30,
	/** Degrees from the horizon */
	pitch: 58,
	/** Units visible at the focus plane, at least */
	minWidth: 4.3,
	minHeight: 2.8,
	portraitWidth: 1.85,
	/** Units at the focus plane, radians ; how slowly it follows (Hz) */
	parallax: 0.07,
	parallaxTilt: 0.012,
	parallaxFrequency: 0.45,
	/** Reach (units) and pace (rad/s) */
	idle: 0.035,
	idlePace: 0.21
} as const;

export const PATH = {
	spacing: 3.2,
	meander: 0.34,
	rest: 0.3,
	lift: 1.7
} as const;

export const PRINT = {
	photoPortrait: [0.92, 1.38],
	photoLandscape: [1.38, 0.92],
	photoSquare: [1.08, 1.08],
	note: { height: 0.34, extra: 0.06 },
	tag: 0.058,
	/** On a small screen the tag must still be read and touched : it grows up to `tagGrowth` times */
	tagScreen: 400,
	tagGrowth: 1.5
} as const;

/** A print's white frame, in shares of its photo's shorter side : its sides and its top, its chin */
const FRAME = { border: 0.042 / 0.92, chin: 0.16 / 0.92 };

/** The white frame round a photo `width` × `height`, in the same unit : one rule for every print of the site */
export const frameOf = (width: number, height: number) => {
	const short = Math.min(width, height);
	return { border: FRAME.border * short, chin: FRAME.chin * short };
};

/** The same for a stylesheet (`print-frame`), as shares of the whole sheet's width */
export const frameShares = (width: number, height: number) => {
	const { border, chin } = frameOf(width, height);
	const whole = width + border * 2;
	return { '--border': (border / whole).toFixed(4), '--chin': (chin / whole).toFixed(4) };
};

export const EXTRA = {
	/** Their photos : an instant film's, a square one, a taller one */
	formats: [
		[0.46, 0.62],
		[0.52, 0.52],
		[0.5, 0.74]
	],
	scale: [0.95, 1.22],
	turn: 0.7,
	near: 1.1,
	apart: 0.2,
	/** In the print's half sizes (x away from the note, z toward the camera) ; 1 over it, 0 slid under it */
	anchors: [
		[-1.08, -0.42, 0],
		[-0.98, 0.62, 0],
		[-0.22, -1.1, 0],
		[0.58, -1.02, 0],
		[-0.38, 1.1, 0],
		[0.32, 1.12, 0]
	],
	portraitAnchors: [
		[-1.02, -0.42, 0],
		[0.18, -1.08, 0],
		[-0.6, -1.0, 0],
		[-0.95, 0.52, 0],
		[0.98, -0.48, 0]
	],
	/** Shares of their own size : lying over it, slid under it */
	reach: [0.14, 0.34],
	/** When their print rises they slide clear of it by this margin (units) */
	clearance: 0.06,
	liftGrowth: 0.35
} as const;

export const GRASS = {
	length: 0.5,
	/** The lawn's height, a share of `length` : what lies on it follows */
	height: 0.72,
	lengthVariation: 0.45,
	width: 0.028,
	leanMin: 0.25,
	leanMax: 0.95,
	curl: 0.55,
	/** All blades up to `near` (units), then (near / distance)^falloff, at least farShare */
	near: 11,
	falloff: 1.7,
	farShare: 0.22,
	lodNear: 12,
	lodFar: 15.5
} as const;

export const WIND = {
	/** Radians, on the ground : x right, z toward the camera */
	direction: -0.35,
	speed: 0.28,
	waveScale: 9,
	waveBend: 0.24,
	flutter: 0.035,
	/** The grass under a gust : a spring (Hz), its damping (a little past upright as it rises back) */
	gustSpring: 0.75,
	gustDamping: 0.34
} as const;

/**
 * Contact shadows from the view's depth : where something lies over the lawn (a print, a leaf, a clump), what is just
 * under and around it is a little darker. Reach (units), the depth step that counts (units : nearer than this is the
 * same surface, farther is not touching), how far behind the flowers are put to be left out of it (units), strength
 */
export const OCCLUSION = {
	reach: 0.22,
	touching: [0.008, 0.05],
	apart: [0.35, 0.9],
	aside: 1.2,
	strength: 0.74
} as const;

export const FIELD = {
	/** (drawn again at every frame : half as fine where the processor draws) */
	get resolution() {
		return drawnBySoftware() ? 224 : 448;
	},
	/** Radius (units), spring (Hz), damping ratio */
	radius: 0.42,
	frequency: 2.1,
	damping: 0.62
} as const;

/** The 404 meadow's radius on screen (CSS px) : the same as the page's `--meadow`, `min(40vw, 27vh)` */
export const meadowRadius = (width: number, height: number) => Math.min(width * 0.4, height * 0.27);
