/**
 * The site's secrets, rare and never explained : an otter with a camera, a crowned frog, a golden fish, a clover...
 *
 * To see one at once : `?secret=otter` (several : `?secret=otter,duck`) ; on another day : `?date=2027-03-28`
 */
export type Secret =
	| 'otter'
	| 'frog'
	| 'fish'
	| 'duck'
	| 'ducklings'
	| 'fireflies'
	| 'star'
	| 'shower'
	| 'clover'
	| 'rabbit'
	| 'squirrel'
	| 'hedgehog'
	| 'hoglets'
	| 'robin'
	| 'aurora'
	| 'boat'
	| 'fry'
	| 'fireworks'
	| 'butterflies'
	| 'visitor';

const query = () => new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
/** (as the visit began : the pages after it no longer carry it) */
const first = query();
const wanted = new Set((first.get('secret') ?? '').split(','));

/** Asked for by the address : there at once, whatever its luck */
export const asked = (secret: Secret) => wanted.has(secret);

const seen = new Set<Secret>();
/** One chance in `odds`, at most once a visit (asked for : each time) */
export const lucky = (secret: Secret, odds: number) => {
	if (asked(secret)) return true;
	if (seen.has(secret) || Math.random() * odds >= 1) return false;
	seen.add(secret);
	return true;
};

/** Lost (on the 404) for the nth time on this device : someone comes from the third, then each time (-1 : no one yet) */
const LOST = 'lost';
let guest = -1;
export const loseWay = () => {
	let times = 1;
	try {
		times = Number(localStorage.getItem(LOST) ?? 0) + 1;
		localStorage.setItem(LOST, String(times));
	} catch {
		// (no storage : each time is the first)
	}
	guest = asked('visitor') ? times - 1 : times - 3;
	return guest;
};
export const guestNow = () => guest;

export type Feast = 'easter' | 'christmas' | 'april' | 'solstice';

/** Easter Sunday (the Gregorian computus) : month, day */
export const easterOf = (year: number): [month: number, day: number] => {
	const a = year % 19;
	const b = Math.floor(year / 100);
	const c = year % 100;
	const e = b % 4;
	const f = Math.floor((b + 8) / 25);
	const g = Math.floor((b - f + 1) / 3);
	const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
	const l = (32 + 2 * e + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
	const m = Math.floor((a + 11 * h + 22 * l) / 451);
	const n = h + l - 7 * m + 114;
	return [Math.floor(n / 31), (n % 31) + 1];
};

/**
 * What is celebrated on that day : Easter from its Friday to its Monday ; Christmas from a week before it to its very day ; the 1st of April,
 * its paper fish (an Easter falling on it gives way) ; the longest day of the year, its fireflies
 */
export const feastOf = (date: Date): Feast | null => {
	const [year, month, day] = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
	if (month === 12 && day >= 18 && day <= 25) return 'christmas';
	if (month === 4 && day === 1) return 'april';
	if (month === 6 && day === 21) return 'solstice';
	const [easterMonth, easterDay] = easterOf(year);
	const away = Math.round((Date.UTC(year, month - 1, day) - Date.UTC(year, easterMonth - 1, easterDay)) / 864e5);
	return away >= -2 && away <= 1 ? 'easter' : null;
};

/**
 * The great days (month, day), a cloud of butterflies in the garden, fireworks over the pond at night : New Year's, the
 * 14th of July, Téo's birthday, Saint Nicholas' (Nancy and Metz keep it)
 */
const GREAT_DAYS = [
	[12, 31],
	[1, 1],
	[7, 14],
	[9, 3],
	[12, 6]
] as const;
export const isGreatDay = (date: Date) =>
	GREAT_DAYS.some(([month, day]) => date.getMonth() + 1 === month && date.getDate() === day);

const FEASTS: readonly Feast[] = ['easter', 'christmas', 'april', 'solstice'];
let today: Feast | null | undefined;
/** The day it is, or the one asked for (`?date=`) */
const dayNow = () => {
	const date = new Date(`${first.get('date')}T12:00`);
	return Number.isNaN(date.getTime()) ? new Date() : date;
};

/** What is celebrated today, by the visitor's own calendar */
export const feast = () => {
	if (today !== undefined) return today;
	return (today = FEASTS.find((name) => wanted.has(name)) ?? feastOf(dayNow()));
};

/** Whether tonight has its fireworks */
export const hasFireworks = () => asked('fireworks') || isGreatDay(dayNow());
/** Whether today has its butterflies */
export const hasButterflies = () => asked('butterflies') || isGreatDay(dayNow());

/** Christmas Eve or Christmas Day itself : nothing is left to chance */
export const isChristmas = () => feast() === 'christmas' && [24, 25].includes(dayNow().getDate());
