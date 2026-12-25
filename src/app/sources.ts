import { fileName } from '../core/names';
import { readDocument } from '../core/docx-read';
import type { SortOrder } from '../core/order';
import { countMismatches, groupSources, numberByBibliography, sortSources } from '../core/order';
import type { CslItem, DocumentReading, Source } from '../core/types';
import { UserError } from '../core/types';

/** What the user starts from. */
export type Origin = { kind: 'none' } | { kind: 'document'; path: string } | { kind: 'collection'; id: number } | { kind: 'items'; ids: number[] };

export interface Loaded {
	name: string;
	sources: Source[];
	notices: string[];
}

interface Found {
	number: number;
	data: CslItem;
	item: ZoteroItem | null;
}

/** Finds the Zotero item behind the addresses in a citation, also after items were merged. */
async function findItem(zotero: ZoteroApi, uris: string[]): Promise<ZoteroItem | null> {
	for (const uri of uris) {
		try {
			const item = await zotero.URI.getURIItem(uri);
			if (item && !item.deleted) return item;
		} catch {
			// The address belongs to a library that is not on this computer.
		}
		const merged = await zotero.Relations.getByPredicateAndObject('item', zotero.Relations.replacedItemPredicate, uri);
		if (merged[0] && !merged[0].deleted) return merged[0];
	}
	return null;
}

/** Asks the citation style of the document for the order of its bibliography. */
function bibliographyOrder(style: ZoteroStyle, locale: string, cited: string[], uncited: string[], dataOf: (id: string) => CslItem): string[][] {
	if (!style.hasBibliography) return [];
	const engine = style.getCiteProc(locale || 'en-US', 'text');
	engine.sys.retrieveItem = (id) => ({ ...dataOf(String(id)), id: String(id) });
	engine.updateItems(cited);
	engine.updateUncitedItems(uncited);
	const bibliography = engine.makeBibliography();
	return bibliography ? bibliography[0].entry_ids.map((ids) => ids.map(String)) : [];
}

async function fromReading(zotero: ZoteroApi, reading: DocumentReading): Promise<{ found: Found[]; notices: string[] }> {
	const notices: string[] = [];
	const items = new Map<string, ZoteroItem | null>();
	const keyOf = (uris: string[]): string => uris.join(' ');
	for (const uris of [...reading.citations.flatMap((citation) => citation.items.map((item) => item.uris)), ...reading.uncited]) {
		if (!items.has(keyOf(uris))) items.set(keyOf(uris), await findItem(zotero, uris));
	}
	const itemOf = (uris: string[]): ZoteroItem | null => items.get(keyOf(uris)) ?? null;
	const { entries, citations } = groupSources(reading.citations, reading.uncited, (uris) => itemOf(uris)?.id.toString() ?? null);
	const linked = entries.map((entry) => entry.uris.map((uri) => itemOf([uri])).find(Boolean) ?? itemOf(entry.uris) ?? null);
	for (const [i, entry] of entries.entries()) {
		linked[i] ??= await findItem(zotero, entry.uris);
		const item = linked[i];
		entry.data ??= item ? (zotero.Utilities.Item.itemToCSLJSON(item) as CslItem) : { title: 'Unknown source' };
	}
	const dataOf = (id: string): CslItem => entries[Number(id)]?.data ?? {};

	const citedIds = [...new Set(citations.flat())];
	const ids = entries.map((entry) => entry.id);
	let order: string[][] = [];
	await zotero.Styles.init();
	const style = reading.styleId ? zotero.Styles.get(reading.styleId) : false;
	if (style) {
		try {
			order = bibliographyOrder(style, reading.locale, citedIds, ids.filter((id) => !citedIds.includes(id)), dataOf);
		} catch (error) {
			zotero.logError(error);
			notices.push('The citation style of this document could not be used. Sources are numbered by first citation.');
		}
	} else {
		notices.push('The citation style of this document is not installed in Zotero. Sources are numbered by first citation. If your bibliography has a different order, install the style and choose the document again.');
	}
	const numbers = numberByBibliography(ids, order);
	const wrong = countMismatches(reading.citations, citations, numbers);
	if (wrong) notices.push(`${wrong} ${wrong === 1 ? 'citation shows' : 'citations show'} other numbers in the document. Press Refresh in the Zotero tab in Word, save, and choose the document again.`);
	const found = entries.map((entry, i) => ({ number: numbers.get(entry.id) ?? 0, data: dataOf(entry.id), item: linked[i] ?? null }));
	return { found: found.sort((a, b) => a.number - b.number), notices };
}

async function withFiles(found: Found[], allFiles: boolean): Promise<Source[]> {
	const highest = Math.max(0, ...found.map(({ number }) => number));
	const sources: Source[] = [];
	const used = new Map<number, number>();
	for (const { number, data, item } of found) {
		const source: Source = { number, data, files: [], problem: '' };
		sources.push(source);
		if (!item) {
			source.problem = 'Not in your Zotero library';
			continue;
		}
		const attachments = (await item.getBestAttachments()).filter((attachment) => attachment.isPDFAttachment());
		if (!attachments.length) source.problem = 'No PDF in Zotero';
		let absent = 0;
		for (const attachment of attachments) {
			if (!allFiles && source.files.length) break;
			const path = await attachment.getFilePathAsync();
			const size = path ? ((await IOUtils.stat(path)).size ?? 0) : 0;
			if (!path) {
				absent++;
				continue;
			}
			// Some styles give two sources one number, for example 3a and 3b.
			const copy = (used.get(number) ?? 0) + 1;
			used.set(number, copy);
			source.files.push({ path, size, name: fileName(number, highest, data, copy) });
		}
		if (absent && (allFiles || !source.files.length)) source.problem = 'The PDF is not on this computer. Open it in Zotero once to download it';
	}
	return sources;
}

/** Reads the sources and finds their PDFs. Changes nothing in Zotero. */
export async function loadSources(zotero: ZoteroApi, origin: Origin, sort: SortOrder, allFiles: boolean): Promise<Loaded> {
	if (origin.kind === 'none') return { name: '', sources: [], notices: [] };
	if (origin.kind === 'document') {
		let bytes: Uint8Array;
		try {
			bytes = await IOUtils.read(origin.path);
		} catch {
			throw new UserError('This file cannot be opened. Close it in Word and try again.');
		}
		const { found, notices } = await fromReading(zotero, readDocument(bytes));
		return { name: PathUtils.filename(origin.path).replace(/\.docx$/i, ''), sources: await withFiles(found, allFiles), notices };
	}

	let name = 'Selected items';
	let items: ZoteroItem[];
	const notices: string[] = [];
	if (origin.kind === 'collection') {
		const collection = await zotero.Collections.getAsync(origin.id);
		if (!collection) throw new UserError('This collection no longer exists.');
		name = collection.name;
		const collections = [collection];
		// The same rule as the Zotero window: subcollections count when they are shown there.
		if (zotero.Prefs.get('recursiveCollections')) {
			for (const { id } of collection.getDescendents(false, 'collection', false)) {
				const child = await zotero.Collections.getAsync(id);
				if (child) collections.push(child);
			}
		}
		items = [...new Set(collections.flatMap((entry) => entry.getChildItems(false, false)))];
	} else {
		items = await zotero.Items.getAsync(origin.ids);
	}
	const regular = items.filter((item) => item.isRegularItem());
	if (items.length > regular.length) notices.push('Notes and files without a parent item were skipped.');
	if (!regular.length) throw new UserError('There are no sources here.');
	await zotero.Items.loadDataTypes(regular);
	const pairs = regular.map((item) => ({ item, data: zotero.Utilities.Item.itemToCSLJSON(item) as CslItem }));
	const found = sortSources(pairs, sort, ({ data }) => data).map(({ item, data }, i) => ({ number: i + 1, data, item }));
	return { name, sources: await withFiles(found, allFiles), notices };
}
