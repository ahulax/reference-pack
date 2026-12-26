import { t } from './i18n';
import type { CslItem, CslName } from './types';

const EAST_ASIAN = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u{30fc}\u{b7}]+$/u;
const CHINESE = /^\p{Script=Han}/u;

export function people(data: CslItem): CslName[] {
	return data.author?.length ? data.author : (data.editor ?? []);
}

export function familyName(name: CslName | undefined): string {
	if (!name) return '';
	if (name.literal) return name.literal;
	// A Chinese family name alone says little, so these names are always written in full.
	if (name.family && name.given && EAST_ASIAN.test(name.family + name.given)) return name.family + name.given;
	return [name['non-dropping-particle'], name.family].filter(Boolean).join(' ') || (name.given ?? '');
}

export function yearOf(data: CslItem): string {
	const part = data.issued?.['date-parts']?.[0]?.[0];
	if (part !== undefined && part !== '') return String(part);
	return /\d{4}/.exec(data.issued?.literal ?? data.issued?.raw ?? '')?.[0] ?? '';
}

/** Titles can hold simple markup such as <i>. */
export function titleOf(data: CslItem): string {
	return (data.title ?? '')
		.replace(/<\/?(i|b|sub|sup|sc|span)\b[^>]*>/gi, '')
		.replace(/\s+/g, ' ')
		.trim();
}

export function firstAuthor(data: CslItem): string {
	return familyName(people(data)[0]);
}

export function authorSortKey(data: CslItem): string {
	return people(data)
		.map((name) => `${familyName(name)} ${name.given ?? ''}`.trim())
		.join(', ');
}

/** "Smith", "Smith and Jones" or "Smith et al.", and in Chinese "王小明", "王小明、李华" or "王小明 等". */
export function authorsOf(data: CslItem): string {
	const names = people(data).map(familyName).filter(Boolean);
	const chinese = names.every((name) => CHINESE.test(name));
	if (names.length > 2) return `${names[0] ?? ''} ${chinese ? '等' : 'et al.'}`;
	return names.join(chinese ? '、' : ' and ');
}

export function publishedIn(data: CslItem): string {
	return (data['container-title'] ?? data.publisher ?? '').trim();
}

/** One line for lists: "Smith et al. (2024). Title. Journal." */
export function describe(data: CslItem): string {
	const year = yearOf(data);
	const head = [authorsOf(data), year && `(${year})`].filter(Boolean).join(' ');
	const dot = (text: string): string => (/[.?!。？！]$/.test(text) ? text : `${text}.`);
	return [head, titleOf(data) || t.untitled, publishedIn(data)].filter(Boolean).map(dot).join(' ');
}
