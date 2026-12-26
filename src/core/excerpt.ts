const BEFORE = 80;
const AFTER = 100;

/** The words around a place in a text, on one line. */
export function excerpt(text: string, at: number): string {
	let start = Math.max(0, at - BEFORE);
	let end = Math.min(text.length, at + AFTER);
	// Chinese has no spaces, so a cut in the middle of a word is only avoided when a space is near.
	const space = text.slice(start, at).search(/\s/);
	if (start > 0 && space >= 0 && space < 20) start += space;
	const last = text.slice(at, end).search(/\s\S*$/);
	if (end < text.length && last > AFTER - 20) end = at + last;
	const cut = text.slice(start, end).replace(/\s+/g, ' ').trim();
	return cut && `${start > 0 ? '... ' : ''}${cut}${end < text.length ? ' ...' : ''}`;
}
