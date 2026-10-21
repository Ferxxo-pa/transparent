/** Dev-only controls (simulate votes, demo previews) render only with ?dev=1. */
export function isDevMode(search: string = typeof window !== 'undefined' ? window.location.search : ''): boolean {
  return new URLSearchParams(search).get('dev') === '1';
}

/** A room is "staked" only when it has a positive SOL buy-in. Free rooms never show SOL. */
export function isStakedRoom(buyInAmount: number | null | undefined): boolean {
  return typeof buyInAmount === 'number' && buyInAmount > 0;
}

// TODO(Ezven): placeholder free-mode skip penalty copy — confirm wording/rule.
export const FREE_SKIP_COPY = 'costs you a point';
