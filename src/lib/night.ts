// Rules for a shared table: invite links, who can sit down, and the round clock.
// Pure so the awkward cases can be tested without a browser.

export const MAX_PLAYERS = 8;
export const ANSWER_SECONDS = 12;
export const REVEAL_MS = 2200;

export const MESSAGES = {
  wrongCode: 'That code doesn’t match a room. Check the digits and try again.',
  full: 'This room is full. Eight people is the limit.',
  alreadyStarted: 'That game already started. Ask the host for a new code.',
  hostClosed: 'The host closed the room. You can head home and start a new one.',
  needTwo: 'You need at least two people to keep playing. You’re back in the lobby.',
  playerLeft: (name: string) => `${name} left the round.`,
} as const;

export function shareUrl(origin: string, roomCode: string): string {
  const base = origin.replace(/\/$/, '');
  return `${base}/join/${roomCode}`;
}

export function secondsLeft(startedAt: number, now: number, total = ANSWER_SECONDS): number {
  if (now < startedAt) return total;
  return Math.max(0, total - Math.floor((now - startedAt) / 1000));
}

export type JoinDecision =
  | { action: 'join' }
  | { action: 'rejoin' }
  | { action: 'block'; message: string };

export function joinDecision(input: {
  found: boolean;
  status: string;
  seated: boolean;
  playerCount: number;
}): JoinDecision {
  if (!input.found) return { action: 'block', message: MESSAGES.wrongCode };
  if (input.status === 'cancelled') return { action: 'block', message: MESSAGES.hostClosed };
  if (input.seated) return { action: 'rejoin' };
  if (input.status !== 'waiting') return { action: 'block', message: MESSAGES.alreadyStarted };
  if (input.playerCount >= MAX_PLAYERS) return { action: 'block', message: MESSAGES.full };
  return { action: 'join' };
}

/** Fields cleared when the same group plays another round. */
export function rematchPatch() {
  return {
    status: 'waiting' as const,
    game_phase: null,
    current_round: 0,
    current_question_index: 0,
    current_hot_seat_player: null,
    storyteller_choice: null,
  };
}
