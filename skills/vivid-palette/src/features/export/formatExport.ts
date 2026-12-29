import type { Palette } from "../palette/types";

const LINE_SEPARATOR = "\n";

/** 9 色の HEX を改行でつなぐ。末尾に改行を付けない（AC-07）。 */
export function formatHexList(palette: Palette): string {
  return palette.map((color) => color.hex).join(LINE_SEPARATOR);
}

/** design「パレット一覧とエクスポート」の CSS 変数 11 行。末尾に改行を付けない。 */
export function formatCssVariables(palette: Palette): string {
  const variables = palette.map(
    (color) => `  --palette-${color.id}: ${color.hex};`,
  );
  return [":root {", ...variables, "}"].join(LINE_SEPARATOR);
}
