import assert from 'node:assert/strict';
import { test } from 'node:test';
import { citationCode, csl, docx, field, key, lib, para, run, uri } from './helpers.mjs';

const itself = (uris) => uris[0] ?? null;
const numbersOf = (reading) => reading.citations.map((c) => c.items.map((i) => i.data.id));

test('a document with 60 citations, grouped and repeated, keeps the order of the text', () => {
	const groups = Array.from({ length: 60 }, (_, i) => (i % 5 === 4 ? [((i * 7) % 40) + 1, ((i * 11) % 40) + 1] : [((i * 7) % 40) + 1]));
	const reading = lib.readDocument(docx(groups.map((g) => para(run('<w:t>Text</w:t>'), field(citationCode(g)))).join('')));
	assert.deepEqual(numbersOf(reading), groups);
	const grouped = lib.groupSources(reading.citations, [], itself);
	const expected = [...new Set(groups.flat())];
	assert.deepEqual(grouped.entries.map((e) => e.data.id), expected);
	const numbers = lib.numberByBibliography(grouped.entries.map((e) => e.id), []);
	assert.deepEqual([...numbers.values()], expected.map((_, i) => i + 1));
});

test('footnotes are read where they are cited, not at the end', () => {
	const footnotes = `<w:footnote w:id="1">${para(field(citationCode([2])))}</w:footnote><w:footnote w:id="2">${para(field(citationCode([9])))}</w:footnote>`;
	const body = para(field(citationCode([1]))) + para(run('<w:footnoteReference w:id="1"/>')) + para(field(citationCode([3])));
	assert.deepEqual(numbersOf(lib.readDocument(docx(body, { footnotes }))), [[1], [2], [3]]);
});

test('simple fields, bookmarks, nested fields, deleted text and copies of text boxes', () => {
	const attr = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
	const body =
		para(`<w:fldSimple w:instr="${attr(citationCode([1]))}">${run('<w:t>[1]</w:t>')}</w:fldSimple>`) +
		para('<w:bookmarkStart w:id="0" w:name="ZOTERO_BREF_abc"/>', run('<w:t>[2]</w:t>'), '<w:bookmarkEnd w:id="0"/>') +
		para(run('<w:fldChar w:fldCharType="begin"/>'), run('<w:instrText> HYPERLINK "x" </w:instrText>'), run('<w:fldChar w:fldCharType="separate"/>'), field(citationCode([3])), run('<w:fldChar w:fldCharType="end"/>')) +
		para(`<w:del w:id="5" w:author="x">${field(citationCode([8]))}</w:del>`) +
		para(`<mc:AlternateContent><mc:Choice Requires="wps">${field(citationCode([4]))}</mc:Choice><mc:Fallback>${field(citationCode([4]))}</mc:Fallback></mc:AlternateContent>`);
	const code = citationCode([2]).replace(' ADDIN ', '').trim();
	const custom = { ZOTERO_BREF_abc_1: code.slice(0, 100), ZOTERO_BREF_abc_2: code.slice(100) };
	assert.deepEqual(numbersOf(lib.readDocument(docx(body, { custom }))), [[1], [2], [3], [4]]);
});

test('style, language and sources added only to the bibliography', () => {
	const data = '<data data-version="3" zotero-version="11.0"><session id="a"/><style id="http://www.zotero.org/styles/vancouver" locale="en-GB" hasBibliography="1"/><prefs/></data>';
	const bibl = ` ADDIN ZOTERO_BIBL ${JSON.stringify({ uncited: [[uri(key(7))]], omitted: [], custom: [] })} CSL_BIBLIOGRAPHY `;
	const reading = lib.readDocument(docx(para(field(citationCode([1]))) + para(field(bibl)), { custom: { ZOTERO_PREF_1: data.slice(0, 60), ZOTERO_PREF_2: data.slice(60) } }));
	assert.equal(reading.styleId, 'http://www.zotero.org/styles/vancouver');
	assert.equal(reading.locale, 'en-GB');
	assert.deepEqual(reading.uncited, [[uri(key(7))]]);
	assert.deepEqual(lib.groupSources(reading.citations, reading.uncited, itself).entries.map((e) => e.uris[0]), [uri(key(1)), uri(key(7))]);
});

test('files without citations and files that are not Word files get a clear message', () => {
	assert.throws(() => lib.readDocument(docx(para(run('<w:t>[1]</w:t>')))), /No Zotero citations/);
	assert.throws(() => lib.readDocument(new Uint8Array([1, 2, 3])), /not a normal .docx/);
	for (const make of [() => lib.readDocument(docx('')), () => lib.readDocument(new Uint8Array())]) assert.throws(make, lib.UserError);
});

test('one source with two addresses, or merged in Zotero, counts once', () => {
	const item = (uris, n) => ({ uris, data: csl(n) });
	const citations = [{ printed: '', items: [item(['a'], 1)] }, { printed: '', items: [item(['a', 'b'], 1)] }, { printed: '', items: [item(['b'], 1), item(['c'], 2)] }, { printed: '', items: [item(['d'], 2)] }];
	const grouped = lib.groupSources(citations, [], (uris) => (['c', 'd'].includes(uris[0]) ? 'same' : null));
	assert.deepEqual(grouped.citations, [['0'], ['0'], ['0', '1'], ['1']]);
});

test('numbers follow the bibliography, and stale printed numbers are noticed', () => {
	const numbers = lib.numberByBibliography(['0', '1', '2', '3'], [['2'], ['0'], ['1']]);
	assert.deepEqual([...numbers].sort(), [['0', 2], ['1', 3], ['2', 1], ['3', 4]]);
	assert.deepEqual(lib.printedNumbers('[1, 3–5]'), [1, 3, 4, 5]);
	assert.deepEqual(lib.printedNumbers('(2)'), [2]);
	for (const text of ['(2024)', '(Smith, 2024)', '', '[p. 3]']) assert.equal(lib.printedNumbers(text), null, text);
	const cite = (printed) => ({ printed, items: [] });
	assert.equal(lib.countMismatches([cite('[2]'), cite('[1,2]'), cite('[9]'), cite('(2024)')], [['0'], ['2', '0'], ['1'], ['1']], numbers), 1);
});

test('collection order: author, year or title, with empty values last', () => {
	const items = [csl(1, { author: [{ family: 'Zed' }], title: 'b' }), csl(2, { author: [], title: 'a' }), csl(3, { author: [{ family: 'Émile' }], title: 'C', issued: undefined }), csl(4, { author: [{ family: 'Eco' }], title: 'd' })];
	const order = (by) => lib.sortSources(items, by, (x) => x).map((x) => x.id);
	assert.deepEqual(order('author'), [4, 3, 1, 2]);
	assert.deepEqual(order('title'), [2, 1, 3, 4]);
	assert.deepEqual(order('year'), [1, 2, 4, 3]);
});

test('file names are safe and sort correctly', () => {
	assert.equal(lib.fileName(1, 60, csl(24)), '001_Author24_2024.pdf');
	assert.equal(lib.fileName(12, 1500, csl(24), 2), '0012-2_Author24_2024.pdf');
	assert.equal(lib.fileName(3, 9, { title: 'A/B: "what"? <i>x</i> y z', author: [] }), '003_A-B-what-x-y-z_nd.pdf');
	assert.equal(lib.fileName(3, 9, { author: [{ literal: 'World Example Org.' }], issued: { literal: 'around 1999' } }), '003_World-Example-Org_1999.pdf');
	assert.equal(lib.fileName(4, 9, { author: [{ family: '..' }] }), '004_Untitled_nd.pdf');
	assert.equal(lib.fileName(5, 9, { author: [{ family: '山田' }], issued: { 'date-parts': [['2020']] } }), '005_山田_2020.pdf');
});

test('the CSV index is safe in Excel and lists missing PDFs', () => {
	const csv = lib.indexCsv([
		{ number: 1, data: csl(1, { title: '=cmd()', DOI: '10.1/x' }), files: [{ name: '001_a.pdf' }], problem: '' },
		{ number: 2, data: csl(2, { title: 'Say "hi", you' }), files: [], problem: 'No PDF in Zotero' },
	]);
	assert.equal(csv.codePointAt(0), 0xfeff);
	const lines = csv.slice(1).split('\r\n');
	assert.equal(lines[1], "1,Author1,2001,'=cmd(),Journal of Examples,10.1/x,001_a.pdf,");
	assert.equal(lines[2], '2,Author2,2002,"Say ""hi"", you",Journal of Examples,,,No PDF in Zotero');
});
