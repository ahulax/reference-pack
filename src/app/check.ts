import type { CheckResult } from '../core/check';
import { findProblems } from '../core/check';
import type { CslItem } from '../core/types';
import type { Loaded } from './sources';

/** Zotero looks for retractions itself and keeps the results on this computer. This asks for those only. */
export function knowsRetractions(zotero: ZoteroApi): boolean {
	return typeof zotero.Retractions?.isRetracted === 'function' && zotero.Prefs.get('retractions.enabled') !== false;
}

/** Checks the sources with the data that is in Zotero now. Changes nothing and uses no network. */
export async function checkSources(zotero: ZoteroApi, { found, reading }: Loaded): Promise<CheckResult> {
	await zotero.Items.loadDataTypes(found.flatMap(({ item }) => item ?? []));
	const retractions = knowsRetractions(zotero);
	const sources = found.map(({ number, data, item, stored, places }) => ({
		number,
		data: item ? (zotero.Utilities.Item.itemToCSLJSON(item) as CslItem) : data,
		stored,
		inLibrary: !!item,
		retracted: !!item && retractions && zotero.Retractions?.isRetracted(item) === true,
		places,
	}));
	return findProblems(sources, reading, retractions);
}
