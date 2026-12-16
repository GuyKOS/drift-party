/**
 * The game's sound, made in the browser with Web Audio: no sound files, nothing to license.
 *
 *  - Music: an original looping track, scheduled ahead on the audio clock (garage, harbour, snow and results moods).
 *  - Countdown beeps: 3, 2, 1, GO.
 *  - Your kart: tyre screech while drifting (a chirp as it starts), a recorded nitro (pitched up, with a cute slide) on a boost, a chime when the drift gauge fills, a soft bonk
 *    on a wall or another kart.
 *    Found by comparing your kart with the last frame.
 *
 * Browsers start audio only after a tap or a key, so nothing plays until the first one. M (or the speaker button)
 * mutes; the choice is kept.
 */
import { KART, type Kart } from '../../shared/kart';

export type MusicMood = 'garage' | 'harbor' | 'snow' | 'results' | null;

const MUTE_KEY = 'drift-party.muted';
/** Semitones from A4 (440 Hz) to Hz. */
const hz = (semi: number) => 440 * 2 ** (semi / 12);

export function createAudio() {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const ctx = Ctx ? new Ctx() : null;
  let muted = false;
  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* storage may be off in a frame */ }

  // ---- mixing: music and effects into a gentle limiter ----
  const master = ctx?.createGain();
  const music = ctx?.createGain();
  const sfx = ctx?.createGain();
  if (ctx && master && music && sfx) {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 6;
    master.gain.value = muted ? 0 : 0.9;
    music.gain.value = 0.32;
    sfx.gain.value = 0.8;
    music.connect(master);
    sfx.connect(master);
    master.connect(limiter).connect(ctx.destination);
  }

  // One second of white noise, reused by every noisy sound.
  const noise = ctx ? (() => {
    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  })() : null;

  function noiseSource(loop = false) {
    const src = ctx!.createBufferSource();
    src.buffer = noise;
    src.loop = loop;
    return src;
  }

  /** A short tone with a quick attack and an exponential release. */
  function tone(freq: number, at: number, length: number, volume: number, type: OscillatorType = 'sine', out: AudioNode = sfx!, glideTo?: number) {
    if (!ctx) return;
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, at + length);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(out);
    osc.start(at);
    osc.stop(at + length + 0.02);
  }

  /** A filtered burst of noise (hits, hats, whooshes). */
  function burst(at: number, length: number, volume: number, type: BiquadFilterType, freq: number, out: AudioNode = sfx!, sweepTo?: number, q = 1) {
    if (!ctx) return;
    const src = noiseSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(freq, at);
    if (sweepTo) filter.frequency.exponentialRampToValueAtTime(sweepTo, at + length);
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    src.connect(filter).connect(gain).connect(out);
    src.start(at, Math.random() * 0.5);
    src.stop(at + length + 0.02);
  }

  // ---- boost: a recorded nitro sound (Pixabay, freesound_community "nitro activation" 48077; free to use) ----
  let nitro: AudioBuffer | undefined, nitroPlaying: { src: AudioBufferSourceNode; gain: GainNode } | undefined;
  let nitroLoading = false;
  function loadNitro() {
    if (!ctx || nitroLoading) return;
    nitroLoading = true;
    fetch(new URL('../assets/sound/nitro.mp3', import.meta.url).href)
      .then(r => r.arrayBuffer())
      .then(data => ctx.decodeAudioData(data))
      .then(buffer => { nitro = buffer; })
      .catch(() => { nitroLoading = false; });
  }
  function playNitro(at: number) {
    if (!ctx || !nitro) return;
    stopNitro(at, 0.05);
    // Made cuter: played half again as fast (higher and lighter), with the deep rumble cut out, so it is a
    // playful whoosh rather than a roar.
    const src = ctx.createBufferSource(), gain = ctx.createGain(), noRumble = ctx.createBiquadFilter();
    src.buffer = nitro;
    src.playbackRate.value = 1.5;
    noRumble.type = 'highpass';
    noRumble.frequency.value = 450;
    // The recording ends in a long hiss: take the top off, and fade it out after the first burst instead.
    const noHiss = ctx.createBiquadFilter();
    noHiss.type = 'lowpass';
    noHiss.frequency.value = 3200;
    const level = 0.18; // a fifth of the first level (0.9): the recording is loud
    gain.gain.setValueAtTime(level, at);
    gain.gain.setValueAtTime(level, at + 0.4);
    gain.gain.exponentialRampToValueAtTime(0.0005, at + 0.95);
    src.connect(noRumble).connect(noHiss).connect(gain).connect(sfx!);
    src.start(at);
    src.stop(at + 1);
    // On top, a bouncy little "wheee": a quick rising slide and three sparkly notes.
    tone(500, at, 0.22, 0.08, 'sine', sfx!, 1300);
    [hz(15), hz(19), hz(22)].forEach((f, i) => tone(f, at + 0.06 + i * 0.06, 0.18, 0.05, 'triangle'));
    src.onended = () => { if (nitroPlaying?.src === src) nitroPlaying = undefined; };
    nitroPlaying = { src, gain };
  }
  function stopNitro(at: number, time = 0.3) {
    if (!nitroPlaying) return;
    const { src, gain } = nitroPlaying;
    gain.gain.setTargetAtTime(0, at, time / 3);
    src.stop(at + time);
    nitroPlaying = undefined;
  }

  // ---- drifting: tyre screech, always running, faded in while you drift ----
  type Loop = { gain: GainNode; set(charge: number): void };
  let screech: Loop | undefined;
  function startLoops() {
    if (!ctx || screech) return;
    // Rubber on asphalt: a narrow band of noise, plus a wobbling squeal tone, both rising as the drift charges.
    const src = noiseSource(true), band = ctx.createBiquadFilter(), hiss = ctx.createGain();
    band.type = 'bandpass';
    band.Q.value = 6;
    hiss.gain.value = 0.9;
    const squeal = ctx.createOscillator(), wobble = ctx.createOscillator(), wobbleDepth = ctx.createGain(), squealGain = ctx.createGain();
    squeal.type = 'triangle';
    wobble.frequency.value = 13;
    wobbleDepth.gain.value = 35;
    squealGain.gain.value = 0.18;
    wobble.connect(wobbleDepth).connect(squeal.frequency);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(band).connect(hiss).connect(gain);
    squeal.connect(squealGain).connect(gain);
    gain.connect(sfx!);
    src.start();
    squeal.start();
    wobble.start();
    screech = {
      gain,
      set(charge) {
        const t = ctx!.currentTime;
        band.frequency.setTargetAtTime(2000 + charge * 900, t, 0.1);
        squeal.frequency.setTargetAtTime(950 + charge * 450, t, 0.1);
      },
    };
  }
  const fade = (loop: Loop | undefined, to: number, time = 0.08) => loop?.gain.gain.setTargetAtTime(to, ctx!.currentTime, time);

  // ---- music: a step sequencer on the audio clock ----
  type Song = { bpm: number; chords: number[][]; bass: boolean; drums: 'full' | 'soft' | 'none'; lead: OscillatorType; bells: boolean; arp: number[] };
  const songs: Record<Exclude<MusicMood, null>, Song> = {
    // Chords as semitones from A4. Harbour: A minor, F, C, G; driving and a little moody, like the night city.
    harbor: { bpm: 138, chords: [[-12, -9, -5], [-16, -12, -9], [-9, -5, -2], [-14, -10, -7]], bass: true, drums: 'full', lead: 'square', bells: false, arp: [0, 1, 2, 1, 0, 2, 1, 2] },
    // Snow: C, A minor, F, G with sleigh bells on the off-beats.
    snow: { bpm: 132, chords: [[-9, -5, -2], [-12, -9, -5], [-16, -12, -9], [-14, -10, -7]], bass: true, drums: 'full', lead: 'triangle', bells: true, arp: [0, 2, 1, 2, 0, 2, 1, 2] },
    garage: { bpm: 104, chords: [[-9, -5, -2], [-14, -10, -7], [-12, -9, -5], [-16, -12, -9]], bass: true, drums: 'soft', lead: 'triangle', bells: false, arp: [0, 1, 2, 1] },
    results: { bpm: 96, chords: [[-9, -5, -2], [-16, -12, -9], [-14, -10, -7], [-9, -5, -2]], bass: true, drums: 'none', lead: 'sine', bells: false, arp: [0, 1, 2, 1] },
  };
  let mood: MusicMood = null, step = 0, nextAt = 0;
  let scheduler: number | undefined;
  function scheduleMusic() {
    if (!ctx || !mood) return;
    const song = songs[mood], sixteenth = 60 / song.bpm / 4;
    while (nextAt < ctx.currentTime + 0.15) {
      const at = nextAt, beat = step % 16, chord = song.chords[Math.floor(step / 16) % song.chords.length];
      const root = chord[0];
      if (song.drums !== 'none') {
        if (beat % 4 === 0 && (song.drums === 'full' || beat % 8 === 0)) tone(150, at, 0.18, song.drums === 'full' ? 0.55 : 0.3, 'sine', music!, 42);
        if (beat % 8 === 4 && song.drums === 'full') burst(at, 0.14, 0.32, 'bandpass', 1800, music!, undefined, 0.7);
        if (beat % 2 === 1) burst(at, 0.04, song.drums === 'full' ? 0.14 : 0.07, 'highpass', 7000, music!);
      }
      if (song.bass && (beat % 4 === 0 || (song.drums === 'full' && beat % 4 === 3))) {
        tone(hz(root - 24), at, sixteenth * (beat % 4 === 0 ? 2.6 : 0.9), 0.34, 'triangle', music!);
      }
      if (beat % 2 === 0) {
        const note = chord[song.arp[(beat / 2) % song.arp.length]] + (beat >= 8 ? 12 : 0);
        tone(hz(note), at, sixteenth * 1.6, song.lead === 'square' ? 0.07 : 0.12, song.lead, music!);
      }
      if (song.bells && beat % 4 === 2) {
        tone(hz(chord[2] + 24), at, 0.25, 0.05, 'sine', music!);
        burst(at, 0.06, 0.08, 'highpass', 9000, music!);
      }
      nextAt += sixteenth;
      step++;
    }
  }
  function setMusic(next: MusicMood) {
    if (next === mood) return;
    mood = next;
    step = 0;
    if (ctx) nextAt = ctx.currentTime + 0.1;
    if (!scheduler && next) scheduler = window.setInterval(scheduleMusic, 40);
    if (!next && scheduler) { clearInterval(scheduler); scheduler = undefined; }
  }

  // ---- your kart's events, from one frame to the next ----
  let last: { drift: number; impact: number; contactDelay: number; boost: number; charge: number } | undefined;
  let boostAt = 0, hitAt = 0, bumpAt = 0;

  const now = () => ctx?.currentTime ?? 0;
  const api = {
    /** Call on the first tap or key: browsers keep audio off until then. */
    unlock() {
      if (!ctx) return;
      if (ctx.state === 'suspended') void ctx.resume();
      startLoops();
      loadNitro();
    },
    get muted() { return muted; },
    toggleMute() {
      muted = !muted;
      try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* not kept */ }
      master?.gain.setTargetAtTime(muted ? 0 : 0.9, now(), 0.05);
      return muted;
    },
    /** Paused, hidden tab or a menu: everything goes quiet (music too). */
    pause(paused: boolean) {
      if (!ctx) return;
      if (paused && ctx.state === 'running') void ctx.suspend();
      if (!paused && ctx.state === 'suspended' && screech) void ctx.resume();
    },
    music: setMusic,
    /** Your kart this frame. `driving`: the race is on and you have not finished; otherwise the screech fades out. */
    drive(k: Kart, driving: boolean) {
      if (!ctx || !screech) return;
      const t = now(), drifting = driving && k.drift !== 0 && !k.air;
      screech.set(Math.min(1, k.charge / KART.fullCharge));
      fade(screech, drifting ? 0.07 : 0, drifting ? 0.03 : 0.08);
      if (last && driving) {
        // Into a drift: a sharp chirp as the tyres break loose.
        if (drifting && last.drift === 0) {
          burst(t, 0.18, 0.1, 'bandpass', 2600, sfx!, 1700, 5);
          tone(1300, t, 0.16, 0.03, 'triangle', sfx!, 900);
        }
        // Speeding up (boost pad, drift turbo, item): the nitro sound, faded out when the boost runs out.
        if (k.boost > last.boost + 0.3 && t - boostAt > 0.4) {
          boostAt = t;
          playNitro(t);
        }
        // The drift gauge is full: a bright two-note chime with a sparkle, so you know the boost is ready.
        if (k.charge >= KART.fullCharge && last.charge < KART.fullCharge) {
          tone(hz(19), t, 0.35, 0.16, 'triangle');
          tone(hz(26), t + 0.09, 0.55, 0.16, 'triangle');
          tone(hz(38), t + 0.09, 0.4, 0.05, 'sine');
          burst(t + 0.09, 0.25, 0.06, 'highpass', 8000);
        }
        // Hitting a wall: a soft, rounded "bonk", never more often than twice a second.
        if (k.impact > 0 && last.impact === 0 && t - hitAt > 0.5) {
          hitAt = t;
          const force = Math.max(0.35, k.force);
          tone(210, t, 0.16, 0.22 * force, 'sine', sfx!, 120);
          burst(t, 0.12, 0.12 * force, 'lowpass', 500);
        }
        // Bumping another kart: a light, low tap, no more than every 0.6 s.
        if (k.contactDelay > last.contactDelay + 0.1 && t - bumpAt > 0.6) {
          bumpAt = t;
          tone(170, t, 0.09, 0.12, 'sine', sfx!, 130);
        }
      }
      if (nitroPlaying && (!driving || k.boost <= 0)) stopNitro(t);
      last = { drift: drifting ? k.drift : 0, impact: k.impact, contactDelay: k.contactDelay, boost: k.boost, charge: k.charge };
    },
    /** One countdown second: 3, 2 and 1 beep the same note, GO goes an octave up and rings longer. */
    countdown(go: boolean) {
      const t = now();
      tone(go ? hz(15) : hz(3), t, go ? 0.6 : 0.25, 0.15, 'square');
      tone(go ? hz(15) : hz(3), t, go ? 0.6 : 0.25, 0.1, 'triangle');
    },
  };
  return api;
}
