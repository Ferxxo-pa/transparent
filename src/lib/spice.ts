import { QUESTIONS } from '../types/game.ts';

export type SpiceSetting = 'mild' | 'spicy';

/**
 * Fail closed: the mild pool is an explicit, hand-reviewed allowlist (exact text).
 * Anything not listed here — including new questions — is treated as 18+ until
 * someone reviews it and adds it. Keyword matching let implied sexual/blackout
 * prompts leak (e.g. "woken up next to someone…"), so it is no longer used.
 */
export const MILD_QUESTIONS: ReadonlySet<string> = new Set([
  "What's the biggest secret you're keeping from your best friend right now?",
  "Have you ever gone through someone's phone? What did you find?",
  "What's the most money you've lost being stupid? Be specific.",
  "Have you ever lied about how much money you make? By how much?",
  "What's a promise you made to someone and completely broke without feeling bad?",
  "Have you ever taken credit for someone else's work? What happened after?",
  "What's the pettiest reason you've ever ended a friendship?",
  "What's the biggest lie you've ever told your parents and do they still believe it?",
  "What's the most embarrassing thing you've been caught doing?",
  "Have you ever cheated on a test or an assignment? How and did you get caught?",
  "What's a red flag you have that you know about but refuse to fix?",
  "What's the most embarrassing thing in your camera roll right now?",
  "What's the most embarrassing thing you've cried about?",
  "What's the worst date you've ever been on and what made it so bad?",
  "What's a hill you'll die on that everyone else thinks is insane?",
  "If you could read one person in this room's mind for a day who and what do you think you'd find?",
  "Who in this room would be the worst to be stuck on a deserted island with and why?",
  "What's the biggest lie you've told THIS WEEK?",
  "What's the most delusional thing you currently believe about yourself?",
  "Have you ever ruined something good because you got bored? What was it?",
  "If this room had a group chat without you in it what do you think they'd say about you?",
  "What's the most humiliating rejection you've ever experienced? Public or private?",
  "Have you ever cried in public and couldn't stop? What caused it?",
  "Have you ever been caught in a lie that completely blew up in your face?",
  "Have you ever ghosted someone who genuinely cared about you? Do you regret it?",
  "What's something you've done that you'd literally pay money for people to forget?",
  "What's a small lie you tell so often it barely feels like lying?",
  "What's the most childish thing you still do when nobody is watching?",
  "Who in this room would survive a zombie apocalypse the longest, and why?",
]);

const MILD_BLOCK = /sex|hook\s*up|hooked up|body count|nude|naked|drunk|black(?:ed)? out|toilet|peed|shit|orgasm|porn|kink|one[- ]night/i;

export function isFamilySafePrompt(prompt: string): boolean {
  return !MILD_BLOCK.test(prompt);
}

export function isMildQuestion(question: string): boolean {
  return MILD_QUESTIONS.has(question) && isFamilySafePrompt(question);
}

export function questionIndices(spice: SpiceSetting | undefined): number[] {
  if (spice === 'spicy') return QUESTIONS.map((_, index) => index);
  return QUESTIONS.map((question, index) => (isMildQuestion(question) ? index : -1)).filter((index) => index >= 0);
}

export function questionText(index: number | null | undefined): string {
  if (typeof index === 'number' && QUESTIONS[index]) return QUESTIONS[index];
  const mild = questionIndices('mild');
  return QUESTIONS[mild[0] ?? 0] ?? '';
}

export function pickQuestionIndex(spice: SpiceSetting | undefined, used: number[]): number {
  const pool = questionIndices(spice);
  const available = pool.filter((index) => !used.includes(index));
  const source = available.length > 0 ? available : pool;
  return source[Math.floor(Math.random() * source.length)] ?? 0;
}
