// Set only when building for the end-to-end tests, which are upstream's and use other currencies
const isE2e = '1' === process.env.NEXT_PUBLIC_E2E_ALL_CURRENCIES;

/**
 * Currencies this deployment offers, or `null` for every currency in `~/lib/currency`. Kept apart
 * from that table so it stays identical to upstream's. Unit tests run with every currency.
 */
export const SUPPORTED_CURRENCIES: readonly string[] | null = isE2e ? null : ['AUD', 'INR'];

/** Used until a user picks a currency, and for unknown currency codes. */
export const DEFAULT_CURRENCY = isE2e ? 'USD' : 'AUD';
