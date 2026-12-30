// One recipient rule for production settlement and the local mock.
// A card leaves the player who used it and cannot stay with the current owner.
// Previous recipients stay eligible. Fewer than two remaining players means no draw.

export function drawRecipient(
  roster: string[],
  playedBy: string,
  seed: string,
  owner?: string,
): string | null {
  const pool = roster.filter((id) => id && id !== playedBy && id !== owner);
  if (pool.length < 2) return null;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return pool[Math.abs(hash) % pool.length] ?? null;
}
