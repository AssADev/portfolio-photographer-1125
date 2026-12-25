// What can be told wrong without a page : node --test tests/utils.test.mjs (nothing to start before)
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { answerFor, offerLine } from '#utils/booking.ts';
import { momentOf, sunHours } from '#utils/daylight.ts';
import { escapeHtml } from '#utils/escapeHtml.ts';
import { fieldDate, formatDateForSubmission, parseFieldDate } from '#utils/formatDate.ts';
import { heldRuns, starredRuns } from '#utils/richTextRuns.ts';
import { easterOf, feastOf, isGreatDay } from '#utils/secrets.ts';
import { assetSize } from '#utils/storyblokImage.ts';

import { Flow } from '#garden/flow.ts';

const ANSWERS = [
	'Prestation Individuels',
	'Prestation Animaliers',
	'Prestation Couples & Familles',
	'Prestation Évènements'
];

test('the service of a page finds its answer in the form, whatever its accents and its spaces', () => {
	assert.equal(answerFor('Événements', ANSWERS), 'Prestation Évènements');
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

test('the light follows the hour : rosy, plain, golden, then night, later in summer than in winter', () => {
	const at = (month, hour) => momentOf(new Date(2026, month - 1, 21, Math.floor(hour), (hour % 1) * 60));
	assert.deepEqual(at(12, 13), { night: false, dawn: 0, golden: 0 });
	assert.deepEqual(at(12, 22), { night: true, dawn: 0, golden: 0 });
	assert.deepEqual(at(12, 4), { night: true, dawn: 0, golden: 0 });
	const { rises, sets } = sunHours(new Date(2026, 11, 21));
	assert.equal(at(12, rises + 0.2).dawn, 1);
	assert.equal(at(12, sets - 0.2).golden, 1);
	const summer = sunHours(new Date(2026, 5, 21));
	assert.ok(summer.rises < rises - 2 && summer.sets > sets + 3);
});

test('words between asterisks are in italics, a question mark held to its word', () => {
	assert.deepEqual(starredRuns('Une *séance* ?'), [
		{ text: 'Une ' },
		{ text: 'séance', em: true },
		{ text: '\u00a0?' }
	]);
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

test('the feasts fall on their days : Easter from its Friday to its Monday', () => {
	assert.deepEqual(easterOf(2026), [4, 5]);
	assert.deepEqual(easterOf(2027), [3, 28]);
	assert.deepEqual(easterOf(2038), [4, 25]);
	assert.equal(feastOf(new Date(2027, 2, 26)), 'easter');
	assert.equal(feastOf(new Date(2027, 2, 29)), 'easter');
	assert.equal(feastOf(new Date(2027, 2, 30)), null);
	assert.equal(feastOf(new Date(2026, 11, 17)), null);
	assert.equal(feastOf(new Date(2026, 11, 18)), 'christmas');
	assert.equal(feastOf(new Date(2026, 11, 24)), 'christmas');
	assert.equal(feastOf(new Date(2026, 11, 25)), 'christmas');
	assert.equal(feastOf(new Date(2026, 11, 26)), null);
	assert.equal(feastOf(new Date(2027, 5, 21)), 'solstice');
	assert.equal(feastOf(new Date(2027, 3, 1)), 'april');
	// (Easter 2029 falls on the 1st of April : the paper fish that day, the eggs the days around it)
	assert.deepEqual(easterOf(2029), [4, 1]);
	assert.equal(feastOf(new Date(2029, 3, 1)), 'april');
	assert.equal(feastOf(new Date(2029, 3, 2)), 'easter');
	assert.equal(feastOf(new Date(2026, 6, 14)), null);
});

test("the butterflies and the fireworks : New Year's, the 14th of July, Téo's birthday, Saint Nicholas', no other day", () => {
	const days = Array.from({ length: 365 }, (_, i) => new Date(2027, 0, 1 + i)).filter(isGreatDay);
	assert.deepEqual(
		days.map((day) => `${day.getDate()}/${day.getMonth() + 1}`),
		['1/1', '14/7', '3/9', '6/12', '31/12']
	);
});

test('a slow GPU is never given more than four frames at once', async () => {
	const done = [];
	const flow = new Flow({ onSubmittedWorkDone: () => new Promise((resolve) => done.push(resolve)) });
	for (let i = 0; i < 4; i++) {
		assert.equal(flow.isFull, false);
		flow.sent();
	}
	assert.equal(flow.isFull, true);
	done.shift()();
	await Promise.resolve();
	assert.equal(flow.isFull, false);
	done.forEach((resolve) => resolve());
	await Promise.resolve();
});

test('two scenes at once take turns, one gone leaves its own to the other', async (t) => {
	let now = 0;
	t.mock.method(performance, 'now', () => now);
	const done = [];
	const flow = new Flow({ onSubmittedWorkDone: () => new Promise((resolve) => done.push(resolve)) });
	const [lawn, pond] = [{}, {}];
	const drawn = new Map([
		[lawn, 0],
		[pond, 0]
	]);
	// (each asks at every frame, always the lawn first ; the GPU ends one frame every `pace` ms)
	const run = async (scenes, frames, pace) => {
		for (let i = 0; i < frames; i++) {
			now += 10;
			if (now % pace === 0) done.shift()?.();
			await Promise.resolve();
			for (const scene of scenes) {
				if (flow.turnsAway(scene)) continue;
				flow.sent();
				drawn.set(scene, drawn.get(scene) + 1);
			}
		}
	};
	await run([lawn, pond], 200, 10);
	assert.ok(Math.abs(drawn.get(lawn) - drawn.get(pond)) <= 4, [...drawn.values()].join(' / '));
	// (a slow one just as much)
	drawn.set(lawn, 0).set(pond, 0);
	await run([lawn, pond], 400, 400);
	assert.ok(drawn.get(pond) >= 4 && drawn.get(lawn) >= 4, [...drawn.values()].join(' / '));
	drawn.set(lawn, 0);
	flow.leave(pond);
	await run([lawn], 100, 10);
	assert.ok(drawn.get(lawn) >= 95, String(drawn.get(lawn)));
	done.forEach((resolve) => resolve());
	await Promise.resolve();
});

test('a GPU that hangs is told once, one still at its first shaders is not', async (t) => {
	t.mock.timers.enable({ apis: ['setInterval'] });
	let now = 0;
	t.mock.method(performance, 'now', () => now);
	const wait = (ms) => {
		for (let at = 0; at < ms; at += 500) {
			now += 500;
			t.mock.timers.tick(500);
		}
	};
	let answers = false;
	const flow = new Flow({ onSubmittedWorkDone: () => (answers ? Promise.resolve() : new Promise(() => {})) });
	let told = 0;
	flow.onStuck.add(() => told++);
	flow.sent();
	wait(20_000);
	assert.equal(told, 0);
	answers = true;
	for (let i = 0; i < 60; i++) {
		flow.sent();
		await Promise.resolve();
	}
	answers = false;
	flow.sent();
	wait(4000);
	assert.equal(told, 0);
	// (asleep : one look, however long)
	now += 3_600_000;
	t.mock.timers.tick(500);
	assert.equal(told, 0);
	wait(20_000);
	assert.equal(told, 1);
});
