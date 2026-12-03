# hire me, maybe

An AI agent that looks for IT jobs on Djinni, DOU and company career sites. You give it keywords, a resume, a LinkedIn profile or a request in your own words. It puts what it finds into a tracker, where you follow each application.

**Try it: [hirememaybe-app.vercel.app](https://hirememaybe-app.vercel.app)**

![Search page](docs/search.jpg)

![Job tracker](docs/tracker.jpg)

## How it works

Everything runs in your browser. There is no backend and no account. Searches go to Claude or OpenAI on your own API key and the provider opens the job pages itself, only on the sites you picked. Claude reads the page text, so more of its results come back verified. OpenAI only reports which pages it opened.

The results are not a complete list. The agent reads the sites' public pages and RSS feeds as a visitor would, not their databases or official APIs. Every page it reads costs tokens on your key, so each search trades completeness for cost: it covers only the first pages of a list, where the newest jobs are. Some jobs will be missed. To see more, use "Search further on Djinni", run the search again later or narrow your keywords.

A search costs about $0.10–0.60 on Claude Sonnet 5.5, the default model. Use a separate key with a spend limit: [Claude](https://platform.claude.com/settings/keys), [OpenAI](https://platform.openai.com/api-keys).

## Run it yourself

Needs Node.js 22+:

```sh
npm install
npm run dev
```

To host a copy, import the repo into [Vercel](https://vercel.com/new), or run `npm run build` and serve `dist` from any static host. Give it its own domain or subdomain: apps on the same origin share browser storage.

## Security

The key stays in `sessionStorage`, or in `localStorage` if you tick "Remember". The Content Security Policy allows requests only to `api.anthropic.com` and `api.openai.com`. Every link the agent returns is checked against the sites you selected and each run stops at a fixed number of page fetches, searches and dollars.

Report vulnerabilities privately through Security → Report a vulnerability.

## Contributing

Each AI provider lives in `src/providers/<id>/` and implements `src/providers/contract.ts`. Validate model output like user input (`src/lib/validate.ts`) and don't add network origins.

## License

[MIT](LICENSE)
