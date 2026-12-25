import { copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { zipSync } from 'fflate';

const root = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(root, 'build', 'addon');
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(await readFile(path.join(root, 'static', 'manifest.json'), 'utf8'));
if (manifest.version !== version) throw new Error('package.json and static/manifest.json have different versions');

await rm(path.join(root, 'build'), { recursive: true, force: true });
await mkdir(path.join(out, 'content'), { recursive: true });
await cp(path.join(root, 'static'), out, { recursive: true });
const { metafile } = await build({
	entryPoints: { dialog: path.join(root, 'src/app/dialog.ts'), worker: path.join(root, 'src/app/worker.ts') },
	outdir: path.join(out, 'content'),
	bundle: true,
	format: 'iife',
	target: 'firefox140',
	minifySyntax: true,
	legalComments: 'none',
	metafile: true,
	absWorkingDir: root,
	logLevel: 'warning',
});
const fonts = path.join(root, 'node_modules/@expo-google-fonts/noto-sans');
await copyFile(path.join(fonts, '400Regular/NotoSans_400Regular.ttf'), path.join(out, 'content/NotoSans-Regular.ttf'));
await copyFile(path.join(fonts, '700Bold/NotoSans_700Bold.ttf'), path.join(out, 'content/NotoSans-Bold.ttf'));
await copyFile(path.join(root, 'node_modules/@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf'), path.join(out, 'content/NotoSansSC-Regular.ttf'));

// License texts of everything that is inside the plugin.
const packages = new Set(Object.keys(metafile.inputs).flatMap((file) => /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1] ?? []));
packages.add('@expo-google-fonts/noto-sans').add('@expo-google-fonts/noto-sans-sc');
const notices = [];
for (const name of [...packages].sort()) {
	const folder = path.join(root, 'node_modules', name);
	const { version: used, license, author } = JSON.parse(await readFile(path.join(folder, 'package.json'), 'utf8'));
	const files = (await readdir(folder)).filter((file) => /^(licen[cs]e|copying|notice)/i.test(file));
	const texts = await Promise.all(files.map((file) => readFile(path.join(folder, file), 'utf8')));
	if (!texts.length) {
		// Two small packages name their license only in package.json.
		if (license !== 'MIT') throw new Error(`No license text for ${name} (${license})`);
		const holder = String(author?.name ?? author ?? 'the authors').replace(/\s*<.*/, '');
		texts.push((await readFile(path.join(root, 'LICENSE'), 'utf8')).replace(/^Copyright.*$/m, `Copyright (c) ${holder}`));
	}
	notices.push(`${name} ${used} (${license})\n\n${texts.join('\n\n').trim()}`);
}
await writeFile(path.join(out, 'THIRD-PARTY-LICENSES.txt'), `${notices.join(`\n\n${'='.repeat(70)}\n\n`)}\n`);
await copyFile(path.join(root, 'LICENSE'), path.join(out, 'LICENSE'));

// A fixed date makes two builds of the same source identical.
const names = (await readdir(out, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => path.relative(out, path.join(entry.parentPath, entry.name))).sort();
const entries = {};
for (const name of names) entries[name.split(path.sep).join('/')] = [new Uint8Array(await readFile(path.join(out, name))), { mtime: new Date(2026, 0, 1) }];
const xpi = zipSync(entries, { level: 9 });
await writeFile(path.join(root, 'build', 'reference-pack.xpi'), xpi);

const { id, strict_min_version, strict_max_version } = manifest.applications.zotero;
const update = { addons: { [id]: { updates: [{ version, update_link: `${manifest.homepage_url}/releases/download/${version}/reference-pack.xpi`, applications: { zotero: { strict_min_version, strict_max_version } } }] } } };
await writeFile(path.join(root, 'build', 'update.json'), `${JSON.stringify(update, null, 2)}\n`);
console.log(`build/reference-pack.xpi ${(xpi.length / 1e6).toFixed(2)} MB, ${names.length} files`);
