/** The few parts of Zotero that this plugin uses. */
declare interface ZoteroAttachment {
	isPDFAttachment(): boolean;
	getFilePathAsync(): Promise<string | false>;
}

declare interface ZoteroItem {
	id: number;
	deleted: boolean;
	isRegularItem(): boolean;
	getBestAttachments(): Promise<ZoteroAttachment[]>;
}

declare interface ZoteroCollection {
	name: string;
	getChildItems(asIDs: false, includeDeleted: false): ZoteroItem[];
	getDescendents(nested: false, type: 'collection', includeDeleted: false): { id: number }[];
}

declare interface CitationEngine {
	sys: { retrieveItem(id: string): unknown };
	updateItems(ids: string[]): void;
	updateUncitedItems(ids: string[]): void;
	makeBibliography(): [{ entry_ids: string[][] }, string[]] | false;
}

declare interface ZoteroStyle {
	title: string;
	hasBibliography: boolean;
	getCiteProc(locale: string, format: 'text'): CitationEngine;
}

declare interface ZoteroApi {
	/** For example "en-US" or "zh-CN". */
	locale: string;
	isMac: boolean;
	isWin: boolean;
	Items: { getAsync(ids: number[]): Promise<ZoteroItem[]>; loadDataTypes(items: ZoteroItem[]): Promise<void> };
	Collections: { getAsync(id: number): Promise<ZoteroCollection | false> };
	URI: { getURIItem(uri: string): Promise<ZoteroItem | false> | false };
	Relations: { replacedItemPredicate: string; getByPredicateAndObject(type: 'item', predicate: string, object: string): Promise<ZoteroItem[]> };
	Retractions?: { isRetracted(item: ZoteroItem): boolean };
	Styles: { init(): Promise<void>; get(id: string): ZoteroStyle | false };
	Utilities: { Item: { itemToCSLJSON(item: ZoteroItem): object } };
	Prefs: { get(name: string, global?: boolean): unknown; set(name: string, value: string | boolean, global?: boolean): void };
	HTTP: { request(method: 'POST', url: string, options: object): Promise<{ status: number; responseText: string }> };
	launchURL(url: string): void;
	File: { reveal(path: string): Promise<void> | void };
	logError(error: unknown): void;
}

declare const IOUtils: {
	read(path: string): Promise<Uint8Array<ArrayBuffer>>;
	write(path: string, data: Uint8Array): Promise<number>;
	writeUTF8(path: string, text: string): Promise<number>;
	copy(from: string, to: string): Promise<void>;
	move(from: string, to: string): Promise<void>;
	remove(path: string, options?: { recursive?: boolean; ignoreAbsent?: boolean }): Promise<void>;
	makeDirectory(path: string, options?: { ignoreExisting?: boolean }): Promise<void>;
	getChildren(path: string): Promise<string[]>;
	/** Exists on Windows only. */
	setWindowsAttributes?(path: string, attributes: { readOnly?: boolean }): Promise<void>;
	exists(path: string): Promise<boolean>;
	stat(path: string): Promise<{ size?: number }>;
};

declare const Services: { prefs: { savePrefFile(file: null): void } };

declare const PathUtils: { join(...parts: string[]): string; filename(path: string): string };

declare class ChromeWorker extends Worker {}

declare const ChromeUtils: {
	importESModule(url: 'chrome://zotero/content/modules/filePicker.mjs'): {
		FilePicker: new () => {
			modeOpen: number;
			modeGetFolder: number;
			returnOK: number;
			file: string;
			init(window: Window, title: string, mode: number): void;
			appendFilter(title: string, filter: string): void;
			show(): Promise<number>;
		};
	};
};
