/**
 * Starts Zotero for tests: no window, a temporary profile and data folder. Commands run inside Zotero through a small
 * test plugin. On macOS a sandbox also blocks writing to the home folder and, by default, the internet. Windows and
 * Linux have no such sandbox here, so use the script there only on a test machine.
 */
import { execFileSync, spawn } from 'node:child_process';
import { chmod, copyFile, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const PREFS = {
	'app.update.enabled': false,
	'app.update.auto': false,
	'extensions.autoDisableScopes': 0,
	'extensions.enabledScopes': 15,
	'extensions.update.enabled': false,
	'extensions.zotero.firstRun2': false,
	'extensions.zotero.firstRunGuidance': false,
	'extensions.zotero.automaticScraperUpdates': false,
	'extensions.zotero.reportTranslationFailure': false,
	'extensions.zotero.httpServer.enabled': false,
	'extensions.zotero.streaming.enabled': false,
	'extensions.zotero.sync.autoSync': false,
	// Never touch the Word or LibreOffice of this computer.
	'extensions.zoteroMacWordIntegration.skipInstallation': true,
	'extensions.zoteroMacWordIntegration.installationWarning.dontAskAgainVersion': '99.0',
	'extensions.zoteroWinWordIntegration.skipInstallation': true,
	'extensions.zoteroOpenOfficeIntegration.skipInstallation': true,
	'security.sandbox.content.level': 0,
};

/** The test plugin. It does nothing unless Zotero uses the temporary folders. */
function driver(base) {
	return `'use strict';
const base = ${JSON.stringify(base)};
const at = (...names) => PathUtils.join(base, ...names);
let on = true;
function install() {}
function uninstall() {}
function shutdown() { on = false; }
function onMainWindowLoad() {}
function onMainWindowUnload() {}
function startup() { void go().catch((error) => dump('TEST DRIVER ' + error + '\\n')); }
async function go() {
	await Zotero.initializationPromise;
	if (!Zotero.DataDirectory.dir.startsWith(base) || !PathUtils.profileDir.startsWith(base)) {
		dump('Wrong data folder, stopping\\n');
		Services.startup.quit(Services.startup.eForceQuit);
		return;
	}
	await Zotero.uiReadyPromise;
	const messages = [];
	Services.console.registerListener({ observe(message) {
		const text = String(message.message || message);
		if (/reference-pack/.test(text) && !/unreachable code/.test(text)) messages.push(text.slice(0, 500));
	} });
	const save = async (name, value) => {
		await IOUtils.writeUTF8(at('out', name + '.tmp'), JSON.stringify(value));
		await IOUtils.move(at('out', name + '.tmp'), at('out', name + '.json'));
	};
	await save('ready', { version: Zotero.version, pid: Services.appinfo.processID });
	for (let n = 1; on; ) {
		if (await IOUtils.exists(at('cmd', 'quit'))) {
			Services.startup.quit(Services.startup.eForceQuit);
			return;
		}
		const file = at('cmd', n + '.js');
		if (!(await IOUtils.exists(file))) {
			await new Promise((resolve) => setTimeout(resolve, 100));
			continue;
		}
		const before = messages.length;
		const result = {};
		try {
			const scope = { Zotero, Services, IOUtils, PathUtils, ChromeUtils, Cc, Ci, setTimeout, base, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };
			Services.scriptloader.loadSubScriptWithOptions(PathUtils.toFileURI(file), { target: scope, allowUnsafeURL: true, ignoreCache: true });
			result.value = await scope.command();
		} catch (error) {
			result.error = String(error) + '\\n' + (error && error.stack);
		}
		result.messages = messages.slice(before);
		await save(String(n++), result);
	}
}
`;
}

export async function removeFolder(folder) {
	if (process.platform === 'darwin') {
		// macOS protects some folders that Zotero creates in its home folder, so the protection goes first.
		execFileSync('/bin/chmod', ['-RN', folder]);
		execFileSync('/bin/chmod', ['-R', 'u+w', folder]);
	} else {
		// Windows does not delete files that are read-only.
		for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) if (entry.isFile()) await chmod(path.join(entry.parentPath, entry.name), 0o600);
	}
	await rm(folder, { recursive: true, force: true, maxRetries: 5 });
}

/** The program and its arguments, inside the sandbox on macOS. */
async function command(app, online, args) {
	if (process.platform !== 'darwin') return [app, args];
	const home = await realpath(homedir());
	const rules = ['(version 1)', '(allow default)', `(deny file-write* (subpath ${JSON.stringify(home)}))`, `(deny file-read* (subpath ${JSON.stringify(path.join(home, 'Zotero'))}) (subpath ${JSON.stringify(path.join(home, 'Library/Application Support/Zotero'))}))`];
	if (!online) rules.push('(deny network-outbound (remote ip "*:*"))', '(allow network-outbound (remote ip "localhost:*"))');
	return ['/usr/bin/sandbox-exec', ['-p', rules.join(''), path.join(app, 'Contents/MacOS/zotero'), ...args]];
}

/**
 * app: path of Zotero.app, or of the Zotero program on Windows and Linux. folder: an empty folder or one from an earlier start. online: allow internet access, macOS only. language: the language of Zotero.
 * Gives { version, run, stop, messages }. run(fn, args) runs a function inside Zotero and returns its value.
 */
export async function startZotero({ app, folder, xpi, online = false, env = {}, language = 'en-US' }) {
	await mkdir(folder, { recursive: true });
	const base = await realpath(folder);
	const at = (...parts) => path.join(base, ...parts);
	for (const name of ['cmd', 'out']) await rm(at(name), { recursive: true, force: true });
	for (const name of ['cmd', 'out', 'home', 'data', 'driver', 'profile/extensions']) await mkdir(at(name), { recursive: true });
	await writeFile(at('driver/manifest.json'), JSON.stringify({ manifest_version: 2, name: 'Test driver', version: '1.0', applications: { zotero: { id: 'driver@test', update_url: 'https://localhost/none.json', strict_min_version: '10.0', strict_max_version: '11.*' } } }));
	await writeFile(at('driver/bootstrap.js'), driver(base));
	await writeFile(at('profile/extensions/driver@test'), at('driver'));
	await copyFile(xpi, at('profile/extensions/reference-pack@paperworktools.xpi'));
	await writeFile(at('profile/user.js'), Object.entries({ ...PREFS, 'intl.locale.requested': language }).map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});\n`).join(''));
	const [program, args] = await command(app, online, ['--headless', '-no-remote', '-profile', at('profile'), '-datadir', at('data')]);
	const system = process.platform === 'darwin' ? { PATH: '/usr/bin:/bin', TMPDIR: process.env.TMPDIR ?? '/tmp', HOME: at('home'), CFFIXED_USER_HOME: at('home') } : process.env;
	const child = spawn(program, args, { env: { ...system, MOZ_DISABLE_CONTENT_SANDBOX: '1', MOZ_CRASHREPORTER_DISABLE: '1', ...env }, stdio: 'ignore' });
	let ended = '';
	const exit = new Promise((resolve) => {
		child.on('error', (error) => resolve(String(error)));
		child.on('exit', (code, signal) => resolve(`exit code ${code ?? signal}`));
	}).then((text) => (ended = text));
	const stop = async () => {
		if (!ended) {
			// Killing is not a clean end on Windows, so Zotero is asked to quit first.
			if (process.platform === 'darwin') child.kill('SIGTERM');
			else await writeFile(at('cmd/quit'), '');
		}
		await Promise.race([exit, sleep(15000)]);
		if (!ended && process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
		else if (!ended) child.kill('SIGKILL');
		await exit;
	};
	const wait = async (name, ms) => {
		for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
			const text = await readFile(at('out', `${name}.json`), 'utf8').catch(() => null);
			if (text !== null) return JSON.parse(text);
			if (ended) throw new Error(`Zotero stopped: ${ended}`);
		}
		throw new Error(`No answer from Zotero after ${ms / 1000} seconds`);
	};
	const messages = [];
	let count = 0;
	try {
		// The first start on a new Windows machine is slow.
		const { version, pid } = await wait('ready', 180000);
		return {
			version,
			pid,
			messages,
			stop,
			run: async (work, args = {}, ms = 120000) => {
				const n = ++count;
				await writeFile(at(`cmd/${n}.tmp`), `var command = () => (${work.toString()})(${JSON.stringify(args)});`);
				await rename(at(`cmd/${n}.tmp`), at(`cmd/${n}.js`));
				const result = await wait(String(n), ms);
				messages.push(...result.messages);
				if (result.error) throw new Error(result.error);
				return result.value;
			},
		};
	} catch (error) {
		await stop();
		throw error;
	}
}

/** Runs inside Zotero. Opens the plugin window with the menu entry a user would press. */
export async function openWindow() {
	const window = Zotero.getMainWindow();
	const menu = window.document.getElementById('menu_ToolsPopup');
	menu.dispatchEvent(new window.Event('popupshowing', { bubbles: true }));
	await sleep(500);
	menu.querySelector('[label^="Reference Pack"]').doCommand();
	for (let i = 0; i < 100; i++) {
		const windows = [...Services.wm.getEnumerator(null)];
		const found = windows.find((entry) => entry.referencePack);
		if (found) return found.referencePack.unlocked;
		await sleep(100);
	}
	throw new Error('The plugin window did not open');
}

/** Runs inside Zotero. Unlocks the plugin with REF_KEY, or with an invented answer instead of Gumroad when stub is true. */
export async function unlock({ stub }) {
	const dialog = [...Services.wm.getEnumerator(null)].find((entry) => entry.referencePack);
	if (stub) Zotero.HTTP.request = async () => ({ status: 200, responseText: '{"success":true,"purchase":{}}' });
	dialog.document.getElementById('key').value = Services.env.get('REF_KEY');
	await dialog.referencePack.unlock();
	return { unlocked: dialog.referencePack.unlocked, message: dialog.document.getElementById('unlock-message').textContent };
}
