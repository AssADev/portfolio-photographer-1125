/**
 * The Storyblok space and the code, side by side (README.md, « Storyblok ») :
 *   doctor : what the code says of itself, nothing asked to Storyblok
 *   save   : keeps a copy of the whole space in scripts/storyblok/space (nothing written in Storyblok)
 *   plan   : what `sync` would send, nothing written
 *   sync   : sends it, once confirmed
 * What is already in the space is never changed nor deleted : only what it lacks is added.
 * Options : --yes (no question), --restore (puts back in the saved space itself what it has lost)
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv, env, exit, stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';

if (existsSync('.env')) process.loadEnvFile('.env');

const [command = 'plan', ...options] = argv.slice(2);
const API = env.STORYBLOK_API ?? 'https://mapi.storyblok.com';
const SPACE = env.STORYBLOK_SPACE_ID;
const TOKEN = env.STORYBLOK_OAUTH_TOKEN;
const COPY = env.STORYBLOK_COPY ?? 'scripts/storyblok/space';
const TEXTS = 'src/assets/locales/local';
const DEFAULT_LANGUAGE = 'fr';
/** (Storyblok takes a few requests a second) */
const APART = env.STORYBLOK_API ? 0 : 300;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const stop = (message) => {
	console.error(`\n✗ ${message}`);
	exit(1);
};

async function api(path, { method = 'GET', body } = {}, tries = 5) {
	await wait(APART);
	const response = await fetch(`${API}/v1/spaces/${SPACE}${path}`, {
		method,
		headers: { Authorization: TOKEN, 'Content-Type': 'application/json' },
		body: body && JSON.stringify(body)
	});
	if (response.status === 429 && tries > 1) {
		await wait(1500);
		return api(path, { method, body }, tries - 1);
	}
	const text = await response.text();
	if (response.status === 401) {
		throw new Error(
			'Storyblok refuse STORYBLOK_OAUTH_TOKEN (401) : crée un « Personal access token » dans ton compte Storyblok, puis remplace-le dans .env'
		);
	}
	if (!response.ok) throw new Error(`${method} ${path} : ${response.status} ${text.slice(0, 300)}`);
	return text ? JSON.parse(text) : {};
}
const post = (path, body) => api(path, { method: 'POST', body });
const put = (path, body) => api(path, { method: 'PUT', body });

/** Every page of a list */
async function all(path, key, perPage) {
	const items = [];
	for (let page = 1; ; page++) {
		const found =
			(await api(`${path}${path.includes('?') ? '&' : '?'}per_page=${perPage}&page=${page}`))[key] ?? [];
		items.push(...found);
		if (found.length < perPage) return items;
	}
}

// The space, as it is

/** A datasource, each entry with its value in every language : { name, value, languages: { en } } */
async function readDatasource(datasource) {
	const path = `/datasource_entries/?datasource_id=${datasource.id}`;
	const entries = (await all(path, 'datasource_entries', 100)).map(({ id, name, value }) => ({
		id,
		name,
		value,
		languages: {}
	}));
	const byName = new Map(entries.map((entry) => [entry.name, entry]));
	for (const { id, entry_value: language } of datasource.dimensions ?? []) {
		for (const { name, dimension_value: value } of await all(
			`${path}&dimension=${id}`,
			'datasource_entries',
			100
		)) {
			if (value) byName.get(name).languages[language] = value;
		}
	}
	return { ...datasource, entries };
}

async function readSpace() {
	const { space } = await api('');
	const { components, component_groups: groups } = await api('/components/');
	const datasources = [];
	for (const datasource of await all('/datasources/', 'datasources', 100)) {
		datasources.push(await readDatasource(datasource));
	}
	return {
		space,
		components,
		groups: groups ?? [],
		datasources,
		stories: await all('/stories/', 'stories', 100)
	};
}

// What it must hold

/** The texts of the code : [{ name, value, languages }] */
function codeTexts() {
	const files = Object.fromEntries(
		readdirSync(TEXTS)
			.filter((file) => file.endsWith('.json'))
			.map((file) => [file.replace('.json', ''), readJson(join(TEXTS, file))])
	);
	const { [DEFAULT_LANGUAGE]: main, ...others } = files;
	return Object.entries(main).map(([name, value]) => ({
		name,
		value,
		languages: Object.fromEntries(
			Object.entries(others).flatMap(([language, texts]) => (texts[name] ? [[language, texts[name]]] : []))
		)
	}));
}

const copyFile = join(COPY, 'space.json');
const readCopy = () => (existsSync(copyFile) ? readJson(copyFile) : null);

/** What the space lacks */
function toPlan(remote, copy) {
	const isElsewhere = !!copy && String(copy.id) !== String(SPACE);
	const saved = copy && (isElsewhere || options.includes('--restore')) ? copy : null;

	// (the texts of the CMS go before those of the code)
	const wanted = new Map((saved?.datasources ?? []).map((datasource) => [datasource.slug, datasource]));
	const texts = codeTexts();
	const translations = wanted.get('translations') ?? { name: 'Translations', slug: 'translations', entries: [] };
	const known = new Set(translations.entries.map(({ name }) => name));
	wanted.set('translations', {
		...translations,
		entries: [...translations.entries, ...texts.filter(({ name }) => !known.has(name))]
	});

	const datasources = [...wanted.values()].map((datasource) => {
		const there = remote.datasources.find(({ slug }) => slug === datasource.slug);
		const byName = new Map((there?.entries ?? []).map((entry) => [entry.name, entry]));
		return {
			datasource,
			there,
			create: datasource.entries.filter(({ name }) => !byName.has(name)),
			// (there, but not in every language)
			complete: datasource.entries.flatMap((entry) => {
				const present = byName.get(entry.name);
				const missing = Object.entries(entry.languages).filter(
					([language]) => present && !present.languages[language]
				);
				return missing.length ? [{ ...present, languages: Object.fromEntries(missing) }] : [];
			})
		};
	});
	const translated = remote.datasources.find(({ slug }) => slug === 'translations')?.entries ?? [];
	const kept = texts.filter(({ name, value }) => {
		const there = translated.find((entry) => entry.name === name);
		return there && there.value !== value;
	});

	const names = new Set(remote.components.map(({ name }) => name));
	const slugs = new Set(remote.stories.map(({ full_slug: slug }) => slug));
	const codes = new Set((remote.space.languages ?? []).map(({ code }) => code));
	return {
		saved,
		datasources,
		kept,
		languages: (saved?.languages ?? []).filter(({ code }) => !codes.has(code)),
		components: (saved?.components ?? []).filter(({ name }) => !names.has(name)),
		stories: (saved?.stories ?? []).filter(({ full_slug: slug }) => !slugs.has(slug))
	};
}

const isEmpty = ({ datasources, languages, components, stories }) =>
	!languages.length &&
	!components.length &&
	!stories.length &&
	datasources.every(({ there, create, complete }) => there && !create.length && !complete.length);

function printPlan(plan, remote) {
	const list = (title, names) => {
		console.log(`\n${title} : ${names.length ? `+${names.length}` : 'à jour'}`);
		for (const name of names) console.log(`  + ${name}`);
	};
	console.log(`\nEspace Storyblok : ${remote.space.name} (${SPACE})`);
	for (const { datasource, create, complete } of plan.datasources) {
		list(`Textes « ${datasource.slug} »`, [
			...create.map(({ name, value }) => `${name} : ${value.length > 60 ? `${value.slice(0, 60)}…` : value}`),
			...complete.map(({ name, languages }) => `${name} (${Object.keys(languages).join(', ')})`)
		]);
	}
	if (plan.saved) {
		console.log(`\nDepuis la copie du ${plan.saved.savedAt.slice(0, 10)} (espace ${plan.saved.id})`);
		list(
			'Langues',
			plan.languages.map(({ code }) => code)
		);
		list(
			'Blocs',
			plan.components.map(({ name }) => name)
		);
		list(
			'Pages et dossiers',
			plan.stories.map(({ full_slug: slug }) => slug)
		);
	}
	if (plan.kept.length) {
		console.log(`\nDifférents du code, gardés tels quels dans Storyblok : ${plan.kept.length}`);
		for (const { name } of plan.kept) console.log(`  = ${name}`);
	}
}

// Sending

async function sendDatasource({ datasource, there, create, complete }) {
	const wanted = [
		...new Set([...create, ...complete].flatMap(({ languages }) => Object.keys(languages))),
		...(datasource.dimensions ?? []).map(({ entry_value: language }) => language)
	];
	let target = there;
	if (!target) {
		const { name, slug } = datasource;
		target = (await post('/datasources/', { datasource: { name, slug } })).datasource;
	}
	const has = new Set((target.dimensions ?? []).map(({ entry_value: language }) => language));
	const missing = [...new Set(wanted)].filter((language) => !has.has(language));
	if (missing.length) {
		const { id, name, slug, dimensions = [] } = target;
		const added = missing.map((language) => ({ name: language, entry_value: language }));
		await put(`/datasources/${id}`, {
			datasource: { id, name, slug, dimensions_attributes: [...dimensions, ...added] }
		});
		target = (await api(`/datasources/${id}`)).datasource;
	}
	const dimensions = new Map(target.dimensions?.map(({ entry_value: language, id }) => [language, id]));

	const translate = async ({ id, name, value, languages }) => {
		for (const [language, text] of Object.entries(languages)) {
			await put(`/datasource_entries/${id}`, {
				datasource_entry: { name, value, dimension_value: text },
				dimension_id: dimensions.get(language)
			});
		}
	};
	for (const { name, value, languages } of create) {
		const { datasource_entry: entry } = await post('/datasource_entries/', {
			datasource_entry: { name, value, datasource_id: target.id }
		});
		await translate({ id: entry.id, name, value, languages });
		console.log(`✓ ${name}`);
	}
	for (const entry of complete) {
		await translate(entry);
		console.log(`✓ ${entry.name}`);
	}
}

/** Parents before their children */
const fromTheRoot = (items) => {
	const ids = new Set(items.map(({ id }) => id));
	const sorted = [];
	const add = (item) => {
		sorted.push(item);
		items.filter(({ parent_id: parent }) => parent === item.id).forEach(add);
	};
	items.filter(({ parent_id: parent }) => !ids.has(parent)).forEach(add);
	return sorted;
};

async function sendComponents(plan, remote) {
	if (!plan.components.length) return;
	const groups = new Map();
	const uuids = new Map();
	for (const { id, uuid, name, parent_id: parent } of fromTheRoot(plan.saved.groups)) {
		const parentId = groups.get(parent) ?? null;
		const there = remote.groups.find((group) => group.name === name && (group.parent_id ?? null) === parentId);
		const group =
			there ??
			(await post('/component_groups/', { component_group: { name, parent_id: parentId } })).component_group;
		groups.set(id, group.id);
		uuids.set(uuid, group.uuid);
	}
	for (const component of renamed(plan.components, uuids)) {
		const kept = [
			'name',
			'display_name',
			'description',
			'schema',
			'preview_field',
			'preview_tmpl',
			'is_root',
			'is_nestable',
			'component_group_uuid',
			'color',
			'icon'
		];
		await post('/components/', { component: Object.fromEntries(kept.map((key) => [key, component[key]])) });
		console.log(`✓ ${component.name}`);
	}
}

/** The same thing, every id of the copy replaced by that of the space it goes to */
const renamed = (value, ids) =>
	JSON.parse(
		JSON.stringify(value).replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => ids.get(id) ?? id)
	);

async function sendStories(plan, remote) {
	if (!plan.stories.length) return;
	const bySlug = new Map(remote.stories.map((story) => [story.full_slug, story]));
	const missing = new Set(plan.stories.map(({ id }) => id));
	const sent = new Map();
	// (all of them first : they are linked to one another by their ids, which are new)
	for (const story of fromTheRoot(plan.saved.stories)) {
		if (!missing.has(story.id)) {
			sent.set(story.id, bySlug.get(story.full_slug));
			continue;
		}
		const { story: created } = await post('/stories/', {
			story: {
				name: story.name,
				slug: story.slug,
				path: story.path,
				is_folder: story.is_folder,
				is_startpage: story.is_startpage,
				default_root: story.default_root,
				parent_id: sent.get(story.parent_id)?.id ?? 0,
				content: story.is_folder ? undefined : { component: story.content.component }
			}
		});
		sent.set(story.id, created);
	}
	const uuids = new Map(plan.saved.stories.map(({ id, uuid }) => [uuid, sent.get(id).uuid]));
	for (const story of plan.stories.filter(({ is_folder: isFolder }) => !isFolder)) {
		await put(`/stories/${sent.get(story.id).id}`, {
			story: {
				name: story.name,
				slug: story.slug,
				path: story.path,
				content: renamed(story.content, uuids),
				translated_slugs_attributes: (story.translated_slugs ?? []).map(({ lang, slug, name }) => ({
					lang,
					slug,
					name
				}))
			},
			...(story.published && { publish: 1 })
		});
		console.log(`✓ ${story.full_slug}`);
	}
	// In the order they had
	const siblings = Map.groupBy(plan.saved.stories, ({ parent_id: parent }) => parent);
	for (const stories of siblings.values()) {
		const ordered = stories.toSorted((one, other) => one.position - other.position);
		for (const [index, story] of ordered.entries()) {
			if (!index || !missing.has(story.id)) continue;
			await api(`/stories/${sent.get(story.id).id}/move?after_id=${sent.get(ordered[index - 1].id).id}`, {
				method: 'PUT'
			});
		}
	}
}

// Commands

async function confirmed() {
	if (options.includes('--yes')) return true;
	if (!stdin.isTTY) return false;
	const questions = createInterface({ input: stdin, output: stdout });
	const answer = await questions.question('\nEnvoyer tout cela dans Storyblok ? (o/N) ');
	questions.close();
	return /^(o|oui|y|yes)$/i.test(answer.trim());
}

async function save() {
	const remote = await readSpace();
	const stories = [];
	for (const { id } of remote.stories) stories.push((await api(`/stories/${id}`)).story);
	mkdirSync(COPY, { recursive: true });
	const { name, languages } = remote.space;
	const { components, groups, datasources } = remote;
	const copy = {
		id: SPACE,
		name,
		savedAt: new Date().toISOString(),
		languages,
		groups,
		components,
		datasources,
		stories
	};
	writeFileSync(copyFile, `${JSON.stringify(copy, null, '\t')}\n`);
	console.log(
		`✓ ${copyFile} : ${components.length} blocs, ${stories.length} pages et dossiers, ${datasources.reduce((sum, { entries }) => sum + entries.length, 0)} textes`
	);
}

function doctor() {
	const texts = codeTexts();
	const languages = readdirSync(TEXTS)
		.map((file) => file.replace('.json', ''))
		.filter((language) => language !== DEFAULT_LANGUAGE);
	const untranslated = texts.flatMap(({ name, languages: said }) =>
		languages.filter((language) => !said[language]).map((language) => `${name} (${language})`)
	);
	const copy = readCopy();
	console.log(`Textes du code : ${texts.length}, en ${[DEFAULT_LANGUAGE, ...languages].join(', ')}`);
	for (const name of untranslated) console.log(`  ⚠ pas traduit : ${name}`);
	console.log(
		copy ? `Copie de l’espace : ${copy.savedAt.slice(0, 10)}` : 'Copie de l’espace : aucune (npm run sb:save)'
	);
	if (untranslated.length) process.exitCode = 1;
}

async function run() {
	if (command === 'doctor') return doctor();
	if (!['save', 'plan', 'sync'].includes(command)) stop(`Commande inconnue : ${command}`);
	if (!SPACE || !TOKEN) stop('STORYBLOK_SPACE_ID et STORYBLOK_OAUTH_TOKEN sont nécessaires, dans .env');
	if (command === 'save') return save();

	const remote = await readSpace();
	const plan = toPlan(remote, readCopy());
	printPlan(plan, remote);
	if (isEmpty(plan)) return console.log('\n✓ Rien à envoyer');
	if (command === 'plan') return console.log('\nRien n’a été envoyé (npm run sb:sync pour le faire)');
	if (!(await confirmed())) return console.log('\nAnnulé : rien n’a été envoyé');

	console.log('');
	if (plan.languages.length) {
		await put('', { space: { languages: [...(remote.space.languages ?? []), ...plan.languages] } });
	}
	await sendComponents(plan, remote);
	for (const datasource of plan.datasources) await sendDatasource(datasource);
	await sendStories(plan, remote);
	console.log('\n✓ Tout est dans Storyblok');
}

run().catch((error) => stop(error.message));
