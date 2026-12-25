import type { AstroIntegration } from 'astro';
import { existsSync, readdirSync, renameSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Puts each language's own "not found" page where a static host looks for it : `/en/404.html`, beside `/404.html`, where
 * the build writes it as a page like any other (`/en/404/index.html`).
 */
export default () =>
	({
		name: 'localized-not-found',
		hooks: {
			'astro:build:done': ({ dir }) => {
				const root = fileURLToPath(dir);

				for (const { name } of readdirSync(root, { withFileTypes: true }).filter((entry) =>
					entry.isDirectory()
				)) {
					const folder = join(root, name, '404');
					if (!existsSync(join(folder, 'index.html'))) continue;

					renameSync(join(folder, 'index.html'), `${folder}.html`);
					rmdirSync(folder);
				}
			}
		}
	}) satisfies AstroIntegration;
