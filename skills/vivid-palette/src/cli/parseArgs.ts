import { parseArgs as nodeParseArgs } from "node:util";
import { hexToOklch } from "../features/palette/colorMath";
import { normalizeBaseHue } from "../features/palette/normalizeInput";
import {
  ACCENT_TONES,
  DEFAULT_ACCENT_TONE,
  DEFAULT_PRESET_ID,
  PRESET_IDS,
} from "../features/palette/presets";
import type {
  AccentTone,
  BaseHue,
  PresetId,
  SeedRole,
} from "../features/palette/types";
import {
  DEFAULT_BASE_HUE,
  parseHexColor,
  SEED_ROLES,
} from "../features/palette/types";
import type { PickerInput } from "../features/picker/gamut";

export const OUTPUT_FORMATS = ["json", "css", "hex"] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export const DEFAULT_OUTPUT_FORMAT: OutputFormat = "json";
export const DEFAULT_SEED_ROLE: SeedRole = "main";

export type SeedSource =
  | { readonly kind: "hex"; readonly input: string; readonly pickerInput: PickerInput }
  | { readonly kind: "oklch"; readonly input: string; readonly pickerInput: PickerInput }
  | { readonly kind: "random" };

export type GenerateRequest =
  | {
      readonly mode: "auto";
      readonly baseHue: BaseHue | "random";
      readonly presetId: PresetId;
      readonly accentTone: AccentTone;
    }
  | {
      readonly mode: "pick";
      readonly seed: SeedSource;
      readonly seedRole: SeedRole;
      readonly presetId: PresetId;
      readonly accentTone: AccentTone;
    };

export type CliCommand =
  | { readonly kind: "help" }
  | { readonly kind: "version" }
  | { readonly kind: "list-presets"; readonly format: OutputFormat }
  | {
      readonly kind: "generate";
      readonly request: GenerateRequest;
      readonly format: OutputFormat;
    }
  | { readonly kind: "error"; readonly message: string };

const NUMBER_PATTERN = /^-?(?:\d+\.?\d*|\.\d+)$/;
const OKLCH_COMPONENT_COUNT = 3;

function parsePresetId(raw: string): PresetId | undefined {
  return PRESET_IDS.find((id) => id === raw);
}

function parseAccentTone(raw: string): AccentTone | undefined {
  return ACCENT_TONES.find((tone) => tone === raw);
}

function parseSeedRole(raw: string): SeedRole | undefined {
  return SEED_ROLES.find((role) => role === raw);
}

function parseOutputFormat(raw: string): OutputFormat | undefined {
  return OUTPUT_FORMATS.find((format) => format === raw);
}

function parseStrictNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!NUMBER_PATTERN.test(trimmed)) {
    return undefined;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

function parseSeedValue(raw: string): SeedSource | undefined {
  const trimmed = raw.trim();
  const normalizedHex = trimmed.startsWith("#")
    ? trimmed.toUpperCase()
    : `#${trimmed.toUpperCase()}`;

  if (trimmed.startsWith("#") || /^[0-9a-fA-F]{6}$/.test(trimmed)) {
    const hex = parseHexColor(normalizedHex);
    if (hex === undefined) {
      return undefined;
    }
    const oklch = hexToOklch(hex);
    return {
      kind: "hex",
      input: hex,
      pickerInput: { l: oklch.l, c: oklch.c, h: oklch.h },
    };
  }

  const parts = trimmed.split(",");
  if (parts.length !== OKLCH_COMPONENT_COUNT) {
    return undefined;
  }
  const [rawL, rawC, rawH] = parts;
  if (rawL === undefined || rawC === undefined || rawH === undefined) {
    return undefined;
  }
  const l = parseStrictNumber(rawL);
  const c = parseStrictNumber(rawC);
  const h = parseStrictNumber(rawH);
  if (l === undefined || c === undefined || h === undefined) {
    return undefined;
  }
  return {
    kind: "oklch",
    input: trimmed,
    pickerInput: { l, c, h },
  };
}

/**
 * CLI 引数を入口で検証し、判別可能なコマンド型に変換する（T1・T3）。
 */
export function parseCliArgs(argv: readonly string[]): CliCommand {
  let parsed: ReturnType<typeof nodeParseArgs>;
  try {
    parsed = nodeParseArgs({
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
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: "error", message };
  }

  const { values } = parsed;

  if (values.help === true) {
    return { kind: "help" };
  }
  if (values.version === true) {
    return { kind: "version" };
  }

  const rawFormat = typeof values.format === "string" ? values.format : undefined;
  const format =
    rawFormat === undefined ? DEFAULT_OUTPUT_FORMAT : parseOutputFormat(rawFormat);
  if (format === undefined) {
    return {
      kind: "error",
      message: `無効な --format: "${rawFormat}"（有効値: ${OUTPUT_FORMATS.join(", ")}）`,
    };
  }

  if (values["list-presets"] === true) {
    return { kind: "list-presets", format };
  }

  const rawPreset = typeof values.preset === "string" ? values.preset : undefined;
  const presetId =
    rawPreset === undefined ? DEFAULT_PRESET_ID : parsePresetId(rawPreset);
  if (presetId === undefined) {
    return {
      kind: "error",
      message: `無効な --preset: "${rawPreset}"（有効値: ${PRESET_IDS.join(", ")}）`,
    };
  }

  const rawAccent = typeof values.accent === "string" ? values.accent : undefined;
  const accentTone =
    rawAccent === undefined ? DEFAULT_ACCENT_TONE : parseAccentTone(rawAccent);
  if (accentTone === undefined) {
    return {
      kind: "error",
      message: `無効な --accent: "${rawAccent}"（有効値: ${ACCENT_TONES.join(", ")}）`,
    };
  }

  const rawHue = typeof values.hue === "string" ? values.hue : undefined;
  const rawSeed = typeof values.seed === "string" ? values.seed : undefined;
  const rawRole = typeof values.role === "string" ? values.role : undefined;
  const isRandom = values.random === true;

  if (rawHue !== undefined && rawSeed !== undefined) {
    return {
      kind: "error",
      message: "--hue と --seed は同時に指定できません",
    };
  }
  if (rawHue !== undefined && isRandom) {
    return {
      kind: "error",
      message: "--hue と --random は同時に指定できません",
    };
  }
  if (rawSeed !== undefined && isRandom) {
    return {
      kind: "error",
      message: "--seed と --random は同時に指定できません",
    };
  }

  const seedRole =
    rawRole === undefined ? undefined : parseSeedRole(rawRole);
  if (rawRole !== undefined && seedRole === undefined) {
    return {
      kind: "error",
      message: `無効な --role: "${rawRole}"（有効値: ${SEED_ROLES.join(", ")}）`,
    };
  }

  if (rawSeed !== undefined) {
    const seed = parseSeedValue(rawSeed);
    if (seed === undefined) {
      return {
        kind: "error",
        message: `無効な --seed: "${rawSeed}"（#RRGGBB または L,C,H の形式で指定してください）`,
      };
    }
    return {
      kind: "generate",
      format,
      request: {
        mode: "pick",
        seed,
        seedRole: seedRole ?? DEFAULT_SEED_ROLE,
        presetId,
        accentTone,
      },
    };
  }

  if (seedRole !== undefined) {
    if (!isRandom) {
      return {
        kind: "error",
        message: "--role は --seed または --random と一緒に指定してください",
      };
    }
    return {
      kind: "generate",
      format,
      request: {
        mode: "pick",
        seed: { kind: "random" },
        seedRole,
        presetId,
        accentTone,
      },
    };
  }

  if (isRandom) {
    return {
      kind: "generate",
      format,
      request: {
        mode: "auto",
        baseHue: "random",
        presetId,
        accentTone,
      },
    };
  }

  if (rawHue !== undefined) {
    const numericHue = parseStrictNumber(rawHue);
    if (numericHue === undefined) {
      return {
        kind: "error",
        message: `無効な --hue: "${rawHue}"（0〜359 の数値を指定してください）`,
      };
    }
    return {
      kind: "generate",
      format,
      request: {
        mode: "auto",
        baseHue: normalizeBaseHue(numericHue),
        presetId,
        accentTone,
      },
    };
  }

  return {
    kind: "generate",
    format,
    request: {
      mode: "auto",
      baseHue: normalizeBaseHue(DEFAULT_BASE_HUE),
      presetId,
      accentTone,
    },
  };
}
