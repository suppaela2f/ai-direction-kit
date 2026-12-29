import { maxSrgbChroma, oklchToHex } from "../palette/colorMath";
import { nextRandomHue } from "../palette/randomHue";
import {
  PICKER_C_MIN,
  resolvePickerColor,
  validLightnessRange,
} from "./gamut";
import type { SeedColor } from "./gamut";

/** 同じ HEX になったときに色相を離す量。 */
const HUE_ESCAPE = 180;

/**
 * 「1 色から作る」のランダム。全色相の有効色域から 1 色を選び直す。
 * 色相は直前と必ず変わり、HEX も直前と変わる（AC-21）。
 */
export function nextRandomSeedColor(
  current: SeedColor,
  random: () => number,
): SeedColor {
  const hue = nextRandomHue(current.h, random);
  const range = validLightnessRange(hue);
  const l = range.min + random() * (range.max - range.min);
  const c = PICKER_C_MIN + random() * (maxSrgbChroma(l, hue) - PICKER_C_MIN);
  const candidate = resolvePickerColor({ l, c, h: hue });

  // 色相が 1° しか動かず C が下限付近だと、8bit 量子化で同じ HEX になりうる
  if (oklchToHex(candidate) === oklchToHex(current)) {
    return resolvePickerColor({
      l: candidate.l,
      c: candidate.c,
      h: hue + HUE_ESCAPE,
    });
  }
  return candidate;
}
