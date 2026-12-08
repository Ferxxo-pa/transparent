// Optional ticks and a short vibration. Off until the player turns them on.
// Reduced motion skips the vibration and any extra movement.

const KEY = 'transparent_feel';

export function feelEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
}

export function setFeelEnabled(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* private mode */
  }
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function'
    && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

let audio: AudioContext | null = null;

export function blip(kind: 'tick' | 'vote' | 'reveal' = 'tick') {
  if (!feelEnabled()) return;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio = audio ?? new Ctx();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = kind === 'reveal' ? 523 : kind === 'vote' ? 392 : 294;
    gain.gain.value = 0.03;
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start();
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.12);
    osc.stop(audio.currentTime + 0.13);
    if (!prefersReducedMotion() && typeof navigator.vibrate === 'function') {
      navigator.vibrate(kind === 'vote' ? 16 : 8);
    }
  } catch {
    /* audio can be blocked until a tap; ignore */
  }
}
