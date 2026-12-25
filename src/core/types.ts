/** The parts of CSL-JSON that this plugin reads. Zotero stores one such record for each cited item in the Word file. */
export interface CslName {
	family?: string;
	given?: string;
	literal?: string;
	'non-dropping-particle'?: string;
}

export interface CslItem {
	id?: string | number;
	type?: string;
	title?: string;
	'container-title'?: string;
	publisher?: string;
	author?: CslName[];
	editor?: CslName[];
	issued?: { 'date-parts'?: (string | number)[][]; literal?: string; raw?: string };
	DOI?: string;
	[field: string]: unknown;
}

export interface CitedItem {
	uris: string[];
	data: CslItem | null;
}

export interface Citation {
	items: CitedItem[];
	/** The citation as printed in the document, for example "[3]" or "(Smith, 2024)". */
	printed: string;
}

export interface DocumentReading {
	citations: Citation[];
	styleId: string;
	locale: string;
	/** Addresses of sources added to the bibliography without a citation in the text. */
	uncited: string[][];
}

export interface SourceFile {
	path: string;
	/** The numbered name, for example "001_Smith_2024.pdf". */
	name: string;
	size: number;
}

/** One numbered source. */
export interface Source {
	number: number;
	data: CslItem;
	files: SourceFile[];
	/** Why there is no PDF, for example "No PDF in Zotero". Empty when there is one. */
	problem: string;
}

/** An error with a text that can be shown to the user as it is. */
export class UserError extends Error {}
