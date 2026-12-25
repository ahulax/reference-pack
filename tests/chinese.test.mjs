import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { afterEach, test } from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { inspect, lib, pack, pdf } from './helpers.mjs';

const source = (family, given, title, year = 2024) => ({ author: [{ family, given }], title, issued: { 'date-parts': [[year]] }, 'container-title': '示例学报' });
const only = (written) => [...written.values()][0];
const flat = (text) => text.replace(/\s/g, '');

afterEach(() => lib.setLanguage('en'));

test('Chinese Zotero gets Chinese, every other language gets English', () => {
	for (const locale of ['zh-CN', 'zh-TW', 'zh', 'ZH-hans']) assert.equal(lib.languageOf(locale), 'zh');
	for (const locale of ['en-US', 'ja-JP', 'de', '']) assert.equal(lib.languageOf(locale), 'en');
});

test('Chinese names are written in full, in lists and in file names', () => {
	const one = source('王', '小明', '城市桥梁检测研究');
	assert.equal(lib.describe(one), '王小明 (2024). 城市桥梁检测研究. 示例学报.');
	assert.equal(lib.fileName(1, 9, one), '001_王小明_2024.pdf');
	const two = { ...one, author: [...one.author, { family: '李', given: '华' }] };
	assert.equal(lib.authorsOf(two), '王小明、李华');
	assert.equal(lib.authorsOf({ ...two, author: [...two.author, { literal: '欧阳娜娜' }] }), '王小明 等');
	assert.equal(lib.authorsOf({ author: [{ family: 'Smith', given: 'A.' }, { family: '王', given: '小明' }] }), 'Smith and 王小明');
	assert.equal(lib.firstAuthor({ author: [{ family: 'Wang', given: 'Xiaoming' }] }), 'Wang');
});

test('long Chinese names fit into 255 bytes', () => {
	const name = lib.cleanName('关于城市更新'.repeat(40), 100);
	assert.ok(new TextEncoder().encode(name).length <= 180);
	assert.ok(name.startsWith('关于城市更新') && !name.includes('\u{fffd}'));
	assert.ok(new TextEncoder().encode(lib.fileName(1, 9, { title: '𠮷'.repeat(90) })).length <= 255);
});

test('the Chinese interface sorts by pinyin', () => {
	const list = [source('张', '三', 'c'), source('陈', '一', 'b'), source('王', '五', 'a')];
	lib.setLanguage('zh');
	assert.deepEqual(lib.sortSources(list, 'author', (x) => x).map(lib.firstAuthor), ['陈一', '王五', '张三']);
});

test('full-width citation numbers are read', () => {
	assert.deepEqual(lib.printedNumbers('［1，3～5］'), [1, 3, 4, 5]);
	assert.deepEqual(lib.printedNumbers('[1、2]'), [1, 2]);
});

test('Chinese text is right in the pack, in both languages, without a font of the computer', async () => {
	const texts = ['王小明 (2024). 城市桥梁检测：方法、数据与“误差”（2020—2023）. 示例学报.', '陈龑、赵㛃、孙堃 (2021). 臺灣濕地鳥類調查與棲地變遷. 示例生態學報.', '欧阳娜娜 (2023). ' + '关于既有建筑外墙保温材料耐久性能的研究'.repeat(4) + '.'];
	const files = { a: await pdf('First'), b: await pdf('Second') };
	const sources = [{ number: 1, files: ['a'], text: texts[0] }, { number: 2, files: ['b'], text: texts[1] }, { number: 3, files: [], text: texts[2], problem: 'X' }];
	const words = { en: ['Index', 'Sources with a problem', 'p. 4', '附件 1 | page 4', 'Reference pack.pdf', 'Cover'], zh: ['目录', '有问题的文献', '第 4 页', '附件 1 | 第 4 页', '文献合集.pdf', '封面'] };
	for (const language of ['en', 'zh']) {
		lib.setLanguage(language);
		const { result, written } = await pack(sources, files, { title: '许可申请材料汇编', subtitle: '虚构示例', label: '附件', language });
		assert.deepEqual(result.warnings, []);
		const seen = await inspect(only(written));
		const [index, problems, place, stamp, name, cover] = words[language];
		assert.equal(seen.pages.length, 5);
		assert.ok(flat(seen.pages[0].text).includes('许可申请材料汇编'));
		const list = flat(seen.pages[1].text);
		for (const text of [index, place, ...texts]) assert.ok(list.includes(flat(text)), `${text} in ${list}`);
		assert.ok(flat(seen.pages[2].text).includes(flat(problems)));
		assert.ok(flat(seen.pages[3].text).includes(flat(stamp)), seen.pages[3].text);
		assert.deepEqual([...written.keys()], [name]);
		assert.equal(seen.bookmarks[0].title, cover);
		assert.ok(seen.bookmarks.some((mark) => mark.title.startsWith(`1. ${texts[0]}`) && mark.page === 4));
		assert.deepEqual(seen.pages[1].links.map((link) => link.page), [4, 5]);
		assert.ok(only(written).length < 200_000, 'only the characters in use are embedded');
	}
});

test('no line starts with a Chinese comma or full stop', async () => {
	const files = { a: await pdf('First') };
	const { written } = await pack([{ number: 1, files: ['a'], text: '城市，更新，'.repeat(25) }], files);
	const items = (await inspect(only(written))).pages[1].items.filter((item) => /[城市更新，]/.test(item.text));
	assert.ok(items.length > 1);
	for (const { text } of items) assert.doesNotMatch(text, /^，/);
});

test('Chinese texts of the CSV, the Word index, errors and the license check', async () => {
	lib.setLanguage('zh');
	const entry = { number: 1, data: source('王', '小明', '研究'), files: [{ name: '001_王小明_2024.pdf' }], problem: '' };
	assert.ok(lib.indexCsv([entry]).includes('编号,作者,年份,标题,出处,DOI,文件,备注\r\n1,王小明,2024,研究,示例学报,,001_王小明_2024.pdf,'));
	const xml = strFromU8(unzipSync(lib.indexDocx([entry], [{ number: 1, part: 2, page: 5, pages: 1, problem: '' }], { title: '汇编', subtitle: '', parts: 2, letter: false }))['word/document.xml']);
	for (const text of ['汇编', '王小明 (2024). 研究. 示例学报.', '第 2 部分，第 5 页']) assert.ok(xml.includes(text), text);
	assert.throws(() => lib.readDocument(new Uint8Array([1])), /这不是普通的/);
	assert.match((await lib.verifyLicense('', null)).message, /请先粘贴/);
	assert.equal(lib.defaults().label, '文献');
});

test('every text in the window exists, and no Chinese text was forgotten', async () => {
	const [page, script] = await Promise.all(['../static/content/dialog.xhtml', '../src/core/i18n.ts'].map((name) => readFile(new URL(name, import.meta.url), 'utf8')));
	const [en, zh] = script.split('const zh: Texts');
	const block = (text) => new Set([...text.slice(text.indexOf('window: {'), text.indexOf('pickDocument')).matchAll(/^\t\t(\w+):/gm)].map((match) => match[1]));
	const used = new Set([...page.matchAll(/data-t(?:-[a-z-]+)?="(\w+)"/g)].map((match) => match[1]));
	assert.deepEqual([...used].sort(), [...block(en)].sort());
	assert.deepEqual([...block(zh)].sort(), [...block(en)].sort());
});
