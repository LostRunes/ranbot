// Sends 80 ms blocks of 16 kHz mono audio.
registerProcessor('mic', class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1280); this.n = 0; }
  process([[ch]]) {
    if (ch) for (const s of ch) {
      this.buf[this.n++] = s;
      if (this.n === this.buf.length) { this.port.postMessage(this.buf); this.buf = new Float32Array(1280); this.n = 0; }
    }
    return true;
  }
});
