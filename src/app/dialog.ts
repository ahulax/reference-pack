import type { CheckResult } from '../core/check';
import { describe } from '../core/describe';
import type { Language } from '../core/i18n';
import { languageOf, setLanguage, t } from '../core/i18n';
import { buyOffer, verifyLicense } from '../core/license';
import type { SortOrder } from '../core/order';
import type { PackResult } from '../core/pack';
import type { Source } from '../core/types';
import { UserError } from '../core/types';
import { checkSources } from './check';
import type { Progress } from './export';
import { Cancelled, exportFiles, exportPack, exportReport } from './export';
import type { Preset } from './presets';
import { readPreset, readPresets, writePresets } from './presets';
import type { Loaded, Origin } from './sources';
import { NOTHING, loadSources } from './sources';

const PREFS = 'extensions.reference-pack.';
/** Without a license, a pack holds the first sources that have a PDF. */
const SAMPLE_SOURCES = 3;
/** Without a license, the check shows the details of the first problems. */
const FREE_PROBLEMS = 5;

const byId = <K extends keyof HTMLElementTagNameMap>(tag: K, id: string): HTMLElementTagNameMap[K] => {
	const element = document.getElementById(id);
	if (element?.localName !== tag) throw new Error(`Missing ${tag} #${id}`);
	return element as HTMLElementTagNameMap[K];
};

/** Fills in the fixed texts. "data-t" is the text of an element, "data-t-placeholder" and so on are attributes. */
function showTexts(): void {
	document.documentElement.lang = t.htmlLang;
	const text = (key: string | null): string => {
		const found = (t.window as Record<string, string>)[key ?? ''];
		if (found === undefined) throw new Error(`Missing text ${key}`);
		return found;
	};
	for (const element of document.querySelectorAll('[data-t]')) element.textContent = text(element.getAttribute('data-t'));
	for (const name of ['placeholder', 'aria-label']) {
		for (const element of document.querySelectorAll(`[data-t-${name}]`)) element.setAttribute(name, text(element.getAttribute(`data-t-${name}`)));
	}
}

class Dialog {
	busy = false;
	private origin: Origin = { kind: 'none' };
	private loaded: Loaded = NOTHING;
	/** The result of the check while the window shows it. */
	private checked: CheckResult | null = null;
	private presets: Map<string, Preset>;
	private stop: AbortController | null = null;
	private folder = '';

	constructor(
		private readonly zotero: ZoteroApi,
		private readonly language: Language,
	) {
		showTexts();
		this.presets = readPresets(this.pref('presets'));
		this.fill(readPreset(this.parse(this.pref('last'))));
		this.showPresets('');
		this.showLicense();
		this.on('button', 'choose', 'click', () => this.choose());
		this.on('select', 'sort', 'change', () => this.load(this.origin));
		this.on('input', 'all-files', 'change', () => this.load(this.origin));
		this.on('button', 'export-files', 'click', async () => {
			const parent = await this.pick(t.pickFilesFolder);
			if (parent) await this.exportFilesTo(parent);
		});
		this.on('button', 'check', 'click', async () => {
			if (this.checked) this.showSources();
			else await this.check();
			// The button was disabled for a moment, so the keyboard would start at the top again.
			byId('button', 'check').focus();
		});
		this.on('button', 'save-report', 'click', async () => {
			const parent = await this.pick(t.check.pickFolder);
			if (parent) await this.reportTo(parent);
		});
		this.on('form', 'pack', 'submit', async () => {
			const parent = await this.pick(t.pickPackFolder);
			if (parent) await this.buildTo(parent);
		});
		this.on('button', 'sample', 'click', async () => {
			const parent = await this.pick(t.pickPackFolder);
			if (parent) await this.sampleTo(parent);
		});
		this.on('form', 'unlock', 'submit', () => this.unlock());
		byId('button', 'buy').textContent = buyOffer().label;
		this.on('button', 'buy', 'click', () => this.zotero.launchURL(buyOffer().url));
		this.on('button', 'cancel', 'click', () => this.cancel());
		this.on('button', 'reveal', 'click', () => this.zotero.File.reveal(this.folder));
		this.on('select', 'presets', 'change', () => {
			const preset = this.presets.get(byId('select', 'presets').value);
			if (preset) this.fill(preset);
		});
		this.on('button', 'save-preset', 'click', () => this.savePreset());
		this.on('button', 'delete-preset', 'click', () => {
			if (this.presets.delete(byId('select', 'presets').value)) this.storePresets('');
		});
		addEventListener('unload', () => this.cancel());
	}

	private on<K extends 'button' | 'select' | 'input' | 'form'>(tag: K, id: string, event: string, run: () => unknown): void {
		byId(tag, id).addEventListener(event, (e) => {
			e.preventDefault();
			void Promise.resolve().then(run).catch((error: unknown) => this.fail(error));
		});
	}

	private pref(name: string): unknown {
		return this.zotero.Prefs.get(PREFS + name, true);
	}

	private setPref(name: string, value: string | boolean): void {
		this.zotero.Prefs.set(PREFS + name, value, true);
	}

	private parse(json: unknown): unknown {
		try {
			return JSON.parse(typeof json === 'string' ? json : '');
		} catch {
			return null;
		}
	}

	get unlocked(): boolean {
		return this.pref('unlocked') === true;
	}

	private async pick(title: string): Promise<string | null> {
		const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
		const picker = new FilePicker();
		picker.init(window, title, picker.modeGetFolder);
		return (await picker.show()) === picker.returnOK ? picker.file : null;
	}

	private async choose(): Promise<void> {
		const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
		const picker = new FilePicker();
		picker.init(window, t.pickDocument, picker.modeOpen);
		picker.appendFilter(t.wordDocuments, '*.docx');
		if ((await picker.show()) === picker.returnOK) await this.load({ kind: 'document', path: picker.file });
	}

	/** Shows the sources of a document, a collection or a selection. */
	async load(origin: Origin): Promise<void> {
		if (this.busy) return;
		this.origin = origin;
		if (origin.kind === 'none') return;
		this.setBusy(true);
		byId('section', 'result').hidden = true;
		byId('p', 'summary').textContent = t.reading;
		byId('label', 'sort-row').hidden = origin.kind === 'document';
		try {
			const sort = byId('select', 'sort').value as SortOrder;
			this.loaded = await loadSources(this.zotero, origin, sort, byId('input', 'all-files').checked);
			this.showSources();
		} catch (error) {
			this.loaded = NOTHING;
			this.showSources();
			byId('p', 'summary').textContent = this.explain(error);
		} finally {
			this.setBusy(false);
		}
	}

	/** Checks the sources as they are now, so the Word file and Zotero are read again. */
	async check(): Promise<void> {
		if (this.busy) return;
		await this.load(this.origin);
		if (!this.loaded.sources.length) return;
		this.setBusy(true);
		byId('p', 'summary').textContent = t.check.checking;
		try {
			this.checked = await checkSources(this.zotero, this.loaded);
			this.showCheck();
		} catch (error) {
			this.showSources();
			this.fail(error);
		} finally {
			this.setBusy(false);
		}
	}

	/** Shows the list of sources, or the results of the check in its place. */
	private showList(checked: CheckResult | null): void {
		this.checked = checked;
		byId('table', 'source-table').hidden = !!checked;
		byId('div', 'check-results').hidden = !checked;
		byId('button', 'save-report').hidden = !checked?.problems.length || !this.unlocked;
		byId('button', 'check').textContent = checked ? t.check.back : t.window.check;
		byId('div', 'list').setAttribute('aria-label', checked ? t.check.results : t.window.sources);
		byId('div', 'list').scrollTop = 0;
	}

	private showCheck(): void {
		if (!this.checked) return;
		const { counts, problems, sources } = this.checked;
		this.showList(this.checked);
		const shown = this.unlocked ? problems : problems.slice(0, FREE_PROBLEMS);
		byId('p', 'summary').textContent = t.check.found(this.loaded.name, problems.length, sources);
		this.list('check-counts', [...counts].map(([check, n]) => t.check.count(t.check.names[check], n)));
		[...counts.values()].forEach((n, i) => byId('ul', 'check-counts').children[i]?.classList.toggle('found', n > 0));
		const offer = this.unlocked || !problems.length ? '' : problems.length > shown.length ? t.check.firstOnes(shown.length, problems.length) : t.check.allFree;
		const notes = [offer, counts.has('retracted') ? '' : t.check.noRetractions].filter(Boolean);
		byId('div', 'check-note').replaceChildren(...notes.map((note) => this.line(note)));
		byId('table', 'problem-table').hidden = !problems.length;
		const rows = shown.map((problem) => {
			const row = document.createElement('tr');
			for (const lines of [problem.sources, [problem.text], [problem.advice]]) {
				const cell = document.createElement('td');
				cell.append(...lines.map((line) => this.line(line)));
				row.append(cell);
			}
			if (problem.places[0]) row.firstElementChild?.append(this.line(problem.places[0], 'place'));
			return row;
		});
		byId('tbody', 'problems').replaceChildren(...rows);
	}

	private line(text: string, kind = ''): HTMLDivElement {
		const line = document.createElement('div');
		line.textContent = text;
		line.className = kind;
		return line;
	}

	private showSources(): void {
		const { name, sources, notices } = this.loaded;
		this.showList(null);
		const withPdf = sources.filter((source) => source.files.length).length;
		byId('p', 'summary').textContent = t.summary(name, sources.length, withPdf);
		this.list('notices', notices);
		const rows = sources.map((source) => {
			const row = document.createElement('tr');
			const status = source.problem || (source.files.length > 1 ? t.severalFiles(source.files.length) : t.ready);
			for (const text of [String(source.number), describe(source.data), status]) {
				const cell = document.createElement('td');
				cell.textContent = text;
				row.append(cell);
			}
			if (source.problem) row.lastElementChild?.classList.add('bad');
			return row;
		});
		byId('tbody', 'rows').replaceChildren(...rows);
	}

	private list(id: string, texts: string[]): void {
		byId('ul', id).replaceChildren(
			...texts.map((text) => {
				const item = document.createElement('li');
				item.textContent = text;
				return item;
			}),
		);
	}

	private setBusy(busy: boolean): void {
		this.busy = busy;
		const { sources } = this.loaded;
		for (const element of document.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button, input, select')) element.disabled = busy;
		for (const id of ['export-files', 'check']) byId('button', id).disabled = busy || !sources.length;
		for (const id of ['build', 'sample']) byId('button', id).disabled = busy || !sources.some((source) => source.files.length);
		byId('button', 'cancel').disabled = false;
	}

	/** Runs one export with a progress bar and a Cancel button. */
	private async run(work: (sources: Source[], name: string, progress: Progress, signal: AbortSignal) => Promise<{ folder: string; text: string; notes: string[] }>): Promise<void> {
		if (this.busy) return;
		const { sources, name } = this.loaded;
		this.stop = new AbortController();
		this.setBusy(true);
		byId('section', 'result').hidden = true;
		byId('section', 'working').hidden = false;
		const progress: Progress = (done, total, text) => {
			byId('progress', 'progress').value = total ? done / total : 0;
			byId('span', 'step').textContent = text;
		};
		progress(0, 1, t.starting);
		try {
			const { folder, text, notes } = await work(sources, name, progress, this.stop.signal);
			this.folder = folder;
			this.showResult(text, notes);
		} catch (error) {
			this.fail(error);
		} finally {
			this.stop = null;
			byId('section', 'working').hidden = true;
			this.setBusy(false);
		}
	}

	private showResult(text: string, notes: string[]): void {
		byId('p', 'result-text').textContent = text;
		this.list('result-notes', notes);
		byId('button', 'reveal').hidden = !this.folder;
		byId('section', 'result').hidden = false;
	}

	private explain(error: unknown): string {
		if (error instanceof Cancelled) return t.cancelled;
		if (error instanceof UserError) return error.message;
		this.zotero.logError(error);
		return t.failed(error instanceof Error ? error.message : String(error));
	}

	private fail(error: unknown): void {
		this.folder = '';
		this.showResult(this.explain(error), []);
	}

	cancel(): void {
		this.stop?.abort();
	}

	async exportFilesTo(parent: string): Promise<void> {
		await this.run(async (sources, name, progress, signal) => {
			const folder = await exportFiles(this.zotero, sources, parent, name, progress, signal);
			const files = sources.reduce((sum, source) => sum + source.files.length, 0);
			const problems = sources.filter((source) => source.problem).length;
			return { folder, text: t.savedFiles(files), notes: problems ? [t.problemsInFiles(problems)] : [] };
		});
	}

	async buildTo(parent: string): Promise<void> {
		if (!this.unlocked) {
			this.showLicense();
			return;
		}
		const form = this.read();
		this.setPref('last', JSON.stringify({ ...form, title: '', subtitle: '' }));
		await this.run(async (sources, name, progress, signal) => {
			const options = {
				title: form.title.trim() || name,
				subtitle: form.subtitle.trim(),
				label: form.label.trim(),
				letter: form.letter,
				maxBytes: form.limit * 1_000_000,
				date: this.today(),
				language: this.language,
			};
			const { folder, result } = await exportPack(this.zotero, sources, parent, name, { options, wordIndex: form.wordIndex }, progress, signal);
			return { folder, text: this.packText(result), notes: this.packNotes(result) };
		});
	}

	/** Builds the whole pack with the first few sources, so that people see what they buy. */
	async sampleTo(parent: string): Promise<void> {
		await this.run(async (sources, name, progress, signal) => {
			const some = sources.filter((source) => source.files.length).slice(0, SAMPLE_SOURCES);
			const options = { title: name, subtitle: t.sampleLine(some.length), label: t.pack.label, letter: false, maxBytes: 0, date: this.today(), language: this.language };
			const { folder, result } = await exportPack(this.zotero, some, parent, t.sampleName(name), { options, wordIndex: true }, progress, signal);
			return { folder, text: `${this.packText(result)} ${t.sampleDone(some.length, sources.length)}`, notes: this.packNotes(result) };
		});
	}

	async reportTo(parent: string): Promise<void> {
		const { checked } = this;
		if (!this.unlocked || !checked) return;
		const { counts, problems } = checked;
		await this.run(async (sources, name, progress, signal) => {
			progress(0, 1, t.check.saving);
			const summary = [...counts].map(([check, n]) => t.check.count(t.check.names[check], n)).join(' | ');
			const lines = [this.today(), t.check.found(name, problems.length, sources.length), summary, counts.has('retracted') ? '' : t.check.noRetractions].filter(Boolean);
			const texts = { title: t.check.title(name), lines, letter: byId('select', 'paper').value === 'letter' };
			const folder = await exportReport(this.zotero, problems, parent, name, texts, signal);
			return { folder, text: t.check.saved(problems.length), notes: [] };
		});
	}

	private today(): string {
		return new Date().toLocaleDateString(t.date, { dateStyle: 'long' });
	}

	private packText({ parts }: PackResult): string {
		const pages = parts.reduce((sum, part) => sum + part.pages, 0);
		const size = parts.reduce((sum, part) => sum + part.size, 0) / 1_000_000;
		return t.savedPack(parts.length, pages, size < 10 ? size.toFixed(1) : String(Math.round(size)));
	}

	private packNotes({ sources, warnings }: PackResult): string[] {
		return [...sources.filter((source) => source.problem).map((source) => t.sourceProblem(source.number, source.problem)), ...warnings];
	}

	private showLicense(): void {
		byId('form', 'unlock').hidden = this.unlocked;
		byId('form', 'pack').hidden = !this.unlocked;
		byId('span', 'paid-tag').textContent = this.unlocked ? t.unlocked : t.price;
	}

	async unlock(): Promise<void> {
		const message = byId('p', 'unlock-message');
		const button = byId('button', 'unlock-button');
		button.disabled = true;
		message.textContent = t.checkingKey;
		try {
			const result = await verifyLicense(byId('input', 'key').value, async (url, body) => {
				const response = await this.zotero.HTTP.request('POST', url, {
					body,
					headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
					successCodes: false,
					responseType: 'text',
					errorDelayMax: 0,
					// The key must not appear in the debug log that users share for support.
					logBodyLength: 0,
				});
				if (!response.status) throw new Error('No connection');
				return { status: response.status, text: response.responseText };
			});
			if (result.unlocked) {
				this.setPref('unlocked', true);
				// Write it to disk now, so that a crash does not lock the plugin again.
				Services.prefs.savePrefFile(null);
			}
			message.textContent = result.message;
			if (result.unlocked) {
				byId('input', 'key').value = '';
				this.showLicense();
				this.showCheck();
				this.folder = '';
				this.showResult(result.message, []);
			}
		} finally {
			button.disabled = false;
		}
	}

	private read(): Preset {
		return {
			title: byId('input', 'pack-title').value,
			subtitle: byId('input', 'subtitle').value,
			label: byId('input', 'label').value,
			letter: byId('select', 'paper').value === 'letter',
			limit: Math.min(1000, Math.max(0, Math.floor(Number(byId('input', 'limit').value) || 0))),
			wordIndex: byId('input', 'word-index').checked,
		};
	}

	private fill(preset: Preset): void {
		byId('input', 'pack-title').value = preset.title;
		byId('input', 'subtitle').value = preset.subtitle;
		byId('input', 'label').value = preset.label;
		byId('select', 'paper').value = preset.letter ? 'letter' : 'a4';
		byId('input', 'limit').value = preset.limit ? String(preset.limit) : '';
		byId('input', 'word-index').checked = preset.wordIndex;
	}

	private savePreset(): void {
		const name = byId('input', 'preset-name').value.trim() || byId('select', 'presets').value;
		if (!name) {
			byId('input', 'preset-name').focus();
			return;
		}
		this.presets.set(name, this.read());
		this.storePresets(name);
		byId('input', 'preset-name').value = '';
	}

	private storePresets(selected: string): void {
		this.setPref('presets', writePresets(this.presets));
		this.showPresets(selected);
	}

	private showPresets(selected: string): void {
		const select = byId('select', 'presets');
		select.replaceChildren(
			...['', ...this.presets.keys()].map((name) => {
				const option = document.createElement('option');
				option.value = name;
				option.textContent = name || t.noPreset;
				return option;
			}),
		);
		select.value = selected;
	}
}

declare global {
	interface Window {
		referencePack?: Dialog;
		arguments?: [{ Zotero: ZoteroApi; source: Origin }];
	}
}

const input = window.arguments?.[0];
if (input) {
	const language = languageOf(input.Zotero.locale);
	setLanguage(language);
	window.referencePack = new Dialog(input.Zotero, language);
	void window.referencePack.load(input.source);
}
