import { authorSortKey, titleOf, yearOf } from './describe';
import { t } from './i18n';
import type { Citation, CitedItem, CslItem } from './types';

/** A cited source before it has a number. "id" is its place in the list as text, as the citation engine wants it. */
export interface Entry {
	id: string;
	uris: string[];
	data: CslItem | null;
}

export interface Grouped {
	entries: Entry[];
	/** For each citation, the ids of its entries. */
	citations: string[][];
}

/**
 * Turns citations into a list of different sources, in the order of their first citation.
 * The same source can have several addresses, for example before and after the first sync.
 * "sameAs" gives the Zotero item behind the addresses, so that merged items count once.
 */
export function groupSources(citations: Citation[], uncited: string[][], sameAs: (uris: string[]) => string | null): Grouped {
	const entries: Entry[] = [];
	const byKey = new Map<string, Entry>();
	const add = (item: CitedItem): string => {
		const known = sameAs(item.uris);
		const keys = [...item.uris];
		if (known) keys.push(`item ${known}`);
		if (!keys.length) keys.push(`data ${JSON.stringify(item.data)}`);
		let entry = keys.map((key) => byKey.get(key)).find((found) => found !== undefined);
		if (!entry) {
			entry = { id: String(entries.length), uris: [], data: null };
			entries.push(entry);
		}
		entry.data ??= item.data;
		entry.uris = [...new Set([...entry.uris, ...item.uris])];
		for (const key of keys) byKey.set(key, entry);
		return entry.id;
	};
	const lists = citations.map((citation) => citation.items.map(add));
	for (const uris of uncited) add({ uris, data: null });
	return { entries, citations: lists };
}

/** Numbers from the bibliography of the citation style. Sources it does not list come after, in the order given. */
export function numberByBibliography(ids: string[], bibliography: string[][]): Map<string, number> {
	const numbers = new Map<string, number>();
	bibliography.forEach((group, index) => {
		for (const id of group) if (ids.includes(id) && !numbers.has(id)) numbers.set(id, index + 1);
	});
	let next = bibliography.length + 1;
	for (const id of ids) if (!numbers.has(id)) numbers.set(id, next++);
	return numbers;
}

/** Reads "[1, 3-5]" as 1, 3, 4, 5. Gives null for anything that is not a list of reference numbers. */
export function printedNumbers(text: string): number[] | null {
	// Chinese documents can have full-width brackets, commas and digits.
	const inner = text
		.normalize('NFKC')
		.replace(/[\p{Pd}~]/gu, '-')
		.trim()
		.replace(/^[[(]\s*/, '')
		.replace(/\s*[\])]\.?$/, '');
	if (!/^\d{1,3}(\s*[,;、-]\s*\d{1,3})*$/.test(inner)) return null;
	const numbers: number[] = [];
	for (const piece of inner.split(/[,;、]/)) {
		const [from, to] = piece.split('-').map(Number);
		if (from === undefined) continue;
		for (let n = from; n <= (to ?? from); n++) numbers.push(n);
	}
	return numbers;
}

/** Counts citations whose printed numbers differ from ours. That happens when the document was not refreshed. */
export function countMismatches(citations: Citation[], ids: string[][], numbers: Map<string, number>): number {
	let wrong = 0;
	citations.forEach((citation, index) => {
		const printed = printedNumbers(citation.printed);
		if (!printed) return;
		const ours = new Set((ids[index] ?? []).map((id) => numbers.get(id)));
		if (printed.length !== ours.size || printed.some((n) => !ours.has(n))) wrong++;
	});
	return wrong;
}

export type SortOrder = 'author' | 'year' | 'title';

/** Order for a collection, where there is no document to follow. Empty values go last. */
export function sortSources<T>(sources: T[], order: SortOrder, dataOf: (source: T) => CslItem): T[] {
	const collator = new Intl.Collator(t.collation, { sensitivity: 'base', numeric: true });
	const keys = (data: CslItem): string[] => {
		const author = authorSortKey(data);
		const year = yearOf(data);
		const title = titleOf(data);
		if (order === 'year') return [year, author, title];
		if (order === 'title') return [title, author, year];
		return [author, year, title];
	};
	return sources
		.map((source) => ({ source, key: keys(dataOf(source)) }))
		.sort((a, b) => {
			for (let i = 0; i < a.key.length; i++) {
				const left = a.key[i] ?? '';
				const right = b.key[i] ?? '';
				if (left === right) continue;
				if (!left || !right) return left ? -1 : 1;
				const result = collator.compare(left, right);
				if (result) return result;
			}
			return 0;
		})
		.map(({ source }) => source);
}
