/** A click that simply follows its link here : not one already answered, nor one meant for another tab or window */
export const isPlainClick = (event: MouseEvent) =>
	!event.defaultPrevented &&
	event.button === 0 &&
	!event.metaKey &&
	!event.ctrlKey &&
	!event.shiftKey &&
	!event.altKey;
