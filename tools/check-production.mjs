/**
 * Before the real site is replaced (`npm run deploy:prod`) : only from `env/production`, everything committed and pushed,
 * so what is online is always what that branch holds on GitHub.
 */
import { execFileSync } from 'node:child_process';

const BRANCH = 'env/production';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const refuse = (why) => {
	console.error(`[deploy:prod] Nothing sent : ${why}`);
	process.exit(1);
};

const branch = git('branch', '--show-current');
if (branch !== BRANCH) refuse(`on "${branch}", the production only leaves from "${BRANCH}".`);
if (git('status', '--porcelain')) refuse('some changes are not committed.');
git('fetch', '--quiet', 'origin', BRANCH);
if (git('rev-parse', 'HEAD') !== git('rev-parse', `origin/${BRANCH}`)) refuse(`"${BRANCH}" differs from GitHub.`);
