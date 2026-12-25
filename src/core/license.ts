import { t } from './i18n';

export const PRODUCT_ID = '_Etjbw5s03WQmsnajOIUYg==';
export const BUY_URL = 'https://gumroad.com/l/pxqcw';

export const VERIFY_URL = 'https://api.gumroad.com/v2/licenses/verify';

export type PostFunction = (url: string, body: string) => Promise<{ status: number; text: string }>;

export interface LicenseResult {
	unlocked: boolean;
	message: string;
}

interface GumroadAnswer {
	success?: unknown;
	message?: unknown;
	purchase?: { refunded?: unknown; chargebacked?: unknown; disputed?: unknown; dispute_won?: unknown };
}

function readAnswer(text: string): GumroadAnswer | null {
	try {
		const answer: unknown = JSON.parse(text);
		return typeof answer === 'object' && answer !== null ? answer : null;
	} catch {
		return null;
	}
}

/**
 * Asks Gumroad once whether a license key is valid. Runs only when the user presses "Unlock".
 * Sends the product ID and the key, nothing else.
 */
export async function verifyLicense(key: string, post: PostFunction): Promise<LicenseResult> {
	const no = (message: string): LicenseResult => ({ unlocked: false, message });
	const trimmed = key.trim();
	if (trimmed === '') return no(t.license.empty);

	let response: { status: number; text: string };
	try {
		const body = new URLSearchParams({ product_id: PRODUCT_ID, license_key: trimmed, increment_uses_count: 'false' });
		response = await post(VERIFY_URL, body.toString());
	} catch {
		return no(t.license.offline);
	}
	const answer = readAnswer(response.text);
	if (response.status >= 500 || response.status === 429 || !answer) return no(t.license.busy);
	if (answer.success !== true && typeof answer.message === 'string' && /disabled/i.test(answer.message)) return no(t.license.disabled);
	if (answer.success !== true || !answer.purchase) return no(t.license.wrong);
	const { refunded, chargebacked, disputed, dispute_won: disputeWon } = answer.purchase;
	if (refunded === true) return no(t.license.refunded);
	if ((chargebacked === true || disputed === true) && disputeWon !== true) return no(t.license.disputed);
	return { unlocked: true, message: t.license.good };
}
