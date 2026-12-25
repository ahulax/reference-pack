import type { PackOptions, PackResult, PackSource } from '../core/pack';

export interface PackRequest {
	sources: PackSource[];
	options: PackOptions;
	folder: string;
	regular: Uint8Array;
	bold: Uint8Array;
	chinese: Uint8Array;
	/** Fonts of the computer with many scripts. The first one that exists is used, and only when it is needed. */
	fallbackFonts: string[];
}

export type PackReply = { kind: 'progress'; done: number; total: number; text: string } | { kind: 'done'; result: PackResult } | { kind: 'error'; message: string };
