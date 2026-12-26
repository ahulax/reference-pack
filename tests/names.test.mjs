import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lib } from './helpers.mjs';

const label = (name) => `${name} - numbered files`;
const file = '001_International-Organization-for-Invented_2019.pdf';

test('folder names are cut so that Windows can open the files', () => {
	for (const name of ['A very long collection name '.repeat(6), '关于城市更新'.repeat(30), '𠮷'.repeat(90)]) {
		for (const depth of [3, 60, 120, 150, 165]) {
			const parent = 'C:\\'.padEnd(depth, 'x');
			const folder = lib.folderFor(name, parent, ['Index.csv', file], label, lib.WINDOWS_PATH);
			assert.ok(folder.endsWith(' - numbered files') && !/[. ] - /.test(folder.replace(' - numbered', '- numbered')), folder);
			assert.ok(`${parent}\\${folder} (99)\\${file}`.length <= 259, folder);
			assert.ok(folder.isWellFormed());
		}
	}
});

test('short names stay whole, and other systems have no path limit', () => {
	const deep = 'C:\\'.padEnd(150, 'x');
	assert.equal(lib.folderFor('Thesis', deep, [file], label, lib.WINDOWS_PATH), 'Thesis - numbered files');
	assert.equal(lib.folderFor('a'.repeat(200), deep, [file], label), label('a'.repeat(100)));
	assert.equal(lib.folderFor('...', '/tmp', [], label), 'Untitled - numbered files');
});

test('a folder that is too deep for Windows gives no name', () => {
	assert.equal(lib.folderFor('Thesis', 'C:\\'.padEnd(200, 'x'), [file], label, lib.WINDOWS_PATH), null);
	assert.equal(typeof lib.folderFor('Thesis', 'C:\\'.padEnd(200, 'x'), [file], label), 'string');
});
