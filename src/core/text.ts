import type { PDFDocument, PDFFont, PDFPage } from '@cantoo/pdf-lib';
import { degrees, rgb } from '@cantoo/pdf-lib';

/** Hebrew, Arabic and similar scripts need shaping that this small layout does not do. */
const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]+(\s+[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]+)*/gu;
/** Lines can break between Chinese characters, but not before a comma or after an opening bracket. */
const PIECES = /\s+|[（《「『【〔]*[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}][，。、；：？！）》」』】〕”’…]*|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;

export interface FontFiles {
	regular: Uint8Array;
	bold: Uint8Array;
	/** Noto Sans SC, for Chinese. It has one weight. */
	chinese: Uint8Array;
	/** A font of the computer, for characters that the fonts above do not have. */
	loadFallback: () => Promise<Uint8Array | null>;
}

const cleanText = (text: string): string => text.normalize('NFC').replace(/\s/gu, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '');

interface Face {
	font: PDFFont;
	has: Set<number>;
}

export interface Placed {
	x: number;
	y: number;
	size: number;
	bold?: boolean;
	gray?: boolean;
	/** Counterclockwise, 0, 90, 180 or 270. */
	angle?: number;
}

/** Text in Noto Sans, with other fonts for characters it does not have. */
export class TextWriter {
	replaced = false;

	private constructor(
		private readonly regular: Face,
		private readonly bold: Face,
		private readonly others: Face[],
	) {}

	static async create(pdf: PDFDocument, files: FontFiles, texts: string[]): Promise<TextWriter> {
		const embed = async (bytes: Uint8Array): Promise<Face> => {
			const font = await pdf.embedFont(bytes, { subset: true, features: { liga: false } });
			return { font, has: new Set(font.getCharacterSet()) };
		};
		const regular = await embed(files.regular);
		const bold = await embed(files.bold);
		const others: Face[] = [];
		// The same clean-up as in "runs", so that only characters that are drawn count.
		const chars = new Set(Array.from(cleanText(texts.join(' ')).replace(RIGHT_TO_LEFT, ''), (char) => char.codePointAt(0) ?? 0));
		const missing = (): boolean => [...chars].some((char) => ![regular, ...others].some((face) => face.has.has(char)));
		if (missing()) others.push(await embed(files.chinese));
		if (missing()) {
			try {
				const bytes = await files.loadFallback();
				if (bytes) others.push(await embed(bytes));
			} catch {
				// Characters are replaced and the user is told.
			}
		}
		return new TextWriter(regular, bold, others);
	}

	private runs(text: string, bold: boolean): { font: PDFFont; text: string }[] {
		const runs: { font: PDFFont; text: string }[] = [];
		const face = bold ? this.bold : this.regular;
		const readable = cleanText(text).replace(RIGHT_TO_LEFT, () => {
			this.replaced = true;
			return '[...]';
		});
		for (const char of readable) {
			const code = char.codePointAt(0) ?? 0;
			let font = face.font;
			let shown = char;
			if (!face.has.has(code)) {
				const other = this.others.find((entry) => entry.has.has(code));
				if (other) font = other.font;
				else {
					shown = '?';
					this.replaced = true;
				}
			}
			const last = runs.at(-1);
			if (last?.font === font) last.text += shown;
			else runs.push({ font, text: shown });
		}
		return runs;
	}

	width(text: string, size: number, bold = false): number {
		return this.runs(text, bold).reduce((sum, run) => sum + run.font.widthOfTextAtSize(run.text, size), 0);
	}

	draw(page: PDFPage, text: string, { x, y, size, bold = false, gray = false, angle = 0 }: Placed): void {
		const direction = (angle * Math.PI) / 180;
		let along = 0;
		for (const run of this.runs(text, bold)) {
			page.drawText(run.text, {
				x: x + Math.cos(direction) * along,
				y: y + Math.sin(direction) * along,
				size,
				font: run.font,
				color: gray ? rgb(0.35, 0.38, 0.42) : rgb(0.07, 0.09, 0.12),
				rotate: degrees(angle),
			});
			along += run.font.widthOfTextAtSize(run.text, size);
		}
	}

	/** Breaks a text into lines. Ends the last allowed line with "..." when there is more. */
	wrap(text: string, size: number, width: number, most: number, bold = false): string[] {
		const lines: string[] = [];
		let line = '';
		const push = (piece: string): void => {
			if (this.width(line + piece, size, bold) <= width) {
				line += piece;
				return;
			}
			if (line.trim()) lines.push(line.trimEnd());
			line = piece.trimStart();
			while (this.width(line, size, bold) > width) {
				// A single long word, for example a web address.
				const chars = Array.from(line);
				let count = chars.length - 1;
				while (count > 1 && this.width(chars.slice(0, count).join(''), size, bold) > width) count--;
				lines.push(chars.slice(0, count).join(''));
				line = chars.slice(count).join('');
			}
		};
		for (const piece of text.match(PIECES) ?? []) push(piece);
		if (line.trim()) lines.push(line.trimEnd());
		if (lines.length <= most) return lines;
		const kept = lines.slice(0, most);
		let last = kept[most - 1] ?? '';
		while (last && this.width(`${last}...`, size, bold) > width) last = Array.from(last).slice(0, -1).join('');
		kept[most - 1] = `${last.trimEnd()}...`;
		return kept;
	}
}
