import {
  formatCssVariables,
  formatHexList,
} from "../features/export/formatExport";
import { oklchToHex } from "../features/palette/colorMath";
import { generatePalette } from "../features/palette/generatePalette";
import {
  generateSeededPalette,
  SEED_PINNED_COLOR_ID,
} from "../features/palette/generateSeededPalette";
import { normalizeBaseHue } from "../features/palette/normalizeInput";
import {
  ACCENT_TONES,
  DEFAULT_ACCENT_TONE,
  DEFAULT_PRESET_ID,
  PRESET_IDS,
  PRESET_LABELS,
} from "../features/palette/presets";
import { nextRandomHue } from "../features/palette/randomHue";
import type {
  AccentTone,
  BaseHue,
  ColorId,
  Oklch,
  Palette,
  PresetId,
  SeedRole,
} from "../features/palette/types";
import { DEFAULT_BASE_HUE, SEED_ROLES } from "../features/palette/types";
import {
  DEFAULT_SEED_COLOR,
  resolvePickerColor,
} from "../features/picker/gamut";
import { nextRandomSeedColor } from "../features/picker/randomSeedColor";
import {
  DEFAULT_OUTPUT_FORMAT,
  DEFAULT_SEED_ROLE,
  OUTPUT_FORMATS,
  parseCliArgs,
} from "./parseArgs";
import type { GenerateRequest, OutputFormat } from "./parseArgs";

export const CLI_VERSION = "0.1.0";

const OKLCH_LC_PRECISION = 10_000;
const OKLCH_HUE_PRECISION = 100;
const SNAP_TOLERANCE = 1e-4;
const JSON_INDENT = 2;

export type CliResult = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

type PaletteOutputMeta =
  | {
      readonly mode: "auto";
      readonly preset: PresetId;
      readonly presetLabel: string;
      readonly accent: AccentTone;
      readonly baseHue: BaseHue;
    }
  | {
      readonly mode: "pick";
      readonly preset: PresetId;
      readonly presetLabel: string;
      readonly accent: AccentTone;
      readonly seed: {
        readonly input: string;
        readonly resolvedHex: string;
        readonly snapped: boolean;
        readonly role: SeedRole;
        readonly pinnedId: ColorId;
        readonly oklch: Oklch;
      };
    };

function roundOklch(color: Oklch): Oklch {
  return {
    l: Math.round(color.l * OKLCH_LC_PRECISION) / OKLCH_LC_PRECISION,
    c: Math.round(color.c * OKLCH_LC_PRECISION) / OKLCH_LC_PRECISION,
    h: Math.round(color.h * OKLCH_HUE_PRECISION) / OKLCH_HUE_PRECISION,
  };
}

export function formatHelpText(): string {
  return [
    "vivid-palette - OKLCH で黒・無彩色グレーを使わない鮮やかな 9 色パレットを生成する CLI",
    "",
    "Usage:",
    "  vivid-palette [options]",
    "",
    "Options:",
    `  --hue <0-359>          ベース色相（おまかせモード、既定: ${DEFAULT_BASE_HUE}）`,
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
    "  vivid-palette --random --preset tropical --format hex",
  ].join("\n");
}

function formatPresets(format: OutputFormat): string {
  if (format === "json") {
    const items = PRESET_IDS.map((id) => ({
      id,
      label: PRESET_LABELS[id],
    }));
    return JSON.stringify(items, null, JSON_INDENT);
  }
  return PRESET_IDS.map((id) => `${id}\t${PRESET_LABELS[id]}`).join("\n");
}

function executeGenerate(
  request: GenerateRequest,
  random: () => number,
): { readonly palette: Palette; readonly meta: PaletteOutputMeta } {
  if (request.mode === "auto") {
    const baseHue =
      request.baseHue === "random"
        ? nextRandomHue(normalizeBaseHue(DEFAULT_BASE_HUE), random)
        : request.baseHue;
    const palette = generatePalette(
      baseHue,
      request.presetId,
      request.accentTone,
    );
    return {
      palette,
      meta: {
        mode: "auto",
        preset: request.presetId,
        presetLabel: PRESET_LABELS[request.presetId],
        accent: request.accentTone,
        baseHue,
      },
    };
  }

  const seedColor =
    request.seed.kind === "random"
      ? nextRandomSeedColor(DEFAULT_SEED_COLOR, random)
      : resolvePickerColor(request.seed.pickerInput);
  const resolvedHex = oklchToHex(seedColor);
  const inputLabel =
    request.seed.kind === "random" ? resolvedHex : request.seed.input;
  const snapped =
    request.seed.kind === "hex"
      ? request.seed.input !== resolvedHex
      : request.seed.kind === "oklch"
        ? Math.abs(request.seed.pickerInput.l - seedColor.l) > SNAP_TOLERANCE ||
          Math.abs(request.seed.pickerInput.c - seedColor.c) > SNAP_TOLERANCE
        : false;

  const palette = generateSeededPalette(
    seedColor,
    request.seedRole,
    request.presetId,
    request.accentTone,
  );
  return {
    palette,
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
        oklch: roundOklch(seedColor),
      },
    },
  };
}

function formatPaletteOutput(
  palette: Palette,
  meta: PaletteOutputMeta,
  format: OutputFormat,
): string {
  switch (format) {
    case "json":
      return JSON.stringify(
        {
          ...meta,
          colors: palette.map((color) => ({
            id: color.id,
            role: color.role,
            label: color.label,
            hex: color.hex,
            oklch: roundOklch(color.oklch),
          })),
        },
        null,
        JSON_INDENT,
      );
    case "css":
      return formatCssVariables(palette);
    case "hex":
      return formatHexList(palette);
    default:
      return format satisfies never;
  }
}

export function runCli(
  argv: readonly string[],
  random: () => number = Math.random,
): CliResult {
  const command = parseCliArgs(argv);

  switch (command.kind) {
    case "help":
      return { exitCode: 0, stdout: `${formatHelpText()}\n`, stderr: "" };
    case "version":
      return { exitCode: 0, stdout: `${CLI_VERSION}\n`, stderr: "" };
    case "list-presets":
      return {
        exitCode: 0,
        stdout: `${formatPresets(command.format)}\n`,
        stderr: "",
      };
    case "error":
      return {
        exitCode: 1,
        stdout: "",
        stderr: `Error: ${command.message}\n詳しくは --help を参照してください。\n`,
      };
    case "generate": {
      const { palette, meta } = executeGenerate(command.request, random);
      return {
        exitCode: 0,
        stdout: `${formatPaletteOutput(palette, meta, command.format)}\n`,
        stderr: "",
      };
    }
    default:
      return command satisfies never;
  }
}
