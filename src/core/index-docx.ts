import { strToU8, zipSync } from 'fflate';
import { describe } from './describe';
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
	const props = `<w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/></w:rPr>`;
	return `<w:p><w:pPr><w:spacing w:before="0" w:after="${after}"/></w:pPr><w:r>${props}<w:t xml:space="preserve">${escape(text)}</w:t></w:r></w:p>`;
}

const WIDTHS = [700, 5500, 1500, 1660];

function row(cells: string[], header = false): string {
	const props = `<w:trPr><w:cantSplit/>${header ? '<w:tblHeader/>' : ''}</w:trPr>`;
	const shade = header ? '<w:shd w:val="clear" w:color="auto" w:fill="E8ECF1"/>' : '';
	const cell = (text: string, i: number): string =>
		`<w:tc><w:tcPr><w:tcW w:w="${WIDTHS[i] ?? 1000}" w:type="dxa"/>${shade}</w:tcPr>${paragraph(text, { bold: header })}</w:tc>`;
	return `<w:tr>${props}${cells.map(cell).join('')}</w:tr>`;
}

function tableHead(): string {
	const side = (name: string): string => `<w:${name} w:val="single" w:sz="4" w:space="0" w:color="A6ADB7"/>`;
	const margin = (name: string, width: number): string => `<w:${name} w:w="${width}" w:type="dxa"/>`;
	const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side).join('');
	const margins = [margin('top', 50), margin('left', 90), margin('bottom', 50), margin('right', 90)].join('');
	const grid = WIDTHS.map((width) => `<w:gridCol w:w="${width}"/>`).join('');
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

/** An editable index of the pack as a Word table. */
export function indexDocx(sources: Source[], packed: PackedSource[], { title, subtitle, parts, letter }: DocxOptions): Uint8Array {
	const places = new Map(packed.map((source) => [source.number, source]));
	const rows = sources.map((source) => {
		const place = places.get(source.number);
		const page = place?.page ? `page ${place.page}` : '';
		const where = page ? (parts > 1 ? `Part ${place?.part ?? 1}, ${page}` : page.replace('p', 'P')) : 'Not in the pack';
		return row([String(source.number), describe(source.data), where, place?.problem ?? source.problem]);
	});
	const size = letter ? 'w:w="12240" w:h="15840"' : 'w:w="11906" w:h="16838"';
	const body = [
		paragraph(title, { size: 32, bold: true, after: 80 }),
		subtitle ? paragraph(subtitle, { size: 22, after: 200 }) : '',
		`<w:tbl>${tableHead()}`,
		row(['No.', 'Source', 'Where', 'Note'], true),
		...rows,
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
