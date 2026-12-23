/**
 * TEMPORARY, to take out for the final release (this file, its plugin in `astro.config.mjs`, its lines in
 * `tools/serve.mjs`).
 *
 * On this computer only : Storyblok's answers are kept ten minutes, in `node_modules/.cache/storyblok`. The pages are
 * drafts here, which its client never caches : each visit asked for everything again, out of the 100,000 requests a
 * month. Never part of the site : neither `src` nor `astro build` reads it.
 *
 * Fresh content at once : Ctrl + Shift + R, or the Visual Editor, which always gets it.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const KEPT = 10 * 60 * 1000;
const folder = fileURLToPath(new URL('../node_modules/.cache/storyblok', import.meta.url));
// (one for all : the dev server reads this file again each time its config changes)
const state = (globalThis.__storyblokLocalCache ??= { fetch: null, since: 0, pending: new Map() });

/** The address asked for, if it is one of its contents ; neither its token nor its cache version in it */
const contentOf = (input, init) => {
	if ((init?.method ?? input?.method ?? 'GET').toUpperCase() !== 'GET') return null;
	const url = new URL(input instanceof Request ? input.url : String(input));
	if (!/^api(-\w+)?\.storyblok\.com$/.test(url.hostname) || !url.pathname.startsWith('/v2/cdn/')) return null;
	for (const name of ['token', 'cv']) url.searchParams.delete(name);
	url.searchParams.sort();
	return url.href;
};

const answer = ({ status, headers, body }) => new Response(body, { status, headers });

const ask = async (file, args) => {
	const kept = await readFile(file, 'utf8')
		.then(JSON.parse)
		.catch(() => null);
	if (kept && kept.at > state.since && Date.now() - kept.at < KEPT) return kept;
	try {
		const at = Date.now();
		const response = await state.fetch(...args);
		const body = await response.text();
		const headers = [...response.headers].filter(
			([name]) => !/^(content-(encoding|length)|transfer-encoding)$/.test(name)
		);
		const given = { at, status: response.status, headers, body };
		if (response.ok || response.status === 404) {
			await mkdir(folder, { recursive: true });
			await writeFile(file, JSON.stringify(given));
			return given;
		}
		// (refused, the month's requests spent : the last answer, however old)
		return kept ?? given;
	} catch (error) {
		if (kept) return kept;
		throw error;
	}
};

export const keepStoryblok = () => {
	if (state.fetch) return;
	state.fetch = globalThis.fetch;
	globalThis.fetch = async (...args) => {
		const content = contentOf(...args);
		if (!content) return state.fetch(...args);
		const file = join(folder, `${createHash('sha256').update(content).digest('hex').slice(0, 32)}.json`);
		// (asked twice at the same time : once)
		if (!state.pending.has(file))
			state.pending.set(
				file,
				ask(file, args).finally(() => state.pending.delete(file))
			);
		return answer(await state.pending.get(file));
	};
};

/** A page asked for afresh (a hard reload, the Visual Editor) : nothing kept until now is good for it */
export const freshen = ({ url, headers }) => {
	const page = ['document', 'iframe'].includes(headers['sec-fetch-dest']);
	if (page && (/[?&]_storyblok/.test(url) || headers['cache-control'] === 'no-cache')) state.since = Date.now();
};
