// AudioWorklet processor running the C++ sound engine (engine/dsp.wasm, built
// from synth/src). The main thread (synth.js) posts timed events: MIDI bytes and
// parameter changes, each with an AudioContext time. They are applied at their
// exact sample inside the 128-frame blocks.
//
// Event: [kind, time, a, b, c]
//   'm' MIDI (status, data1, data2)      'p' synth param (synth, id, value)
//   'r' rack param (id, value)           'd' drum param (drum, slot, value)
//   'snap' smoothed values jump to their targets    'off' all notes off (fast)
//   'cut' drop the queued note-ons from this time on (Stop)
//   'ping' (id in the time slot): answered with 'pong' once everything before it has arrived
//   'v' voice param (id, value)
//   'sn' sung note-on (status, note, velocity, [phoneme ids]): the syllable, then the note

class BeequencerDsp extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.queue = [];
    this.ex = null;
    this.reportIn = 0;
    this.port.onmessage = ({ data }) => {
      if (!data.list) return;
      for (const ev of data.list) {
        if (ev[0] === 'ping') { this.port.postMessage({ type: 'pong', id: ev[1] }); continue; }
        if (ev[0] === 'cut') this.queue = this.queue.filter(q => !((q[0] === 'm' || q[0] === 'sn') && (q[2] & 0xF0) === 0x90 && q[1] >= ev[1]));
        else this.insert(ev);
      }
    };
    WebAssembly.instantiate(options.processorOptions.wasm, {}).then(({ instance }) => {
      this.ex = instance.exports;
      // run the C++ global constructors once (exporting them keeps the linker
      // from re-running them before every call)
      this.ex.__wasm_call_ctors?.();
      this.ex.dsp_init(sampleRate);
      this.port.postMessage({ type: 'ready', version: this.ex.dsp_version() });
    }).catch(err => this.port.postMessage({ type: 'error', message: String(err) }));
  }

  // keep the queue in time order; equal times keep their arrival order
  insert(ev) {
    const q = this.queue;
    let i = q.length;
    while (i > 0 && q[i - 1][1] > ev[1]) i--;
    q.splice(i, 0, ev);
  }

  apply(ev) {
    const ex = this.ex;
    switch (ev[0]) {
      case 'm': ex.dsp_midi(ev[2], ev[3], ev[4]); break;
      case 'p': ex.dsp_synth_param(ev[2], ev[3], ev[4]); break;
      case 'r': ex.dsp_rack_param(ev[2], ev[3]); break;
      case 'd': ex.dsp_drum_param(ev[2], ev[3], ev[4]); break;
      case 'v': ex.dsp_voice_param?.(ev[2], ev[3]); break;
      case 'sn': {
        const ids = ev[5] || [];
        if (ex.dsp_syllable) {
          const buf = new Uint8Array(ex.memory.buffer, ex.dsp_syl_buf(), 12);
          const n = Math.min(12, ids.length);
          for (let i = 0; i < n; i++) buf[i] = ids[i];
          ex.dsp_syllable(n);
        }
        ex.dsp_midi(ev[2], ev[3], ev[4]);
        break;
      }
      case 'snap': ex.dsp_snap(); break;
      case 'off': ex.dsp_all_off(); break;
    }
  }

  // outputs[0]: the stereo mix; outputs[1..5] (when the node has them): each
  // source's own mono signal (synth 1-3, drums, voice), for visuals
  renderInto(outputs, from, n) {
    if (n <= 0) return;
    const ex = this.ex;
    ex.dsp_render(n);
    const mem = ex.memory.buffer;
    const [l, r] = outputs[0];
    l.set(new Float32Array(mem, ex.dsp_out_l(), n), from);
    if (r) r.set(new Float32Array(mem, ex.dsp_out_r(), n), from);
    for (let s = 1; s < outputs.length && s <= 5; s++) {
      const ch = outputs[s][0];
      if (ch && ex.dsp_source) ch.set(new Float32Array(mem, ex.dsp_source(s - 1), n), from);
    }
  }

  process(inputs, outputs) {
    const l = outputs[0][0];
    if (!this.ex || !l) return true;
    const frames = l.length;
    const t0 = currentTime;
    let pos = 0;
    while (this.queue.length) {
      const ev = this.queue[0];
      const at = Math.round((ev[1] - t0) * sampleRate);
      if (at >= frames) break;
      const f = Math.max(pos, at);
      this.renderInto(outputs, pos, f - pos);
      pos = f;
      this.queue.shift();
      this.apply(ev);
    }
    this.renderInto(outputs, pos, frames - pos);
    // tell the UI how many voices sound, ~10 times a second
    this.reportIn -= frames;
    if (this.reportIn <= 0) {
      this.reportIn = sampleRate / 10;
      const ex = this.ex;
      this.port.postMessage({ type: 'voices', voices: [ex.dsp_sounding(0), ex.dsp_sounding(1), ex.dsp_sounding(2), ex.dsp_sounding(3)] });
    }
    return true;
  }
}

registerProcessor('beequencer-dsp', BeequencerDsp);
