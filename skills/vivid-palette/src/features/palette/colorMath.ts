import type { HexColor, Oklch } from "./types";
import { parseHexColor } from "./types";

/**
 * OKLCH ⇔ sRGB の変換。行列は CSS Color 4 の OKLab の定義に従い、
 * sRGB 線形と LMS の間を直接つなぐ合成済みの行列（Ottosson）を使う。
 */

const LINEAR_SRGB_TO_LMS: readonly (readonly [number, number, number])[] = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];

const LMS_TO_OKLAB: readonly (readonly [number, number, number])[] = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];

const OKLAB_TO_LMS: readonly (readonly [number, number, number])[] = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
];

const LMS_TO_LINEAR_SRGB: readonly (readonly [number, number, number])[] = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];

/** ガマット判定で許す誤差。 */
export const GAMUT_EPSILON = 1e-7;
/** 二分探索の反復上限（design「OKLCH コアロジック」）。 */
export const GAMUT_MAX_ITERATIONS = 32;
/** 二分探索の終了条件（C の区間幅）。 */
export const GAMUT_CHROMA_TOLERANCE = 1e-6;

const SRGB_ENCODE_THRESHOLD = 0.0031308;
const SRGB_ENCODE_SCALE = 12.92;
const SRGB_ENCODE_OFFSET = 0.055;
const SRGB_ENCODE_POWER = 1.055;
const SRGB_ENCODE_EXPONENT = 1 / 2.4;

const SRGB_DECODE_THRESHOLD = 0.04045;
const SRGB_DECODE_SCALE = 12.92;
const SRGB_DECODE_OFFSET = 0.055;
const SRGB_DECODE_POWER = 1.055;
const SRGB_DECODE_EXPONENT = 2.4;

const BYTE_MAX = 255;
const DEGREES_IN_CIRCLE = 360;
const RADIANS_PER_DEGREE = Math.PI / 180;

/** WCAG 2 の相対輝度で使う係数。 */
const LUMINANCE_RED = 0.2126;
const LUMINANCE_GREEN = 0.7152;
const LUMINANCE_BLUE = 0.0722;
const WCAG_DARK_THRESHOLD = 0.03928;

type Vector3 = readonly [number, number, number];

function multiply(
  matrix: readonly (readonly [number, number, number])[],
  vector: Vector3,
): Vector3 {
  const row0 = matrix[0];
  const row1 = matrix[1];
  const row2 = matrix[2];
  if (row0 === undefined || row1 === undefined || row2 === undefined) {
    throw new Error("行列の行数が 3 ではありません");
  }
  const [x, y, z] = vector;
  return [
    row0[0] * x + row0[1] * y + row0[2] * z,
    row1[0] * x + row1[1] * y + row1[2] * z,
    row2[0] * x + row2[1] * y + row2[2] * z,
  ];
}

function encodeGamma(channel: number): number {
  if (channel <= SRGB_ENCODE_THRESHOLD) {
    return SRGB_ENCODE_SCALE * channel;
  }
  return (
    SRGB_ENCODE_POWER * Math.pow(channel, SRGB_ENCODE_EXPONENT) -
    SRGB_ENCODE_OFFSET
  );
}

function decodeGamma(channel: number): number {
  if (channel <= SRGB_DECODE_THRESHOLD) {
    return channel / SRGB_DECODE_SCALE;
  }
  return Math.pow(
    (channel + SRGB_DECODE_OFFSET) / SRGB_DECODE_POWER,
    SRGB_DECODE_EXPONENT,
  );
}

function hexToChannels(hex: HexColor): Vector3 {
  const red = Number.parseInt(hex.slice(1, 3), 16) / BYTE_MAX;
  const green = Number.parseInt(hex.slice(3, 5), 16) / BYTE_MAX;
  const blue = Number.parseInt(hex.slice(5, 7), 16) / BYTE_MAX;
  return [red, green, blue];
}

/** OKLCH を sRGB の線形値へ変換する（ガマット外の値もそのまま返す）。 */
export function oklchToLinearSrgb(color: Oklch): Vector3 {
  const hueRadians = color.h * RADIANS_PER_DEGREE;
  const a = color.c * Math.cos(hueRadians);
  const b = color.c * Math.sin(hueRadians);
  const [lPrime, mPrime, sPrime] = multiply(OKLAB_TO_LMS, [color.l, a, b]);
  const long = Math.pow(lPrime, 3);
  const medium = Math.pow(mPrime, 3);
  const short = Math.pow(sPrime, 3);
  return multiply(LMS_TO_LINEAR_SRGB, [long, medium, short]);
}

/** sRGB の色域内に収まっているか。 */
export function isInSrgbGamut(color: Oklch): boolean {
  const channels = oklchToLinearSrgb(color);
  return channels.every(
    (channel) => channel >= -GAMUT_EPSILON && channel <= 1 + GAMUT_EPSILON,
  );
}

/**
 * CSS Color 4 の考え方にならい、L と H を固定して C を二分探索で縮める。
 * 返す C は常に色域の内側の端にする。
 */
export function mapToSrgbGamut(color: Oklch): {
  readonly oklch: Oklch;
  readonly iterations: number;
} {
  if (isInSrgbGamut(color)) {
    return { oklch: color, iterations: 0 };
  }

  let inside = 0;
  let outside = color.c;
  let iterations = 0;
  while (
    iterations < GAMUT_MAX_ITERATIONS &&
    outside - inside > GAMUT_CHROMA_TOLERANCE
  ) {
    iterations += 1;
    const middle = (inside + outside) / 2;
    if (isInSrgbGamut({ l: color.l, c: middle, h: color.h })) {
      inside = middle;
    } else {
      outside = middle;
    }
  }
  return { oklch: { l: color.l, c: inside, h: color.h }, iterations };
}

/** 明度での最大彩度を測るときの探査値。 */
export const MAX_CHROMA_PROBE = 0.4;

/**
 * その明度・色相で sRGB の内側に収まる最大の彩度。
 * ピッカーの有効幅と 2D 面の切り抜き、パレット生成の明度救済が使う。
 */
export function maxSrgbChroma(lightness: number, hue: number): number {
  return mapToSrgbGamut({ l: lightness, c: MAX_CHROMA_PROBE, h: hue }).oklch.c;
}

/** OKLCH を大文字の `#RRGGBB` にする。呼び出し側が先にガマットマッピングを通す。 */
export function oklchToHex(color: Oklch): HexColor {
  const channels = oklchToLinearSrgb(color).map((channel) =>
    Math.min(1, Math.max(0, encodeGamma(channel))),
  );
  const [red = 0, green = 0, blue = 0] = channels;
  const hex = `#${toHexByte(red)}${toHexByte(green)}${toHexByte(blue)}`;
  const parsed = parseHexColor(hex);
  if (parsed === undefined) {
    throw new Error(`HEX に変換できませんでした: ${hex}`);
  }
  return parsed;
}

function toHexByte(channel: number): string {
  const byte = Math.min(BYTE_MAX, Math.max(0, Math.round(channel * BYTE_MAX)));
  return byte.toString(16).toUpperCase().padStart(2, "0");
}

/** HEX を OKLCH へ逆算する。AC-02・AC-06・AC-11 の判定に使う。 */
export function hexToOklch(hex: HexColor): Oklch {
  const [red, green, blue] = hexToChannels(hex).map(decodeGamma);
  const [redLinear = 0, greenLinear = 0, blueLinear = 0] = [
    red,
    green,
    blue,
  ];
  const [long, medium, short] = multiply(LINEAR_SRGB_TO_LMS, [
    redLinear,
    greenLinear,
    blueLinear,
  ]);
  const [lightness, a, b] = multiply(LMS_TO_OKLAB, [
    Math.cbrt(long),
    Math.cbrt(medium),
    Math.cbrt(short),
  ]);
  const hue =
    ((Math.atan2(b, a) / RADIANS_PER_DEGREE) % DEGREES_IN_CIRCLE +
      DEGREES_IN_CIRCLE) %
    DEGREES_IN_CIRCLE;
  return { l: lightness, c: Math.hypot(a, b), h: hue };
}

/** WCAG 2 の相対輝度。 */
export function relativeLuminance(hex: HexColor): number {
  const channels = hexToChannels(hex).map((channel) =>
    channel <= WCAG_DARK_THRESHOLD
      ? channel / SRGB_DECODE_SCALE
      : Math.pow(
          (channel + SRGB_DECODE_OFFSET) / SRGB_DECODE_POWER,
          SRGB_DECODE_EXPONENT,
        ),
  );
  const [red = 0, green = 0, blue = 0] = channels;
  return LUMINANCE_RED * red + LUMINANCE_GREEN * green + LUMINANCE_BLUE * blue;
}
