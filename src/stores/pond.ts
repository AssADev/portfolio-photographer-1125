import { atom } from 'nanostores';

/** A title's words as plain pixels (how white each is, row after row) */
export type TitleInk = { pixels: Uint8Array<ArrayBuffer>; width: number; height: number };

/** A title written in the pond's water : its words drawn white on black, where they lie on screen and how large (CSS px) */
export type WaterTitle = {
	ink: TitleInk;
	left: number;
	top: number;
	width: number;
	height: number;
	size: number;
	/** One that goes by with the page : where its top is now, gone from the page or not (none : off the page) */
	now?: () => number | null;
};

/** The title the page asks for, and how much of it has come up (0 : none, 1 : all there) */
export const $waterTitle = atom<{ title: WaterTitle | null; amount: number }>({ title: null, amount: 0 });

/** The page's last title, that stays on screen as the page ends : its words' box there (CSS px), the page's scroll then (px) */
export const $waterRest = atom<{ left: number; top: number; width: number; height: number; scroll: number } | null>(
	null
);

/** Something is laid on the water : its box on screen (CSS px), the rings leave from its edges */
export const $waterLanding = atom<{ left: number; top: number; width: number; height: number } | null>(null);

/**
 * The site's first page is one of the pond's, and it has not started opening for good yet : the site's buttons wait
 * for it (as they do for the lawn)
 */
export const $pondOpening = atom(false);

/** The pond stays under the page left, withdrawing from the middle as the lawn spreads there (`$lawnCircle`) */
export const $pondWithdraws = atom(false);

/**
 * Whether the pond runs, or couldn't (no GPU at all : its pages are read on their paper) ; `lost` : its GPU restarted, the
 * browser not giving it back yet, its pages read over a plain water until then
 */
export const $pondStatus = atom<'idle' | 'ready' | 'lost' | 'unsupported'>('idle');
