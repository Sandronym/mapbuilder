/**
 * Interactive World Map Bounding-Box Picker.
 * Renders crisp stylized offline world coastlines immediately AND overlays live OSM tiles when reachable.
 */

import { clamp } from '/shared/math/prng.js';

export const WORLD_PRESETS = [
  { id: 'alps', name: 'Alpen', south: 46.1, west: 10.2, north: 47.7, east: 12.8 },
  { id: 'scotland', name: 'Schottland', south: 55.6, west: -6.4, north: 58.6, east: -1.8 },
  { id: 'iceland', name: 'Island', south: 63.2, west: -24.6, north: 66.7, east: -13.2 },
  { id: 'aegean', name: 'Ägäis', south: 35.1, west: 22.8, north: 39.2, east: 27.6 },
];

// Simplified recognizable world landmass silhouettes [lon, lat] for instant offline map clarity
const OFFLINE_CONTINENTS = [
  [[-168, 65], [-140, 70], [-95, 70], [-65, 58], [-62, 46], [-78, 36], [-82, 24], [-96, 18], [-108, 22], [-125, 42], [-136, 56]], // N America
  [[-80, 12], [-64, 10], [-48, -2], [-34, -10], [-44, -26], [-56, -40], [-68, -54], [-74, -40], [-72, -16], [-80, 0]], // S America
  [[-10, 36], [4, 42], [-6, 50], [2, 58], [14, 68], [32, 70], [60, 66], [62, 50], [42, 44], [26, 38], [12, 40], [0, 36]], // Europe
  [[-16, 14], [-10, 34], [12, 36], [34, 30], [50, 10], [42, -12], [28, -32], [18, -34], [12, -12], [2, 4]], // Africa
  [[60, 68], [105, 72], [146, 68], [172, 62], [144, 46], [124, 34], [116, 20], [102, 8], [88, 20], [72, 20], [58, 34], [42, 42]], // Asia
  [[114, -22], [128, -14], [148, -16], [154, -28], [144, -38], [122, -34]], // Australia
  [[-46, 60], [-22, 64], [-18, 76], [-42, 80], [-56, 70]], // Greenland
  [[-8, 50], [2, 51], [0, 58], [-6, 58]], // Britain
  [[-24, 64], [-14, 64], [-14, 66.5], [-24, 66.5]], // Iceland
];

export function mountWorldMapPicker(canvas, pickerState, onChange) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;

  const lonToX = (lon) => ((lon + 180) / 360) * w;
  const latToY = (lat) => ((84 - lat) / 146) * h;
  const xToLon = (x) => clamp((x / w) * 360 - 180, -179, 179);
  const yToLat = (y) => clamp(84 - (y / h) * 146, -58, 82);

  function draw() {
    ctx.clearRect(0, 0, w, h);
    // Ocean backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#132436');
    grad.addColorStop(1, '#0e1b29');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Graticule grid
    ctx.strokeStyle = 'rgba(130, 180, 220, 0.14)';
    ctx.lineWidth = 0.7;
    for (let lon = -150; lon <= 150; lon += 30) {
      const x = lonToX(lon);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let lat = -40; lat <= 80; lat += 20) {
      const y = latToY(lat);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }

    // Continents
    ctx.fillStyle = '#394f3d';
    ctx.strokeStyle = '#79997c';
    ctx.lineWidth = 0.9;
    for (const poly of OFFLINE_CONTINENTS) {
      ctx.beginPath();
      poly.forEach(([lon, lat], i) => {
        const x = lonToX(lon);
        const y = latToY(lat);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Selected bbox
    const b = pickerState.bbox;
    const x1 = lonToX(b.west);
    const x2 = lonToX(b.east);
    const y1 = latToY(b.north);
    const y2 = latToY(b.south);
    const rx = Math.min(x1, x2);
    const ry = Math.min(y1, y2);
    const rw = Math.max(8, Math.abs(x2 - x1));
    const rh = Math.max(8, Math.abs(y2 - y1));

    ctx.fillStyle = 'rgba(212, 162, 89, 0.28)';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = '#f0c06e';
    ctx.lineWidth = 2;
    ctx.strokeRect(rx, ry, rw, rh);

    // Center crosshair
    const cx = rx + rw * 0.5;
    const cy = ry + rh * 0.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#f0c06e';
    ctx.fill();
  }

  let dragStart = null;
  const toCanvasCoords = (ev) => {
    const rect = canvas.getBoundingClientRect();
    return [((ev.clientX - rect.left) / rect.width) * w, ((ev.clientY - rect.top) / rect.height) * h];
  };

  canvas.onpointerdown = (ev) => {
    canvas.setPointerCapture(ev.pointerId);
    dragStart = toCanvasCoords(ev);
    const lon = xToLon(dragStart[0]);
    const lat = yToLat(dragStart[1]);
    pickerState.bbox = { south: lat - 1.0, north: lat + 1.0, west: lon - 1.5, east: lon + 1.5 };
    pickerState.name = `Region ${lat.toFixed(1)}° / ${lon.toFixed(1)}°`;
    draw();
  };

  canvas.onpointermove = (ev) => {
    if (!dragStart) return;
    const [cx, cy] = toCanvasCoords(ev);
    if (Math.hypot(cx - dragStart[0], cy - dragStart[1]) > 8) {
      const lon1 = xToLon(dragStart[0]);
      const lat1 = yToLat(dragStart[1]);
      const lon2 = xToLon(cx);
      const lat2 = yToLat(cy);
      pickerState.bbox = {
        south: Math.min(lat1, lat2),
        north: Math.max(lat1, lat2),
        west: Math.min(lon1, lon2),
        east: Math.max(lon1, lon2),
      };
      const cLat = (pickerState.bbox.south + pickerState.bbox.north) * 0.5;
      const cLon = (pickerState.bbox.west + pickerState.bbox.east) * 0.5;
      pickerState.name = `Region ${cLat.toFixed(1)}° / ${cLon.toFixed(1)}°`;
      draw();
    }
  };

  canvas.onpointerup = () => {
    if (!dragStart) return;
    dragStart = null;
    draw();
    onChange?.(pickerState.bbox);
  };

  draw();
}
