import type { AccentTone, PresetId } from "./types";

/** 色相オフセット・明度・彩度を持つ面 1 つ分の目標値。 */
export type PresetSurface = {
  readonly hueOffset: number;
  readonly l: number;
  readonly c: number;
};

/**
 * アクセントはベース色相からの線形オフセットで振る。
 * 補色系と類似色相の 2 択（design 問 2 の補足採用）。
 */
export type PresetAccent = {
  readonly hueOffsets: Record<AccentTone, number>;
  readonly l: number;
  readonly c: number;
};

/** 影は青〜紫帯の外ではこの既定値を使う。 */
export type PresetShadow = {
  readonly hueA: number;
  readonly hueB: number;
  readonly lA: number;
  readonly lB: number;
  readonly c: number;
};

export type PresetHighlight = {
  readonly l: number;
  readonly c: number;
};

export type PresetParams = {
  readonly base: readonly [PresetSurface, PresetSurface];
  readonly main: readonly [PresetSurface, PresetSurface, PresetSurface];
  readonly accent: PresetAccent;
  readonly shadow: PresetShadow;
  readonly highlight: PresetHighlight;
};

export const PRESET_IDS: readonly PresetId[] = [
  "picture-book-fresh",
  "neon-night",
  "tropical",
  "nordic-pop",
];

export const PRESET_LABELS: Record<PresetId, string> = {
  "picture-book-fresh": "絵本風・爽やか",
  "neon-night": "ネオン・ナイトポップ",
  tropical: "トロピカル",
  "nordic-pop": "北欧ポップ",
};

export const DEFAULT_PRESET_ID: PresetId = "picture-book-fresh";

export const ACCENT_TONES: readonly AccentTone[] = ["contrast", "harmonious"];

export const ACCENT_TONE_LABELS: Record<AccentTone, string> = {
  contrast: "補色系",
  harmonious: "類似色相",
};

export const DEFAULT_ACCENT_TONE: AccentTone = "contrast";

/** final spec「T2」の表。オフセットは度、L と C は OKLCH の目標値。 */
export const PRESETS: Record<PresetId, PresetParams> = {
  "picture-book-fresh": {
    base: [
      { hueOffset: 0, l: 0.9, c: 0.09 },
      { hueOffset: 25, l: 0.82, c: 0.11 },
    ],
    main: [
      { hueOffset: 120, l: 0.8, c: 0.15 },
      { hueOffset: 150, l: 0.74, c: 0.16 },
      { hueOffset: 240, l: 0.7, c: 0.15 },
    ],
    accent: { hueOffsets: { contrast: 195, harmonious: 50 }, l: 0.88, c: 0.17 },
    shadow: { hueA: 250, hueB: 268, lA: 0.46, lB: 0.42, c: 0.13 },
    highlight: { l: 0.97, c: 0.014 },
  },
  "neon-night": {
    base: [
      { hueOffset: 0, l: 0.34, c: 0.15 },
      { hueOffset: -40, l: 0.48, c: 0.17 },
    ],
    main: [
      { hueOffset: 120, l: 0.78, c: 0.22 },
      { hueOffset: 150, l: 0.72, c: 0.24 },
      { hueOffset: 240, l: 0.7, c: 0.24 },
    ],
    accent: { hueOffsets: { contrast: 180, harmonious: 60 }, l: 0.9, c: 0.22 },
    shadow: { hueA: 270, hueB: 278, lA: 0.44, lB: 0.4, c: 0.18 },
    highlight: { l: 0.96, c: 0.022 },
  },
  tropical: {
    base: [
      { hueOffset: 0, l: 0.86, c: 0.13 },
      { hueOffset: 35, l: 0.76, c: 0.16 },
    ],
    main: [
      { hueOffset: 110, l: 0.78, c: 0.19 },
      { hueOffset: 160, l: 0.72, c: 0.2 },
      { hueOffset: 220, l: 0.68, c: 0.19 },
    ],
    accent: { hueOffsets: { contrast: 210, harmonious: 45 }, l: 0.86, c: 0.2 },
    shadow: { hueA: 235, hueB: 255, lA: 0.47, lB: 0.43, c: 0.14 },
    highlight: { l: 0.965, c: 0.02 },
  },
  "nordic-pop": {
    base: [
      { hueOffset: 0, l: 0.92, c: 0.075 },
      { hueOffset: -35, l: 0.8, c: 0.11 },
    ],
    main: [
      { hueOffset: 125, l: 0.76, c: 0.13 },
      { hueOffset: 145, l: 0.7, c: 0.14 },
      { hueOffset: 235, l: 0.68, c: 0.13 },
    ],
    accent: { hueOffsets: { contrast: 200, harmonious: 55 }, l: 0.9, c: 0.16 },
    shadow: { hueA: 225, hueB: 245, lA: 0.48, lB: 0.44, c: 0.1 },
    highlight: { l: 0.975, c: 0.01 },
  },
};
