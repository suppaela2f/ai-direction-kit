import { mapToSrgbGamut, maxSrgbChroma, oklchToHex } from "./colorMath";
import { normalizeHueDegrees } from "./normalizeInput";
import type { PresetSurface } from "./presets";
import { DEFAULT_ACCENT_TONE, PRESETS } from "./presets";
import type {
  AccentTone,
  BaseHue,
  ColorId,
  PresetId,
  HexColor,
  Oklch,
  Palette,
  PaletteColor,
  Role,
  ShadowTarget,
} from "./types";
import { COLOR_IDS, ROLE_LABELS } from "./types";

/** 彩度の下限。AC-02 の下限（0.06・0.08）に 0.01 の余裕を持たせる。 */
export const CHROMA_FLOOR_SURFACE = 0.07;
export const CHROMA_FLOOR_SHADOW = 0.09;

const LIGHTNESS_RESCUE_STEP = 0.02;
const LIGHTNESS_RESCUE_MAX_STEPS = 40;
const LIGHTNESS_MIN = 0.3;
const LIGHTNESS_MAX = 0.95;

/** 青〜紫帯のベースで影を離す規則（決定 問 1 A）。 */
const SHADOW_BLUE_FROM = 200;
const SHADOW_BLUE_TO = 280;
const SHADOW_BLUE_SPLIT = 240;
const SHADOW_SHIFT_PRIMARY = 45;
const SHADOW_SHIFT_SECONDARY = 30;
const SHADOW_HUE_MIN = 205;
const SHADOW_HUE_MAX = 280;
export const SHADOW_OFFSET_DELTA_L = 0.04;

export type TargetColor = {
  readonly id: ColorId;
  readonly role: Role;
  readonly l: number;
  readonly c: number;
  readonly h: number;
  readonly chromaFloor: number;
  readonly rescuesLightness: boolean;
};

/**
 * 影 2 色の目標値（L の救済の前）。ベースが青〜紫帯（200°〜280°）のときは、
 * 帯の中でベースから離れる側へ色相をずらし、明度も 0.04 下げて差を広げる。
 */
export function planShadowTargets(
  baseHue: BaseHue,
  presetId: PresetId,
): readonly [ShadowTarget, ShadowTarget] {
  const { shadow } = PRESETS[presetId];
  if (baseHue >= SHADOW_BLUE_FROM && baseHue <= SHADOW_BLUE_TO) {
    const shiftsAway = baseHue <= SHADOW_BLUE_SPLIT ? 1 : -1;
    const primary = baseHue + shiftsAway * SHADOW_SHIFT_PRIMARY;
    const secondary = baseHue + shiftsAway * SHADOW_SHIFT_SECONDARY;
    return [
      {
        l: shadow.lA - SHADOW_OFFSET_DELTA_L,
        h: Math.min(
          SHADOW_HUE_MAX,
          Math.max(SHADOW_HUE_MIN, primary),
        ),
      },
      {
        l: shadow.lB - SHADOW_OFFSET_DELTA_L,
        h: Math.min(
          SHADOW_HUE_MAX,
          Math.max(SHADOW_HUE_MIN, secondary),
        ),
      },
    ];
  }
  return [
    { l: shadow.lA, h: shadow.hueA },
    { l: shadow.lB, h: shadow.hueB },
  ];
}

/**
 * 目標の L では下限の彩度に届かないことがある（青系の暗い影など）。
 * そのときは L を 0.02 ずつ下げ、次に上げて、届いた最初の L を使う。
 */
function resolveLightness(target: TargetColor): number {
  if (!target.rescuesLightness) {
    return target.l;
  }
  if (maxSrgbChroma(target.l, target.h) >= target.chromaFloor) {
    return target.l;
  }
  for (let step = 1; step <= LIGHTNESS_RESCUE_MAX_STEPS; step += 1) {
    const darker = target.l - LIGHTNESS_RESCUE_STEP * step;
    if (darker >= LIGHTNESS_MIN && maxSrgbChroma(darker, target.h) >= target.chromaFloor) {
      return darker;
    }
    const lighter = target.l + LIGHTNESS_RESCUE_STEP * step;
    if (lighter <= LIGHTNESS_MAX && maxSrgbChroma(lighter, target.h) >= target.chromaFloor) {
      return lighter;
    }
  }
  throw new Error(
    `${target.id} の明度を救済できませんでした（L=${target.l}, H=${target.h}）`,
  );
}

function labelFor(id: ColorId, role: Role): string {
  const [, number = ""] = id.split("-");
  return `${ROLE_LABELS[role]} ${number}`;
}

export function toPaletteColor(target: TargetColor): PaletteColor {
  const lightness = resolveLightness(target);
  const chroma = Math.max(target.c, target.chromaFloor);
  const mapped: Oklch = mapToSrgbGamut({
    l: lightness,
    c: chroma,
    h: target.h,
  }).oklch;
  const hex: HexColor = oklchToHex(mapped);
  return {
    id: target.id,
    role: target.role,
    label: labelFor(target.id, target.role),
    oklch: mapped,
    hex,
  };
}

function surfaceTarget(
  id: ColorId,
  role: Role,
  surface: PresetSurface,
  baseHue: number,
): TargetColor {
  return {
    id,
    role,
    l: surface.l,
    c: surface.c,
    h: normalizeHueDegrees(baseHue + surface.hueOffset),
    chromaFloor: CHROMA_FLOOR_SURFACE,
    rescuesLightness: true,
  };
}

/**
 * ベース色相とプリセットから 9 色を決定的に作る。
 * 乱数・時刻・外部の状態は読まない（AC-15）。
 * `accentTone` は既定値を付けて、2 引数の呼び出しをそのまま使えるようにする。
 */
export function generatePalette(
  baseHue: BaseHue,
  presetId: PresetId,
  accentTone: AccentTone = DEFAULT_ACCENT_TONE,
): Palette {
  const preset = PRESETS[presetId];
  const [shadowPrimary, shadowSecondary] = planShadowTargets(baseHue, presetId);
  const accentHue = normalizeHueDegrees(
    baseHue + preset.accent.hueOffsets[accentTone],
  );

  const targets: Record<ColorId, TargetColor> = {
    "base-1": surfaceTarget("base-1", "base", preset.base[0], baseHue),
    "base-2": surfaceTarget("base-2", "base", preset.base[1], baseHue),
    "main-1": surfaceTarget("main-1", "main", preset.main[0], baseHue),
    "main-2": surfaceTarget("main-2", "main", preset.main[1], baseHue),
    "main-3": surfaceTarget("main-3", "main", preset.main[2], baseHue),
    "accent-1": {
      id: "accent-1",
      role: "accent",
      l: preset.accent.l,
      c: preset.accent.c,
      h: accentHue,
      chromaFloor: CHROMA_FLOOR_SURFACE,
      rescuesLightness: true,
    },
    "shadow-1": {
      id: "shadow-1",
      role: "shadow",
      l: shadowPrimary.l,
      c: preset.shadow.c,
      h: shadowPrimary.h,
      chromaFloor: CHROMA_FLOOR_SHADOW,
      rescuesLightness: true,
    },
    "shadow-2": {
      id: "shadow-2",
      role: "shadow",
      l: shadowSecondary.l,
      c: preset.shadow.c,
      h: shadowSecondary.h,
      chromaFloor: CHROMA_FLOOR_SHADOW,
      rescuesLightness: true,
    },
    "highlight-1": {
      id: "highlight-1",
      role: "highlight",
      l: preset.highlight.l,
      c: preset.highlight.c,
      h: normalizeHueDegrees(baseHue),
      chromaFloor: 0,
      rescuesLightness: false,
    },
  };

  return COLOR_IDS.map((id) => toPaletteColor(targets[id]));
}
