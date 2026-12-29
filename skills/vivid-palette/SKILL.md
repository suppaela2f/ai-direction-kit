---
name: vivid-palette
description: "Deterministically generate vivid 9-color palettes in OKLCH without black or neutral grays, preserving chroma even in shadow roles (JSON, CSS custom properties, or HEX output). 黒と無彩色グレーを使わない鮮やかな 9 色パレットを OKLCH で決定的に生成する CLI（vivid-palette）を使う。UI・Web アプリ・図解・スライドなどの配色を考えるとき、1 色を基準に残りの配色を組み立てたいとき、CSS 変数や HEX・OKLCH のパレット定義が欲しいときに使う。"
---

# vivid-palette

> **Overview (EN):** Deterministically generate vivid 9-color palettes in OKLCH without black or neutral grays, preserving chroma even in shadow roles. Outputs JSON, CSS custom properties, or HEX using Node.js 22+ stdlib only.

`vivid-palette` は黒（`#000000` や暗すぎる色）と無彩色グレーを使わずに、OKLCH で鮮やかな 9 色パレットを決定的に生成する CLI ツールです。

- 実行スクリプト: `<この skill のディレクトリ>/scripts/vivid-palette.mjs`（Node.js 22+ 標準ライブラリのみ）
- TypeScript ソース: `<この skill のディレクトリ>/src/`
- `PATH` 上に `vivid-palette` がリンクされている環境では、`vivid-palette` コマンド名で直接呼び出すこともできます

## 使い方

### おまかせモード

ベース色相から 9 色を生成します。

```bash
node "<この skill のディレクトリ>/scripts/vivid-palette.mjs" --hue 210 --preset picture-book-fresh
node "<この skill のディレクトリ>/scripts/vivid-palette.mjs" --hue 40 --preset neon-night --accent harmonious --format css
node "<この skill のディレクトリ>/scripts/vivid-palette.mjs" --random --preset tropical --format hex
```

### 1 色から作るモード

基準色と役割を固定して残り 8 色を生成します。

```bash
node "<この skill のディレクトリ>/scripts/vivid-palette.mjs" --seed '#FF6B9D' --role accent --preset neon-night
node "<この skill のディレクトリ>/scripts/vivid-palette.mjs" --seed 0.7,0.16,330 --role main --preset picture-book-fresh --format css
node "<この skill のディレクトリ>/scripts/vivid-palette.mjs" --random --role base --preset nordic-pop
```

- `--seed` には `#RRGGBB`（`#` なし・小文字も可）または `L,C,H` を指定できます。
- 暗い色やくすんだ色を渡した場合は禁止エリアを避けるため有効色域へスナップされます。JSON 出力の `seed.snapped`（暗い色・無彩色の禁止エリアから有効色域へ明度・彩度が調整されたかどうか）と `seed.resolvedHex` でスナップの有無と採用色を確認できます。

### プリセット一覧の確認

```bash
node "<この skill のディレクトリ>/scripts/vivid-palette.mjs" --list-presets
```

## 主なオプション

| オプション | 説明 | 既定値 |
|---|---|---|
| `--hue <0-359>` | ベース色相（おまかせモード。範囲外の数値は `0`〜`359` の整数へ丸めて折り返し。負の値は `--hue=-10` のように `=` で指定） | `210` |
| `--seed <#RRGGBB\|L,C,H>` | 1 色から作るモードの基準色 | — |
| `--role <base\|main\|accent>` | `--seed` / `--random` 時に固定する役割 | `main` |
| `--preset <id>` | `picture-book-fresh` / `neon-night` / `tropical` / `nordic-pop` | `picture-book-fresh` |
| `--accent <contrast\|harmonious>` | アクセントの色相方針（補色系 / 類似色相） | `contrast` |
| `--format <json\|css\|hex>` | 出力形式 | `json` |
| `--random` | ランダム生成（`--role` 併用で 1 色から作るモード） | — |
| `--list-presets` | プリセット一覧を表示 | — |

## 出力される 9 色の役割

生成される 9 色は常に次の固定順で出力されます。

- ベース: `base-1`, `base-2`
- メイン: `main-1`, `main-2`, `main-3`
- アクセント: `accent-1`
- 影: `shadow-1`, `shadow-2`（彩度を保った有彩色の影）
- ハイライト: `highlight-1`

`--format json` では各色の `id`・`role`・`label`・`hex`・`oklch` が返るため、用途に応じたトークン割り当てや検証にそのまま使えます。`--format css` は `:root { --palette-base-1: ...; }` 形式の CSS 変数を出力します。
