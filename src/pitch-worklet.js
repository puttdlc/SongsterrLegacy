/*
 * Classic Skin: pitch shifter (experimental), run on the browser's audio
 * thread for video-pitch.js.
 *
 * The sound is written into a short buffer at normal speed and read back
 * faster (higher) or slower (lower). The reader would soon run out of room, so
 * every now and then it jumps by up to JUMP_MAX_S. It lands where the sound
 * looks most like where it was, with a short crossfade, so tempo stays the
 * same and the joins are hard to hear.
 */
const FADE_S = 0.015;       // crossfade at a jump
const JUMP_MIN_S = 0.010;
const JUMP_MAX_S = 0.045;   // longer than one cycle of a bass's low B (32ms)
const SPARE = 4;            // samples the interpolation may touch around the reader
const COARSE = 4;           // the search looks at every 4th sample first

class PitchShifter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = 1;
    this.port.onmessage = ({ data }) => { this.ratio = 2 ** (data / 12); };
    this.fade = Math.round(FADE_S * sampleRate);
    this.jumpMin = Math.round(JUMP_MIN_S * sampleRate);
    this.jumpMax = Math.round(JUMP_MAX_S * sampleRate);
    this.size = 2 ** Math.ceil(Math.log2(sampleRate / 2));
    this.mask = this.size - 1;
    this.buffers = [new Float32Array(this.size), new Float32Array(this.size)];
    this.mono = new Float32Array(this.size);   // what the search compares
    this.written = this.size;                  // sample counts, never wrapped (mask does that)
    this.read = this.written - 2 * this.fade - this.jumpMax;
    this.oldRead = 0;                          // the reader being faded out
    this.fadeLeft = 0;
  }

  /** The sample between two stored ones (cubic). */
  at(buffer, position) {
    const i = Math.floor(position);
    const t = position - i;
    const a = buffer[(i - 1) & this.mask];
    const b = buffer[i & this.mask];
    const c = buffer[(i + 1) & this.mask];
    const d = buffer[(i + 2) & this.mask];
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  }

  /** How alike the sound is at two places (1 = the same shape). */
  likeness(from, to, step) {
    let product = 0;
    let energyFrom = 1e-9;
    let energyTo = 1e-9;
    for (let i = 0; i < this.fade; i += step) {
      const a = this.mono[(from + i) & this.mask];
      const b = this.mono[(to + i) & this.mask];
      product += a * b;
      energyFrom += a * a;
      energyTo += b * b;
    }
    return product / Math.sqrt(energyFrom * energyTo);
  }

  /** Moves the reader back (-1) or ahead (1) to the best matching place. */
  jump(direction) {
    const from = Math.floor(this.read);
    let best = this.jumpMin;
    let bestScore = -Infinity;
    const look = (distance, step) => {
      const score = this.likeness(from, from + direction * distance, step);
      if (score > bestScore) { bestScore = score; best = distance; }
    };
    for (let d = this.jumpMin; d <= this.jumpMax; d += COARSE) look(d, COARSE);
    const near = best;
    bestScore = -Infinity;
    for (let d = Math.max(this.jumpMin, near - COARSE); d <= Math.min(this.jumpMax, near + COARSE); d++) look(d, 2);
    this.oldRead = this.read;
    this.read += direction * best;
    this.fadeLeft = this.fade;
  }

  process([input], [output]) {
    const frames = output[0].length;
    for (let i = 0; i < frames; i++) {
      const at = this.written & this.mask;
      const left = input.length ? input[0][i] : 0;   // (no input while nothing plays)
      const right = input.length > 1 ? input[1][i] : left;
      this.buffers[0][at] = left;
      this.buffers[1][at] = right;
      this.mono[at] = left + right;
      this.written++;

      if (!this.fadeLeft) {
        // The fade reads up to fade * ratio samples ahead of where it starts.
        const nearest = this.fade * Math.max(1, this.ratio) + SPARE;
        const delay = this.written - this.read;
        if (delay < nearest) this.jump(-1);
        else if (delay > nearest + this.jumpMax + SPARE) this.jump(1);
      }

      const mix = this.fadeLeft / this.fade;   // share of the old reader
      for (let c = 0; c < output.length; c++) {
        let sample = this.at(this.buffers[c & 1], this.read);
        if (mix) sample += mix * (this.at(this.buffers[c & 1], this.oldRead) - sample);
        output[c][i] = sample;
      }
      this.read += this.ratio;
      if (this.fadeLeft) {
        this.oldRead += this.ratio;
        this.fadeLeft--;
      }
    }
    return true;
  }
}

registerProcessor('sc-pitch-shifter', PitchShifter);
