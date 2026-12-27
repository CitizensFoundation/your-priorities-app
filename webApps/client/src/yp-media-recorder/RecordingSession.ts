export type RecordingAspect = "portrait" | "landscape";

export interface RecordingOptions {
  audioRecording: boolean;
  videoRecording: boolean;
  maxLength: number | string;
  callbackFunction?: (file: File, aspect: RecordingAspect) => void;
  uploadFileFunction?: (aspect: RecordingAspect) => void;
}

// The existing presigned upload endpoints sign audio/mp4 and video/mp4.
// Do not relabel a WebM recording as MP4 on browsers without this container.
export function recordingFormat(video: boolean) {
  const format = video ? "video/mp4" : "audio/mp4";
  if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) return;
  return MediaRecorder.isTypeSupported?.(format) ? format : undefined;
}

interface RecorderCallbacks {
  progress(secondsLeft: number): void;
  finished(file: File): void;
  failed(): void;
}

/** A recorder owns exactly one stream, from device preview through stop. */
export class RecordingSession {
  private readonly recorder: MediaRecorder;
  private readonly chunks: Blob[] = [];
  private elapsed = 0;
  private started = 0;
  private timer?: number;
  private meter?: number;
  private context?: AudioContext;
  private disposed = false;

  constructor(
    readonly stream: MediaStream,
    private format: string,
    private limit: number,
    private callbacks: RecorderCallbacks,
  ) {
    const recorder = this.recorder = new MediaRecorder(stream, { mimeType: format });
    recorder.ondataavailable = ({ data }) => {
      if (data.size) this.chunks.push(data);
    };
    recorder.onerror = () => callbacks.failed();
    recorder.onstop = () => {
      if (this.disposed) return;
      if (!this.chunks.length || this.chunks.some(chunk =>
        chunk.type && chunk.type.split(";")[0] !== format)) {
        callbacks.failed();
        return;
      }
      const filename = `recording-${Date.now()}.mp4`;
      callbacks.finished(new File(this.chunks, filename, { type: format }));
    };
    for (const track of stream.getTracks()) track.onended = () => callbacks.failed();
  }

  get state() {
    return this.recorder.state;
  }

  get canPause() {
    return typeof this.recorder.pause === "function" && typeof this.recorder.resume === "function";
  }

  monitor(level: HTMLMeterElement) {
    // A suspended or unavailable AudioContext must not prevent recording.
    try {
      const context = this.context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaStreamSource(this.stream).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      this.meter = window.setInterval(() => {
        analyser.getByteTimeDomainData(samples);
        let peak = 0;
        for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128));
        level.value = peak / 128;
      }, 100);
    } catch {
      level.hidden = true;
    }
  }

  start() {
    this.recorder.start(1000);
    this.startClock();
  }

  pauseOrResume() {
    if (this.state === "recording") {
      this.recorder.pause();
      this.elapsed += performance.now() - this.started;
      clearTimeout(this.timer);
    } else if (this.state === "paused") {
      this.recorder.resume();
      this.startClock();
    }
  }

  private startClock() {
    this.started = performance.now();
    const tick = () => {
      const remaining = this.limit * 1000 - this.elapsed - (performance.now() - this.started);
      this.callbacks.progress(Math.max(0, Math.ceil(remaining / 1000)));
      if (remaining <= 0) this.stop();
      else this.timer = window.setTimeout(tick, Math.min(remaining, 250));
    };
    tick();
  }

  stop() {
    clearTimeout(this.timer);
    if (this.state !== "inactive") this.recorder.stop();
  }

  dispose() {
    this.disposed = true;
    this.recorder.onstop = this.recorder.onerror = this.recorder.ondataavailable = null;
    clearInterval(this.meter);
    clearTimeout(this.timer);
    if (this.context) void this.context.close().catch(() => {});
    if (this.state !== "inactive") this.recorder.stop();
    for (const track of this.stream.getTracks()) {
      track.onended = null;
      track.stop();
    }
    this.chunks.length = 0;
  }
}
