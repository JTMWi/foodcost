/**
 * The alarm of a kitchen display: three short tones made in the browser, so no sound file is fetched. A browser plays nothing until
 * someone has touched the page once; `unlockSound` is called from that first touch, and `soundReady` says whether it worked.
 */
let ctx: AudioContext | null = null;

export function unlockSound(): boolean {
  if (typeof AudioContext === "undefined") return false;
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
    return true;
  } catch {
    return false;
  }
}

export const soundReady = (): boolean => ctx?.state === "running";

/** Sounds the alarm at a volume from 1 to 100; false when the browser would not play it. */
export function alarm(volume: number): boolean {
  if (!ctx || ctx.state !== "running") return false;
  const loud = Math.min(100, Math.max(1, volume)) / 100;
  for (const [i, hz] of [880, 660, 880].entries()) {
    const start = ctx.currentTime + i * 0.28;
    const tone = ctx.createOscillator();
    const gain = ctx.createGain();
    tone.type = "square";
    tone.frequency.value = hz;
    gain.gain.setValueAtTime(loud * 0.5, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
    tone.connect(gain).connect(ctx.destination);
    tone.start(start);
    tone.stop(start + 0.24);
  }
  return true;
}
