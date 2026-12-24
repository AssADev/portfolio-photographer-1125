/** What tells a link is about to be followed : the pointer on it, a finger down on it, the keyboard's focus */
const SIGNS = ['pointerover', 'pointerdown', 'focusin'] as const;

/** Runs `task` once, the first time the visitor is about to follow a link to where `leads` says. Returns how to give up */
export const onceHeadedFor = (leads: (url: URL) => boolean, task: () => void) => {
	const forget = () => SIGNS.forEach((sign) => document.removeEventListener(sign, heed));
	const heed = ({ target }: Event) => {
		const link = target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null;
		if (!link || link.origin !== location.origin || !leads(new URL(link.href))) return;
		forget();
		task();
	};
	SIGNS.forEach((sign) => document.addEventListener(sign, heed, { passive: true }));
	return forget;
};
