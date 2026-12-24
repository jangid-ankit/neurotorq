import {
  ASR_CHUNK_BYTES,
  ASR_SPEECH_MARGIN_DB,
  ASR_MAX_SEGMENT_MS,
  ASR_MIN_SPEECH_MS,
  ASR_SAMPLE_RATE,
  ASR_SEGMENT_LEAD_IN_MS,
  ASR_VAD_RMS_FLOOR,
} from '../asr/constants';
import {SpeechDetector} from '../asr/speechDetector';

import {vtrace} from '../../utils/voiceTrace';

import {VOICE_ENDPOINT_HANG_MS} from './constants';

const BYTES_PER_MS = (ASR_SAMPLE_RATE * 2) / 1000;

// Keep the decoder's absolute minimum. Allow the live gate to rise by
// at most one speech margin in a noisy room.
const FLOOR_DB = 20 * Math.log10(ASR_VAD_RMS_FLOOR);
const detector = () =>
  new SpeechDetector({
    floor: FLOOR_DB,
    ceiling: FLOOR_DB + ASR_SPEECH_MARGIN_DB,
    // A gated mic can deliver exact zeros before a quiet question. Let
    // those frames establish a quiet room instead of using speech as room.
    ignoreDigitalSilence: false,
  });

/**
 * Finds the end of one spoken utterance in a live 16-bit PCM stream: a
 * pause of `VOICE_ENDPOINT_HANG_MS` after at least `ASR_MIN_SPEECH_MS` of
 * voiced audio, or `ASR_MAX_SEGMENT_MS` of audio. Silence before speech is
 * trimmed to a short lead-in; voiced blips too short to be speech are
 * dropped once the silence after them reaches the hang.
 */
export class Endpointer {
  private room = detector();
  private started = 0;
  private last = 0;
  private callbacks = 0;
  private received = 0;
  private minBytes = Infinity;
  private maxBytes = 0;
  private maxGap = 0;
  private low = 0;
  private high = -Infinity;
  private resets = 0;
  private chunks: Uint8Array[] = [];
  private bytes = 0;
  private voicedBytes = 0;
  private silentBytes = 0;

  /** True once enough voiced audio was heard to count as speech. */
  get hasSpeech(): boolean {
    return this.voicedBytes >= ASR_MIN_SPEECH_MS * BYTES_PER_MS;
  }

  get voicedMs(): number {
    return Math.round(this.voicedBytes / BYTES_PER_MS);
  }

  push(chunk: Uint8Array): 'none' | 'endpoint' {
    if (!chunk.length) {
      return 'none';
    }
    const now = Date.now();
    if (!this.callbacks) {
      this.started = now;
    } else {
      this.maxGap = Math.max(this.maxGap, now - this.last);
    }
    this.last = now;
    this.callbacks++;
    this.received += chunk.length;
    this.minBytes = Math.min(this.minBytes, chunk.length);
    this.maxBytes = Math.max(this.maxBytes, chunk.length);
    // Preserve ordering when the bridge batches speech and a pause together.
    for (let i = 0; i < chunk.length; i += ASR_CHUNK_BYTES) {
      const frame = chunk.subarray(i, i + ASR_CHUNK_BYTES);
      this.chunks.push(frame);
      this.bytes += frame.length;
      const {speechBytes} = this.room.push(frame);
      const db = Math.max(-100, Math.round(this.room.lastDb));
      this.low = Math.min(this.low, db);
      this.high = Math.max(this.high, db);
      if (speechBytes) {
        if (this.silentBytes && this.voicedBytes) {
          this.resets++;
        }
        this.voicedBytes += speechBytes;
        this.silentBytes = 0;
      } else {
        this.silentBytes += frame.length;
      }
      const paused = this.silentBytes >= VOICE_ENDPOINT_HANG_MS * BYTES_PER_MS;
      const full = this.bytes >= ASR_MAX_SEGMENT_MS * BYTES_PER_MS;
      if (paused || full) {
        if (this.hasSpeech) {
          this.trace(paused ? 'pause' : 'max');
          return 'endpoint';
        }
        if (this.voicedBytes) {
          this.resets++;
          this.voicedBytes = 0;
        }
      }
      if (!this.voicedBytes) {
        this.trimLeadIn();
      }
    }
    if (this.callbacks % 40 === 0) {
      this.trace('progress');
    }
    return 'none';
  }

  trace(reason: string) {
    if (!this.callbacks) {
      return;
    }
    vtrace('vad.stats', {
      reason,
      calls: this.callbacks,
      minBytes: this.minBytes,
      maxBytes: this.maxBytes,
      wallMs: Date.now() - this.started,
      audioMs: Math.round(this.received / BYTES_PER_MS),
      maxGapMs: this.maxGap,
      lastDb: Math.max(-100, Math.round(this.room.lastDb)),
      lowDb: this.low,
      highDb: this.high,
      voicedMs: this.voicedMs,
      quietMs: Math.round(this.silentBytes / BYTES_PER_MS),
      resets: this.resets,
    });
  }

  /** A manual endpoint: true when there is speech to transcribe. */
  tap(): boolean {
    return this.hasSpeech;
  }

  /** The buffered utterance; the endpointer starts over. */
  take(): Uint8Array {
    const pcm = new Uint8Array(this.bytes);
    let offset = 0;
    for (const chunk of this.chunks) {
      pcm.set(chunk, offset);
      offset += chunk.length;
    }
    this.reset();
    return pcm;
  }

  reset(): void {
    this.room = detector();
    this.callbacks = 0;
    this.received = 0;
    this.maxBytes = 0;
    this.maxGap = 0;
    this.resets = 0;
    this.minBytes = Infinity;
    this.low = 0;
    this.high = -Infinity;
    this.chunks = [];
    this.bytes = 0;
    this.voicedBytes = 0;
    this.silentBytes = 0;
  }

  private trimLeadIn(): void {
    const keep = ASR_SEGMENT_LEAD_IN_MS * BYTES_PER_MS;
    while (
      this.chunks.length > 1 &&
      this.bytes - this.chunks[0]!.length >= keep
    ) {
      this.bytes -= this.chunks.shift()!.length;
    }
  }
}
