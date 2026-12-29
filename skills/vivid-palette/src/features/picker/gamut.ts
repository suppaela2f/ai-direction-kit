import { isInSrgbGamut, maxSrgbChroma } from "../palette/colorMath";
import { normalizeBaseHue } from "../palette/normalizeInput";
import type { BaseHue, Oklch } from "../palette/types";

/**
 * 色域制限付きピッカーの計算。有効判定・有効な明度の区間・座標の解決・スナップを持つ。
 * 画面（`GamutPicker.tsx`）は位置とキーをここへ渡すだけで、計算はしない（R1）。
 */

/** ピッカーが有効とみなす明度の下端（design「色域制限付き 2D カラーピッカー」）。 */
export const PICKER_L_MIN = 0.29;
/** ピッカーが有効とみなす明度の上端。 */
export const PICKER_L_MAX = 0.95;
/** ピッカーが有効とみなす彩度の下限（8bit 量子化後の逆算で C >= 0.06 を満たす）。 */
export const PICKER_C_MIN = 0.07;
/** 横軸（彩度）の右端。色相によらず固定の絶対スケール（design 問 1 A）。 */
export const PICKER_C_AXIS_MAX = 0.33;
/** 矢印キー 1 回の明度の移動量。 */
export const PICKER_L_STEP = 0.02;
/** 矢印キー 1 回の彩度の移動量。 */
export const PICKER_C_STEP = 0.01;

/** 区間の端を決めるときの反復回数（2^-20 ≈ 1e-6 まで詰める）。 */
const BOUNDARY_ITERATIONS = 20;
/** 山の頂上を探すときの反復回数。 */
const PEAK_ITERATIONS = 60;
/** 三分探索で区間を 3 つに割る。 */
const TERNARY_SEGMENTS = 3;
/** 2D 面の領域外ポインタから最近傍の有効境界を探す粗探索の分割数。 */
const NEAREST_SAMPLES = 48;
/** 最近傍点の局所絞り込みの反復回数。 */
const NEAREST_REFINE_ITERATIONS = 14;
/** 2D 面の縦横比（PLANE_WIDTH 240 : PLANE_HEIGHT 160 = 3 : 2）。 */
const PLANE_ASPECT_X = 3;
const PLANE_ASPECT_Y = 2;

/** 外から来た、まだ検査していない色の座標。 */
export type PickerInput = {
  readonly l: number;
  readonly c: number;
  readonly h: number;
};

/** 有効色域を通った色。`resolvePickerColor` でしか作れない（T2）。 */
export type SeedColor = { readonly l: number; readonly c: number; readonly h: BaseHue } & {
  readonly __brand: "SeedColor";
};

/** 2D 面の左上を `0,0`、右下を `1,1` にした割合。 */
export type PickerPosition = {
  readonly x: number;
  readonly y: number;
};

export type PickerArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

const ARROW_STEPS: Record<PickerArrowKey, { readonly dl: number; readonly dc: number }> = {
  ArrowUp: { dl: PICKER_L_STEP, dc: 0 },
  ArrowDown: { dl: -PICKER_L_STEP, dc: 0 },
  ArrowRight: { dl: 0, dc: PICKER_C_STEP },
  ArrowLeft: { dl: 0, dc: -PICKER_C_STEP },
};

/** 既定の種の入力。おまかせの既定色相 210 と違う値にして、モード間で引き継がないことを見分ける。 */
export const DEFAULT_SEED_INPUT: PickerInput = { l: 0.7, c: 0.16, h: 330 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function meetsChromaFloor(lightness: number, hue: number): boolean {
  return maxSrgbChroma(lightness, hue) >= PICKER_C_MIN;
}

/**
 * `[from, to]` で `maxSrgbChroma` が最大になる明度。
 * 明度に対する最大彩度は「上がってから下がる」1 つの山になることを設計時に
 * 全 360 色相で確かめているので、三分探索で頂上を求められる。
 */
function peakLightnessInRange(from: number, to: number, hue: number): number {
  let low = from;
  let high = to;
  for (let step = 0; step < PEAK_ITERATIONS; step += 1) {
    const third = (high - low) / TERNARY_SEGMENTS;
    const lower = low + third;
    const upper = high - third;
    if (maxSrgbChroma(lower, hue) < maxSrgbChroma(upper, hue)) {
      low = lower;
    } else {
      high = upper;
    }
  }
  return (low + high) / 2;
}

/** 条件を満たす側の端を返す二分探索。`inside` は条件を満たし、`outside` は満たさない。 */
function searchBoundary(
  inside: number,
  outside: number,
  hue: number,
): number {
  let valid = inside;
  let invalid = outside;
  for (let step = 0; step < BOUNDARY_ITERATIONS; step += 1) {
    const middle = (valid + invalid) / 2;
    if (meetsChromaFloor(middle, hue)) {
      valid = middle;
    } else {
      invalid = middle;
    }
  }
  return valid;
}

/** ピッカーの有効判定。禁止エリア（暗すぎ・くすみすぎ）と sRGB の外を偽にする。 */
export function isInsidePickerGamut(color: Oklch): boolean {
  return (
    color.l >= PICKER_L_MIN &&
    color.l <= PICKER_L_MAX &&
    color.c >= PICKER_C_MIN &&
    isInSrgbGamut(color)
  );
}

/**
 * その色相で `C >= PICKER_C_MIN` を満たす明度の区間。
 * 返す `min` と `max` はどちらも条件を満たす（境界は条件を満たす側へ寄せる）。
 * 全 360 色相で区間が空でないことを設計時に確かめている。空だった場合も例外は投げない。
 */
export function validLightnessRange(hue: number): {
  readonly min: number;
  readonly max: number;
} {
  const peak = peakLightnessInRange(PICKER_L_MIN, PICKER_L_MAX, hue);
  if (!meetsChromaFloor(peak, hue)) {
    return { min: peak, max: peak };
  }
  const min = meetsChromaFloor(PICKER_L_MIN, hue)
    ? PICKER_L_MIN
    : searchBoundary(peak, PICKER_L_MIN, hue);
  const max = meetsChromaFloor(PICKER_L_MAX, hue)
    ? PICKER_L_MAX
    : searchBoundary(peak, PICKER_L_MAX, hue);
  return { min, max };
}

/**
 * 目標の座標を有効色域へスナップさせ、`SeedColor` を作る唯一の入口（T2）。
 * design「有効領域の外側…一意にスナップ」の 1（明度を極力保つ）→ 2（彩度を寄せる）の順。
 */
export function resolvePickerColor(input: PickerInput): SeedColor {
  const h = normalizeBaseHue(input.h);
  const targetLightness = Number.isFinite(input.l)
    ? input.l
    : DEFAULT_SEED_INPUT.l;
  const targetChroma = Number.isFinite(input.c) ? input.c : DEFAULT_SEED_INPUT.c;

  const range = validLightnessRange(h);
  const l = clamp(targetLightness, range.min, range.max);
  const upperChroma = Math.max(PICKER_C_MIN, maxSrgbChroma(l, h));
  const c = clamp(targetChroma, PICKER_C_MIN, upperChroma);
  return { l, c, h } as SeedColor;
}

/** おまかせの既定とは別の、ピッカーの初期色。 */
export const DEFAULT_SEED_COLOR: SeedColor = resolvePickerColor(DEFAULT_SEED_INPUT);

/** 色相だけを変える。明度と彩度は今の値を保ち、有効色域へスナップさせる。 */
export function changeSeedHue(color: SeedColor, rawHue: number): SeedColor {
  return resolvePickerColor({ l: color.l, c: color.c, h: rawHue });
}

/** 2D 面の割合から、クランプ前の目標座標を求める。 */
export function pickerPositionToTarget(
  position: PickerPosition,
  hue: number,
): PickerInput {
  return {
    l: PICKER_L_MAX - position.y * (PICKER_L_MAX - PICKER_L_MIN),
    c: PICKER_C_MIN + position.x * (PICKER_C_AXIS_MAX - PICKER_C_MIN),
    h: hue,
  };
}

function positionDistanceSqAtLightness(
  position: PickerPosition,
  lightness: number,
  hue: BaseHue,
): { readonly distSq: number; readonly chroma: number } {
  const upperChroma = Math.max(PICKER_C_MIN, maxSrgbChroma(lightness, hue));
  const targetChroma = PICKER_C_MIN + position.x * (PICKER_C_AXIS_MAX - PICKER_C_MIN);
  const clampedChroma = clamp(targetChroma, PICKER_C_MIN, upperChroma);
  const clampedX = (clampedChroma - PICKER_C_MIN) / (PICKER_C_AXIS_MAX - PICKER_C_MIN);
  const yOfL = (PICKER_L_MAX - lightness) / (PICKER_L_MAX - PICKER_L_MIN);
  const dx = (position.x - clampedX) * PLANE_ASPECT_X;
  const dy = (position.y - yOfL) * PLANE_ASPECT_Y;
  return { distSq: dx * dx + dy * dy, chroma: clampedChroma };
}

/**
 * 2D 面の割合を色にする。
 * 有効領域の内側ではポインタに 1:1 で追従し、領域外（斜めの切り抜き境界の外）では
 * 画面上の最短距離にある境界点へ寄せることで、端をなぞったときの急加速を防ぐ。
 */
export function pickerPositionToColor(
  position: PickerPosition,
  hue: BaseHue,
): SeedColor {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    return resolvePickerColor(pickerPositionToTarget(position, hue));
  }
  const target = pickerPositionToTarget(position, hue);
  if (isInsidePickerGamut(target)) {
    return resolvePickerColor(target);
  }

  const range = validLightnessRange(hue);
  const span = range.max - range.min;
  if (span <= 0) {
    return resolvePickerColor(target);
  }

  let bestIndex = 0;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let index = 0; index <= NEAREST_SAMPLES; index += 1) {
    const l = range.min + (span * index) / NEAREST_SAMPLES;
    const { distSq } = positionDistanceSqAtLightness(position, l, hue);
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestIndex = index;
    }
  }

  const step = span / NEAREST_SAMPLES;
  let low = Math.max(range.min, range.min + bestIndex * step - step);
  let high = Math.min(range.max, range.min + bestIndex * step + step);
  for (let iter = 0; iter < NEAREST_REFINE_ITERATIONS; iter += 1) {
    const third = (high - low) / TERNARY_SEGMENTS;
    const m1 = low + third;
    const m2 = high - third;
    const d1 = positionDistanceSqAtLightness(position, m1, hue).distSq;
    const d2 = positionDistanceSqAtLightness(position, m2, hue).distSq;
    if (d1 < d2) {
      high = m2;
    } else {
      low = m1;
    }
  }

  const bestL = (low + high) / 2;
  const { chroma } = positionDistanceSqAtLightness(position, bestL, hue);
  return resolvePickerColor({ l: bestL, c: chroma, h: hue });
}

/** 色から 2D 面の割合を求める（`pickerPositionToTarget` の逆）。 */
export function colorToPickerPosition(color: SeedColor): PickerPosition {
  return {
    x: (color.c - PICKER_C_MIN) / (PICKER_C_AXIS_MAX - PICKER_C_MIN),
    y: (PICKER_L_MAX - color.l) / (PICKER_L_MAX - PICKER_L_MIN),
  };
}

/** 矢印キー 1 回分だけ動かす。端では有効色域へスナップして止まる。 */
export function stepPickerColor(color: SeedColor, key: PickerArrowKey): SeedColor {
  const step = ARROW_STEPS[key];
  return resolvePickerColor({
    l: color.l + step.dl,
    c: color.c + step.dc,
    h: color.h,
  });
}

/** 矢印キーかどうか。`KeyboardEvent.key` の文字列をそのまま渡せる。 */
export function isPickerArrowKey(key: string): key is PickerArrowKey {
  return Object.hasOwn(ARROW_STEPS, key);
}

/**
 * その色相で最大彩度が最も高くなる明度（山の頂上）。
 * 2D 面の切り抜きが、セルの範囲で届く彩度の上限を見積もるのに使う。
 */
export function cuspLightness(hue: number): number {
  return peakLightnessInRange(PICKER_L_MIN, PICKER_L_MAX, hue);
}
