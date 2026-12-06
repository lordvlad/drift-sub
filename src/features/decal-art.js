// Hull decal artwork catalogue: pure procedural canvas drawing, no image files.
// Every draw(ctx, S, c) paints onto a transparent S x S 2D context; c = { fg, bg, hi }.
// All art is authored in a unit space centred on the canvas (x, y in -0.5..0.5, y down) and
// scaled by S, so stroke widths are expressed as fractions of the canvas (0.025 = S * 0.025).

const TAU = Math.PI * 2;
const LW = 0.025; // standard stroke weight
const FONT = '"Arial Black", "Helvetica Neue", Arial, Helvetica, sans-serif';

/** Runs fn in a centred unit space (-0.5..0.5) with round joins/caps. */
function unit(ctx, S, fn) {
  ctx.save();
  ctx.translate(S / 2, S / 2);
  ctx.scale(S, S);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.miterLimit = 2;
  ctx.globalAlpha = 1;
  fn();
  ctx.restore();
}

// ---------------------------------------------------------------- path helpers

/** Smooth closed/open curve through pts; a point's third element 1 makes it a sharp corner. */
function spline(ctx, pts, closed = true) {
  const n = pts.length;
  const tan = pts.map((p, i) => {
    if (p[2]) return [0, 0];
    const a = pts[closed ? (i + n - 1) % n : Math.max(i - 1, 0)];
    const b = pts[closed ? (i + 1) % n : Math.min(i + 1, n - 1)];
    return [(b[0] - a[0]) / 6, (b[1] - a[1]) / 6];
  });
  ctx.moveTo(pts[0][0], pts[0][1]);
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const j = (i + 1) % n;
    ctx.bezierCurveTo(
      pts[i][0] + tan[i][0], pts[i][1] + tan[i][1],
      pts[j][0] - tan[j][0], pts[j][1] - tan[j][1],
      pts[j][0], pts[j][1]);
  }
  if (closed) ctx.closePath();
}

/** Mirrors a right-half outline (first and last points on the axis) into a full closed outline. */
function sym(half) {
  const back = half.slice(1, -1).reverse().map((p) => [-p[0], p[1], p[2]]);
  return [...half, ...back];
}

function poly(ctx, pts) {
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

/** Tapered ribbon along a smooth centre line (fins, tentacles, tails). Adds a closed subpath. */
function ribbon(ctx, pts, w0, w1) {
  const n = pts.length;
  const tan = pts.map((p, i) => {
    const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, n - 1)];
    return [(b[0] - a[0]) / 6, (b[1] - a[1]) / 6];
  });
  const line = [];
  const STEP = 8;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[i], p3 = pts[i + 1];
    const p1 = [p0[0] + tan[i][0], p0[1] + tan[i][1]];
    const p2 = [p3[0] - tan[i + 1][0], p3[1] - tan[i + 1][1]];
    for (let s = 0; s < STEP; s++) {
      const t = s / STEP, u = 1 - t;
      line.push([
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]);
    }
  }
  line.push(pts[n - 1]);
  const m = line.length;
  const L = [], R = [];
  for (let i = 0; i < m; i++) {
    const a = line[Math.max(i - 1, 0)], b = line[Math.min(i + 1, m - 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    const w = (w0 + (w1 - w0) * (i / (m - 1))) / 2;
    L.push([line[i][0] - dy * w, line[i][1] + dx * w]);
    R.push([line[i][0] + dy * w, line[i][1] - dx * w]);
  }
  poly(ctx, [...L, ...R.reverse()]);
}

function starPath(ctx, cx, cy, ro, ri, rot = -Math.PI / 2, n = 5) {
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? ri : ro;
    const a = rot + (i * Math.PI) / n;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath();
}

/** Pointed leaf pointing along +x from the origin. */
function leafPath(ctx, L, W) {
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(L * 0.25, -W, L * 0.75, -W * 0.85, L, 0);
  ctx.bezierCurveTo(L * 0.75, W * 0.85, L * 0.25, W, 0, 0);
  ctx.closePath();
}

// ---------------------------------------------------------------- paint helpers

/** Outline (outer, width o) in `line`, then fill; leaves the current path in place. */
function paint(ctx, fill, line, o) {
  if (line && o) { ctx.strokeStyle = line; ctx.lineWidth = o * 2; ctx.stroke(); }
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
}

/** Runs build() (adds subpaths) then paints it as one union with an outer outline. */
function solid(ctx, build, fill, line, o = 0.014) {
  ctx.beginPath();
  build();
  paint(ctx, fill, line, o);
}

/** Thick stroked shape: dark outline stroke under a coloured stroke. */
function inked(ctx, build, w, ink, line, o = 0.016) {
  ctx.beginPath();
  build();
  ctx.strokeStyle = line; ctx.lineWidth = w + o * 2; ctx.stroke();
  ctx.strokeStyle = ink; ctx.lineWidth = w; ctx.stroke();
}

function line(ctx, col, w, build, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  build();
  ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke();
  ctx.restore();
}

function disc(ctx, x, y, r, fill, stroke, lw) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}

function clipped(ctx, build, fn) {
  ctx.save();
  ctx.beginPath();
  build();
  ctx.clip();
  fn();
  ctx.restore();
}

function eye(ctx, c, x, y, r) {
  disc(ctx, x, y, r, c.hi, c.bg, r * 0.45);
  disc(ctx, x + r * 0.15, y, r * 0.5, c.bg);
}

// ---------------------------------------------------------------- shapes

function drawStripeBand(ctx, S, c) {
  unit(ctx, S, () => {
    const hw = 0.47, sk = 0.09;
    const stripe = (y0, y1, hi) => {
      solid(ctx, () => poly(ctx, [[-hw + sk, y0], [hw, y0], [hw - sk, y1], [-hw, y1]]), c.fg, c.bg, 0.02);
      if (hi) line(ctx, c.hi, 0.016, () => { ctx.moveTo(-hw + sk + 0.06, y0 + (y1 - y0) * 0.3); ctx.lineTo(hw - 0.02, y0 + (y1 - y0) * 0.3); }, 0.85);
    };
    stripe(-0.195, -0.015, true);
    stripe(0.075, 0.195, false);
  });
}

function drawChecker(ctx, S, c) {
  unit(ctx, S, () => {
    const s = 0.13, cols = 7, rows = 3;
    const x0 = -s * cols / 2, y0 = -s * rows / 2;
    ctx.beginPath();
    ctx.rect(x0, y0, s * cols, s * rows);
    paint(ctx, c.hi, c.bg, 0.026);
    for (let r = 0; r < rows; r++) {
      for (let k = 0; k < cols; k++) {
        if ((r + k) % 2) continue;
        ctx.fillStyle = c.fg;
        ctx.fillRect(x0 + k * s, y0 + r * s, s, s);
      }
    }
    ctx.beginPath();
    for (let r = 1; r < rows; r++) { ctx.moveTo(x0, y0 + r * s); ctx.lineTo(x0 + cols * s, y0 + r * s); }
    for (let k = 1; k < cols; k++) { ctx.moveTo(x0 + k * s, y0); ctx.lineTo(x0 + k * s, y0 + rows * s); }
    ctx.strokeStyle = c.bg; ctx.lineWidth = 0.01; ctx.stroke();
    ctx.beginPath();
    ctx.rect(x0, y0, s * cols, s * rows);
    ctx.strokeStyle = c.bg; ctx.lineWidth = 0.022; ctx.stroke();
  });
}

function drawWave(ctx, S, c) {
  unit(ctx, S, () => {
    const hw = 0.46, A = 0.045, lam = 0.46;
    const ribbonWave = (cy, th, fill) => {
      const N = 60, top = [], bot = [];
      for (let i = 0; i <= N; i++) {
        const x = -hw + (2 * hw * i) / N;
        const y = cy + A * Math.sin((x / lam) * TAU);
        top.push([x, y - th / 2]); bot.push([x, y + th / 2]);
      }
      solid(ctx, () => poly(ctx, [...top, ...bot.reverse()]), fill, c.bg, 0.018);
    };
    ribbonWave(-0.125, 0.085, c.fg);
    ribbonWave(0, 0.085, c.hi);
    ribbonWave(0.125, 0.085, c.fg);
  });
}

function drawStar(ctx, S, c) {
  unit(ctx, S, () => {
    disc(ctx, 0, 0, 0.47, c.hi);
    disc(ctx, 0, 0, 0.455, c.bg);
    disc(ctx, 0, 0, 0.43, c.fg);
    disc(ctx, 0, 0, 0.385, c.bg);
    solid(ctx, () => starPath(ctx, 0, 0.012, 0.3, 0.125), c.fg, c.hi, 0.016);
    // facets
    const pts = [];
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + ((i * 2 + 1) * Math.PI) / 5;
      pts.push([Math.cos(a) * 0.125, 0.012 + Math.sin(a) * 0.125]);
    }
    line(ctx, c.bg, 0.012, () => { for (let i = 0; i < 5; i++) { ctx.moveTo(0, 0.012); ctx.lineTo(...pts[i]); } }, 0.8);
    line(ctx, c.hi, 0.012, () => {
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i * TAU) / 5;
        ctx.moveTo(0, 0.012);
        ctx.lineTo(Math.cos(a) * 0.2, 0.012 + Math.sin(a) * 0.2);
      }
    }, 0.55);
  });
}

function anchorArt(ctx, c, k = 1) {
  ctx.save();
  ctx.scale(k, k);
  const w = 0.055, o = 0.02;
  const flukes = [
    [[0.43, -0.06], [0.2, 0.06], [0.36, 0.15]],
    [[-0.43, -0.06], [-0.2, 0.06], [-0.36, 0.15]]];
  const strokes = () => {
    ctx.moveTo(0.065, -0.37); ctx.arc(0, -0.37, 0.065, 0, TAU);
    ctx.moveTo(0, -0.3); ctx.lineTo(0, 0.34);
    ctx.moveTo(-0.17, -0.2); ctx.lineTo(0.17, -0.2);
    ctx.moveTo(0.3, 0.04); ctx.arc(0, 0.04, 0.3, 0, Math.PI);
  };
  ctx.beginPath(); strokes();
  ctx.strokeStyle = c.bg; ctx.lineWidth = w + o * 2; ctx.stroke();
  ctx.beginPath(); for (const f of flukes) poly(ctx, f);
  ctx.strokeStyle = c.bg; ctx.lineWidth = o * 2; ctx.stroke();
  ctx.beginPath(); strokes();
  ctx.strokeStyle = c.fg; ctx.lineWidth = w; ctx.stroke();
  ctx.beginPath(); for (const f of flukes) poly(ctx, f);
  ctx.fillStyle = c.fg; ctx.fill();
  for (const sx of [-1, 1]) {
    disc(ctx, sx * 0.19, -0.2, 0.035, c.fg, c.bg, 0.02);
  }
  disc(ctx, 0, -0.37, 0.016, c.bg);
  line(ctx, c.hi, 0.014, () => { ctx.moveTo(-0.012, -0.28); ctx.lineTo(-0.012, 0.28); }, 0.7);
  ctx.restore();
}

function drawAnchor(ctx, S, c) {
  unit(ctx, S, () => anchorArt(ctx, c, 1));
}

function drawShipWheel(ctx, S, c) {
  unit(ctx, S, () => {
    const N = 8, rim = 0.285, tip = 0.44;
    inked(ctx, () => {
      for (let i = 0; i < N; i++) {
        const a = (i * TAU) / N - Math.PI / 2;
        ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * (tip - 0.02), Math.sin(a) * (tip - 0.02));
      }
    }, 0.05, c.fg, c.bg, 0.018);
    for (let i = 0; i < N; i++) {
      const a = (i * TAU) / N - Math.PI / 2;
      disc(ctx, Math.cos(a) * tip, Math.sin(a) * tip, 0.043, c.fg, c.bg, 0.022);
      disc(ctx, Math.cos(a) * tip - 0.008, Math.sin(a) * tip - 0.008, 0.012, c.hi);
    }
    inked(ctx, () => { ctx.moveTo(rim, 0); ctx.arc(0, 0, rim, 0, TAU); }, 0.07, c.fg, c.bg, 0.02);
    line(ctx, c.hi, 0.012, () => { ctx.arc(0, 0, rim, Math.PI * 1.05, Math.PI * 1.45); }, 0.85);
    disc(ctx, 0, 0, 0.085, c.fg, c.bg, 0.03);
    disc(ctx, 0, 0, 0.035, c.hi, c.bg, 0.012);
  });
}

function drawBubbles(ctx, S, c) {
  unit(ctx, S, () => {
    const bubbles = [
      [-0.1, 0.12, 0.215], [0.2, -0.07, 0.15], [0.02, -0.28, 0.1],
      [0.29, 0.2, 0.085], [-0.3, -0.19, 0.075], [0.3, -0.32, 0.045], [-0.33, 0.32, 0.05]];
    for (const [x, y, r] of bubbles) {
      ctx.save();
      ctx.globalAlpha = 0.4;
      disc(ctx, x, y, r, c.fg);
      ctx.restore();
      const w = Math.max(0.02, r * 0.17);
      disc(ctx, x, y, r, null, c.bg, w + 0.026);
      disc(ctx, x, y, r, null, c.fg, w);
      line(ctx, c.hi, Math.max(0.012, r * 0.14), () => { ctx.arc(x, y, r * 0.64, Math.PI * 1.08, Math.PI * 1.42); });
      disc(ctx, x - r * 0.62, y - r * 0.18, Math.max(0.008, r * 0.1), c.hi);
    }
  });
}

function drawLightning(ctx, S, c) {
  unit(ctx, S, () => {
    const bolt = [[0.17, -0.45], [-0.22, 0.06], [-0.03, 0.06], [-0.15, 0.45], [0.24, -0.1], [0.04, -0.1]];
    solid(ctx, () => poly(ctx, bolt), c.fg, c.bg, 0.03);
    line(ctx, c.hi, 0.02, () => { ctx.moveTo(0.1, -0.35); ctx.lineTo(-0.12, 0.0); }, 0.9);
    line(ctx, c.bg, 0.013, () => { ctx.moveTo(-0.01, 0.2); ctx.lineTo(0.06, 0.08); }, 0.5);
  });
}

function drawChevrons(ctx, S, c) {
  unit(ctx, S, () => {
    const hw = 0.47, hh = 0.235, r = 0.05;
    const frame = () => {
      ctx.moveTo(-hw + r, -hh); ctx.arcTo(hw, -hh, hw, hh, r); ctx.arcTo(hw, hh, -hw, hh, r);
      ctx.arcTo(-hw, hh, -hw, -hh, r); ctx.arcTo(-hw, -hh, hw, -hh, r); ctx.closePath();
    };
    ctx.beginPath(); frame();
    paint(ctx, c.bg, c.hi, 0.016);
    clipped(ctx, frame, () => {
      const pitch = 0.2, th = 0.1, d = hh + 0.02;
      ctx.fillStyle = c.fg;
      for (let i = -3; i <= 3; i++) {
        const x = i * pitch - 0.02;
        ctx.beginPath();
        poly(ctx, [[x - d, -hh - 0.02], [x - d + th, -hh - 0.02], [x + d * 0.2 + th, 0], [x - d + th, hh + 0.02], [x - d, hh + 0.02], [x + d * 0.2, 0]]);
        ctx.fill();
      }
    });
    ctx.beginPath(); frame();
    ctx.strokeStyle = c.hi; ctx.lineWidth = 0.014; ctx.stroke();
  });
}

function drawCompass(ctx, S, c) {
  unit(ctx, S, () => {
    disc(ctx, 0, 0, 0.425, null, c.bg, 0.068);
    disc(ctx, 0, 0, 0.425, null, c.fg, 0.03);
    disc(ctx, 0, 0, 0.425, null, c.hi, 0.008);
    disc(ctx, 0, 0, 0.372, c.bg);
    line(ctx, c.hi, 0.01, () => {
      for (let i = 0; i < 32; i++) {
        const a = (i * TAU) / 32, r0 = i % 4 ? 0.345 : 0.325;
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); ctx.lineTo(Math.cos(a) * 0.36, Math.sin(a) * 0.36);
      }
    }, 0.8);
    const arm = (ang, len, wd, a, b) => {
      ctx.save();
      ctx.rotate(ang);
      ctx.beginPath(); poly(ctx, [[0, -len], [-wd, -wd], [0, 0]]); ctx.fillStyle = a; ctx.fill();
      ctx.beginPath(); poly(ctx, [[0, -len], [wd, -wd], [0, 0]]); ctx.fillStyle = b; ctx.fill();
      ctx.beginPath(); poly(ctx, [[0, -len], [wd, -wd], [0, 0], [-wd, -wd]]);
      ctx.strokeStyle = c.bg; ctx.lineWidth = 0.014; ctx.stroke();
      ctx.restore();
    };
    // diagonals under the cardinals
    for (let i = 0; i < 4; i++) arm(Math.PI / 4 + (i * Math.PI) / 2, 0.245, 0.05, c.fg, c.hi);
    for (let i = 0; i < 4; i++) arm((i * Math.PI) / 2, i === 0 ? 0.35 : 0.32, 0.068, c.fg, c.hi);
    // north marker on the ring
    solid(ctx, () => poly(ctx, [[0, -0.47], [-0.042, -0.405], [0.042, -0.405]]), c.hi, c.bg, 0.012);
    disc(ctx, 0, 0, 0.03, c.bg, c.hi, 0.014);
  });
}

function drawFishSkeleton(ctx, S, c) {
  unit(ctx, S, () => {
    const head = [[0.47, 0.0, 1], [0.38, -0.1], [0.25, -0.15], [0.13, -0.1], [0.1, 0.0, 1], [0.13, 0.1], [0.26, 0.135], [0.4, 0.085], [0.44, 0.045, 1]];
    // tail fin
    solid(ctx, () => poly(ctx, [[-0.27, -0.025], [-0.47, -0.225], [-0.4, 0], [-0.47, 0.225], [-0.27, 0.025]]), c.fg, c.bg, 0.018);
    // ribs + spine
    inked(ctx, () => {
      ctx.moveTo(0.14, 0); ctx.lineTo(-0.3, 0);
      for (let i = 0; i < 6; i++) {
        const x = 0.05 - i * 0.073, h = 0.2 - i * 0.017;
        ctx.moveTo(x, 0); ctx.quadraticCurveTo(x + 0.005, -h * 0.75, x - 0.075, -h);
        ctx.moveTo(x, 0); ctx.quadraticCurveTo(x + 0.005, h * 0.75, x - 0.075, h);
      }
    }, 0.03, c.fg, c.bg, 0.015);
    solid(ctx, () => spline(ctx, head), c.fg, c.bg, 0.018);
    disc(ctx, 0.3, -0.04, 0.036, c.bg, c.hi, 0.012);
    line(ctx, c.bg, 0.016, () => { ctx.moveTo(0.46, 0.03); ctx.lineTo(0.31, 0.045); });
    line(ctx, c.bg, 0.016, () => { ctx.moveTo(0.18, -0.07); ctx.quadraticCurveTo(0.2, 0, 0.18, 0.08); });
    line(ctx, c.hi, 0.012, () => { ctx.moveTo(0.2, -0.12); ctx.quadraticCurveTo(0.3, -0.14, 0.37, -0.09); }, 0.9);
    line(ctx, c.hi, 0.012, () => { ctx.moveTo(-0.28, -0.075); ctx.lineTo(-0.41, -0.18); }, 0.8);
  });
}

function drawWing(ctx, S, c) {
  unit(ctx, S, () => {
    const d = Math.PI / 180;
    ctx.translate(0.06, 0.03);
    // a flight feather with a rounded tip that curls slightly upward
    const feather = (rx, ry, ang, L, W, fill, bend) => {
      ctx.save();
      ctx.translate(rx, ry);
      ctx.rotate(ang);
      const b = bend * L;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(L * 0.3, -W * 0.95 - b * 0.1, L * 0.95, -W * 1.05 - b * 0.7, L, -b);
      ctx.bezierCurveTo(L * 0.96, W * 1.0 - b * 0.7, L * 0.3, W * 0.95 - b * 0.1, 0, 0);
      ctx.closePath();
      paint(ctx, fill, c.bg, 0.016);
      ctx.strokeStyle = c.bg; ctx.lineWidth = 0.008; ctx.stroke();
      line(ctx, fill === c.hi ? c.fg : c.hi, 0.011, () => {
        ctx.moveTo(L * 0.14, -b * 0.03); ctx.quadraticCurveTo(L * 0.55, -b * 0.18, L * 0.86, -b * 0.7);
      }, 0.85);
      ctx.restore();
    };
    // primaries: lowest first so the leading-edge feather ends up on top
    const N = 6;
    for (let i = N - 1; i >= 0; i--) {
      const L = 0.72 - 0.036 * i, ang = -(30 - 4 * i) * d;
      feather(-0.41 + 0.012 * i, -0.04 + 0.085 * i, ang, L, 0.082, c.fg, 0.09);
    }
    // lighter covert row near the shoulder
    for (let i = 3; i >= 0; i--) {
      feather(-0.41 + 0.01 * i, -0.0 + 0.1 * i, -(24 - 5 * i) * d, 0.3 - 0.01 * i, 0.07, c.hi, 0.06);
    }
  });
}

function drawRacingNumber(ctx, S, c) {
  unit(ctx, S, () => {
    disc(ctx, 0, 0, 0.47, c.hi);
    disc(ctx, 0, 0, 0.455, c.bg);
    disc(ctx, 0, 0, 0.43, c.fg);
    disc(ctx, 0, 0, 0.36, c.hi);
    disc(ctx, 0, 0, 0.36, null, c.bg, 0.012);
    ctx.font = `italic 900 0.5px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = c.fg; ctx.lineWidth = 0.05;
    ctx.strokeText('7', 0, 0.18);
    ctx.fillStyle = c.bg;
    ctx.fillText('7', 0, 0.18);
  });
}

function drawEyes(ctx, S, c) {
  unit(ctx, S, () => {
    for (const sx of [-1, 1]) {
      const cx = sx * 0.235, cy = 0.055;
      ctx.beginPath(); ctx.ellipse(cx, cy, 0.17, 0.18, 0, 0, TAU);
      paint(ctx, c.hi, c.bg, 0.024);
      ctx.beginPath(); ctx.ellipse(cx, cy, 0.17, 0.18, 0, 0, TAU);
      ctx.strokeStyle = c.bg; ctx.lineWidth = 0.012; ctx.stroke();
      // pupil looks slightly inward
      const px = cx - sx * 0.035, py = cy + 0.025;
      disc(ctx, px, py, 0.085, c.bg);
      disc(ctx, px, py, 0.085, null, c.fg, 0.014);
      disc(ctx, px - 0.028, py - 0.032, 0.024, c.hi);
      disc(ctx, px + 0.025, py + 0.03, 0.011, c.hi);
      // angry brow
      solid(ctx, () => poly(ctx, [
        [cx - sx * 0.2, -0.205], [cx + sx * 0.19, -0.1], [cx + sx * 0.19, -0.2], [cx - sx * 0.2, -0.235]]), c.fg, c.bg, 0.02);
    }
  });
}

// ---------------------------------------------------------------- ranks

const SHIELD = (ctx, k = 1) => {
  ctx.moveTo(-0.34 * k, -0.4 * k);
  ctx.quadraticCurveTo(0, -0.46 * k, 0.34 * k, -0.4 * k);
  ctx.lineTo(0.34 * k, -0.02 * k);
  ctx.bezierCurveTo(0.34 * k, 0.24 * k, 0.17 * k, 0.37 * k, 0, 0.46 * k);
  ctx.bezierCurveTo(-0.17 * k, 0.37 * k, -0.34 * k, 0.24 * k, -0.34 * k, -0.02 * k);
  ctx.closePath();
};

function shield(ctx, c) {
  ctx.beginPath(); SHIELD(ctx, 1); paint(ctx, c.bg, c.hi, 0.016);
  ctx.beginPath(); SHIELD(ctx, 0.9); ctx.fillStyle = c.fg; ctx.fill();
  ctx.beginPath(); SHIELD(ctx, 0.8); ctx.fillStyle = c.bg; ctx.fill();
  ctx.beginPath(); SHIELD(ctx, 0.74);
  ctx.strokeStyle = c.hi; ctx.lineWidth = 0.008; ctx.globalAlpha = 0.55; ctx.stroke(); ctx.globalAlpha = 1;
}

function chevron(ctx, c, y, hw = 0.2, th = 0.085) {
  const rise = 0.13;
  solid(ctx, () => poly(ctx, [[-hw, y], [0, y - rise], [hw, y], [hw, y + th], [0, y - rise + th], [-hw, y + th]]), c.fg, c.hi, 0.014);
  line(ctx, c.bg, 0.01, () => { ctx.moveTo(-hw + 0.02, y + th * 0.5); ctx.lineTo(0, y - rise + th * 0.5); ctx.lineTo(hw - 0.02, y + th * 0.5); }, 0.55);
}

function drawRank2(ctx, S, c) {
  unit(ctx, S, () => {
    shield(ctx, c);
    chevron(ctx, c, 0.03, 0.22, 0.1);
  });
}

function drawRank4(ctx, S, c) {
  unit(ctx, S, () => {
    shield(ctx, c);
    chevron(ctx, c, -0.06, 0.22, 0.09);
    chevron(ctx, c, 0.09, 0.2, 0.09);
  });
}

function drawRank6(ctx, S, c) {
  unit(ctx, S, () => {
    shield(ctx, c);
    solid(ctx, () => starPath(ctx, 0, -0.245, 0.08, 0.036), c.hi, c.bg, 0.012);
    chevron(ctx, c, -0.07, 0.22, 0.075);
    chevron(ctx, c, 0.055, 0.2, 0.075);
    chevron(ctx, c, 0.18, 0.15, 0.07);
  });
}

function wreath(ctx, c, r = 0.35, cy = 0.02, leafScale = 1) {
  ctx.save();
  ctx.translate(0, cy);
  const N = 9;
  for (const sx of [-1, 1]) {
    ctx.save();
    ctx.scale(sx, 1);
    // stem
    inked(ctx, () => { ctx.arc(0, 0, r, (-66 * Math.PI) / 180, (90 * Math.PI) / 180, false); }, 0.016, c.fg, c.bg, 0.008);
    ctx.restore();
  }
  for (const sx of [-1, 1]) {
    ctx.save();
    ctx.scale(sx, 1);
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      const phi = ((86 - t * 150) * Math.PI) / 180;
      const px = Math.cos(phi) * r, py = Math.sin(phi) * r;
      const tx = Math.sin(phi), ty = -Math.cos(phi);       // direction of travel (towards the top)
      const nx = Math.cos(phi), ny = Math.sin(phi);        // outward normal
      const L = (0.15 - t * 0.04) * leafScale, W = (0.052 - t * 0.012) * leafScale;
      for (const side of [1, -1]) {
        const ca = Math.cos(0.6), sa = Math.sin(0.6) * side;
        const dx = tx * ca + nx * sa, dy = ty * ca + ny * sa;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(Math.atan2(dy, dx));
        ctx.beginPath(); leafPath(ctx, L, W);
        paint(ctx, c.fg, c.bg, 0.011);
        line(ctx, c.hi, 0.008, () => { ctx.moveTo(L * 0.15, 0); ctx.lineTo(L * 0.72, 0); }, 0.8);
        ctx.restore();
      }
    }
    ctx.restore();
  }
  ctx.restore();
}

function drawRank8(ctx, S, c) {
  unit(ctx, S, () => {
    wreath(ctx, c, 0.34, 0.02);
    // central roundel with anchor
    disc(ctx, 0, 0.02, 0.215, c.bg, c.hi, 0.018);
    disc(ctx, 0, 0.02, 0.215, null, c.fg, 0.008);
    ctx.save();
    ctx.translate(0, 0.025);
    anchorArt(ctx, c, 0.42);
    ctx.restore();
  });
}

function crownPath(ctx, x, y, k) {
  poly(ctx, [
    [x - 0.17 * k, y + 0.1 * k], [x - 0.19 * k, y - 0.07 * k], [x - 0.09 * k, y + 0.0 * k], [x, y - 0.13 * k],
    [x + 0.09 * k, y + 0.0 * k], [x + 0.19 * k, y - 0.07 * k], [x + 0.17 * k, y + 0.1 * k]]);
}

function drawRank10(ctx, S, c) {
  unit(ctx, S, () => {
    wreath(ctx, c, 0.37, 0.035, 1.05);
    const k = 1.15, cx = 0, cy = 0.1;
    solid(ctx, () => crownPath(ctx, cx, cy, k), c.fg, c.hi, 0.016);
    ctx.beginPath(); ctx.rect(cx - 0.17 * k, cy + 0.045 * k, 0.34 * k, 0.055 * k);
    paint(ctx, c.hi, c.bg, 0.009);
    for (const [dx, dy] of [[-0.19, -0.07], [0, -0.13], [0.19, -0.07]]) disc(ctx, cx + dx * k, cy + dy * k, 0.026, c.hi, c.bg, 0.012);
    for (const dx of [-0.085, 0, 0.085]) disc(ctx, cx + dx * k, cy + 0.0725 * k, 0.012, dx === 0 ? c.fg : c.bg);
    // star above the crown
    solid(ctx, () => starPath(ctx, 0, -0.205, 0.105, 0.046), c.fg, c.hi, 0.016);
  });
}

// ---------------------------------------------------------------- trophy badges

function badge(ctx, c) {
  disc(ctx, 0, 0, 0.47, c.hi);
  disc(ctx, 0, 0, 0.455, c.bg);
  disc(ctx, 0, 0, 0.43, c.fg);
  for (let i = 0; i < 28; i++) {
    const a = (i * TAU) / 28;
    disc(ctx, Math.cos(a) * 0.4025, Math.sin(a) * 0.4025, 0.0085, c.bg);
  }
  disc(ctx, 0, 0, 0.375, c.bg);
  disc(ctx, 0, 0, 0.352, null, c.hi, 0.008);
}

/** Wraps a creature painter into a full badge; k scales and (dx, dy) shifts the creature. */
function trophy(fn, k = 1, dx = 0, dy = 0, rot = 0) {
  return (ctx, S, c) => unit(ctx, S, () => {
    badge(ctx, c);
    ctx.save();
    ctx.translate(dx, dy);
    ctx.rotate(rot);
    ctx.scale(k, k);
    fn(ctx, c);
    ctx.restore();
  });
}

const O = 0.014; // creature outline width

/** Linear interpolation through [[s, value], ...] keys. */
function keyed(keys, s) {
  if (s <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (s <= keys[i][0]) {
      const [s0, v0] = keys[i - 1], [s1, v1] = keys[i];
      return v0 + ((v1 - v0) * (s - s0)) / (s1 - s0);
    }
  }
  return keys[keys.length - 1][1];
}

/**
 * A body swept along a curved spine (s = 0 tail .. 1 nose) with separate top / bottom
 * half-thickness profiles. Provides the closed outline plus helpers to place details on it.
 */
function swimmer(spineFn, topKeys, botKeys, N = 22) {
  const top = (s) => keyed(topKeys, s), bot = (s) => keyed(botKeys, s);
  const T = (s) => {
    const a = spineFn(Math.max(s - 0.002, 0)), b = spineFn(Math.min(s + 0.002, 1));
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
    return [dx / d, dy / d];
  };
  const at = (s, off) => {
    const p = spineFn(s), t = T(s);
    return [p[0] + t[1] * off, p[1] - t[0] * off];
  };
  const edge = (s, f) => at(s, f >= 0 ? top(s) * f : bot(s) * f);
  const up = [], down = [];
  for (let i = 0; i <= N; i++) up.push(at(i / N, top(i / N)));
  for (let i = N - 1; i >= 0; i--) down.push(at(i / N, -bot(i / N)));
  const band = (s0, s1, fa, fb, n = 12) => {
    const a = [], b = [];
    for (let i = 0; i <= n; i++) { const s = s0 + ((s1 - s0) * i) / n; a.push(edge(s, fa)); b.push(edge(s, fb)); }
    return [...a, ...b.reverse()];
  };
  // fin rising from the top between two spine positions; sFront > sBack
  const fin = (sFront, sBack, h) => {
    const p = (s, f) => at(s, top(s) + f);
    const span = sFront - sBack;
    return [p(sFront, -0.012), p(sFront - span * 0.3, h * 0.55), p(sBack + span * 0.2, h, 1), p(sBack + span * 0.12, h * 0.4), p(sBack, -0.012)];
  };
  // crescent tail flukes spread across the spine end; k scales the standard shape
  const flukes = (k = 1) => {
    const p0 = spineFn(0), t = T(0), o = [-t[0], -t[1]], pp = [-o[1], o[0]];
    const half = [[0, 0.045, 1], [0.05, 0.085], [0.13, 0.12, 1], [0.115, 0.06], [0.045, 0.005], [0, -0.025]];
    return sym(half).map(([v, u, cc]) => [p0[0] + (o[0] * u + pp[0] * v) * k, p0[1] + (o[1] * u + pp[1] * v) * k, cc]);
  };
  return { outline: [...up, ...down], at, edge, band, fin, flukes, top, bot, P: spineFn, T };
}

function mantaArt(ctx, c) {
  const half = [
    [0, -0.215], [0.03, -0.225], [0.06, -0.285], [0.085, -0.29], [0.1, -0.245], [0.125, -0.205], [0.2, -0.185], [0.3, -0.14], [0.4, -0.07],
    [0.47, 0.0, 1], [0.38, 0.03], [0.3, 0.045], [0.22, 0.08], [0.14, 0.125], [0.08, 0.17], [0.035, 0.21], [0.016, 0.29], [0.0, 0.4, 1]];
  const pts = sym(half);
  solid(ctx, () => spline(ctx, pts), c.fg, c.hi, O);
  clipped(ctx, () => spline(ctx, pts), () => {
    for (const sx of [-1, 1]) {
      ctx.save(); ctx.scale(sx, 1);
      // pale shoulder patch
      ctx.beginPath(); spline(ctx, [[0.04, -0.12], [0.13, -0.135], [0.21, -0.09], [0.15, -0.04], [0.07, -0.025]]);
      ctx.fillStyle = c.hi; ctx.fill();
      ctx.restore();
    }
    // darker back stripe
    ctx.beginPath(); spline(ctx, [[0, -0.2], [0.03, -0.1], [0.025, 0.1], [0, 0.4], [-0.025, 0.1], [-0.03, -0.1]]);
    ctx.fillStyle = c.bg; ctx.globalAlpha = 0.35; ctx.fill(); ctx.globalAlpha = 1;
  });
  line(ctx, c.bg, 0.012, () => { for (const sx of [-1, 1]) { ctx.moveTo(sx * 0.07, -0.015); ctx.lineTo(sx * 0.115, 0.045); ctx.moveTo(sx * 0.105, -0.025); ctx.lineTo(sx * 0.16, 0.04); } }, 0.8);
  for (const sx of [-1, 1]) disc(ctx, sx * 0.105, -0.205, 0.011, c.bg);
}

function orcaArt(ctx, c) {
  const body = [
    [0.42, 0.04], [0.37, -0.055], [0.26, -0.11], [0.12, -0.125], [0.075, -0.135], [0.05, -0.22], [-0.02, -0.325, 1], [-0.035, -0.21],
    [-0.08, -0.11, 1], [-0.17, -0.09], [-0.27, -0.05], [-0.335, -0.015], [-0.44, -0.13, 1], [-0.4, -0.005, 1], [-0.44, 0.115, 1],
    [-0.33, 0.045], [-0.22, 0.095], [-0.1, 0.13], [0.0, 0.145], [0.1, 0.14], [0.2, 0.125], [0.3, 0.1], [0.38, 0.08]];
  solid(ctx, () => { spline(ctx, body); ribbon(ctx, [[0.1, 0.11], [0.08, 0.19], [-0.01, 0.265]], 0.11, 0.025); }, c.fg, c.hi, O);
  clipped(ctx, () => spline(ctx, body), () => {
    ctx.beginPath();
    spline(ctx, [[0.46, 0.06], [0.31, 0.035], [0.18, 0.05], [0.06, 0.02], [-0.05, 0.06], [-0.14, 0.09], [-0.22, 0.12], [-0.1, 0.19], [0.1, 0.19], [0.46, 0.17]]);
    ctx.fillStyle = c.hi; ctx.fill();
    ctx.save(); ctx.globalAlpha = 0.5;
    ctx.beginPath(); ctx.ellipse(-0.15, -0.085, 0.075, 0.03, 0.1, 0, TAU); ctx.fillStyle = c.hi; ctx.fill();
    ctx.restore();
  });
  ctx.save(); ctx.translate(0.245, -0.045); ctx.rotate(-0.32);
  ctx.beginPath(); ctx.ellipse(0, 0, 0.055, 0.024, 0, 0, TAU); ctx.fillStyle = c.hi; ctx.fill(); ctx.restore();
  disc(ctx, 0.3, -0.005, 0.0135, c.bg);
  line(ctx, c.bg, 0.01, () => { ctx.moveTo(0.41, 0.055); ctx.quadraticCurveTo(0.34, 0.085, 0.29, 0.07); }, 0.8);
}

function hammerheadArt(ctx, c) {
  const half = [
    [0, -0.3], [0.1, -0.318], [0.2, -0.312], [0.295, -0.318], [0.328, -0.285], [0.318, -0.235], [0.25, -0.2], [0.15, -0.195],
    [0.092, -0.175], [0.08, -0.12], [0.085, -0.07], [0.15, -0.03, 1], [0.275, 0.09, 1], [0.15, 0.05], [0.085, 0.045],
    [0.07, 0.09], [0.105, 0.185, 1], [0.05, 0.155], [0.038, 0.22], [0.034, 0.29], [0.105, 0.42, 1], [0.0, 0.365, 1]];
  const pts = sym(half);
  solid(ctx, () => spline(ctx, pts), c.fg, c.hi, O);
  clipped(ctx, () => spline(ctx, pts), () => {
    ctx.beginPath(); spline(ctx, [[0, -0.19], [0.05, -0.05], [0.04, 0.2], [0, 0.4], [-0.04, 0.2], [-0.05, -0.05]]);
    ctx.fillStyle = c.hi; ctx.globalAlpha = 0.28; ctx.fill(); ctx.globalAlpha = 1;
  });
  line(ctx, c.bg, 0.012, () => { ctx.moveTo(0, -0.04); ctx.lineTo(0, 0.14); }, 0.7);
  line(ctx, c.bg, 0.011, () => { for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) { ctx.moveTo(sx * 0.08, -0.14 + i * 0.027); ctx.lineTo(sx * 0.055, -0.135 + i * 0.027); } }, 0.8);
  line(ctx, c.bg, 0.011, () => { for (const sx of [-1, 1]) { ctx.moveTo(sx * 0.2, -0.292); ctx.lineTo(sx * 0.2, -0.275); ctx.moveTo(sx * 0.1, -0.298); ctx.lineTo(sx * 0.1, -0.282); } }, 0.8);
  for (const sx of [-1, 1]) eye(ctx, c, sx * 0.288, -0.285, 0.028);
}

function squidArt(ctx, c) {
  const mantle = sym([[0, -0.4, 1], [0.045, -0.33], [0.08, -0.22], [0.1, -0.1], [0.1, 0.0], [0.0, 0.07, 1]]);
  const fin = sym([[0, -0.415, 1], [0.12, -0.335, 1], [0.2, -0.22, 1], [0.11, -0.19], [0.0, -0.15, 1]]);
  solid(ctx, () => {
    spline(ctx, mantle); spline(ctx, fin);
    ctx.moveTo(0.115, 0.055); ctx.ellipse(0, 0.055, 0.115, 0.065, 0, 0, TAU);
    // eight arms fanned into a bundle
    for (let i = 0; i < 8; i++) {
      const u = (i - 3.5) / 3.5, w = i % 2 ? 1 : -1;
      ribbon(ctx, [[u * 0.07, 0.09], [u * 0.1 + w * 0.012, 0.17], [u * 0.125 + w * 0.02, 0.24 + (1 - Math.abs(u)) * 0.07]], 0.04, 0.012);
    }
    // two long feeding tentacles
    for (const sx of [-1, 1]) ribbon(ctx, [[sx * 0.03, 0.1], [sx * 0.07, 0.2], [sx * 0.1, 0.3], [sx * 0.125, 0.37]], 0.03, 0.02);
  }, c.fg, c.hi, O);
  for (const sx of [-1, 1]) {
    ctx.beginPath(); ctx.ellipse(sx * 0.14, 0.4, 0.03, 0.05, -sx * 0.3, 0, TAU);
    paint(ctx, c.fg, c.hi, O);
  }
  // fin midrib and mantle speckles
  line(ctx, c.bg, 0.012, () => { for (const sx of [-1, 1]) { ctx.moveTo(sx * 0.02, -0.36); ctx.lineTo(sx * 0.15, -0.235); } }, 0.8);
  line(ctx, c.hi, 0.012, () => { ctx.moveTo(0, -0.33); ctx.lineTo(0, -0.17); }, 0.5);
  for (const [x, y] of [[-0.04, -0.12], [0.04, -0.07], [-0.035, -0.02], [0.045, -0.17], [-0.04, -0.2]]) disc(ctx, x, y, 0.01, c.hi);
  // head with big eyes
  for (const sx of [-1, 1]) eye(ctx, c, sx * 0.1, 0.05, 0.04);
  line(ctx, c.bg, 0.012, () => { ctx.moveTo(-0.05, 0.085); ctx.lineTo(0.05, 0.085); }, 0.6);
}

function humpbackArt(ctx, c) {
  const sw = swimmer(
    (s) => [-0.4 + 0.84 * s, -0.11 * Math.pow(1 - s, 2.2) + 0.015 * s],
    [[0, 0.02], [0.12, 0.035], [0.28, 0.07], [0.45, 0.105], [0.62, 0.125], [0.78, 0.125], [0.9, 0.1], [0.97, 0.05], [1, 0]],
    [[0, 0.02], [0.12, 0.032], [0.28, 0.075], [0.45, 0.115], [0.62, 0.14], [0.78, 0.15], [0.9, 0.125], [0.97, 0.065], [1, 0]]);
  const root = sw.edge(0.74, -0.95);
  solid(ctx, () => {
    spline(ctx, sw.outline);
    spline(ctx, sw.flukes(1.05));
    spline(ctx, sw.fin(0.5, 0.36, 0.055));
    ribbon(ctx, [[root[0] + 0.02, root[1] - 0.03], [root[0] - 0.02, root[1] + 0.09], [root[0] - 0.09, root[1] + 0.19], [root[0] - 0.17, root[1] + 0.27]], 0.075, 0.022);
  }, c.fg, c.hi, O);
  clipped(ctx, () => spline(ctx, sw.outline), () => {
    ctx.beginPath(); poly(ctx, sw.band(0.28, 1.0, -0.3, -1.4));
    ctx.fillStyle = c.hi; ctx.fill();
    line(ctx, c.bg, 0.008, () => {
      for (let i = 0; i < 8; i++) {
        const s = 0.52 + i * 0.055, a = sw.edge(s, -0.38), b = sw.edge(s + 0.01, -0.98);
        ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
      }
    }, 0.75);
  });
  // jaw line, eye, snout tubercles
  line(ctx, c.bg, 0.011, () => {
    const p0 = sw.at(0.995, -0.012); ctx.moveTo(p0[0], p0[1]);
    for (let s = 0.97; s >= 0.76; s -= 0.03) { const p = sw.at(s, -0.03); ctx.lineTo(p[0], p[1]); }
  }, 0.9);
  const e = sw.at(0.88, -0.005); disc(ctx, e[0], e[1], 0.0135, c.bg);
  for (const s of [0.95, 0.915, 0.88]) { const p = sw.at(s, sw.top(s) - 0.012); disc(ctx, p[0], p[1], 0.008, c.bg); }
}

function sailfishArt(ctx, c) {
  const body = [
    [0.47, -0.02, 1], [0.33, -0.032], [0.27, -0.065], [0.2, -0.088, 1], [0.15, -0.2], [0.04, -0.31], [-0.08, -0.305, 1], [-0.15, -0.2],
    [-0.23, -0.095, 1], [-0.3, -0.055], [-0.36, -0.025], [-0.48, -0.17, 1], [-0.415, 0.0, 1], [-0.48, 0.17, 1], [-0.355, 0.035],
    [-0.28, 0.055], [-0.14, 0.095], [0.0, 0.105], [0.14, 0.09], [0.25, 0.055], [0.31, 0.0]];
  solid(ctx, () => {
    spline(ctx, body);
    ribbon(ctx, [[0.07, 0.085], [0.02, 0.17], [-0.05, 0.25]], 0.028, 0.012);
  }, c.fg, c.hi, O);
  clipped(ctx, () => spline(ctx, body), () => {
    // sail rays
    line(ctx, c.bg, 0.008, () => {
      for (let i = 0; i < 7; i++) {
        const bx = 0.16 - i * 0.045;
        ctx.moveTo(bx, -0.09);
        ctx.lineTo(bx + (0.05 - i * 0.05) - 0.02, -0.29 + Math.abs(i - 2) * 0.02);
      }
    }, 0.7);
    // pale belly + flank bars
    ctx.beginPath();
    spline(ctx, [[0.45, 0.04], [0.3, 0.02], [0.1, 0.045], [-0.1, 0.04], [-0.3, 0.025], [-0.3, 0.2], [0.1, 0.2], [0.4, 0.15]]);
    ctx.fillStyle = c.hi; ctx.globalAlpha = 0.9; ctx.fill(); ctx.globalAlpha = 1;
    line(ctx, c.bg, 0.01, () => { for (let i = 0; i < 6; i++) { const x = 0.12 - i * 0.07; ctx.moveTo(x, -0.075); ctx.lineTo(x - 0.012, 0.025); } }, 0.8);
  });
  eye(ctx, c, 0.255, -0.03, 0.022);
  line(ctx, c.bg, 0.01, () => { ctx.moveTo(0.2, -0.06); ctx.quadraticCurveTo(0.18, -0.01, 0.205, 0.05); }, 0.9);
}

function hawksbillArt(ctx, c) {
  const shell = sym([[0, -0.15], [0.07, -0.152], [0.14, -0.115], [0.19, -0.04], [0.2, 0.06], [0.165, 0.17], [0.09, 0.265, 1], [0.04, 0.295], [0.0, 0.325, 1]]);
  solid(ctx, () => {
    for (const sx of [-1, 1]) {
      ribbon(ctx, [[sx * 0.15, -0.09], [sx * 0.29, -0.17], [sx * 0.43, -0.12]], 0.125, 0.03);
      ribbon(ctx, [[sx * 0.12, 0.2], [sx * 0.2, 0.27], [sx * 0.28, 0.33]], 0.08, 0.025);
    }
    ctx.moveTo(0.06, -0.24); ctx.ellipse(0, -0.235, 0.06, 0.075, 0, 0, TAU);
    poly(ctx, [[-0.03, -0.29], [0, -0.335], [0.03, -0.29]]);
  }, c.fg, c.hi, O);
  solid(ctx, () => spline(ctx, shell), c.fg, c.hi, O + 0.004);
  clipped(ctx, () => spline(ctx, shell), () => {
    ctx.beginPath(); spline(ctx, shell);
    ctx.strokeStyle = c.bg; ctx.lineWidth = 0.05; ctx.globalAlpha = 0.6; ctx.stroke(); ctx.globalAlpha = 1;
  });
  const sc = [[0, -0.11, 0.065, 0.055], [0, -0.03, 0.075, 0.06], [0, 0.065, 0.075, 0.075], [0, 0.17, 0.06, 0.075]];
  line(ctx, c.bg, 0.012, () => {
    for (const [x, y, hw, hh] of sc) {
      poly(ctx, [[x - hw, y], [x - hw * 0.55, y - hh], [x + hw * 0.55, y - hh], [x + hw, y], [x + hw * 0.55, y + hh], [x - hw * 0.55, y + hh]]);
    }
    for (const sx of [-1, 1]) {
      ctx.moveTo(sx * 0.075, -0.03); ctx.lineTo(sx * 0.16, -0.05);
      ctx.moveTo(sx * 0.075, 0.065); ctx.lineTo(sx * 0.19, 0.06);
      ctx.moveTo(sx * 0.07, 0.17); ctx.lineTo(sx * 0.15, 0.17);
    }
  }, 0.85);
  for (const sx of [-1, 1]) eye(ctx, c, sx * 0.04, -0.255, 0.014);
}

function spermwhaleArt(ctx, c) {
  const body = [
    [0.45, -0.02], [0.44, -0.1], [0.4, -0.16], [0.3, -0.19], [0.18, -0.195], [0.05, -0.175], [-0.06, -0.14], [-0.13, -0.125],
    [-0.16, -0.15, 1], [-0.2, -0.11], [-0.225, -0.125, 1], [-0.25, -0.09], [-0.275, -0.105, 1], [-0.295, -0.06], [-0.35, -0.035],
    [-0.47, -0.155, 1], [-0.415, 0.0, 1], [-0.47, 0.155, 1], [-0.35, 0.045], [-0.26, 0.1], [-0.15, 0.16], [0.0, 0.2], [0.14, 0.21],
    [0.26, 0.185], [0.35, 0.145], [0.39, 0.13, 1], [0.44, 0.07]];
  solid(ctx, () => {
    spline(ctx, body);
    ribbon(ctx, [[0.12, 0.17], [0.11, 0.23], [0.06, 0.28]], 0.065, 0.022);
  }, c.fg, c.hi, O);
  clipped(ctx, () => spline(ctx, body), () => {
    // pale lower jaw
    ctx.beginPath();
    spline(ctx, [[0.5, 0.07], [0.34, 0.095], [0.18, 0.11], [0.0, 0.14], [-0.15, 0.115], [-0.15, 0.35], [0.5, 0.35]]);
    ctx.fillStyle = c.hi; ctx.globalAlpha = 0.92; ctx.fill(); ctx.globalAlpha = 1;
    // skin wrinkles
    line(ctx, c.bg, 0.009, () => {
      for (let i = 0; i < 7; i++) {
        const x = 0.04 - i * 0.045;
        ctx.moveTo(x, -0.09 + (i % 2) * 0.012); ctx.quadraticCurveTo(x - 0.02, -0.035, x + 0.005, 0.03);
      }
    }, 0.65);
  });
  line(ctx, c.bg, 0.012, () => { ctx.moveTo(0.435, 0.075); ctx.quadraticCurveTo(0.3, 0.095, 0.16, 0.11); }, 0.9);
  disc(ctx, 0.255, 0.05, 0.0145, c.bg);
  line(ctx, c.bg, 0.012, () => { ctx.moveTo(0.4, -0.155); ctx.lineTo(0.425, -0.12); }, 0.9);
  line(ctx, c.bg, 0.008, () => { ctx.moveTo(-0.38, 0.0); ctx.lineTo(-0.43, 0.0); }, 0.7);
}

function dolphinArt(ctx, c) {
  const sw = swimmer(
    (s) => [-0.4 + 0.82 * s, 0.02 + 0.03 * (1 - 2 * s) - 0.11 * Math.sin(Math.PI * s)],
    [[0, 0.017], [0.1, 0.032], [0.25, 0.068], [0.42, 0.105], [0.58, 0.125], [0.72, 0.118], [0.83, 0.102], [0.9, 0.064], [0.95, 0.036], [1, 0]],
    [[0, 0.017], [0.1, 0.03], [0.25, 0.062], [0.42, 0.1], [0.58, 0.118], [0.72, 0.11], [0.83, 0.08], [0.9, 0.04], [0.95, 0.024], [1, 0]]);
  const root = sw.edge(0.7, -0.9);
  solid(ctx, () => {
    spline(ctx, sw.outline);
    spline(ctx, sw.flukes(1.0));
    spline(ctx, sw.fin(0.6, 0.42, 0.1));
    ribbon(ctx, [[root[0] + 0.02, root[1] - 0.02], [root[0] - 0.03, root[1] + 0.06], [root[0] - 0.1, root[1] + 0.12]], 0.07, 0.018);
  }, c.fg, c.hi, O);
  clipped(ctx, () => spline(ctx, sw.outline), () => {
    ctx.beginPath(); poly(ctx, sw.band(0.15, 1.0, -0.2, -1.5));
    ctx.fillStyle = c.hi; ctx.globalAlpha = 0.92; ctx.fill(); ctx.globalAlpha = 1;
  });
  const e = sw.at(0.85, 0.0); disc(ctx, e[0], e[1], 0.0125, c.bg);
  line(ctx, c.bg, 0.01, () => { const p0 = sw.at(0.995, -0.004); ctx.moveTo(p0[0], p0[1]); for (let s = 0.96; s >= 0.84; s -= 0.04) { const p = sw.at(s, -0.01); ctx.lineTo(p[0], p[1]); } }, 0.9);
}

function tigerArt(ctx, c) {
  const body = [
    [0.46, 0.02], [0.445, -0.04], [0.37, -0.075], [0.27, -0.11], [0.17, -0.14], [0.085, -0.15, 1], [0.035, -0.215], [-0.025, -0.275, 1], [-0.05, -0.19],
    [-0.095, -0.135, 1], [-0.19, -0.11], [-0.225, -0.11, 1], [-0.25, -0.145, 1], [-0.285, -0.095], [-0.34, -0.05], [-0.4, -0.035],
    [-0.48, -0.19, 1], [-0.4, -0.005, 1], [-0.45, 0.075, 1], [-0.34, 0.03], [-0.27, 0.08], [-0.22, 0.115, 1], [-0.18, 0.095],
    [-0.1, 0.13], [-0.02, 0.155], [0.1, 0.165], [0.2, 0.145], [0.3, 0.105], [0.39, 0.065]];
  solid(ctx, () => {
    spline(ctx, body);
    ribbon(ctx, [[0.13, 0.12], [0.05, 0.2], [-0.02, 0.26]], 0.11, 0.02);
    ribbon(ctx, [[-0.02, 0.11], [-0.08, 0.16], [-0.13, 0.19]], 0.04, 0.012);
  }, c.fg, c.hi, O);
  clipped(ctx, () => spline(ctx, body), () => {
    ctx.beginPath();
    spline(ctx, [[0.5, 0.045], [0.3, 0.04], [0.1, 0.055], [-0.1, 0.065], [-0.3, 0.045], [-0.3, 0.22], [0.5, 0.22]]);
    ctx.fillStyle = c.hi; ctx.globalAlpha = 0.92; ctx.fill(); ctx.globalAlpha = 1;
    // tiger bars
    ctx.fillStyle = c.bg;
    for (let i = 0; i < 5; i++) {
      const x = 0.21 - i * 0.1, h = 0.075 + (i % 2) * 0.02;
      ctx.beginPath();
      ctx.moveTo(x - 0.02, -0.18);
      ctx.quadraticCurveTo(x - 0.035, -0.09 + h * 0.2, x - 0.012, -0.02 + (i % 2) * 0.015);
      ctx.quadraticCurveTo(x + 0.008, -0.07, x + 0.026, -0.18);
      ctx.closePath(); ctx.fill();
    }
  });
  line(ctx, c.bg, 0.011, () => { ctx.moveTo(0.41, 0.045); ctx.quadraticCurveTo(0.35, 0.062, 0.29, 0.045); }, 0.9);
  disc(ctx, 0.325, -0.015, 0.0135, c.bg);
  for (let i = 0; i < 3; i++) line(ctx, c.bg, 0.009, () => { ctx.moveTo(0.28 - i * 0.02, -0.04); ctx.lineTo(0.27 - i * 0.02, 0.02); }, 0.8);
}

function anglerArt(ctx, c) {
  const body = [
    [0.31, -0.07, 1], [0.25, -0.15], [0.12, -0.2], [-0.03, -0.205], [-0.16, -0.14], [-0.22, -0.02], [-0.19, 0.11], [-0.08, 0.185],
    [0.08, 0.2], [0.22, 0.17], [0.33, 0.1, 1], [0.34, 0.055, 1], [0.2, 0.07], [0.09, 0.02, 1], [0.2, -0.02]];
  const tail = [[-0.2, 0.01], [-0.33, -0.085, 1], [-0.37, 0.01], [-0.33, 0.105, 1]];
  solid(ctx, () => {
    spline(ctx, body);
    spline(ctx, tail);
    ribbon(ctx, [[0.0, 0.17], [-0.04, 0.24], [-0.1, 0.27]], 0.06, 0.012);
    ribbon(ctx, [[-0.06, -0.19], [-0.08, -0.27], [-0.16, -0.3]], 0.07, 0.015);
  }, c.fg, c.hi, O);
  // lure rod and bulb
  inked(ctx, () => { ctx.moveTo(0.1, -0.195); ctx.bezierCurveTo(0.1, -0.31, 0.2, -0.32, 0.26, -0.285); ctx.lineTo(0.27, -0.245); }, 0.018, c.fg, c.hi, 0.008);
  ctx.save(); ctx.globalAlpha = 0.35; disc(ctx, 0.27, -0.22, 0.065, c.hi); ctx.restore();
  disc(ctx, 0.27, -0.22, 0.036, c.hi, c.bg, 0.012);
  disc(ctx, 0.26, -0.231, 0.01, c.fg);
  // mouth interior and fangs
  ctx.beginPath(); poly(ctx, [[0.33, -0.065], [0.34, 0.06], [0.09, 0.025], [0.2, -0.02]]);
  ctx.fillStyle = c.bg; ctx.fill();
  ctx.fillStyle = c.hi;
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    const x = 0.3 - t * 0.17, y = -0.058 + t * 0.07;
    ctx.beginPath(); poly(ctx, [[x + 0.022, y - 0.004], [x - 0.012, y - 0.004], [x + 0.0, y + 0.05 - t * 0.02]]); ctx.fill();
  }
  for (let i = 0; i < 4; i++) {
    const t = i / 3;
    const x = 0.325 - t * 0.19, y = 0.065 - t * 0.04;
    ctx.beginPath(); poly(ctx, [[x + 0.018, y + 0.004], [x - 0.012, y + 0.004], [x + 0.004, y - 0.045 + t * 0.01]]); ctx.fill();
  }
  eye(ctx, c, 0.17, -0.1, 0.03);
  line(ctx, c.bg, 0.01, () => { ctx.moveTo(-0.05, 0.0); ctx.lineTo(-0.15, 0.0); ctx.moveTo(-0.04, 0.05); ctx.lineTo(-0.14, 0.06); }, 0.6);
}

function moonjellyArt(ctx, c) {
  const bell = sym([[0, -0.29], [0.13, -0.275], [0.23, -0.19], [0.275, -0.08], [0.285, 0.0, 1], [0.2, 0.03], [0.1, 0.04], [0.0, 0.035, 1]]);
  // oral arms and fringe tentacles
  const arms = () => {
    for (const sx of [-1, 1]) {
      ribbon(ctx, [[sx * 0.05, 0.03], [sx * 0.09, 0.12], [sx * 0.05, 0.2], [sx * 0.085, 0.3]], 0.06, 0.02);
      ribbon(ctx, [[sx * 0.15, 0.025], [sx * 0.19, 0.1], [sx * 0.16, 0.17]], 0.035, 0.012);
    }
  };
  solid(ctx, () => {
    arms();
    for (let i = -3; i <= 3; i++) {
      const x = i * 0.062;
      ribbon(ctx, [[x, 0.04], [x + 0.01 * (i % 2 ? 1 : -1), 0.09], [x, 0.135]], 0.016, 0.006);
    }
    spline(ctx, bell);
  }, c.fg, c.hi, O);
  clipped(ctx, () => spline(ctx, bell), () => {
    // translucent inner dome
    ctx.beginPath(); spline(ctx, [[0, -0.255], [0.12, -0.24], [0.21, -0.17], [0.25, -0.07], [0.24, 0.0], [0, 0.0], [-0.24, 0.0], [-0.25, -0.07], [-0.21, -0.17], [-0.12, -0.24]]);
    ctx.globalAlpha = 0.38; ctx.fillStyle = c.bg; ctx.fill(); ctx.globalAlpha = 1;
  });
  // rim
  line(ctx, c.hi, 0.016, () => { ctx.moveTo(-0.285, 0.0); ctx.quadraticCurveTo(0, 0.07, 0.285, 0.0); }, 0.9);
  // the four gonad rings: open horseshoes in a clover, opening towards the middle
  for (const [x, y] of [[-0.09, -0.115], [0.09, -0.115], [0, -0.195], [0, -0.04]]) {
    const ca = Math.atan2(-0.115 - y, 0 - x);
    ctx.beginPath(); ctx.ellipse(x, y, 0.055, 0.045, 0, 0, TAU);
    ctx.fillStyle = c.bg; ctx.globalAlpha = 0.55; ctx.fill(); ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.ellipse(x, y, 0.055, 0.045, 0, ca + 0.75, ca + TAU - 0.75);
    ctx.strokeStyle = c.hi; ctx.lineWidth = 0.026; ctx.stroke();
  }
  line(ctx, c.hi, 0.012, () => { ctx.moveTo(-0.2, -0.2); ctx.quadraticCurveTo(-0.15, -0.255, -0.08, -0.27); }, 0.9);
}

// ---------------------------------------------------------------- festive (seasonal pearl shop, 1 Dec - 6 Jan)

/** Outlines every build() separately, then fills them all: overlapping pieces read as one shape even when their windings differ. */
function fuse(ctx, builds, fill, line, o = 0.014) {
  if (line) for (const b of builds) { ctx.beginPath(); b(); ctx.strokeStyle = line; ctx.lineWidth = o * 2; ctx.stroke(); }
  for (const b of builds) { ctx.beginPath(); b(); ctx.fillStyle = fill; ctx.fill(); }
}

/** A gift bow centred on (x, y): two loops, a knot and two notched tails. */
function bow(ctx, c, x, y, k, fill, fold) {
  ctx.save();
  ctx.translate(x, y); ctx.scale(k, k);
  for (const sx of [-1, 1]) solid(ctx, () => poly(ctx, [[0, 0], [sx * 0.08, 0], [sx * 0.19, 0.2], [sx * 0.13, 0.18], [sx * 0.1, 0.24], [sx * 0.02, 0.08]]), fill, c.bg, 0.014);
  for (const sx of [-1, 1]) {
    const loop = [[sx * 0.01, 0, 1], [sx * 0.09, -0.11], [sx * 0.2, -0.17], [sx * 0.28, -0.1], [sx * 0.25, 0.03], [sx * 0.12, 0.05]];
    solid(ctx, () => spline(ctx, loop), fill, c.bg, 0.014);
    line(ctx, fold, 0.012, () => { ctx.moveTo(sx * 0.07, -0.035); ctx.quadraticCurveTo(sx * 0.14, -0.1, sx * 0.21, -0.075); }, 0.85);
  }
  disc(ctx, 0, 0, 0.05, fill, c.bg, 0.024);
  disc(ctx, -0.012, -0.012, 0.014, fold);
  ctx.restore();
}

/** Snowflake whose six arms are branching coral with a polyp on every tip. */
function drawCoralFlake(ctx, S, c) {
  unit(ctx, S, () => {
    const stem = [[0.05, 0.4, 0.078, 0.044], [0.2, 0.34, 0.058, 0.03]];   // [from, to along the arm, width at the root, width at the tip]
    const branch = [[0.185, 0.16, 0.06], [0.295, 0.1, 0.05]];             // [root on the stem, length, width at the root]
    const tips = [];
    for (let i = 0; i < 6; i++) {
      ctx.save();
      ctx.rotate((i * TAU) / 6);
      const arm = [() => ribbon(ctx, [[0, -stem[0][0]], [0, -stem[0][1]]], stem[0][2], stem[0][3])];
      tips.push([Math.sin((i * TAU) / 6) * 0.415, -Math.cos((i * TAU) / 6) * 0.415]);
      for (const [r, L, w] of branch) for (const sx of [-1, 1]) {
        const ex = sx * L * 0.866, ey = -r - L * 0.5;
        arm.push(() => ribbon(ctx, [[0, -r], [ex, ey]], w, w * 0.55));
        const a = (i * TAU) / 6;
        tips.push([ex * Math.cos(a) - ey * Math.sin(a), ex * Math.sin(a) + ey * Math.cos(a)]);
      }
      fuse(ctx, arm, c.fg, c.bg, 0.015);
      line(ctx, c.hi, 0.011, () => { ctx.moveTo(-0.012, -0.1); ctx.lineTo(-0.008, -0.34); }, 0.7);
      ctx.restore();
    }
    for (const [x, y] of tips) disc(ctx, x, y, 0.027, c.hi, c.bg, 0.014);
    disc(ctx, 0, 0, 0.095, c.fg, c.bg, 0.03);
    disc(ctx, 0, 0, 0.05, c.hi, c.bg, 0.014);
    disc(ctx, 0, 0, 0.018, c.fg);
  });
}

/** A pale starfish in a Santa hat. */
function drawSantaStar(ctx, S, c) {
  unit(ctx, S, () => {
    const cx = 0, cy = 0.1, pts = [];
    for (let k = 0; k < 5; k++) {
      const a0 = -Math.PI / 2 + (k * TAU) / 5;
      for (const [da, r] of [[-0.12, 0.31], [0, 0.4], [0.12, 0.31], [Math.PI / 5, 0.14]]) pts.push([cx + Math.cos(a0 + da) * r, cy + Math.sin(a0 + da) * r]);
    }
    solid(ctx, () => spline(ctx, pts), c.hi, c.bg, 0.018);
    // tube-foot dots along each arm
    for (let k = 0; k < 5; k++) {
      const a = -Math.PI / 2 + (k * TAU) / 5;
      for (let j = 0; j < 4; j++) {
        const r = 0.15 + j * 0.065, rad = 0.018 - j * 0.002;
        disc(ctx, cx + Math.cos(a) * r, cy + Math.sin(a) * r, rad, c.fg);
      }
    }
    // face
    for (const sx of [-1, 1]) { disc(ctx, cx + sx * 0.06, cy + 0.01, 0.022, c.bg); disc(ctx, cx + sx * 0.06 - 0.007, cy + 0.003, 0.007, c.hi); }
    line(ctx, c.bg, 0.014, () => { ctx.arc(cx, cy + 0.025, 0.05, 0.25, Math.PI - 0.25); });
    // the Santa hat on the top arm: cone that flops over to the right, white brim and bobble
    ctx.save();
    ctx.translate(0.0, -0.205);
    ctx.rotate(0.2);
    solid(ctx, () => spline(ctx, [[-0.125, 0, 1], [-0.115, -0.13], [-0.03, -0.25], [0.1, -0.29], [0.215, -0.2], [0.245, -0.1, 1], [0.15, -0.14], [0.125, -0.06], [0.125, 0, 1]]), c.fg, c.bg, 0.018);
    line(ctx, c.hi, 0.012, () => { ctx.moveTo(-0.07, -0.14); ctx.quadraticCurveTo(-0.01, -0.22, 0.09, -0.25); }, 0.8);
    ctx.beginPath(); ctx.roundRect(-0.15, -0.04, 0.3, 0.08, 0.04); paint(ctx, c.hi, c.bg, 0.014);
    disc(ctx, 0.245, -0.075, 0.05, c.hi, c.bg, 0.014);
    ctx.restore();
  });
}

/** A ring of overlapping, gently rippling kelp blades with bubble baubles and a bow. */
function drawKelpWreath(ctx, S, c) {
  unit(ctx, S, () => {
    const R = 0.295, cy = -0.035, N = 9, span = 1.5, M = 26;
    for (let i = 0; i < N; i++) {
      const a0 = (i * TAU) / N - 1.2, off = i % 2 ? 0.026 : -0.026, up = [], dn = [], mid = [];
      for (let j = 0; j <= M; j++) {
        const s = j / M, a = a0 + span * s, r = R + off + 0.012 * Math.sin(s * TAU * 1.5 + i);
        const hw = 0.062 * Math.pow(Math.sin(Math.PI * Math.min(1, s * 0.92 + 0.04)), 0.6) + 0.005 * Math.sin(s * TAU * 3 + i * 2);
        const ca = Math.cos(a), sa = Math.sin(a);
        up.push([ca * (r + hw), cy + sa * (r + hw)]); dn.push([ca * (r - hw), cy + sa * (r - hw)]); mid.push([ca * r, cy + sa * r]);
      }
      solid(ctx, () => poly(ctx, [...up, ...dn.reverse()]), c.fg, c.bg, 0.014);
      line(ctx, c.hi, 0.009, () => { mid.slice(3, M - 2).forEach((p, j) => (j ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); }, 0.65);
    }
    // bubble baubles
    for (const [deg, r] of [[160, 0.052], [205, 0.06], [262, 0.05], [325, 0.062], [20, 0.054]]) {
      const a = (deg * Math.PI) / 180, x = Math.cos(a) * R, y = cy + Math.sin(a) * R;
      disc(ctx, x, y, r, c.hi, c.bg, 0.024);
      disc(ctx, x, y, r * 0.76, null, c.fg, 0.013);
      disc(ctx, x - r * 0.36, y - r * 0.36, r * 0.2, c.fg);
    }
    bow(ctx, c, 0, cy + R + 0.02, 0.85, c.hi, c.fg);
  });
}

/** Spiky holly leaves with pearls for berries. */
function drawPearlHolly(ctx, S, c) {
  unit(ctx, S, () => {
    ctx.translate(0, 0.09);
    // outline of a leaf lying along +x: a pointed lens with four forward-leaning spikes per side
    const leaf = (L, W) => {
      const top = [[0, 0]];
      for (let i = 0; i < 3; i++) {
        const x = L * (0.14 + i * 0.26), env = Math.pow(Math.sin(Math.PI * Math.min(0.97, (x + L * 0.08) / L)), 0.75);
        top.push([x, -W * env * 0.55], [x + L * 0.15, -W * env]);
      }
      top.push([L, 0]);
      const bot = top.slice(1, -1).reverse().map(([x, y]) => [x, -y]);
      return [...top, ...bot];
    };
    const place = (x, y, deg, L, W) => {
      ctx.save();
      ctx.translate(x, y); ctx.rotate((deg * Math.PI) / 180);
      solid(ctx, () => poly(ctx, leaf(L, W)), c.fg, c.bg, 0.016);
      line(ctx, c.hi, 0.012, () => { ctx.moveTo(L * 0.05, 0); ctx.lineTo(L * 0.88, 0); }, 0.85);
      ctx.restore();
    };
    place(-0.02, -0.1, 155, 0.5, 0.17);
    place(0.02, -0.1, 25, 0.5, 0.17);
    place(0, -0.13, -90, 0.34, 0.13);
    for (const [x, y, r] of [[-0.07, -0.06, 0.095], [0.08, -0.07, 0.09], [0.0, 0.04, 0.09]]) {
      disc(ctx, x, y, r, c.hi, c.bg, 0.024);
      line(ctx, c.fg, 0.016, () => { ctx.arc(x, y, r * 0.64, 0.2, 1.5); }, 0.8);
      disc(ctx, x - r * 0.38, y - r * 0.38, r * 0.17, c.fg);
    }
  });
}

/** A candy cane lying along the hull. */
function drawCandyCane(ctx, S, c) {
  unit(ctx, S, () => {
    const w = 0.15, y0 = 0.14, x0 = -0.4, xe = 0.2, R = 0.14, pts = [];
    pts.push([x0, y0], [(x0 + xe) / 2, y0]);
    for (let j = 0; j <= 8; j++) { const th = Math.PI / 2 - (j * (Math.PI + 0.55)) / 8; pts.push([xe + Math.cos(th) * R, y0 - R + Math.sin(th) * R]); }
    const cane = () => ribbon(ctx, pts, w, w), end0 = [x0, y0], endN = pts[pts.length - 1];
    const pieces = [cane, () => ctx.arc(end0[0], end0[1], w / 2, 0, TAU), () => ctx.arc(endN[0], endN[1], w / 2, 0, TAU)];
    fuse(ctx, pieces, c.hi, c.bg, 0.018);
    for (const p of pieces) {
      clipped(ctx, p, () => {
        ctx.fillStyle = c.fg;
        for (let k = -6; k <= 6; k++) {
          const x = k * 0.17 + 0.05;
          ctx.beginPath(); poly(ctx, [[x - 0.24, 0.35], [x - 0.24 + 0.085, 0.35], [x + 0.24 + 0.085, -0.35], [x + 0.24, -0.35]]); ctx.fill();
        }
      });
    }
    line(ctx, c.bg, 0.01, () => { ctx.moveTo(x0 + 0.03, y0 + 0.045); ctx.lineTo(xe + 0.02, y0 + 0.045); }, 0.35);
  });
}

/** A string of glowing anglerfish lures hanging in swags. */
function drawLureLights(ctx, S, c) {
  unit(ctx, S, () => {
    ctx.translate(0, 0.04);
    const y0 = -0.25, cy = 0.04, swag = (x0, x1) => (t) => [x0 + (x1 - x0) * t, (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * cy + t * t * y0];
    const wire = () => { ctx.moveTo(-0.47, y0); ctx.quadraticCurveTo(-0.235, cy, 0, y0); ctx.quadraticCurveTo(0.235, cy, 0.47, y0); };
    inked(ctx, wire, 0.02, c.fg, c.bg, 0.012);
    const bulbs = [];
    for (const [x0, x1] of [[-0.47, 0], [0, 0.47]]) for (const t of [0.17, 0.5, 0.83]) bulbs.push(swag(x0, x1)(t));
    bulbs.forEach(([x, y], i) => {
      const bx = x + 0.05, by = y + 0.18, lit = i % 2 === 0;
      ctx.save(); ctx.globalAlpha = 0.3; disc(ctx, bx, by, 0.115, c.hi); ctx.restore();
      inked(ctx, () => { ctx.moveTo(x, y); ctx.bezierCurveTo(x - 0.005, y + 0.1, x + 0.06, y + 0.07, bx, by - 0.06); }, 0.018, c.fg, c.bg, 0.01);
      ctx.beginPath(); ctx.ellipse(bx, by, 0.058, 0.068, 0, 0, TAU);
      paint(ctx, lit ? c.hi : c.fg, c.bg, 0.02);
      line(ctx, lit ? c.fg : c.hi, 0.014, () => { ctx.arc(bx, by, 0.038, Math.PI * 1.1, Math.PI * 1.45); }, 0.9);
      solid(ctx, () => ctx.rect(bx - 0.02, by - 0.087, 0.04, 0.03), c.bg, c.hi, 0.01);
    });
  });
}

/** A sunken present with a bow and a few bubbles escaping. */
function drawSunkenGift(ctx, S, c) {
  unit(ctx, S, () => {
    solid(ctx, () => ctx.roundRect(-0.23, 0.1, 0.46, 0.31, 0.02), c.fg, c.bg, 0.018);
    solid(ctx, () => ctx.roundRect(-0.27, -0.03, 0.54, 0.14, 0.02), c.fg, c.bg, 0.018);
    line(ctx, c.hi, 0.012, () => { ctx.moveTo(-0.22, 0.0); ctx.lineTo(-0.1, 0.0); }, 0.8);
    solid(ctx, () => ctx.rect(-0.05, -0.03, 0.1, 0.44), c.hi, c.bg, 0.012);
    for (const [x, y] of [[-0.14, 0.2], [-0.15, 0.32], [0.14, 0.26]]) disc(ctx, x, y, 0.028, null, c.hi, 0.013);
    bow(ctx, c, 0, -0.03, 1.05, c.hi, c.fg);
    for (const [x, y, r] of [[0.2, -0.22, 0.048], [0.29, -0.33, 0.032], [0.19, -0.42, 0.022]]) {
      disc(ctx, x, y, r, null, c.bg, 0.026);
      disc(ctx, x, y, r, null, c.hi, 0.013);
      disc(ctx, x - r * 0.35, y - r * 0.35, Math.max(0.006, r * 0.17), c.hi);
    }
  });
}

/** A fir built from stacked, scalloped kelp fronds with pearl baubles and a starfish on top. */
function drawSeaTree(ctx, S, c) {
  unit(ctx, S, () => {
    solid(ctx, () => ctx.rect(-0.05, 0.3, 0.1, 0.14), c.hi, c.bg, 0.014);
    // [apex y, hem y, half width], widest tier first so the narrower ones overlap it
    const tiers = [[-0.02, 0.36, 0.4], [-0.14, 0.2, 0.32], [-0.25, 0.04, 0.24], [-0.34, -0.1, 0.16]];
    for (const [yt, yb, w] of tiers) {
      const n = Math.max(3, Math.round(w / 0.07)), hem = (x0, x1) => { for (let j = 0; j < n; j++) { const a = x0 + ((x1 - x0) * j) / n, b = x0 + ((x1 - x0) * (j + 1)) / n; ctx.quadraticCurveTo((a + b) / 2, yb + 0.07, b, yb); } };
      const path = () => { ctx.moveTo(0, yt); ctx.lineTo(-w, yb); hem(-w, w); ctx.closePath(); };
      solid(ctx, path, c.fg, c.bg, 0.016);
      line(ctx, c.hi, 0.01, () => { ctx.moveTo(-w * 0.55, yb - 0.03); ctx.quadraticCurveTo(0, yb + 0.03, w * 0.55, yb - 0.03); }, 0.6);
    }
    for (const [x, y, r] of [[-0.12, 0.31, 0.034], [0.15, 0.24, 0.03], [-0.17, 0.12, 0.03], [0.07, 0.12, 0.034], [0.0, -0.04, 0.03], [-0.07, -0.19, 0.027], [0.1, 0.38, 0.026], [-0.26, 0.36, 0.026]]) {
      disc(ctx, x, y, r, c.hi, c.bg, 0.016);
      disc(ctx, x - r * 0.3, y - r * 0.3, r * 0.2, c.fg);
    }
    solid(ctx, () => starPath(ctx, 0, -0.4, 0.1, 0.045), c.hi, c.bg, 0.014);
  });
}

// ---------------------------------------------------------------- catalogue

export const DECAL_ART = [
  // ---- shapes (pearl shop)
  { id: 'stripe-band', name: 'Racing stripes', group: 'shape', cost: 400, aspect: 2.4, draw: drawStripeBand },
  { id: 'checker', name: 'Checker band', group: 'shape', cost: 450, aspect: 2.4, draw: drawChecker },
  { id: 'wave', name: 'Wave band', group: 'shape', cost: 500, aspect: 2.4, draw: drawWave },
  { id: 'star', name: 'Star', group: 'shape', cost: 500, draw: drawStar },
  { id: 'anchor', name: 'Anchor', group: 'shape', cost: 600, draw: drawAnchor },
  { id: 'ship-wheel', name: 'Ship wheel', group: 'shape', cost: 650, draw: drawShipWheel },
  { id: 'bubbles', name: 'Bubbles', group: 'shape', cost: 500, draw: drawBubbles },
  { id: 'lightning', name: 'Lightning', group: 'shape', cost: 700, draw: drawLightning },
  { id: 'chevrons', name: 'Hazard chevrons', group: 'shape', cost: 450, aspect: 2, draw: drawChevrons },
  { id: 'compass', name: 'Compass', group: 'shape', cost: 800, draw: drawCompass },
  { id: 'fish-skeleton', name: 'Fish skeleton', group: 'shape', cost: 750, aspect: 1.8, draw: drawFishSkeleton },
  { id: 'wing', name: 'Wing', group: 'shape', cost: 900, draw: drawWing },
  { id: 'racing-number', name: 'Racing number', group: 'shape', cost: 550, draw: drawRacingNumber },
  { id: 'eyes', name: 'Cartoon eyes', group: 'shape', cost: 600, aspect: 2, draw: drawEyes },

  // ---- festive (pearl shop, only on sale 1 Dec - 6 Jan; bought ones stay usable all year)
  { id: 'coral-flake', name: 'Coral snowflake', group: 'festive', cost: 700, draw: drawCoralFlake },
  { id: 'santa-star', name: 'Santa starfish', group: 'festive', cost: 800, draw: drawSantaStar },
  { id: 'kelp-wreath', name: 'Kelp wreath', group: 'festive', cost: 850, draw: drawKelpWreath },
  { id: 'pearl-holly', name: 'Pearl holly', group: 'festive', cost: 500, draw: drawPearlHolly },
  { id: 'candy-cane', name: 'Candy cane', group: 'festive', cost: 450, aspect: 2.4, draw: drawCandyCane },
  { id: 'lure-lights', name: 'Angler lights', group: 'festive', cost: 600, aspect: 2.4, draw: drawLureLights },
  { id: 'sunken-gift', name: 'Sunken gift', group: 'festive', cost: 550, draw: drawSunkenGift },
  { id: 'sea-tree', name: 'Sea tree', group: 'festive', cost: 900, draw: drawSeaTree },

  // ---- ranks (logbook level)
  { id: 'rank-2', name: 'Rank 2', group: 'rank', level: 2, draw: drawRank2 },
  { id: 'rank-4', name: 'Rank 4', group: 'rank', level: 4, draw: drawRank4 },
  { id: 'rank-6', name: 'Rank 6', group: 'rank', level: 6, draw: drawRank6 },
  { id: 'rank-8', name: 'Rank 8', group: 'rank', level: 8, draw: drawRank8 },
  { id: 'rank-10', name: 'Rank 10', group: 'rank', level: 10, draw: drawRank10 },

  // ---- species trophies (3 stars on the encyclopedia page)
  { id: 'trophy-manta', name: 'Manta ray', group: 'trophy', species: 'manta', draw: trophy(mantaArt, 0.694, 0, 0) },
  { id: 'trophy-orca', name: 'Orca', group: 'trophy', species: 'orca', draw: trophy(orcaArt, 0.736, 0.012, 0.007) },
  { id: 'trophy-hammerhead', name: 'Hammerhead', group: 'trophy', species: 'hammerhead', draw: trophy(hammerheadArt, 0.74, 0, 0.003) },
  { id: 'trophy-giantsquid', name: 'Giant squid', group: 'trophy', species: 'giantsquid', draw: trophy(squidArt, 0.727, 0.007, -0.021, 0.35) },
  { id: 'trophy-humpback', name: 'Humpback whale', group: 'trophy', species: 'humpback', draw: trophy(humpbackArt, 0.651, 0.038, 0.006) },
  { id: 'trophy-sailfish', name: 'Sailfish', group: 'trophy', species: 'sailfish', draw: trophy(sailfishArt, 0.662, 0.013, -0.001) },
  { id: 'trophy-hawksbill', name: 'Hawksbill turtle', group: 'trophy', species: 'hawksbill', draw: trophy(hawksbillArt, 0.72, 0, 0.012) },
  { id: 'trophy-spermwhale', name: 'Sperm whale', group: 'trophy', species: 'spermwhale', draw: trophy(spermwhaleArt, 0.684, 0.015, -0.002) },
  { id: 'trophy-dolphin', name: 'Dolphin', group: 'trophy', species: 'dolphin', draw: trophy(dolphinArt, 0.66, 0.049, 0, -0.2) },
  { id: 'trophy-tiger', name: 'Tiger shark', group: 'trophy', species: 'tiger', draw: trophy(tigerArt, 0.674, 0.006, 0.062) },
  { id: 'trophy-angler', name: 'Anglerfish', group: 'trophy', species: 'angler', draw: trophy(anglerArt, 0.866, 0.005, 0.048) },
  { id: 'trophy-moonjelly', name: 'Moon jelly', group: 'trophy', species: 'moonjelly', draw: trophy(moonjellyArt, 1.036, 0, -0.005) },
];
