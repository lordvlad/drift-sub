/**
 * JPEG encoding off the main thread (snapshots, their thumbnails and page crops, mini-game pictures).
 *
 * canvas.toBlob encodes in the main thread's idle time: under the game's frame loop a 1920 px snapshot took 0.6-1.4 s to arrive, and toDataURL
 * blocks the frame outright. One dedicated worker draws each job into OffscreenCanvases and encodes it there. Without a worker that can (no 2D
 * OffscreenCanvas: Safari before 16.4) the same job runs on DOM canvases here.
 *
 * encode(job) -> Promise<{ out: [Blob | data URL, ...], bitmap: ImageBitmap | null }>
 *   job.px + job.w + job.h: the picture as top-down RGBA bytes (the buffer is transferred: unusable afterwards), or job.bmp: an ImageBitmap (closed afterwards)
 *   job.out: [{ w, h, sx = 0, sy = 0, sw = full width, sh = full height, q, as: 'blob' | 'url', small: [maxLength, q2] (url only: re-encode at q2 when longer) }]
 *   job.keep: also resolve an ImageBitmap of the whole picture (for later crops)
 */

/** the job itself: self-contained (it is also the worker's source), `env` makes canvases and encodes them */
async function runJob(job, env) {
  let base = job.bmp;
  if (!base) { base = env.canvas(job.w, job.h); base.getContext('2d').putImageData(new ImageData(job.px, job.w, job.h), 0, 0); }
  const W = base.width, H = base.height, out = [];
  for (const o of job.out) {
    const sx = o.sx || 0, sy = o.sy || 0, sw = o.sw || W, sh = o.sh || H;
    let c = base;
    if (job.bmp || o.w !== W || o.h !== H || sw !== W || sh !== H) {
      c = env.canvas(o.w, o.h); const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(base, sx, sy, sw, sh, 0, 0, o.w, o.h);
    }
    let r = o.as === 'url' ? await env.url(c, o.q) : await env.blob(c, o.q);
    if (o.small && r.length > o.small[0]) r = await env.url(c, o.small[1]);
    out.push(r);
  }
  const bitmap = job.keep ? await createImageBitmap(base) : null;
  if (job.bmp) job.bmp.close();
  return { out, bitmap };
}

const WORKER = `const env = {
  canvas: (w, h) => new OffscreenCanvas(w, h),
  blob: (c, q) => c.convertToBlob({ type: 'image/jpeg', quality: q }),
  url: async (c, q) => new FileReaderSync().readAsDataURL(await c.convertToBlob({ type: 'image/jpeg', quality: q })),
};
const runJob = ${runJob.toString()};
onmessage = async (e) => {
  const { id, job } = e.data;
  try { const res = await runJob(job, env); postMessage({ id, res }, res.bitmap ? [res.bitmap] : []); }
  catch (err) { postMessage({ id, err: String(err && err.message || err) }); }
};`;

const DOM = {
  canvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; },
  blob: (c, q) => new Promise((res) => c.toBlob(res, 'image/jpeg', q)),
  url: (c, q) => c.toDataURL('image/jpeg', q),
};

let worker, seq = 0;
const waiting = new Map();
function start() {
  try {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || !new OffscreenCanvas(1, 1).getContext('2d')) return null;
    const url = URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' })), w = new Worker(url);
    URL.revokeObjectURL(url);
    w.onmessage = (e) => { const { id, res, err } = e.data, p = waiting.get(id); waiting.delete(id); if (err) p.reject(new Error(err)); else p.resolve(res); };
    w.onerror = (e) => {   // the worker could not start or died: the jobs it holds are lost, later ones run on DOM canvases
      worker = null; const lost = [...waiting.values()]; waiting.clear();
      for (const p of lost) p.reject(new Error('encoder worker failed: ' + (e && e.message || 'error')));
    };
    return w;
  } catch { return null; }
}

export function encode(job) {
  if (worker === undefined) worker = start();
  if (!worker) return runJob(job, DOM);
  const id = ++seq;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, job }, [job.bmp || job.px.buffer]);
  });
}
