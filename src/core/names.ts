import { firstAuthor, titleOf, yearOf } from './describe';
import { t } from './i18n';
import type { CslItem } from './types';

/** Most systems allow 255. The rest is for a number, a year or the end of a folder name. */
const MOST_BYTES = 180;

/** Removes what Windows, macOS or Linux do not allow in a file name. */
export function cleanName(text: string, limit = 60): string {
	const clean = text
		.normalize('NFC')
		.replace(/[\p{Cc}\p{Cf}<>:"/\\|?*]/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	const kept = Array.from(clean).slice(0, limit);
	// File systems count bytes, and a Chinese character has three or four.
	while (new TextEncoder().encode(kept.join('')).length > MOST_BYTES) kept.pop();
	return kept.join('').replace(/^[. ]+|[. ]+$/g, '');
}

export function padNumber(number: number, highest: number): string {
	return String(number).padStart(Math.max(3, String(highest).length), '0');
}

/** "001_Smith_2024.pdf". With several files for one source: "001-2_Smith_2024.pdf". */
export function fileName(number: number, highest: number, data: CslItem, copy = 1): string {
	const who = cleanName(firstAuthor(data), 40) || cleanName(titleOf(data).split(' ').slice(0, 5).join(' '), 40) || t.untitledFile;
	const start = padNumber(number, highest) + (copy > 1 ? `-${copy}` : '');
	return `${[start, who.replace(/ /g, '-'), cleanName(yearOf(data)) || t.noYear].join('_')}.pdf`;
}
