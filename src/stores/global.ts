import { map } from 'nanostores';

import type { Booking } from '#utils/booking.ts';

type GlobalStore = {
	lockScroll: boolean;
	headerTheme: 'light' | 'dark';
	isContactToggled: boolean;
	isMenuToggled: boolean;
	isHeaderAnimating: boolean;
	isContactFormActive: boolean;
	contactFormId?: string;
	/** What the form opened is about, if a service's page opened it */
	booking?: Booking;
	isSiteLoaded: boolean;
};

export const $global = map<GlobalStore>({
	lockScroll: false,
	headerTheme: 'light',
	isContactToggled: false,
	isMenuToggled: false,
	isHeaderAnimating: false,
	isContactFormActive: false,
	contactFormId: undefined,
	booking: undefined,
	isSiteLoaded: false
});

/** Runs once the loader has gone (at once if it has already) ; returns what gives it up */
export const onceSiteLoaded = (run: () => void) => {
	if ($global.get().isSiteLoaded) {
		run();
		return;
	}
	const unwait = $global.listen(({ isSiteLoaded }) => {
		if (!isSiteLoaded) return;
		unwait();
		run();
	});
	return unwait;
};
