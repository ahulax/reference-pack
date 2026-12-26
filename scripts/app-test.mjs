/**
 * Tests the plugin in the real Zotero, in English and in Simplified Chinese: the free export, the check, the full export and Cancel.
 *
 *   node scripts/app-test.mjs /path/to/Zotero.app        (macOS)
 *   node scripts/app-test.mjs "C:\Program Files\Zotero\zotero.exe"
 *
 * Run "npm run build" first. The license answer is invented, no real key is used. On Windows and Linux use a test machine.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { citationCode, docx, field, inspect, para, pdf } from '../tests/helpers.mjs';
import { openWindow, removeFolder, startZotero, unlock } from './zotero.mjs';

const app = process.argv[2];
if (!app) {
	console.error('Give the path of Zotero.');
	process.exit(2);
}
const xpi = path.join(path.dirname(fileURLToPath(import.meta.url)), '../build/reference-pack.xpi');
const flat = (text) => text.replace(/\s/g, '');

const ITEMS = [
	{ last: 'Smith', first: 'Anna', year: '2019', title: 'Invented bridges', pages: 3, readOnly: true },
	{ last: '王', first: '小明', year: '2020', title: '城市桥梁检测研究', pages: 2 },
	{ last: 'AC/DC: "Lab" <A|B>?*\\', year: '2021', title: 'Über Brücken: a/b?', pages: 1 },
	{ last: 'Nofile', first: 'N.', year: '2022', title: '=SUM(1,2)', pages: 0 },
];
const COLLECTION = 'Thesis: 第1章 / "final"?.';

const WORDS = {
	'en-US': {
		files: 'Thesis 第1章 final - numbered files', pack: 'Thesis 第1章 final - reference pack',
		csv: 'Index.csv', docx: 'Index.docx', pdf: 'Reference pack.pdf',
		head: 'No.,Authors,Year,Title,Published in,DOI,File,Note', noPdf: 'No PDF in Zotero',
		check: { folder: 'Paper to check - source check', file: 'Source check.docx', typed: '(Jones, 2019)', head: ['Source', 'Problem', 'What to do'], retracted: 'Marked as retracted in Zotero', first: 'first 5 of 8', found: 'Paper to check: 8 problems found in 6 sources. These checks do not replace your own reading.', none: 'Good: no problems found in 1 source. These checks do not replace your own reading.' },
		index: 'Index', stamp: (n, page) => `Ref ${n} | page ${page}`, cancelled: 'Cancelled. Nothing was saved.',
	},
	'zh-CN': {
		files: 'Thesis 第1章 final - 编号文件', pack: 'Thesis 第1章 final - 文献合集',
		csv: '清单.csv', docx: '目录.docx', pdf: '文献合集.pdf',
		head: '编号,作者,年份,标题,出处,DOI,文件,备注', noPdf: null,
		check: { folder: 'Paper to check - 文献检查', file: '文献检查.docx', typed: '（李小华，2019）', head: ['文献', '问题', '处理方法'], retracted: '在 Zotero 中被标记为已撤稿', first: '8 个问题中的前 5 个', found: 'Paper to check：检查了 6 篇文献，发现 8 个问题。这些检查不能代替您自己的通读。', none: 'Good：检查了 1 篇文献，未发现问题。这些检查不能代替您自己的通读。' },
		index: '目录', stamp: (n, page) => `文献 ${n} | 第 ${page} 页`, cancelled: null,
	},
};

/** The functions below run inside Zotero. */
async function makeItems({ items, name }) {
	const collection = new Zotero.Collection();
	collection.name = name;
	await collection.saveTx();
	const stored = [];
	for (const { last, first, year, title, file } of items) {
		const item = new Zotero.Item('journalArticle');
		item.setField('title', title);
		item.setField('date', year);
		item.setCreators([first ? { creatorType: 'author', lastName: last, firstName: first } : { creatorType: 'author', name: last, fieldMode: 1 }]);
		item.setCollections([collection.id]);
		await item.saveTx();
		if (file) stored.push(await (await Zotero.Attachments.importFromFile({ file, parentItemID: item.id })).getFilePathAsync());
	}
	return { id: collection.id, stored, uris: collection.getChildItems().map((item) => Zotero.URI.getItemURI(item)) };
}

async function act({ load, sort, files, pack, sample, cancel }) {
	const window = [...Services.wm.getEnumerator(null)].find((entry) => entry.referencePack);
	const dialog = window.referencePack;
	const text = (id) => window.document.getElementById(id).textContent;
	if (sort) window.document.getElementById('sort').value = sort;
	if (load) await dialog.load(load);
	const work = files ? dialog.exportFilesTo(files) : pack ? dialog.buildTo(pack) : sample ? dialog.sampleTo(sample) : null;
	if (cancel) {
		// Cancel only after the first file is there.
		const drafts = async () => (await IOUtils.getChildren(files ?? pack)).filter((entry) => PathUtils.filename(entry).startsWith('.reference-pack-'));
		for (let i = 0; i < 2000; i++) {
			const [draft] = await drafts();
			if (draft && (await IOUtils.getChildren(draft)).length) break;
			await sleep(1);
		}
		dialog.cancel();
	}
	await work;
	return { summary: text('summary'), result: text('result-text'), notes: text('result-notes'), offered: !window.document.getElementById('pack').hidden };
}

/** Makes six sources with problems and one good source. Gives their data as Zotero writes it into a Word file. */
async function makeProblems() {
	const good = new Zotero.Collection();
	good.name = 'Good';
	await good.saveTx();
	const made = [];
	for (const [title, fields] of Object.entries({ Retracted: {}, Twice: { DOI: '10.1234/twice' }, 'Twice again': { DOI: '10.1234/TWICE' }, Undated: { date: '', DOI: 'doi:10.1234/x' }, Changed: {}, Deleted: {}, Good: {} })) {
		const item = new Zotero.Item('journalArticle');
		for (const [name, value] of Object.entries({ title, date: '2020', publicationTitle: 'Journal of Examples', ...fields })) item.setField(name, value);
		item.setCreators([{ creatorType: 'author', lastName: `${title.split(' ')[0]}son`, firstName: 'Anna' }]);
		if (title === 'Good') item.setCollections([good.id]);
		await item.saveTx();
		const itemData = Zotero.Utilities.Item.itemToCSLJSON(item);
		made.push({ id: item.id, uris: [Zotero.URI.getItemURI(item)], itemData });
		if (title === 'Changed') {
			item.setField('title', 'Changed later');
			await item.saveTx();
		}
		if (title === 'Deleted') {
			item.deleted = true;
			await item.saveTx();
		}
	}
	// Zotero checks new items for retractions a moment later. That comes first, so that it does not undo the invented one.
	await Zotero.Retractions.updateFromServer().catch(() => {});
	await Zotero.Retractions._checkQueuedItemsInternal();
	await Zotero.Retractions._addEntry(made[0].id, { doi: '10.1234/notice', reasons: [], urls: [] });
	return { made, good: good.id };
}

/** Presses "Check sources" like a user and reads the window. */
async function check({ load, ids, report }) {
	const window = [...Services.wm.getEnumerator(null)].find((entry) => entry.referencePack);
	const { document, referencePack: dialog } = window;
	const element = (id) => document.getElementById(id);
	const request = Zotero.HTTP.request;
	const requests = [];
	Zotero.HTTP.request = (...args) => {
		// Zotero downloads its public list of retractions by itself after the start.
		if (!args[1].endsWith('/retractions/list')) requests.push(args[1]);
		return request.apply(Zotero.HTTP, args);
	};
	const library = async () => JSON.stringify((await Zotero.Items.getAsync(ids)).map((item) => [item.toJSON(), item.version, item.synced]));
	const buttons = () => Object.fromEntries([...document.querySelectorAll('button')].filter((button) => button.getClientRects().length).map((button) => [button.id, Math.round(button.getBoundingClientRect().bottom)]));
	try {
		window.resizeTo(820, 620);
		await dialog.load(load);
		await sleep(300);
		const before = { library: await library(), buttons: buttons() };
		element('check').focus();
		element('check').click();
		for (let i = 0; i < 200 && (dialog.busy || element('check-results').hidden); i++) await sleep(50);
		await sleep(300);
		const texts = (selector) => [...document.querySelectorAll(selector)].map((entry) => entry.textContent);
		const result = {
			summary: element('summary').textContent,
			counts: texts('#check-counts li'),
			note: element('check-note').textContent,
			head: texts('#problem-table th'),
			rows: [...document.querySelectorAll('#problems tr')].map((row) => [...row.children].map((cell) => cell.textContent)),
			sourcesHidden: element('source-table').hidden,
			focused: document.activeElement.id,
			label: element('list').getAttribute('aria-label'),
			listHeight: Math.round(element('list').getBoundingClientRect().height),
			size: [window.innerWidth, window.innerHeight],
			before: before.buttons,
			after: buttons(),
			sameLibrary: before.library === (await library()),
			requests,
		};
		if (report) {
			await dialog.reportTo(report);
			result.saved = element('result-text').textContent;
		}
		element('check').click();
		for (let i = 0; i < 100 && element('source-table').hidden; i++) await sleep(50);
		result.back = !element('source-table').hidden && element('check-results').hidden && element('save-report').hidden;
		return result;
	} finally {
		Zotero.HTTP.request = request;
		window.resizeTo(860, 760);
	}
}

/** Reads a folder by its real names, as the file system gives them. */
const list = async (folder) => (await readdir(folder)).map((name) => name.normalize('NFC')).sort();

/** Word locks an open document against writing, but others may read it. */
const HOLD_AS_WORD = "$f = [IO.File]::Open($env:HOLD, 'Open', 'ReadWrite', 'Read'); 'ready'; [Console]::In.ReadLine() | Out-Null; $f.Close()";
/** Reads the first file of the export for two seconds. Some scanners let others rename the file in that time, some do not. */
const holdAsScanner = (share) => `'ready'; while (-not ($n = [IO.Directory]::GetDirectories($env:HOLD) | ForEach-Object { [IO.Directory]::GetFiles($_) } | Select-Object -First 1)) { }; $f = [IO.File]::Open($n, 'Open', 'Read', '${share}'); Start-Sleep 2; $f.Close(); 'held'`;

/** Runs one of the scripts above, on Windows only. Gives a function that ends it. */
async function hold(script, target) {
	if (process.platform !== 'win32') return async () => {};
	const child = spawn('powershell.exe', ['-NoProfile', '-Command', script], { env: { ...process.env, HOLD: target }, stdio: ['pipe', 'pipe', 'inherit'] });
	let output = '';
	child.stdout.on('data', (data) => (output += data));
	const ended = once(child, 'exit');
	while (!output.includes('ready')) {
		if (child.exitCode !== null) throw new Error('PowerShell stopped');
		await sleep(50);
	}
	return async () => {
		child.stdin.end('\n');
		await ended;
		if (script !== HOLD_AS_WORD) assert.match(output, /held/, 'The file was not held');
	};
}
async function testLanguage(language) {
	const words = WORDS[language];
	const folder = await mkdtemp(path.join(process.env.APP_TEST_DIR ?? tmpdir(), 'reference-pack-app-'));
	let zotero;
	let count = 0;
	const ok = (text) => console.log(`ok ${language} ${++count} ${text}`);
	const step = async (text, work) => {
		try {
			await work();
			ok(text);
		} catch (error) {
			console.error(`FAILED ${language}, ${text}: ${error?.stack ?? error}`);
			process.exitCode = 1;
		}
	};
	try {
		const parent = path.join(folder, 'My results 输出 文件夹');
		const incoming = path.join(folder, 'incoming');
		for (const name of [parent, incoming]) await mkdir(name);
		const items = [];
		for (const [i, item] of ITEMS.entries()) {
			const file = item.pages ? path.join(incoming, `source ${i + 1} 文献.pdf`) : null;
			if (file) await writeFile(file, await pdf(`Source ${i + 1}`, { pages: item.pages }));
			items.push({ ...item, file });
		}

		zotero = await startZotero({ app, folder, xpi, language, env: { REF_KEY: 'STUB-KEY-FOR-THE-SCRIPT' } });
		console.log(`Zotero ${zotero.version} on ${process.platform} ${process.arch}, ${language}`);
		assert.equal(await zotero.run(openWindow), false, 'A new profile must be locked');
		const { id, stored, uris } = await zotero.run(makeItems, { items, name: COLLECTION });
		const originals = await Promise.all(stored.map((file) => readFile(file)));
		await chmod(stored[0], 0o444);

		const free = await zotero.run(act, { load: { kind: 'collection', id }, sort: 'year', files: parent });
		console.log(free);
		const names = ['001_Smith_2019.pdf', '002_王小明_2020.pdf', '003_AC-DC-Lab-A-B_2021.pdf'];
		assert.deepEqual(await list(parent), [words.files]);
		assert.deepEqual(await list(path.join(parent, words.files)), [...names, words.csv].sort());
		for (const [i, name] of names.entries()) assert.ok(originals[i].equals(await readFile(path.join(parent, words.files, name))), name);
		const csv = await readFile(path.join(parent, words.files, words.csv));
		assert.deepEqual([...csv.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'Excel needs the byte order mark');
		const rows = csv.toString('utf8').slice(1).split('\r\n');
		assert.equal(rows[0], words.head);
		assert.equal(rows[1], '1,Smith,2019,Invented bridges,,,001_Smith_2019.pdf,');
		assert.equal(rows[2], '2,王小明,2020,城市桥梁检测研究,,,002_王小明_2020.pdf,');
		assert.ok(rows[4].startsWith(`4,Nofile,2022,"'=SUM(1,2)",,,,`), rows[4]);
		if (words.noPdf) assert.ok(rows[4].endsWith(words.noPdf));
		assert.equal(rows.length, 6);
		ok('free export: names, copies and CSV');

		await zotero.run(act, { pack: parent });
		assert.deepEqual(await list(parent), [words.files], 'Nothing is built without a key');
		const trial = path.join(folder, 'trial');
		await mkdir(trial);
		const extra = await zotero.run(makeItems, { items: [items[3], ...Array.from({ length: 5 }, (_, i) => ({ ...items[0], last: `Trial${i}` }))], name: 'Trial' });
		const tried = await zotero.run(act, { load: { kind: 'collection', id: extra.id }, sort: 'author', sample: trial });
		console.log(tried);
		assert.equal(tried.offered, false, 'The sample must not unlock');
		const [sampleFolder, ...others] = await list(trial);
		assert.deepEqual(others, []);
		assert.deepEqual(await list(path.join(trial, sampleFolder)), [words.docx, words.pdf].sort());
		assert.equal((await inspect(await readFile(path.join(trial, sampleFolder, words.pdf)))).pages.length, 2 + 9, 'Cover, index and three sources of three pages');
		await zotero.run(act, { load: { kind: 'collection', id }, sort: 'year' });
		ok('free sample: a whole pack with three sources, still locked');

		const { made, good } = await zotero.run(makeProblems);
		const ids = made.map((source) => source.id);
		const paper = path.join(incoming, 'Paper to check.docx');
		const code = ({ uris: address, itemData }) => field(` ADDIN ZOTERO_ITEM CSL_CITATION ${JSON.stringify({ properties: {}, citationItems: [{ uris: address, itemData }] })} `, '(cited)');
		const say = (words) => `<w:r><w:t xml:space="preserve">${words}</w:t></w:r>`;
		await writeFile(paper, docx(made.slice(0, 6).map((source, i) => para(say(`Claim ${i + 1} `), code(source), say(' in the text.'))).join('') + para(say(`Somebody typed this ${words.check.typed}.`))));
		const paperBytes = await readFile(paper);
		const loadPaper = { kind: 'document', path: paper };
		const checked = async (args) => {
			const seen = await zotero.run(check, { ids, ...args });
			console.log(seen);
			assert.deepEqual(seen.requests, [], 'The check must not use the network');
			assert.ok(seen.sameLibrary, 'The check must not change the library');
			assert.ok(paperBytes.equals(await readFile(paper)), 'The check must not change the Word file');
			assert.ok(seen.sourcesHidden && seen.back, 'One button shows the results and goes back');
			assert.equal(seen.focused, 'check', 'The keyboard stays at the button');
			for (const id of Object.keys(seen.before)) assert.ok(seen.after[id] <= Math.max(seen.before[id], seen.size[1]), `${id} is still where it was`);
			return seen;
		};
		const counts = (seen) => seen.counts.map((entry) => Number(/\d+$/.exec(entry)[0]));
		await step('free check of a Word file: all counts and the first five problems', async () => {
			const seen = await checked({ load: loadPaper });
			assert.equal(seen.summary, words.check.found);
			assert.deepEqual(counts(seen), [1, 1, 1, 1, 1, 1, 1, 1]);
			assert.equal(seen.rows.length, 5);
			assert.ok(seen.note.includes(words.check.first), seen.note);
			assert.deepEqual(seen.head, words.check.head);
			assert.ok(seen.rows[0][0].includes('Retractedson (2020)') && seen.rows[0][0].includes('Claim 1 (cited) in the text.') && seen.rows[0][1] === words.check.retracted, seen.rows[0].join());
			for (const id of ['export-files', 'sample', 'buy', 'unlock-button', 'check']) assert.ok(seen.after[id] <= seen.size[1], `${id} is visible in a small window`);
			assert.equal(seen.after['save-report'], undefined, 'The report needs a license');
			await zotero.run(check, { ids, load: loadPaper, report: parent });
			assert.deepEqual(await list(parent), [words.files], 'No report without a key');
		});
		await step('free check of a collection without problems', async () => {
			const seen = await checked({ load: { kind: 'collection', id: good } });
			assert.equal(seen.summary, words.check.none);
			assert.deepEqual(counts(seen), [0, 0, 0, 0]);
			assert.deepEqual([seen.rows, seen.note], [[], '']);
		});
		await zotero.run(act, { load: { kind: 'collection', id }, sort: 'year' });

		assert.ok((await zotero.run(unlock, { stub: true })).unlocked);
		await step('full check: every problem and a Word report', async () => {
			const reports = path.join(folder, 'reports');
			await mkdir(reports);
			const seen = await checked({ load: loadPaper, report: reports });
			assert.equal(seen.rows.length, 8);
			assert.equal(seen.note, '');
			assert.ok(seen.rows[7][0].startsWith(words.check.typed), seen.rows[7][0]);
			assert.ok(seen.after['save-report'] <= seen.size[1]);
			assert.deepEqual(await list(reports), [words.check.folder]);
			assert.deepEqual(await list(path.join(reports, words.check.folder)), [words.check.file]);
			const xml = strFromU8(unzipSync(await readFile(path.join(reports, words.check.folder, words.check.file)))['word/document.xml']);
			assert.equal(xml.split('<w:tr>').length - 1, 9);
			for (const text of [...words.check.head, words.check.retracted, words.check.typed, 'Claim 6 (cited) in the text.', 'Changed later']) assert.ok(xml.includes(text), text);
		});
		await zotero.run(act, { load: { kind: 'collection', id }, sort: 'year' });
		const full = await zotero.run(act, { pack: parent });
		console.log(full);
		assert.deepEqual(await list(path.join(parent, words.pack)), [words.docx, words.pdf].sort());
		const seen = await inspect(await readFile(path.join(parent, words.pack, words.pdf)));
		assert.equal(seen.pages.length, 3 + 6, 'Cover, index, problems and six source pages');
		const index = flat(seen.pages[1].text);
		for (const text of [words.index, 'Smith(2019).Inventedbridges.', '王小明(2020).城市桥梁检测研究.', 'ÜberBrücken:a/b?']) assert.ok(index.includes(text), `${text} in ${index}`);
		assert.deepEqual(seen.pages[1].links.map((link) => link.page), [4, 7, 9]);
		assert.ok(flat(seen.pages[2].text).includes('=SUM(1,2)'));
		for (const [i, n] of [1, 1, 1, 2, 2, 3].entries()) assert.ok(flat(seen.pages[i + 3].text).includes(flat(words.stamp(n, i + 4))), seen.pages[i + 3].text);
		assert.ok(seen.pages[6].text.includes('Source 2 page 1'));
		const xml = strFromU8(unzipSync(await readFile(path.join(parent, words.pack, words.docx)))['word/document.xml']);
		assert.ok(xml.includes('王小明 (2020). 城市桥梁检测研究.'));
		ok('full export: pages, index, links, stamps and Word index');

		const before = await readFile(path.join(parent, words.pack, words.pdf));
		await zotero.run(act, { pack: parent });
		await zotero.run(act, { files: parent });
		const all = [words.files, `${words.files} (2)`, words.pack, `${words.pack} (2)`].sort();
		assert.deepEqual(await list(parent), all);
		assert.ok(before.equals(await readFile(path.join(parent, words.pack, words.pdf))));
		ok('a second export gets a new folder');

		// Enough files to be still busy when Cancel comes. The first ones are read-only.
		const many = await zotero.run(makeItems, { items: Array.from({ length: 150 }, (_, i) => ({ ...items[0], last: `Many${i}` })), name: 'Many' }, 300000);
		for (const file of many.stored) await chmod(file, 0o444);
		const loadMany = { kind: 'collection', id: many.id };
		await step('Cancel with read-only files leaves nothing behind', async () => {
			const cancelled = await zotero.run(act, { load: loadMany, files: parent, cancel: true });
			console.log(cancelled.result);
			if (words.cancelled) assert.equal(cancelled.result, words.cancelled);
			assert.deepEqual(await list(parent), all);
		});

		for (const share of ['ReadWrite, Delete', 'ReadWrite']) await step(`a virus scanner that still reads a new file does not stop the export (${share})`, async () => {
			const place = path.join(folder, `scanned ${share}`);
			await mkdir(place);
			const release = await hold(holdAsScanner(share), place);
			const scanned = await zotero.run(act, { load: loadMany, files: place });
			await release();
			console.log(scanned.result);
			assert.deepEqual(await list(place), [words.files.replace('Thesis 第1章 final', 'Many')]);
			assert.equal((await readdir(path.join(place, (await list(place))[0]))).length, 151);
		});

		await step('free export from a Word file that is open in Word', async () => {
			const document = path.join(incoming, 'My thesis 论文.docx');
			const cite = (n) => para(field(citationCode([n]).replace(/"uris":\[[^\]]*\]/, () => `"uris":[${JSON.stringify(uris[n - 1])}]`)));
			await writeFile(document, docx(cite(3) + cite(1)));
			const release = await hold(HOLD_AS_WORD, document);
			const cited = await zotero.run(act, { load: { kind: 'document', path: document }, files: parent });
			await release();
			console.log(cited.result);
			const fromWord = path.join(parent, words.files.replace('Thesis 第1章 final', 'My thesis 论文'));
			assert.deepEqual(await list(fromWord), ['001_Author3_2003.pdf', '002_Author1_2001.pdf', words.csv].sort());
			assert.ok(originals[2].equals(await readFile(path.join(fromWord, '001_Author3_2003.pdf'))));
		});

		// Most Windows programs open paths of up to 259 characters.
		await step('long names in a deep folder', async () => {
			const deep = path.join(folder, ...Array(9).fill('Deep folder 文件夹')).slice(0, 150).trim();
			await mkdir(deep, { recursive: true });
			const long = await zotero.run(makeItems, { items: [{ ...items[0], last: 'International Organization for Invented Standards', first: '' }], name: 'A very long collection name '.repeat(6) });
			const load = { kind: 'collection', id: long.id };
			console.log((await zotero.run(act, { load, files: deep })).result, (await zotero.run(act, { pack: deep })).result);
			const results = (await readdir(deep, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
			console.log(`Folder of ${deep.length} characters, longest result ${Math.max(...results.map((file) => file.length))}`);
			assert.equal(results.length, 4);
			if (process.platform !== 'win32') return;
			for (const file of results) assert.ok(file.length < 260, `${file.length} characters: ${file}`);
			const deeper = path.join(deep, 'x'.repeat(60));
			await mkdir(deeper);
			for (const work of [{ files: deeper }, { pack: deeper }]) {
				const { result } = await zotero.run(act, { load, ...work });
				assert.match(result, /too long for Windows|对 Windows 来说过长/);
			}
			assert.deepEqual(await readdir(deeper), []);
		});

		for (const [i, file] of stored.entries()) assert.ok(originals[i].equals(await readFile(file)), 'The PDFs in Zotero must not change');
		assert.deepEqual(zotero.messages, []);
		ok('no errors in Zotero, and its files did not change');
	} finally {
		await zotero?.stop();
		await removeFolder(folder);
	}
}

for (const language of Object.keys(WORDS)) {
	try {
		await testLanguage(language);
	} catch (error) {
		console.error(`FAILED ${language}: ${error?.stack ?? error}`);
		process.exitCode = 1;
	}
}
