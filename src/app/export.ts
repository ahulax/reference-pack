import { indexCsv } from '../core/csv';
import { describe } from '../core/describe';
import { t } from '../core/i18n';
import { indexDocx } from '../core/index-docx';
import { cleanName } from '../core/names';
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
async function inNewFolder(parent: string, name: string, work: (folder: string) => Promise<void>): Promise<string> {
	const draft = PathUtils.join(parent, `.reference-pack-${crypto.randomUUID()}`);
	await IOUtils.makeDirectory(draft);
	try {
		await work(draft);
		for (let i = 1; ; i++) {
			const target = PathUtils.join(parent, i === 1 ? name : `${name} (${i})`);
			if (await IOUtils.exists(target)) continue;
			await IOUtils.move(draft, target);
			return target;
		}
	} catch (error) {
		await remove(draft);
		if (error instanceof DOMException && /NoSpace|disk/i.test(`${error.name} ${error.message}`)) throw new UserError(t.diskFull);
		throw error;
	}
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

const folderName = (name: string): string => cleanName(name, 100) || t.untitledFile;

export async function exportFiles(sources: Source[], parent: string, name: string, progress: Progress, signal: AbortSignal): Promise<string> {
	const files = sources.flatMap((source) => source.files);
	return inNewFolder(parent, t.filesFolder(folderName(name)), async (folder) => {
		for (const [i, file] of files.entries()) {
			if (signal.aborted) throw new Cancelled();
			progress(i, files.length, t.copying(file.name));
			await IOUtils.copy(file.path, PathUtils.join(folder, file.name));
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
	const folder = await inNewFolder(parent, t.packFolder(folderName(name)), async (draft) => {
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
