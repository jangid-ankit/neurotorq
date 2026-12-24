import {ASR_CHUNK_BYTES} from '../../asr/constants';
import {Endpointer} from '../endpointer';

const CHUNK_MS = 50;

const chunk = (amplitude: number): Uint8Array => {
  const pcm = new Uint8Array(ASR_CHUNK_BYTES);
  const view = new DataView(pcm.buffer);
  for (let i = 0; i < ASR_CHUNK_BYTES / 2; i++) {
    view.setInt16(i * 2, (i % 2 ? 1 : -1) * amplitude * 0x7fff, true);
  }
  return pcm;
};
const voiced = () => chunk(0.1);
const silent = () => chunk(0);
const noise = () => chunk(0.005);

const pushFor = (
  endpointer: Endpointer,
  make: () => Uint8Array,
  ms: number,
): Array<'none' | 'endpoint'> =>
  Array.from({length: ms / CHUNK_MS}, () => endpointer.push(make()));

describe('Endpointer', () => {
  it('keeps only a short lead-in of silence before speech', () => {
    const endpointer = new Endpointer();
    pushFor(endpointer, silent, 2000);
    pushFor(endpointer, voiced, 500);
    endpointer.tap();

    const ms = (endpointer.take().length / ASR_CHUNK_BYTES) * CHUNK_MS;
    expect(ms).toBeLessThanOrEqual(850);
    expect(ms).toBeGreaterThanOrEqual(500);
  });

  it('endpoints after 600 ms of silence that follows speech', () => {
    const endpointer = new Endpointer();
    pushFor(endpointer, voiced, 500);
    const results = pushFor(endpointer, silent, 600);

    expect(results.slice(0, -1)).not.toContain('endpoint');
    expect(results[results.length - 1]).toBe('endpoint');
  });

  it('does not endpoint on a pause after less than the minimum speech', () => {
    const endpointer = new Endpointer();
    pushFor(endpointer, voiced, 150);
    const results = pushFor(endpointer, silent, 2000);

    expect(results).not.toContain('endpoint');
    expect(endpointer.hasSpeech).toBe(false);
  });

  it('keeps a short quiet question after digital silence', () => {
    const ep = new Endpointer();
    pushFor(ep, silent, 500);
    pushFor(ep, () => chunk(0.014), 300);
    expect(ep.tap()).toBe(true);
    expect(pushFor(ep, silent, 600)).toContain('endpoint');
  });

  it('counts speech and trailing silence separately in one batched callback', () => {
    const ep = new Endpointer();
    const batch = new Uint8Array(18 * ASR_CHUNK_BYTES);
    for (let i = 0; i < 6; i++) {
      batch.set(voiced(), i * ASR_CHUNK_BYTES);
    }
    expect(ep.push(batch)).toBe('endpoint');
    expect(ep.voicedMs).toBe(300);
    expect(ep.take().length).toBe(batch.length);
  });

  it('recognizes a return to steady noise above the fixed floor', () => {
    const ep = new Endpointer();
    const room = () => chunk(0.018);
    expect(pushFor(ep, room, 1500)).not.toContain('endpoint');
    pushFor(ep, voiced, 500);
    expect(pushFor(ep, room, 400)).not.toContain('endpoint');
    pushFor(ep, voiced, 300);
    expect(pushFor(ep, room, 600)).toContain('endpoint');
  });

  it('does not submit a steady elevated room level alone', () => {
    const ep = new Endpointer();
    expect(pushFor(ep, () => chunk(0.018), 26000)).not.toContain('endpoint');
    expect(ep.tap()).toBe(false);
  });

  it('ends after speech over continuous low-frequency engine rumble', () => {
    const ep = new Endpointer();
    const frame = (talking: boolean) => {
      const data = new Uint8Array(ASR_CHUNK_BYTES);
      const view = new DataView(data.buffer);
      for (let i = 0; i < data.length / 2; i++) {
        const t = (2 * Math.PI * i) / 16000;
        const rumble = 0.16 * Math.sin(60 * t) + 0.06 * Math.sin(120 * t);
        const voice = talking ? 0.09 * Math.sin(800 * t) : 0;
        view.setInt16(i * 2, (rumble + voice) * 0x7fff, true);
      }
      return data;
    };
    const idle = frame(false);
    const talking = frame(true);
    for (let i = 0; i < 20; i++) ep.push(idle, true);
    for (let i = 0; i < 50; i++) expect(ep.push(talking, true)).toBe('none');
    expect(ep.hasSpeech).toBe(true);
    const pause = Array.from({length: 14}, () => ep.push(idle, true));
    expect(pause).toContain('endpoint');
    // Only detection is filtered. Whisper receives the original PCM.
    expect(ep.take().slice(0, idle.length)).toEqual(idle);
  });

  it('rejects a loud varying idle and handles a short question over it', () => {
    const ep = new Endpointer();
    for (let i = 0; i < 5; i++) ep.push(silent(), true);
    const idle = [chunk(0.045), chunk(0.05), chunk(0.055)];
    for (let i = 0; i < 520; i++) {
      expect(ep.push(idle[i % 3], true)).toBe('none');
    }
    expect(ep.tap()).toBe(false);
    for (let i = 0; i < 6; i++) ep.push(chunk(0.12), true);
    expect(ep.tap()).toBe(true);
    for (let i = 0; i < 8; i++) expect(ep.push(idle[i % 3], true)).toBe('none');
    for (let i = 0; i < 8; i++) expect(ep.push(chunk(0.12), true)).toBe('none');
    const pause = Array.from({length: 14}, (_, i) =>
      ep.push(idle[i % 3], true),
    );
    expect(pause).toContain('endpoint');
  });

  it('does not treat regular exhaust pulses between quiet frames as speech', () => {
    const ep = new Endpointer();
    const idle = [chunk(0.015), chunk(0.05)];
    for (let i = 0; i < 40; i++) {
      ep.push(idle[i % 2], true);
    }
    expect(ep.hasSpeech).toBe(false);
    for (let i = 0; i < 10; i++) {
      ep.push(chunk(0.14), true);
    }
    expect(ep.hasSpeech).toBe(true);
    const pause = Array.from({length: 14}, (_, i) =>
      ep.push(idle[i % 2], true),
    );
    expect(pause).toContain('endpoint');
  });

  it('endpoints at the 25 s cap while speech goes on', () => {
    const endpointer = new Endpointer();
    const results = pushFor(endpointer, voiced, 25_000);

    expect(results.indexOf('endpoint')).toBe(results.length - 1);
  });

  it('a tap ends the utterance only once speech was heard', () => {
    const endpointer = new Endpointer();
    pushFor(endpointer, silent, 1000);
    expect(endpointer.tap()).toBe(false);

    pushFor(endpointer, voiced, 400);
    expect(endpointer.tap()).toBe(true);
  });

  it('never endpoints on 30 s of noise below the floor', () => {
    const endpointer = new Endpointer();
    const results = pushFor(endpointer, noise, 30_000);

    expect(results).not.toContain('endpoint');
    expect(endpointer.take().length).toBeLessThanOrEqual(
      (400 / CHUNK_MS) * ASR_CHUNK_BYTES,
    );
  });

  it('starts over after take and reset', () => {
    const endpointer = new Endpointer();
    pushFor(endpointer, voiced, 500);
    endpointer.take();
    expect(endpointer.hasSpeech).toBe(false);

    pushFor(endpointer, voiced, 500);
    endpointer.reset();
    expect(endpointer.hasSpeech).toBe(false);
    expect(endpointer.take().length).toBe(0);
  });
});
