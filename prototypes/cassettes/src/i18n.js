const site = 'https://www.teogravel.com';

export const T = {
	fr: {
		hooks: [
			'Certains soirs méritent d’être <em>rembobinés.</em>', 'Les souvenirs, ça se range <em>à portée de main.</em>', 'Une seconde de plus, et c’était <em>oublié.</em>',
			'On rembobine, et on <em>recommence.</em>', 'Vous étiez là. <em>La preuve.</em>', 'Ce qui compte, on le <em>garde.</em>'
		],
		cats: { all: 'Tous mes projets', individual: 'Individuels', pets: 'Animaliers', couples: 'Couples & Familles', events: 'Évènements' },
		toList: 'Afficher tous les projets en liste', toShelf: 'Afficher les projets sur l’étagère', contact: 'Contact', close: 'Fermer', back: 'Ranger', choices: 'Revenir aux choix',
		open: 'Ouvrir', zoom: 'Agrandir', closer: 'Zoomer', less: 'Dézoomer', next: 'Projet suivant', prevPage: 'Page précédente', nextPage: 'Page suivante', prevPhoto: 'Photo précédente', nextPhoto: 'Photo suivante',
		photos: 'photographies', photo: 'Photo', follow: 'À suivre',
		openMenu: 'Ouvrir le menu', closeMenu: 'Fermer le menu', required: 'Ce champ est obligatoire.', email: 'L’email renseigné n’est pas correct.', date: 'La date ne peut pas être antérieure à aujourd’hui.',
		sending: 'En cours d’envoi', proto: 'Prototype : rien n’a été envoyé.', desc: 'Metz & Nancy, France<br>Photographe de portraits', projects: 'Projets',
		nav: [['Accueil', ''], ['Biographie', `${site}/biography`], ['Prestations', `${site}/services`]],
		nogpu: 'Ce navigateur n’affiche pas la vidéothèque en 3D. Voici tous les projets.', site: `${site}/projects/`
	},
	en: {
		hooks: [
			'Some nights deserve to be <em>rewound.</em>', 'Keep your memories <em>within reach.</em>', 'One more second and it was <em>gone.</em>',
			'Rewind, and <em>start again.</em>', 'You were there. <em>Here’s proof.</em>', 'What matters, we <em>keep.</em>'
		],
		cats: { all: 'All my projects', individual: 'Individuals', pets: 'Pets', couples: 'Couples & Families', events: 'Events' },
		toList: 'Show every project as a list', toShelf: 'Show the projects on the shelf', contact: 'Contact', close: 'Close', back: 'Put back', choices: 'Back to choices',
		open: 'Open', zoom: 'Enlarge', closer: 'Zoom in', less: 'Zoom out', next: 'Next project', prevPage: 'Previous page', nextPage: 'Next page', prevPhoto: 'Previous photo', nextPhoto: 'Next photo',
		photos: 'photographs', photo: 'Photo', follow: 'Up next',
		openMenu: 'Open the menu', closeMenu: 'Close the menu', required: 'This field is required.', email: 'The email provided is not valid.', date: 'The date cannot be earlier than today.',
		sending: 'Currently being sent', proto: 'Prototype: nothing was sent.', desc: 'Metz & Nancy, France<br>Portrait photographer', projects: 'Projects',
		nav: [['Home', ''], ['Biography', `${site}/en/biography`], ['Services', `${site}/en/services`]],
		nogpu: 'This browser can’t show the 3D library. Here are all the projects.', site: `${site}/en/projects/`
	}
};
