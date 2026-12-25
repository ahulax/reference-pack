/**
 * Checks a real license key in the real app: unlock online, restart without internet, still unlocked, build one pack.
 *
 *   REF_KEY=... node scripts/real-key-test.mjs /path/to/Zotero.app
 *
 * The key is read from the environment only. It is never printed or written, and the script checks that Zotero did
 * not write it either. "--stub" tests this script itself with an invented answer instead of Gumroad.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from '@cantoo/pdf-lib';
import { unzipSync } from 'fflate';
import { removeFolder, startZotero } from './zotero.mjs';

const stub = process.argv.includes('--stub');
const app = process.argv.slice(2).find((text) => !text.startsWith('--'));
const key = stub ? 'STUB-KEY-FOR-THE-SCRIPT' : (process.env.REF_KEY ?? '').trim();
delete process.env.REF_KEY;
const fail = (text) => {
	console.error(text);
	process.exit(2);
};
if (!app) fail('Give the path of Zotero.app.');
if (!key) fail('Set REF_KEY first.');

const xpi = path.join(path.dirname(fileURLToPath(import.meta.url)), '../build/reference-pack.xpi');
const inside = Buffer.from(unzipSync(new Uint8Array(await readFile(xpi)))['content/dialog.js']).toString();
if (!stub && /(PRODUCT_ID|BUY_URL)_TODO/.test(inside)) fail('The build still has placeholders. Fill src/core/license.ts and run "npm run build".');

/** Runs inside Zotero. Opens the plugin window with the menu entry a user would press. */
async function openWindow() {
	const window = Zotero.getMainWindow();
	const menu = window.document.getElementById('menu_ToolsPopup');
	menu.dispatchEvent(new window.Event('popupshowing', { bubbles: true }));
	await sleep(500);
	menu.querySelector('[label="Reference Pack..."]').doCommand();
	for (let i = 0; i < 100; i++) {
		const windows = [...Services.wm.getEnumerator(null)];
		const found = windows.find((entry) => entry.referencePack);
		if (found) return found.referencePack.unlocked;
		await sleep(100);
	}
	throw new Error('The plugin window did not open');
}

async function unlock({ stub }) {
	const dialog = [...Services.wm.getEnumerator(null)].find((entry) => entry.referencePack);
	if (stub) Zotero.HTTP.request = async () => ({ status: 200, responseText: '{"success":true,"purchase":{}}' });
	dialog.document.getElementById('key').value = Services.env.get('REF_KEY');
	await dialog.referencePack.unlock();
	return { unlocked: dialog.referencePack.unlocked, message: dialog.document.getElementById('unlock-message').textContent };
}

async function build({ file, out }) {
	const online = await Zotero.HTTP.request('GET', 'https://api.gumroad.com/', { successCodes: false, errorDelayMax: 0 }).then((r) => r.status > 0, () => false);
	const collection = new Zotero.Collection();
	collection.name = 'Key test';
	await collection.saveTx();
	const item = new Zotero.Item('journalArticle');
	item.setField('title', 'Invented article');
	item.setCollections([collection.id]);
	await item.saveTx();
	await Zotero.Attachments.importFromFile({ file, parentItemID: item.id });
	const dialog = [...Services.wm.getEnumerator(null)].find((entry) => entry.referencePack);
	await dialog.referencePack.load({ kind: 'collection', id: collection.id });
	await dialog.referencePack.buildTo(out);
	return { online, message: dialog.document.getElementById('result-text').textContent };
}

async function filesWith(folder, text) {
	const found = [];
	for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile()) continue;
		const name = path.join(entry.parentPath, entry.name);
		const bytes = await readFile(name);
		if (bytes.includes(text) || bytes.includes(Buffer.from(text, 'utf16le'))) found.push(path.relative(folder, name));
	}
	return found;
}

const folder = await mkdtemp(path.join(tmpdir(), 'reference-pack-key-'));
let zotero;
try {
	if (stub) console.log('STUB: Gumroad is not asked. This does not test a real key.');
	zotero = await startZotero({ app, folder, xpi, online: !stub, env: { REF_KEY: key } });
	console.log(`Zotero ${zotero.version}`);
	assert.equal(await zotero.run(openWindow), false, 'A new profile must be locked');
	const answer = await zotero.run(unlock, { stub });
	assert.ok(answer.unlocked, `Not unlocked: ${answer.message}`);
	console.log('ok 1 the key unlocks');
	await zotero.stop();

	zotero = await startZotero({ app, folder, xpi, online: false });
	assert.equal(await zotero.run(openWindow), true, 'Locked again after the restart');
	const pdf = await PDFDocument.create();
	pdf.addPage().drawText('Invented page');
	const file = path.join(folder, 'invented.pdf');
	await writeFile(file, await pdf.save());
	const result = await zotero.run(build, { file, out: folder });
	assert.equal(result.online, false, 'The second start must have no internet');
	console.log('ok 2 still unlocked after a restart without internet');
	const pack = await PDFDocument.load(await readFile(path.join(folder, 'Key test - reference pack/Reference pack.pdf')));
	assert.equal(pack.getPageCount(), 3);
	console.log(`ok 3 pack built: ${result.message}`);
	await zotero.stop();
	assert.deepEqual(await filesWith(folder, key), [], 'Zotero wrote the key to these files');
	console.log('ok 4 the key is in no file');
} catch (error) {
	// The key is cut out, whatever the error says.
	console.error(`FAILED: ${String(error?.message ?? error).replaceAll(key, '[key]')}`);
	process.exitCode = 1;
} finally {
	await zotero?.stop();
	await removeFolder(folder);
}
