import gsap from 'gsap';

/** How long a sheet takes to go up off the screen, and how far apart they leave (s) */
const OFF = 0.65;
const OFF_APART = 0.07;
/** How long what makes way for a photo takes to go off, and how far apart they leave (s) */
const ASIDE = 0.6;
const ASIDE_APART = 0.04;
/** How long a sheet takes to come up from under the screen, and how far apart they come (s) */
const COME = 1.1;
const COME_APART = 0.09;

/** What lies on a page (`[data-sheet]`), where it shows */
const sheetsOnScreen = (root: ParentNode | null) =>
	[...(root?.querySelectorAll<HTMLElement>('[data-sheet]') ?? [])]
		.map((sheet) => ({ sheet, box: sheet.getBoundingClientRect() }))
		.filter(({ box }) => box.bottom > 0 && box.top < innerHeight)
		.sort((a, b) => a.box.top - b.box.top);

/** (`flat` : too wide to turn, a line from one edge of the screen to the other, a few words) */
const turnOf = (sheet: HTMLElement, side: number, turn: number) =>
	sheet.dataset.sheet === 'flat' ? 0 : side < 0 ? -turn : turn;

/** All that lies on the page goes up off the screen, the highest first (none crosses another) ; resolves once it has */
export const sheetsUp = (root: ParentNode | null) =>
	Promise.all(
		sheetsOnScreen(root).map(({ sheet, box }, index) =>
			gsap.to(sheet, {
				y: `-=${box.bottom + 80}`,
				rotation: turnOf(sheet, box.left + box.width / 2 - innerWidth / 2, 6),
				duration: OFF,
				delay: index * OFF_APART,
				ease: 'power2.in',
				overwrite: true
			})
		)
	);

/**
 * All of it but `kept` makes way for it : each off the side of the screen it is nearest to, the farthest from the
 * middle first (none crosses another) ; resolves once it has
 */
export const sheetsAside = (root: ParentNode | null, kept: HTMLElement | null) =>
	Promise.all(
		sheetsOnScreen(root)
			.filter(({ sheet }) => sheet !== kept)
			.map(({ sheet, box }) => {
				const across = (box.left + box.width / 2) / innerWidth - 0.5;
				const down = (box.top + box.height / 2) / innerHeight - 0.5;
				return { sheet, box, across, down };
			})
			.sort((a, b) => Math.hypot(b.across, b.down) - Math.hypot(a.across, a.down))
			.map(({ sheet, box, across, down }, index) => {
				const off =
					Math.abs(across) >= Math.abs(down)
						? { x: across < 0 ? -(box.right + 120) : innerWidth - box.left + 120 }
						: { y: down < 0 ? -(box.bottom + 80) : innerHeight - box.top + 80 };
				return gsap.to(sheet, {
					...off,
					rotation: turnOf(sheet, across, 7),
					duration: ASIDE,
					delay: index * ASIDE_APART,
					ease: 'power2.in',
					overwrite: true
				});
			})
	);

/** The sheets of a page just there come up from under the screen, the highest first */
export const sheetsIn = (root: ParentNode | null) =>
	sheetsOnScreen(root).forEach(({ sheet, box }, index) =>
		gsap.from(sheet, {
			y: innerHeight - box.top + 80,
			rotation: turnOf(sheet, box.left + box.width / 2 - innerWidth / 2, 6),
			duration: COME,
			delay: index * COME_APART,
			ease: 'power3.out',
			clearProps: 'transform'
		})
	);
