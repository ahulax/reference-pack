/* global Cc, Ci, Services, Zotero */
/* Reference Pack for Zotero, MIT license. https://github.com/ahulax/reference-pack */
'use strict';

var chromeHandle = null;
var menuIDs = [];
var dialog = null;

const LABELS = {
	en: { tools: 'Reference Pack...', collection: 'Reference Pack from Collection...', item: 'Reference Pack from Selected Items...' },
	zh: { tools: 'Reference Pack 文献合集...', collection: '用 Reference Pack 整理此分类...', item: '用 Reference Pack 整理所选条目...' },
};

function openDialog(source) {
	if (!source) return;
	if (dialog && !dialog.closed) {
		dialog.focus();
		// A running export is never interrupted by the menu.
		if (dialog.referencePack && !dialog.referencePack.busy && source.kind !== 'none') void dialog.referencePack.load(source);
		return;
	}
	dialog = Zotero.getMainWindow().openDialog('chrome://reference-pack/content/dialog.xhtml', '_blank', 'chrome,dialog=no,centerscreen,resizable,width=860,height=760', { Zotero, source });
}

function menu(target, label, sourceOf) {
	return {
		menuID: 'reference-pack-' + target.split('/').pop(),
		pluginID: 'reference-pack@paperworktools',
		target,
		menus: [
			{
				menuType: 'menuitem',
				icon: 'chrome://reference-pack/content/icon.svg',
				onShowing: (event, context) => {
					context.menuElem.setAttribute('label', label);
					context.setVisible(sourceOf(context) !== null);
				},
				onCommand: (event, context) => openDialog(sourceOf(context)),
			},
		],
	};
}

function regularItems(context) {
	const items = (context.items || []).filter((item) => item.isRegularItem());
	return items.length ? { kind: 'items', ids: items.map((item) => item.id) } : null;
}

function collectionOf(context) {
	const [row, ...others] = context.collectionTreeRows || [];
	return row && !others.length && row.isCollection() ? { kind: 'collection', id: row.ref.id } : null;
}

function install() {}

async function startup({ rootURI }) {
	await Zotero.initializationPromise;
	const startupService = Cc['@mozilla.org/addons/addon-manager-startup;1'].getService(Ci.amIAddonManagerStartup);
	chromeHandle = startupService.registerChrome(Services.io.newURI(rootURI + 'manifest.json'), [['content', 'reference-pack', rootURI + 'content/']]);
	const labels = /^zh\b/i.test(Zotero.locale) ? LABELS.zh : LABELS.en;
	menuIDs = [
		menu('main/menubar/tools', labels.tools, () => ({ kind: 'none' })),
		menu('main/library/collection', labels.collection, collectionOf),
		menu('main/library/item', labels.item, regularItems),
	].map((entry) => Zotero.MenuManager.registerMenu(entry));
}

function shutdown() {
	for (const id of menuIDs) if (id) Zotero.MenuManager.unregisterMenu(id);
	if (dialog && !dialog.closed) dialog.close();
	if (chromeHandle) chromeHandle.destruct();
	menuIDs = [];
	dialog = null;
	chromeHandle = null;
}

function uninstall() {}

// Zotero logs an error for plugins that do not have these.
function onMainWindowLoad() {}

function onMainWindowUnload() {}
