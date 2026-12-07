/**
 * Runs a command with the Storyblok space of `.env` : every `{space}` in its arguments becomes STORYBLOK_SPACE_ID,
 * and the other variables of `.env` reach it too (e.g. `node tools/with-space.mjs storyblok components pull --space {space}`).
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');

const space = process.env.STORYBLOK_SPACE_ID;
if (!space) {
	console.error('[with-space] STORYBLOK_SPACE_ID is missing (in .env or the environment)');
	process.exit(1);
}

const [command, ...args] = process.argv.slice(2).map((value) => value.replaceAll('{space}', space));
if (!command) {
	console.error('[with-space] Nothing to run');
	process.exit(1);
}

// (through a shell on Windows : the binaries of node_modules/.bin are .cmd files there ; its arguments quoted)
const shell = process.platform === 'win32';
const quoted = shell ? args.map((value) => (/[\s"]/.test(value) ? `"${value.replaceAll('"', '\\"')}"` : value)) : args;
const { status, error } = spawnSync(command, quoted, { stdio: 'inherit', shell });
if (error) console.error('[with-space]', error.message);
process.exit(status ?? 1);
