// From https://github.com/openai/openai-realtime-console/blob/main/src/lib/wavtools/lib/wav_packer.js

export interface WavPackerAudioType {
  blob: Blob;
  url: string;
  channelCount: number;
  sampleRate: number;
  duration: number;
}

interface AudioData {
  bitsPerSample: number;
  channels: Float32Array[];
  data: Int16Array | ArrayBuffer;
}

/**
 * Utility class for assembling PCM16 "audio/wav" data
 */
export class WavPacker {
  /**
   * Converts Float32Array of amplitude data to ArrayBuffer in Int16Array format
   */
  static floatTo16BitPCM(float32Array: Float32Array): ArrayBuffer {
    const buffer = new ArrayBuffer(float32Array.length * 2);
    const view = new DataView(buffer);
    let offset = 0;
    for (let i = 0; i < float32Array.length; i++, offset += 2) {
      const s = Math.max(-1, Math.min(1, float32Array[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return buffer;
  }

  /**
   * Concatenates two ArrayBuffers
   */
  static mergeBuffers(leftBuffer: ArrayBuffer, rightBuffer: ArrayBuffer): ArrayBuffer {
    const tmpArray = new Uint8Array(
      leftBuffer.byteLength + rightBuffer.byteLength
    );
    tmpArray.set(new Uint8Array(leftBuffer), 0);
    tmpArray.set(new Uint8Array(rightBuffer), leftBuffer.byteLength);
    return tmpArray.buffer;
  }

  /** Encode just the requested samples, even for a subarray of a larger buffer. */
  static arrayBufferToBase64(input: ArrayBuffer | Iterable<number>): string {
    let bytes: Uint8Array;
    if (input instanceof Float32Array) {
      bytes = new Uint8Array(this.floatTo16BitPCM(input));
    } else if (input instanceof Int16Array) {
      bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    } else if (input instanceof ArrayBuffer) {
      bytes = new Uint8Array(input);
    } else {
      bytes = Uint8Array.from(input);
    }
    let binary = "";
    const block = 0x8000;
    for (let i = 0; i < bytes.length; i += block) {
      binary += String.fromCharCode(...bytes.subarray(i, i + block));
    }
    return btoa(binary);
  }

  /** Wave PCM16. Worklets send raw buffers and SDK callers may send a view. */
  pack(sampleRate: number, audio: AudioData): WavPackerAudioType {
    if (audio?.bitsPerSample !== 16 || !audio.channels?.length || !audio.data ||
        !Number.isSafeInteger(sampleRate) || sampleRate <= 0) {
      throw new Error("Expected PCM16 samples, channels and a positive sample rate");
    }

    const channelCount = audio.channels.length;
    const blockAlign = channelCount * Int16Array.BYTES_PER_ELEMENT;
    const pcm = audio.data instanceof Int16Array ? audio.data.slice().buffer : audio.data;
    if (pcm.byteLength % blockAlign !== 0) throw new Error("Incomplete PCM frame");

    const header = new DataView(new ArrayBuffer(44));
    const tag = (offset: number, text: string) => {
      for (let i = 0; i < text.length; i++) header.setUint8(offset + i, text.charCodeAt(i));
    };
    tag(0, "RIFF");
    header.setUint32(4, 36 + pcm.byteLength, true);
    tag(8, "WAVEfmt ");
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true);
    header.setUint16(22, channelCount, true);
    header.setUint32(24, sampleRate, true);
    header.setUint32(28, sampleRate * blockAlign, true);
    header.setUint16(32, blockAlign, true);
    header.setUint16(34, 16, true);
    tag(36, "data");
    header.setUint32(40, pcm.byteLength, true);

    const blob = new Blob([header, pcm], { type: "audio/wav" });
    return {
      blob,
      url: URL.createObjectURL(blob),
      channelCount,
      sampleRate,
      duration: pcm.byteLength / (blockAlign * sampleRate),
    };
  }
}

// Adding to global scope if needed
declare global {
  interface Window {
    WavPacker: typeof WavPacker;
  }
}

if (typeof globalThis !== 'undefined') {
  (globalThis as any).WavPacker = WavPacker;
}