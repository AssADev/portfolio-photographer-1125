/** What the hour does to the light : night or not, how rosy (`dawn`), how golden (`golden`), 0..1 */
export type Moment = { night: boolean; dawn: number; golden: number };

/** Metz and Nancy : how long the days are there */
const LATITUDE = 49;
/** The sun at its highest, by a watch in winter (h) */
const NOON = 12.6;
/** After the sun has set, before it rises : it is still light (h) */
const TWILIGHT = 0.6;

const ramp = (from: number, to: number, value: number) => {
	const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
	return t * t * (3 - 2 * t);
};

/** When the sun rises and sets on that day, by the visitor's own watch (h) */
export const sunHours = (date: Date) => {
	const year = date.getFullYear();
	const day = (Date.UTC(year, date.getMonth(), date.getDate()) - Date.UTC(year, 0, 1)) / 864e5;
	const tilt = -23.44 * Math.cos((2 * Math.PI * (day + 10)) / 365);
	const rad = Math.PI / 180;
	// (a little more than its half day : it is seen as soon as its edge is, bent by the air)
	const half = Math.acos(-Math.tan(LATITUDE * rad) * Math.tan(tilt * rad)) / rad / 15 + 0.08;
	const [january, july] = [0, 6].map((month) => new Date(year, month, 1).getTimezoneOffset());
	const summerTime = january !== july && date.getTimezoneOffset() === Math.min(january, july);
	const noon = NOON + (summerTime ? 1 : 0);
	return { rises: noon - half, sets: noon + half };
};

/** The light of that moment : rosy as the sun rises, plain by day, golden before it sets, then night */
export const momentOf = (date = new Date()): Moment => {
	const { rises, sets } = sunHours(date);
	const hour = date.getHours() + date.getMinutes() / 60;
	if (hour < rises - TWILIGHT || hour > sets + TWILIGHT) return { night: true, dawn: 0, golden: 0 };
	return { night: false, dawn: 1 - ramp(rises + 0.5, rises + 2, hour), golden: ramp(sets - 2, sets - 0.6, hour) };
};
