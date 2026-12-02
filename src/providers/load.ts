import { modelInfo } from '../settings.ts'
import type { Provider } from './contract.ts'
import type { ProviderId } from './registry.ts'

// Each provider's code, with its SDK, loads only when it is first used.
const loaders: Record<ProviderId, () => Promise<{ default: Provider }>> = {
  anthropic: () => import('./anthropic/index.ts'),
  openai: () => import('./openai/index.ts'),
}

// The model picks the provider.
export const providerFor = async (model: string) => (await loaders[modelInfo(model).provider]()).default
