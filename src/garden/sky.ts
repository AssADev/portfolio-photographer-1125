import { momentOf } from '#utils/daylight.ts';

import { $garden, setGardenSeason } from '#stores/garden.ts';

import { SEASONS } from './seasons';

/**
 * The sky over both scenes : the light of the visitor's own hour (rosy in the morning, golden in the evening, then night). The scenes and the sound read it as they go, each easing toward it.
 *
 * To see it at another hour : `?hour=19.5` ; in another season : `?season=spring`
 */
export const sky = { dawn: 0, golden: 0 };

/** How often the hour is looked at (ms) */
const EVERY = 20_000;

let started = false;
/** The visitor chose the day or the night : theirs, whatever the hour, for the visit */
let chosen = false;
let setting = false;

const follow = (hour: number | null) => {
	const date = new Date();
	if (hour !== null) date.setHours(Math.floor(hour), Math.round((hour % 1) * 60));
	const { night, dawn, golden } = momentOf(date);
	const { dusk } = $garden.get();
	Object.assign(sky, { dawn, golden });
	if (chosen || dusk === night) return;
	setting = true;
	$garden.setKey('dusk', night);
	setting = false;
};

/** Once a visit, before either scene is made : its first picture is already in the light of the hour */
export const startSky = () => {
	if (started) return;
	started = true;
	const asked = new URLSearchParams(location.search);
	const hour = asked.has('hour') ? Number(asked.get('hour')?.replace(',', '.')) : NaN;
	const fixed = hour >= 0 && hour < 24 ? hour : null;
	const season = SEASONS.find((name) => name === asked.get('season'));
	if (season) setGardenSeason(season);
	follow(fixed);
	let { dusk } = $garden.get();
	$garden.listen((state) => {
		if (state.dusk !== dusk && !setting) chosen = true;
		dusk = state.dusk;
	});
	setInterval(() => follow(fixed), EVERY);
};
