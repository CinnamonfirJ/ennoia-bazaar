// Orthographic depth buffer for a polished trefoil tube.
const canvas = document.querySelector("canvas"),
  ctx = canvas.getContext("2d");
const n = 840,
  z = new Float32Array(n * n),
  im = ctx.createImageData(n, n);
const { sin, cos, sqrt, abs, exp } = Math;
for (let i = 0; i < 2300; i++) {
  const t = (i * 2 * Math.PI) / 2300,
    a = 103 * (sin(t) + 2 * sin(2 * t)),
    b = 103 * (cos(t) - 2 * cos(2 * t)),
    c = -112 * sin(3 * t);
  const x = 420 + 0.89 * a - 0.45 * b,
    y = 411 + 0.45 * a + 0.89 * b,
    r = 78 + 9 * sin(3 * t + 0.7);
  for (let j = Math.ceil(y - r); j < y + r; j++) {
    const h = r * r - (j - y) ** 2,
      w = sqrt(h);
    for (let k = Math.ceil(x - w); k < x + w; k++) {
      const p = j * n + k,
        d = 300 + c + sqrt(h - (k - x) ** 2);
      if (d > z[p]) z[p] = d;
    }
  }
}
for (let p = n; p < n * n - n; p++) {
  if (!z[p]) continue;
  let x = (z[p - 1] - z[p + 1]) / 2,
    y = (z[p - n] - z[p + n]) / 2,
    f = 1 / sqrt(1 + x * x + y * y);
  x *= 2 * f * f;
  y *= 2 * f * f;
  const h = 2 * f * f - 1,
    u = 0.54 * x - 0.81 * y + 0.2 * h,
    v = 0.8 * x + 0.53 * y - 0.1 * h;
  const band = (t, w) => exp(-((t / w) ** 2));
  let light =
    0.09 +
    0.24 * (u + 1) +
    0.63 * band(u - 0.64, 0.17) +
    0.43 * band(u + 0.65, 0.11) +
    0.86 * band(v + 0.72, 0.035) +
    0.85 * band(u - 0.22, 0.026) +
    0.47 * band(v - 0.8, 0.16) -
    0.27 * band(u - 0.04, 0.18);
  light *= 0.61 + (0.39 * z[p]) / 490;
  const rim = (1 - f) ** 3;
  im.data.set(
    [
      189 * light + 55 * light ** 3 + 90 * rim,
      226 * light + 27 * light ** 3 + 130 * rim,
      255 * light + 23 + 160 * rim,
      255,
    ],
    p * 4,
  );
}
ctx.putImageData(im, 0, 0);
