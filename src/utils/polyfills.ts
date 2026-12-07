// Safe array.at() function that uses native implementation or fallback :
export function arrayAt<T>(array: T[], index: number): T | undefined {
	if (typeof Array.prototype.at === 'function') {
		return array.at(index);
	} else {
		// Fallback implementation :
		const len = array.length;
		const relativeIndex = index < 0 ? len + index : index;

		// Return undefined if index is out of bounds :
		if (relativeIndex < 0 || relativeIndex >= len) {
			return undefined;
		}

		return array[relativeIndex];
	}
}

