/** Which of the things laid along a path (`along` : how far, in order) lies nearest to `position` */
export const nearestOf = (places: readonly { along: number }[], position: number) => {
	let best = 0;
	for (let i = 1; i < places.length; i++) {
		if (Math.abs(places[i].along - position) < Math.abs(places[best].along - position)) best = i;
	}
	return best;
};
