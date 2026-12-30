const MUTE_KEY = 'transparent-muted';

let audio: AudioContext | null = null;
let unlocked = false;

function muted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function isMuted(): boolean {
  return muted();
}

export function setMuted(next: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, next ? '1' : '0');
  } catch {
    /* headless or private mode */
  }
}

export function unlockFeedback(): void {
  if (unlocked) return;
  unlocked = true;
  try {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    audio = new Ctor();
    void audio.resume();
  } catch {
    audio = null;
  }
}

function tone(freq: number, duration: number, type: OscillatorType, gain = 0.04, delay = 0): void {
  if (!audio || muted()) return;
  try {
    const osc = audio.createOscillator();
    const amp = audio.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    amp.gain.value = gain;
    osc.connect(amp);
    amp.connect(audio.destination);
    const start = audio.currentTime + delay;
    osc.start(start);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.stop(start + duration);
  } catch {
    /* ignore */
  }
}

function buzz(pattern: number | number[]): void {
  if (muted()) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* ignore */
  }
}

export function arrivalFeedback(): void {
  unlockFeedback();
  tone(520, 0.12, 'sine', 0.025);
  tone(780, 0.16, 'sine', 0.018, 0.08);
}

export function tapFeedback(): void {
  unlockFeedback();
  tone(420, 0.06, 'triangle', 0.03);
  buzz(10);
}

export function tickFeedback(): void {
  tone(680, 0.04, 'square', 0.02);
}

export function successFeedback(): void {
  unlockFeedback();
  tone(523, 0.12, 'sine', 0.05);
  tone(659, 0.14, 'sine', 0.045, 0.08);
  tone(784, 0.18, 'sine', 0.04, 0.16);
  buzz([15, 30, 25]);
}

export function revealFeedback(): void {
  unlockFeedback();
  tone(140, 0.22, 'sawtooth', 0.05);
  buzz(25);
}

export function crackFeedback(): void {
  unlockFeedback();
  tone(1800, 0.05, 'square', 0.05);
  tone(420, 0.12, 'sawtooth', 0.04, 0.03);
  buzz([20, 20, 40]);
}

export function shimmerFeedback(): void {
  unlockFeedback();
  tone(920, 0.16, 'sine', 0.03);
}
