import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { DOMParser } from '@xmldom/xmldom';
import { strFromU8, unzipSync } from 'fflate';
import { csl, inspect, lib, pack, pdf, protectedPdf } from './helpers.mjs';

const only = (written) => [...written.values()][0];
const range = (n) => Array.from({ length: n }, (_, i) => i + 1);

test('every index link and bookmark opens the first page of the right source', async () => {
	const files = Object.fromEntries(await Promise.all(range(45).map(async (n) => [`f${n}`, await pdf(`Body${n}x`, { pages: (n % 3) + 1 })])));
	const { result, written } = await pack(range(45).map((number) => ({ number, files: [`f${number}`] })), files);
	const seen = await inspect(only(written));
	const first = (n) => seen.pages.findIndex((page) => page.text.includes(`Body${n}x page 1`)) + 1;
	const links = seen.pages.slice(0, first(1) - 1).flatMap((page) => page.links);
	assert.equal(links.length, 45);
	assert.deepEqual(links.map((link) => link.page), range(45).map(first));
	assert.deepEqual(result.sources.map((source) => source.page), range(45).map(first));
	const marks = seen.bookmarks.filter((mark) => /^\d+\./.test(mark.title));
	assert.deepEqual(marks.map((mark) => mark.page), range(45).map(first));
	assert.deepEqual(seen.bookmarks.slice(0, 2).map((mark) => [mark.title, mark.page]), [['Cover', 1], ['Index', 2]]);
	// The printed page number in the index and in the stamp is the real one.
	const index = seen.pages.slice(1, first(1) - 1).map((page) => page.text).join(' ');
	for (const n of range(45)) assert.match(index, new RegExp(`Invented title ${n}\\..*?p\\. ${first(n)}\\b`));
	seen.pages.forEach((page, i) => {
		const n = /Body(\d+)x/.exec(page.text)?.[1];
		if (n) assert.ok(page.text.includes(`Ref ${n} | page ${i + 1}`), page.text);
	});
});

test('the stamp is upright in the top right corner of turned, cropped and landscape pages', async () => {
	const shapes = [{ rotate: 0 }, { rotate: 90 }, { rotate: 180 }, { rotate: 270 }, { rotate: 0, crop: [50, 60, 400, 500] }, { rotate: 90, crop: [50, 60, 400, 500] }, { size: [842, 595] }, { size: [2000, 3000] }, { size: [200, 200] }];
	const files = Object.fromEntries(await Promise.all(shapes.map(async (shape, i) => [`f${i + 1}`, await pdf('Body', shape)])));
	const { written } = await pack(shapes.map((_, i) => ({ number: i + 1, files: [`f${i + 1}`] })), files);
	const seen = await inspect(only(written));
	shapes.forEach((shape, i) => {
		const page = seen.pages.at(i - shapes.length);
		const stamp = page.items.find((item) => item.text.startsWith(`Ref ${i + 1} `));
		assert.ok(stamp, JSON.stringify(shape));
		const [x, y] = stamp.at;
		assert.ok(x > page.width * 0.5 && x < page.width - 20, `x ${x} of ${page.width} ${JSON.stringify(shape)}`);
		assert.ok(y > 0 && y < page.height * 0.12, `y ${y} of ${page.height} ${JSON.stringify(shape)}`);
		const angle = Math.round((Math.atan2(stamp.transform[1], stamp.transform[0]) * 180) / Math.PI);
		assert.equal((angle + 360) % 360, shape.rotate ?? 0);
	});
});

test('protected, damaged, cut, empty and missing files are left out and named, the rest stays correct', async () => {
	const good = await pdf('Good', { pages: 2 });
	const files = { good, protected: await protectedPdf(), text: new TextEncoder().encode('<html>not a pdf</html>'), cut: good.slice(0, good.length / 3), none: new Uint8Array(), last: await pdf('Last') };
	const names = ['good', 'protected', 'text', 'cut', 'none', 'gone', 'last'];
	files.junk = new Uint8Array([...files.last, ...new TextEncoder().encode('\n'.repeat(3000))]);
	const { result, written } = await pack([...names.map((name, i) => ({ number: i + 1, files: [name] })), { number: 8, files: [], problem: 'No PDF in Zotero' }], files);
	const problem = (n) => result.sources[n - 1].problem;
	assert.equal(problem(1), '');
	assert.match(problem(2), /protected/);
	for (const n of [3, 4, 5]) assert.match(problem(n), /damaged/, names[n - 1]);
	assert.match(problem(6), /could not be opened/);
	assert.equal(problem(7), '');
	assert.equal(problem(8), 'No PDF in Zotero');
	const seen = await inspect(only(written));
	const list = seen.pages.find((page) => page.text.includes('Sources with a problem'));
	for (const n of [2, 3, 4, 5, 6, 8]) assert.ok(list.text.includes(`Invented title ${n}.`), `source ${n} in the list`);
	assert.ok(!list.text.includes('Invented title 1.'));
	const junk = await pack([{ number: 1, files: ['junk'] }], files);
	assert.equal(junk.result.sources[0].problem, '', 'text after the end of a PDF is harmless');
	assert.ok(seen.pages[result.sources[6].page - 1].text.includes('Last page 1'));
	assert.ok(seen.bookmarks.some((mark) => mark.title === 'Sources with a problem'));
});

test('nothing is written when no file can be used', async () => {
	const { result, written } = await pack([{ number: 1, files: ['x'] }], {});
	assert.equal(result.parts.length, 0);
	assert.equal(written.size, 0);
	assert.match(result.sources[0].problem, /could not be opened/);
});

test('a size limit gives parts with correct page numbers, and no source is cut', async () => {
	const noise = (n) => Uint8Array.from({ length: n }, (_, i) => (i * 7919 + (i >> 3) * 31 + n) & 255);
	const { PDFDocument } = await import('@cantoo/pdf-lib');
	const files = {};
	for (const n of range(7)) {
		const doc = await PDFDocument.load(await pdf(`Body${n}x`, { pages: 2 }));
		const stream = doc.context.register(doc.context.stream(noise(300_000 + n)));
		const { PDFName } = await import('@cantoo/pdf-lib');
		doc.getPage(0).node.set(PDFName.of('Extra'), stream);
		files[`f${n}`] = await doc.save();
	}
	const limit = 1_400_000;
	const { result, written } = await pack(range(7).map((number) => ({ number, files: [`f${number}`] })), files, { maxBytes: limit });
	assert.ok(result.parts.length >= 3, String(result.parts.length));
	assert.deepEqual([...written.keys()], result.parts.map((part) => part.name));
	const parts = await Promise.all([...written.values()].map(inspect));
	for (const part of result.parts) assert.ok(part.size <= limit, `${part.name} ${part.size}`);
	for (const source of result.sources) {
		const pages = parts[source.part - 1].pages;
		assert.ok(pages[source.page - 1].text.includes(`Body${source.number}x page 1`));
		assert.ok(pages[source.page].text.includes(`Body${source.number}x page 2`));
		// Every part has the full index.
		for (const part of parts) assert.match(part.pages[1].text, new RegExp(`title ${source.number}\\..*?part ${source.part}, p\\. ${source.page}\\b`));
	}
	assert.deepEqual(result.warnings, []);
	const single = await pack([{ number: 1, files: ['f1'] }], files, { maxBytes: 100_000 });
	assert.match(single.result.warnings[0], /Source 1 alone is larger/);
});

test('planParts keeps the order and gives large files a part of their own', () => {
	assert.deepEqual(lib.planParts([3, 3, 3, 20, 1, 1], 6), [[0, 1], [2], [3], [4, 5]]);
	assert.deepEqual(lib.planParts([], 6), []);
});

test('web links stay, links inside the article go, and no hidden page copies are added', async () => {
	const file = await pdf('Body', { pages: 3, links: true });
	const { written } = await pack([{ number: 1, files: ['f'] }], { f: file });
	const seen = await inspect(only(written));
	assert.deepEqual(seen.pages.slice(-3).map((page) => page.links), [[{ url: 'https://example.com/' }], [{ url: 'https://example.com/' }], [{ url: 'https://example.com/' }]]);
	const { PDFDocument, PDFPageLeaf } = await import('@cantoo/pdf-lib');
	const doc = await PDFDocument.load(only(written));
	assert.equal(doc.context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFPageLeaf).length, doc.getPageCount());
});

test('several files for one source, long lists, letter paper and odd letters', async () => {
	const files = { a: await pdf('First'), b: await pdf('Second') };
	const long = 'Très long titre Łódź Ελλάδα Київ '.repeat(20) + 'https://example.com/' + 'x'.repeat(300);
	const sources = [{ number: 1, files: ['a', 'b'], text: long }, { number: 2, files: [], text: '山田 (2020). 例. שלום עולם', problem: 'No PDF in Zotero' }];
	const { result, written } = await pack(sources, files, { letter: true, title: 'T '.repeat(200) });
	const seen = await inspect(only(written));
	assert.deepEqual([seen.pages[0].width, seen.pages[0].height], [612, 792]);
	assert.equal(result.sources[0].pages, 2);
	assert.ok(seen.pages[1].text.includes('Łódź Ελλάδα Київ'));
	assert.match(result.warnings.join(), /Some letters cannot be shown/);
	assert.ok(seen.pages.at(-1).text.includes('Second'));
});

test('the source bytes are never changed', async () => {
	const file = await pdf('Body', { pages: 2, links: true });
	const before = file.slice();
	await pack([{ number: 1, files: ['f'] }], { f: file });
	assert.deepEqual(file, before);
});

test('the Word index is valid XML and shows part, page and problems', async () => {
	const sources = [{ number: 1, data: csl(1, { title: 'A & B < C' }), files: [], problem: '' }, { number: 2, data: csl(2), files: [], problem: 'No PDF in Zotero' }];
	const packed = [{ number: 1, part: 2, page: 14, pages: 3, problem: '' }];
	const bytes = lib.indexDocx(sources, packed, { title: 'T & T', subtitle: 'S', parts: 2, letter: true });
	const parts = unzipSync(bytes);
	for (const data of Object.values(parts)) new DOMParser({ onError: (level, message) => assert.fail(message) }).parseFromString(strFromU8(data), 'application/xml');
	const text = strFromU8(parts['word/document.xml']);
	for (const wanted of ['T &amp; T', 'A &amp; B &lt; C', 'Part 2, page 14', 'Not in the pack', 'No PDF in Zotero']) assert.ok(text.includes(wanted), wanted);
	const one = strFromU8(unzipSync(lib.indexDocx(sources, [{ ...packed[0], part: 1 }], { title: 'T', subtitle: '', parts: 1, letter: false }))['word/document.xml']);
	assert.ok(one.includes('>Page 14<'));
});

test('no placeholder is forgotten in a release', { skip: !process.env.RELEASE }, async () => {
	const text = await readFile(new URL('../src/core/license.ts', import.meta.url), 'utf8');
	assert.doesNotMatch(text, /_TODO/);
});
