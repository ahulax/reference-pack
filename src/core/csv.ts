import { authorsOf, publishedIn, titleOf, yearOf } from './describe';
import type { Source } from './types';

function cell(value: string): string {
	// A leading = + - @ would run as a formula in Excel.
	const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
	return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The index for the numbered files. Starts with a byte order mark, so that Excel reads accents correctly. */
export function indexCsv(sources: Source[]): string {
	const rows = [['No.', 'Authors', 'Year', 'Title', 'Published in', 'DOI', 'File', 'Note']];
	for (const { number, data, files, problem } of sources) {
		const names = files.map((file) => file.name).join('; ');
		rows.push([String(number), authorsOf(data), yearOf(data), titleOf(data), publishedIn(data), data.DOI ?? '', names, problem]);
	}
	return `\u{feff}${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
