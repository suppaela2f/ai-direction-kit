/**
 * パレットの型と名前。全モジュールはこの名前で値をやり取りする。
 * 取り違えると困る値（HEX・色相・面積比）は、検査関数を通したときだけ作れる型にする（T2）。
 */

/** `/^#[0-9A-F]{6}$/` を通したときだけ作れる HEX 色。 */
export type HexColor = string & { readonly __brand: "HexColor" };

/** OKLCH の座標。L は 0〜1、C は 0〜0.4、H は 0〜360°。 */
export type Oklch = {
  readonly l: number;
  readonly c: number;
  readonly h: number;
};

/** パレットの役割。画面の言い換えを許さない（design 観点 8）。 */
export type Role = "base" | "main" | "accent" | "shadow" | "highlight";

export const ROLE_LABELS: Record<Role, string> = {
  base: "ベース",
  main: "メイン",
  accent: "アクセント",
  shadow: "影",
  highlight: "ハイライト",
};

export type ColorId =
  | "base-1"
  | "base-2"
  | "main-1"
  | "main-2"
  | "main-3"
  | "accent-1"
  | "shadow-1"
  | "shadow-2"
  | "highlight-1";

/** 生成・表示・出力で共通の固定順。 */
export const COLOR_IDS: readonly ColorId[] = [
  "base-1",
  "base-2",
  "main-1",
  "main-2",
  "main-3",
  "accent-1",
  "shadow-1",
  "shadow-2",
  "highlight-1",
];

export type PaletteColor = {
  readonly id: ColorId;
  readonly role: Role;
  readonly label: string;
  readonly oklch: Oklch;
  readonly hex: HexColor;
};

/** 常に 9 件、`COLOR_IDS` の順。 */
export type Palette = readonly PaletteColor[];

export type PresetId =
  | "picture-book-fresh"
  | "neon-night"
  | "tropical"
  | "nordic-pop";

/** アクセントの色相をベースからどちらへ振るか（design 問 2）。 */
export type AccentTone = "contrast" | "harmonious";

/** 「1 色から作る」で固定できる役割。影とハイライトは固定しない。 */
export type SeedRole = Extract<Role, "base" | "main" | "accent">;

/** パレットの作り方。 */
export type PaletteMode = "auto" | "pick";

export const PALETTE_MODES: readonly PaletteMode[] = ["auto", "pick"];

export const PALETTE_MODE_LABELS: Record<PaletteMode, string> = {
  auto: "おまかせ",
  pick: "1 色から作る",
};

/** 役割選択の並び順。 */
export const SEED_ROLES: readonly SeedRole[] = ["base", "main", "accent"];

/** `normalizeBaseHue` を通したときだけ作れる 0〜359 の整数。 */
export type BaseHue = number & { readonly __brand: "BaseHue" };

/** 色相スライダーの範囲。ベース色相とピッカーの両方が使う。 */
export const HUE_MIN = 0;
export const HUE_MAX = 359;
export const HUE_STEP = 1;

export const DEFAULT_BASE_HUE = 210;

/** 影の目標値（L の救済の前）。 */
export type ShadowTarget = {
  readonly l: number;
  readonly h: number;
};

const HEX_COLOR_PATTERN = /^#[0-9A-F]{6}$/;

/** 外から来た文字列を HEX として受け取る唯一の入口。 */
export function parseHexColor(text: string): HexColor | undefined {
  if (!HEX_COLOR_PATTERN.test(text)) {
    return undefined;
  }
  return text as HexColor;
}

/**
 * 役割で色を引く。9 件の固定順は生成側が保証するため、
 * 見つからない場合は程序の誤りとして例外にする。
 */
export function paletteColor(palette: Palette, id: ColorId): PaletteColor {
  const color = palette.find((candidate) => candidate.id === id);
  if (color === undefined) {
    throw new Error(`パレットに ${id} がありません`);
  }
  return color;
}
