// The Storyblok command, on a false Storyblok held in memory : nothing leaves this computer
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env, execPath } from 'node:process';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';

const copy = mkdtempSync(join(tmpdir(), 'storyblok-test-'));
const code = JSON.parse(readFileSync('src/assets/locales/local/fr.json', 'utf8'));
const count = Object.keys(code).length;
const [first] = Object.keys(code);

let ids = 1000;
const emptySpace = () => ({ languages: [], components: [], groups: [], datasources: [], entries: [], stories: [] });
const spaces = { 1: emptySpace(), 2: emptySpace() };
let writes = 0;

const answer = (space, method, path, query, body) => {
	const [, kind, id, action] = path.split('/');
	const page = (items) => {
		const size = Number(query.get('per_page') ?? 25);
		return items.slice((Number(query.get('page') ?? 1) - 1) * size).slice(0, size);
	};
	if (method !== 'GET') writes++;
	if (!kind) {
		if (method === 'PUT') Object.assign(space, body.space);
		return { space: { name: 'Test', languages: space.languages } };
	}
	const made = (item) => ({ id: ids++, uuid: randomUUID(), ...item });
	if (kind === 'components') {
		if (method === 'POST') space.components.push(made(body.component));
		return { components: space.components, component_groups: space.groups };
	}
	if (kind === 'component_groups') {
		space.groups.push(made(body.component_group));
		return { component_group: space.groups.at(-1) };
	}
	if (kind === 'datasources') {
		if (method === 'POST') space.datasources.push(made({ dimensions: [], ...body.datasource }));
		const datasource = method === 'POST' ? space.datasources.at(-1) : space.datasources.find((d) => d.id === +id);
		if (method === 'PUT') {
			datasource.dimensions = body.datasource.dimensions_attributes.map((each) => ({ id: ids++, ...each }));
		}
		return id || method === 'POST' ? { datasource } : { datasources: page(space.datasources) };
	}
	if (kind === 'datasource_entries') {
		if (method === 'POST') space.entries.push({ id: ids++, said: {}, ...body.datasource_entry });
		if (method === 'POST') return { datasource_entry: space.entries.at(-1) };
		if (method === 'PUT') {
			assert.ok(body.dimension_id, 'a translation without its language');
			space.entries.find((entry) => entry.id === +id).said[body.dimension_id] =
				body.datasource_entry.dimension_value;
			return {};
		}
		const of = space.entries.filter((entry) => entry.datasource_id === +query.get('datasource_id'));
		return {
			datasource_entries: page(
				of.map((entry) => ({ ...entry, dimension_value: entry.said[query.get('dimension')] ?? null }))
			)
		};
	}
	const story = space.stories.find((each) => each.id === +id);
	if (action === 'move') {
		story.position = space.stories.find((each) => each.id === +query.get('after_id')).position + 1;
		return {};
	}
	if (method === 'PUT') {
		Object.assign(story, body.story, { published: !!body.publish });
		return { story };
	}
	if (method === 'POST') {
		const parent = space.stories.find((each) => each.id === body.story.parent_id);
		const slug = [parent?.full_slug, body.story.slug].filter(Boolean).join('/');
		space.stories.push(made({ position: 0, published: false, ...body.story, full_slug: slug }));
		return { story: space.stories.at(-1) };
	}
	return id ? { story } : { stories: page(space.stories) };
};

let server;
before(async () => {
	server = createServer(async (request, response) => {
		let text = '';
		for await (const part of request) text += part;
		const { pathname, searchParams } = new URL(request.url, 'http://localhost');
		const [, id, path] = pathname.match(/^\/v1\/spaces\/(\d+)(.*)$/);
		if (request.headers.authorization !== 'right') return response.writeHead(401).end('{}');
		response.end(JSON.stringify(answer(spaces[id], request.method, path, searchParams, text && JSON.parse(text))));
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
});
after(() => server.close());

const run = (command, space, token = 'right') =>
	promisify(execFile)(execPath, ['scripts/storyblok/sync.mjs', ...command.split(' ')], {
		env: {
			...env,
			STORYBLOK_API: `http://127.0.0.1:${server.address().port}`,
			STORYBLOK_SPACE_ID: String(space),
			STORYBLOK_OAUTH_TOKEN: token,
			STORYBLOK_COPY: copy
		}
	});

test('nothing is written by a plan, nor by a sync nobody confirms', async () => {
	const { stdout } = await run('plan', 1);
	assert.match(stdout, new RegExp(`\\+${count}`));
	assert.match((await run('sync', 1)).stdout, /Annulé/);
	assert.equal(writes, 0);
});

test('the texts of the code are sent in both languages, those written in the CMS left alone', async () => {
	const [datasource] = (spaces[1].datasources = [
		{ id: 1, name: 'Translations', slug: 'translations', dimensions: [{ id: 7, name: 'en', entry_value: 'en' }] }
	]);
	spaces[1].entries.push({ id: 2, name: first, value: 'Écrit à la main', said: {}, datasource_id: datasource.id });
	await run('sync --yes', 1);
	assert.equal(spaces[1].entries.length, count);
	assert.equal(spaces[1].entries.find(({ name }) => name === first).value, 'Écrit à la main');
	assert.ok(spaces[1].entries.every(({ said }) => said[7]));
	writes = 0;
	assert.match((await run('sync --yes', 1)).stdout, /Rien à envoyer/);
	assert.equal(writes, 0);
});

test('a space is made again in an empty one : its blocks, its pages, their links and their order', async () => {
	const group = { id: 10, uuid: randomUUID(), name: 'Forms', parent_id: null };
	const inner = { id: 11, uuid: randomUUID(), name: 'Inputs', parent_id: 10 };
	const [home, folder, pets, events] = Array.from({ length: 4 }, () => randomUUID());
	const page = (id, uuid, slug, position, more) => ({
		...{ id, uuid, slug, position, name: slug, full_slug: slug, parent_id: 0, published: true },
		...more
	});
	Object.assign(spaces[1], {
		languages: [{ code: 'en', name: 'English' }],
		groups: [inner, group],
		components: [
			{
				...{ id: 12, name: 'Forms', component_group_uuid: group.uuid },
				schema: { inputs: { type: 'bloks', component_group_whitelist: [inner.uuid] } }
			}
		],
		stories: [
			page(20, home, 'home', 0, { content: { component: 'Home', services: [events, pets] } }),
			page(22, events, 'events', 2, {
				...{ parent_id: 21, full_slug: 'services/events', published: false },
				content: { component: 'Service' }
			}),
			page(21, folder, 'services', 1, { is_folder: true, published: false }),
			page(23, pets, 'pets', 1, {
				...{ parent_id: 21, full_slug: 'services/pets' },
				...{ content: { component: 'Service' }, translated_slugs: [{ lang: 'en', slug: 'pets', name: 'Pets' }] }
			})
		]
	});
	await run('save', 1);
	await run('sync --yes', 2);

	const made = spaces[2];
	const bySlug = Object.fromEntries(made.stories.map((story) => [story.full_slug, story]));
	assert.deepEqual(Object.keys(bySlug).sort(), ['home', 'services', 'services/events', 'services/pets']);
	assert.deepEqual(bySlug.home.content.services, [bySlug['services/events'].uuid, bySlug['services/pets'].uuid]);
	assert.ok(bySlug['services/events'].position > bySlug['services/pets'].position);
	assert.deepEqual([bySlug['services/pets'].published, bySlug['services/events'].published], [true, false]);
	assert.equal(bySlug['services/pets'].translated_slugs_attributes[0].lang, 'en');
	const [forms, inputs] = ['Forms', 'Inputs'].map((name) => made.groups.find((each) => each.name === name));
	assert.equal(inputs.parent_id, forms.id);
	assert.equal(made.components[0].component_group_uuid, forms.uuid);
	assert.deepEqual(made.components[0].schema.inputs.component_group_whitelist, [inputs.uuid]);
	assert.equal(made.entries.find(({ name }) => name === first).value, 'Écrit à la main');
	assert.match((await run('plan', 2)).stdout, /Rien à envoyer/);
});

test('a page deleted from the saved space does not come back, unless asked', async () => {
	spaces[1].stories = spaces[1].stories.filter(({ slug }) => slug !== 'events');
	assert.match((await run('plan', 1)).stdout, /Rien à envoyer/);
	assert.match((await run('plan --restore', 1)).stdout, /\+ services\/events/);
});

test('a token refused is said plainly', async () => {
	await assert.rejects(run('plan', 1, 'wrong'), ({ stderr }) => /STORYBLOK_OAUTH_TOKEN/.test(stderr));
});
