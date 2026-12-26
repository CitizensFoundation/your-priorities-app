import { sendMouse } from "@web/test-runner-commands";
import { expect, waitUntil } from "@open-wc/testing/pure";
import { WavStreamPlayer } from "../../src/tools/wavTools/wav_stream_player.js";
import { WavPacker } from "../../src/tools/wavTools/wav_packer.js";
import { WavRecorder } from "../../src/tools/wavTools/wav_recorder.js";

describe("PCM and WAV data", () => {
  const source = new Float32Array([-1.2, -0.5, 0, 0.5, 1.2]);
  const expected = [-32768, -16384, 0, 16383, 32767];

  it("encodes only the visible typed-array range, including chunked input", () => {
    const pcm = new Int16Array([81, ...expected, 99]).subarray(1, 6);
    expect(Array.from(new Int16Array(WavPacker.floatTo16BitPCM(source)))).to.eql(expected);
    expect(WavPacker.arrayBufferToBase64(pcm)).to.equal(WavPacker.arrayBufferToBase64(source));
    expect(atob(WavPacker.arrayBufferToBase64(pcm))).to.have.length(10);
    const long = new Int16Array(40000).fill(300);
    expect(atob(WavPacker.arrayBufferToBase64(long))).to.have.length(long.byteLength);
  });

  it("writes correct RIFF lengths, channel counts, duration and PCM bytes for stereo", async () => {
    const samples = new Int16Array([9, 21, 32, 43, 54, 99]);
    const data = samples.subarray(1, 5);
    const result = new WavPacker().pack(24000, {
      bitsPerSample: 16, data, channels: [new Float32Array(2), new Float32Array(2)],
    });
    try {
      data.fill(0);
      const buffer = await result.blob.arrayBuffer();
      expect(result.blob.type).to.equal("audio/wav");
      expect(result.duration).to.equal(2 / 24000);
      expect(buffer.byteLength).to.equal(52);
      const view = new DataView(buffer);
      expect(view.getUint32(4, true)).to.equal(buffer.byteLength - 8);
      expect(view.getUint16(22, true)).to.equal(2);
      expect(view.getUint32(28, true)).to.equal(96000);
      expect(view.getUint32(40, true)).to.equal(8);
      expect(Array.from(new Int16Array(buffer, 44))).to.eql([21, 32, 43, 54]);
      const decoded = await WavRecorder.decode(buffer, 24000);
      URL.revokeObjectURL(decoded.url);
      expect(buffer.byteLength).to.equal(52);
      expect(decoded.audioBuffer.numberOfChannels).to.equal(2);
      expect(decoded.audioBuffer.length).to.equal(2);
      expect(decoded.audioBuffer.getChannelData(1)[1]).to.be.closeTo(54 / 32768, 0.000001);
    } finally {
      URL.revokeObjectURL(result.url);
    }
  });

  it("round-trips raw PCM, float samples, plain arrays and WAV blobs through the browser decoder", async () => {
    const pcm = new Int16Array(expected);
    for (const input of [source, Array.from(source), pcm]) {
      const wav = await WavRecorder.decode(input, 24000, 24000);
      URL.revokeObjectURL(wav.url);
      expect(Array.from(new Int16Array(await wav.blob.arrayBuffer(), 44))).to.eql(expected);
      const result = await WavRecorder.decode(wav.blob, 24000);
      URL.revokeObjectURL(result.url);
      expect(result.values.length).to.equal(expected.length);
      // Decoders normalize positive full scale by either 32767 or 32768.
      expected.forEach((sample, index) => expect(result.values[index]).to.be.closeTo(sample / 32768, 1 / 32768));
    }
  });
});

describe("microphone lifecycle", () => {
  const original = navigator.mediaDevices.getUserMedia;
  const Context = window.AudioContext;
  const contexts: AudioContext[] = [];
  let stream: MediaStream;

  beforeEach(async () => {
    // Use the same trusted interaction as the voice button, with Chrome's
    // normal autoplay policy in effect.
    await sendMouse({ type: "click", position: [10, 10] });
    window.AudioContext = class extends Context {
      constructor(options?: AudioContextOptions) {
        super(options);
        contexts.push(this);
      }
    };
    // A local oscillator drives real Chrome audio worklets. It is only
    // connected to a MediaStream, never to the computer's speakers.
    const input = new AudioContext({ sampleRate: 24000 });
    expect(input.state).to.equal("running");
    const signal = input.createOscillator();
    const destination = input.createMediaStreamDestination();
    signal.connect(destination);
    signal.start();
    stream = destination.stream;
    navigator.mediaDevices.getUserMedia = async () => stream;
  });

  afterEach(async () => {
    window.AudioContext = Context;
    navigator.mediaDevices.getUserMedia = original;
    stream.getTracks().forEach(track => track.stop());
    for (const context of contexts.splice(0)) {
      if (context.state !== "closed") await context.close();
    }
  });

  it("cancels a pending microphone permission and releases the late track", async () => {
    let grant!: (stream: MediaStream) => void;
    navigator.mediaDevices.getUserMedia = () => new Promise(resolve => { grant = resolve; });
    const recorder = new WavRecorder({ sampleRate: 24000 });
    const first = recorder.begin();
    expect(await recorder.begin().catch(error => error.message)).to.match(/Already connected/);
    await recorder.quit();
    grant(stream);
    expect(await first.catch(error => error.name)).to.equal("AbortError");
    expect(recorder.getStatus()).to.equal("ended");
    expect(stream.getTracks()[0].readyState).to.equal("ended");
    expect(contexts).to.have.length(1);
  });

  it("closes the microphone and its context if worklet setup fails", async () => {
    const Instrumented = window.AudioContext;
    window.AudioContext = class extends Instrumented {
      constructor(options?: AudioContextOptions) {
        super(options);
        this.audioWorklet.addModule = async () => { throw new Error("worklet unavailable"); };
      }
    };
    const recorder = new WavRecorder({ sampleRate: 24000 });
    expect(await recorder.begin().catch(error => error.message)).to.equal("worklet unavailable");
    expect(recorder.getStatus()).to.equal("ended");
    expect(stream.getTracks()[0].readyState).to.equal("ended");
    expect(contexts[1].state).to.equal("closed");
  });

  for (const retainAudio of [false, true]) {
    it(retainAudio ? "keeps PCM for export and releases the microphone after saving" :
      "streams live PCM without keeping the entire call in memory", async () => {
      const recorder = new WavRecorder({ sampleRate: 24000, retainAudio });
      const samples: Int16Array[] = [];
      try {
        await recorder.begin();
        expect(recorder.getStatus()).to.equal("paused");
        await recorder.record(data => samples.push(data.mono), 1024);
        await waitUntil(() => samples.length > 1, "No microphone data", { timeout: 4000 });
        await recorder.pause();
        expect(samples[0]).to.be.instanceOf(Int16Array);
        expect(samples.some(chunk => chunk.some(value => value !== 0))).to.be.true;
        const { meanValues } = await recorder.read();
        if (retainAudio) {
          expect(meanValues.length).to.equal(samples.reduce((sum, s) => sum + s.length, 0));
          const audio = await recorder.end();
          try {
            expect(audio.duration).to.equal(meanValues.length / 24000);
            const decoded = await WavRecorder.decode(audio.blob, 24000);
            URL.revokeObjectURL(decoded.url);
            expect(decoded.audioBuffer.length).to.equal(meanValues.length);
          } finally { URL.revokeObjectURL(audio.url); }
        } else {
          expect(meanValues).to.have.length(0);
          await recorder.quit();
        }
        expect(recorder.getStatus()).to.equal("ended");
        expect(stream.getTracks()[0].readyState).to.equal("ended");
        expect(contexts[1].state).to.equal("closed");
      } finally { await recorder.quit(); }
    });
  }

  it("resets playback in one context and releases an outstanding offset request on close", async () => {
    const player = new WavStreamPlayer({ sampleRate: 24000 });
    await player.connect();
    player.add16BitPCM(new Int16Array(24000), "one");
    player.reset();
    player.add16BitPCM(new Int16Array(24000), "two");
    const offset = player.getTrackSampleOffset();
    await player.close();
    expect(await offset).to.equal(null);
    expect(contexts).to.have.length(2);
    expect(contexts[1].state).to.equal("closed");
    expect(await player.interrupt()).to.equal(null);
  });
});
