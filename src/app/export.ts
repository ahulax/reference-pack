import type { Problem } from '../core/check';
import { indexCsv } from '../core/csv';
import { describe } from '../core/describe';
import { t } from '../core/i18n';
import { indexDocx, reportDocx } from '../core/index-docx';
import { DRAFT_LENGTH, WINDOWS_PATH, folderFor } from '../core/names';
import type { PackOptions, PackResult } from '../core/pack';
import type { Source } from '../core/types';
import { UserError } from '../core/types';
import type { PackReply, PackRequest } from './messages';

export type Progress = (done: number, total: number, text: string) => void;

export class Cancelled extends Error {}

const FALLBACK_FONTS = {
	mac: ['/System/Library/Fonts/Supplemental/Arial Unicode.ttf'],
	win: ['C:\\Windows\\Fonts\\simhei.ttf', 'C:\\Windows\\Fonts\\malgun.ttf'],
	other: ['/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf'],
};

/**
 * Runs an export in a temporary folder next to the result. The folder gets its real name only when everything is
 * done, so a cancelled or failed export leaves nothing behind and never touches older files.
 */
async function inNewFolder(zotero: ZoteroApi, parent: string, name: string | null, work: (folder: string) => Promise<void>): Promise<string> {
	if (name === null) throw new UserError(t.folderTooDeep);
	const draft = PathUtils.join(parent, `.reference-pack-${crypto.randomUUID()}`.slice(0, DRAFT_LENGTH));
	await IOUtils.makeDirectory(draft);
	try {
		await work(draft);
		for (let i = 1; ; i++) {
			const target = PathUtils.join(parent, i === 1 ? name : `${name} (${i})`);
			if (await IOUtils.exists(target)) continue;
			if (zotero.isWin) await moveFiles(draft, target);
			else await IOUtils.move(draft, target);
			return target;
		}
	} catch (error) {
		await remove(draft);
		if (error instanceof DOMException && /NoSpace|disk/i.test(`${error.name} ${error.message}`)) throw new UserError(t.diskFull);
		throw error;
	}
}

/**
 * Windows cannot rename a folder while another program, such as a virus scanner, reads a file in it, and a failed
 * rename leaves the files in two places. So the files move one by one, and a busy file is tried again for 10 seconds.
 */
async function moveFiles(from: string, to: string): Promise<void> {
	await IOUtils.makeDirectory(to, { ignoreExisting: false });
	try {
		for (const file of await IOUtils.getChildren(from)) {
			for (let i = 1; ; i++) {
				try {
					await IOUtils.move(file, PathUtils.join(to, PathUtils.filename(file)));
					break;
				} catch (error) {
					if (i === 40) throw error;
					await new Promise((resolve) => setTimeout(resolve, 250));
				}
			}
		}
	} catch (error) {
		await remove(to);
		throw error;
	}
	await remove(from);
}

/** A stopped worker can still finish one write, so try more than once. */
async function remove(folder: string): Promise<void> {
	for (let i = 0; i < 20; i++) {
		try {
			await IOUtils.remove(folder, { recursive: true, ignoreAbsent: true });
		} catch {
			// Tried again below.
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
		if (!(await IOUtils.exists(folder))) return;
	}
}

const longestPath = (zotero: ZoteroApi): number => (zotero.isWin ? WINDOWS_PATH : Infinity);

export async function exportFiles(zotero: ZoteroApi, sources: Source[], parent: string, name: string, progress: Progress, signal: AbortSignal): Promise<string> {
	const files = sources.flatMap((source) => source.files);
	const target = folderFor(name, parent, [t.csvFile, ...files.map((file) => file.name)], t.filesFolder, longestPath(zotero));
	return inNewFolder(zotero, parent, target, async (folder) => {
		for (const [i, file] of files.entries()) {
			if (signal.aborted) throw new Cancelled();
			progress(i, files.length, t.copying(file.name));
			const copy = PathUtils.join(folder, file.name);
			await IOUtils.copy(file.path, copy);
			// Windows does not delete read-only files, so Cancel could not remove a copy of one. Some network drives refuse this.
			await IOUtils.setWindowsAttributes?.(copy, { readOnly: false }).catch(() => undefined);
		}
		await IOUtils.writeUTF8(PathUtils.join(folder, t.csvFile), indexCsv(sources));
		if (signal.aborted) throw new Cancelled();
	});
}

async function loadFont(name: string): Promise<Uint8Array> {
	const response = await fetch(`chrome://reference-pack/content/${name}`);
	return new Uint8Array(await response.arrayBuffer());
}

function runWorker(request: PackRequest, progress: Progress, signal: AbortSignal): Promise<PackResult> {
	return new Promise((resolve, reject) => {
		const worker = new ChromeWorker('chrome://reference-pack/content/worker.js');
		const stop = (): void => {
			worker.terminate();
			signal.removeEventListener('abort', cancel);
		};
		const cancel = (): void => {
			stop();
			reject(new Cancelled());
		};
		signal.addEventListener('abort', cancel);
		worker.addEventListener('message', ({ data }: MessageEvent<PackReply>) => {
			if (data.kind === 'progress') {
				progress(data.done, data.total, data.text);
				return;
			}
			stop();
			if (data.kind === 'done') resolve(data.result);
			else reject(new Error(data.message));
		});
		worker.addEventListener('error', (event) => {
			stop();
			reject(new Error(event.message || t.workerStopped));
		});
		worker.postMessage(request);
	});
}

export interface PackSettings {
	options: PackOptions;
	wordIndex: boolean;
}

export async function exportPack(zotero: ZoteroApi, sources: Source[], parent: string, name: string, { options, wordIndex }: PackSettings, progress: Progress, signal: AbortSignal): Promise<{ folder: string; result: PackResult }> {
	const [regular, bold, chinese] = await Promise.all([loadFont('NotoSans-Regular.ttf'), loadFont('NotoSans-Bold.ttf'), loadFont('NotoSansSC-Regular.ttf')]);
	const fallbackFonts = zotero.isMac ? FALLBACK_FONTS.mac : zotero.isWin ? FALLBACK_FONTS.win : FALLBACK_FONTS.other;
	let result: PackResult | null = null;
	const target = folderFor(name, parent, [t.docxFile, t.pack.fileName(99, 99)], t.packFolder, longestPath(zotero));
	const folder = await inNewFolder(zotero, parent, target, async (draft) => {
		if (signal.aborted) throw new Cancelled();
		const list = sources.map((source) => ({
			number: source.number,
			text: describe(source.data),
			files: source.files.map(({ path, size }) => ({ path, size })),
			problem: source.problem,
		}));
		result = await runWorker({ sources: list, options, folder: draft, regular, bold, chinese, fallbackFonts }, progress, signal);
		if (!result.parts.length) throw new UserError(t.nothingUsable);
		if (wordIndex) {
			const { title, subtitle, letter } = options;
			await IOUtils.write(PathUtils.join(draft, t.docxFile), indexDocx(sources, result.sources, { title, subtitle, letter, parts: result.parts.length }));
		}
		if (signal.aborted) throw new Cancelled();
	});
	if (!result) throw new Error('No result');
	return { folder, result };
}

export async function exportReport(zotero: ZoteroApi, problems: Problem[], parent: string, name: string, texts: { title: string; lines: string[]; letter: boolean }, signal: AbortSignal): Promise<string> {
	const target = folderFor(name, parent, [t.check.file], t.check.folder, longestPath(zotero));
	return inNewFolder(zotero, parent, target, async (folder) => {
		await IOUtils.write(PathUtils.join(folder, t.check.file), reportDocx(problems, texts));
		if (signal.aborted) throw new Cancelled();
	});
}
