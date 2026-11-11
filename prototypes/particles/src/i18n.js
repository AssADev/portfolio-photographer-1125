const site = 'https://www.teogravel.com';

export const T = {
	fr: {
		hooks: [
			'Ne bougez plus. Enfin si, un peu.', 'Promis, c’est votre bon profil.', 'La lumière arrive.', 'Respirez, je m’occupe du reste.',
			'Trois, deux, un… restez vous-même.', 'On oublie l’appareil, on garde le sourire.', 'Les meilleures photos arrivent entre deux poses.', 'Celle-ci, vous allez la garder.'
		],
		cats: { all: 'Tous', events: 'Évènements', individual: 'Individuels', couples: 'Couples & Familles', pets: 'Animaliers' },
		gallery: 'Galerie', list: 'Liste', contact: 'Contact', menu: 'Ouvrir le menu', close: 'Fermer le menu', open: 'Ouvrir', see: 'Voir le projet', back: 'Retour',
		live: 'Page complète', all: 'Tous les projets', end: 'Vous avez tout vu.', endBtn: 'Revenir à la galerie', projects: 'Projets', shot: 'Photo', nogpu: 'Ce navigateur n’affiche pas la galerie en 3D. La liste reste complète.',
		nav: [{ k: 'gallery', l: 'Projets' }, { l: 'Prestations', h: `${site}/services` }, { l: 'À propos', h: `${site}/biography` }],
		services: [['Évènements', 'events'], ['Individuels', 'individual'], ['Couples & Familles', 'couples-and-families'], ['Animaliers', 'pets']].map(([l, s]) => ({ l, h: `${site}/services/${s}` })),
		talk: 'Parlons de<br>vos images', talkText: 'Dites-moi ce que vous imaginez, même si c’est encore flou.', copy: 'Copier l’adresse', copied: 'Adresse copiée'
	},
	en: {
		hooks: [
			'Hold still. Well, not too still.', 'That is your good side, I promise.', 'Here comes the light.', 'Just breathe, I’ll do the rest.',
			'Three, two, one… stay yourself.', 'Forget the camera, keep the smile.', 'The best photos happen between two poses.', 'You’ll want to keep this one.'
		],
		cats: { all: 'All', events: 'Events', individual: 'Individuals', couples: 'Couples & Families', pets: 'Pets' },
		gallery: 'Gallery', list: 'List', contact: 'Contact', menu: 'Open menu', close: 'Close menu', open: 'Open', see: 'View project', back: 'Back',
		live: 'Full page', all: 'All projects', end: 'That’s all of them.', endBtn: 'Back to the gallery', projects: 'Projects', shot: 'Photo', nogpu: 'This browser can’t show the 3D gallery. The list is complete.',
		nav: [{ k: 'gallery', l: 'Projects' }, { l: 'Services', h: `${site}/en/services` }, { l: 'About', h: `${site}/en/biography` }],
		services: [['Events', 'events'], ['Individuals', 'individual'], ['Couples & Families', 'couples-and-families'], ['Pets', 'pets']].map(([l, s]) => ({ l, h: `${site}/en/services/${s}` })),
		talk: 'Let’s talk<br>pictures', talkText: 'Tell me what you have in mind, even if it’s still blurry.', copy: 'Copy address', copied: 'Address copied'
	}
};
