// All SFX synthesized with WebAudio. No assets.

let actx: AudioContext | null = null;
function ctx(): AudioContext {
  if (!actx) actx = new (window.AudioContext || (window as any).webkitAudioContext)();
  if (actx.state === 'suspended') actx.resume();
  return actx;
}

function noiseBuffer(c: AudioContext, dur: number): AudioBuffer {
  const b = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

function env(g: GainNode, t: number, a: number, peak: number, dur: number) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}

function osc(type: OscillatorType, f0: number, f1: number, t: number, dur: number, peak = 0.3) {
  const c = ctx(); const o = c.createOscillator(); const g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  env(g, t, 0.005, peak, dur);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.05);
}

function noise(t: number, dur: number, peak: number, filterFreq = 2000, q = 0.7, type: BiquadFilterType = 'lowpass') {
  const c = ctx(); const s = c.createBufferSource(); s.buffer = noiseBuffer(c, dur);
  const f = c.createBiquadFilter(); f.type = type; f.frequency.value = filterFreq; f.Q.value = q;
  const g = c.createGain(); env(g, t, 0.003, peak, dur);
  s.connect(f).connect(g).connect(c.destination); s.start(t); s.stop(t + dur + 0.05);
}

export const sfx = {
  unlock() { try { ctx(); } catch {} },
  punch() { const t = ctx().currentTime; osc('sine', 160, 50, t, 0.12, 0.5); noise(t, 0.08, 0.4, 1200); },
  slap()  { const t = ctx().currentTime; noise(t, 0.07, 0.5, 4000, 1, 'highpass'); osc('square', 400, 150, t, 0.06, 0.15); },
  whoosh(){ const t = ctx().currentTime; noise(t, 0.18, 0.22, 900, 2, 'bandpass'); },
  block() { const t = ctx().currentTime; osc('square', 220, 180, t, 0.07, 0.25); noise(t, 0.05, 0.2, 2500); },
  heavy() { const t = ctx().currentTime; osc('sine', 120, 35, t, 0.25, 0.7); noise(t, 0.15, 0.5, 800); },
  ko()    { const t = ctx().currentTime; osc('sine', 90, 25, t, 0.7, 0.9); noise(t, 0.5, 0.6, 600); osc('sawtooth', 300, 60, t + 0.05, 0.4, 0.3); },
  kaching(){ const t = ctx().currentTime; osc('square', 1200, 1200, t, 0.07, 0.18); osc('square', 1600, 1600, t + 0.08, 0.12, 0.18); },
  beep(f = 700, dur = 0.09) { const t = ctx().currentTime; osc('square', f, f, t, dur, 0.15); },
  round() { const t = ctx().currentTime; osc('square', 440, 440, t, 0.15, 0.2); osc('square', 660, 660, t + 0.18, 0.15, 0.2); osc('square', 880, 880, t + 0.36, 0.3, 0.25); },
  fight() { const t = ctx().currentTime; osc('sawtooth', 200, 600, t, 0.25, 0.3); osc('square', 880, 880, t + 0.2, 0.2, 0.25); },
  cheer() { const t = ctx().currentTime; noise(t, 0.9, 0.28, 1000, 0.5, 'bandpass'); noise(t, 0.9, 0.2, 3000, 0.5, 'bandpass'); },
  tomato(){ const t = ctx().currentTime; noise(t, 0.1, 0.4, 500); osc('sine', 300, 80, t, 0.1, 0.3); },
  explosion() { const t = ctx().currentTime; noise(t, 0.8, 0.8, 400); osc('sine', 80, 25, t, 0.8, 0.8); },
  laser() { const t = ctx().currentTime; osc('sawtooth', 1800, 200, t, 0.4, 0.3); },
  zap()   { const t = ctx().currentTime; osc('square', 900, 100, t, 0.15, 0.3); noise(t, 0.12, 0.25, 5000, 1, 'highpass'); },
  rise()  { const t = ctx().currentTime; osc('sawtooth', 150, 900, t, 0.8, 0.25); },
  bird()  { const t = ctx().currentTime; for (let i = 0; i < 4; i++) osc('sine', 1800 + i * 200, 2400, t + i * 0.12, 0.1, 0.15); },
  gavel() { const t = ctx().currentTime; osc('sine', 200, 60, t, 0.12, 0.6); noise(t, 0.06, 0.5, 1500); },
  splash(){ const t = ctx().currentTime; noise(t, 0.4, 0.4, 900); },
  drum()  { const t = ctx().currentTime; for (let i = 0; i < 6; i++) { osc('sine', 120, 60, t + i * 0.14, 0.1, 0.3); noise(t + i * 0.14, 0.05, 0.2, 800); } },
  stamp() { const t = ctx().currentTime; osc('sine', 140, 45, t, 0.3, 0.7); noise(t, 0.12, 0.5, 700); },
  choir() { const t = ctx().currentTime; for (const [f, v] of [[220, .18], [277, .14], [330, .14], [440, .1]] as const) osc('sine', f, f * 1.002, t, 1.6, v); osc('sine', 110, 110, t, 1.8, 0.14); },
};
