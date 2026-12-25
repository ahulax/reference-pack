/**
 * Puts sources into parts, in order, so that each part stays under a file size. A source is never cut in two:
 * one that is larger than the limit gets a part of its own.
 */
export function planParts(sizes: number[], limit: number): number[][] {
	const parts: number[][] = [];
	let used = 0;
	sizes.forEach((size, index) => {
		const current = parts.at(-1);
		if (current && used + size <= limit) {
			current.push(index);
			used += size;
		} else {
			parts.push([index]);
			used = size;
		}
	});
	return parts;
}
