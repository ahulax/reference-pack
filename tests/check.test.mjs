import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { citationCode, csl, docx, field, key, lib, para, run, uri } from './helpers.mjs';

const text = (words) => run(`<w:t xml:space="preserve">${words}</w:t>`);
const BIBLIOGRAPHY = field(' ADDIN ZOTERO_BIBL {"uncited":[],"omitted":[],"custom":[]} CSL_BIBLIOGRAPHY ', 'Author1 (2001). Invented title 1.');
const source = (number, extra = {}, more = {}) => {
	const data = csl(number, { publisher: 'Example Press', ...extra });
	return { number, data, stored: [], inLibrary: true, retracted: false, places: [], ...more };
};
const check = (sources, document = null, retractions = true) => lib.findProblems(sources, document, retractions);
const found = (sources, document) => check(sources, document).problems.map((problem) => problem.check);
const read = (...paragraphs) => lib.readDocument(docx(paragraphs.join('')));
/** The places that look typed, in a document with one Zotero citation. */
const typed = (words, known = []) => lib.typedCitations(words, new Set(known)).map(({ at, length }) => words.slice(at, at + length));

afterEach(() => lib.setLanguage('en'));

test('good sources have no problems', () => {
	const document = read(para(text('As shown before '), field(citationCode([1]), '(Author1, 2001)'), text('.')), para(BIBLIOGRAPHY));
	const good = [source(1, {}, { stored: [csl(1)] }), source(2, { type: 'book', 'container-title': undefined }), source(3, { type: 'webpage', author: [], issued: undefined })];
	const result = check(good, document);
	assert.deepEqual(result.problems, []);
	assert.deepEqual([...result.counts], lib.CHECKS.map((name) => [name, 0]));
	assert.deepEqual([...check(good).counts.keys()], ['retracted', 'duplicate', 'data', 'doi'], 'A collection has no document to check');
	assert.equal(check(good, document, false).counts.has('retracted'), false, 'A check that did not run must not say 0');
});

test('sources that are missing or marked as retracted in Zotero', () => {
	const document = read(para(field(citationCode([1]))), para(BIBLIOGRAPHY));
	const { problems } = check([source(1, {}, { inLibrary: false, places: ['Here'] }), source(2, {}, { retracted: true }), source(3)], document);
	assert.deepEqual(problems.map((problem) => problem.check), ['retracted', 'missing'], 'The most serious problem comes first');
	assert.match(problems[0].text, /retracted in Zotero/);
	assert.match(problems[0].sources[0], /^2\. Author2 \(2002\)/);
	assert.deepEqual(problems[1].places, ['Here']);
});

test('the same work as two items: by DOI, or by title and year', () => {
	const title = { title: 'One <i>Invented</i> Title: A Study', issued: { 'date-parts': [['2020']] }, author: [{ family: 'Smith', given: 'Anna' }] };
	const again = { ...title, title: 'One invented title – a study' };
	const [a, b] = [{ DOI: '10.1234/ABC' }, { DOI: 'https://doi.org/10.1234/abc' }];
	assert.deepEqual(found([source(1, a), source(2, b)]), ['duplicate']);
	assert.deepEqual(found([source(1, title), source(2, again)]), ['duplicate']);
	assert.deepEqual(found([source(1, title), source(2, { ...again, type: 'webpage' })]), ['duplicate']);
	const three = check([source(1, { ...title, ...a }), source(2, { ...again, ...b }), source(3, title)]).problems;
	assert.equal(three.length, 1);
	assert.equal(three[0].sources.length, 3);
	const different = [
		{ ...again, issued: { 'date-parts': [[2021]] } },
		{ ...again, author: [{ family: 'Jones', given: 'Anna B.' }].map((name) => ({ ...name, given: 'B.' })) },
		{ ...again, volume: '2' },
		{ ...again, type: 'thesis' },
		{ ...again, DOI: '10.1234/other' },
	];
	for (const other of different) assert.deepEqual(found([source(1, { ...title, volume: '1', DOI: other.DOI && '10.1234/one' }), source(2, other)]), [], JSON.stringify(other));
	const chapter = { type: 'chapter', DOI: '10.1234/book' };
	assert.deepEqual(found([source(1, chapter), source(2, chapter)]), [], 'Chapters with the DOI of their book');
	assert.deepEqual(found([source(1, { title: '' }), source(2, { title: '', issued: csl(1).issued })]).filter((name) => name === 'duplicate'), []);
	assert.deepEqual(found([source(1, { title: '城市桥梁检测研究', author: [{ literal: '王小明' }] }), source(26, { title: '城市桥梁检测研究', author: [{ family: '王', given: '小明' }] })]), ['duplicate']);
});

test('missing data, by type of source', () => {
	const none = { author: [], issued: undefined, title: '', 'container-title': '', publisher: '' };
	const missing = (type, extra = {}) => check([source(1, { ...none, type, ...extra })]).problems.map((problem) => problem.text).join();
	assert.equal(missing('article-journal'), 'No title, no author or editor, no year, no journal name');
	assert.equal(missing('book'), 'No title, no author or editor, no year, no publisher');
	assert.equal(missing('report'), 'No title, no year');
	assert.equal(missing('webpage'), 'No title');
	assert.equal(missing('personal_communication'), '');
	assert.equal(missing('book', { ...csl(1), type: 'book', author: [], editor: [{ family: 'Editor' }], publisher: 'Example Press' }), '');
	assert.equal(missing('article-journal', { ...csl(1), issued: { literal: 'in press' } }), '', 'A text such as "in press" is a date');
	assert.equal(missing('book', { ...csl(1), type: 'book', issued: undefined, note: 'publisher: Example Press\nissued: 1999' }), '', 'Zotero also reads fields in Extra');
	lib.setLanguage('zh');
	assert.equal(missing('article-journal', { title: '研究' }), '缺少作者或编者、缺少年份、缺少期刊名称');
});

test('DOIs that are not in DOI form', () => {
	for (const DOI of ['10.1234/abc', '10.1002/(SICI)1097-4571(199806)49:8<693::AID-ASI4>3.0.CO;2-O', '10.1000.10/123', 'https://doi.org/10.1234/abc', '10/abc123', undefined]) assert.deepEqual(found([source(1, { DOI })]), [], DOI);
	for (const DOI of ['doi:10.1234/abc', '10.1234', 'https://example.com/10.1234/abc', '10.1234/abc def', 'n/a']) assert.deepEqual(found([source(1, { DOI })]), ['doi'], DOI);
});

test('data in the Word file that differs from Zotero now', () => {
	const document = read(para(field(citationCode([1]))), para(BIBLIOGRAPHY));
	const changed = (stored, extra = {}) => check([source(1, extra, { stored })], document).problems.map((problem) => problem.text).join();
	assert.equal(changed([csl(1), csl(1, { title: 'Old title' })]), 'Different in the Word file and in Zotero now: title', 'Every citation has its own copy');
	assert.equal(changed([csl(1, { issued: { 'date-parts': [[1999]] }, author: [{ family: 'Other', given: 'A.' }] })]), 'Different in the Word file and in Zotero now: year, authors');
	assert.equal(changed([csl(1, { issued: undefined })]), 'Different in the Word file and in Zotero now: year');
	const beethoven = { author: [{ family: 'Beethoven', given: 'Ludwig', 'non-dropping-particle': 'van' }], title: 'The “new” title' };
	for (const same of [{ ...beethoven, title: 'The "new"  title' }, { ...beethoven, author: [{ family: 'van Beethoven', given: 'Ludwig' }], issued: { 'date-parts': [['2001', 5]] } }, { ...beethoven, issued: { year: 2001 } }]) {
		assert.equal(changed([csl(1, same)], beethoven), '', JSON.stringify(same));
	}
	assert.equal(check([source(1, {}, { stored: [csl(2)], inLibrary: false })], document).problems.length, 1, 'A source outside the library has nothing to compare');
});

test('a document without a bibliography, unless its style has none', () => {
	const prefs = (has) => ({ custom: { ZOTERO_PREF_1: `<data><style id="x" hasBibliography="${has}"/></data>` } });
	const one = para(field(citationCode([1])));
	const problems = (body, options) => found([source(1)], lib.readDocument(docx(body, options)));
	assert.deepEqual(problems(one, prefs(1)), ['bibliography']);
	assert.deepEqual(problems(one), ['bibliography']);
	assert.deepEqual(problems(one, prefs(0)), []);
	assert.deepEqual(problems(one + para(BIBLIOGRAPHY), prefs(1)), []);
	assert.deepEqual(problems(para('<w:bookmarkStart w:id="0" w:name="ZOTERO_BREF_a"/><w:bookmarkEnd w:id="0"/>') + one, { custom: { ZOTERO_BREF_a_1: 'ZOTERO_BIBL {} CSL_BIBLIOGRAPHY' } }), []);
});

test('text that looks like a typed citation', () => {
	for (const words of ['(Smith, 2020)', '(Smith &amp; Jones, 2020)'.replace('&amp;', '&'), '(see Smith, 2020, p. 12)', '(Smith et al. 2020)', '(Smith and Jones 2020)', '(van der Berg, 2019a)', '(O’Brien, n.d.)', '(Smith, 2019; Jones, 2020)', '(Smith, Jones, & Brown, 2020)', 'Smith et al. (2020)', '（王小明，2020）', '(王小明等, 2020)', '（王小明、李华，2020）', '王小明等（2020）', '（欧阳娜娜，2021）', '（Smith 等，2020）', '（见王小明，2020，第 5 页）']) {
		assert.deepEqual(typed(`Before ${words} after.`), [words]);
	}
	assert.deepEqual(typed('As Smith (2020) and Smith 2020 say', ['Smith']), ['Smith (2020)'], 'A name of a cited source');
	assert.deepEqual(typed('根据王小明（2020）的研究', ['王小明']), ['根据王小明（2020）']);
	assert.deepEqual(typed('See (World Example Org, 2020)', ['World Example Org']), ['(World Example Org, 2020)']);
});

test('text that only looks a little like a citation', () => {
	const harmless = [
		'(2020)', '(May, 2020)', '(January 2020)', '(Spring, 2020)', '(Paris, 2015)', '(Germany, 2019)', '(Figure 3)', '(n = 2020)', '(Windows 2000)', '(Beijing 2008)', '(USA, 2019)', '(in 2020)', '(version 2, 2020)',
		'Paris (2015)', 'Smith (2020)', 'The study (2020)', 'f(x, 2020)', '(Springer, 2019)', '(p. 2020)', '(Smith, 20205)', '(see Figure 2, 2020)', '(1990-2020)', 'Vulpes lagopus (Linnaeus, 1758)', '(GB 5009.89-2023)',
		'（2020年）', '（北京，2008）', '（武汉，2020）', '（江苏，2019）', '（韩国，2018）', '（第三版，2019）', '（图1，2020）', '北京、江苏等（2020）', '项目组成员等（2020）', '（夏季，2020）', '（高校，2021）', '（修订版，2018）', '（方法，2020）', '王小明（2020）',
	];
	for (const words of harmless) assert.deepEqual(typed(`Before ${words} after.`), [], words);
});

test('typed citations are found outside fields only, with the text around them', () => {
	const code = (words) => field(' ADDIN EN.CITE x ', words);
	const control = (tag, words) => `<w:sdt><w:sdtPr>${tag}</w:sdtPr><w:sdtContent>${text(words)}</w:sdtContent></w:sdt>`;
	const attr = (words) => words.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
	const document = read(
		para(field(citationCode([1]), '(Smith, 2020)'), text(' Smith '), field(citationCode([1]), '(2020)')),
		para(code('(Smith, 2020)'), control('<w:tag w:val="MENDELEY_CITATION_v3_x"/>', '(Smith, 2020)'), control('<w:citation/>', '(Smith, 2020)')),
		para(`<w:fldSimple w:instr="${attr(citationCode([1]))}">${text('(Smith, 2020)')}</w:fldSimple>`),
		para(`<w:del w:id="9">${run('<w:delText>(Smith, 2020)</w:delText>')}</w:del>`),
		para('<w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr>', control('<w:tag w:val="Abstract"/>', 'Others say no '), text('(Jon'), text('es, 2019)'), text(', and so on.')),
		para(BIBLIOGRAPHY),
	);
	const { problems } = check([source(1, { author: [{ family: 'Smith' }] })], document);
	assert.deepEqual(problems.map(({ check: name, sources, places }) => [name, sources, places]), [['typed', ['(Jones, 2019)'], ['Others say no (Jones, 2019), and so on.']]]);
	assert.match(problems[0].text, /may be/);
});

test('the place of a citation is the text around it, also for footnotes and long paragraphs', () => {
	const footnotes = `<w:footnote w:id="1">${para(field(citationCode([2]), 'Author2, Invented title 2.'))}</w:footnote>`;
	const long = 'word '.repeat(100);
	const body = para(text('First claim '), field(citationCode([1]), '[1]'), text(' ends.')) + para(text('Second claim'), run('<w:footnoteReference w:id="1"/>'), text(' ends.')) + para(text(long), field(citationCode([3]), '[3]'), text(' ' + long)) + para(text('研究'.repeat(100)), field(citationCode([4]), '[4]'));
	const places = lib.readDocument(docx(body, { footnotes })).citations.map((citation) => citation.place);
	assert.deepEqual(places.slice(0, 2), ['First claim [1] ends.', 'Second claim ends.']);
	assert.match(places[2], /^\.\.\. word .* word \[3\] word .* word \.\.\.$/);
	assert.ok(places[2].length < 200);
	assert.match(places[3], /^\.\.\. (研究)+\[4\]$/);
});

test('the Word report lists every problem with source, advice and place, in both languages', () => {
	const words = { en: ['Source', 'Marked as retracted in Zotero', 'And 2 more places.'], zh: ['文献', '在 Zotero 中被标记为已撤稿', '另有 2 处。'] };
	for (const language of ['en', 'zh']) {
		lib.setLanguage(language);
		const places = Array.from({ length: 7 }, (_, i) => `Place <${i}> & more`);
		const { problems } = check([source(1, {}, { retracted: true, places }), ...Array.from({ length: 8 }, (_, i) => source(i + 2, { title: '' }))]);
		assert.equal(problems.length, 9);
		const xml = strFromU8(unzipSync(lib.reportDocx(problems, { title: '论文 <1>', lines: ['Line'], letter: false }))['word/document.xml']);
		const seen = new DOMParser().parseFromString(xml, 'application/xml');
		assert.equal(seen.getElementsByTagName('w:tr').length, 10);
		assert.ok(xml.includes('论文 &lt;1&gt;') && xml.includes('Place &lt;4&gt; &amp; more') && !xml.includes('Place &lt;5&gt;'));
		for (const word of words[language]) assert.ok(xml.includes(word), word);
	}
});
