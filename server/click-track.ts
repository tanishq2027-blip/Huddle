const BPM = 120;
const CLICK_SECONDS = 0.02;

/** Builds a mono WAV of sharp clicks, where any timing gap between devices is easy to hear. */
export function createClickTrack(seconds: number, SAMPLE_RATE: number): Buffer {
  const samples = SAMPLE_RATE * seconds;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write('WAVEfmt ', 8, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(samples * 2, 40);

  const beatSamples = Math.round((SAMPLE_RATE * 60) / BPM);
  const clickSamples = Math.round(SAMPLE_RATE * CLICK_SECONDS);
  for (let i = 0; i < samples; i++) {
    const beat = Math.floor(i / beatSamples);
    const sinceBeat = i - beat * beatSamples;
    if (sinceBeat >= clickSamples) continue;
    const pitch = beat % 4 === 0 ? 1760 : 880;
    const fade = 1 - sinceBeat / clickSamples;
    const value = Math.sin((2 * Math.PI * pitch * sinceBeat) / SAMPLE_RATE) * fade * 0.9;
    wav.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }
  return wav;
}
