// A local audio-editor fixture, drawn with the same geometry at every zoom.
export const dimensions = { width: 1100, height: 720 };
export const sourceBox = { x: 396, y: 575, width: 308, height: 108 };
export const target = { x: 396, y: 22, width: 308, height: 108 };

export function drawSession(canvas, { playhead = 0.387, playing = false } = {}) {
  const { width, height } = dimensions;
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, dimensions);
  const c = canvas.getContext('2d');
  const text = (value, x, y, px, color = '#f1f3f4', weight = 550, mono = false, align = 'left') => {
    c.fillStyle = color;
    c.font = weight + ' ' + px + 'px ' + (mono ? 'Consolas, monospace' : '"Segoe UI", Arial, sans-serif');
    c.textAlign = align;
    c.fillText(value, x, y);
  };
  const rect = (x, y, w, h, col, r = 0, border = '', sw = 1) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fillStyle = col;
    c.fill();
    if (border) {
      c.strokeStyle = border;
      c.lineWidth = sw;
      c.stroke();
    }
  };
  const line = (points, color, w = 2, fill = false) => {
    c.beginPath();
    c.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
    c.strokeStyle = c.fillStyle = color;
    c.lineWidth = w;
    if (fill) {
      c.closePath();
      c.fill();
    } else c.stroke();
  };
  const spot = (x, y, r, col) => {
    c.fillStyle = col;
    c.beginPath();
    c.arc(x, y, r, 0, 2 * Math.PI);
    c.fill();
  };
  const bright = '#e7ff91',
    muted = '#979daa';
  const bg = c.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, '#24272b');
  bg.addColorStop(0.42, '#181a1e');
  bg.addColorStop(1, '#17191c');
  rect(0, 0, width, height, bg);
  c.lineCap = c.lineJoin = 'round';
  const stem = (x, y, gap, col, width = 4) => line([x, y - gap, x, y + gap], col, width);
  [7, 18, 13, 22, 8].forEach((v, i) => stem(41 + i * 9, 75, v, bright, 5));
  text('Orbit', 99, 86, 36, '#f7f7f8', 680);
  text('01', 207, 85, 22, muted, 500, true);
  text('48 kHz', 821, 84, 23, muted, 500, true);
  rect(929, 48, 127, 54, '#303338', 14, '#45484d');
  text('Export', 992, 83, 22, '#f8f9fa', 600, false, 'center');
  rect(32, 152, 1036, 382, '#101214', 18, '#35383e');
  for (let i = 0; i <= 32; i++) {
    const x = 64 + i * 30.375;
    const major = i % 4 === 0;
    line([x, major ? 207 : 218, x, 495], major ? '#303337' : '#1d2023', 1);
    if (major) text(String(i + 1).padStart(2, '0'), x, 191, 18, '#868c94', 500, true, 'center');
  }
  for (const y of [253, 315, 377, 439, 495]) line([64, y, 1036, y], '#202326', 1);
  let state = 7867;
  function rnd() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  const tip = 64 + 972 * playhead;
  const gain = [
    0.33, 0.53, 0.77, 0.44, 0.93, 0.75, 0.29, 0.45, 0.98, 0.78, 0.45, 0.72, 0.5, 0.33, 0.48, 0.85,
  ];
  for (let i = 0; i <= 385; i++) {
    const t = i / 386,
      k = t * 16,
      a = k % 1;
    const env = (0.16 + 0.84 * Math.exp(-a * 2.6)) * (0.75 + 0.25 * Math.sin(8 * a + Math.cos(k)) ** 2);
    const v = 7 + gain[Math.floor(k)] * env * (53 + 113 * rnd()) * (0.66 + 0.34 * Math.cos(t * 22) ** 2);
    const x = 64 + t * 972;
    const col = x <= tip ? '#e1ff87' : '#94a29e';
    line([x, 352 - v * (0.8 + 0.24 * rnd()), x, 352 + v * (0.68 + 0.42 * rnd())], col, 1.9);
  }
  line([tip, 215, tip, 501], '#f4f7f3', 2.6);
  line([tip - 9, 204, tip + 9, 204, tip + 9, 215, tip, 224, tip - 9, 215], '#fafafa', 1, true);
  const seconds = (playhead * 16).toFixed(2).padStart(5, '0');
  text('00:' + seconds, 51, 628, 33, '#ededf1', 550, true);
  text('00:16.00', 53, 657, 21, muted, 500, true);
  text('120', 968, 635, 34, '#eceef1', 600, true, 'right');
  text('BPM', 983, 636, 22, muted, 500, true);

  function drawTransport({ x, y, width, height }) {
    const cx = x + width / 2,
      cy = y + height / 2;
    rect(x + 7, y + 7, width - 14, height - 14, '#25282c', 45, '#414449', 2);
    for (const dir of [-1, 1]) {
      const p = cx + dir * 94;
      line([p - 10 * dir, cy - 14, p + 9 * dir, cy, p - 10 * dir, cy + 14], '#edefef', 1, true);
      stem(p + 12 * dir, cy, 13, '#edefef', 4);
    }
    spot(cx, cy, 37, bright);
    if (!playing) line([cx - 9, cy - 16, cx + 17, cy, cx - 9, cy + 16], '#111515', 1, true);
    else for (const d of [-7, 7]) stem(cx + d, cy, 12, '#111515', 7);
  }
  drawTransport(sourceBox);
  return canvas;
}
