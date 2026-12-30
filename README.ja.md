# ai-direction-kit

[English](README.md) | 日本語

人間がAIに意図を正確に伝えるための「選ぶ・見比べる・赤を入れる」Agent Skills ツールボックスです。外部サーバーや追加パッケージ不要で、オフラインで動きます。

![ai-direction-kit 概要](assets/overview-ja.png)

## 収録スキル

| スキル名 | 用途 | 動作要件 |
|---|---|---|
| `compare-sheet` | 画像・SVG・動く UI 部品・音声の 3〜4 案を 1 枚の `file://` HTML シートに並べて見比べ、好みの傾向を言語化して認識を合わせる | なし（HTML テンプレート） |
| `visual-pin` | 1 枚の静止画や単一 HTML/SVG 作品にピンと赤丸で指摘を書き込み、座標（`%`）・要素識別子付きテキストを返す（静止画・`<svg>`・`<canvas>` は赤ペン付き PNG 出力にも対応） | Python 3.8 以上・標準ライブラリのみ |
| `vivid-palette` | 黒（`#000000` と明度の低い暗色）と無彩色グレーを使わず、影まで彩度を保った鮮やかな 9 色パレットを OKLCH で決定的に生成する（JSON / CSS 変数 / HEX 出力） | Node.js 22 以上・標準ライブラリのみ |

## 導入と使い方

`npx skills` で個別導入するか、各フォルダ（`skills/<skill-name>`）を `.agents/skills/` または `.claude/skills/` へコピー・シンボリックリンクします。

```bash
npx skills add suppaela2f/ai-direction-kit@compare-sheet
npx skills add suppaela2f/ai-direction-kit@visual-pin
npx skills add suppaela2f/ai-direction-kit@vivid-palette

cp -r skills/<skill-name> .agents/skills/
```

各スキルの手順とオプションは `skills/<skill-name>/SKILL.md` を参照してください。スクリプトを直接実行する場合は次のパスを使います（`compare-sheet` はテンプレートをコピーして比較シート HTML を作成します）。

- `skills/visual-pin/scripts/build_sheet.py`
- `skills/vivid-palette/scripts/vivid-palette.mjs`
- `skills/compare-sheet/assets/sheet-template.html`

## ライセンス

MIT License（`LICENSE`）で公開しています。プルリクエストの受付は行っていません。

## 謝辞

ブラウザで開く単一 HTML シートからターミナルのエージェントへフィードバックテキストを貼り戻すやり方は、まさお氏の公開記事（[AIエージェントとのズレ対策にHTMLの「赤ペン先生」を使い倒して、質問攻めより楽になった理由](https://note.com/masa_wunder/n/nf942b6c4818e)）の「赤ペン先生」アプローチに着想を得ています。
