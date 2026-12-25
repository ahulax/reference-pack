import { firstAuthor, titleOf, yearOf } from './describe';
import type { CslItem } from './types';

/** Removes what Windows, macOS or Linux do not allow in a file name. */
export function cleanName(text: string, limit = 60): string {
	const clean = text
		.normalize('NFC')
		.replace(/[\p{Cc}\p{Cf}<>:"/\\|?*]/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	return Array.from(clean)
		.slice(0, limit)
		.join('')
		.replace(/^[. ]+|[. ]+$/g, '');
}

export function padNumber(number: number, highest: number): string {
	return String(number).padStart(Math.max(3, String(highest).length), '0');
}

/** "001_Smith_2024.pdf". With several files for one source: "001-2_Smith_2024.pdf". */
export function fileName(number: number, highest: number, data: CslItem, copy = 1): string {
	const who = cleanName(firstAuthor(data), 40) || cleanName(titleOf(data).split(' ').slice(0, 5).join(' '), 40) || 'Untitled';
	const start = padNumber(number, highest) + (copy > 1 ? `-${copy}` : '');
	return `${[start, who.replace(/ /g, '-'), cleanName(yearOf(data)) || 'nd'].join('_')}.pdf`;
}
