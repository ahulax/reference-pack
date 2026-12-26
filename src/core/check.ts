import { describe, familyName, firstAuthor, people, titleOf, yearOf } from './describe';
import { excerpt } from './excerpt';
import { t } from './i18n';
import { typedCitations } from './typed';
import type { CslItem, DocumentReading } from './types';

/** In the order in which problems are listed. */
export const CHECKS = ['retracted', 'bibliography', 'missing', 'duplicate', 'changed', 'data', 'doi', 'typed'] as const;
export type Check = (typeof CHECKS)[number];

export interface CheckedSource {
	number: number;
	/** The data in Zotero now, or the data in the Word file when the source is not in Zotero. */
	data: CslItem;
	/** The copies of the data in the Word file, one for each citation. */
	stored: CslItem[];
	inLibrary: boolean;
	retracted: boolean;
	/** The text around each citation. */
	places: string[];
}

export interface Problem {
	check: Check;
	/** The sources with this problem, or the text that looks like a citation. */
	sources: string[];
	text: string;
	advice: string;
	places: string[];
}

export interface CheckResult {
	/** How many problems each check found. A check that could not run is not here. */
	counts: Map<Check, number>;
	problems: Problem[];
	sources: number;
}

/** Zotero also reads fields from lines such as "Publisher: Example Press" in Extra, which is "note" here. */
function field(data: CslItem, name: string): string {
	const value = data[name];
	if (typeof value === 'number') return String(value);
	if (typeof value === 'string' && value.trim()) return value.trim();
	const note = typeof data.note === 'string' ? data.note : '';
	return new RegExp(`^[ \\t{:]*${name}[ \\t]*:[ \\t]*([^\\n}]+)`, 'im').exec(note)?.[1]?.trim() ?? '';
}

const NAMES = ['author', 'editor', 'translator', 'collection-editor', 'container-author', 'director', 'composer', 'editorial-director'];
/** Types where a reader expects an author or a year. Web pages, newspapers and reports often have none. */
const NEEDS_AUTHOR = new Set(['article-journal', 'article', 'book', 'chapter', 'paper-conference', 'thesis']);
const NEEDS_YEAR = new Set([...NEEDS_AUTHOR, 'article-magazine', 'article-newspaper', 'report', 'patent', 'standard']);
const NEEDS_NO_TITLE = new Set(['interview', 'personal_communication']);

function missingData(data: CslItem): string[] {
	const type = data.type ?? '';
	const missing: string[] = [];
	const names = NAMES.some((name) => (Array.isArray(data[name]) && data[name].length > 0) || field(data, name));
	const issued = data.issued && Object.values(data.issued).some((value) => (Array.isArray(value) ? value.flat().length > 0 : !!value));
	if (!NEEDS_NO_TITLE.has(type) && !titleOf(data) && !field(data, 'title')) missing.push(t.check.noTitle);
	if (NEEDS_AUTHOR.has(type) && !names) missing.push(t.check.noAuthor);
	if (NEEDS_YEAR.has(type) && !issued && !field(data, 'issued')) missing.push(t.check.noYear);
	if (type === 'article-journal' && !field(data, 'container-title')) missing.push(t.check.noJournal);
	if (type === 'book' && !field(data, 'publisher')) missing.push(t.check.noPublisher);
	return missing;
}

/** A DOI, a short DOI such as 10/abc123, or a link to one, which Zotero prints correctly. */
const DOI = /^(?:https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}(?:\.\d+)*\/\S+|10\/[a-z0-9]+)$/i;

const words = (text: string): string[] => text.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const titleKey = (data: CslItem): string => words(titleOf(data)).join(' ');

/** Parts of a name can move between fields when Zotero changes, so only the words count. */
const nameKeys = (data: CslItem): string => JSON.stringify(people(data).map((name) => words(Object.values(name).filter((value) => typeof value === 'string').join(' ')).sort()));

/** False when both have a value and the first numbers in them differ, such as volume 1 and volume 2. */
function agree(a: CslItem, b: CslItem, name: string): boolean {
	const [x, y] = [a, b].map((data) => /\d+/.exec(field(data, name))?.[0]);
	return !x || !y || Number(x) === Number(y);
}

const authorWords = (data: CslItem): string[] => people(data).flatMap((name) => [...words(familyName(name)), ...words(name.given ?? '')]).filter((word) => word.length > 1);

function sameWork(a: CslItem, b: CslItem): 'doi' | 'title' | null {
	const [first, second] = [a, b].map((data) => DOI.exec(field(data, 'DOI'))?.[1]?.toLowerCase());
	const sameTitle = !!titleKey(a) && titleKey(a) === titleKey(b);
	if (first && second) {
		if (first !== second) return null;
		// Some people give every chapter the DOI of the book.
		return sameTitle || a.type === b.type && !/^(chapter|entry|paper-conference)/.test(a.type ?? '') ? 'doi' : null;
	}
	if (!sameTitle || !yearOf(a) || yearOf(a) !== yearOf(b)) return null;
	if (a.type !== b.type && ![a.type, b.type].includes('webpage')) return null;
	const [authors, others] = [authorWords(a), authorWords(b)];
	if (authors.length && others.length && !authors.some((word) => others.includes(word))) return null;
	return ['volume', 'issue', 'edition', 'number', 'chapter-number'].every((name) => agree(a, b, name)) ? 'title' : null;
}

/** Groups of sources that are the same work. */
function duplicates(sources: CheckedSource[]): { group: CheckedSource[]; reason: 'doi' | 'title' }[] {
	const groups: { group: CheckedSource[]; reason: 'doi' | 'title' }[] = [];
	const buckets = new Map<string, CheckedSource[]>();
	for (const source of sources) {
		const { data } = source;
		const doi = DOI.exec(field(data, 'DOI'))?.[1]?.toLowerCase();
		for (const key of [doi && `doi ${doi}`, titleKey(data) && `title ${yearOf(data)} ${titleKey(data)}`]) {
			if (!key) continue;
			const bucket = buckets.get(key) ?? [];
			buckets.set(key, bucket);
			for (const other of bucket) {
				const reason = sameWork(other.data, data);
				if (!reason || other === source) continue;
				const known = groups.find(({ group }) => group.includes(other));
				if (!known) groups.push({ group: [other, source], reason });
				else if (!known.group.includes(source)) known.group.push(source);
				break;
			}
			bucket.push(source);
		}
	}
	return groups;
}

/** What Refresh in Word would change: the title, the year or the authors. */
function changes({ data, stored, inLibrary }: CheckedSource): string[] {
	if (!inLibrary) return [];
	const title = (item: CslItem): string => titleOf(item).normalize('NFKC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
	const changed: string[] = [];
	if (stored.some((copy) => title(copy) !== title(data))) changed.push(t.window.title);
	// Very old files have dates in another form. Those are not compared.
	if (stored.some((copy) => yearOf(copy) !== yearOf(data) && (yearOf(copy) || !copy.issued) && (yearOf(data) || !data.issued))) changed.push(t.window.year);
	if (stored.some((copy) => nameKeys(copy) !== nameKeys(data))) changed.push(t.check.authors);
	return changed;
}

/** Lists the problems of cited sources. "document" is null for a collection or selected items. */
export function findProblems(sources: CheckedSource[], document: DocumentReading | null, retractionsKnown: boolean): CheckResult {
	const words = t.check;
	const problems: Problem[] = [];
	const label = ({ number, data }: CheckedSource): string => `${number}. ${describe(data)}`;
	const add = (check: Check, group: CheckedSource[], text: string, advice: string): void => {
		const places = [...new Set(group.flatMap((source) => source.places))];
		// A source that is not in Zotero cannot be corrected there.
		const absent = group.length === 1 && !group[0]?.inLibrary;
		problems.push({ check, sources: group.map(label), text, places, advice: absent ? words.adviceMissing : document ? words.thenRefresh(advice) : advice });
	};
	for (const source of sources) {
		if (source.retracted) problems.push({ check: 'retracted', sources: [label(source)], text: words.retracted, advice: words.adviceRetracted, places: source.places });
		if (!source.inLibrary) add('missing', [source], words.missing, '');
		const changed = changes(source);
		if (changed.length) problems.push({ check: 'changed', sources: [label(source)], text: words.changed(changed), advice: words.adviceChanged, places: source.places });
		const missing = missingData(source.data);
		if (missing.length) add('data', [source], words.list(missing), words.adviceData);
		const doi = field(source.data, 'DOI');
		if (doi && !DOI.test(doi)) add('doi', [source], words.doi(doi), words.adviceDoi);
	}
	for (const { group, reason } of duplicates(sources)) add('duplicate', group, words.duplicate(group.length, reason), words.adviceDuplicate(reason));
	if (document?.citations.length && !document.bibliography && document.styleHasBibliography) {
		problems.push({ check: 'bibliography', sources: [words.wholeDocument], text: words.noBibliography, advice: words.adviceBibliography, places: [] });
	}
	const known = new Set(sources.map(({ data }) => firstAuthor(data)).filter((name) => name.length > 1));
	for (const paragraph of document?.paragraphs ?? []) {
		for (const { at, length } of typedCitations(paragraph.typed, known)) {
			problems.push({ check: 'typed', sources: [paragraph.text.slice(at, at + length)], text: words.typed, advice: words.adviceTyped, places: [excerpt(paragraph.text, at)] });
		}
	}
	const done = CHECKS.filter((check) => (check === 'retracted' ? retractionsKnown : document || ['duplicate', 'data', 'doi'].includes(check)));
	const counts = new Map(done.map((check) => [check, problems.filter((problem) => problem.check === check).length]));
	return { counts, problems: CHECKS.flatMap((check) => problems.filter((problem) => problem.check === check)), sources: sources.length };
}
