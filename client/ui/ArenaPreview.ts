import type { ArenaMap } from '../../shared/types';

function drawDashedLine2d(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  for (let t = 0; t < dist; t += 44) {
    const s = t / dist;
    const e = Math.min(t + 24, dist) / dist;
    ctx.beginPath();
    ctx.moveTo(x1 + dx * s, y1 + dy * s);
    ctx.lineTo(x1 + dx * e, y1 + dy * e);
    ctx.stroke();
  }
}

function drawRoundedRect2d(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/**
 * Render a clean top-down preview of an arena map on a menu tile canvas
 * without crates or kart spawns.
 */
export function renderArenaPreviewOnCanvas(
  canvas: HTMLCanvasElement,
  map: ArenaMap,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const W = map.width;
  const H = map.height;
  const WT = map.wallThickness;

  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / W, canvas.height / H);

  if (map.theme === 'city') {
    ctx.fillStyle = '#2b303a';
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 4;
    for (let x = 200; x < W; x += 200) {
      ctx.beginPath();
      ctx.moveTo(x, WT);
      ctx.lineTo(x, H - WT);
      ctx.stroke();
    }
    for (let y = 200; y < H; y += 200) {
      ctx.beginPath();
      ctx.moveTo(WT, y);
      ctx.lineTo(W - WT, y);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(255, 209, 102, 0.34)';
    ctx.lineWidth = 8;
    drawDashedLine2d(ctx, 155, 115, W - 155, 115);
    drawDashedLine2d(ctx, 155, H - 115, W - 155, H - 115);
    drawDashedLine2d(ctx, 115, 155, 115, H - 155);
    drawDashedLine2d(ctx, W - 115, 155, W - 115, H - 155);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, 165, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#4a5260';
    ctx.fillRect(0, 0, W, WT);
    ctx.fillRect(0, H - WT, W, WT);
    ctx.fillRect(0, 0, WT, H);
    ctx.fillRect(W - WT, 0, WT, H);
    ctx.strokeStyle = '#646e80';
    ctx.lineWidth = 8;
    ctx.strokeRect(WT, WT, W - WT * 2, H - WT * 2);
  } else {
    ctx.fillStyle = '#cce7f6';
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.26)';
    for (let i = -H; i < W + H; i += 280) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 115, 0);
      ctx.lineTo(i - H + 115, H);
      ctx.lineTo(i - H, H);
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(58, 134, 255, 0.32)';
    ctx.fillRect(545, WT, 16, H - WT * 2);
    ctx.fillRect(W - 561, WT, 16, H - WT * 2);
    ctx.fillStyle = 'rgba(230, 57, 70, 0.4)';
    ctx.fillRect(W / 2 - 8, WT, 16, H - WT * 2);

    ctx.strokeStyle = 'rgba(58, 134, 255, 0.45)';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, 185, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#4e6d8a';
    ctx.fillRect(0, 0, W, WT);
    ctx.fillRect(0, H - WT, W, WT);
    ctx.fillRect(0, 0, WT, H);
    ctx.fillRect(W - WT, 0, WT, H);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 9;
    ctx.strokeRect(WT, WT, W - WT * 2, H - WT * 2);
  }

  // OBB obstacles (without crates or kart spawn markers)
  map.obstacles.forEach((b, idx) => {
    const hw = b.w / 2;
    const hh = b.h / 2;

    ctx.save();
    ctx.translate(b.cx, b.cy);
    ctx.rotate(b.angle);

    drawRoundedRect2d(ctx, -hw + 6, -hh + 8, b.w, b.h, 10);
    ctx.fillStyle = map.theme === 'city' ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.18)';
    ctx.fill();

    drawRoundedRect2d(ctx, -hw, -hh, b.w, b.h, 10);
    ctx.fillStyle = map.theme === 'city' ? '#535d6e' : '#5c85a6';
    ctx.fill();
    ctx.strokeStyle = map.theme === 'city' ? '#7b899e' : '#f1f5f9';
    ctx.lineWidth = 6;
    ctx.stroke();

    if (map.theme === 'ice' && idx === 0) {
      ctx.fillStyle = 'rgba(224, 242, 254, 0.55)';
      ctx.beginPath();
      ctx.moveTo(0, -hh + 16);
      ctx.lineTo(hw - 20, 0);
      ctx.lineTo(0, hh - 16);
      ctx.lineTo(-hw + 20, 0);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  });

  ctx.restore();
}
