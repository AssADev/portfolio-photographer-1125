import { momentOf } from '#utils/daylight.ts';

import { $garden, setGardenSeason } from '#stores/garden.ts';

import { SEASONS, type Season, seasonOf } from './seasons';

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

/** The season and the light the visitor chose, kept for the visit : the page reloaded, or its other language (none, not chosen) */
const KEPT = 'sky-chosen';
type Kept = { season?: Season | null; dusk?: boolean | null };
const keepSky = () => {
	const { season, dusk } = $garden.get();
	const kept: Kept = { season: season === seasonOf() ? null : season, dusk: chosen ? dusk : null };
	try {
		sessionStorage.setItem(KEPT, JSON.stringify(kept));
	} catch {
		// (no storage : the next page opens in the light of the hour)
	}
};
const keptSky = (): Kept => {
	try {
		return (JSON.parse(sessionStorage.getItem(KEPT) ?? '{}') ?? {}) as Kept;
	} catch {
		return {};
	}
};

/** Once a visit, before either scene is made : its first picture is already in the light of the hour */
export const startSky = () => {
	if (started) return;
	started = true;
	const asked = new URLSearchParams(location.search);
	const hour = asked.has('hour') ? Number(asked.get('hour')?.replace(',', '.')) : NaN;
	const fixed = hour >= 0 && hour < 24 ? hour : null;
	const kept = keptSky();
	const season = SEASONS.find((name) => name === (asked.get('season') ?? kept.season));
	if (season) setGardenSeason(season);
	if (fixed === null && typeof kept.dusk === 'boolean') {
		chosen = true;
		$garden.setKey('dusk', kept.dusk);
	}
	follow(fixed);
	let { dusk, season: worn } = $garden.get();
	$garden.listen((state) => {
		if (state.dusk === dusk && state.season === worn) return;
		if (state.dusk !== dusk && !setting) chosen = true;
		({ dusk, season: worn } = state);
		keepSky();
	});
	setInterval(() => follow(fixed), EVERY);
};
