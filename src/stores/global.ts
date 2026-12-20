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
