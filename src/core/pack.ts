import type { PDFPage } from '@cantoo/pdf-lib';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, rgb } from '@cantoo/pdf-lib';
import type { Language } from './i18n';
import { t } from './i18n';
import type { FontFiles } from './text';
import { TextWriter } from './text';
import { planParts } from './split';

export interface PackOptions {
	title: string;
	subtitle: string;
	/** The word before the number on each page, for example "Ref" or "Exhibit". */
	label: string;
	letter: boolean;
	/** Largest size of one PDF in bytes. 0 means one file. */
	maxBytes: number;
	date: string;
	language: Language;
}

export interface PackSource {
	number: number;
	text: string;
	files: { path: string; size: number }[];
	problem: string;
}

export interface PackedSource {
	number: number;
	part: number;
	/** First page in its part, counted from 1. 0 when the source is not in the pack. */
	page: number;
	pages: number;
	problem: string;
}

export interface PackResult {
	parts: { name: string; size: number; pages: number }[];
	sources: PackedSource[];
	warnings: string[];
}

export interface PackIo {
	read: (path: string) => Promise<Uint8Array>;
	write: (name: string, bytes: Uint8Array) => Promise<void>;
	progress: (done: number, total: number, text: string) => void;
}

/** Above this size one PDF may not fit in memory, so the pack is split even without a limit. */
const SAFE_BYTES = 1_000_000_000;
/** Room for the first pages, the fonts and the stamps. */
const RESERVE = 400_000;
const PER_SOURCE = 20_000;

const MARGIN = 56;
const TEXT = 10;
const LINE = 13;

interface Unit {
	source: PackSource;
	files: { path: string; pages: number }[];
	size: number;
	pages: number;
}

class Unusable extends Error {
	constructor(readonly path: string) {
		super(path);
	}
}

/** A download that stopped early has no end marker, or is shorter than its own header says. */
function isCut(bytes: Uint8Array): boolean {
	const text = (from: number, to: number): string => String.fromCharCode(...bytes.subarray(Math.max(0, from), to));
	const length = /\/Linearized\b[^>]*?\/L\s+(\d+)/.exec(text(0, 2048))?.[1];
	if (length && bytes.length < Number(length)) return true;
	for (let end = bytes.length; end > 0; end -= 8000) if (text(end - 8100, end).includes('startxref')) return false;
	return true;
}

/** Opens a PDF and says why it cannot go into the pack. */
async function open(bytes: Uint8Array): Promise<{ pdf: PDFDocument } | { problem: string }> {
	if (isCut(bytes)) return { problem: t.pack.damagedPdf };
	try {
		const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, parseSpeed: Infinity });
		if (pdf.isEncrypted) return { problem: t.pack.protectedPdf };
		const pages = pdf.getPages();
		if (!pages.length) return { problem: t.pack.damagedPdf };
		for (const page of pages) {
			const { width, height } = page.getMediaBox();
			if (!(width > 0 && height > 0)) return { problem: t.pack.damagedPdf };
			// A page whose text is gone would be an empty page in the pack.
			const contents = page.node.get(PDFName.of('Contents'));
			const list = pdf.context.lookup(contents);
			const pieces = list instanceof PDFArray ? list.asArray() : contents ? [contents] : [];
			if (pieces.some((piece) => !pdf.context.lookup(piece))) return { problem: t.pack.damagedPdf };
		}
		return { pdf };
	} catch {
		return { problem: t.pack.damagedPdf };
	}
}

/**
 * Links inside an article point at page objects of the old file. Copying them would add hidden copies of pages
 * and dead links, so only links to web addresses stay.
 */
function cleanPage(page: PDFPage): void {
	const { node } = page;
	for (const key of ['B', 'AA', 'StructParents']) node.delete(PDFName.of(key));
	const annotations = node.Annots();
	if (!annotations) return;
	const kept: PDFRef[] = [];
	for (let i = 0; i < annotations.size(); i++) {
		const raw = annotations.get(i);
		const annotation = node.context.lookup(raw);
		if (!(annotation instanceof PDFDict)) continue;
		const subtype = annotation.lookup(PDFName.of('Subtype'));
		const action = annotation.lookup(PDFName.of('A'));
		const web = action instanceof PDFDict && action.lookup(PDFName.of('S')) === PDFName.of('URI');
		if (subtype === PDFName.of('Link') && !web) continue;
		if (action && !web) annotation.delete(PDFName.of('A'));
		for (const key of ['P', 'AA', 'Dest', 'StructParent']) annotation.delete(PDFName.of(key));
		if (subtype === PDFName.of('Widget')) annotation.delete(PDFName.of('Parent'));
		kept.push(raw instanceof PDFRef ? raw : node.context.register(annotation));
	}
	node.set(PDFName.of('Annots'), node.context.obj(kept));
}

/** Writes "Ref 12, page 34" in the top right corner, as the reader sees the page. */
export function stampPage(page: PDFPage, writer: TextWriter, text: string): void {
	const media = page.getMediaBox();
	const crop = page.getCropBox();
	const left = Math.max(media.x, crop.x);
	const bottom = Math.max(media.y, crop.y);
	const right = Math.min(media.x + media.width, crop.x + crop.width);
	const top = Math.min(media.y + media.height, crop.y + crop.height);
	const [x, y, w, h] = right > left && top > bottom ? [left, bottom, right - left, top - bottom] : [media.x, media.y, media.width, media.height];
	const turn = ((page.getRotation().angle % 360) + 360) % 360;
	const sideways = turn === 90 || turn === 270;
	const [seenWidth, seenHeight] = sideways ? [h, w] : [w, h];
	const scale = Math.max(0.6, Math.min(seenWidth, seenHeight) / 600);
	const size = 9 * scale;
	const pad = 4 * scale;
	const boxWidth = writer.width(text, size, true) + pad * 2;
	const boxHeight = size + pad * 2;
	// Lower left corner of the box as seen by the reader.
	const seenX = Math.max(0, seenWidth - boxWidth - 12 * scale);
	const seenY = seenHeight - boxHeight - 10 * scale;
	const place = (px: number, py: number): { x: number; y: number } => {
		if (turn === 90) return { x: x + w - py, y: y + px };
		if (turn === 180) return { x: x + w - px, y: y + h - py };
		if (turn === 270) return { x: x + py, y: y + h - px };
		return { x: x + px, y: y + py };
	};
	const a = place(seenX, seenY);
	const b = place(seenX + boxWidth, seenY + boxHeight);
	page.drawRectangle({
		x: Math.min(a.x, b.x),
		y: Math.min(a.y, b.y),
		width: Math.abs(a.x - b.x),
		height: Math.abs(a.y - b.y),
		color: rgb(1, 1, 1),
		borderColor: rgb(0.35, 0.38, 0.42),
		borderWidth: 0.6 * scale,
	});
	writer.draw(page, text, { ...place(seenX + pad, seenY + pad + size * 0.18), size, bold: true, angle: turn });
}

interface IndexRow {
	source: PackSource;
	lines: string[];
}

interface Layout {
	indexPages: IndexRow[][];
	missingPages: IndexRow[][];
}

const paper = (letter: boolean): [number, number] => (letter ? [612, 792] : [595.28, 841.89]);

function layOut(writer: TextWriter, sources: PackSource[], missing: PackSource[], options: PackOptions, parts: number): Layout {
	const [width, height] = paper(options.letter);
	const pages = (list: PackSource[], text: (source: PackSource) => string, textWidth: number): IndexRow[][] => {
		const result: IndexRow[][] = [];
		let room = 0;
		for (const source of list) {
			const lines = writer.wrap(text(source), TEXT, textWidth, 4);
			const needed = lines.length * LINE + 7;
			if (needed > room) {
				result.push([]);
				room = height - MARGIN * 2 - 40;
			}
			result.at(-1)?.push({ source, lines });
			room -= needed;
		}
		return result;
	};
	return {
		indexPages: pages(sources, (source) => source.text, width - MARGIN * 2 - 40 - t.pack.placeWidth(parts)),
		missingPages: pages(missing, (source) => t.pack.listed(source.text, source.problem), width - MARGIN * 2 - 40),
	};
}

function addOutline(pdf: PDFDocument, entries: { title: string; page: PDFPage }[]): void {
	const { context } = pdf;
	const root = context.nextRef();
	const refs = entries.map(() => context.nextRef());
	entries.forEach(({ title, page }, i) => {
		const item = context.obj({ Parent: root, Dest: [page.ref, 'XYZ', null, null, null] });
		item.set(PDFName.of('Title'), PDFHexString.fromText(title));
		const before = refs[i - 1];
		const after = refs[i + 1];
		if (before) item.set(PDFName.of('Prev'), before);
		if (after) item.set(PDFName.of('Next'), after);
		context.assign(refs[i] as PDFRef, item);
	});
	const outline = context.obj({ Type: 'Outlines', Count: entries.length });
	outline.set(PDFName.of('First'), refs[0] as PDFRef);
	outline.set(PDFName.of('Last'), refs.at(-1) as PDFRef);
	context.assign(root, outline);
	pdf.catalog.set(PDFName.of('Outlines'), root);
	pdf.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
}

function addLink(page: PDFPage, target: PDFPage, box: [number, number, number, number]): void {
	const { context } = page.doc;
	const link = context.obj({ Type: 'Annot', Subtype: 'Link', Rect: box, Border: [0, 0, 0], Dest: [target.ref, 'XYZ', null, null, null] });
	page.node.addAnnot(context.register(link));
}

const shorten = (text: string, limit: number): string => (Array.from(text).length > limit ? `${Array.from(text).slice(0, limit).join('').trimEnd()}...` : text);

/** Joins the PDFs of all sources into one PDF, or several under a size limit. */
export async function buildPack(sources: PackSource[], options: PackOptions, fonts: FontFiles, fontkit: Parameters<PDFDocument['registerFontkit']>[0], io: PackIo): Promise<PackResult> {
	const problems = new Map<string, string>();
	const fileCount = sources.reduce((sum, source) => sum + source.files.length, 0);
	const total = fileCount * 2 + 1;
	let done = 0;

	// First look at every file: page counts are needed for the index, and problems for the list.
	const pageCounts = new Map<string, number>();
	for (const source of sources) {
		for (const { path } of source.files) {
			io.progress(done++, total, t.pack.checking(source.number));
			let bytes: Uint8Array;
			try {
				bytes = await io.read(path);
			} catch {
				problems.set(path, t.pack.missingPdf);
				continue;
			}
			const result = await open(bytes);
			if ('pdf' in result) pageCounts.set(path, result.pdf.getPageCount());
			else problems.set(path, result.problem);
		}
	}

	for (;;) {
		try {
			return await assemble();
		} catch (error) {
			// A file can look fine at first and still fail while its pages are copied. Leave it out and start again.
			if (!(error instanceof Unusable) || problems.has(error.path)) throw error;
			problems.set(error.path, t.pack.damagedPdf);
			done = fileCount;
		}
	}

	async function assemble(): Promise<PackResult> {
		const units: Unit[] = [];
		const missing: PackSource[] = [];
		for (const source of sources) {
			const good = source.files.filter(({ path }) => !problems.has(path));
			const files = good.map(({ path }) => ({ path, pages: pageCounts.get(path) ?? 0 }));
			const reasons = source.files.map(({ path }) => problems.get(path)).filter((text): text is string => text !== undefined);
			const problem = source.problem || t.pack.problems([...new Set(reasons)]);
			if (problem) missing.push({ ...source, problem });
			if (!files.length) continue;
			units.push({
				source,
				files,
				size: good.reduce((sum, file) => sum + file.size + PER_SOURCE, 0),
				pages: files.reduce((sum, file) => sum + file.pages, 0),
			});
		}
		if (!units.length) return { parts: [], sources: missing.map(({ number, problem }) => ({ number, part: 0, page: 0, pages: 0, problem })), warnings: [] };

		const limit = Math.min(options.maxBytes || SAFE_BYTES, SAFE_BYTES);
		const plan = planParts(units.map((unit) => unit.size), Math.max(1, limit - RESERVE)).map((part) => part.map((i) => units[i] as Unit));
		// Every text that will be drawn, so that the right fonts are ready.
		const texts = [options.title, options.subtitle, options.label, options.date, ...sources.map((source) => source.text), ...missing.map((source) => source.problem), ...Object.values(t.pack).map((text) => (typeof text === 'function' ? '' : String(text))), t.pack.stamp('', 1, 1), t.pack.part(1, 1), t.pack.facts(1, 1), t.pack.problemFacts(1), t.pack.place(1, 2, 1)];
		const warnings = new Set<string>();
		const result: PackResult = { parts: [], sources: [], warnings: [] };
		const places = new Map<number, PackedSource>();

		for (const [partIndex, part] of plan.entries()) {
			const pdf = await PDFDocument.create({ updateMetadata: false });
			pdf.registerFontkit(fontkit);
			const writer = await TextWriter.create(pdf, fonts, texts);
			const layout = layOut(writer, sources, missing, options, plan.length);
			// The first pages are the same length in every part, so all page numbers are known now.
			const front = 1 + layout.indexPages.length + layout.missingPages.length;
			if (partIndex === 0) {
				plan.forEach((unitsOfPart, index) => {
					let page = front + 1;
					for (const { source, pages } of unitsOfPart) {
						const problem = missing.find((entry) => entry.number === source.number)?.problem ?? '';
						places.set(source.number, { number: source.number, part: index + 1, page, pages, problem });
						page += pages;
					}
				});
			}
			const size = paper(options.letter);
			const frontPages = Array.from({ length: front }, () => pdf.addPage(size));
			const outline: { title: string; page: PDFPage }[] = [
				{ title: t.pack.cover, page: frontPages[0] as PDFPage },
				{ title: t.pack.index, page: frontPages[1] as PDFPage },
			];
			if (layout.missingPages.length) outline.push({ title: t.pack.problemList, page: frontPages[1 + layout.indexPages.length] as PDFPage });

			const starts = new Map<number, PDFPage>();
			for (const { source, files } of part) {
				for (const { path } of files) {
					io.progress(Math.min(done++, total - 1), total, t.pack.adding(source.number));
					try {
						const opened = await open(await io.read(path));
						if (!('pdf' in opened)) throw new Unusable(path);
						opened.pdf.getPages().forEach(cleanPage);
						const copies = await pdf.copyPages(opened.pdf, opened.pdf.getPageIndices());
						for (const page of copies) {
							pdf.addPage(page);
							stampPage(page, writer, t.pack.stamp(options.label, source.number, pdf.getPageCount()));
							if (!starts.has(source.number)) {
								starts.set(source.number, page);
								outline.push({ title: `${source.number}. ${shorten(source.text, 90)}`, page });
							}
						}
					} catch (error) {
						throw error instanceof Unusable ? error : new Unusable(path);
					}
				}
			}
			drawFront(frontPages, writer, layout, { sources, missing, places, starts, part: partIndex + 1, parts: plan.length, packed: units.length }, options);
			addOutline(pdf, outline);
			pdf.setTitle(t.pack.documentTitle(options.title, partIndex + 1, plan.length));
			pdf.setProducer('Reference Pack for Zotero');
			io.progress(Math.min(done, total - 1), total, t.pack.saving(partIndex + 1, plan.length));
			const bytes = await pdf.save({ objectsPerTick: Infinity, addDefaultPage: false, updateFieldAppearances: false });
			const name = t.pack.fileName(partIndex + 1, plan.length);
			await io.write(name, bytes);
			result.parts.push({ name, size: bytes.length, pages: pdf.getPageCount() });
			if (options.maxBytes && bytes.length > options.maxBytes) {
				warnings.add(part.length > 1 ? t.pack.partTooLarge(partIndex + 1) : t.pack.sourceTooLarge(part[0]?.source.number ?? 0));
			}
			if (writer.replaced) warnings.add(t.pack.lettersMissing);
		}
		result.sources = sources.map(({ number, problem }) => places.get(number) ?? { number, part: 0, page: 0, pages: 0, problem: missing.find((entry) => entry.number === number)?.problem ?? problem });
		result.warnings = [...warnings];
		return result;
	}
}

interface FrontData {
	sources: PackSource[];
	missing: PackSource[];
	places: Map<number, PackedSource>;
	starts: Map<number, PDFPage>;
	part: number;
	parts: number;
	packed: number;
}

function drawFront(pages: PDFPage[], writer: TextWriter, layout: Layout, data: FrontData, options: PackOptions): void {
	const [width, height] = paper(options.letter);
	const inner = width - MARGIN * 2;
	const cover = pages[0] as PDFPage;
	let y = height * 0.68;
	for (const line of writer.wrap(options.title, 26, inner, 4, true)) {
		writer.draw(cover, line, { x: MARGIN, y, size: 26, bold: true });
		y -= 34;
	}
	y -= 4;
	for (const line of writer.wrap(options.subtitle, 13, inner, 5)) {
		writer.draw(cover, line, { x: MARGIN, y, size: 13 });
		y -= 19;
	}
	y -= 16;
	const withProblem = data.missing.length;
	const facts = [
		data.parts > 1 ? t.pack.part(data.part, data.parts) : '',
		t.pack.facts(data.sources.length, data.packed),
		withProblem ? t.pack.problemFacts(withProblem) : '',
		options.date,
	];
	for (const fact of facts.filter(Boolean)) {
		writer.draw(cover, fact, { x: MARGIN, y, size: 11, gray: true });
		y -= 17;
	}

	const list = (rows: IndexRow[], page: PDFPage, title: string, where: ((source: PackSource) => string) | null): void => {
		writer.draw(page, title, { x: MARGIN, y: height - MARGIN - 8, size: 16, bold: true });
		let top = height - MARGIN - 40;
		for (const { source, lines } of rows) {
			const target = where ? data.starts.get(source.number) : undefined;
			writer.draw(page, String(source.number), { x: MARGIN, y: top, size: TEXT, bold: true });
			lines.forEach((line, i) => writer.draw(page, line, { x: MARGIN + 40, y: top - i * LINE, size: TEXT }));
			if (where) {
				const text = where(source);
				writer.draw(page, text, { x: width - MARGIN - writer.width(text, TEXT), y: top, size: TEXT, gray: !target });
			}
			if (target) addLink(page, target, [MARGIN - 4, top - (lines.length - 1) * LINE - 4, width - MARGIN + 4, top + TEXT]);
			top -= lines.length * LINE + 7;
		}
	};
	const place = (source: PackSource): string => {
		const found = data.places.get(source.number);
		return found ? t.pack.place(found.part, data.parts, found.page) : t.pack.noPlace;
	};
	layout.indexPages.forEach((rows, i) => {
		list(rows, pages[1 + i] as PDFPage, i ? t.pack.indexMore : t.pack.index, place);
	});
	layout.missingPages.forEach((rows, i) => {
		list(rows, pages[1 + layout.indexPages.length + i] as PDFPage, i ? t.pack.problemListMore : t.pack.problemList, null);
	});
}
