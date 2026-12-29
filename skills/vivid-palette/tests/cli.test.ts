import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli/runCli";
import {
  formatCssVariables,
  formatHexList,
} from "../src/features/export/formatExport";
import { generatePalette } from "../src/features/palette/generatePalette";
import { generateSeededPalette } from "../src/features/palette/generateSeededPalette";
import { normalizeBaseHue } from "../src/features/palette/normalizeInput";
import { resolvePickerColor } from "../src/features/picker/gamut";

describe("vivid-palette CLI", () => {
  it("既定の引数でおまかせモードの 9 色 JSON を返し、計算コアの生成結果と一致する", () => {
    const result = runCli([]);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");

    const parsed = JSON.parse(result.stdout) as {
      mode: string;
      preset: string;
      accent: string;
      baseHue: number;
      colors: readonly { id: string; hex: string }[];
    };
    const expected = generatePalette(
      normalizeBaseHue(210),
      "picture-book-fresh",
      "contrast",
    );

    expect(parsed.mode).toBe("auto");
    expect(parsed.preset).toBe("picture-book-fresh");
    expect(parsed.accent).toBe("contrast");
    expect(parsed.baseHue).toBe(210);
    expect(parsed.colors.map((c) => c.hex)).toEqual(expected.map((c) => c.hex));
  });

  it("おまかせモードで --hue / --preset / --accent と css・hex 出力が計算コアの生成結果と一致する", () => {
    const expected = generatePalette(
      normalizeBaseHue(40),
      "neon-night",
      "harmonious",
    );

    const cssResult = runCli([
      "--hue",
      "400",
      "--preset",
      "neon-night",
      "--accent",
      "harmonious",
      "--format",
      "css",
    ]);
    expect(cssResult.exitCode).toBe(0);
    expect(cssResult.stdout).toBe(`${formatCssVariables(expected)}\n`);

    const hexResult = runCli([
      "--hue",
      "40",
      "--preset",
      "neon-night",
      "--accent",
      "harmonious",
      "--format",
      "hex",
    ]);
    expect(hexResult.exitCode).toBe(0);
    expect(hexResult.stdout).toBe(`${formatHexList(expected)}\n`);
  });

  it("1 色から作るモードで --seed (OKLCH) と --role が計算コアの生成結果と一致する", () => {
    const seed = resolvePickerColor({ l: 0.7, c: 0.16, h: 330 });
    const expected = generateSeededPalette(
      seed,
      "accent",
      "tropical",
      "contrast",
    );

    const result = runCli([
      "--seed",
      "0.7,0.16,330",
      "--role",
      "accent",
      "--preset",
      "tropical",
    ]);
    expect(result.exitCode).toBe(0);

    const parsed = JSON.parse(result.stdout) as {
      mode: string;
      seed: { role: string; pinnedId: string; snapped: boolean };
      colors: readonly { id: string; hex: string }[];
    };
    expect(parsed.mode).toBe("pick");
    expect(parsed.seed.role).toBe("accent");
    expect(parsed.seed.pinnedId).toBe("accent-1");
    expect(parsed.seed.snapped).toBe(false);
    expect(parsed.colors.map((c) => c.hex)).toEqual(expected.map((c) => c.hex));
  });

  it("1 色から作るモードで暗い無彩色の HEX を渡すと有効色域へスナップされ snapped が true になる", () => {
    const result = runCli(["--seed", "#222222", "--role", "base"]);
    expect(result.exitCode).toBe(0);

    const parsed = JSON.parse(result.stdout) as {
      mode: string;
      seed: { input: string; resolvedHex: string; snapped: boolean; oklch: { l: number; c: number } };
      colors: readonly { id: string; hex: string; oklch: { l: number; c: number } }[];
    };
    expect(parsed.mode).toBe("pick");
    expect(parsed.seed.input).toBe("#222222");
    expect(parsed.seed.snapped).toBe(true);
    expect(parsed.seed.resolvedHex).not.toBe("#222222");
    expect(parsed.seed.oklch.c).toBeGreaterThanOrEqual(0.06);
    expect(parsed.colors).toHaveLength(9);
  });

  it("小文字や # なしの HEX も --seed として受け付ける", () => {
    const withHash = runCli(["--seed", "#ff6b9d", "--format", "hex"]);
    const withoutHash = runCli(["--seed", "ff6b9d", "--format", "hex"]);
    expect(withHash.exitCode).toBe(0);
    expect(withoutHash.exitCode).toBe(0);
    expect(withHash.stdout).toBe(withoutHash.stdout);
  });

  it("--random はおまかせ・1 色から作るの両方で動作する", () => {
    const autoRandom = runCli(["--random"], () => 0.5);
    expect(autoRandom.exitCode).toBe(0);
    const autoParsed = JSON.parse(autoRandom.stdout) as {
      mode: string;
      baseHue: number;
    };
    expect(autoParsed.mode).toBe("auto");
    expect(autoParsed.baseHue).not.toBe(210);

    const pickRandom = runCli(["--random", "--role", "accent"], () => 0.25);
    expect(pickRandom.exitCode).toBe(0);
    const pickParsed = JSON.parse(pickRandom.stdout) as {
      mode: string;
      seed: { role: string };
    };
    expect(pickParsed.mode).toBe("pick");
    expect(pickParsed.seed.role).toBe("accent");
  });

  it("--list-presets・--help・--version が正常終了する", () => {
    const presetsJson = runCli(["--list-presets"]);
    expect(presetsJson.exitCode).toBe(0);
    const list = JSON.parse(presetsJson.stdout) as readonly { id: string; label: string }[];
    expect(list.map((item) => item.id)).toContain("picture-book-fresh");

    const presetsText = runCli(["--list-presets", "--format", "hex"]);
    expect(presetsText.exitCode).toBe(0);
    expect(presetsText.stdout).toContain("neon-night\tネオン・ナイトポップ");

    const help = runCli(["--help"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("Usage:");

    const version = runCli(["-v"]);
    expect(version.exitCode).toBe(0);
    expect(version.stdout.trim()).toBe("0.1.0");
  });

  it.each([
    [["--hue", "100", "--seed", "#FF6B9D"], "--hue と --seed"],
    [["--hue", "100", "--random"], "--hue と --random"],
    [["--seed", "#FF6B9D", "--random"], "--seed と --random"],
    [["--role", "base"], "--role は --seed"],
    [["--preset", "unknown"], "無効な --preset"],
    [["--accent", "unknown"], "無効な --accent"],
    [["--role", "shadow"], "無効な --role"],
    [["--format", "yaml"], "無効な --format"],
    [["--hue", "abc"], "無効な --hue"],
    [["--seed", "not-a-color"], "無効な --seed"],
    [["--unknown-flag"], "Unknown option"],
  ])("不正な引数 %j で終了コード 1 とエラーメッセージを返す", (argv, expectedMessage) => {
    const result = runCli(argv);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(expectedMessage);
  });
});
