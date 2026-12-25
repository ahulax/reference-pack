export const PRODUCT_ID = '_Etjbw5s03WQmsnajOIUYg==';
export const BUY_URL = 'https://gumroad.com/l/pxqcw';
export const PRICE = '19 USD';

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
	if (trimmed === '') return no('Paste your license key first.');

	let response: { status: number; text: string };
	try {
		const body = new URLSearchParams({ product_id: PRODUCT_ID, license_key: trimmed, increment_uses_count: 'false' });
		response = await post(VERIFY_URL, body.toString());
	} catch {
		return no('Could not reach Gumroad. Check your internet connection and try again.');
	}
	const answer = readAnswer(response.text);
	if (response.status >= 500 || response.status === 429 || !answer) return no('Gumroad cannot check keys right now. Try again in a few minutes.');
	if (answer.success !== true && typeof answer.message === 'string' && /disabled/i.test(answer.message)) return no('This license key has been turned off.');
	if (answer.success !== true || !answer.purchase) return no('This license key is not valid for Reference Pack. Copy it again from your Gumroad receipt.');
	const { refunded, chargebacked, disputed, dispute_won: disputeWon } = answer.purchase;
	if (refunded === true) return no('This order was refunded, so the key no longer works.');
	if ((chargebacked === true || disputed === true) && disputeWon !== true) return no('The payment for this order was disputed, so the key does not work.');
	return { unlocked: true, message: 'Unlocked. Thank you. From now on this works offline.' };
}
