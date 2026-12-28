// Upstream's tests cover currencies this deployment does not offer
jest.mock('~/lib/supportedCurrencies', () => ({
  SUPPORTED_CURRENCIES: null,
  DEFAULT_CURRENCY: 'USD',
}));

if ('undefined' !== typeof window) {
  require('./component');
}
