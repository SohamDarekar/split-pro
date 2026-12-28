/**
 * Currencies this deployment offers, or `null` for every currency in `~/lib/currency`. Kept apart
 * from that table so it stays identical to upstream's. Unit tests run with every currency.
 */
export const SUPPORTED_CURRENCIES: readonly string[] | null = ['AUD', 'INR'];

/** Used until a user picks a currency, and for unknown currency codes. */
export const DEFAULT_CURRENCY = 'AUD';
