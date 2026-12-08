/**
 * Keep the screen on: Screen Wake Lock + a silent looping sound (so the browser never throttles the tab).
 * Browsers only allow both after a click or key press, so call this from a user gesture.
 */
let sentinel: { release: () => Promise<void>; addEventListener: (t: string, f: () => void) => void } | null = null;
let silent: HTMLAudioElement | null = null;
let wanted = false;
const listeners = new Set<(on: boolean) => void>();
let state = { wakeLock: false, audio: false };
const emit = () => listeners.forEach((l) => l(state.wakeLock || state.audio));
export const onAwakeChange = (fn: (on: boolean) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

function silentWavUrl(): string {
  const rate = 8000; const n = rate; // 1 second of silence
  const buf = new ArrayBuffer(44 + n); const v = new DataView(buf);
  const w = (o: number, t: string) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

async function acquire() {
  try {
    const nav = navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<typeof sentinel> } };
    if (nav.wakeLock) {
      sentinel = await nav.wakeLock.request('screen');
      state = { ...state, wakeLock: true };
      sentinel?.addEventListener('release', () => { state = { ...state, wakeLock: false }; emit(); });
    }
  } catch { state = { ...state, wakeLock: false }; }
  try {
    if (!silent) { silent = new Audio(silentWavUrl()); silent.loop = true; silent.volume = 1; }
    await silent.play();
    state = { ...state, audio: true };
  } catch { state = { ...state, audio: false }; }
  emit();
}

export async function keepAwake(): Promise<boolean> {
  wanted = true;
  await acquire();
  return state.wakeLock || state.audio;
}
export function stopKeepAwake() {
  wanted = false;
  void sentinel?.release(); sentinel = null; silent?.pause();
  state = { wakeLock: false, audio: false }; emit();
}
if (typeof document !== 'undefined') {
  // The wake lock is released when the tab is hidden; take it again when it comes back.
  document.addEventListener('visibilitychange', () => { if (wanted && document.visibilityState === 'visible') void acquire(); });
}
