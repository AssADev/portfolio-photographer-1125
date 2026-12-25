import { uniform, uniformArray } from 'three/tsl';
import { Color, Vector2, Vector3, Vector4 } from 'three/webgpu';

import type { Season } from '../garden/seasons';

export const MAX_STRIDERS = 6;
export const MAX_HOLES = 24;
export const MAX_GLOWS = 8;
export const TRAIL = 32;
/** How long a mark of the pointer's way moves the plants (s) : its slot is not taken again before */
export const TRAIL_LIFE = 1.6;

/** The pond's uniforms, shared by its materials */
/** So many shooting stars at once, at most */
export const STARS = 5;
/** So many fireworks at once, at most */
export const FIRES = 5;
/** So many eddies at once, at most */
export const WHIRLS = 3;

export const pu = {
	time: uniform(0),
	/** 0 day, 1 night */
	night: uniform(0),
	/** The moon's light in it : with the night, never with an eclipse's */
	moonlit: uniform(0),
	/**
	 * An eclipse in the water. The sun's : how far the moon is from its middle (-1..1), how much of it is there, how dark ;
	 * and the moon's : how much of it is there
	 */
	eclipse: uniform(new Vector4(-1, 0, 0, 0)),
	/** The water turning on itself, here and there : where, how strong and which way (-1..1), how far round it has gone (rad) */
	whirls: uniformArray(
		Array.from({ length: WHIRLS }, () => new Vector4()),
		'vec4'
	),
	/** Where the moon is seen in the water : its direction in the mirror, always up the screen to the right */
	moon: uniform(new Vector3(0, 1, 0)),
	/** The shooting stars in the water : the head of each (a direction in the mirror, how bright), the end of its trail */
	stars: uniformArray(
		Array.from({ length: STARS }, () => new Vector4(0, 1, 0, 0)),
		'vec4'
	),
	starTails: uniformArray(
		Array.from({ length: STARS }, () => new Vector4(0, 1, 0, 0)),
		'vec4'
	),
	/** The brightest of them (0 : none) */
	starLight: uniform(0),
	/**
	 * The fireworks in the water : where each bursts (a direction in the mirror) and how wide ; how far gone (below 0, it still
	 * rises), its seed, how long it burns (s), how bright ; its colour, and whether a willow
	 */
	fires: uniformArray(
		Array.from({ length: FIRES }, () => new Vector4(0, 1, 0, 0)),
		'vec4'
	),
	fireHow: uniformArray(
		Array.from({ length: FIRES }, () => new Vector4(0, 0, 1, 0)),
		'vec4'
	),
	fireColors: uniformArray(
		Array.from({ length: FIRES }, () => new Vector4(0, 0, 0, 0)),
		'vec4'
	),
	/** The brightest of them (0 : none) */
	fireLight: uniform(0),
	/** The northern lights in the water : how bright (0 : none) */
	aurora: uniform(0),
	/** The pointer's way over the water : where it passed (x, z), when, how fast ; and which way (x, z) */
	trail: uniformArray(
		Array.from({ length: TRAIL }, () => new Vector4(0, 0, -100, 0)),
		'vec4'
	),
	trailWay: uniformArray(
		Array.from({ length: TRAIL }, () => new Vector4()),
		'vec4'
	),
	/** The fireflies' light : x, y, z, how bright */
	glows: uniformArray(
		Array.from({ length: MAX_GLOWS }, () => new Vector4(0, -10, 0, 0)),
		'vec4'
	),
	exposure: uniform(1),
	sunDirection: uniform(new Vector3(0, 0.8, -0.6).normalize()),
	sunColor: uniform(new Color()),
	skyZenith: uniform(new Color()),
	skyHorizon: uniform(new Color()),
	cloudColor: uniform(new Color()),
	clouds: uniform(0.3),
	/** The trees around the pond, seen in it : their leaves (or their bare boughs), lit from above */
	canopyCover: uniform(0.5),
	canopyColor: uniform(new Color()),
	canopyBare: uniform(0),
	/** Shade of the leaves on the water and the plants : how dark */
	canopyShade: uniform(0.55),
	wind: uniform(0.4),
	windDirection: uniform(new Vector2(0.8, -0.6).normalize()),
	/** Light lost per metre in the water (R, G, B), the water's own colour, the mud's */
	absorb: uniform(new Vector3(1.6, 1, 1.3)),
	scatter: uniform(new Color()),
	bottom: uniform(new Color()),
	litter: uniform(0.2),
	litterColor: uniform(new Color()),
	/** Ice : its threshold in the field (iceThreshold), 0 above any field = none */
	iceThreshold: uniform(2),
	snow: uniform(0),
	/** Breaks in the snow : x, z, radius, the time it was made ; and how many */
	holes: uniformArray(
		Array.from({ length: MAX_HOLES }, () => new Vector4(0, 0, 0, -100)),
		'vec4'
	),
	holeCount: uniform(0),
	/** The light round the golden fish : x, z, how deep, how much of it (0 : no such fish) */
	gleam: uniform(new Vector4()),
	/** Pond skaters : x, z, heading, how much it presses (0 away) */
	striders: uniformArray(
		Array.from({ length: MAX_STRIDERS }, () => new Vector4()),
		'vec4'
	)
};

/** Something seen in the water only now and then is there (`createWaterMaterial`, `rare`) */
export const isRareSky = () =>
	pu.fireLight.value > 0 ||
	pu.starLight.value > 0 ||
	pu.aurora.value > 0 ||
	pu.eclipse.value.y + pu.eclipse.value.w > 0;

export type PondLook = {
	sun: string;
	sunPower: number;
	sunHeight: number;
	sunTurn: number;
	zenith: string;
	horizon: string;
	cloud: string;
	clouds: number;
	canopy: number;
	canopyColor: string;
	bare: number;
	shade: number;
	wind: number;
	absorb: [number, number, number];
	scatter: string;
	bottom: string;
	litter: number;
	litterColor: string;
	exposure: number;
};

/** The water itself, whatever the season : how clear, its colour, its bed ; how much litter, weed and trees in it */
type WaterStyle = {
	absorb?: [number, number, number];
	scatter?: string;
	bottom?: string;
	litter: number;
	canopy: number;
};

/** (a clear blue water over a bed of pale sand : a yellow bed turned it green, like a marsh) */
export const WATER: WaterStyle = {
	absorb: [1.45, 0.65, 0.36],
	scatter: '#052435',
	bottom: '#a89d98',
	litter: 0.2,
	canopy: 0.467
};

/** A season's look in a given water */
export function styled(look: PondLook, water: WaterStyle): PondLook {
	return {
		...look,
		absorb: water.absorb ?? look.absorb,
		scatter: water.scatter ?? look.scatter,
		bottom: water.bottom ?? look.bottom,
		litter: look.litter * water.litter,
		canopy: look.canopy * water.canopy
	};
}

export const POND_LOOKS: Record<Season, PondLook> = {
	spring: {
		sun: '#fff2dc',
		sunPower: 2.5,
		sunHeight: 0.7,
		sunTurn: 0.8,
		zenith: '#5d8fcf',
		horizon: '#c9dcec',
		cloud: '#f4f4f2',
		clouds: 0.38,
		canopy: 0.3,
		canopyColor: '#5f8a3a',
		bare: 0,
		shade: 0.6,
		wind: 0.45,
		absorb: [3.4, 2.0, 2.6],
		scatter: '#0f1c12',
		bottom: '#5b5132',
		litter: 0.18,
		litterColor: '#4e3a1f',
		exposure: 1.2
	},
	summer: {
		sun: '#fff0d2',
		sunPower: 2.7,
		sunHeight: 0.78,
		sunTurn: 0.85,
		zenith: '#3f7bd0',
		horizon: '#b8d2ea',
		cloud: '#f7f6f2',
		clouds: 0.22,
		canopy: 0.42,
		canopyColor: '#3f6626',
		bare: 0,
		shade: 0.5,
		wind: 0.35,
		absorb: [3.8, 2.1, 3.0],
		scatter: '#0e1d0f',
		bottom: '#585033',
		litter: 0.1,
		litterColor: '#4a3a1e',
		exposure: 1.2
	},
	autumn: {
		sun: '#ffd9a6',
		sunPower: 2.3,
		sunHeight: 0.52,
		sunTurn: 0.9,
		zenith: '#7a99c2',
		horizon: '#dcd6c8',
		cloud: '#efe8dc',
		clouds: 0.52,
		canopy: 0.3,
		canopyColor: '#cf7a2c',
		bare: 0.15,
		shade: 0.72,
		wind: 0.5,
		absorb: [2.5, 1.9, 2.5],
		scatter: '#18170c',
		bottom: '#4f4024',
		litter: 0.72,
		litterColor: '#7a3f17',
		exposure: 1.2
	},
	winter: {
		sun: '#fff3e2',
		sunPower: 2.4,
		sunHeight: 0.4,
		sunTurn: 0.75,
		zenith: '#6f9bcd',
		horizon: '#d3e2f0',
		cloud: '#e6edf4',
		clouds: 0.46,
		canopy: 0.3,
		canopyColor: '#3d3a36',
		bare: 1,
		shade: 0.78,
		wind: 0.2,
		absorb: [2.4, 1.8, 1.6],
		scatter: '#0a1519',
		bottom: '#3c3a30',
		litter: 0.45,
		litterColor: '#3a2a1a',
		exposure: 1.25
	}
};

const _sun = new Vector3();

export function applyLook(look: PondLook) {
	pu.sunColor.value.set(look.sun).multiplyScalar(look.sunPower);
	// (the sun ahead and aside, up the screen to the right : its path on the water seen there, the shadows cast toward the eye)
	const height = look.sunHeight;
	_sun.set(Math.sin(look.sunTurn), 0, -Math.cos(look.sunTurn)).multiplyScalar(Math.sqrt(1 - height * height));
	_sun.y = height;
	pu.sunDirection.value.copy(_sun.normalize());
	pu.skyZenith.value.set(look.zenith);
	pu.skyHorizon.value.set(look.horizon);
	pu.cloudColor.value.set(look.cloud);
	pu.clouds.value = look.clouds;
	pu.canopyCover.value = look.canopy;
	pu.canopyColor.value.set(look.canopyColor);
	pu.canopyBare.value = look.bare;
	pu.canopyShade.value = look.shade;
	pu.wind.value = look.wind;
	pu.absorb.value.set(...look.absorb);
	pu.scatter.value.set(look.scatter);
	pu.bottom.value.set(look.bottom);
	pu.litter.value = look.litter;
	pu.litterColor.value.set(look.litterColor);
	pu.exposure.value = look.exposure;
}

/**
 * The same season by night, as the garden's dusk : a blue moonlight, bright enough to see it all by, a deep blue sky,
 * the trees dark against it
 */
export function nightOf(look: PondLook): PondLook {
	return {
		...look,
		sun: '#a4b6e4',
		sunPower: 1.25,
		sunHeight: 0.55,
		// (from about where the sun was : the light on the bottom does not sweep across as the night falls)
		sunTurn: look.sunTurn - 0.12,
		zenith: '#0e1830',
		horizon: '#1f2d44',
		cloud: '#33405a',
		clouds: look.clouds * 0.8,
		canopyColor: '#121812',
		// (the bare boughs' shade no darker than by day : on the snow it made black smudges)
		shade: Math.max(look.shade, 0.5),
		scatter: '#05131f',
		exposure: look.exposure * 1.42
	};
}

/** The sun never lower than this at its ends of the day : its shadows would be thrown far off what casts them */
const LOWEST = 0.46;

/** The same season as the sun rises : a rosy light, low, under a pale sky */
export const dawnOf = (look: PondLook): PondLook => ({
	...look,
	sun: '#ffcdaa',
	sunPower: look.sunPower * 1.12,
	sunHeight: Math.max(look.sunHeight * 0.76, Math.min(look.sunHeight, LOWEST)),
	zenith: '#8fb0d2',
	horizon: '#ffd3c4',
	cloud: '#ffe6da',
	exposure: look.exposure * 1.07
});

/** Before it sets : golden, the sky turning to a warm rose */
export const goldenOf = (look: PondLook): PondLook => ({
	...look,
	sun: '#ffb469',
	sunPower: look.sunPower * 1.32,
	sunHeight: Math.max(look.sunHeight * 0.7, Math.min(look.sunHeight, LOWEST)),
	zenith: '#7fa3cf',
	horizon: '#ffc7a6',
	cloud: '#ffdcbc',
	exposure: look.exposure * 1.1
});

/** The light of a sun gone behind the moon : a deep blue, the horizon still lit all round */
export const eclipsedOf = (look: PondLook): PondLook => ({
	...look,
	sun: '#9db1e6',
	sunPower: 0.8,
	zenith: '#152347',
	horizon: '#8a5f58',
	cloud: '#3d4163',
	clouds: look.clouds * 0.8,
	canopyColor: '#121a16',
	shade: Math.max(look.shade, 0.5),
	scatter: '#051624',
	exposure: look.exposure * 0.98
});

/** And that of a moon gone into the earth's shadow : a dim copper */
export const reddenedOf = (look: PondLook): PondLook => ({
	...look,
	sun: '#d9693c',
	sunPower: 1.05,
	zenith: '#170f20',
	horizon: '#3a2029',
	cloud: '#40292f',
	scatter: '#0d1119',
	exposure: look.exposure * 0.9
});

/** Between two looks (a season changing) : numbers and colours blended */
export function mixLook(a: PondLook, b: PondLook, t: number): PondLook {
	const out = { ...a } as Record<string, unknown>;
	for (const key of Object.keys(a) as (keyof PondLook)[]) {
		const from = a[key];
		const to = b[key];
		if (typeof from === 'string') out[key] = `#${new Color(from).lerp(new Color(to as string), t).getHexString()}`;
		else if (Array.isArray(from)) out[key] = from.map((v, i) => v + ((to as number[])[i] - v) * t);
		else out[key] = (from as number) + ((to as number) - (from as number)) * t;
	}
	return out as PondLook;
}
