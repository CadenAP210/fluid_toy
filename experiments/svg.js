// Just enough SVG to draw line charts for the README.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
export const FONT = 'font-family="Archivo, Helvetica, Arial, sans-serif"';

export function svgDoc(w, h, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<rect width="${w}" height="${h}" fill="#ffffff"/>${body}</svg>\n`;
}

export function text(x, y, s, { size = 12, anchor = 'start', color = '#22303a', weight = 400 } = {}) {
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" ${FONT} font-size="${size}" font-weight="${weight}" ` +
    `text-anchor="${anchor}" fill="${color}">${esc(s)}</text>`;
}

function niceTicks(lo, hi, n = 5) {
  const span = hi - lo || 1;
  const step0 = span / n;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0);
  const ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(10));
  return ticks;
}

/** A line chart panel. series: [{ points: [[x, y]...], color, width, dash, label, band: [[x, lo, hi]...] }] */
export function panel({ x, y, w, h, title, series, xlabel, ylabel, ymin, ymax, xmax, legend = 'left' }) {
  const all = series.flatMap((s) => [...s.points.map((p) => p[1]), ...(s.band || []).flatMap((b) => [b[1], b[2]])]);
  const lo = ymin ?? Math.min(0, ...all);
  const hi = ymax ?? Math.max(...all) * 1.05;
  const xm = xmax ?? Math.max(...series.flatMap((s) => s.points.map((p) => p[0])));
  const L = x + 48;
  const R = x + w - 8;
  const T = y + 26;
  const B = y + h - 36;
  const px = (v) => L + (v / xm) * (R - L);
  const py = (v) => B - ((v - lo) / (hi - lo)) * (B - T);
  let out = text(x + 4, y + 14, title, { size: 14, weight: 700 });
  for (const t of niceTicks(lo, hi)) {
    out += `<line x1="${L}" x2="${R}" y1="${py(t)}" y2="${py(t)}" stroke="#e3e8ea"/>`;
    out += text(L - 6, py(t) + 4, t, { anchor: 'end', color: '#52606a' });
  }
  for (const t of niceTicks(0, xm, 4)) out += text(px(t), B + 16, t, { anchor: 'middle', color: '#52606a' });
  out += text((L + R) / 2, B + 31, xlabel, { anchor: 'middle', color: '#52606a' });
  out += `<text transform="translate(${x + 10},${(T + B) / 2}) rotate(-90)" ${FONT} font-size="12" text-anchor="middle" fill="#52606a">${esc(ylabel)}</text>`;
  const clip = `c${Math.round(x)}_${Math.round(y)}_${Math.round(w)}`;
  out += `<clipPath id="${clip}"><rect x="${L}" y="${T}" width="${R - L}" height="${B - T}"/></clipPath><g clip-path="url(#${clip})">`;
  for (const s of series) {
    if (s.band) {
      const top = s.band.map((b) => `${px(b[0]).toFixed(1)},${py(b[2]).toFixed(1)}`);
      const bot = s.band.slice().reverse().map((b) => `${px(b[0]).toFixed(1)},${py(b[1]).toFixed(1)}`);
      out += `<polygon points="${[...top, ...bot].join(' ')}" fill="${s.color}" opacity="0.15"/>`;
    }
    const d = s.points.map((p, i) => `${i ? 'L' : 'M'}${px(p[0]).toFixed(1)},${py(p[1]).toFixed(1)}`).join('');
    out += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width ?? 2}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`;
  }
  out += '</g>';
  let ly = legend === 'bottom' ? B - 12 - 17 * (series.filter((q) => q.label).length - 1) : T + 4;
  const lx = legend === 'right' || legend === 'bottom' ? R - 200 : L + 8;
  for (const s of series.filter((q) => q.label)) {
    out += `<line x1="${lx}" x2="${lx + 18}" y1="${ly}" y2="${ly}" stroke="${s.color}" stroke-width="${s.width ?? 2}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`;
    out += text(lx + 24, ly + 4, s.label);
    ly += 17;
  }
  return out;
}
