import * as fontkit from '@cantoo/fontkit';
import { setLanguage } from '../core/i18n';
import { buildPack } from '../core/pack';
import type { PackReply, PackRequest } from './messages';

const send = (reply: PackReply): void => (postMessage as (message: PackReply) => void)(reply);

async function firstFont(paths: string[]): Promise<Uint8Array | null> {
	for (const path of paths) if (await IOUtils.exists(path)) return IOUtils.read(path);
	return null;
}

addEventListener('message', (event: MessageEvent<PackRequest>) => {
	const { sources, options, folder, regular, bold, chinese, fallbackFonts } = event.data;
	setLanguage(options.language);
	buildPack(sources, options, { regular, bold, chinese, loadFallback: () => firstFont(fallbackFonts) }, fontkit, {
		read: (path) => IOUtils.read(path),
		write: async (name, bytes) => {
			await IOUtils.write(PathUtils.join(folder, name), bytes);
		},
		progress: (done, total, text) => send({ kind: 'progress', done, total, text }),
	}).then(
		(result) => send({ kind: 'done', result }),
		(error: unknown) => send({ kind: 'error', message: String(error) }),
	);
});
