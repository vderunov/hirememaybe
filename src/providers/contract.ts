import type { ProfileInput } from '../agent/profile.ts'
import type { Job, SearchEvent, Source } from '../agent/search.ts'
import type { Criteria, Profile } from '../criteria.ts'
import type { Fit } from '../fit.ts'
import type { Usage } from '../lib/cost.ts'
import type { Resolution, Sources } from '../sources.ts'

// What every provider does for the app. The app talks to providers only through this, so a provider
// can be added or removed without touching the UI. Errors come back as text ready to show.
type Fail = { ok: false; message: string }

export type Provider = {
  checkKey(apiKey: string, model: string): Promise<{ ok: true } | Fail>
  runSearch(args: {
    apiKey: string
    model: string
    criteria: Criteria
    sources: Sources
    // Vacancies already in the tracker: the agent skips them.
    known: string[]
    // Set when the run continues the last one on Djinni: the last listing page opened per query.
    djinniFrom?: Record<string, number>
    signal: AbortSignal
    onEvent: (event: SearchEvent) => void
  }): Promise<
    // opened: pages the agent opened, so the app marks as searched only what was searched (Top-50 rotation).
    | { ok: true; usage: Usage; summary: string; sources?: Source[]; stopped?: boolean; early?: boolean; opened: string[] }
    | (Fail & { usage: Usage })
  >
  extractProfile(
    apiKey: string,
    model: string,
    input: ProfileInput,
    previous: Profile | null,
  ): Promise<{ ok: true; profile: Profile } | Fail>
  resolveCompanies(
    apiKey: string,
    model: string,
    names: string[],
  ): Promise<{ ok: true; resolved: Record<string, Resolution> } | Fail>
  checkFit(args: {
    apiKey: string
    model: string
    job: Pick<Job, 'url' | 'host' | 'title' | 'company'>
    profile: Profile
    signal: AbortSignal
  }): Promise<{ ok: true; fit: Fit } | Fail>
}
