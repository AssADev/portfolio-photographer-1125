/**
 * What a page writes on the first screen's lawn, drawn by the garden itself : over the blades, under the leaves and the
 * flowers that fall or grow on it (`LinksName`). A canvas laid over the whole first screen, as it shows at rest ;
 * `version` raised each time it is drawn anew. No canvas, nothing written
 */
export const lawnWriting = {
	canvas: null as HTMLCanvasElement | null,
	version: 0,
	/** Where its words lie on it : left, top, width, height (shares of it) */
	words: [] as [number, number, number, number][]
};
