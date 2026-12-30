/**
 * Builds the site for its real address, whatever `.env` says (`npm run build:site`).
 * The address is given from here : `SITE_URL=… astro build` in package.json is not understood by Windows.
 */
import { spawnSync } from 'node:child_process';

const { status, error } = spawnSync(
	process.execPath,
	['node_modules/astro/bin/astro.mjs', 'build', ...process.argv.slice(2)],
	{
		stdio: 'inherit',
		env: { ...process.env, SITE_URL: 'https://www.teogravel.com/' }
	}
);
if (error) console.error('[build-site]', error.message);
process.exit(status ?? 1);
