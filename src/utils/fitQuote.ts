/** How wide a quote's label is, for its height ; how far it may widen for a long one */
const WIDE = { rest: 0.84, most: 1.6 };
/** The size of its words, for the label's height : a short one's, the smallest before the label widens */
const WORDS = { most: 0.082, fair: 0.054 };
/** The smallest its words get (px), a phone's, then a larger screen's */
const LEAST = { mobile: 14.5, desktop: 16 };

/**
 * A quote's label (`item` : its place in the line, `high` px high, `widest` at most) sized to its words : as large as they
 * go in it ; long, the label widens, then they get smaller. Longer still, they scroll inside it (`is-long`). Its width
 */
export function fitQuote(item: HTMLElement, high: number, widest: number) {
	const card = item.querySelector<HTMLElement>('.project-stage-quote');
	const words = card?.querySelector<HTMLElement>('.project-stage-quote-words');
	const rest = Math.min(high * WIDE.rest, widest);
	if (!card || !words) return rest;
	const most = Math.max(Math.min(high * WIDE.most, widest), rest);
	const least = innerWidth < 768 ? LEAST.mobile : LEAST.desktop;
	const fair = Math.max(high * WORDS.fair, least);
	card.classList.remove('is-long');
	item.style.height = `${high}px`;
	const fits = (width: number, size: number) => {
		item.style.width = `${width}px`;
		card.style.setProperty('--words', `${size.toFixed(2)}px`);
		return words.scrollHeight <= words.clientHeight + 1;
	};
	/** The largest between `low` and `up` that fits (`low` does) */
	const largest = (width: number, low: number, up: number) => {
		if (fits(width, up)) return;
		for (let turn = 0; turn < 6; turn++) {
			const middle = (low + up) / 2;
			if (fits(width, middle)) low = middle;
			else up = middle;
		}
		fits(width, low);
	};
	const large = Math.max(high * WORDS.most, fair);
	for (let step = 0; step <= 4; step++) {
		const width = rest + ((most - rest) * step) / 4;
		if (!fits(width, fair)) continue;
		largest(width, fair, step ? fair * 1.12 : large);
		return width;
	}
	if (fits(most, least)) largest(most, least, fair);
	else card.classList.add('is-long');
	words.tabIndex = card.classList.contains('is-long') ? 0 : -1;
	return most;
}
