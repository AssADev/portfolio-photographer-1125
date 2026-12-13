import { barePath } from '#utils/homePath.ts';

import { $garden } from '#stores/garden.ts';

const folder = (path: string) => path.slice(0, path.lastIndexOf('/'));

/**
 * From a project, veiled over the lawn, to a page that is neither the home nor another project (the biography, a
 * service) : its page goes by itself, then the lawn, as from the home. No panels then (`Interloader`), its pictures
 * go first (`ProjectStage`), the lawn after them (`Garden`)
 */
export const leavesProjectLawn = (from: URL, to: URL) => {
	const { backdrop, status } = $garden.get();
	if (!backdrop || status !== 'ready') return false;
	const there = barePath(to);
	return there !== '' && folder(there) !== folder(barePath(from));
};
