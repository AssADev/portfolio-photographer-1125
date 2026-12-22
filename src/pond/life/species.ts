import type { Season } from '../../garden/seasons';

/** Each fish's coat, as the shader reads it */
export const SKIN = {
	/** White, red */
	kohaku: 0,
	/** White, red, black */
	sanke: 1,
	/** Black, red, white */
	showa: 2,
	/** Gold */
	ogon: 3,
	/** Grey-blue, bronze : the fallen leaves */
	ochiba: 4,
	comet: 5,
	rudd: 6,
	perch: 7,
	/** Pearl white, its fins veils */
	pearl: 8,
	sterlet: 9,
	/** Pure gold : the one to catch */
	golden: 10
} as const;
type Skin = (typeof SKIN)[keyof typeof SKIN];

export type Species = {
	/** Its length (m), more small ones than large */
	length: [number, number];
	/** How fast it cruises (m/s), how deep (m) ; the least water it swims in (m) */
	cruise: [number, number];
	depth: [number, number];
	shallow: number;
	/** How sharply it turns (rad/s), how quick it answers (1 : a koi) */
	turn: number;
	nimble: number;
	/** Its tail : beats (rad/s) at rest, and more by m/s */
	beat: [number, number];
	/** Its body : half width at the shoulders (× its length), where its head ends (0..1), its snout (small : blunt, over 1 : pointed), how tall */
	body: [width: number, head: number, snout: number, height: number];
	/** Its fins : the tail's length, its spread, the side fins' length (× its length) ; how far it sways */
	fins: [tail: number, spread: number, side: number, sway: number];
	/** Swims in a shoal : how far apart (m) */
	shoal?: number;
	/** From the pointer : flees (1 : at full tilt), drifts aside (a little), or comes to it (below 0) */
	shy: number;
	/** The shoals flee it */
	hunts?: boolean;
};

const KOI: Species = {
	length: [0.14, 0.36],
	cruise: [0.05, 0.11],
	depth: [0.14, 0.3],
	shallow: 0.3,
	turn: 0.75,
	nimble: 1,
	beat: [2.6, 26],
	body: [0.13, 0.3, 0.55, 0.82],
	fins: [0.26, 0.15, 0.13, 0.13],
	shy: 0.15
};

export const SPECIES = {
	koi: KOI,
	/** Comet goldfish : small, lively, their tails as long as half their bodies ; they come to the pointer, curious */
	comet: {
		length: [0.1, 0.15],
		cruise: [0.07, 0.13],
		depth: [0.07, 0.16],
		shallow: 0.22,
		turn: 1.8,
		nimble: 2.2,
		beat: [4, 34],
		body: [0.125, 0.3, 0.6, 0.95],
		fins: [0.5, 0.12, 0.15, 0.12],
		shoal: 0.2,
		shy: -1
	},
	/** Rudd : a shoal turning as one, silver, their fins red */
	rudd: {
		length: [0.075, 0.115],
		cruise: [0.09, 0.14],
		depth: [0.06, 0.14],
		shallow: 0.2,
		turn: 3,
		nimble: 3.6,
		beat: [5, 40],
		body: [0.1, 0.28, 0.7, 1.25],
		fins: [0.22, 0.13, 0.1, 0.11],
		shoal: 0.11,
		shy: 1
	},
	/** Perch : alone, striped, its fins orange ; it glides toward the rudd */
	perch: {
		length: [0.24, 0.27],
		cruise: [0.05, 0.1],
		depth: [0.12, 0.18],
		shallow: 0.26,
		turn: 1.1,
		nimble: 1.7,
		beat: [2.2, 30],
		body: [0.105, 0.34, 0.85, 1.15],
		fins: [0.2, 0.13, 0.12, 0.11],
		shy: 0.6,
		hunts: true
	},
	/** Butterfly koi, pearl white : its fins long veils trailing after it, barely moving */
	pearl: {
		length: [0.34, 0.37],
		cruise: [0.035, 0.05],
		depth: [0.1, 0.15],
		shallow: 0.26,
		turn: 0.45,
		nimble: 0.7,
		beat: [1.5, 20],
		body: [0.115, 0.28, 0.6, 0.85],
		fins: [0.62, 0.3, 0.34, 0.085],
		shy: 0.12
	},
	/** Sterlet : a small sturgeon, long, its snout pointed, pale plates along its back */
	sterlet: {
		length: [0.44, 0.5],
		cruise: [0.05, 0.075],
		depth: [0.14, 0.22],
		shallow: 0.3,
		turn: 0.55,
		nimble: 0.9,
		beat: [1.8, 22],
		body: [0.072, 0.44, 1.15, 0.8],
		fins: [0.2, 0.09, 0.13, 0.12],
		shy: 0.3
	},
	/** The golden fish, a single one : quick, wary, off as soon as the pointer comes near */
	golden: {
		length: [0.125, 0.135],
		cruise: [0.07, 0.12],
		depth: [0.06, 0.1],
		shallow: 0.22,
		turn: 2.4,
		nimble: 3,
		beat: [4.5, 36],
		body: [0.125, 0.3, 0.6, 1],
		fins: [0.44, 0.16, 0.16, 0.12],
		shy: 1
	}
} satisfies Record<string, Species>;
export type SpeciesName = keyof typeof SPECIES;

/**
 * Who swims in each season, how many (on a narrow screen, on a wide one), in which coats (each as many times as it is
 * named) : a few, each seen, never a crowd
 */
export const ROSTER: Record<Season, [SpeciesName, [narrow: number, wide: number], readonly Skin[]][]> = {
	spring: [
		['koi', [1, 2], [SKIN.kohaku]],
		['comet', [2, 3], [SKIN.comet]]
	],
	summer: [['koi', [2, 3], [SKIN.sanke, SKIN.ogon]]],
	autumn: [
		['koi', [1, 2], [SKIN.ochiba, SKIN.ogon]],
		['rudd', [5, 7], [SKIN.rudd]],
		['perch', [1, 1], [SKIN.perch]]
	],
	winter: [
		['koi', [1, 1], [SKIN.showa]],
		['pearl', [1, 1], [SKIN.pearl]],
		['sterlet', [1, 1], [SKIN.sterlet]]
	]
};
