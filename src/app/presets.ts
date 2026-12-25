import { t } from '../core/i18n';

export interface Preset {
	title: string;
	subtitle: string;
	label: string;
	letter: boolean;
	limit: number;
	wordIndex: boolean;
}

export const defaults = (): Preset => ({ title: '', subtitle: '', label: t.pack.label, letter: false, limit: 0, wordIndex: true });

/** Reads one preset and ignores anything that does not have the right type. */
export function readPreset(value: unknown): Preset {
	const from = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof Preset, unknown>>;
	const text = (key: 'title' | 'subtitle' | 'label'): string => (typeof from[key] === 'string' ? from[key] : defaults()[key]);
	return {
		title: text('title'),
		subtitle: text('subtitle'),
		label: text('label'),
		letter: from.letter === true,
		limit: typeof from.limit === 'number' && from.limit >= 1 && from.limit <= 1000 ? from.limit : 0,
		wordIndex: from.wordIndex !== false,
	};
}

export function readPresets(json: unknown): Map<string, Preset> {
	try {
		const value: unknown = JSON.parse(typeof json === 'string' ? json : '');
		if (!Array.isArray(value)) return new Map();
		return new Map(value.filter((entry): entry is [string, unknown] => Array.isArray(entry) && typeof entry[0] === 'string').map(([name, preset]) => [name, readPreset(preset)]));
	} catch {
		return new Map();
	}
}

export const writePresets = (presets: Map<string, Preset>): string => JSON.stringify([...presets]);
