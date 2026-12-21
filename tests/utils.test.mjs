// What can be told wrong without a page : node --test tests/utils.test.mjs (nothing to start before)
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { answerFor, offerLine } from '#utils/booking.ts';
import { escapeHtml } from '#utils/escapeHtml.ts';
import { fieldDate, formatDateForSubmission, parseFieldDate } from '#utils/formatDate.ts';
import { heldRuns, starredRuns } from '#utils/richTextRuns.ts';
import { assetSize } from '#utils/storyblokImage.ts';

const ANSWERS = [
	'Prestation Individuels',
	'Prestation Animaliers',
	'Prestation Couples & Familles',
	'Prestation Événements'
];

test('the service of a page finds its answer in the form, whatever its accents and its spaces', () => {
	assert.equal(answerFor('Évènements', ANSWERS), 'Prestation Événements');
	assert.equal(answerFor('Couples &\u00a0Familles', ANSWERS), 'Prestation Couples & Familles');
	assert.equal(
		answerFor('Couples & Famillies', ['Pets service', 'Couples & Families service']),
		'Couples & Families service'
	);
	assert.equal(answerFor('Mariages', ANSWERS), undefined);
	assert.equal(answerFor('', ANSWERS), undefined);
});

test('an offer is written on one line, what it lacks left out', () => {
	assert.equal(offerLine({ title: 'Sérénité', duration: '2 heures', price: '130€' }), 'Sérénité, 2 heures, 130€');
	assert.equal(offerLine({ title: 'Sérénité', duration: '', price: '130€' }), 'Sérénité, 130€');
});

test('words between asterisks are in italics', () => {
	assert.deepEqual(starredRuns('Une *séance* ?'), [{ text: 'Une ' }, { text: 'séance', em: true }, { text: ' ?' }]);
});

test('a comma after a word in italics is held to it, no word lost', () => {
	const runs = [{ text: 'photos ' }, { text: 'très naturelles', em: true }, { text: ', élégantes' }];
	const held = heldRuns(runs);
	assert.deepEqual(held[2], [{ text: 'naturelles', em: true }, { text: ',' }]);
	assert.equal(
		held
			.flat()
			.map(({ text }) => text)
			.join(''),
		'photos très naturelles, élégantes'
	);
});

test('what a visitor types cannot become HTML', () => {
	assert.equal(escapeHtml('<img src=x>').includes('<'), false);
	assert.equal(escapeHtml(undefined), '');
});

test('the date sent by mail is the one picked', () => {
	assert.match(formatDateForSubmission('2027-03-09T14:30', true), /0?9.*2027.*14.*30/);
});

test('the date of a session is written in full in the mail, a mistyped year is not read', () => {
	assert.equal(formatDateForSubmission('2027-04-23T04:34', true), 'Vendredi 23 avril 2027 à 04h34');
	assert.equal(formatDateForSubmission('2027-04-23'), 'Vendredi 23 avril 2027');
	assert.equal(parseFieldDate('34444-04-23T04:34'), null);
	assert.equal(fieldDate(parseFieldDate('2027-04-03T04:05'), true), '2027-04-03T04:05');
});

test("the size of a picture is read in its address, none when it isn't there", () => {
	const size = assetSize('https://a2.storyblok.com/f/1/4000x6000/abc/photo.jpg');
	assert.equal(size.width / size.height, 4000 / 6000);
	assert.ok(!assetSize('https://example.com/photo.jpg'));
});
