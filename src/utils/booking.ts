/** What a visitor books, kept from the button clicked to the form it opens */
export type Booking = {
	/** The name of the service, as its page says it */
	service: string;
	/** The offer picked, if it is one */
	offer?: { title: string; price: string; duration: string };
};

/** « Évènements » and « Événements », the same */
const plain = (text: string) =>
	text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/\s+/g, ' ').trim();

const wordsOf = (text: string): string[] => plain(text).match(/\p{L}{3,}/gu) ?? [];

/**
 * The answer that names the service, among those of a form (« Prestation Animaliers »), if there is one : the one with
 * the most words of its name (one misspelt in the CMS is no matter)
 */
export const answerFor = (service: string, answers: string[]) => {
	const words = wordsOf(service);
	const shared = answers.map((answer) => wordsOf(answer).filter((word) => words.includes(word)).length);
	const most = Math.max(0, ...shared);
	return most ? answers[shared.indexOf(most)] : undefined;
};

/** « Sérénité, 2 heures, 130€ » */
export const offerLine = ({ title, duration, price }: NonNullable<Booking['offer']>) =>
	[title, duration, price].filter(Boolean).join(', ');
