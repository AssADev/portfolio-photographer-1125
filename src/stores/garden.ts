import { atom, map } from 'nanostores';

import type { GardenItem, ScreenQuad } from '../garden/Garden';
import type { GardenPicture } from '../garden/layout';
import { type Season, seasonOf } from '../garden/seasons';

type GardenStore = {
	/** The garden runs (WebGPU, else WebGL), or it couldn't (no GPU at all) : the pages show their plain fallback */
	status: 'idle' | 'loading' | 'ready' | 'unsupported';
	/** The prints of the page showing the garden, or none : the garden sleeps */
	items: GardenItem[] | null;
	/** The index along the path the scroll asks for */
	progress: number;
	hovered: number | null;
	season: Season;
	dusk: boolean;
	/** Its canvas shows (it runs, its prints are set) */
	visible: boolean;
	/** Its canvas covers the page : what lies under it need not be drawn */
	covering: boolean;
	/** Where the print in front will land when the garden opens : its sheet's corners on screen (CSS px) */
	landing: [number, number][] | null;
	/** The first print's photo is there (or waited for long enough) : the loader can go */
	primed: boolean;
	/** How much of the garden is made (0..1) : the loader's bar */
	made: number;
	/** Asks the garden to open (the loader is gone) */
	opened: boolean;
	/** A print to go to (the index) : the home scrolls to it, then clears it */
	target: number | null;
	/**
	 * The lawn alone, its prints held above the screen (the page that does not exist : a window on the home's garden) ;
	 * set back to false, they fall
	 */
	meadow: boolean;
	/**
	 * The lawn kept under a page, its prints gone (a project's page, laid over it) ; set back to false, the
	 * lawn goes with the page
	 */
	backdrop: boolean;
	/** The pictures of the page over the lawn are moving : where both are too much, it holds still meanwhile (`Garden`) */
	sliding: boolean;
	/** Its lawn, under a page, waits to spread (a project's first picture still falling on the loader) */
	lawnHeld: boolean;
	/** Its lawn has spread over the whole screen (nearly) : the site's buttons come then, not over the bare paper */
	grown: boolean;
	/** Its lawn covers the middle of the screen, round the print it spread from : what the page writes there comes then */
	rooted: boolean;
	/**
	 * The picture each project's print shows instead of its cover (by its address) : the one last looked at on its page,
	 * if another than its cover
	 */
	covers: Record<string, GardenPicture>;
	/**
	 * The order of each project's pictures (their files, by its address), once one was looked at last on its page :
	 * that one first, the one first before it second, and so on (none : as the project has them)
	 */
	orders: Record<string, string[]>;
	/** The project whose page was left last (its address) : the home, if it comes next, opens at its print */
	returnTo: string | null;
	/** Further screens of the path the page writes on (how far along each lies, units) : its titles on the lawn */
	writings: Record<'wide' | 'narrow', number>[];
	/** The pond runs under the page (the biography's) : the season and the dusk buttons are its */
	pond: boolean;
};

export const $garden = map<GardenStore>({
	status: 'idle',
	items: null,
	progress: 0,
	hovered: null,
	season: seasonOf(),
	dusk: false,
	visible: false,
	covering: false,
	landing: null,
	primed: false,
	made: 0,
	opened: false,
	target: null,
	meadow: false,
	backdrop: false,
	lawnHeld: false,
	sliding: false,
	grown: false,
	rooted: false,
	covers: {},
	orders: {},
	returnTo: null,
	pond: false,
	writings: []
});

/** The sheets on screen this frame, for the links laid over them (an atom : read every frame, never stored) */
export const $gardenQuads = atom<ScreenQuad[]>([]);

export const setGardenSeason = (season: Season) => $garden.setKey('season', season);

/**
 * The lawn's round on screen (CSS px), from its middle : bare inside `inner`, growing to full over `band` ; full inside
 * `outer` less `band`, none past `outer` ; `whole` once it has spread as far as it goes (the screen all lawn). Kept while
 * the pond comes or goes : it opens or closes on the same round
 */
export type LawnCircle = { x: number; y: number; inner: number; outer: number; band: number; whole: boolean };
export const $lawnCircle = atom<LawnCircle | null>(null);

/**
 * What a project opens on next (by its address) : `order`, its pictures' files, that one first ; `cover`, what its print
 * shows on the home. Without them, its own
 */
export const setProjectFirst = (href: string, { order, cover }: { order?: string[]; cover?: GardenPicture } = {}) => {
	const { covers, orders } = $garden.get();
	const others = <T>(record: Record<string, T>) =>
		Object.fromEntries(Object.entries(record).filter(([key]) => key !== href));
	$garden.set({
		...$garden.get(),
		covers: cover ? { ...covers, [href]: cover } : others(covers),
		orders: order ? { ...orders, [href]: order } : others(orders)
	});
};
