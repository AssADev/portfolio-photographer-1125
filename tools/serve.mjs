/**
 * The production build (`npm run build`), served on this computer as Vercel serves it : `dist/client` as files (brotli,
 * the hashed ones kept a year), the rest rendered by the server's entry. Vercel's adapter has no `astro preview`.
 *
 *   npm run preview                  http://localhost:4322
 *   npm run preview -- 4400          another port
 *
 * (On Windows, `astro build` ends on an error from Vercel's adapter, which links its function's packages and needs the
 * developer mode for it : `dist` is whole by then.)
 */
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brotliCompressSync } from 'node:zlib';

import { freshen, keepStoryblok } from './storyblokLocalCache.mjs';

// TEMPORARY, to take out for the final release :
keepStoryblok();

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.argv[2] || 4322);
const client = join(root, 'dist', 'client');
// (the adapter moves the server's entry into its function as it ends, under one path or another)
const entries = [
	'dist/server/entry.mjs',
	'.vercel/output/functions/_render.func/dist/server/entry.mjs',
	'.vercel/output/functions/_render.func/entry.mjs'
];
const built = entries.map((path) => join(root, path)).find((path) => existsSync(path));
if (!built) throw new Error('Nothing built yet : `npm run build` first');
const { default: entry } = await import(pathToFileURL(built).href);

const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript',
	'.mjs': 'text/javascript',
	'.css': 'text/css',
	'.json': 'application/json',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.webp': 'image/webp',
	'.avif': 'image/avif',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.woff': 'font/woff',
	'.txt': 'text/plain',
	'.xml': 'application/xml',
	'.webmanifest': 'application/manifest+json',
	'.mp4': 'video/mp4'
};
const COMPRESSIBLE = /^(text\/|application\/(json|xml|manifest)|image\/svg)/;
const compressed = new Map();
const wantsBrotli = (request) => /\bbr\b/.test(request.headers['accept-encoding'] || '');

/** A file of `dist/client`, or null */
const fileFor = async (pathname) => {
	const path = normalize(join(client, decodeURIComponent(pathname)));
	if (!path.startsWith(client)) return null;
	const info = await stat(path).catch(() => null);
	return info?.isFile() ? path : null;
};

createServer(async (request, response) => {
	const url = new URL(request.url, `http://localhost:${port}`);
	freshen(request);
	try {
		const path = await fileFor(url.pathname);
		if (path) {
			const type = TYPES[extname(path).toLowerCase()] || 'application/octet-stream';
			const headers = { 'content-type': type };
			if (url.pathname.startsWith('/_astro/')) headers['cache-control'] = 'public, max-age=31536000, immutable';
			let body = await readFile(path);
			if (COMPRESSIBLE.test(type) && wantsBrotli(request)) {
				if (!compressed.has(path)) compressed.set(path, brotliCompressSync(body));
				body = compressed.get(path);
				headers['content-encoding'] = 'br';
			}
			response.writeHead(200, headers);
			return response.end(body);
		}
		const chunks = [];
		for await (const chunk of request) chunks.push(chunk);
		const rendered = await entry.fetch(
			new Request(url, {
				method: request.method,
				headers: Object.entries(request.headers).flatMap(([key, value]) =>
					Array.isArray(value) ? value.map((each) => [key, each]) : [[key, value]]
				),
				...(chunks.length ? { body: Buffer.concat(chunks), duplex: 'half' } : {})
			})
		);
		const headers = Object.fromEntries(rendered.headers);
		const cookies = rendered.headers.getSetCookie();
		if (cookies.length) headers['set-cookie'] = cookies;
		let body = Buffer.from(await rendered.arrayBuffer());
		if (COMPRESSIBLE.test(headers['content-type'] || '') && wantsBrotli(request)) {
			body = brotliCompressSync(body);
			headers['content-encoding'] = 'br';
			delete headers['content-length'];
		}
		response.writeHead(rendered.status, headers);
		response.end(body);
	} catch (error) {
		console.error(`[preview] ${url.pathname}`, error);
		response.writeHead(500);
		response.end(String(error));
	}
}).listen(port, () => console.log(`Version de production : http://localhost:${port}`));
