import type { Provider } from '../contract.ts'
import { checkKey } from './client.ts'
import { checkFit } from './fit.ts'
import { extractProfile } from './profile.ts'
import { resolveCompanies } from './resolve.ts'
import { runSearch } from './search.ts'

export default { checkKey, runSearch, extractProfile, resolveCompanies, checkFit } satisfies Provider
