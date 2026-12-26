import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PDFDocument, PDFName, PDFString, StandardFonts, degrees } from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';
import { DOMParser } from '@xmldom/xmldom';
import { build } from 'esbuild';
import { strToU8, zipSync } from 'fflate';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

globalThis.DOMParser = DOMParser;

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const cache = path.join(root, 'node_modules', '.cache');
await mkdir(cache, { recursive: true });
const bundle = path.join(cache, `reference-pack-test-${process.pid}.mjs`);
await build({ entryPoints: [path.join(root, 'tests/entry.ts')], bundle: true, format: 'esm', platform: 'node', packages: 'external', outfile: bundle, logLevel: 'error' });
export const lib = await import(pathToFileURL(bundle).href);

const noto = (name) => readFile(path.join(root, 'node_modules/@expo-google-fonts/noto-sans', name));
export const fonts = {
	regular: new Uint8Array(await noto('400Regular/NotoSans_400Regular.ttf')),
	bold: new Uint8Array(await noto('700Bold/NotoSans_700Bold.ttf')),
	chinese: new Uint8Array(await readFile(path.join(root, 'node_modules/@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf'))),
	loadFallback: async () => null,
};

// ---- Word files ----

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const esc = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export const run = (inner) => `<w:r>${inner}</w:r>`;
export const para = (...inner) => `<w:p>${inner.join('')}</w:p>`;

/** A field as Word writes it. The code is cut into pieces, as Word does with long codes. */
export function field(code, shown = 'x', pieces = 3) {
	const size = Math.ceil(code.length / pieces);
	const parts = Array.from({ length: pieces }, (_, i) => code.slice(i * size, (i + 1) * size));
	return (
		run('<w:fldChar w:fldCharType="begin"/>') +
		parts.map((part) => run(`<w:instrText xml:space="preserve">${esc(part)}</w:instrText>`)).join('') +
		run('<w:fldChar w:fldCharType="separate"/>') + run(`<w:t>${esc(shown)}</w:t>`) + run('<w:fldChar w:fldCharType="end"/>')
	);
}

export const uri = (key) => `http://zotero.org/users/local/abcd1234/items/${key}`;
export const csl = (n, extra = {}) => ({ id: n, type: 'article-journal', title: `Invented title ${n}`, author: [{ family: `Author${n}`, given: 'A.' }], issued: { 'date-parts': [[2000 + (n % 25)]] }, 'container-title': 'Journal of Examples', ...extra });
export const key = (n) => `KEY${String(n).padStart(5, '0')}`;
export const citationCode = (numbers, printed = '') =>
	` ADDIN ZOTERO_ITEM CSL_CITATION ${JSON.stringify({ citationID: 'x', properties: { plainCitation: printed }, citationItems: numbers.map((n) => ({ id: n, uris: [uri(key(n))], itemData: csl(n) })) })} `;

export function docx(body, { footnotes = '', custom = {} } = {}) {
	const files = {
		'word/document.xml': `<w:document xmlns:w="${W}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><w:body>${body}</w:body></w:document>`,
		'docProps/custom.xml': `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">${Object.entries(custom).map(([name, value], i) => `<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="${i + 2}" name="${name}"><vt:lpwstr>${esc(value)}</vt:lpwstr></property>`).join('')}</Properties>`,
	};
	if (footnotes) files['word/footnotes.xml'] = `<w:footnotes xmlns:w="${W}">${footnotes}</w:footnotes>`;
	return zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])));
}

// ---- PDFs ----

export async function pdf(text, { pages = 1, rotate = 0, size = [595, 842], crop = null, links = false } = {}) {
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const list = Array.from({ length: pages }, () => doc.addPage(size));
	list.forEach((page, i) => {
		page.drawText(`${text} page ${i + 1}`, { x: 100, y: 300, size: 14, font });
		page.setRotation(degrees(rotate));
		if (crop) page.setCropBox(...crop);
		if (links) {
			const web = doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], A: { S: 'URI' } });
			web.lookup(PDFName.of('A')).set(PDFName.of('URI'), PDFString.of('https://example.com/'));
			const inside = doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [60, 0, 90, 50], Dest: [list.at(-1).ref, 'Fit'] });
			for (const link of [web, inside]) page.node.addAnnot(doc.context.register(link));
		}
	});
	return doc.save();
}

export async function protectedPdf() {
	const doc = await PDFDocument.create();
	doc.addPage().drawText('Secret');
	doc.encrypt({ ownerPassword: 'owner', userPassword: '' });
	return doc.save();
}

/** Reads a PDF with a different program (PDF.js) and gives texts, links and bookmarks with page numbers. */
export async function inspect(bytes) {
	const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0, useSystemFonts: false, standardFontDataUrl: `${root.split(path.sep).join('/')}/node_modules/pdfjs-dist/standard_fonts/` });
	const doc = await task.promise;
	const pageOf = async (dest) => (await doc.getPageIndex(dest[0])) + 1;
	const pages = [];
	for (let i = 1; i <= doc.numPages; i++) {
		const page = await doc.getPage(i);
		const { items } = await page.getTextContent();
		const viewport = page.getViewport({ scale: 1 });
		const links = [];
		for (const link of await page.getAnnotations()) links.push(link.dest ? { page: await pageOf(link.dest), rect: link.rect } : { url: link.url });
		pages.push({
			text: items.map((item) => item.str).join(' '),
			items: items.map((item) => ({ text: item.str, at: viewport.convertToViewportPoint(item.transform[4], item.transform[5]), transform: item.transform })),
			width: viewport.width,
			height: viewport.height,
			links,
		});
	}
	const bookmarks = [];
	for (const entry of (await doc.getOutline()) ?? []) bookmarks.push({ title: entry.title, page: await pageOf(entry.dest) });
	const result = { pages, bookmarks };
	await task.destroy();
	return result;
}

export const options = (changes = {}) => ({ title: 'Test pack', subtitle: 'Invented sources', label: 'Ref', letter: false, maxBytes: 0, date: '2026-12-25', language: 'en', ...changes });

/** Builds a pack from files in memory. files: { name: bytes }. */
export async function pack(sources, files, changes = {}, fontFiles = fonts) {
	const written = new Map();
	const steps = [];
	const result = await lib.buildPack(
		sources.map((source) => ({ text: `Author${source.number} (2024). Invented title ${source.number}.`, problem: '', ...source, files: (source.files ?? []).map((name) => ({ path: name, size: files[name]?.length ?? 0 })) })),
		options(changes),
		fontFiles,
		fontkit,
		{
			read: async (name) => {
				if (!files[name]) throw new Error('missing');
				return files[name].slice();
			},
			write: async (name, bytes) => void written.set(name, bytes),
			progress: (done, total, text) => steps.push([done, total, text]),
		},
	);
	return { result, written, steps };
}
