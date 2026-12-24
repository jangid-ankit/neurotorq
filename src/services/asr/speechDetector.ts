import {
  ASR_CHUNK_BYTES,
  ASR_DIGITAL_SILENCE_DBFS,
  ASR_NOISE_RANK,
  ASR_NOISE_WINDOW_MS,
  ASR_SAMPLE_RATE,
  ASR_SPEECH_CEILING_DBFS,
  ASR_SPEECH_FLOOR_DBFS,
  ASR_SPEECH_MARGIN_DB,
} from './constants';
import {int16PcmToFloat32} from './energyVad';

const FRAME_MS = (ASR_CHUNK_BYTES / (ASR_SAMPLE_RATE * 2)) * 1000;
const WINDOW_FRAMES = Math.round(ASR_NOISE_WINDOW_MS / FRAME_MS);

export interface SpeechInChunk {
  /** Bytes of the chunk that are speech. */
  speechBytes: number;
  /** True when any frame of the chunk reaches `ASR_SPEECH_CEILING_DBFS`. */
  aboveCeiling: boolean;
}

// Two cascaded high-pass stages for the detector only. Keep their state
// across PCM callbacks so a chunk boundary doesn't create a transient.
const RUMBLE_ALPHA = 1 - Math.exp((-2 * Math.PI * 220) / ASR_SAMPLE_RATE);

/**
 * Judges a live 16-bit PCM stream, 50 ms frame by 50 ms frame, against the
 * room it was recorded in. A frame is speech when it stands
 * `ASR_SPEECH_MARGIN_DB` above the room level (the `ASR_NOISE_RANK`-quietest
 * frame of the last `ASR_NOISE_WINDOW_MS`), with that threshold held between
 * `ASR_SPEECH_FLOOR_DBFS` and `ASR_SPEECH_CEILING_DBFS`. Keep one detector per
 * stream: the room level is built from the frames it has seen.
 */
export class SpeechDetector {
  private levels: number[] = [];
  lastDb = -Infinity;
  lastThresholdDb = -Infinity;
  private low1 = 0;
  private low2 = 0;

  constructor(
    private readonly limits = {
      floor: ASR_SPEECH_FLOOR_DBFS,
      ceiling: ASR_SPEECH_CEILING_DBFS,
      ignoreDigitalSilence: true,
    },
    private readonly engineRunning = false,
  ) {}

  private frameDb(frame: Uint8Array): number {
    const samples = int16PcmToFloat32(frame);
    if (!samples.length) {
      return -Infinity;
    }
    let sumSquares = 0;
    for (let i = 0; i < samples.length; i++) {
      let sample = samples[i]!;
      if (this.engineRunning) {
        this.low1 += RUMBLE_ALPHA * (sample - this.low1);
        sample -= this.low1;
        this.low2 += RUMBLE_ALPHA * (sample - this.low2);
        sample -= this.low2;
      }
      sumSquares += sample * sample;
    }
    return 10 * Math.log10(sumSquares / samples.length);
  }

  push(chunk: Uint8Array, holdNoiseFloor = false): SpeechInChunk {
    let speechBytes = 0;
    let aboveCeiling = false;
    for (let offset = 0; offset < chunk.length; offset += ASR_CHUNK_BYTES) {
      const frame = chunk.subarray(offset, offset + ASR_CHUNK_BYTES);
      const db = this.frameDb(frame);
      this.lastDb = db;
      if (this.limits.ignoreDigitalSilence && db < ASR_DIGITAL_SILENCE_DBFS) {
        continue;
      }
      if (
        !holdNoiseFloor &&
        (this.engineRunning || frame.length === ASR_CHUNK_BYTES)
      ) {
        this.levels.push(db);
        if (this.levels.length > WINDOW_FRAMES) {
          this.levels.shift();
        }
      }
      if (!holdNoiseFloor || !this.levels.length) {
        this.lastThresholdDb = this.threshold();
      }
      if (db >= this.lastThresholdDb) {
        speechBytes += frame.length;
      }
      if (db >= this.limits.ceiling) {
        aboveCeiling = true;
      }
    }
    return {speechBytes, aboveCeiling};
  }

  private threshold(): number {
    if (this.levels.length === 0) {
      return this.limits.ceiling;
    }
    const sorted = [...this.levels].sort((a, b) => a - b);
    if (this.engineRunning) {
      // At idle, adjacent frames can alternate between exhaust pulses
      // and gaps. Measure above the pulses (upper quartile), not the gaps.
      // Twice the background RMS is about 6 dB. No absolute ceiling here.
      const idle = sorted[Math.ceil(sorted.length * 0.75) - 1]!;
      return Math.max(this.limits.floor, idle + 20 * Math.log10(2));
    }
    const room = sorted[Math.min(ASR_NOISE_RANK, sorted.length) - 1]!;
    return Math.min(
      this.limits.ceiling,
      Math.max(this.limits.floor, room + ASR_SPEECH_MARGIN_DB),
    );
  }
}
