// Plain-language prompts for the current moment in a round.
// Kept pure so the wording can be tested without rendering the app.

export const LABELS = {
  joinGame: 'join a game',
  createGame: 'create a game',
  practiceTitle: 'try a practice game with bots',
  practiceDetail: 'a short game you play alone. two bots take the other seats.',
  startGame: 'start game',
  imReady: "i'm ready",
  imDone: "i'm done",
  playAgain: 'play again',
  truth: 'truth',
  bluff: 'bluff',
  waitingOthers: 'waiting for the others',
} as const;

export interface PlayCueInput {
  isHotSeat: boolean;
  hasVoted: boolean;
  myVote?: 'transparent' | 'fake' | null;
  playerName: string;
  votesIn: number;
  voterCount: number;
}

export interface PlayCue {
  title: string;
  detail: string;
}

export function playCue(input: PlayCueInput): PlayCue {
  const name = (input.playerName || 'they').toLowerCase();
  const voted = `${input.votesIn} of ${input.voterCount} have voted`;

  if (input.isHotSeat) {
    if (input.votesIn < input.voterCount) {
      return {
        title: 'your turn',
        detail: input.votesIn > 0
          ? `say your answer out loud. ${voted}.`
          : 'say your answer out loud. the others are voting.',
      };
    }
    return {
      title: 'your turn',
      detail: 'everyone has voted. tap i\'m done.',
    };
  }

  if (input.hasVoted) {
    const choice = input.myVote === 'fake' ? 'bluff' : 'truth';
    return {
      title: LABELS.waitingOthers,
      detail: `you voted ${choice}. ${voted}.`,
    };
  }

  return {
    title: 'your turn to vote',
    detail: `did ${name} tell the truth?`,
  };
}
