import { strFromU8, unzipSync } from 'fflate';
import type { Citation, CitedItem, CslItem, DocumentReading } from './types';
import { UserError } from './types';

const BODY = 'word/document.xml';
const NOTES = { footnoteReference: 'word/footnotes.xml', endnoteReference: 'word/endnotes.xml' } as const;
const CUSTOM = 'docProps/custom.xml';

interface Field {
	code: string;
	inCode: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseXml(text: string): Element {
	const root = new DOMParser().parseFromString(text, 'application/xml').documentElement as Element | null;
	if (!root || root.localName === 'parsererror') throw new UserError('This Word file is damaged and cannot be read.');
	return root;
}

function attribute(element: Element, name: string): string {
	return Array.from(element.attributes).find((a) => a.localName === name)?.value ?? '';
}

function children(node: Node): Element[] {
	return Array.from(node.childNodes).filter((child): child is Element => child.nodeType === 1);
}

function readJson(code: string): unknown {
	const start = code.indexOf('{');
	const end = code.lastIndexOf('}');
	if (start < 0 || end < start) return null;
	try {
		return JSON.parse(code.slice(start, end + 1));
	} catch {
		return null;
	}
}

function strings(value: unknown): string[] {
	const list: unknown[] = Array.isArray(value) ? value : [value];
	return list.filter((entry): entry is string => typeof entry === 'string');
}

function readCitation(code: string): Citation | null {
	const json = readJson(code);
	if (!isObject(json) || !Array.isArray(json.citationItems)) return null;
	const items: CitedItem[] = [];
	for (const item of json.citationItems as unknown[]) {
		if (!isObject(item)) continue;
		// Old files use "uri", newer ones "uris".
		const uris = [...strings(item.uris), ...strings(item.uri)];
		const data = isObject(item.itemData) ? (item.itemData as CslItem) : null;
		if (uris.length || data) items.push({ uris: [...new Set(uris)], data });
	}
	const properties = isObject(json.properties) ? json.properties : {};
	const printed = typeof properties.plainCitation === 'string' ? properties.plainCitation : '';
	return items.length ? { items, printed } : null;
}

/** Zotero splits long values over ZOTERO_PREF_1, ZOTERO_PREF_2 and so on. */
function joined(properties: Map<string, string>, prefix: string): string {
	let text = '';
	for (let i = 1; properties.has(`${prefix}_${i}`); i++) text += properties.get(`${prefix}_${i}`) ?? '';
	return text;
}

/** Reads the citations that the Zotero add-in for Word stored in a .docx file, in the order of the text. */
export function readDocument(bytes: Uint8Array): DocumentReading {
	const wanted = new Set<string>([BODY, ...Object.values(NOTES), CUSTOM]);
	let parts: Record<string, Uint8Array>;
	try {
		parts = unzipSync(bytes, { filter: (file) => wanted.has(file.name) });
	} catch {
		throw new UserError('This is not a normal .docx file. If it has a password or is a .doc file, save it as .docx without a password.');
	}
	const xml = (name: string): Element | null => {
		const part = parts[name];
		return part ? parseXml(strFromU8(part)) : null;
	};
	const body = xml(BODY);
	if (!body) throw new UserError('This is not a Word document.');

	const properties = new Map<string, string>();
	const custom = xml(CUSTOM);
	if (custom) for (const property of children(custom)) properties.set(attribute(property, 'name'), property.textContent ?? '');

	const notes = new Map<string, Element>();
	for (const [kind, name] of Object.entries(NOTES)) {
		const root = xml(name);
		if (root) for (const note of children(root)) notes.set(`${kind} ${attribute(note, 'id')}`, note);
	}

	const reading: DocumentReading = { citations: [], styleId: '', locale: '', uncited: [] };
	const finish = (code: string): void => {
		if (/\bCSL_CITATION\b/.test(code) && /\b(ZOTERO_)?ITEM\b/.test(code)) {
			const citation = readCitation(code);
			if (citation) reading.citations.push(citation);
		} else if (/\bZOTERO_BIBL\b/.test(code)) {
			const json = readJson(code);
			if (isObject(json) && Array.isArray(json.uncited)) reading.uncited = json.uncited.map(strings).filter((uris) => uris.length > 0);
		}
	};

	const walk = (element: Element, fields: Field[]): void => {
		for (const child of children(element)) {
			switch (child.localName) {
				case 'fldChar': {
					const type = attribute(child, 'fldCharType');
					const field = fields.at(-1);
					if (type === 'begin') fields.push({ code: '', inCode: true });
					else if (type === 'separate' && field?.inCode) {
						field.inCode = false;
						finish(field.code);
					} else if (type === 'end') {
						if (field?.inCode) finish(field.code);
						fields.pop();
					}
					break;
				}
				case 'instrText': {
					const field = fields.at(-1);
					if (field?.inCode) field.code += child.textContent ?? '';
					break;
				}
				case 'fldSimple':
					finish(attribute(child, 'instr'));
					walk(child, fields);
					break;
				case 'bookmarkStart': {
					// Documents set to "Bookmarks" keep the citation in the file properties.
					const name = attribute(child, 'name');
					if (name.startsWith('ZOTERO_BREF_')) finish(joined(properties, name));
					break;
				}
				case 'footnoteReference':
				case 'endnoteReference': {
					const note = notes.get(`${child.localName} ${attribute(child, 'id')}`);
					if (note) walk(note, []);
					break;
				}
				case 'Fallback': // A second copy of a text box for old programs.
				case 'del': // Text deleted with tracked changes.
				case 'moveFrom':
					break;
				default:
					walk(child, fields);
			}
		}
	};
	walk(body, []);

	const settings = joined(properties, 'ZOTERO_PREF');
	if (settings.trim().startsWith('<')) {
		const style = children(parseXml(settings)).find((child) => child.localName === 'style');
		if (style) {
			reading.styleId = attribute(style, 'id');
			reading.locale = attribute(style, 'locale');
		}
	}
	if (!reading.citations.length && !reading.uncited.length) {
		throw new UserError('No Zotero citations found in this file. They must be live Zotero citations, not plain text.');
	}
	return reading;
}
