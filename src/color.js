// color.js — 色彩基础运算：sRGB ↔ 线性 RGB ↔ CIELAB，以及 CIE76 / CIEDE2000 色差
// 无依赖，浏览器与 Node 均可运行。

const D65_X = 0.95047;
const D65_Z = 1.08883;
const EPS = 216 / 24389;
const KAPPA = 24389 / 27;
const DEG = Math.PI / 180;

/** sRGB 分量(0..1) → 线性光(0..1) */
export function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** 线性光(0..1) → sRGB 分量(0..1) */
export function linearToSrgb(c) {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** 0..255 → 线性光 */
function s8ToLin(v) {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** 线性光 → 0..255（四舍五入并夹紧） */
function linTo8(c) {
  c = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  c = c * 255 + 0.5;
  return c < 0 ? 0 : c > 255 ? 255 : c | 0;
}

export const lin8 = s8ToLin;
export const linToByte = linTo8;

/** hex 字符串 → [r,g,b] 0..255 */
export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** [r,g,b] → '#RRGGBB' */
export function rgbToHex(r, g, b) {
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1).toUpperCase();
}

/** 线性 RGB(0..1) → CIELAB [L*, a*, b*] */
export function linearToLab(r, g, b) {
  const X = 0.4124564 * r + 0.3575761 * g + 0.1804375 * b;
  const Y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const Z = 0.0193339 * r + 0.119192 * g + 0.9503041 * b;
  const fx = fp(X / D65_X);
  const fy = fp(Y);
  const fz = fp(Z / D65_Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function fp(t) {
  return t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116;
}

/** sRGB 字节 → CIELAB */
export function srgb8ToLab(r, g, b) {
  return linearToLab(s8ToLin(r), s8ToLin(g), s8ToLin(b));
}

/** hex → CIELAB */
export function hexToLab(hex) {
  const [r, g, b] = hexToRgb(hex);
  return srgb8ToLab(r, g, b);
}

/** 线性 RGB → sRGB 字节三元组 */
export function linearToRgb255(r, g, b) {
  return [linTo8(r), linTo8(g), linTo8(b)];
}

/** CIE76 色差（LAB 欧氏距离）。快，用于聚类内部距离。 */
export function deltaE76(L1, a1, b1, L2, a2, b2) {
  const dL = L1 - L2, da = a1 - a2, db = b1 - b2;
  return Math.sqrt(dL * dL + da * da + db * db);
}

function chromaFactor(x) {
  const x2 = x * x;
  const x7 = x2 * x2 * x2 * x;
  return Math.sqrt(x7 / (x7 + 6103515625)); // 25^7
}

/**
 * CIEDE2000 色差。慢但准，用于「最终从色卡里挑哪一颗豆」。
 * 参数顺序: L1 a1 b1 L2 a2 b2
 */
export function deltaE2000(L1, a1, b1, L2, a2, b2) {
  const C1 = Math.sqrt(a1 * a1 + b1 * b1);
  const C2 = Math.sqrt(a2 * a2 + b2 * b2);
  const Cbar = (C1 + C2) * 0.5;
  const G = 0.5 * (1 - chromaFactor(Cbar));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.sqrt(a1p * a1p + b1 * b1);
  const C2p = Math.sqrt(a2p * a2p + b2 * b2);

  let h1p = (a1p === 0 && b1 === 0) ? 0 : Math.atan2(b1, a1p) / DEG;
  if (h1p < 0) h1p += 360;
  let h2p = (a2p === 0 && b2 === 0) ? 0 : Math.atan2(b2, a2p) / DEG;
  if (h2p < 0) h2p += 360;

  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * DEG) / 2);

  const Lbarp = (L1 + L2) * 0.5;
  const Cbarp = (C1p + C2p) * 0.5;

  let hbarp = 0;
  if (C1p * C2p === 0) {
    hbarp = h1p + h2p;
  } else {
    const d = Math.abs(h1p - h2p);
    if (d <= 180) hbarp = (h1p + h2p) * 0.5;
    else if (h1p + h2p < 360) hbarp = (h1p + h2p + 360) * 0.5;
    else hbarp = (h1p + h2p - 360) * 0.5;
  }

  const T = 1
    - 0.17 * Math.cos((hbarp - 30) * DEG)
    + 0.24 * Math.cos(2 * hbarp * DEG)
    + 0.32 * Math.cos((3 * hbarp + 6) * DEG)
    - 0.20 * Math.cos((4 * hbarp - 63) * DEG);

  const dTheta = 30 * Math.exp(-Math.pow((hbarp - 275) / 25, 2));
  const RC = 2 * chromaFactor(Cbarp);
  const SL = 1 + (0.015 * Math.pow(Lbarp - 50, 2)) / Math.sqrt(20 + Math.pow(Lbarp - 50, 2));
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -Math.sin(2 * dTheta * DEG) * RC;

  const tL = dLp / SL;
  const tC = dCp / SC;
  const tH = dHp / SH;
  return Math.sqrt(tL * tL + tC * tC + tH * tH + RT * tC * tH);
}

/**
 * 先用欧氏距离找初值，再用色差下界排除不可能更近的颜色。
 * ΔE00² = tL² + tC² + tH² + RT·tC·tH，|RT| ≤ √3，故后面三项
 * ≥ (1 - |RT|/2)·(tC² + tH²)。又有 SH ≤ SC，ΔC'² + ΔH'² = Δa'² + Δb²。
 * 两个 b 都非负时平均色相在 [0°,180°]，旋转项极小，可用更紧的下界。
 * 只跳过确定不可能胜出的颜色，平局保留原顺序。
 */
export function makeLabMatcher(candidates) {
  if (!candidates.length) throw new Error('没有可选的颜色');
  const chroma = candidates.map(p => Math.sqrt(p.A * p.A + p.B * p.B));
  return (l, a, b) => {
    let best = 0, min = Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const p = candidates[i];
      const d = (l - p.L) ** 2 + (a - p.A) ** 2 + (b - p.B) ** 2;
      if (d < min) { min = d; best = i; }
    }
    const guess = candidates[best];
    min = deltaE2000(l, a, b, guess.L, guess.A, guess.B);
    const c = Math.sqrt(a * a + b * b);
    for (let i = 0; i < candidates.length; i++) {
      if (i === best) continue;
      const p = candidates[i];
      const slMax = 1 + 0.0075 * Math.abs(l + p.L - 100);
      const dl = (l - p.L) / slMax;
      const left = min * min - dl * dl;
      if (left < 0) continue;
      // G 随色度增大而减小。色度较低时 RT 也很小，尤其是灰色附近。
      const mean = (c + chroma[i]) / 2;
      const stretch = 1.5 - 0.5 * chromaFactor(mean);
      const upper = mean * stretch;
      const scMax = 1 + 0.045 * upper;
      const factor = b >= 0 && p.B >= 0 ? 0.99 : 1 - Math.sqrt(0.75) * chromaFactor(upper);
      if (factor * (((a - p.A) * stretch) ** 2 + (b - p.B) ** 2) > left * scMax * scMax) continue;
      const d = deltaE2000(l, a, b, p.L, p.A, p.B);
      if (d < min || (d === min && i < best)) { min = d; best = i; }
    }
    return best;
  };
}

/** 相对亮度（用于决定在色块上写黑字还是白字） */
export function relLuminance(r, g, b) {
  return 0.2126 * s8ToLin(r) + 0.7152 * s8ToLin(g) + 0.0722 * s8ToLin(b);
}

/** 黑、白两种前景色中较高的对比度，最大为 21。 */
export function contrastRatio(r, g, b) {
  const a = relLuminance(r, g, b) + 0.05;
  return Math.max(1.05 / a, a / 0.05);
}

/** 在色块上应当用深色字还是浅色字 */
export function textOn(r, g, b) {
  return relLuminance(r, g, b) > 0.36 ? '#101418' : '#FFFFFF';
}

/**
 * 抖动友好：把线性 RGB 分量夹到合法区间
 */
export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
