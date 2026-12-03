// Everything the app knows about a provider without loading its code: the UI, settings, cost estimates
// and the build's Content Security Policy read it. Plain data, no imports: vite.config.ts imports it too.
// Adding a provider: a folder next to this file, an entry here and a loader in load.ts.

// Prices per 1M tokens, USD; cache writes cost 1.25x `input` with both providers.
// `perSearch` is a rough range for one search run, shown before starting;
// `maxCost` is the hard stop for one run, about twice its upper end. `perFit`: one vacancy comparison.
// `note` is a key of t.models.
export const PROVIDERS = {
  anthropic: {
    label: 'Claude',
    keyPrefix: 'sk-ant-',
    host: 'api.anthropic.com',
    keysUrl: 'https://platform.claude.com/settings/keys',
    console: 'Claude Console',
    // The page text comes back, so a listing that links to a vacancy can vouch for it too.
    readsPages: true,
    // web_fetch opens only URLs that already appear in the conversation, so a page cannot make it build
    // a URL that carries the profile out.
    opensAnyUrl: false,
    // USD per web search request; page fetches have no per-request fee.
    searchPrice: 0.01,
    models: [
      {
        id: 'claude-sonnet-5-5',
        label: 'Claude Sonnet 5.5',
        short: 'Sonnet 5.5',
        note: 'recommended',
        input: 2,
        cachedInput: 0.1, // 0.05x input on Sonnet/Opus 5.5
        output: 10,
        perSearch: '$0.10–0.60',
        perFit: '$0.02–0.08',
        maxCost: 1.6,
      },
      {
        id: 'claude-opus-5-5',
        label: 'Claude Opus 5.5',
        short: 'Opus 5.5',
        note: 'precise',
        input: 4,
        cachedInput: 0.2,
        output: 20,
        perSearch: '$0.20–1.20',
        perFit: '$0.05–0.20',
        maxCost: 3.2,
      },
      {
        id: 'claude-haiku-5-5',
        label: 'Claude Haiku 5.5',
        short: 'Haiku 5.5',
        note: 'cheapest',
        input: 0.1,
        cachedInput: 0.01,
        output: 0.5,
        perSearch: '$0.01–0.05',
        perFit: '< $0.01',
        maxCost: 0.2,
      },
    ],
  },
  openai: {
    label: 'OpenAI',
    keyPrefix: 'sk-',
    host: 'api.openai.com',
    keysUrl: 'https://platform.openai.com/api-keys',
    console: 'OpenAI Platform',
    // Only which pages were opened comes back, not their text: fewer vacancies can be verified.
    readsPages: false,
    // The search tool may open any URL on the allowed domains, including one a page tells the model to build.
    opensAnyUrl: true,
    // USD per web search call; opening a page found by the search has no per-call fee.
    searchPrice: 0.01,
    // perSearch, perFit and maxCost are scaled from the Claude models at the same token prices;
    // recalibrate them after real runs.
    models: [
      {
        id: 'gpt-6.2-sol',
        label: 'GPT-6.2 Sol',
        short: 'GPT-6.2 Sol',
        note: 'recommended',
        input: 2,
        cachedInput: 0.1,
        output: 10,
        perSearch: '$0.05–0.40',
        perFit: '$0.02–0.08',
        maxCost: 1.6,
      },
      {
        id: 'gpt-6.2-astra',
        label: 'GPT-6.2 Astra',
        short: 'GPT-6.2 Astra',
        note: 'precise',
        input: 8,
        cachedInput: 0.4,
        output: 40,
        perSearch: '$0.20–1.60',
        perFit: '$0.08–0.30',
        maxCost: 3.2,
      },
      {
        id: 'gpt-6.1-terra',
        label: 'GPT-6.1 Terra',
        short: 'GPT-6.1 Terra',
        note: 'balanced',
        input: 1,
        cachedInput: 0.05,
        output: 5,
        perSearch: '$0.03–0.20',
        perFit: '$0.01–0.04',
        maxCost: 0.8,
      },
      {
        id: 'gpt-6-luna',
        label: 'GPT-6 Luna',
        short: 'GPT-6 Luna',
        note: 'cheapest',
        input: 0.1,
        cachedInput: 0.01,
        output: 0.5,
        // Recalibrated: a real run with four sources read 385k tokens and cost $0.07.
        perSearch: '$0.02–0.10',
        perFit: '< $0.01',
        maxCost: 0.2,
      },
    ],
  },
} as const

export type ProviderId = keyof typeof PROVIDERS

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[]
