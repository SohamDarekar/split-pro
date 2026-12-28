/**
 * The public REST API (`/api/v1`, `/api/docs`, `/api/openapi.json` and API keys) is turned off in
 * this fork. It has no notion of `SETTLEMENT_MODE=per_expense`: balances would read as empty and
 * integrations have no way to settle a single expense. Review that before turning it on.
 */
export const REST_API_ENABLED = false as boolean;
