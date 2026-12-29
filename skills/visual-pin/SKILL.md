---
name: visual-pin
description: "Generate a self-contained single-file HTML annotation sheet (file://) to place numbered pins and red circles on images or single-file HTML/SVG works, returning coordinates, DOM element selectors, and annotated PNGs. ビジュアル指摘を書き込む指摘シートを作る。静止画や単一ファイルの HTML / SVG 作品の 1 か所ずつに、ピンと赤丸で指摘を付けて、座標と要素 ID 付きのテキスト、赤ペン付きの PNG を受け取る。「ビジュアル指摘」「ピンで指摘」「赤丸で指摘したい」「visual-pin」で使う。複数案の比較は compare-sheet を使う。"
---

# visual-pin

> **Overview (EN):** Generate a self-contained single-file HTML annotation sheet (`file://`) for images or single-file HTML/SVG works so humans can place numbered pins and red circles with notes, returning coordinates (`%`), DOM element selectors, and annotated PNGs.

静止画や、自分で作った HTML / SVG 作品について、「ここをこう直したい」を位置つきで受け取るためのスキル。人はブラウザで指摘シートを開き、作品の上にピンと赤丸を置いてメモを書く。エージェントは返ってきた【ビジュアル指摘】の番号・座標・要素識別子を手がかりに直す。

## 使う場面

- 1 枚の絵や、動く HTML / SVG 作品の特定の場所を指したいとき
- 言葉だけでは場所が伝わりにくいとき

使わない場面は次の 2 つ。

- 複数案の比較は `compare-sheet`
- 設計方針の合意や長文原稿の推敲・添削には使わない

## 入力

- 対象は `.png` / `.jpg` / `.jpeg` / `.webp` / `.html` / `.htm` / `.svg` の 7 種類
- 対象は自分で作ったローカルの作品に限る。指摘シートは `iframe` に `sandbox` を付けずに作品を読み込むため、作品のスクリプトは指摘シートの画面に触れられる。知らない第三者の HTML はシートにしない
- 外部 URL と相対パスの資産は読み込まれない。作品は 1 ファイルで完結させる

## 手順

1. 指摘シートを作る

```bash
python3 "<この skill のディレクトリ>/scripts/build_sheet.py" \
  --input <対象ファイル> --topic <英数字スラッグ> [--title <表示タイトル>] [--out-dir <出力先ディレクトリ>]
```

標準出力に生成した HTML の絶対パスが 1 行出る。`--output` と `--out-dir` は同時に指定できない。`--output` を省くと `<topic>-NN.html` へ連番で書き出され、出力先ディレクトリは `--out-dir`、環境変数 `VISUAL_PIN_OUTPUT_DIR`、`./visual-pin` の順に決まる（ワークスペースで出力先ディレクトリの指定がある場合はそれに従う）。

2. 標準出力のパスを人に伝え、次のように案内して応答を終える

「ブラウザで開いて指摘し、『貼り付ける文章を作る』で出たテキストを貼ってください。PNG は必要なら添えてください」

3. 貼られた【ビジュアル指摘】を読み、番号ごとの座標（`%`）・要素識別子・メモを手がかりに対象のファイルを直す

## 注意

- スクリプト実行を制限するプレビュー画面（厳しい CSP 環境）では動かないため、通常のブラウザで `file://` として開くよう案内する
- `xdg-open` は使わない。人の画面を勝手に開かない
- 赤ペン付き PNG の出力に対応するのは静止画と `<svg>` / `<canvas>` を含む作品。一般の HTML DOM 作品は PNG 非対応のため、【ビジュアル指摘】のテキストで共有する
- 生成時に `警告: ` で始まる行が出たら、その内容を人に伝える。外部 URL と相対パスの資産は読み込まれない
- 20 MiB を超える静止画はシートが重くなる。警告が出ても生成は続く
- 生成したシートは自動では消えない。不要になったら人が出力先ディレクトリから消す
- `--topic` に使えるのは半角英数字・ハイフン・アンダースコアの 1〜64 文字（`[A-Za-z0-9_-]{1,64}`）。出力先の連番は `01`〜`99` で、99 に達するとエラーになる
- 直したあと同じ `--topic` で作り直すと、新しい連番のシートができる。既存のシートは自動では追従しない

## 関連

- 生成 CLI: `<この skill のディレクトリ>/scripts/build_sheet.py`
