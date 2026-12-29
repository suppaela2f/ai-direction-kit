#!/usr/bin/env node
import { parseArgs } from "node:util";
// src/features/export/formatExport.ts
var LINE_SEPARATOR = "\n";
/** 9 色の HEX を改行でつなぐ。末尾に改行を付けない（AC-07）。 */
function formatHexList(palette) {
	return palette.map((color) => color.hex).join(LINE_SEPARATOR);
}
/** design「パレット一覧とエクスポート」の CSS 変数 11 行。末尾に改行を付けない。 */
function formatCssVariables(palette) {
	return [
		":root {",
		...palette.map((color) => `  --palette-${color.id}: ${color.hex};`),
		"}"
	].join(LINE_SEPARATOR);
}
// src/features/palette/types.ts
var ROLE_LABELS = {
	base: "ベース",
	main: "メイン",
	accent: "アクセント",
	shadow: "影",
	highlight: "ハイライト"
};
/** 生成・表示・出力で共通の固定順。 */
var COLOR_IDS = [
	"base-1",
	"base-2",
	"main-1",
	"main-2",
	"main-3",
	"accent-1",
	"shadow-1",
	"shadow-2",
	"highlight-1"
];
/** 役割選択の並び順。 */
var SEED_ROLES = [
	"base",
	"main",
	"accent"
];
var HEX_COLOR_PATTERN = /^#[0-9A-F]{6}$/;
/** 外から来た文字列を HEX として受け取る唯一の入口。 */
function parseHexColor(text) {
	if (!HEX_COLOR_PATTERN.test(text)) return;
	return text;
}
// src/features/palette/colorMath.ts
/**
* OKLCH ⇔ sRGB の変換。行列は CSS Color 4 の OKLab の定義に従い、
* sRGB 線形と LMS の間を直接つなぐ合成済みの行列（Ottosson）を使う。
*/
var LINEAR_SRGB_TO_LMS = [
	[
		.4122214708,
		.5363325363,
		.0514459929
	],
	[
		.2119034982,
		.6806995451,
		.1073969566
	],
	[
		.0883024619,
		.2817188376,
		.6299787005
	]
];
var LMS_TO_OKLAB = [
	[
		.2104542553,
		.793617785,
		-.0040720468
	],
	[
		1.9779984951,
		-2.428592205,
		.4505937099
	],
	[
		.0259040371,
		.7827717662,
		-.808675766
	]
];
var OKLAB_TO_LMS = [
	[
		1,
		.3963377774,
		.2158037573
	],
	[
		1,
		-.1055613458,
		-.0638541728
	],
	[
		1,
		-.0894841775,
		-1.291485548
	]
];
var LMS_TO_LINEAR_SRGB = [
	[
		4.0767416621,
		-3.3077115913,
		.2309699292
	],
	[
		-1.2684380046,
		2.6097574011,
		-.3413193965
	],
	[
		-.0041960863,
		-.7034186147,
		1.707614701
	]
];
var SRGB_ENCODE_THRESHOLD = .0031308;
var SRGB_ENCODE_SCALE = 12.92;
var SRGB_ENCODE_OFFSET = .055;
var SRGB_ENCODE_POWER = 1.055;
var SRGB_ENCODE_EXPONENT = 1 / 2.4;
var SRGB_DECODE_THRESHOLD = .04045;
var SRGB_DECODE_SCALE = 12.92;
var SRGB_DECODE_OFFSET = .055;
var SRGB_DECODE_POWER = 1.055;
var SRGB_DECODE_EXPONENT = 2.4;
var BYTE_MAX = 255;
var DEGREES_IN_CIRCLE = 360;
var RADIANS_PER_DEGREE = Math.PI / 180;
function multiply(matrix, vector) {
	const row0 = matrix[0];
	const row1 = matrix[1];
	const row2 = matrix[2];
	if (row0 === void 0 || row1 === void 0 || row2 === void 0) throw new Error("行列の行数が 3 ではありません");
	const [x, y, z] = vector;
	return [
		row0[0] * x + row0[1] * y + row0[2] * z,
		row1[0] * x + row1[1] * y + row1[2] * z,
		row2[0] * x + row2[1] * y + row2[2] * z
	];
}
function encodeGamma(channel) {
	if (channel <= SRGB_ENCODE_THRESHOLD) return SRGB_ENCODE_SCALE * channel;
	return SRGB_ENCODE_POWER * Math.pow(channel, SRGB_ENCODE_EXPONENT) - SRGB_ENCODE_OFFSET;
}
function decodeGamma(channel) {
	if (channel <= SRGB_DECODE_THRESHOLD) return channel / SRGB_DECODE_SCALE;
	return Math.pow((channel + SRGB_DECODE_OFFSET) / SRGB_DECODE_POWER, SRGB_DECODE_EXPONENT);
}
function hexToChannels(hex) {
	return [
		Number.parseInt(hex.slice(1, 3), 16) / BYTE_MAX,
		Number.parseInt(hex.slice(3, 5), 16) / BYTE_MAX,
		Number.parseInt(hex.slice(5, 7), 16) / BYTE_MAX
	];
}
/** OKLCH を sRGB の線形値へ変換する（ガマット外の値もそのまま返す）。 */
function oklchToLinearSrgb(color) {
	const hueRadians = color.h * RADIANS_PER_DEGREE;
	const a = color.c * Math.cos(hueRadians);
	const b = color.c * Math.sin(hueRadians);
	const [lPrime, mPrime, sPrime] = multiply(OKLAB_TO_LMS, [
		color.l,
		a,
		b
	]);
	return multiply(LMS_TO_LINEAR_SRGB, [
		Math.pow(lPrime, 3),
		Math.pow(mPrime, 3),
		Math.pow(sPrime, 3)
	]);
}
/** sRGB の色域内に収まっているか。 */
function isInSrgbGamut(color) {
	return oklchToLinearSrgb(color).every((channel) => channel >= -1e-7 && channel <= 1.0000001);
}
/**
* CSS Color 4 の考え方にならい、L と H を固定して C を二分探索で縮める。
* 返す C は常に色域の内側の端にする。
*/
function mapToSrgbGamut(color) {
	if (isInSrgbGamut(color)) return {
		oklch: color,
		iterations: 0
	};
	let inside = 0;
	let outside = color.c;
	let iterations = 0;
	while (iterations < 32 && outside - inside > 1e-6) {
		iterations += 1;
		const middle = (inside + outside) / 2;
		if (isInSrgbGamut({
			l: color.l,
			c: middle,
			h: color.h
		})) inside = middle;
		else outside = middle;
	}
	return {
		oklch: {
			l: color.l,
			c: inside,
			h: color.h
		},
		iterations
	};
}
/** 明度での最大彩度を測るときの探査値。 */
var MAX_CHROMA_PROBE = .4;
/**
* その明度・色相で sRGB の内側に収まる最大の彩度。
* ピッカーの有効幅と 2D 面の切り抜き、パレット生成の明度救済が使う。
*/
function maxSrgbChroma(lightness, hue) {
	return mapToSrgbGamut({
		l: lightness,
		c: MAX_CHROMA_PROBE,
		h: hue
	}).oklch.c;
}
/** OKLCH を大文字の `#RRGGBB` にする。呼び出し側が先にガマットマッピングを通す。 */
function oklchToHex(color) {
	const [red = 0, green = 0, blue = 0] = oklchToLinearSrgb(color).map((channel) => Math.min(1, Math.max(0, encodeGamma(channel))));
	const hex = `#${toHexByte(red)}${toHexByte(green)}${toHexByte(blue)}`;
	const parsed = parseHexColor(hex);
	if (parsed === void 0) throw new Error(`HEX に変換できませんでした: ${hex}`);
	return parsed;
}
function toHexByte(channel) {
	return Math.min(BYTE_MAX, Math.max(0, Math.round(channel * BYTE_MAX))).toString(16).toUpperCase().padStart(2, "0");
}
/** HEX を OKLCH へ逆算する。AC-02・AC-06・AC-11 の判定に使う。 */
function hexToOklch(hex) {
	const [red, green, blue] = hexToChannels(hex).map(decodeGamma);
	const [redLinear = 0, greenLinear = 0, blueLinear = 0] = [
		red,
		green,
		blue
	];
	const [long, medium, short] = multiply(LINEAR_SRGB_TO_LMS, [
		redLinear,
		greenLinear,
		blueLinear
	]);
	const [lightness, a, b] = multiply(LMS_TO_OKLAB, [
		Math.cbrt(long),
		Math.cbrt(medium),
		Math.cbrt(short)
	]);
	const hue = (Math.atan2(b, a) / RADIANS_PER_DEGREE % DEGREES_IN_CIRCLE + DEGREES_IN_CIRCLE) % DEGREES_IN_CIRCLE;
	return {
		l: lightness,
		c: Math.hypot(a, b),
		h: hue
	};
}
// src/features/palette/normalizeInput.ts
var HUE_RANGE = 360;
/**
* 範囲外・異常な色相を 0〜359 の整数へ正規化する（design「範囲外入力の正規化」）。
* ブランド型はこの関数だけで作る（T2）。
*/
function normalizeBaseHue(input) {
	if (!Number.isFinite(input)) return 210;
	return (Math.round(input) % HUE_RANGE + HUE_RANGE) % HUE_RANGE;
}
/** 割合の色相（小数）を [0, 360) へ折り返す。`normalizeBaseHue` と違い整数に丸めない。 */
function normalizeHueDegrees(degrees) {
	return (degrees % HUE_RANGE + HUE_RANGE) % HUE_RANGE;
}
// src/features/palette/presets.ts
var PRESET_IDS = [
	"picture-book-fresh",
	"neon-night",
	"tropical",
	"nordic-pop"
];
var PRESET_LABELS = {
	"picture-book-fresh": "絵本風・爽やか",
	"neon-night": "ネオン・ナイトポップ",
	tropical: "トロピカル",
	"nordic-pop": "北欧ポップ"
};
var DEFAULT_PRESET_ID = "picture-book-fresh";
var ACCENT_TONES = ["contrast", "harmonious"];
var DEFAULT_ACCENT_TONE = "contrast";
/** final spec「T2」の表。オフセットは度、L と C は OKLCH の目標値。 */
var PRESETS = {
	"picture-book-fresh": {
		base: [{
			hueOffset: 0,
			l: .9,
			c: .09
		}, {
			hueOffset: 25,
			l: .82,
			c: .11
		}],
		main: [
			{
				hueOffset: 120,
				l: .8,
				c: .15
			},
			{
				hueOffset: 150,
				l: .74,
				c: .16
			},
			{
				hueOffset: 240,
				l: .7,
				c: .15
			}
		],
		accent: {
			hueOffsets: {
				contrast: 195,
				harmonious: 50
			},
			l: .88,
			c: .17
		},
		shadow: {
			hueA: 250,
			hueB: 268,
			lA: .46,
			lB: .42,
			c: .13
		},
		highlight: {
			l: .97,
			c: .014
		}
	},
	"neon-night": {
		base: [{
			hueOffset: 0,
			l: .34,
			c: .15
		}, {
			hueOffset: -40,
			l: .48,
			c: .17
		}],
		main: [
			{
				hueOffset: 120,
				l: .78,
				c: .22
			},
			{
				hueOffset: 150,
				l: .72,
				c: .24
			},
			{
				hueOffset: 240,
				l: .7,
				c: .24
			}
		],
		accent: {
			hueOffsets: {
				contrast: 180,
				harmonious: 60
			},
			l: .9,
			c: .22
		},
		shadow: {
			hueA: 270,
			hueB: 278,
			lA: .44,
			lB: .4,
			c: .18
		},
		highlight: {
			l: .96,
			c: .022
		}
	},
	tropical: {
		base: [{
			hueOffset: 0,
			l: .86,
			c: .13
		}, {
			hueOffset: 35,
			l: .76,
			c: .16
		}],
		main: [
			{
				hueOffset: 110,
				l: .78,
				c: .19
			},
			{
				hueOffset: 160,
				l: .72,
				c: .2
			},
			{
				hueOffset: 220,
				l: .68,
				c: .19
			}
		],
		accent: {
			hueOffsets: {
				contrast: 210,
				harmonious: 45
			},
			l: .86,
			c: .2
		},
		shadow: {
			hueA: 235,
			hueB: 255,
			lA: .47,
			lB: .43,
			c: .14
		},
		highlight: {
			l: .965,
			c: .02
		}
	},
	"nordic-pop": {
		base: [{
			hueOffset: 0,
			l: .92,
			c: .075
		}, {
			hueOffset: -35,
			l: .8,
			c: .11
		}],
		main: [
			{
				hueOffset: 125,
				l: .76,
				c: .13
			},
			{
				hueOffset: 145,
				l: .7,
				c: .14
			},
			{
				hueOffset: 235,
				l: .68,
				c: .13
			}
		],
		accent: {
			hueOffsets: {
				contrast: 200,
				harmonious: 55
			},
			l: .9,
			c: .16
		},
		shadow: {
			hueA: 225,
			hueB: 245,
			lA: .48,
			lB: .44,
			c: .1
		},
		highlight: {
			l: .975,
			c: .01
		}
	}
};
// src/features/palette/generatePalette.ts
/** 彩度の下限。AC-02 の下限（0.06・0.08）に 0.01 の余裕を持たせる。 */
var CHROMA_FLOOR_SURFACE = .07;
var CHROMA_FLOOR_SHADOW = .09;
var LIGHTNESS_RESCUE_STEP = .02;
var LIGHTNESS_RESCUE_MAX_STEPS = 40;
var LIGHTNESS_MIN = .3;
var LIGHTNESS_MAX = .95;
/** 青〜紫帯のベースで影を離す規則（決定 問 1 A）。 */
var SHADOW_BLUE_FROM = 200;
var SHADOW_BLUE_TO = 280;
var SHADOW_BLUE_SPLIT = 240;
var SHADOW_SHIFT_PRIMARY = 45;
var SHADOW_SHIFT_SECONDARY = 30;
var SHADOW_HUE_MIN = 205;
var SHADOW_HUE_MAX = 280;
var SHADOW_OFFSET_DELTA_L = .04;
/**
* 影 2 色の目標値（L の救済の前）。ベースが青〜紫帯（200°〜280°）のときは、
* 帯の中でベースから離れる側へ色相をずらし、明度も 0.04 下げて差を広げる。
*/
function planShadowTargets(baseHue, presetId) {
	const { shadow } = PRESETS[presetId];
	if (baseHue >= SHADOW_BLUE_FROM && baseHue <= SHADOW_BLUE_TO) {
		const shiftsAway = baseHue <= SHADOW_BLUE_SPLIT ? 1 : -1;
		const primary = baseHue + shiftsAway * SHADOW_SHIFT_PRIMARY;
		const secondary = baseHue + shiftsAway * SHADOW_SHIFT_SECONDARY;
		return [{
			l: shadow.lA - SHADOW_OFFSET_DELTA_L,
			h: Math.min(SHADOW_HUE_MAX, Math.max(SHADOW_HUE_MIN, primary))
		}, {
			l: shadow.lB - SHADOW_OFFSET_DELTA_L,
			h: Math.min(SHADOW_HUE_MAX, Math.max(SHADOW_HUE_MIN, secondary))
		}];
	}
	return [{
		l: shadow.lA,
		h: shadow.hueA
	}, {
		l: shadow.lB,
		h: shadow.hueB
	}];
}
/**
* 目標の L では下限の彩度に届かないことがある（青系の暗い影など）。
* そのときは L を 0.02 ずつ下げ、次に上げて、届いた最初の L を使う。
*/
function resolveLightness(target) {
	if (!target.rescuesLightness) return target.l;
	if (maxSrgbChroma(target.l, target.h) >= target.chromaFloor) return target.l;
	for (let step = 1; step <= LIGHTNESS_RESCUE_MAX_STEPS; step += 1) {
		const darker = target.l - LIGHTNESS_RESCUE_STEP * step;
		if (darker >= LIGHTNESS_MIN && maxSrgbChroma(darker, target.h) >= target.chromaFloor) return darker;
		const lighter = target.l + LIGHTNESS_RESCUE_STEP * step;
		if (lighter <= LIGHTNESS_MAX && maxSrgbChroma(lighter, target.h) >= target.chromaFloor) return lighter;
	}
	throw new Error(`${target.id} の明度を救済できませんでした（L=${target.l}, H=${target.h}）`);
}
function labelFor(id, role) {
	const [, number = ""] = id.split("-");
	return `${ROLE_LABELS[role]} ${number}`;
}
function toPaletteColor(target) {
	const mapped = mapToSrgbGamut({
		l: resolveLightness(target),
		c: Math.max(target.c, target.chromaFloor),
		h: target.h
	}).oklch;
	const hex = oklchToHex(mapped);
	return {
		id: target.id,
		role: target.role,
		label: labelFor(target.id, target.role),
		oklch: mapped,
		hex
	};
}
function surfaceTarget(id, role, surface, baseHue) {
	return {
		id,
		role,
		l: surface.l,
		c: surface.c,
		h: normalizeHueDegrees(baseHue + surface.hueOffset),
		chromaFloor: CHROMA_FLOOR_SURFACE,
		rescuesLightness: true
	};
}
/**
* ベース色相とプリセットから 9 色を決定的に作る。
* 乱数・時刻・外部の状態は読まない（AC-15）。
* `accentTone` は既定値を付けて、2 引数の呼び出しをそのまま使えるようにする。
*/
function generatePalette(baseHue, presetId, accentTone = DEFAULT_ACCENT_TONE) {
	const preset = PRESETS[presetId];
	const [shadowPrimary, shadowSecondary] = planShadowTargets(baseHue, presetId);
	const accentHue = normalizeHueDegrees(baseHue + preset.accent.hueOffsets[accentTone]);
	const targets = {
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
			rescuesLightness: true
		},
		"shadow-1": {
			id: "shadow-1",
			role: "shadow",
			l: shadowPrimary.l,
			c: preset.shadow.c,
			h: shadowPrimary.h,
			chromaFloor: CHROMA_FLOOR_SHADOW,
			rescuesLightness: true
		},
		"shadow-2": {
			id: "shadow-2",
			role: "shadow",
			l: shadowSecondary.l,
			c: preset.shadow.c,
			h: shadowSecondary.h,
			chromaFloor: CHROMA_FLOOR_SHADOW,
			rescuesLightness: true
		},
		"highlight-1": {
			id: "highlight-1",
			role: "highlight",
			l: preset.highlight.l,
			c: preset.highlight.c,
			h: normalizeHueDegrees(baseHue),
			chromaFloor: 0,
			rescuesLightness: false
		}
	};
	return COLOR_IDS.map((id) => toPaletteColor(targets[id]));
}
// src/features/palette/generateSeededPalette.ts
/** 固定した役割の先頭スロット。 */
var SEED_PINNED_COLOR_ID = {
	base: "base-1",
	main: "main-1",
	accent: "accent-1"
};
var SURFACE_L_MIN = .34;
var SURFACE_L_MAX = .94;
var SHADOW_L_MIN = .32;
var SHADOW_L_MAX = .56;
var SURFACE_C_MAX = .28;
var SHADOW_C_MAX = .22;
var SAME_ROLE_CHROMA_WEIGHT = .72;
var OTHER_ROLE_CHROMA_WEIGHT = .52;
var SHADOW_CHROMA_WEIGHT = .35;
var SHADOW_LIGHTNESS_SHIFT_SCALE = .22;
var BASE_LIGHTNESS_PIVOT = .62;
var BASE_STEP_DARKER = -.1;
var BASE_STEP_LIGHTER = .12;
var MAIN_CONTRAST_PIVOT = .6;
var MAIN_ON_DARK_BASE_L = .78;
var MAIN_ON_LIGHT_BASE_OFFSET = -.14;
var MAIN_PEER_STEP_DARK = .08;
var MAIN_PEER_STEP_LIGHT = -.06;
var MAIN_PEER_PIVOT = .48;
var BASE_FROM_MAIN_HIGH_L = .9;
var BASE_FROM_MAIN_LOW_L = .62;
var BASE_FROM_MAIN_SLOPE = .55;
var BASE_FROM_MAIN_REF_L = .5;
var ACCENT_CONTRAST_PIVOT = .66;
var ACCENT_BRIGHT_OFFSET = .15;
var ACCENT_DEEP_OFFSET = -.1;
var ACCENT_CHROMA_BOOST = 1.08;
var MAIN_FROM_ACCENT_CHROMA_SCALE = .88;
var BASE_CHROMA_SCALE = .76;
function clamp$1(value, min, max) {
	return Math.min(max, Math.max(min, value));
}
function blend(a, b, weightA) {
	return a * weightA + b * (1 - weightA);
}
/**
* 役割の先頭スロットが持つ、ベース色相からのオフセット。
* アクセントは選んでいる方針（`accentTone`）のオフセットになる。
*/
function seedRoleHueOffset(seedRole, presetId, accentTone) {
	const preset = PRESETS[presetId];
	switch (seedRole) {
		case "base": return preset.base[0].hueOffset;
		case "main": return preset.main[0].hueOffset;
		case "accent": return preset.accent.hueOffsets[accentTone];
		default: return seedRole;
	}
}
function computeRoleLightnesses(seed, seedRole, presetId) {
	const preset = PRESETS[presetId];
	const presetBaseGap = preset.base[1].l - preset.base[0].l;
	const presetMainGaps = [preset.main[1].l - preset.main[0].l, preset.main[2].l - preset.main[0].l];
	if (seedRole === "base") {
		const base2Step = seed.l >= BASE_LIGHTNESS_PIVOT ? BASE_STEP_DARKER : BASE_STEP_LIGHTER;
		const base2L = clamp$1(blend(seed.l + base2Step, preset.base[1].l, .7), SURFACE_L_MIN, SURFACE_L_MAX);
		const mainAnchorL = seed.l < MAIN_CONTRAST_PIVOT ? blend(MAIN_ON_DARK_BASE_L + (MAIN_CONTRAST_PIVOT - seed.l) * .2, preset.main[0].l, .7) : clamp$1(blend(seed.l + MAIN_ON_LIGHT_BASE_OFFSET, preset.main[0].l, .7), .44000000000000006, .86);
		const accentTargetL = seed.l < ACCENT_CONTRAST_PIVOT ? clamp$1(mainAnchorL + .08, SURFACE_L_MIN, SURFACE_L_MAX) : clamp$1(blend(seed.l - .04, preset.accent.l, .7), SURFACE_L_MIN, SURFACE_L_MAX);
		return {
			baseL: [seed.l, base2L],
			mainL: [
				clamp$1(mainAnchorL, SURFACE_L_MIN, SURFACE_L_MAX),
				clamp$1(mainAnchorL + presetMainGaps[0], SURFACE_L_MIN, SURFACE_L_MAX),
				clamp$1(mainAnchorL + presetMainGaps[1], SURFACE_L_MIN, SURFACE_L_MAX)
			],
			accentL: accentTargetL
		};
	}
	if (seedRole === "main") {
		const peerDirection = seed.l < MAIN_PEER_PIVOT ? MAIN_PEER_STEP_DARK : MAIN_PEER_STEP_LIGHT;
		const main2L = clamp$1(seed.l + peerDirection, SURFACE_L_MIN, SURFACE_L_MAX);
		const main3L = clamp$1(seed.l + peerDirection * 1.8, SURFACE_L_MIN, SURFACE_L_MAX);
		const base1L = clamp$1(blend(clamp$1(BASE_FROM_MAIN_HIGH_L - Math.max(0, seed.l - BASE_FROM_MAIN_REF_L) * BASE_FROM_MAIN_SLOPE, BASE_FROM_MAIN_LOW_L, SURFACE_L_MAX), preset.base[0].l, .7), SURFACE_L_MIN, SURFACE_L_MAX);
		const base2L = clamp$1(base1L + presetBaseGap, SURFACE_L_MIN, SURFACE_L_MAX);
		const accentL = clamp$1(blend(seed.l < ACCENT_CONTRAST_PIVOT ? seed.l + ACCENT_BRIGHT_OFFSET : seed.l + ACCENT_DEEP_OFFSET, preset.accent.l, .7), SURFACE_L_MIN, SURFACE_L_MAX);
		return {
			baseL: [base1L, base2L],
			mainL: [
				seed.l,
				main2L,
				main3L
			],
			accentL
		};
	}
	const mainAnchorL = clamp$1(blend(seed.l >= ACCENT_CONTRAST_PIVOT ? seed.l + MAIN_ON_LIGHT_BASE_OFFSET : seed.l + ACCENT_BRIGHT_OFFSET, preset.main[0].l, .7), .42000000000000004, .8799999999999999);
	const base1L = clamp$1(blend(seed.l >= ACCENT_CONTRAST_PIVOT ? BASE_FROM_MAIN_HIGH_L - (seed.l - ACCENT_CONTRAST_PIVOT) * .45 : BASE_FROM_MAIN_HIGH_L, preset.base[0].l, .7), SURFACE_L_MIN, SURFACE_L_MAX);
	return {
		baseL: [base1L, clamp$1(base1L + presetBaseGap, SURFACE_L_MIN, SURFACE_L_MAX)],
		mainL: [
			mainAnchorL,
			clamp$1(mainAnchorL + presetMainGaps[0], SURFACE_L_MIN, SURFACE_L_MAX),
			clamp$1(mainAnchorL + presetMainGaps[1], SURFACE_L_MIN, SURFACE_L_MAX)
		],
		accentL: seed.l
	};
}
function targetChroma(seedChroma, presetChroma, sameRole, scale) {
	const weight = sameRole ? SAME_ROLE_CHROMA_WEIGHT : OTHER_ROLE_CHROMA_WEIGHT;
	return clamp$1(blend(seedChroma * scale, presetChroma, weight), CHROMA_FLOOR_SURFACE, SURFACE_C_MAX);
}
/**
* 選んだ 1 色（L・C・H）と役割を起点に、残り 8 色の色相・明度・彩度を計算し直す。
* 指定役割の先頭スロットは選んだ 1 色の HEX のまま固定し、全 9 色で禁止エリア制約を保つ。
*/
function generateSeededPalette(seed, seedRole, presetId, accentTone) {
	const preset = PRESETS[presetId];
	const offset = seedRoleHueOffset(seedRole, presetId, accentTone);
	const virtualBaseHue = normalizeBaseHue(seed.h - offset);
	const { baseL, mainL, accentL } = computeRoleLightnesses(seed, seedRole, presetId);
	const [shadowPrimary, shadowSecondary] = planShadowTargets(virtualBaseHue, presetId);
	const shadowLShift = (seed.l - BASE_LIGHTNESS_PIVOT) * SHADOW_LIGHTNESS_SHIFT_SCALE;
	const shadowC = clamp$1(blend(seed.c, preset.shadow.c, SHADOW_CHROMA_WEIGHT), CHROMA_FLOOR_SHADOW, SHADOW_C_MAX);
	const mainChromaScale = seedRole === "accent" ? MAIN_FROM_ACCENT_CHROMA_SCALE : 1;
	const accentChromaScale = seedRole === "accent" ? 1 : ACCENT_CHROMA_BOOST;
	const targets = {
		"base-1": {
			id: "base-1",
			role: "base",
			l: baseL[0],
			c: targetChroma(seed.c, preset.base[0].c, seedRole === "base", BASE_CHROMA_SCALE),
			h: normalizeHueDegrees(virtualBaseHue + preset.base[0].hueOffset),
			chromaFloor: CHROMA_FLOOR_SURFACE,
			rescuesLightness: true
		},
		"base-2": {
			id: "base-2",
			role: "base",
			l: baseL[1],
			c: targetChroma(seed.c, preset.base[1].c, seedRole === "base", BASE_CHROMA_SCALE),
			h: normalizeHueDegrees(virtualBaseHue + preset.base[1].hueOffset),
			chromaFloor: CHROMA_FLOOR_SURFACE,
			rescuesLightness: true
		},
		"main-1": {
			id: "main-1",
			role: "main",
			l: mainL[0],
			c: targetChroma(seed.c, preset.main[0].c, seedRole === "main", mainChromaScale),
			h: normalizeHueDegrees(virtualBaseHue + preset.main[0].hueOffset),
			chromaFloor: CHROMA_FLOOR_SURFACE,
			rescuesLightness: true
		},
		"main-2": {
			id: "main-2",
			role: "main",
			l: mainL[1],
			c: targetChroma(seed.c, preset.main[1].c, seedRole === "main", mainChromaScale),
			h: normalizeHueDegrees(virtualBaseHue + preset.main[1].hueOffset),
			chromaFloor: CHROMA_FLOOR_SURFACE,
			rescuesLightness: true
		},
		"main-3": {
			id: "main-3",
			role: "main",
			l: mainL[2],
			c: targetChroma(seed.c, preset.main[2].c, seedRole === "main", mainChromaScale),
			h: normalizeHueDegrees(virtualBaseHue + preset.main[2].hueOffset),
			chromaFloor: CHROMA_FLOOR_SURFACE,
			rescuesLightness: true
		},
		"accent-1": {
			id: "accent-1",
			role: "accent",
			l: accentL,
			c: targetChroma(seed.c, preset.accent.c, seedRole === "accent", accentChromaScale),
			h: normalizeHueDegrees(virtualBaseHue + preset.accent.hueOffsets[accentTone]),
			chromaFloor: CHROMA_FLOOR_SURFACE,
			rescuesLightness: true
		},
		"shadow-1": {
			id: "shadow-1",
			role: "shadow",
			l: clamp$1(shadowPrimary.l + shadowLShift, SHADOW_L_MIN, SHADOW_L_MAX),
			c: shadowC,
			h: shadowPrimary.h,
			chromaFloor: CHROMA_FLOOR_SHADOW,
			rescuesLightness: true
		},
		"shadow-2": {
			id: "shadow-2",
			role: "shadow",
			l: clamp$1(shadowSecondary.l + shadowLShift, SHADOW_L_MIN, SHADOW_L_MAX),
			c: shadowC,
			h: shadowSecondary.h,
			chromaFloor: CHROMA_FLOOR_SHADOW,
			rescuesLightness: true
		},
		"highlight-1": {
			id: "highlight-1",
			role: "highlight",
			l: preset.highlight.l,
			c: preset.highlight.c,
			h: normalizeHueDegrees(virtualBaseHue),
			chromaFloor: 0,
			rescuesLightness: false
		}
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
				oklch: {
					l: seed.l,
					c: seed.c,
					h: seed.h
				},
				hex: pinnedHex
			};
		}
		return toPaletteColor(targets[id]);
	});
}
// src/features/palette/randomHue.ts
/** 現在の値から 1〜359 のどれだけ進めるか。 */
var HUE_SPAN = 359;
var HUE_MIN_STEP = 1;
var HUE_MAX_STEP = 358;
/**
* 次に選ぶ色相。現在の値とは必ず異なる（AC-04）。
* 乱数は注入されるため、この関数自体は決定的に動く。
*/
function nextRandomHue(current, random) {
	const offset = Math.floor(random() * HUE_SPAN);
	return normalizeBaseHue(current + (HUE_MIN_STEP + Math.min(HUE_MAX_STEP, Math.max(0, offset))));
}
// src/features/picker/gamut.ts
/**
* 色域制限付きピッカーの計算。有効判定・有効な明度の区間・座標の解決・スナップを持つ。
* 画面（`GamutPicker.tsx`）は位置とキーをここへ渡すだけで、計算はしない（R1）。
*/
/** ピッカーが有効とみなす明度の下端（design「色域制限付き 2D カラーピッカー」）。 */
var PICKER_L_MIN = .29;
/** ピッカーが有効とみなす明度の上端。 */
var PICKER_L_MAX = .95;
/** ピッカーが有効とみなす彩度の下限（8bit 量子化後の逆算で C >= 0.06 を満たす）。 */
var PICKER_C_MIN = .07;
/** 区間の端を決めるときの反復回数（2^-20 ≈ 1e-6 まで詰める）。 */
var BOUNDARY_ITERATIONS = 20;
/** 山の頂上を探すときの反復回数。 */
var PEAK_ITERATIONS = 60;
/** 三分探索で区間を 3 つに割る。 */
var TERNARY_SEGMENTS = 3;
/** 既定の種の入力。おまかせの既定色相 210 と違う値にして、モード間で引き継がないことを見分ける。 */
var DEFAULT_SEED_INPUT = {
	l: .7,
	c: .16,
	h: 330
};
function clamp(value, min, max) {
	return Math.min(max, Math.max(min, value));
}
function meetsChromaFloor(lightness, hue) {
	return maxSrgbChroma(lightness, hue) >= PICKER_C_MIN;
}
/**
* `[from, to]` で `maxSrgbChroma` が最大になる明度。
* 明度に対する最大彩度は「上がってから下がる」1 つの山になることを設計時に
* 全 360 色相で確かめているので、三分探索で頂上を求められる。
*/
function peakLightnessInRange(from, to, hue) {
	let low = from;
	let high = to;
	for (let step = 0; step < PEAK_ITERATIONS; step += 1) {
		const third = (high - low) / TERNARY_SEGMENTS;
		const lower = low + third;
		const upper = high - third;
		if (maxSrgbChroma(lower, hue) < maxSrgbChroma(upper, hue)) low = lower;
		else high = upper;
	}
	return (low + high) / 2;
}
/** 条件を満たす側の端を返す二分探索。`inside` は条件を満たし、`outside` は満たさない。 */
function searchBoundary(inside, outside, hue) {
	let valid = inside;
	let invalid = outside;
	for (let step = 0; step < BOUNDARY_ITERATIONS; step += 1) {
		const middle = (valid + invalid) / 2;
		if (meetsChromaFloor(middle, hue)) valid = middle;
		else invalid = middle;
	}
	return valid;
}
/**
* その色相で `C >= PICKER_C_MIN` を満たす明度の区間。
* 返す `min` と `max` はどちらも条件を満たす（境界は条件を満たす側へ寄せる）。
* 全 360 色相で区間が空でないことを設計時に確かめている。空だった場合も例外は投げない。
*/
function validLightnessRange(hue) {
	const peak = peakLightnessInRange(PICKER_L_MIN, PICKER_L_MAX, hue);
	if (!meetsChromaFloor(peak, hue)) return {
		min: peak,
		max: peak
	};
	return {
		min: meetsChromaFloor(.29, hue) ? PICKER_L_MIN : searchBoundary(peak, PICKER_L_MIN, hue),
		max: meetsChromaFloor(.95, hue) ? PICKER_L_MAX : searchBoundary(peak, PICKER_L_MAX, hue)
	};
}
/**
* 目標の座標を有効色域へスナップさせ、`SeedColor` を作る唯一の入口（T2）。
* design「有効領域の外側…一意にスナップ」の 1（明度を極力保つ）→ 2（彩度を寄せる）の順。
*/
function resolvePickerColor(input) {
	const h = normalizeBaseHue(input.h);
	const targetLightness = Number.isFinite(input.l) ? input.l : DEFAULT_SEED_INPUT.l;
	const targetChroma = Number.isFinite(input.c) ? input.c : DEFAULT_SEED_INPUT.c;
	const range = validLightnessRange(h);
	const l = clamp(targetLightness, range.min, range.max);
	return {
		l,
		c: clamp(targetChroma, PICKER_C_MIN, Math.max(PICKER_C_MIN, maxSrgbChroma(l, h))),
		h
	};
}
/** おまかせの既定とは別の、ピッカーの初期色。 */
var DEFAULT_SEED_COLOR = resolvePickerColor(DEFAULT_SEED_INPUT);
// src/features/picker/randomSeedColor.ts
/** 同じ HEX になったときに色相を離す量。 */
var HUE_ESCAPE = 180;
/**
* 「1 色から作る」のランダム。全色相の有効色域から 1 色を選び直す。
* 色相は直前と必ず変わり、HEX も直前と変わる（AC-21）。
*/
function nextRandomSeedColor(current, random) {
	const hue = nextRandomHue(current.h, random);
	const range = validLightnessRange(hue);
	const l = range.min + random() * (range.max - range.min);
	const candidate = resolvePickerColor({
		l,
		c: PICKER_C_MIN + random() * (maxSrgbChroma(l, hue) - PICKER_C_MIN),
		h: hue
	});
	if (oklchToHex(candidate) === oklchToHex(current)) return resolvePickerColor({
		l: candidate.l,
		c: candidate.c,
		h: hue + HUE_ESCAPE
	});
	return candidate;
}
// src/cli/parseArgs.ts
var OUTPUT_FORMATS = [
	"json",
	"css",
	"hex"
];
var DEFAULT_OUTPUT_FORMAT = "json";
var DEFAULT_SEED_ROLE = "main";
var NUMBER_PATTERN = /^-?(?:\d+\.?\d*|\.\d+)$/;
var OKLCH_COMPONENT_COUNT = 3;
function parsePresetId(raw) {
	return PRESET_IDS.find((id) => id === raw);
}
function parseAccentTone(raw) {
	return ACCENT_TONES.find((tone) => tone === raw);
}
function parseSeedRole(raw) {
	return SEED_ROLES.find((role) => role === raw);
}
function parseOutputFormat(raw) {
	return OUTPUT_FORMATS.find((format) => format === raw);
}
function parseStrictNumber(raw) {
	const trimmed = raw.trim();
	if (!NUMBER_PATTERN.test(trimmed)) return;
	const value = Number(trimmed);
	return Number.isFinite(value) ? value : void 0;
}
function parseSeedValue(raw) {
	const trimmed = raw.trim();
	const normalizedHex = trimmed.startsWith("#") ? trimmed.toUpperCase() : `#${trimmed.toUpperCase()}`;
	if (trimmed.startsWith("#") || /^[0-9a-fA-F]{6}$/.test(trimmed)) {
		const hex = parseHexColor(normalizedHex);
		if (hex === void 0) return;
		const oklch = hexToOklch(hex);
		return {
			kind: "hex",
			input: hex,
			pickerInput: {
				l: oklch.l,
				c: oklch.c,
				h: oklch.h
			}
		};
	}
	const parts = trimmed.split(",");
	if (parts.length !== OKLCH_COMPONENT_COUNT) return;
	const [rawL, rawC, rawH] = parts;
	if (rawL === void 0 || rawC === void 0 || rawH === void 0) return;
	const l = parseStrictNumber(rawL);
	const c = parseStrictNumber(rawC);
	const h = parseStrictNumber(rawH);
	if (l === void 0 || c === void 0 || h === void 0) return;
	return {
		kind: "oklch",
		input: trimmed,
		pickerInput: {
			l,
			c,
			h
		}
	};
}
/**
* CLI 引数を入口で検証し、判別可能なコマンド型に変換する（T1・T3）。
*/
function parseCliArgs(argv) {
	let parsed;
	try {
		parsed = parseArgs({
			args: [...argv],
			allowPositionals: false,
			strict: true,
			options: {
				hue: { type: "string" },
				seed: { type: "string" },
				role: { type: "string" },
				preset: { type: "string" },
				accent: { type: "string" },
				format: { type: "string" },
				random: { type: "boolean" },
				"list-presets": { type: "boolean" },
				help: {
					type: "boolean",
					short: "h"
				},
				version: {
					type: "boolean",
					short: "v"
				}
			}
		});
	} catch (error) {
		return {
			kind: "error",
			message: error instanceof Error ? error.message : String(error)
		};
	}
	const { values } = parsed;
	if (values.help === true) return { kind: "help" };
	if (values.version === true) return { kind: "version" };
	const rawFormat = typeof values.format === "string" ? values.format : void 0;
	const format = rawFormat === void 0 ? DEFAULT_OUTPUT_FORMAT : parseOutputFormat(rawFormat);
	if (format === void 0) return {
		kind: "error",
		message: `無効な --format: "${rawFormat}"（有効値: ${OUTPUT_FORMATS.join(", ")}）`
	};
	if (values["list-presets"] === true) return {
		kind: "list-presets",
		format
	};
	const rawPreset = typeof values.preset === "string" ? values.preset : void 0;
	const presetId = rawPreset === void 0 ? DEFAULT_PRESET_ID : parsePresetId(rawPreset);
	if (presetId === void 0) return {
		kind: "error",
		message: `無効な --preset: "${rawPreset}"（有効値: ${PRESET_IDS.join(", ")}）`
	};
	const rawAccent = typeof values.accent === "string" ? values.accent : void 0;
	const accentTone = rawAccent === void 0 ? DEFAULT_ACCENT_TONE : parseAccentTone(rawAccent);
	if (accentTone === void 0) return {
		kind: "error",
		message: `無効な --accent: "${rawAccent}"（有効値: ${ACCENT_TONES.join(", ")}）`
	};
	const rawHue = typeof values.hue === "string" ? values.hue : void 0;
	const rawSeed = typeof values.seed === "string" ? values.seed : void 0;
	const rawRole = typeof values.role === "string" ? values.role : void 0;
	const isRandom = values.random === true;
	if (rawHue !== void 0 && rawSeed !== void 0) return {
		kind: "error",
		message: "--hue と --seed は同時に指定できません"
	};
	if (rawHue !== void 0 && isRandom) return {
		kind: "error",
		message: "--hue と --random は同時に指定できません"
	};
	if (rawSeed !== void 0 && isRandom) return {
		kind: "error",
		message: "--seed と --random は同時に指定できません"
	};
	const seedRole = rawRole === void 0 ? void 0 : parseSeedRole(rawRole);
	if (rawRole !== void 0 && seedRole === void 0) return {
		kind: "error",
		message: `無効な --role: "${rawRole}"（有効値: ${SEED_ROLES.join(", ")}）`
	};
	if (rawSeed !== void 0) {
		const seed = parseSeedValue(rawSeed);
		if (seed === void 0) return {
			kind: "error",
			message: `無効な --seed: "${rawSeed}"（#RRGGBB または L,C,H の形式で指定してください）`
		};
		return {
			kind: "generate",
			format,
			request: {
				mode: "pick",
				seed,
				seedRole: seedRole ?? "main",
				presetId,
				accentTone
			}
		};
	}
	if (seedRole !== void 0) {
		if (!isRandom) return {
			kind: "error",
			message: "--role は --seed または --random と一緒に指定してください"
		};
		return {
			kind: "generate",
			format,
			request: {
				mode: "pick",
				seed: { kind: "random" },
				seedRole,
				presetId,
				accentTone
			}
		};
	}
	if (isRandom) return {
		kind: "generate",
		format,
		request: {
			mode: "auto",
			baseHue: "random",
			presetId,
			accentTone
		}
	};
	if (rawHue !== void 0) {
		const numericHue = parseStrictNumber(rawHue);
		if (numericHue === void 0) return {
			kind: "error",
			message: `無効な --hue: "${rawHue}"（0〜359 の数値を指定してください）`
		};
		return {
			kind: "generate",
			format,
			request: {
				mode: "auto",
				baseHue: normalizeBaseHue(numericHue),
				presetId,
				accentTone
			}
		};
	}
	return {
		kind: "generate",
		format,
		request: {
			mode: "auto",
			baseHue: normalizeBaseHue(210),
			presetId,
			accentTone
		}
	};
}
// src/cli/runCli.ts
var CLI_VERSION = "0.1.0";
var OKLCH_LC_PRECISION = 1e4;
var OKLCH_HUE_PRECISION = 100;
var SNAP_TOLERANCE = 1e-4;
var JSON_INDENT = 2;
function roundOklch(color) {
	return {
		l: Math.round(color.l * OKLCH_LC_PRECISION) / OKLCH_LC_PRECISION,
		c: Math.round(color.c * OKLCH_LC_PRECISION) / OKLCH_LC_PRECISION,
		h: Math.round(color.h * OKLCH_HUE_PRECISION) / OKLCH_HUE_PRECISION
	};
}
function formatHelpText() {
	return [
		"vivid-palette - OKLCH で黒・無彩色グレーを使わない鮮やかな 9 色パレットを生成する CLI",
		"",
		"Usage:",
		"  vivid-palette [options]",
		"",
		"Options:",
		`  --hue <0-359>          ベース色相（おまかせモード、既定: 210）`,
		"  --seed <#RRGGBB|L,C,H> 1 色から作るモードの基準色（禁止エリア外は有効色域へスナップ）",
		`  --role <role>          --seed / --random 時の固定役割 (${SEED_ROLES.join("|")}、既定: ${DEFAULT_SEED_ROLE})`,
		`  --preset <id>          プリセット (${PRESET_IDS.join("|")}、既定: ${DEFAULT_PRESET_ID})`,
		`  --accent <tone>        アクセント方針 (${ACCENT_TONES.join("|")}、既定: ${DEFAULT_ACCENT_TONE})`,
		`  --format <fmt>         出力形式 (${OUTPUT_FORMATS.join("|")}、既定: ${DEFAULT_OUTPUT_FORMAT})`,
		"  --random               ランダム生成（--role 指定時は 1 色から作るモード）",
		"  --list-presets         プリセット一覧を表示",
		"  -h, --help             ヘルプを表示",
		"  -v, --version          バージョンを表示",
		"",
		"Examples:",
		"  vivid-palette --hue 210 --preset picture-book-fresh",
		`  vivid-palette --seed '${oklchToHex(DEFAULT_SEED_COLOR)}' --role accent --preset neon-night --format css`,
		"  vivid-palette --random --preset tropical --format hex"
	].join("\n");
}
function formatPresets(format) {
	if (format === "json") {
		const items = PRESET_IDS.map((id) => ({
			id,
			label: PRESET_LABELS[id]
		}));
		return JSON.stringify(items, null, JSON_INDENT);
	}
	return PRESET_IDS.map((id) => `${id}\t${PRESET_LABELS[id]}`).join("\n");
}
function executeGenerate(request, random) {
	if (request.mode === "auto") {
		const baseHue = request.baseHue === "random" ? nextRandomHue(normalizeBaseHue(210), random) : request.baseHue;
		return {
			palette: generatePalette(baseHue, request.presetId, request.accentTone),
			meta: {
				mode: "auto",
				preset: request.presetId,
				presetLabel: PRESET_LABELS[request.presetId],
				accent: request.accentTone,
				baseHue
			}
		};
	}
	const seedColor = request.seed.kind === "random" ? nextRandomSeedColor(DEFAULT_SEED_COLOR, random) : resolvePickerColor(request.seed.pickerInput);
	const resolvedHex = oklchToHex(seedColor);
	const inputLabel = request.seed.kind === "random" ? resolvedHex : request.seed.input;
	const snapped = request.seed.kind === "hex" ? request.seed.input !== resolvedHex : request.seed.kind === "oklch" ? Math.abs(request.seed.pickerInput.l - seedColor.l) > SNAP_TOLERANCE || Math.abs(request.seed.pickerInput.c - seedColor.c) > SNAP_TOLERANCE : false;
	return {
		palette: generateSeededPalette(seedColor, request.seedRole, request.presetId, request.accentTone),
		meta: {
			mode: "pick",
			preset: request.presetId,
			presetLabel: PRESET_LABELS[request.presetId],
			accent: request.accentTone,
			seed: {
				input: inputLabel,
				resolvedHex,
				snapped,
				role: request.seedRole,
				pinnedId: SEED_PINNED_COLOR_ID[request.seedRole],
				oklch: roundOklch(seedColor)
			}
		}
	};
}
function formatPaletteOutput(palette, meta, format) {
	switch (format) {
		case "json": return JSON.stringify({
			...meta,
			colors: palette.map((color) => ({
				id: color.id,
				role: color.role,
				label: color.label,
				hex: color.hex,
				oklch: roundOklch(color.oklch)
			}))
		}, null, JSON_INDENT);
		case "css": return formatCssVariables(palette);
		case "hex": return formatHexList(palette);
		default: return format;
	}
}
function runCli(argv, random = Math.random) {
	const command = parseCliArgs(argv);
	switch (command.kind) {
		case "help": return {
			exitCode: 0,
			stdout: `${formatHelpText()}\n`,
			stderr: ""
		};
		case "version": return {
			exitCode: 0,
			stdout: `${CLI_VERSION}\n`,
			stderr: ""
		};
		case "list-presets": return {
			exitCode: 0,
			stdout: `${formatPresets(command.format)}\n`,
			stderr: ""
		};
		case "error": return {
			exitCode: 1,
			stdout: "",
			stderr: `Error: ${command.message}\n詳しくは --help を参照してください。\n`
		};
		case "generate": {
			const { palette, meta } = executeGenerate(command.request, random);
			return {
				exitCode: 0,
				stdout: `${formatPaletteOutput(palette, meta, command.format)}\n`,
				stderr: ""
			};
		}
		default: return command;
	}
}
// src/cli/index.ts
var result = runCli(process.argv.slice(2));
if (result.stdout.length > 0) process.stdout.write(result.stdout);
if (result.stderr.length > 0) process.stderr.write(result.stderr);
process.exitCode = result.exitCode;
export {};
