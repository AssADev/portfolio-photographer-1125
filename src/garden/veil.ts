/**
 * The lawn under a project's page, as through a lens : soft in a band behind its line of pictures, sharp above and
 * below it. The page sets it (`ProjectStage`), the garden draws it in its own depth of field : a blur of the page over
 * the moving lawn (`backdrop-filter`) cost an iPhone more than the whole lawn, every frame.
 */
export const lawnVeil = {
	/** 0 none, 1 all of it */
	amount: 0,
	/** The band (CSS px from the top of the screen) : soft from `top` − 170 to `top` − 20, then from `bottom` − 20 to `bottom` + 150 */
	top: 0,
	bottom: 0
};
