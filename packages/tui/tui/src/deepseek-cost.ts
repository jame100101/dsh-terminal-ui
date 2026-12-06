import type { TokenTotals } from './types'

interface ModelRates {
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
}

/** USD per million tokens from the locked pi-ai 1.8.0 DeepSeek catalog. Keep the provider graph out of Ink. */
const DEEPSEEK_RATES: Readonly<Record<string, ModelRates>> = {
  'deepseek-flash': { input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0 },
  'deepseek-v4-pro': { input: 1.32, output: 3.96, cacheRead: 0.044, cacheWrite: 0 },
}

const DEEPSEEK_PROVIDERS = new Set(['deepseek', 'deepseek-official'])
const TOKENS_PER_MILLION = 1_000_000

/**
 * Estimate one completed DeepSeek request's price in US dollars.
 * `output` already includes reasoning tokens in the provider usage record, so
 * the separately reported reasoning count is intentionally not added again.
 *
 * @param provider - Harness provider route that served the request.
 * @param model - Exact model id that served the request.
 * @param usage - Disjoint Harness token buckets for the completed request.
 * @returns The pi-compatible USD estimate, or zero for a route without known rates.
 */
export function deepSeekCostUsd(provider: string, model: string, usage: TokenTotals): number {
  if (!DEEPSEEK_PROVIDERS.has(provider)) return 0
  const rates = DEEPSEEK_RATES[model]
  if (rates === undefined) return 0
  return (
    rates.input * Math.max(0, usage.input)
    + rates.output * Math.max(0, usage.output)
    + rates.cacheRead * Math.max(0, usage.cacheRead)
    + rates.cacheWrite * Math.max(0, usage.cacheWrite)
  ) / TOKENS_PER_MILLION
}

/**
 * Format accumulated spend like pi's session footer.
 * @param costUsd - Accumulated estimated cost in US dollars.
 * @returns A dollar-prefixed value with three fractional digits.
 */
export function formatCostUsd(costUsd: number): string {
  return `$${Math.max(0, Number.isFinite(costUsd) ? costUsd : 0).toFixed(3)}`
}
