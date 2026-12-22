import { Color } from 'three/webgpu';

export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;

export type Season = (typeof SEASONS)[number];

/**
 * What a season changes on the lawn. Colours in sRGB, converted when uploaded. Every value is blended between two
 * seasons by the front of the change, which crosses the lawn.
 */
export type SeasonLook = {
	/** The blades : root, middle, tip ; the dry ones and their share */
	root: string;
	mid: string;
	tip: string;
	dry: string;
	dryShare: number;
	/** Length (×) */
	length: number;
	/** The ground under the blades */
	soil: string;
	/** Dead leaves on the lawn, flowers (0..1) */
	leaves: number;
	flowers: number;
	/** Frost on the tips, snow on the ground (0..1) */
	frost: number;
	snow: number;
};

/** Between two looks (a change of season interrupted halfway) : colours blended in linear light */
export function mixLooks(a: SeasonLook, b: SeasonLook, t: number): SeasonLook {
	const mixed = { ...a };
	for (const key of Object.keys(a) as (keyof SeasonLook)[]) {
		const from = a[key];
		const to = b[key];
		if (typeof from === 'string')
			(mixed[key] as string) = `#${new Color(from).lerp(new Color(to as string), t).getHexString()}`;
		else (mixed[key] as number) = from + ((to as number) - from) * t;
	}
	return mixed;
}

export const SEASON_LOOKS: Record<Season, SeasonLook> = {
	spring: {
		root: '#1d3a12',
		mid: '#3f7a20',
		tip: '#86b44c',
		dry: '#8d9a52',
		dryShare: 0.04,
		length: 0.95,
		soil: '#2b2a15',
		leaves: 0.13,
		flowers: 0.6,
		frost: 0,
		snow: 0
	},
	summer: {
		root: '#1f3410',
		mid: '#47731f',
		tip: '#9fae50',
		dry: '#b8a45c',
		dryShare: 0.12,
		length: 1.05,
		soil: '#33301a',
		leaves: 0.13,
		flowers: 0.55,
		frost: 0,
		snow: 0
	},
	autumn: {
		root: '#1b2e0f',
		mid: '#3d6a1f',
		tip: '#7c9440',
		dry: '#a08a4a',
		dryShare: 0.1,
		length: 1,
		soil: '#2e2716',
		leaves: 0.58,
		flowers: 0.34,
		frost: 0,
		snow: 0
	},
	winter: {
		root: '#17261c',
		mid: '#3a5842',
		tip: '#94aa9c',
		dry: '#97978a',
		dryShare: 0.16,
		length: 0.78,
		soil: '#2a2a22',
		leaves: 0.1,
		flowers: 0.42,
		frost: 1,
		snow: 0.85
	}
};

/**
 * What falls through the air, a soft botany : true shapes simplified, colours softened (powder pink, peach, butter,
 * sage, lilac, pale sky, cream), the light through the petals
 */
export const SPECIES = [
	'cherry',
	'rose',
	'poppy',
	'lavender',
	'samara',
	'ginkgo',
	'olive',
	'eucalyptus',
	'snow'
] as const;
export type Species = (typeof SPECIES)[number];
export const SPECIES_INDEX = Object.fromEntries(SPECIES.map((name, index) => [name, index])) as Record<Species, number>;

/**
 * How much of each falls, by season (about 2 in all : the air's whole share ; less, fewer) : spring the cherry's
 * petals, summer the roses' and the poppies' and the lavender, autumn the ginkgo and the samaras, winter a little snow and
 * the cold leaves of the eucalyptus. Petals, never whole flowers : a head lying flat over one of the lawn's read as a
 * flower in a flower
 */
const SEASON_AIR: Record<Season, Partial<Record<Species, number>>> = {
	spring: { cherry: 1.75 },
	summer: { poppy: 0.55, lavender: 0.6, rose: 0.75 },
	autumn: { ginkgo: 0.9, samara: 0.18, olive: 0.45, eucalyptus: 0.3, rose: 0.25 },
	winter: { snow: 1.4, eucalyptus: 0.2, olive: 0.1 }
};

/** The weights of every species, in order, for a season */
export const airWeights = (season: Season) => SPECIES.map((name) => SEASON_AIR[season][name] ?? 0);

/**
 * The living, by season (0..1 : how often) : the dandelions' down (summer, and its seeds in winter's cold light), the
 * butterflies, the ladybird, the pollen (none on the snow : a grain of it there is but a dark speck)
 */
export const SEASON_LIFE: Record<Season, { fliers: number; ladybird: number; pollen: number }> = {
	spring: { fliers: 0.8, ladybird: 1, pollen: 1 },
	summer: { fliers: 1, ladybird: 0, pollen: 1 },
	autumn: { fliers: 0.8, ladybird: 0, pollen: 0.6 },
	winter: { fliers: 0.45, ladybird: 0.7, pollen: 0 }
};

/** The season of a date, astronomical (northern hemisphere) */
export function seasonOf(date = new Date()): Season {
	const day = (date.getMonth() + 1) * 100 + date.getDate();
	if (day >= 320 && day < 621) return 'spring';
	if (day >= 621 && day < 923) return 'summer';
	if (day >= 923 && day < 1221) return 'autumn';
	return 'winter';
}
