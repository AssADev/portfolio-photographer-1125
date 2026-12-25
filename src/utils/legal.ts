/**
 * The two pages the law asks for, in every language : who publishes the site, what becomes of what is written in its
 * forms. To be kept true : another host, another form service, a statistics tool, and they change (`UPDATED` with them).
 * In the texts, `{email}` is the site's own address, a link.
 */
export type LegalPage = 'legal-notice' | 'privacy';
export type LegalText = {
	title: string;
	description: string;
	sections: { title: string; text: string[] }[];
};

export const UPDATED = '2026-12-25';

export const legal: Record<string, Record<LegalPage, LegalText>> = {
	fr: {
		'legal-notice': {
			title: 'Mentions légales',
			description:
				'Mentions légales du site de Téo Gravel, photographe à Metz et Nancy : éditeur, hébergement et droits sur les photos.',
			sections: [
				{
					title: 'Éditeur du site',
					text: [
						'Ce site est édité par Téo Gravel, personne physique, également directeur de la publication.',
						'Contact : {email}'
					]
				},
				{
					title: 'Hébergement',
					text: [
						'Le site est hébergé par Cloudflare, Inc., 101 Townsend Street, San Francisco, CA 94107, États-Unis. Téléphone : +1 650 319 8930.',
						'Les textes et les images sont gérés avec Storyblok GmbH, Peter-Behrens-Platz 2, 4020 Linz, Autriche.'
					]
				},
				{
					title: 'Photos, textes et création',
					text: [
						'Sauf mention contraire, les photos, les vidéos, les textes et le design de ce site sont l’œuvre de Téo Gravel. Ils ne peuvent pas être copiés, modifiés ou publiés ailleurs sans son accord écrit.',
						'Les marques et les produits cités appartiennent à leurs propriétaires.'
					]
				},
				{
					title: 'Vous apparaissez sur une photo',
					text: [
						'Si vous souhaitez qu’une image de vous soit retirée du site, écrivez à {email} en indiquant la page concernée.'
					]
				}
			]
		},
		privacy: {
			title: 'Confidentialité',
			description:
				'Ce que deviennent les informations envoyées par les formulaires du site de Téo Gravel, photographe à Metz et Nancy, et vos droits.',
			sections: [
				{
					title: 'En bref',
					text: [
						'Ce site n’utilise ni cookie, ni publicité, ni outil de statistiques. Les seules informations personnelles que vous lui confiez sont celles que vous écrivez dans un formulaire de contact.',
						'Téo Gravel est responsable de leur utilisation. Pour toute question : {email}'
					]
				},
				{
					title: 'Les formulaires de contact',
					text: [
						'Ils demandent votre nom, votre e-mail et ce qui est utile à votre demande : lieu, date, prestation souhaitée, message.',
						'Ces informations servent uniquement à vous répondre et à préparer votre séance ou votre projet, à votre demande. Si vous partagez votre expérience, votre témoignage n’est publié qu’avec votre accord.',
						'Elles ne sont ni vendues, ni utilisées pour de la publicité. Vos messages sont conservés trois ans au plus après notre dernier échange.'
					]
				},
				{
					title: 'Qui les reçoit',
					text: [
						'Téo Gravel, et le service qui achemine les messages : Web3Forms (Web3Creative), établi en Inde et dont les serveurs se trouvent notamment aux États-Unis. Il peut aussi enregistrer votre adresse IP, votre navigateur, l’heure et la page d’envoi. Par défaut, il efface ces données au bout de trois ans.',
						'Hostinger, qui héberge la boîte e-mail de Téo Gravel, où arrivent tous les messages.',
						'Si vous préférez ne pas passer par Web3Forms, écrivez directement à {email}'
					]
				},
				{
					title: 'Quand vous visitez le site',
					text: [
						'Pour afficher les pages et les images, votre navigateur communique votre adresse IP à Cloudflare, qui héberge le site, et à Storyblok, qui fournit les images. Ces données techniques servent à livrer et à protéger le site.',
						'Votre appareil garde quelques réglages, comme la qualité d’affichage qui lui convient. Ils ne permettent pas de vous identifier et ne sont pas envoyés.'
					]
				},
				{
					title: 'Vos droits',
					text: [
						'Vous pouvez demander à consulter, corriger, recevoir ou effacer vos informations, ou vous opposer à leur utilisation, en écrivant à {email}. Vous pouvez aussi demander à en limiter l’utilisation, le temps de régler une question par exemple, et retirer à tout moment un accord que vous avez donné, comme celui de publier votre témoignage. Une réponse vous est donnée dans un délai d’un mois.',
						'Si cette réponse ne vous convient pas, vous pouvez adresser une réclamation à la <a href="https://www.cnil.fr/fr/plaintes" target="_blank" rel="noopener noreferrer">CNIL</a>.'
					]
				}
			]
		}
	},
	en: {
		'legal-notice': {
			title: 'Legal notice',
			description:
				'Legal notice of the website of Téo Gravel, photographer in Metz and Nancy: publisher, hosting and rights to the photos.',
			sections: [
				{
					title: 'Publisher',
					text: [
						'This website is published by Téo Gravel, a private individual, who is also its publication director.',
						'Contact: {email}'
					]
				},
				{
					title: 'Hosting',
					text: [
						'The website is hosted by Cloudflare, Inc., 101 Townsend Street, San Francisco, CA 94107, United States. Phone: +1 650 319 8930.',
						'Its texts and images are managed with Storyblok GmbH, Peter-Behrens-Platz 2, 4020 Linz, Austria.'
					]
				},
				{
					title: 'Photos, texts and design',
					text: [
						'Unless stated otherwise, the photos, videos, texts and design of this website are the work of Téo Gravel. They may not be copied, altered or published elsewhere without written permission.',
						'The brands and products mentioned belong to their owners.'
					]
				},
				{
					title: 'You appear in a photo',
					text: [
						'If you would like an image of you to be removed from the website, write to {email} and mention the page it is on.'
					]
				}
			]
		},
		privacy: {
			title: 'Privacy',
			description:
				'What happens to the information sent through the forms of Téo Gravel’s website, photographer in Metz and Nancy, and your rights.',
			sections: [
				{
					title: 'In short',
					text: [
						'This website uses no cookies, no advertising and no analytics. The only personal information you give it is what you write in a contact form.',
						'Téo Gravel is responsible for how it is used. For any question: {email}'
					]
				},
				{
					title: 'The contact forms',
					text: [
						'They ask for your name, your email and what is useful to your request: place, date, service, message.',
						'This information is only used to answer you and to prepare your session or your project, at your request. If you share your experience, your testimonial is only published with your consent.',
						'It is neither sold nor used for advertising. Your messages are kept for no more than three years after our last exchange.'
					]
				},
				{
					title: 'Who receives it',
					text: [
						'Téo Gravel, and the service that delivers the messages: Web3Forms (Web3Creative), based in India, with servers in the United States among other places. It may also record your IP address, your browser, the time and the page the form was sent from. By default, it deletes this data after three years.',
						'Hostinger, which hosts Téo Gravel’s mailbox, where all the messages arrive.',
						'If you would rather not use Web3Forms, write directly to {email}'
					]
				},
				{
					title: 'When you visit the website',
					text: [
						'To display the pages and the images, your browser sends your IP address to Cloudflare, which hosts the website, and to Storyblok, which provides the images. This technical data is used to deliver and protect the website.',
						'Your device keeps a few settings, such as the display quality that suits it. They cannot identify you and are not sent anywhere.'
					]
				},
				{
					title: 'Your rights',
					text: [
						'You can ask to see, correct, receive or erase your information, or object to its use, by writing to {email}. You can also ask for its use to be restricted, while a question is being settled for instance, and withdraw at any time a consent you have given, such as the one to publish your testimonial. You will get an answer within one month.',
						'If that answer does not suit you, you can file a complaint with the French data protection authority, the <a href="https://www.cnil.fr/en/complaints" target="_blank" rel="noopener noreferrer">CNIL</a>.'
					]
				}
			]
		}
	}
};
