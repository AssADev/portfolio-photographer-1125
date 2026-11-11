export const T = {
	fr: {
		nav: ['Prestations', 'À propos', 'Contact'],
		lead: 'Portraits, concerts et moments vrais, à Nancy, Metz et partout où la lumière est belle.',
		cats: { events: 'Évènement', pets: 'Animalier', individual: 'Individuel', couples: 'Couple et famille' },
		open: 'Voir', ink: 'Encre', mark: 'Cercler', unmark: 'Effacer', gel: 'Gélatine',
		outro1: 'Votre portrait n’est pas encore développé.', outroBtn: 'Réserver une séance',
		frees: ['9 poses libres', 'La vôtre ?'],
		fav: (n) => (n ? `${n} coup${n > 1 ? 's' : ''} de cœur cerclé${n > 1 ? 's' : ''}` : 'Cerclez vos photos préférées'),
		favBtn: 'Demander un devis dans cet esprit',
		poster: ['Téo Gravel présente', '27 projets', 'Nancy et Metz', '2024 à 2026'],
		modes: ['Révélateur', 'Pellicule', 'Gélatines'],
		hints: ['Cliquez dans le vide, puis frottez une photo', 'Scrollez fort, puis cliquez sur une photo', 'Cliquez, bousculez les formes, survolez les noms'],
		nogpu: 'Ce prototype utilise WebGPU. Ouvrez-le dans une version récente de Chrome, Edge ou Safari.'
	},
	en: {
		nav: ['Services', 'About', 'Contact'],
		lead: 'Portraits, gigs and honest moments, in Nancy, Metz and wherever the light is good.',
		cats: { events: 'Event', pets: 'Pets', individual: 'Individual', couples: 'Couple and family' },
		open: 'View', ink: 'Ink', mark: 'Circle', unmark: 'Erase', gel: 'Gel',
		outro1: 'Your portrait hasn’t been developed yet.', outroBtn: 'Book a session',
		frees: ['9 frames left', 'Yours?'],
		fav: (n) => (n ? `${n} favourite${n > 1 ? 's' : ''} circled` : 'Circle the photos you love'),
		favBtn: 'Get a quote in this spirit',
		poster: ['Téo Gravel presents', '27 projects', 'Nancy and Metz', '2024 to 2026'],
		modes: ['Developer', 'Film roll', 'Gels'],
		hints: ['Click on empty paper, then rub a photo', 'Scroll hard, then click a photo', 'Click, shove the shapes, hover the names'],
		nogpu: 'This prototype runs on WebGPU. Open it in a recent version of Chrome, Edge or Safari.'
	}
};
