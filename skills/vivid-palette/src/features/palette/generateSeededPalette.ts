import { oklchToHex } from "./colorMath";
import type { TargetColor } from "./generatePalette";
import {
  CHROMA_FLOOR_SHADOW,
  CHROMA_FLOOR_SURFACE,
  planShadowTargets,
  toPaletteColor,
} from "./generatePalette";
import { normalizeBaseHue, normalizeHueDegrees } from "./normalizeInput";
import { PRESETS } from "./presets";
import type {
  AccentTone,
  ColorId,
  Palette,
  PresetId,
  SeedRole,
} from "./types";
import { COLOR_IDS, ROLE_LABELS } from "./types";
import type { SeedColor } from "../picker/gamut";

/** 固定した役割の先頭スロット。 */
export const SEED_PINNED_COLOR_ID: Record<SeedRole, ColorId> = {
  base: "base-1",
  main: "main-1",
  accent: "accent-1",
};

const SURFACE_L_MIN = 0.34;
const SURFACE_L_MAX = 0.94;
const SHADOW_L_MIN = 0.32;
const SHADOW_L_MAX = 0.56;
const SURFACE_C_MAX = 0.28;
const SHADOW_C_MAX = 0.22;

const SAME_ROLE_CHROMA_WEIGHT = 0.72;
const OTHER_ROLE_CHROMA_WEIGHT = 0.52;
const SHADOW_CHROMA_WEIGHT = 0.35;
const SHADOW_LIGHTNESS_SHIFT_SCALE = 0.22;
const BASE_LIGHTNESS_PIVOT = 0.62;
const BASE_STEP_DARKER = -0.1;
const BASE_STEP_LIGHTER = 0.12;
const MAIN_CONTRAST_PIVOT = 0.6;
const MAIN_ON_DARK_BASE_L = 0.78;
const MAIN_ON_LIGHT_BASE_OFFSET = -0.14;
const MAIN_PEER_STEP_DARK = 0.08;
const MAIN_PEER_STEP_LIGHT = -0.06;
const MAIN_PEER_PIVOT = 0.48;
const BASE_FROM_MAIN_HIGH_L = 0.9;
const BASE_FROM_MAIN_LOW_L = 0.62;
const BASE_FROM_MAIN_SLOPE = 0.55;
const BASE_FROM_MAIN_REF_L = 0.5;
const ACCENT_CONTRAST_PIVOT = 0.66;
const ACCENT_BRIGHT_OFFSET = 0.15;
const ACCENT_DEEP_OFFSET = -0.1;
const ACCENT_CHROMA_BOOST = 1.08;
const MAIN_FROM_ACCENT_CHROMA_SCALE = 0.88;
const BASE_CHROMA_SCALE = 0.76;
const PRESET_L_BLEND = 0.3;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function blend(a: number, b: number, weightA: number): number {
  return a * weightA + b * (1 - weightA);
}

/**
 * 役割の先頭スロットが持つ、ベース色相からのオフセット。
 * アクセントは選んでいる方針（`accentTone`）のオフセットになる。
 */
export function seedRoleHueOffset(
  seedRole: SeedRole,
  presetId: PresetId,
  accentTone: AccentTone,
): number {
  const preset = PRESETS[presetId];
  switch (seedRole) {
    case "base":
      return preset.base[0].hueOffset;
    case "main":
      return preset.main[0].hueOffset;
    case "accent":
      return preset.accent.hueOffsets[accentTone];
    default:
      return seedRole satisfies never;
  }
}

function computeRoleLightnesses(
  seed: SeedColor,
  seedRole: SeedRole,
  presetId: PresetId,
): {
  readonly baseL: readonly [number, number];
  readonly mainL: readonly [number, number, number];
  readonly accentL: number;
} {
  const preset = PRESETS[presetId];
  const presetBaseGap = preset.base[1].l - preset.base[0].l;
  const presetMainGaps: readonly [number, number] = [
    preset.main[1].l - preset.main[0].l,
    preset.main[2].l - preset.main[0].l,
  ];

  if (seedRole === "base") {
    const base2Step =
      seed.l >= BASE_LIGHTNESS_PIVOT ? BASE_STEP_DARKER : BASE_STEP_LIGHTER;
    const base2L = clamp(
      blend(seed.l + base2Step, preset.base[1].l, 1 - PRESET_L_BLEND),
      SURFACE_L_MIN,
      SURFACE_L_MAX,
    );
    const mainAnchorL =
      seed.l < MAIN_CONTRAST_PIVOT
        ? blend(MAIN_ON_DARK_BASE_L + (MAIN_CONTRAST_PIVOT - seed.l) * 0.2, preset.main[0].l, 1 - PRESET_L_BLEND)
        : clamp(
            blend(seed.l + MAIN_ON_LIGHT_BASE_OFFSET, preset.main[0].l, 1 - PRESET_L_BLEND),
            SURFACE_L_MIN + 0.1,
            SURFACE_L_MAX - 0.08,
          );
    const accentTargetL =
      seed.l < ACCENT_CONTRAST_PIVOT
        ? clamp(mainAnchorL + 0.08, SURFACE_L_MIN, SURFACE_L_MAX)
        : clamp(blend(seed.l - 0.04, preset.accent.l, 1 - PRESET_L_BLEND), SURFACE_L_MIN, SURFACE_L_MAX);
    return {
      baseL: [seed.l, base2L],
      mainL: [
        clamp(mainAnchorL, SURFACE_L_MIN, SURFACE_L_MAX),
        clamp(mainAnchorL + presetMainGaps[0], SURFACE_L_MIN, SURFACE_L_MAX),
        clamp(mainAnchorL + presetMainGaps[1], SURFACE_L_MIN, SURFACE_L_MAX),
      ],
      accentL: accentTargetL,
    };
  }

  if (seedRole === "main") {
    const peerDirection = seed.l < MAIN_PEER_PIVOT ? MAIN_PEER_STEP_DARK : MAIN_PEER_STEP_LIGHT;
    const main2L = clamp(seed.l + peerDirection, SURFACE_L_MIN, SURFACE_L_MAX);
    const main3L = clamp(seed.l + peerDirection * 1.8, SURFACE_L_MIN, SURFACE_L_MAX);
    const rawBase1L =
      BASE_FROM_MAIN_HIGH_L -
      Math.max(0, seed.l - BASE_FROM_MAIN_REF_L) * BASE_FROM_MAIN_SLOPE;
    const base1L = clamp(
      blend(
        clamp(rawBase1L, BASE_FROM_MAIN_LOW_L, SURFACE_L_MAX),
        preset.base[0].l,
        1 - PRESET_L_BLEND,
      ),
      SURFACE_L_MIN,
      SURFACE_L_MAX,
    );
    const base2L = clamp(base1L + presetBaseGap, SURFACE_L_MIN, SURFACE_L_MAX);
    const accentL = clamp(
      blend(
        seed.l < ACCENT_CONTRAST_PIVOT
          ? seed.l + ACCENT_BRIGHT_OFFSET
          : seed.l + ACCENT_DEEP_OFFSET,
        preset.accent.l,
        1 - PRESET_L_BLEND,
      ),
      SURFACE_L_MIN,
      SURFACE_L_MAX,
    );
    return {
      baseL: [base1L, base2L],
      mainL: [seed.l, main2L, main3L],
      accentL,
    };
  }

  // seedRole === "accent"
  const mainAnchorL = clamp(
    blend(
      seed.l >= ACCENT_CONTRAST_PIVOT
        ? seed.l + MAIN_ON_LIGHT_BASE_OFFSET
        : seed.l + ACCENT_BRIGHT_OFFSET,
      preset.main[0].l,
      1 - PRESET_L_BLEND,
    ),
    SURFACE_L_MIN + 0.08,
    SURFACE_L_MAX - 0.06,
  );
  const rawBase1L =
    seed.l >= ACCENT_CONTRAST_PIVOT
      ? BASE_FROM_MAIN_HIGH_L - (seed.l - ACCENT_CONTRAST_PIVOT) * 0.45
      : BASE_FROM_MAIN_HIGH_L;
  const base1L = clamp(
    blend(rawBase1L, preset.base[0].l, 1 - PRESET_L_BLEND),
    SURFACE_L_MIN,
    SURFACE_L_MAX,
  );
  const base2L = clamp(base1L + presetBaseGap, SURFACE_L_MIN, SURFACE_L_MAX);
  return {
    baseL: [base1L, base2L],
    mainL: [
      mainAnchorL,
      clamp(mainAnchorL + presetMainGaps[0], SURFACE_L_MIN, SURFACE_L_MAX),
      clamp(mainAnchorL + presetMainGaps[1], SURFACE_L_MIN, SURFACE_L_MAX),
    ],
    accentL: seed.l,
  };
}

function targetChroma(
  seedChroma: number,
  presetChroma: number,
  sameRole: boolean,
  scale: number,
): number {
  const weight = sameRole ? SAME_ROLE_CHROMA_WEIGHT : OTHER_ROLE_CHROMA_WEIGHT;
  return clamp(
    blend(seedChroma * scale, presetChroma, weight),
    CHROMA_FLOOR_SURFACE,
    SURFACE_C_MAX,
  );
}

/**
 * 選んだ 1 色（L・C・H）と役割を起点に、残り 8 色の色相・明度・彩度を計算し直す。
 * 指定役割の先頭スロットは選んだ 1 色の HEX のまま固定し、全 9 色で禁止エリア制約を保つ。
 */
export function generateSeededPalette(
  seed: SeedColor,
  seedRole: SeedRole,
  presetId: PresetId,
  accentTone: AccentTone,
): Palette {
  const preset = PRESETS[presetId];
  const offset = seedRoleHueOffset(seedRole, presetId, accentTone);
  const virtualBaseHue = normalizeBaseHue(seed.h - offset);
  const { baseL, mainL, accentL } = computeRoleLightnesses(seed, seedRole, presetId);
  const [shadowPrimary, shadowSecondary] = planShadowTargets(virtualBaseHue, presetId);

  const shadowLShift = (seed.l - BASE_LIGHTNESS_PIVOT) * SHADOW_LIGHTNESS_SHIFT_SCALE;
  const shadowC = clamp(
    blend(seed.c, preset.shadow.c, SHADOW_CHROMA_WEIGHT),
    CHROMA_FLOOR_SHADOW,
    SHADOW_C_MAX,
  );

  const mainChromaScale =
    seedRole === "accent" ? MAIN_FROM_ACCENT_CHROMA_SCALE : 1;
  const accentChromaScale = seedRole === "accent" ? 1 : ACCENT_CHROMA_BOOST;

  const targets: Record<ColorId, TargetColor> = {
    "base-1": {
      id: "base-1",
      role: "base",
      l: baseL[0],
      c: targetChroma(seed.c, preset.base[0].c, seedRole === "base", BASE_CHROMA_SCALE),
      h: normalizeHueDegrees(virtualBaseHue + preset.base[0].hueOffset),
      chromaFloor: CHROMA_FLOOR_SURFACE,
      rescuesLightness: true,
    },
    "base-2": {
      id: "base-2",
      role: "base",
      l: baseL[1],
      c: targetChroma(seed.c, preset.base[1].c, seedRole === "base", BASE_CHROMA_SCALE),
      h: normalizeHueDegrees(virtualBaseHue + preset.base[1].hueOffset),
      chromaFloor: CHROMA_FLOOR_SURFACE,
      rescuesLightness: true,
    },
    "main-1": {
      id: "main-1",
      role: "main",
      l: mainL[0],
      c: targetChroma(seed.c, preset.main[0].c, seedRole === "main", mainChromaScale),
      h: normalizeHueDegrees(virtualBaseHue + preset.main[0].hueOffset),
      chromaFloor: CHROMA_FLOOR_SURFACE,
      rescuesLightness: true,
    },
    "main-2": {
      id: "main-2",
      role: "main",
      l: mainL[1],
      c: targetChroma(seed.c, preset.main[1].c, seedRole === "main", mainChromaScale),
      h: normalizeHueDegrees(virtualBaseHue + preset.main[1].hueOffset),
      chromaFloor: CHROMA_FLOOR_SURFACE,
      rescuesLightness: true,
    },
    "main-3": {
      id: "main-3",
      role: "main",
      l: mainL[2],
      c: targetChroma(seed.c, preset.main[2].c, seedRole === "main", mainChromaScale),
      h: normalizeHueDegrees(virtualBaseHue + preset.main[2].hueOffset),
      chromaFloor: CHROMA_FLOOR_SURFACE,
      rescuesLightness: true,
    },
    "accent-1": {
      id: "accent-1",
      role: "accent",
      l: accentL,
      c: targetChroma(seed.c, preset.accent.c, seedRole === "accent", accentChromaScale),
      h: normalizeHueDegrees(virtualBaseHue + preset.accent.hueOffsets[accentTone]),
      chromaFloor: CHROMA_FLOOR_SURFACE,
      rescuesLightness: true,
    },
    "shadow-1": {
      id: "shadow-1",
      role: "shadow",
      l: clamp(shadowPrimary.l + shadowLShift, SHADOW_L_MIN, SHADOW_L_MAX),
      c: shadowC,
      h: shadowPrimary.h,
      chromaFloor: CHROMA_FLOOR_SHADOW,
      rescuesLightness: true,
    },
    "shadow-2": {
      id: "shadow-2",
      role: "shadow",
      l: clamp(shadowSecondary.l + shadowLShift, SHADOW_L_MIN, SHADOW_L_MAX),
      c: shadowC,
      h: shadowSecondary.h,
      chromaFloor: CHROMA_FLOOR_SHADOW,
      rescuesLightness: true,
    },
    "highlight-1": {
      id: "highlight-1",
      role: "highlight",
      l: preset.highlight.l,
      c: preset.highlight.c,
      h: normalizeHueDegrees(virtualBaseHue),
      chromaFloor: 0,
      rescuesLightness: false,
    },
  };

  const pinnedId = SEED_PINNED_COLOR_ID[seedRole];
  const pinnedHex = oklchToHex(seed);

  return COLOR_IDS.map((id) => {
    if (id === pinnedId) {
      const [, number = ""] = id.split("-");
      return {
        id,
        role: seedRole,
        label: `${ROLE_LABELS[seedRole]} ${number}`,
        oklch: { l: seed.l, c: seed.c, h: seed.h },
        hex: pinnedHex,
      };
    }
    return toPaletteColor(targets[id]);
  });
}
