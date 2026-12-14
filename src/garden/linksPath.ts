import { PRINT } from './config';
import { type GardenItem, type GardenPicture, type Spot, photoOf } from './layout';

/** A project whose pictures may stand for a service : its cover and the others round it */
export type LinksProject = Pick<GardenItem, 'id' | 'image' | 'width' | 'height'> & { extras: GardenPicture[] };
export type LinksService = { id: string; title: string; href: string; projects: LinksProject[] };
export type LinksProduct = { id: string; title: string; line: string; href: string } & GardenPicture;

/** What lies along the links' page, from the CMS */
export type LinksPath = {
	portrait: GardenPicture & { title: string; href: string };
	services: LinksService[];
	gear: LinksProduct[];
	/** The last print : its project is drawn as the services' are, among all of them */
	contact: { href: string; projects: LinksProject[] };
};

/** The words of its labels */
export type LinksWords = { service: string; see: string; buy: string; meet: string; session: string; write: string };

type Lie = Record<'wide' | 'narrow', { x: number; z: number; scale: number; side: 1 | -1 }>;

/** How far into the path each stretch begins, and from one service to the next (units) */
const SERVICES = { wide: { from: 3.35, step: 2.75 }, narrow: { from: 3.55, step: 2.7 } };
/** Across, the services one after the other */
const ACROSS = { wide: [-0.12, 0.2, -0.1, 0.16], narrow: [0.04, -0.05, 0.05, -0.04] };
/** A product's print, beside a service's (1) ; the first one's, the camera's */
const PRODUCT = { wide: 0.74, narrow: 0.8 };
const CAMERA = { wide: 1.08, narrow: 1.04 };
/** What its label takes of the path under a product's print (units) */
const LABEL = { wide: 0.5, narrow: 0.74 };

/** How large a product's print is (units), its frame with it */
const sheetOf = (product: GardenPicture, scale: number) => {
	const photo = photoOf({ ...product, product: true });
	return {
		width: (photo.x + PRINT.border * 2) * scale,
		height: (photo.y + PRINT.border + PRINT.chin) * scale
	};
};

/**
 * The links' page laid on the lawn : its owner's portrait, a print for each service (the pictures of the project drawn
 * for it, `drawn`), what is in the bag, print after print from one side of the path to the other, a last print to
 * write to them
 */
export function layLinks(
	path: LinksPath,
	drawn: (projects: LinksProject[], key: string) => LinksProject,
	words: LinksWords
) {
	const items: GardenItem[] = [];
	const lay = (
		item: Partial<GardenItem> & Pick<GardenItem, 'id' | 'href' | 'title' | 'service'> & GardenPicture,
		at: Lie
	) => items.push({ number: '', date: '', ...item, at: at as Record<'wide' | 'narrow', Spot> });

	const { portrait } = path;
	lay(
		{ ...portrait, id: 'portrait', title: '', line: portrait.title, service: '', crop: 0.93 },
		{ wide: { x: -0.33, z: 0, scale: 0.94, side: 1 }, narrow: { x: 0.6, z: -1.36, scale: 0.57, side: 1 } }
	);

	const reached = { wide: SERVICES.wide.from, narrow: SERVICES.narrow.from };
	path.services.forEach(({ id, title, href, projects }, index) => {
		const { image, width, height, extras } = drawn(projects, id);
		const side = index % 2 ? -1 : 1;
		const at = (screen: 'wide' | 'narrow') => ({
			x: ACROSS[screen][index % 4],
			z: SERVICES[screen].from + index * SERVICES[screen].step,
			scale: 1,
			side: side as 1 | -1
		});
		lay(
			{
				id,
				title,
				line: words.service,
				href,
				serviceHref: href,
				service: words.see,
				image,
				width,
				height,
				extras
			},
			{ wide: at('wide'), narrow: at('narrow') }
		);
		reached.wide = at('wide').z;
		reached.narrow = at('narrow').z;
	});

	// From one side to the other, each label by its print, toward the middle ; as close to one another as their labels
	// let them
	let before = { wide: 1.7, narrow: 1.75 };
	path.gear.forEach((product, index) => {
		const side = index % 2 ? -1 : 1;
		const first = index === 0;
		const scale = first ? CAMERA : PRODUCT;
		const [wide, narrow] = [sheetOf(product, scale.wide), sheetOf(product, scale.narrow)];
		reached.wide += before.wide + wide.height / 2;
		reached.narrow += before.narrow + narrow.height / 2;
		// (on a wide screen two of them overlap along the path : one on each side, the label of the first between them)
		before = { wide: wide.height * 0.2 + LABEL.wide, narrow: narrow.height / 2 + LABEL.narrow };
		const { id, title, line, href, image, width, height } = product;
		lay(
			{ id, title, line, href, serviceHref: href, service: words.buy, image, width, height, product: true },
			{
				wide: {
					x: first ? -0.4 : -side * (0.76 + ((index * 5) % 3) * 0.12),
					z: reached.wide,
					scale: scale.wide,
					side
				},
				narrow: {
					x: first ? 0 : -side * Math.max(0, 0.78 - narrow.width / 2),
					z: reached.narrow,
					scale: scale.narrow,
					side
				}
			}
		);
	});

	const { image, width, height, extras } = drawn(path.contact.projects, 'contact');
	const { href } = path.contact;
	lay(
		{
			id: 'contact',
			title: words.session,
			line: words.meet,
			href,
			serviceHref: href,
			service: words.write,
			image,
			width,
			height,
			extras
		},
		{
			wide: { x: 0, z: reached.wide + 2.5, scale: 1, side: 1 },
			narrow: { x: 0, z: reached.narrow + 2.35, scale: 1, side: 1 }
		}
	);
	return items;
}
