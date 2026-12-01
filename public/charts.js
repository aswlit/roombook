// ===== Диаграммы на чистом SVG (без внешних библиотек) =====
const CH = {
  primary: "#6d28d9",
  primarySoft: "#b9a3ee",
  grid: "#ece9f5",
  axis: "#6e6a8a",
  text: "#1f1d36",
  surface: "#ffffff",
  // категориальные цвета: всегда в этом порядке, без перемешивания
  cat: ["#257de0", "#f47230", "#00b894", "#f2a600"]
};

function chEsc(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

// «Красивый» шаг сетки
function niceMax(v, ticks) {
  if (v <= 0) return { max: ticks, step: 1 };
  const raw = v / ticks;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || 10 * mag;
  const s = step < 1 && Number.isInteger(v) ? 1 : step;
  return { max: Math.ceil(v / s) * s, step: s };
}
function fmtNum(v) { return Math.round(v * 10) / 10; }

// Прямоугольник со скруглённым концом данных (4px), прижатый к оси
function barPath(x, y, w, h, r, horizontal) {
  if (w <= 0 || h <= 0) return "";
  if (horizontal) {
    r = Math.min(r, h / 2, w);
    return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
  }
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

// Горизонтальные столбцы: items = [{label, value, tip}]
function chartHBar(items, width, opts) {
  opts = opts || {};
  const labelW = 70, right = 46, rowH = 30, barH = 16, top = 8, bottom = 26;
  const h = top + items.length * rowH + bottom;
  const plotW = Math.max(60, width - labelW - right);
  const { max, step } = niceMax(Math.max(...items.map(i => i.value), 0), 4);
  let s = `<svg class="chart-svg" viewBox="0 0 ${width} ${h}" width="${width}" height="${h}" role="img">`;
  for (let v = 0; v <= max + 1e-9; v += step) {
    const x = labelW + (v / max) * plotW;
    s += `<line x1="${x}" x2="${x}" y1="${top}" y2="${h - bottom}" stroke="${CH.grid}"/>`;
    s += `<text x="${x}" y="${h - 8}" text-anchor="middle" class="ax">${fmtNum(v)}</text>`;
  }
  items.forEach((it, i) => {
    const y = top + i * rowH + (rowH - barH) / 2;
    const w = (it.value / max) * plotW;
    s += `<text x="${labelW - 10}" y="${y + barH / 2 + 4}" text-anchor="end" class="lb">${chEsc(it.label)}</text>`;
    s += `<path d="${barPath(labelW, y, w, barH, 4, true)}" fill="${CH.primary}"/>`;
    s += `<text x="${labelW + w + 6}" y="${y + barH / 2 + 4}" class="vl">${fmtNum(it.value)}</text>`;
    // зона наведения больше самого столбца
    s += `<rect x="0" y="${top + i * rowH}" width="${width}" height="${rowH}" fill="transparent" class="hit" data-tip="${chEsc(it.tip)}"/>`;
  });
  s += `<line x1="${labelW}" x2="${labelW}" y1="${top}" y2="${h - bottom}" stroke="${CH.axis}" stroke-opacity=".4"/>`;
  return s + "</svg>";
}

// Вертикальные столбцы: items = [{label, value, tip, soft, mark}]
function chartColumns(items, width, opts) {
  opts = opts || {};
  const left = 34, right = 10, top = 14, bottom = 30, h = opts.height || 230;
  const plotW = Math.max(60, width - left - right), plotH = h - top - bottom;
  const { max, step } = niceMax(Math.max(...items.map(i => i.value), 0), 4);
  const slot = plotW / Math.max(items.length, 1);
  const bw = Math.max(3, Math.min(34, slot - 2)); // минимум 2px зазор между столбцами
  const every = Math.ceil(items.length / Math.max(1, Math.floor(plotW / 46)));
  let s = `<svg class="chart-svg" viewBox="0 0 ${width} ${h}" width="${width}" height="${h}" role="img">`;
  for (let v = 0; v <= max + 1e-9; v += step) {
    const y = top + plotH - (v / max) * plotH;
    s += `<line x1="${left}" x2="${width - right}" y1="${y}" y2="${y}" stroke="${CH.grid}"/>`;
    s += `<text x="${left - 8}" y="${y + 4}" text-anchor="end" class="ax">${fmtNum(v)}</text>`;
  }
  items.forEach((it, i) => {
    const x = left + i * slot + (slot - bw) / 2;
    const bh = (it.value / max) * plotH;
    s += `<path d="${barPath(x, top + plotH - bh, bw, bh, 4, false)}" fill="${it.soft ? CH.primarySoft : CH.primary}"/>`;
    if (it.mark) s += `<circle cx="${x + bw / 2}" cy="${top + plotH + 6}" r="3" fill="#f59e0b"/>`;
    if (i % every === 0) s += `<text x="${x + bw / 2}" y="${h - 8}" text-anchor="middle" class="ax${it.mark ? " strong" : ""}">${chEsc(it.label)}</text>`;
    s += `<rect x="${left + i * slot}" y="${top}" width="${slot}" height="${plotH}" fill="transparent" class="hit" data-tip="${chEsc(it.tip)}"/>`;
  });
  s += `<line x1="${left}" x2="${width - right}" y1="${top + plotH}" y2="${top + plotH}" stroke="${CH.axis}" stroke-opacity=".4"/>`;
  return s + "</svg>";
}

// Кольцевая диаграмма: items = [{label, value, color, tip}], центр — итог
function chartDonut(items, size, centerLabel) {
  const total = items.reduce((a, i) => a + i.value, 0);
  const cx = size / 2, cy = size / 2, R = size / 2 - 4, r = R * 0.62;
  let s = `<svg class="chart-svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img">`;
  let a0 = -Math.PI / 2;
  const nz = items.filter(i => i.value > 0);
  nz.forEach(it => {
    const a1 = a0 + (it.value / total) * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (rad, ang) => [cx + rad * Math.cos(ang), cy + rad * Math.sin(ang)];
    let d;
    if (nz.length === 1) {
      d = `M${cx},${cy - R}A${R},${R} 0 1 1 ${cx - 0.01},${cy - R}Z M${cx},${cy - r}A${r},${r} 0 1 0 ${cx + 0.01},${cy - r}Z`;
    } else {
      const [x1, y1] = p(R, a0), [x2, y2] = p(R, a1), [x3, y3] = p(r, a1), [x4, y4] = p(r, a0);
      d = `M${x1},${y1}A${R},${R} 0 ${large} 1 ${x2},${y2}L${x3},${y3}A${r},${r} 0 ${large} 0 ${x4},${y4}Z`;
    }
    // белая обводка 2px = зазор между сегментами
    s += `<path d="${d}" fill="${it.color}" stroke="${CH.surface}" stroke-width="2" fill-rule="evenodd" class="hit seg" data-tip="${chEsc(it.tip)}"/>`;
    a0 = a1;
  });
  s += `<text x="${cx}" y="${cy + 2}" text-anchor="middle" class="donut-num">${total}</text>`;
  s += `<text x="${cx}" y="${cy + 22}" text-anchor="middle" class="ax">${chEsc(centerLabel)}</text>`;
  return s + "</svg>";
}

// Таблица-альтернатива для диаграммы
function chartTable(head, rows) {
  return '<table class="mini"><thead><tr>' + head.map(h => "<th>" + chEsc(h) + "</th>").join("") + "</tr></thead><tbody>" +
    rows.map(r => "<tr>" + r.map(c => "<td>" + chEsc(c) + "</td>").join("") + "</tr>").join("") + "</tbody></table>";
}

// Общая подсказка при наведении
(function () {
  const tip = document.createElement("div");
  tip.className = "chart-tip";
  tip.setAttribute("role", "tooltip");
  document.addEventListener("DOMContentLoaded", () => document.body.appendChild(tip));
  document.addEventListener("mousemove", e => {
    const el = e.target.closest && e.target.closest("[data-tip]");
    if (!el || !el.closest(".chart-svg")) { tip.style.opacity = 0; return; }
    tip.innerHTML = el.getAttribute("data-tip").replace(/\n/g, "<br>");
    const w = tip.offsetWidth, hh = tip.offsetHeight;
    let x = e.clientX + 14, y = e.clientY - hh - 10;
    if (x + w > innerWidth - 8) x = e.clientX - w - 14;
    if (y < 8) y = e.clientY + 18;
    tip.style.left = x + "px";
    tip.style.top = y + "px";
    tip.style.opacity = 1;
  });
})();
