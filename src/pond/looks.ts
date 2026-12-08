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
export const pu = {
	time: uniform(0),
	/** 0 day, 1 night */
	night: uniform(0),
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
	/** Weed in patches on the bottom : how much */
	algae: uniform(0.45),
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
	/** Pond skaters : x, z, heading, how much it presses (0 away) */
	striders: uniformArray(
		Array.from({ length: MAX_STRIDERS }, () => new Vector4()),
		'vec4'
	)
};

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
	algae: number;
	exposure: number;
};

/** The water itself, whatever the season : how clear, its colour, its bed ; how much litter, weed and trees in it */
export type WaterStyle = {
	label: string;
	absorb?: [number, number, number];
	scatter?: string;
	bottom?: string;
	algae?: number;
	litter: number;
	canopy: number;
};

export type WaterName = 'clear' | 'lagoon' | 'jade' | 'marsh';

export const WATERS: Record<WaterName, WaterStyle> = {
	clear: { label: 'Claire', absorb: [2.1, 0.72, 0.5], scatter: '#04222b', bottom: '#8c7f62', algae: 0.05, litter: 0.25, canopy: 0.45 },
	lagoon: { label: 'Bleu profond', absorb: [2.2, 0.85, 0.38], scatter: '#041b38', bottom: '#85837a', algae: 0, litter: 0.2, canopy: 0.5 },
	jade: { label: 'Jade', absorb: [2.3, 0.62, 1.05], scatter: '#052a22', bottom: '#7a7f63', algae: 0.15, litter: 0.35, canopy: 0.6 },
	marsh: { label: 'Marais', litter: 1, canopy: 1 }
};

/** A season's look in a given water */
export function styled(look: PondLook, water: WaterStyle): PondLook {
	return {
		...look,
		absorb: water.absorb ?? look.absorb,
		scatter: water.scatter ?? look.scatter,
		bottom: water.bottom ?? look.bottom,
		algae: water.algae ?? look.algae,
		litter: look.litter * water.litter,
		canopy: look.canopy * water.canopy
	};
}

export const POND_LOOKS: Record<Season, PondLook> = {
	spring: {
		sun: '#fff2dc',
		sunPower: 2.5,
		sunHeight: 0.7,
		sunTurn: 2.35,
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
		algae: 0.45,
		exposure: 1
	},
	summer: {
		sun: '#fff0d2',
		sunPower: 2.7,
		sunHeight: 0.78,
		sunTurn: 2.4,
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
		algae: 0.45,
		exposure: 1
	},
	autumn: {
		sun: '#ffd9a6',
		sunPower: 2.3,
		sunHeight: 0.52,
		sunTurn: 2.45,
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
		algae: 0.45,
		exposure: 1
	},
	winter: {
		sun: '#e8eef6',
		sunPower: 1.8,
		sunHeight: 0.4,
		sunTurn: 2.3,
		zenith: '#8fa8c4',
		horizon: '#dbe3ea',
		cloud: '#e6eaee',
		clouds: 0.62,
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
		algae: 0.45,
		exposure: 1.05
	}
};

const _sun = new Vector3();

export function applyLook(look: PondLook) {
	pu.sunColor.value.set(look.sun).multiplyScalar(look.sunPower);
	// (the sun behind the eye and aside : no blinding disc in the water, the shadows cast up the screen)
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
	pu.algae.value = look.algae;
	pu.exposure.value = look.exposure;
}

/** The same season by night : the moon for the sun, a deep blue sky, the trees black against it */
export function nightOf(look: PondLook): PondLook {
	return {
		...look,
		sun: '#a9bde0',
		sunPower: 0.32,
		sunHeight: 0.55,
		// (from about where the sun was : the light on the bottom does not sweep across as the night falls)
		sunTurn: look.sunTurn - 0.12,
		zenith: '#050a14',
		horizon: '#121b2a',
		cloud: '#1a2230',
		clouds: look.clouds * 0.8,
		canopyColor: '#0b0f0c',
		shade: 0.7,
		scatter: '#03060a',
		exposure: look.exposure * 1.5
	};
}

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
