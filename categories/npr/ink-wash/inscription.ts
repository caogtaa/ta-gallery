import * as THREE from 'three';

// A small original 山水 mark. The red channel holds the strokes, green
// holds the fixed seal, leaving the two independent under UV advection.
export function inscription() {
  const canvas = document.createElement('canvas');
  canvas.width = 200;
  canvas.height = 480;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, 200, 480);
  ctx.fillStyle = 'red';
  const stroke = (path: string) => {
    const p = new Path2D(path);
    ctx.fill(p);
    for (let i = 0; i < 6; i++) {
      ctx.save();
      ctx.translate(2.5 * Math.sin(i * 42), 1.7 * Math.cos(i * 20));
      ctx.globalAlpha = 0.27;
      ctx.fill(p);
      ctx.restore();
    }
  };
  ctx.transform(1, -0.12, -0.06, 1, 9, 14);
  stroke('M86 20 Q97 12 119 37 L111 61 L97 161 L81 163 Q95 47 86 20');
  stroke('M32 91 Q51 97 49 116 L39 158 L149 155 L156 168 Q108 164 39 181 Q31 186 23 164 Q35 143 32 91');
  stroke('M147 88 Q171 89 172 109 L155 173 Q139 204 141 170 Q152 114 147 88');
  ctx.resetTransform();
  ctx.transform(1, -0.16, -0.05, 1, 5, 214);
  stroke('M89 9 Q98 1 119 22 Q108 67 107 142 Q109 175 96 196 L61 162 L85 168 Q97 126 89 9');
  stroke('M10 79 Q41 79 67 65 L84 80 Q52 141 7 155 Q45 124 55 89 L26 97 Z');
  stroke('M151 46 L173 66 Q157 76 114 94 Q149 67 151 46');
  stroke('M107 68 Q135 126 196 152 L162 158 Q140 159 107 84');
  ctx.resetTransform();
  ctx.fillStyle = 'lime';
  ctx.fillRect(36, 413, 39, 42);
  ctx.strokeStyle = 'black';
  ctx.lineWidth = 3;
  ctx.stroke(new Path2D('M41 418 H70 V450 H41 Z M47 424 V443 H64 V424 M55 421 V444'));
  return new THREE.CanvasTexture(canvas);
}
