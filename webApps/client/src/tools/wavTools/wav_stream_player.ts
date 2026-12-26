// https://github.com/openai/openai-realtime-console/blob/main/src/lib/wavtools/lib/wav_stream_player.js

import { StreamProcessorSrc } from './worklets/stream_processor.js';
import { AudioAnalysis } from './analysis/audio_analysis.js';

type AnalysisType = 'frequency' | 'music' | 'voice';

interface TrackSampleOffset {
  trackId: string | null;
  offset: number;
  currentTime: number;
}

interface WavStreamPlayerOptions {
  sampleRate?: number;
}

interface StreamProcessorMessage {
  event: 'stop' | 'offset' | 'write' | 'interrupt';
  requestId?: string;
  trackId?: string;
  offset?: number;
  buffer?: Int16Array;
}

/**
 * Plays audio streams received in raw PCM16 chunks from the browser
 */
export class WavStreamPlayer {
  private readonly scriptSrc: string;
  private readonly sampleRate: number;
  private context: AudioContext | null;
  private stream: AudioWorkletNode | null;
  private analyser: AnalyserNode | null;
  private readonly pendingOffsets = new Map<string, (value: TrackSampleOffset | null) => void>();
  private readonly interruptedTrackIds = new Set<string>();

  /**
   * Creates a new WavStreamPlayer instance
   * @param options - Configuration options
   * @returns WavStreamPlayer instance
   */
  constructor({ sampleRate = 44100 }: WavStreamPlayerOptions = {}) {
    this.scriptSrc = StreamProcessorSrc;
    this.sampleRate = sampleRate;
    this.context = null;
    this.stream = null;
    this.analyser = null;
  }

  /**
   * Connects the audio context and enables output to speakers
   * @returns Promise resolving to true when connected
   */
  async connect(): Promise<true> {
    if (this.context) throw new Error('Already connected');
    const context = this.context = new AudioContext({ sampleRate: this.sampleRate });
    try {
      if (context.state === 'suspended') await context.resume();
      if (this.context !== context) throw new DOMException('Playback stopped', 'AbortError');
      await context.audioWorklet.addModule(this.scriptSrc);
      if (this.context !== context) throw new DOMException('Playback stopped', 'AbortError');
      const analyser = this.analyser = context.createAnalyser();
      analyser.fftSize = 8192;
      analyser.smoothingTimeConstant = 0.1;
      return true;
    } catch (error) {
      if (this.context === context) await this.close();
      throw error;
    }
  }

  /** Drop queued audio without opening another audio context. */
  reset() {
    if (this.stream) {
      this.stream.port.onmessage = null;
      this.stream.port.close();
      this.stream.disconnect();
      this.stream = null;
    }
    for (const finish of this.pendingOffsets.values()) finish(null);
    this.interruptedTrackIds.clear();
  }

  async close() {
    this.reset();
    this.analyser?.disconnect();
    this.analyser = null;
    const context = this.context;
    this.context = null;
    if (context && context.state !== 'closed') await context.close().catch(() => {});
  }

  /**
   * Gets the current frequency domain data from the playing track
   * @param analysisType - Type of analysis to perform
   * @param minDecibels - Minimum decibels level
   * @param maxDecibels - Maximum decibels level
   * @returns Audio analysis output
   */
  getFrequencies(
    analysisType: AnalysisType = 'frequency',
    minDecibels = -100,
    maxDecibels = -30
  ): ReturnType<typeof AudioAnalysis.getFrequencies> {
    if (!this.analyser) {
      throw new Error('Not connected, please call .connect() first');
    }
    return AudioAnalysis.getFrequencies(
      this.analyser,
      this.sampleRate,
      undefined,
      analysisType,
      minDecibels,
      maxDecibels
    );
  }

  /**
   * Starts audio streaming
   * @private
   * @returns Promise resolving to true when started
   */
  private _start(): Promise<true> {
    if (!this.context) {
      throw new Error('AudioContext not initialized');
    }

    const streamNode = new AudioWorkletNode(this.context, 'stream_processor');
    streamNode.connect(this.context.destination);

    streamNode.port.onmessage = (e: MessageEvent<StreamProcessorMessage>) => {
      const { event } = e.data;
      if (event === 'stop') {
        if (this.stream === streamNode) {
          streamNode.disconnect();
          streamNode.port.onmessage = null;
          streamNode.port.close();
          this.stream = null;
          for (const finish of this.pendingOffsets.values()) finish(null);
        }
      } else if (event === 'offset') {
        const { requestId, trackId, offset } = e.data;
        if (requestId && typeof offset === 'number') {
          const currentTime = offset / this.sampleRate;
          this.pendingOffsets.get(requestId)?.({ trackId: trackId || null, offset, currentTime });
        }
      }
    };

    if (this.analyser) {
      this.analyser.disconnect();
      streamNode.connect(this.analyser);
    }

    this.stream = streamNode;
    return Promise.resolve(true);
  }

  /**
   * Adds 16BitPCM data to the currently playing audio stream
   * You can add chunks beyond the current play point and they will be queued for play
   * @param arrayBuffer - Buffer containing PCM data
   * @param trackId - Identifier for the track
   * @returns Int16Array containing the PCM data
   */
  add16BitPCM(arrayBuffer: ArrayBuffer | Int16Array, trackId = 'default'): Int16Array | void {
    if (typeof trackId !== 'string') {
      throw new Error('trackId must be a string');
    } else if (this.interruptedTrackIds.has(trackId)) {
      return;
    }
    if (!this.stream) {
      this._start();
    }

    let buffer: Int16Array;
    if (arrayBuffer instanceof Int16Array) {
      buffer = arrayBuffer;
    } else if (arrayBuffer instanceof ArrayBuffer) {
      buffer = new Int16Array(arrayBuffer);
    } else {
      throw new Error('argument must be Int16Array or ArrayBuffer');
    }

    this.stream?.port.postMessage({ event: 'write', buffer, trackId });
    return buffer;
  }

  /**
   * Gets the offset (sample count) of the currently playing stream
   * @param interrupt - Whether to interrupt the current stream
   * @returns Track sample offset information
   */
  async getTrackSampleOffset(interrupt = false): Promise<TrackSampleOffset | null> {
    if (!this.stream) {
      return null;
    }

    const stream = this.stream;
    const requestId = crypto.randomUUID();
    return new Promise(resolve => {
      const finish = (value: TrackSampleOffset | null) => {
        clearTimeout(timeout);
        this.pendingOffsets.delete(requestId);
        if (interrupt && value?.trackId) this.interruptedTrackIds.add(value.trackId);
        resolve(value);
      };
      const timeout = setTimeout(() => finish(null), 1000);
      this.pendingOffsets.set(requestId, finish);
      stream.port.postMessage({ event: interrupt ? 'interrupt' : 'offset', requestId });
    });
  }

  /**
   * Strips the current stream and returns the sample offset of the audio
   * @param interrupt - Whether to interrupt the current stream
   * @returns Track sample offset information
   */
  async interrupt(): Promise<TrackSampleOffset | null> {
    return this.getTrackSampleOffset(true);
  }
}

declare global {
  var WavStreamPlayer: WavStreamPlayer;
  interface Window {
    WavStreamPlayer: WavStreamPlayer;
  }
}

(globalThis as any).WavStreamPlayer = WavStreamPlayer;
