// From https://github.com/openai/openai-realtime-console/blob/main/src/lib/wavtools/lib/wav_recorder.js

import { AudioProcessorSrc } from './worklets/audio_processor.js';
import { AudioAnalysis, AudioAnalysisOutputType } from './analysis/audio_analysis.js';
import { WavPacker, WavPackerAudioType } from './wav_packer.js';

/**
 * Decodes audio into a wav file
 */
interface DecodedAudioType {
  blob: Blob;
  url: string;
  values: Float32Array;
  audioBuffer: AudioBuffer;
}

/**
 * Records live stream of user audio as PCM16 "audio/wav" data
 */
export class WavRecorder {
  private scriptSrc: string;
  private sampleRate: number;
  private outputToSpeakers: boolean;
  private debug: boolean;
  private _deviceChangeCallback: ((devices: (MediaDeviceInfo & { default: boolean })[]) => void) | null;
  private _devices: MediaDeviceInfo[];
  private stream: MediaStream | null;
  private processor: AudioWorkletNode | null;
  private source: MediaStreamAudioSourceNode | null;
  private context: AudioContext | null = null;
  private session?: AbortController;
  private readonly retainAudio: boolean;
  private recording: boolean;
  private _lastEventId: number;
  private readonly eventReceipts = new Map<number, (payload: Record<string, any>) => void>();
  private eventTimeout: number;
  private _chunkProcessor: (data: { mono: Int16Array; raw: Int16Array }) => any;
  private _chunkProcessorSize: number | undefined;
  private _chunkProcessorBuffer: {
    raw: ArrayBuffer;
    mono: ArrayBuffer;
  };
  private analyser: AnalyserNode | null;

  /**
   * Create a new WavRecorder instance
   */
  constructor({
    sampleRate = 44100,
    outputToSpeakers = false,
    retainAudio = true,
    debug = false,
  }: {
    sampleRate?: number;
    outputToSpeakers?: boolean;
    /** Set to false for live voice sessions that never export a recording. */
    retainAudio?: boolean;
    debug?: boolean;
  } = {}) {
    // Script source
    this.scriptSrc = AudioProcessorSrc;
    // Config
    this.sampleRate = sampleRate;
    this.outputToSpeakers = outputToSpeakers;
    this.debug = !!debug;
    this._deviceChangeCallback = null;
    this._devices = [];
    // State variables
    this.stream = null;
    this.processor = null;
    this.source = null;
    this.retainAudio = retainAudio;
    this.recording = false;
    // Event handling with AudioWorklet
    this._lastEventId = 0;
    this.eventTimeout = 5000;
    // Process chunks of audio
    this._chunkProcessor = () => {};
    this._chunkProcessorSize = undefined;
    this._chunkProcessorBuffer = {
      raw: new ArrayBuffer(0),
      mono: new ArrayBuffer(0),
    };
    this.analyser = null;
  }

  /**
   * Decodes audio data from multiple formats to a Blob, url, Float32Array and AudioBuffer
   */
  static async decode(
    audioData: Blob | Float32Array | Int16Array | ArrayBuffer | number[],
    sampleRate = 44100,
    fromSampleRate = -1,
  ): Promise<DecodedAudioType> {
    let arrayBuffer: ArrayBuffer;
    let blob: Blob;
    if (audioData instanceof Blob) {
      if (fromSampleRate !== -1) {
        throw new Error(
          `Can not specify "fromSampleRate" when reading from Blob`,
        );
      }
      blob = audioData;
      arrayBuffer = await blob.arrayBuffer();
    } else if (audioData instanceof ArrayBuffer) {
      if (fromSampleRate !== -1) {
        throw new Error(
          `Can not specify "fromSampleRate" when reading from ArrayBuffer`,
        );
      }
      // decodeAudioData detaches its input. Preserve the caller’s buffer.
      arrayBuffer = audioData.slice(0);
      blob = new Blob([arrayBuffer], { type: 'audio/wav' });
    } else {
      let float32Array: Float32Array;
      let data: Int16Array | ArrayBuffer | undefined;
      if (audioData instanceof Int16Array) {
        data = audioData;
        float32Array = new Float32Array(audioData.length);
        for (let i = 0; i < audioData.length; i++) {
          float32Array[i] = audioData[i] / 0x8000;
        }
      } else if (audioData instanceof Float32Array) {
        float32Array = audioData;
      } else if (Array.isArray(audioData)) {
        float32Array = new Float32Array(audioData);
      } else {
        throw new Error(
          `"audioData" must be one of: Blob, Float32Array, Int16Array, ArrayBuffer, Array<number>`,
        );
      }
      if (fromSampleRate === -1) {
        throw new Error(
          `Must specify "fromSampleRate" when reading from Float32Array, In16Array or Array`,
        );
      } else if (fromSampleRate < 3000) {
        throw new Error(`Minimum "fromSampleRate" is 3000 (3kHz)`);
      }
      if (!data) {
        data = WavPacker.floatTo16BitPCM(float32Array);
      }
      const audio = {
        bitsPerSample: 16,
        channels: [float32Array],
        data: data,
      };
      const packer = new WavPacker();
      const result = packer.pack(fromSampleRate, audio);
      blob = result.blob;
      URL.revokeObjectURL(result.url);
      arrayBuffer = await blob.arrayBuffer();
    }
    const context = new OfflineAudioContext(1, 1, sampleRate);
    const audioBuffer = await context.decodeAudioData(arrayBuffer);
    const values = audioBuffer.getChannelData(0);
    const url = URL.createObjectURL(blob);
    return {
      blob,
      url,
      values,
      audioBuffer,
    };
  }

  /**
   * Logs data in debug mode
   */
  log(...args: any[]): true {
    if (this.debug) {
      console.log(...args);
    }
    return true;
  }

  /**
   * Retrieves the current sampleRate for the recorder
   */
  getSampleRate(): number {
    return this.sampleRate;
  }

  /**
   * Retrieves the current status of the recording
   */
  getStatus(): 'ended' | 'paused' | 'recording' {
    if (!this.processor) {
      return 'ended';
    } else if (!this.recording) {
      return 'paused';
    } else {
      return 'recording';
    }
  }

  /**
   * Sends an event to the AudioWorklet
   */
  private async _event(name: string, data: Record<string, unknown> = {}): Promise<Record<string, any>> {
    const processor = this.processor;
    const signal = this.session?.signal;
    if (!processor || !signal) throw new Error('Session ended: please call .begin() first');
    const id = this._lastEventId++;
    return new Promise((resolve, reject) => {
      const clear = () => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', abort);
        this.eventReceipts.delete(id);
      };
      const abort = () => {
        clear();
        reject(signal.reason);
      };
      const timeout = setTimeout(() => {
        clear();
        reject(new Error(`Timeout waiting for "${name}" event`));
      }, this.eventTimeout);
      signal.addEventListener('abort', abort, { once: true });
      this.eventReceipts.set(id, payload => {
        clear();
        resolve(payload);
      });
      try {
        processor.port.postMessage({ event: name, id, data });
      } catch (error) {
        clear();
        reject(error);
      }
    });
  }

  /**
   * Sets device change callback, remove if callback provided is `null`
   */
  listenForDeviceChange(
    callback: ((devices: (MediaDeviceInfo & { default: boolean })[]) => void) | null,
  ): true {
    if (callback === null && this._deviceChangeCallback) {
      navigator.mediaDevices.removeEventListener(
        'devicechange',
        this._deviceChangeCallback as any,
      );
      this._deviceChangeCallback = null;
    } else if (callback !== null) {
      let lastId = 0;
      let lastDevices: (MediaDeviceInfo & { default: boolean })[] = [];
      const serializeDevices = (devices: MediaDeviceInfo[]) =>
        devices
          .map((d) => d.deviceId)
          .sort()
          .join(',');
      const cb = async () => {
        let id = ++lastId;
        const devices = await this.listDevices();
        if (id === lastId) {
          if (serializeDevices(lastDevices) !== serializeDevices(devices)) {
            lastDevices = devices as any;
            callback(devices.slice() as any);
          }
        }
      };
      navigator.mediaDevices.addEventListener('devicechange', cb);
      cb();
      this._deviceChangeCallback = cb;
    }
    return true;
  }

  /**
   * Manually request permission to use the microphone
   */
  async requestPermission(): Promise<true> {
    const permissionStatus = await navigator.permissions.query({
      name: 'microphone' as PermissionName,
    });
    if (permissionStatus.state === 'denied') {
      window.alert('You must grant microphone access to use this feature.');
    } else if (permissionStatus.state === 'prompt') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
        });
        const tracks = stream.getTracks();
        tracks.forEach((track) => track.stop());
      } catch (e) {
        window.alert('You must grant microphone access to use this feature.');
      }
    }
    return true;
  }

  /**
   * List all eligible devices for recording, will request permission to use microphone
   */
  async listDevices(): Promise<(MediaDeviceInfo & { default?: boolean })[]> {
    if (
      !navigator.mediaDevices ||
      !('enumerateDevices' in navigator.mediaDevices)
    ) {
      throw new Error('Could not request user devices');
    }
    await this.requestPermission();
    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioDevices = devices.filter(
      (device) => device.kind === 'audioinput',
    );
    const defaultDeviceIndex = audioDevices.findIndex(
      (device) => device.deviceId === 'default',
    );
    const deviceList: (MediaDeviceInfo & { default?: boolean })[] = [];
    if (defaultDeviceIndex !== -1) {
      let defaultDevice = audioDevices.splice(defaultDeviceIndex, 1)[0];
      let existingIndex = audioDevices.findIndex(
        (device) => device.groupId === defaultDevice.groupId,
      );
      if (existingIndex !== -1) {
        defaultDevice = audioDevices.splice(existingIndex, 1)[0];
      }
      defaultDevice = { ...defaultDevice, default: true } as any;
      deviceList.push(defaultDevice);
    }
    return deviceList.concat(audioDevices);
  }

  /**
   * Begins a recording session and requests microphone permissions if not already granted
   * Microphone recording indicator will appear on browser tab but status will be "paused"
   */
  async begin(deviceId?: string): Promise<true> {
    if (this.session) throw new Error('Already connected: please call .end() to start a new session');
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Could not request user media');

    const session = this.session = new AbortController();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true,
      });
      // A browser permission dialog may resolve after the user leaves voice mode.
      if (session.signal.aborted) {
        stream.getTracks().forEach(track => track.stop());
        session.signal.throwIfAborted();
      }
      this.stream = stream;
      const context = this.context = new AudioContext({ sampleRate: this.sampleRate });
      const source = this.source = context.createMediaStreamSource(stream);
      await context.audioWorklet.addModule(this.scriptSrc);
      session.signal.throwIfAborted();

      const processor = this.processor = new AudioWorkletNode(context, 'audio_processor');
      processor.port.onmessage = ({ data: { event, id, data } }) => {
        if (event === 'receipt') {
          this.eventReceipts.get(id)?.(data);
        } else if (event === 'chunk') {
          const buffer = this._chunkProcessorBuffer;
          this._chunkProcessorBuffer = this._chunkProcessorSize ? {
            raw: WavPacker.mergeBuffers(buffer.raw, data.raw),
            mono: WavPacker.mergeBuffers(buffer.mono, data.mono),
          } : data;
          if (!this._chunkProcessorSize || this._chunkProcessorBuffer.mono.byteLength >= this._chunkProcessorSize) {
            this.flushChunk();
          }
        }
      };
      processor.onprocessorerror = () => { void this.release(); };
      const analyser = this.analyser = context.createAnalyser();
      analyser.fftSize = 8192;
      analyser.smoothingTimeConstant = 0.1;
      source.connect(processor);
      processor.connect(analyser);
      if (this.outputToSpeakers) analyser.connect(context.destination);
      return true;
    } catch (error) {
      if (this.session === session) await this.release();
      throw error;
    }
  }

  private flushChunk() {
    const { mono, raw } = this._chunkProcessorBuffer;
    if (!raw.byteLength) return;
    this._chunkProcessorBuffer = { raw: new ArrayBuffer(0), mono: new ArrayBuffer(0) };
    this._chunkProcessor({ raw: new Int16Array(raw), mono: new Int16Array(mono) });
  }

  private async release() {
    this.session?.abort();
    this.session = undefined;
    this.recording = false;
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    if (this.processor) {
      this.processor.onprocessorerror = null;
      this.processor.port.onmessage = null;
      this.processor.port.close();
      this.processor.disconnect();
    }
    this.source?.disconnect();
    this.analyser?.disconnect();
    this.source = this.analyser = this.processor = null;
    this._chunkProcessor = () => {};
    this._chunkProcessorBuffer = { raw: new ArrayBuffer(0), mono: new ArrayBuffer(0) };
    const context = this.context;
    this.context = null;
    if (context && context.state !== 'closed') await context.close().catch(() => {});
  }

  /**
   * Gets the current frequency domain data from the recording track
   */
  getFrequencies(
    analysisType: 'frequency' | 'music' | 'voice' = 'frequency',
    minDecibels = -100,
    maxDecibels = -30,
  ): AudioAnalysisOutputType {
    if (!this.processor) {
      throw new Error('Session ended: please call .begin() first');
    }
    return AudioAnalysis.getFrequencies(
      this.analyser!,
      this.sampleRate,
      undefined,
      analysisType,
      minDecibels,
      maxDecibels,
    );
  }

  /**
   * Pauses the recording
   * Keeps microphone stream open but halts storage of audio
   */
  async pause(): Promise<true> {
    if (!this.processor) {
      throw new Error('Session ended: please call .begin() first');
    } else if (!this.recording) {
      throw new Error('Already paused: please call .record() first');
    }
    this.log('Pausing ...');
    await this._event('stop');
    this.recording = false;
    this.flushChunk();
    return true;
  }

  /**
   * Start recording stream and storing to memory from the connected audio source
   */
  async record(
    chunkProcessor: (data: { mono: Int16Array; raw: Int16Array }) => any = () => {},
    chunkSize: number = 8192,
  ): Promise<true> {
    if (!this.processor) {
      throw new Error('Session ended: please call .begin() first');
    } else if (this.recording) {
      throw new Error('Already recording: please call .pause() first');
    } else if (typeof chunkProcessor !== 'function') {
      throw new Error(`chunkProcessor must be a function`);
    }
    this._chunkProcessor = chunkProcessor;
    this._chunkProcessorSize = chunkSize;
    this._chunkProcessorBuffer = {
      raw: new ArrayBuffer(0),
      mono: new ArrayBuffer(0),
    };
    this.log('Recording ...');
    await this._event('start', { retainAudio: this.retainAudio });
    this.recording = true;
    return true;
  }

  /**
   * Clears the audio buffer, empties stored recording
   */
  async clear(): Promise<true> {
    if (!this.processor) {
      throw new Error('Session ended: please call .begin() first');
    }
    await this._event('clear');
    return true;
  }

  /**
   * Reads the current audio stream data
   */
  async read(): Promise<{
    meanValues: Float32Array;
    channels: Float32Array[];
  }> {
    if (!this.processor) {
      throw new Error('Session ended: please call .begin() first');
    }
    this.log('Reading ...');
    const result = await this._event('read');
    return result as any;
  }

  /**
   * Saves the current audio stream to a file
   */
  async save(force = false): Promise<WavPackerAudioType> {
    if (!this.processor) {
      throw new Error('Session ended: please call .begin() first');
    }
    if (!force && this.recording) {
      throw new Error(
        'Currently recording: please call .pause() first, or call .save(true) to force',
      );
    }
    this.log('Exporting ...');
    const exportData = await this._event('export');
    const packer = new WavPacker();
    const result = packer.pack(this.sampleRate, exportData.audio);
    return result;
  }

  /**
   * Ends the current recording session and saves the result
   */
  async end(): Promise<WavPackerAudioType> {
    if (!this.processor) {
      throw new Error('Session ended: please call .begin() first');
    }

    const session = this.session;
    try {
      await this._event('stop');
      this.recording = false;
      this.flushChunk();
      const data = await this._event('export');
      return new WavPacker().pack(this.sampleRate, data.audio);
    } finally {
      if (session === this.session) await this.release();
    }
  }

  /**
   * Performs a full cleanup of WavRecorder instance
   * Stops actively listening via microphone and removes existing listeners
   */
  async quit(): Promise<true> {
    this.listenForDeviceChange(null);
    // Stop immediately, including pending permission or worklet requests.
    // A discarded recording needs no export or object URL.
    await this.release();
    return true;
  }
}

(globalThis as any)['WavRecorder'] = WavRecorder;
