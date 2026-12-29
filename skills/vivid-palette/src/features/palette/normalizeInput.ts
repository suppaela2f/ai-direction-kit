import type { BaseHue } from "./types";
import { DEFAULT_BASE_HUE } from "./types";

const HUE_RANGE = 360;

/**
 * 範囲外・異常な色相を 0〜359 の整数へ正規化する（design「範囲外入力の正規化」）。
 * ブランド型はこの関数だけで作る（T2）。
 */
export function normalizeBaseHue(input: number): BaseHue {
  if (!Number.isFinite(input)) {
    return DEFAULT_BASE_HUE as BaseHue;
  }
  const wrapped = ((Math.round(input) % HUE_RANGE) + HUE_RANGE) % HUE_RANGE;
  return wrapped as BaseHue;
}

/** 割合の色相（小数）を [0, 360) へ折り返す。`normalizeBaseHue` と違い整数に丸めない。 */
export function normalizeHueDegrees(degrees: number): number {
  return ((degrees % HUE_RANGE) + HUE_RANGE) % HUE_RANGE;
}
