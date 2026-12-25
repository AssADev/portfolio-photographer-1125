/**
 * What the build wrote (`npm run build:site`), served on this computer as a static host serves it : the files of `dist`
 * (brotli), an address without its last slash, `_redirects` and `_headers` followed, each language's own "not found" page.
 *
 *   npm run preview                  http://localhost:4322
 *   npm run preview -- 4400          another port
 */
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const port = Number(process.argv[2] || 4322);
if (!existsSync(join(dist, 'index.html'))) throw new Error('Nothing built yet : `npm run build:site` first');

const lines = async (name) =>
	(await readFile(join(dist, name), 'utf8')).split('\n').filter((line) => line.trim() && !line.startsWith('#'));

/** `/fr/*` and the like, as an expression : what the star stands for is its first group */
const matcher = (path) => new RegExp(`^${path.replace(/[.?+^$()[\]{}|]/g, '\\$&').replace('*', '(.*)')}$`);

const redirects = (await lines('_redirects')).map((line) => {
	const [from, to, status] = line.trim().split(/\s+/);
	return { from: matcher(from), to, status: Number(status ?? 302) };
});

const rules = [];
for (const line of await lines('_headers')) {
	if (/^\S/.test(line)) rules.push({ path: line.startsWith('/') ? matcher(line.trim()) : null, headers: [] });
	else rules.at(-1).headers.push(line.trim().split(/:\s*(.*)/s, 2));
}
const headersOf = (pathname) =>
	Object.fromEntries(rules.filter(({ path }) => path?.test(pathname)).flatMap(({ headers }) => headers));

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

/** A file of `dist`, or null */
const fileAt = async (pathname) => {
	const path = normalize(join(dist, pathname));
	if (!path.startsWith(dist)) return null;
	const info = await stat(path).catch(() => null);
	return info?.isFile() ? path : null;
};

/** The nearest "not found" page, from the folder asked up to the root */
const notFoundFor = async (pathname) => {
	for (let folder = pathname; folder; folder = folder.slice(0, folder.lastIndexOf('/'))) {
		const path = await fileAt(`${folder}/404.html`);
		if (path) return path;
	}
	return fileAt('/404.html');
};

createServer(async (request, response) => {
	const { pathname: asked, search } = new URL(request.url, `http://localhost:${port}`);
	const leadTo = (location, status) => {
		response.writeHead(status, { location });
		response.end();
	};
	try {
		const pathname = decodeURIComponent(asked);
		for (const { from, to, status } of redirects) {
			const match = pathname.match(from);
			if (match) return leadTo(to.replace(':splat', match[1] ?? '') + search, status);
		}
		if (pathname !== '/' && pathname.endsWith('/')) return leadTo(asked.replace(/\/+$/, '') + search, 307);

		const page =
			(await fileAt(pathname)) ?? (await fileAt(`${pathname}/index.html`)) ?? (await fileAt(`${pathname}.html`));
		const path = page ?? (await notFoundFor(pathname));
		const type = TYPES[extname(path).toLowerCase()] || 'application/octet-stream';
		const headers = { 'content-type': type, 'cache-control': 'public, max-age=0, must-revalidate' };
		for (const [name, value] of Object.entries(headersOf(pathname))) headers[name.toLowerCase()] = value;
		let body = await readFile(path);
		if (COMPRESSIBLE.test(type) && wantsBrotli(request)) {
			if (!compressed.has(path)) compressed.set(path, brotliCompressSync(body));
			body = compressed.get(path);
			headers['content-encoding'] = 'br';
		}
		response.writeHead(page ? 200 : 404, headers);
		response.end(body);
	} catch (error) {
		console.error(`[preview] ${asked}`, error);
		response.writeHead(500);
		response.end(String(error));
	}
}).listen(port, () => console.log(`Version de production : http://localhost:${port}`));
