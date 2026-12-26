import { strToU8, zipSync } from 'fflate';
import type { Problem } from './check';
import { describe } from './describe';
import { t } from './i18n';
import type { PackedSource } from './pack';
import type { Source } from './types';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const MAIN = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';

function escape(text: string): string {
	return text
		.replace(/(?![\t\n\r])\p{Cc}/gu, '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function paragraph(text: string, { size = 20, bold = false, after = 0 } = {}): string {
	const props = `<w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Microsoft YaHei" w:hAnsi="Calibri" w:cs="Calibri"/>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/></w:rPr>`;
	return `<w:p><w:pPr><w:spacing w:before="0" w:after="${after}"/></w:pPr><w:r>${props}<w:t xml:space="preserve">${escape(text)}</w:t></w:r></w:p>`;
}

/** A cell can have several lines. */
function row(widths: number[], cells: string[], header = false): string {
	const props = `<w:trPr><w:cantSplit/>${header ? '<w:tblHeader/>' : ''}</w:trPr>`;
	const shade = header ? '<w:shd w:val="clear" w:color="auto" w:fill="E8ECF1"/>' : '';
	const cell = (text: string, i: number): string =>
		`<w:tc><w:tcPr><w:tcW w:w="${widths[i] ?? 1000}" w:type="dxa"/>${shade}</w:tcPr>${text.split('\n').map((line) => paragraph(line, { bold: header })).join('')}</w:tc>`;
	return `<w:tr>${props}${cells.map(cell).join('')}</w:tr>`;
}

function tableHead(widths: number[]): string {
	const side = (name: string): string => `<w:${name} w:val="single" w:sz="4" w:space="0" w:color="A6ADB7"/>`;
	const margin = (name: string, width: number): string => `<w:${name} w:w="${width}" w:type="dxa"/>`;
	const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side).join('');
	const margins = [margin('top', 50), margin('left', 90), margin('bottom', 50), margin('right', 90)].join('');
	const grid = widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('');
	return (
		`<w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/>` +
		`<w:tblCellMar>${margins}</w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>`
	);
}

export interface DocxOptions {
	title: string;
	subtitle: string;
	parts: number;
	letter: boolean;
}

interface TableDocument {
	title: string;
	/** Lines between the title and the table. */
	lines: string[];
	widths: number[];
	head: string[];
	rows: string[][];
	letter: boolean;
}

/** A Word file with a title and one table. */
function tableDocx({ title, lines, widths, head: titles, rows, letter }: TableDocument): Uint8Array {
	const size = letter ? 'w:w="12240" w:h="15840"' : 'w:w="11906" w:h="16838"';
	const body = [
		paragraph(title, { size: 32, bold: true, after: 80 }),
		...lines.map((line, i) => paragraph(line, { size: 22, after: i === lines.length - 1 ? 200 : 40 })),
		`<w:tbl>${tableHead(widths)}`,
		row(widths, titles, true),
		...rows.map((cells) => row(widths, cells)),
		`</w:tbl><w:p/><w:sectPr><w:pgSz ${size}/><w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200" w:header="700" w:footer="700" w:gutter="0"/></w:sectPr>`,
	].join('');
	const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
	const types =
		'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
		`<Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${MAIN}"/>`;
	return zipSync({
		'[Content_Types].xml': strToU8(`${head}<Types xmlns="${PACKAGE}/content-types">${types}</Types>`),
		'_rels/.rels': strToU8(
			`${head}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
		),
		'word/document.xml': strToU8(`${head}<w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`),
	});
}

/** An editable index of the pack as a Word table. */
export function indexDocx(sources: Source[], packed: PackedSource[], { title, subtitle, parts, letter }: DocxOptions): Uint8Array {
	const places = new Map(packed.map((source) => [source.number, source]));
	const rows = sources.map((source) => {
		const place = places.get(source.number);
		const where = place?.page ? t.docxPlace(place.part, parts, place.page) : t.docxNoPlace;
		return [String(source.number), describe(source.data), where, place?.problem ?? source.problem];
	});
	return tableDocx({ title, lines: subtitle ? [subtitle] : [], widths: [700, 5500, 1500, 1660], head: t.docxHead, rows, letter });
}

/** Most paragraphs around the citations of one source that the report shows. */
const MOST_PLACES = 5;

/** The problems that the check found, as a Word table. */
export function reportDocx(problems: Problem[], { title, lines, letter }: Pick<TableDocument, 'title' | 'lines' | 'letter'>): Uint8Array {
	const rows = problems.map(({ sources, text, advice, places }) => {
		const more = places.length - MOST_PLACES;
		return [sources.join('\n'), text, advice, [...places.slice(0, MOST_PLACES), ...(more > 0 ? [t.check.morePlaces(more)] : [])].join('\n')];
	});
	return tableDocx({ title, lines, widths: [2600, 1900, 2160, 2700], head: t.check.head, rows, letter });
}
