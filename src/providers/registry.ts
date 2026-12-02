// Everything the app knows about a provider without loading its code: the UI, settings, cost estimates
// and the build's Content Security Policy read it. Plain data, no imports: vite.config.ts imports it too.
// Adding a provider: a folder next to this file, an entry here and a loader in load.ts.

// Prices per 1M tokens, USD. `perSearch` is a rough range for one search run, shown before starting;
// `maxCost` is the hard stop for one run, about twice its upper end. `perFit`: one vacancy comparison.
// `note` is a key of t.models.
export const PROVIDERS = {
  anthropic: {
    label: 'Claude',
    keyPrefix: 'sk-ant-',
    host: 'api.anthropic.com',
    keysUrl: 'https://platform.claude.com/settings/keys',
    // USD per web search request; page fetches have no per-request fee.
    searchPrice: 0.01,
    models: [
      {
        id: 'claude-sonnet-5-5',
        label: 'Claude Sonnet 5.5',
        short: 'Sonnet 5.5',
        note: 'recommended',
        input: 2,
        output: 10,
        perSearch: '$0.05–0.40',
        perFit: '$0.02–0.08',
        maxCost: 1.6,
      },
      {
        id: 'claude-opus-5-5',
        label: 'Claude Opus 5.5',
        short: 'Opus 5.5',
        note: 'precise',
        input: 4,
        output: 20,
        perSearch: '$0.10–0.80',
        perFit: '$0.05–0.20',
        maxCost: 3.2,
      },
      {
        id: 'claude-haiku-5-5',
        label: 'Claude Haiku 5.5',
        short: 'Haiku 5.5',
        note: 'cheapest',
        input: 0.1,
        output: 0.5,
        perSearch: '$0.01–0.05',
        perFit: '< $0.01',
        maxCost: 0.2,
      },
    ],
  },
} as const

export type ProviderId = keyof typeof PROVIDERS

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[]
