import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lib } from './helpers.mjs';

test('presets survive saving, and broken settings are ignored', () => {
	const preset = { title: 'T', subtitle: '', label: 'Exhibit', letter: true, limit: 25, wordIndex: false };
	assert.deepEqual([...lib.readPresets(lib.writePresets(new Map([['Office', preset]])))], [['Office', preset]]);
	for (const bad of [undefined, '', '{', '{}', '[1,["a"]]']) assert.ok(lib.readPresets(bad) instanceof Map, String(bad));
	assert.deepEqual(lib.readPreset({ limit: -5, label: 7, letter: 'yes' }), lib.defaults());
});
