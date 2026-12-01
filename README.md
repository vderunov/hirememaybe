# hire me, maybe

An open-source AI agent that looks for IT jobs on Djinni, DOU and company career sites. Give it keywords, a resume, your LinkedIn profile or a plain request, and it collects matching jobs into a tracker.

**Try it: [hirememaybe-app.vercel.app](https://hirememaybe-app.vercel.app)**

The app runs entirely in your browser, with no backend, accounts or third-party scripts. The only analytics is [Vercel Web Analytics](https://vercel.com/docs/analytics/privacy-policy): cookieless page-view counts, nothing you type. Searches run on Claude with your own API key. Anthropic's servers fetch the job pages through the `web_search` and `web_fetch` tools, limited to the domains you picked, so there is nothing to host or proxy.

## Cost

Tokens are billed to your account at [Anthropic's prices](https://platform.claude.com/docs/en/about-claude/pricing). A search typically costs $0.05 to $0.40 on Claude Sonnet 5.5 (the default), $0.10 to $0.80 on Opus 5.5 and $0.01 to $0.05 on Haiku 5.5. Create a [separate key with a spend limit](https://platform.claude.com/settings/keys). Some organizations have to enable web search in the Claude Console first.

## Run and host

With Node.js 22+:

```sh
npm install
npm run dev
```

To host your own copy, import the repo into [Vercel](https://vercel.com/new): it detects Vite, and `vercel.json` adds the security headers. Any static host works with `npm run build` and the `dist` folder. Give the app its own origin (domain or subdomain): sites on one origin share browser storage, so another app there could read a remembered key.

## Security

The key lives in `sessionStorage`, or in `localStorage` if you tick "Remember". The Content Security Policy allows requests to `api.anthropic.com` only, and the app refuses to run inside a frame. The agent can only read, and every URL it returns must be http(s), on a domain you selected, and not an IP or private host. Each run stops at about 30 page fetches, 10 searches, 150 jobs or a cost ceiling.

Report vulnerabilities privately through Security → Report a vulnerability on this repository.

## Development

```sh
npm test           # Vitest + Testing Library
npm run coverage   # CI requires 100%
npm run lint       # Biome
npm run build      # typecheck + production build
```

In pull requests, validate model output like user input (`src/lib/validate.ts`), render data only as text, and add no network origins.

## License

[MIT](LICENSE)
