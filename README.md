# hire me, maybe

An open-source AI agent that looks for IT jobs on Djinni, DOU and company career sites, and optionally on the Web3 boards Solana Jobs and web3.career. Give it keywords, a resume, your LinkedIn profile or a plain request, and it collects matching jobs into a tracker.

**Try it: [hirememaybe-app.vercel.app](https://hirememaybe-app.vercel.app)**

The app runs entirely in your browser, with no backend, accounts or third-party scripts. The only analytics is [Vercel Web Analytics](https://vercel.com/docs/analytics/privacy-policy): cookieless page-view counts, nothing you type. Searches run on Claude or OpenAI with your own API key. The provider's servers search and open the job pages, limited to the domains you picked, so there is nothing to host or proxy. With Claude the agent reads the page text, so it can also verify a vacancy from a listing that links to it; OpenAI only reports which pages it opened, so fewer vacancies come back verified.

## Cost

Tokens and web searches are billed to your account at the provider's prices: [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) or [OpenAI](https://developers.openai.com/api/docs/pricing). A search typically costs $0.10 to $0.60 on Claude Sonnet 5.5 (the default), $0.20 to $1.20 on Opus 5.5 and $0.01 to $0.05 on Haiku 5.5. The OpenAI estimates in the app (GPT-6.2 Sol, GPT-6.2 Astra, GPT-6.1 Terra, GPT-6 Luna) were scaled from earlier Claude estimates by token price. Create a separate key with a spend limit: [Claude](https://platform.claude.com/settings/keys), [OpenAI](https://platform.openai.com/api-keys). Some Claude organizations have to enable web search in the Claude Console first.

## Run and host

With Node.js 22+:

```sh
npm install
npm run dev
```

To host your own copy, import the repo into [Vercel](https://vercel.com/new): it detects Vite, and `vercel.json` adds the security headers. Any static host works with `npm run build` and the `dist` folder. Give the app its own origin (domain or subdomain): sites on one origin share browser storage, so another app there could read a remembered key.

## Security

Each provider's key lives in `sessionStorage`, or in `localStorage` if you tick "Remember". The Content Security Policy allows requests to `api.anthropic.com` and `api.openai.com` only (built from `src/providers/registry.ts`), and the app refuses to run inside a frame. The agent can only read, and every URL it returns must be http(s), on a domain you selected, and not an IP or private host. Each run stops at about 30 page fetches, 10 searches, 150 jobs or a cost ceiling. OpenAI's search can open any URL on an allowed domain, so with OpenAI a job imported from a file is compared with your profile only if its site is one of your sources.

Report vulnerabilities privately through Security → Report a vulnerability on this repository.

## Development

```sh
npm test           # Vitest + Testing Library
npm run coverage   # CI requires 100%
npm run lint       # Biome
npm run build      # typecheck + production build
```

In pull requests, validate model output like user input (`src/lib/validate.ts`), render data only as text, and add no network origins.

Each AI provider lives in `src/providers/<id>/` and implements the five operations in `src/providers/contract.ts`; prompts, tool schemas and every check on model output are shared in `src/agent/`. To add a provider, add its folder, an entry in `src/providers/registry.ts` and a loader in `src/providers/load.ts`.

## License

[MIT](LICENSE)
