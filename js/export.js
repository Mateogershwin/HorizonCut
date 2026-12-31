/* HorizonCut: export to MP4. Renders frame by frame with WebCodecs, so a slow computer
 * takes longer but never drops frames. */
(function (HC) {
  'use strict';
  const M = HC.model;
  const SR = 48000;

  async function pickVideo(width, height, fps, bitrate) {
    const list = [
      ['avc', 'avc1.640034'], ['avc', 'avc1.64002a'], ['avc', 'avc1.4d002a'], ['avc', 'avc1.42002a'],
      ['vp9', 'vp09.00.41.08'], ['av1', 'av01.0.09M.08'],
    ];
    for (const [mux, codec] of list) {
      const config = { codec, width, height, bitrate, framerate: fps };
      if (mux === 'avc') config.avc = { format: 'avc' };
      try {
        if ((await VideoEncoder.isConfigSupported(config)).supported) return { mux, config };
      } catch (_) { /* try the next one */ }
    }
    throw new Error('This browser has no video encoder. Try a current Chrome or Edge.');
  }

  async function pickAudio() {
    if (typeof AudioEncoder === 'undefined') return null;
    for (const [mux, codec] of [['aac', 'mp4a.40.2'], ['opus', 'opus']]) {
      const config = { codec, sampleRate: SR, numberOfChannels: 2, bitrate: 192000 };
      try {
        if ((await AudioEncoder.isConfigSupported(config)).supported) return { mux, config };
      } catch (_) { /* try the next one */ }
    }
    return null;
  }

  /** Mixes every audible clip into one stereo buffer, or null if there is no sound. */
  async function mixAudio(p, total, check) {
    const on = new Set(p.tracks.filter((t) => !t.off).map((t) => t.id));
    const clips = p.clips.filter(
      (c) => M.isTimed(c) && on.has(c.track) && c.volume > 0
    );
    if (!clips.length) return null;
    const ctx = new OfflineAudioContext(2, Math.ceil(total * SR), SR);
    const buffers = new Map();
    let heard = false;
    for (const c of clips) {
      check();
      if (!buffers.has(c.mediaId)) {
        const data = await HC.media.store.get(c.mediaId).file.arrayBuffer();
        // Fails for videos with no sound, which simply add nothing to the mix.
        buffers.set(c.mediaId, await ctx.decodeAudioData(data).catch(() => null));
      }
      if (!buffers.get(c.mediaId)) continue;
      heard = true;
      const src = ctx.createBufferSource();
      src.buffer = buffers.get(c.mediaId);
      src.playbackRate.value = c.speed;
      const g = ctx.createGain();
      const [fi, fo] = M.fades(c);
      const end = M.clipEnd(c);
      g.gain.setValueAtTime(fi > 0 ? 0 : c.volume, c.start);
      if (fi > 0) g.gain.linearRampToValueAtTime(c.volume, c.start + fi);
      if (fo > 0) {
        g.gain.setValueAtTime(c.volume, end - fo);
        g.gain.linearRampToValueAtTime(0, end);
      }
      src.connect(g).connect(ctx.destination);
      src.start(c.start, c.in, c.dur * c.speed);
    }
    return heard ? ctx.startRendering() : null;
  }

  const drained = (enc, max) =>
    enc.encodeQueueSize <= max ? null : new Promise((r) => {
      const poll = () => (enc.encodeQueueSize <= max || enc.state === 'closed' ? r() : setTimeout(poll, 4));
      poll();
    });

  /**
   * @param opts {height: short side in px, fps, quality: bits per pixel, signal, onProgress(0..1, label)}
   * @returns {blob, codec, audioCodec, warning}
   */
  async function run(p, opts) {
    if (typeof VideoEncoder === 'undefined') {
      throw new Error('This browser cannot encode video. Try a current Chrome or Edge.');
    }
    p = JSON.parse(JSON.stringify(p)); // editing carries on safely
    const check = () => { if (opts.signal.aborted) throw new DOMException('Cancelled', 'AbortError'); };
    const [W, H] = M.size(p);
    const k = opts.height / Math.min(W, H);
    const width = Math.round((W * k) / 2) * 2, height = Math.round((H * k) / 2) * 2;
    const fps = opts.fps;
    const total = M.duration(p);
    const frames = Math.max(1, Math.round(total * fps));

    const video = await pickVideo(width, height, fps, Math.round(width * height * fps * opts.quality));
    opts.onProgress(0, 'Mixing sound');
    let mixed = await mixAudio(p, total, check);
    const audio = mixed && (await pickAudio());
    let warning = '';
    if (mixed && !audio) { mixed = null; warning = 'This browser cannot encode audio, so the file is silent.'; }

    const target = new Mp4Muxer.ArrayBufferTarget();
    const muxer = new Mp4Muxer.Muxer({
      target,
      fastStart: 'in-memory',
      video: { codec: video.mux, width, height, frameRate: fps },
      audio: audio ? { codec: audio.mux, sampleRate: SR, numberOfChannels: 2 } : undefined,
    });

    let failed = null;
    const fail = (e) => { failed = failed || e; };
    const ve = new VideoEncoder({ output: (c, meta) => muxer.addVideoChunk(c, meta), error: fail });
    ve.configure(video.config);
    let ae = null;
    const els = new Map();
    const release = (id) => { const el = els.get(id); els.delete(id); el.removeAttribute('src'); el.load(); };

    HC.exporting = true;
    try {
      if (audio) {
        ae = new AudioEncoder({ output: (c, meta) => muxer.addAudioChunk(c, meta), error: fail });
        ae.configure(audio.config);
        const L = mixed.getChannelData(0), R = mixed.getChannelData(1), step = SR / 10;
        for (let i = 0; i < L.length; i += step) {
          check();
          if (failed) throw failed;
          const n = Math.min(step, L.length - i);
          const data = new Float32Array(n * 2);
          data.set(L.subarray(i, i + n), 0);
          data.set(R.subarray(i, i + n), n);
          const ad = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / SR) * 1e6), data });
          ae.encode(ad);
          ad.close();
          await drained(ae, 50);
        }
        await ae.flush();
        mixed = null;
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { alpha: false });
      const shown = new Set(p.tracks.filter((t) => t.type === 'visual' && !t.off).map((t) => t.id));
      const cutouts = p.clips.filter((c) => c.mediaId && shown.has(c.track) && HC.fx.needsPerson(c));
      const masks = new Map();
      const lasts = new Map(p.clips.map((c) => [c.id, M.clipEnd(c) + M.tail(p, c)])); // with transitions
      const videos = p.clips.filter((c) => c.kind === 'video' && shown.has(c.track));

      for (let i = 0; i < frames; i++) {
        check();
        if (failed) throw failed;
        const t = i / fps;
        await Promise.all(videos.map(async (c) => {
          if (t < c.start - 1e-6 || t >= lasts.get(c.id) - 1e-6) {
            if (els.has(c.id) && t >= lasts.get(c.id)) release(c.id);
            return;
          }
          let el = els.get(c.id);
          if (!el) {
            el = document.createElement('video');
            el.muted = true;
            el.preload = 'auto';
            el.playsInline = true;
            el.src = HC.media.store.get(c.mediaId).url;
            els.set(c.id, el);
            await HC.media.once(el, 'loadedmetadata');
          }
          // Aim just inside the frame so rounding never lands on the one before.
          const last = M.getMedia(p, c.mediaId).duration - 0.01;
          await HC.media.seek(el, Math.max(0, Math.min(M.sourceTime(c, t) + 0.002, last)));
        }));
        const source = (c) => (c.kind === 'image' ? HC.media.store.get(c.mediaId).img : els.get(c.id));
        for (const c of cutouts) {
          if (t < c.start - 1e-6 || t >= lasts.get(c.id) - 1e-6) masks.delete(c.id);
          else if (!HC.fx.needsPerson(c, t - c.start)) continue;
          else if (c.kind === 'video' || !masks.has(c.id)) masks.set(c.id, await HC.ai.person(source(c)));
        }
        HC.render.draw(ctx, p, t, source, (c) => masks.get(c.id));
        const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
        ve.encode(frame, { keyFrame: i % (fps * 2) === 0 });
        frame.close();
        await drained(ve, 8);
        if (i % 5 === 0) {
          opts.onProgress((i + 1) / frames, `Frame ${i + 1} of ${frames}`);
          await new Promise((r) => setTimeout(r)); // let the page breathe
        }
      }
      opts.onProgress(1, 'Finishing the file');
      await ve.flush();
      if (failed) throw failed;
      muxer.finalize();
      return { blob: new Blob([target.buffer], { type: 'video/mp4' }), codec: video.mux, audioCodec: audio && audio.mux, warning };
    } finally {
      HC.exporting = false;
      for (const id of [...els.keys()]) release(id);
      if (ve.state !== 'closed') ve.close();
      if (ae && ae.state !== 'closed') ae.close();
    }
  }

  HC.exporter = { run };
})(globalThis.HC);
