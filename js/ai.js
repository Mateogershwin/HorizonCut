/* HorizonCut: finds the person in a frame, on this computer. Nothing is uploaded.
 * The model is a few MB, so it loads the first time an AI effect is used. */
(function (HC) {
  'use strict';
  const FOLDER = 'vendor/person/';
  let loading = null;
  let queue = Promise.resolve();
  let deliver = null;
  const ai = (HC.ai = { person, load, onLoading: () => {} });

  const script = (src) => new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = res;
    s.onerror = () => rej(new Error('The AI model files are missing'));
    document.head.append(s);
  });

  function load() {
    return (loading = loading || (async () => {
      ai.onLoading(true);
      await script(FOLDER + 'files.js');
      await script(FOLDER + 'selfie_segmentation.js');
      const urls = {};
      for (const [name, b64] of Object.entries(globalThis.HC_PERSON_FILES)) {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const type = name.endsWith('.wasm') ? 'application/wasm' : name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
        urls[name] = URL.createObjectURL(new Blob([bytes], { type }));
      }
      delete globalThis.HC_PERSON_FILES;
      const model = new globalThis.SelfieSegmentation({ locateFile: (f) => urls[f.split('/').pop()] || f });
      model.setOptions({ modelSelection: 0, selfieMode: false });
      model.onResults((r) => deliver(r.segmentationMask));
      await model.initialize();
      return model;
    })().catch((e) => { loading = null; throw e; }).finally(() => ai.onLoading(false)));
  }

  /** Takes an image, video or canvas. Resolves to a canvas that is opaque where there is a person and clear elsewhere. */
  function person(source) {
    const job = queue.then(async () => {
      const model = await load();
      const w = source.videoWidth || source.naturalWidth || source.width;
      const h = source.videoHeight || source.naturalHeight || source.height;
      const k = Math.min(1, 512 / Math.max(w, h));
      const small = document.createElement('canvas');
      small.width = Math.max(1, Math.round(w * k));
      small.height = Math.max(1, Math.round(h * k));
      small.getContext('2d').drawImage(source, 0, 0, small.width, small.height);
      const out = document.createElement('canvas');
      out.width = small.width;
      out.height = small.height;
      deliver = (mask) => out.getContext('2d').drawImage(mask, 0, 0, out.width, out.height);
      await model.send({ image: small });
      return out;
    });
    queue = job.catch(() => {});
    return job;
  }

})(globalThis.HC);
