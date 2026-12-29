import { normalizeBaseHue } from "./normalizeInput";
import type { BaseHue } from "./types";

/** 現在の値から 1〜359 のどれだけ進めるか。 */
const HUE_SPAN = 359;
const HUE_MIN_STEP = 1;
const HUE_MAX_STEP = HUE_SPAN - HUE_MIN_STEP;

/**
 * 次に選ぶ色相。現在の値とは必ず異なる（AC-04）。
 * 乱数は注入されるため、この関数自体は決定的に動く。
 */
export function nextRandomHue(current: BaseHue, random: () => number): BaseHue {
  const offset = Math.floor(random() * HUE_SPAN);
  const step = HUE_MIN_STEP + Math.min(HUE_MAX_STEP, Math.max(0, offset));
  return normalizeBaseHue(current + step);
}
