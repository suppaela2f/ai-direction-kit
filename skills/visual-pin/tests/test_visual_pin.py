"""visual-pin（build_sheet.py / pin-template.html）の受入条件テスト。

AC-01〜AC-24 と出力先の境界条件を、`tmp_path` に生成した指摘シートとヘッドレス Chromium（Playwright）で検証する。
生成物はすべて一時ディレクトリ（`tmp_path`）の中に収め、既定の出力先や作業ディレクトリへは書かない
（`VISUAL_PIN_OUTPUT_DIR` または `--out-dir` で `tmp_path` に差し替える）。AC-25（静的確認）と AC-26（実機確認）は
ここでは扱わない。

使い方:
    uv run --no-project --with pytest==9.2.0 --with playwright==1.64.1 \\
      pytest tests/test_visual_pin.py -v
    uv run --no-project --with pytest==9.2.0 --with playwright==1.64.1 \\
      pytest tests/test_visual_pin.py -k ac07

終了コード:
    0 = 全テスト通過
    1 = 失敗あり

関連ドキュメント:
    - ../SKILL.md
"""

from __future__ import annotations

import base64
import json
import math
import os
import re
import stat
import struct
import subprocess
import sys
import zlib
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path

import pytest
from playwright.sync_api import Browser, BrowserContext, Page, sync_playwright

BUILD_SHEET = Path(__file__).resolve().parents[1] / "scripts" / "build_sheet.py"
READY_TIMEOUT_MS = 20000
SETTLE_MS = 500
TAB_LIMIT = 40
BUILD_TIMEOUT_SEC = 120
DOWNLOAD_TIMEOUT_MS = 20000
MIB = 1024 * 1024
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
RED_RULE = "red"
BLUE_RULE = "blue"
PAYLOAD_PATTERN = re.compile(r'<script type="application/json" id="vp-payload">(.*?)</script>', re.DOTALL)
COORD_RANGE_PATTERN = re.compile(r"範囲\(([\d.]+)%×([\d.]+)%\)")

POND_FIXTURE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0}</style></head>
<body>
<svg viewBox="0 0 800 400" width="100%">
  <g id="pond"><path d="M100 100 H700 V300 H100 Z" fill="#cfe3e8"></path></g>
  <rect class="pad" x="50" y="340" width="120" height="40" fill="#e8d9c0"></rect>
</svg>
</body></html>
"""

RAF_CANCEL_FIXTURE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0}</style></head>
<body>
<div id="one-shot-count">0</div>
<div id="loop-count">0</div>
<div id="queued-count">0</div>
<div id="stale-b-count">0</div>
<script>
var loopHandle = null;
var queuedHandle = null;

function bump(id) {
  var element = document.getElementById(id);
  element.textContent = String(Number(element.textContent) + 1);
}

window.vpRun = {
  oneShotThenCancel: function () {
    var handle = requestAnimationFrame(function () {
      bump("one-shot-count");
    });
    cancelAnimationFrame(handle);
  },
  startLoop: function () {
    function tick() {
      bump("loop-count");
      loopHandle = requestAnimationFrame(tick);
    }
    loopHandle = requestAnimationFrame(tick);
  },
  stopLoop: function () {
    if (loopHandle === null) return;
    cancelAnimationFrame(loopHandle);
    loopHandle = null;
  },
  scheduleWhilePaused: function () {
    queuedHandle = requestAnimationFrame(function () {
      bump("queued-count");
    });
  },
  cancelScheduled: function () {
    if (queuedHandle === null) return;
    cancelAnimationFrame(queuedHandle);
    queuedHandle = null;
  },
  startLoopAndPause: function () {
    function tick() {
      bump("loop-count");
      loopHandle = requestAnimationFrame(tick);
    }
    loopHandle = requestAnimationFrame(tick);
    window.__visualPin.pause();
  },
  resumeAnimations: function () {
    window.__visualPin.resume();
  },
  scheduleStaleCancelScene: function () {
    requestAnimationFrame(function () {
      bump("stale-b-count");
    });
    var stale = requestAnimationFrame(function () {});
    cancelAnimationFrame(stale);
    cancelAnimationFrame(stale);
  }
};
</script>
</body></html>
"""

COUNT_FIXTURE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0}</style></head>
<body>
<div id="click-count">0</div>
<button id="inc" type="button" style="width:160px;height:60px">増やす</button>
<script>
document.getElementById("inc").addEventListener("click", function () {
  var counter = document.getElementById("click-count");
  counter.textContent = String(Number(counter.textContent) + 1);
});
</script>
</body></html>
"""

CSS_ANIMATION_FIXTURE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0}
@keyframes vp-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
#spin { width:120px; height:120px; background:#7fb069; animation: vp-spin 2s linear infinite; }
</style></head>
<body><div id="spin"></div></body></html>
"""

RAF_FIXTURE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0}</style></head>
<body><div id="raf-count">0</div>
<script>
var count = 0;
var element = document.getElementById("raf-count");
function tick() {
  count += 1;
  element.textContent = String(count);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
</script>
</body></html>
"""

SVG_IN_HTML_FIXTURE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0}</style></head>
<body><svg viewBox="0 0 200 120" width="100%"><circle cx="100" cy="60" r="50" fill="#cfe3e8"></circle></svg></body></html>
"""

BLUE_SVG_FIXTURE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0}
svg rect { fill: #1e6091; }
</style></head>
<body><svg viewBox="0 0 400 300" width="100%"><rect x="0" y="0" width="400" height="300"></rect></svg></body></html>
"""

PLAIN_DOM_FIXTURE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0}</style></head>
<body><div class="note" style="width:300px;height:120px;background:#e8e8e8">テキストだけの作品</div></body></html>
"""

SCRIPT_ESCAPE_FIXTURE = """<!DOCTYPE html>
<html><head><meta charset="utf-8">
<style>/* </script> " を CSS のコメントに置いてもブラウザは壊れない */ html,body{margin:0;padding:0}</style>
</head>
<body><div id="note" style="width:400px;height:200px">引用符 " と &lt;tag&gt; と </script></div>
<script>var marker = "<" + ">" + '"';</script>
</body></html>
"""

EXTERNAL_REF_FIXTURE = """<!DOCTYPE html>
<html><head><meta charset="utf-8">
<link rel="stylesheet" href="./a.css">
<style>html,body{margin:0;padding:0}</style>
</head>
<body><img src="https://example.invalid/x.png" alt="外部画像"><div id="box">本文</div></body></html>
"""

CLIPBOARD_OFF_SCRIPT = (
    "Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });"
)

STORAGE_BROKEN_SCRIPT = """(() => {
  const deny = () => { throw new DOMException('blocked', 'SecurityError'); };
  Storage.prototype.getItem = deny;
  Storage.prototype.setItem = deny;
  Storage.prototype.removeItem = deny;
})();"""

COUNT_PIXELS_JS = """
async ([url, rule]) => {
  const image = new Image();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('decode failed'));
    image.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const matches = rule === 'red'
      ? (r > 180 && g < 80 && b < 80)
      : (Math.abs(r - 30) <= 12 && Math.abs(g - 96) <= 12 && Math.abs(b - 145) <= 12);
    if (matches) total += 1;
  }
  return total;
}
"""

FRAME_CENTER_JS = """
(selector) => {
  const frame = document.getElementById('vp-frame');
  const inner = frame.contentDocument.querySelector(selector).getBoundingClientRect();
  const outer = frame.getBoundingClientRect();
  const ratio = outer.width / frame.clientWidth;
  return {
    x: outer.left + (inner.left + inner.width / 2) * ratio,
    y: outer.top + (inner.top + inner.height / 2) * ratio
  };
}
"""

FRAME_TEXT_JS = """
(selector) => {
  const frame = document.getElementById('vp-frame');
  const element = frame.contentDocument.querySelector(selector);
  return element ? element.textContent : null;
}
"""

FRAME_STYLE_JS = """
([selector, property]) => {
  const frame = document.getElementById('vp-frame');
  const element = frame.contentDocument.querySelector(selector);
  return getComputedStyle(element)[property];
}
"""


@dataclass
class SheetPage:
    page: Page
    console_errors: list[str] = field(default_factory=list)
    page_errors: list[str] = field(default_factory=list)
    finished_requests: list[str] = field(default_factory=list)
    failed_requests: list[tuple[str, str | None]] = field(default_factory=list)


@pytest.fixture(scope="session")
def browser() -> Iterator[Browser]:
    with sync_playwright() as playwright:
        instance = playwright.chromium.launch()
        yield instance
        instance.close()


def run_build(args: list[str], out_dir: Path) -> subprocess.CompletedProcess[str]:
    """build_sheet.py を、出力先だけを差し替えて実行する。"""
    environment = dict(os.environ)
    environment["VISUAL_PIN_OUTPUT_DIR"] = str(out_dir)
    return subprocess.run(
        [sys.executable, str(BUILD_SHEET), *args],
        capture_output=True,
        text=True,
        timeout=BUILD_TIMEOUT_SEC,
        env=environment,
        check=False,
    )


def run_build_without_output_dir(args: list[str], cwd: Path) -> subprocess.CompletedProcess[str]:
    """VISUAL_PIN_OUTPUT_DIR を外した環境で、指定ディレクトリを作業ディレクトリにして実行する。"""
    environment = {key: value for key, value in os.environ.items() if key != "VISUAL_PIN_OUTPUT_DIR"}
    return subprocess.run(
        [sys.executable, str(BUILD_SHEET), *args],
        capture_output=True,
        text=True,
        timeout=BUILD_TIMEOUT_SEC,
        env=environment,
        cwd=cwd,
        check=False,
    )


def build_sheet(tmp_path: Path, source: Path, *, topic: str = "sheet") -> Path:
    """指摘シートを 1 枚生成し、そのパスを返す。"""
    out_dir = tmp_path / "out"
    out_dir.mkdir(parents=True, exist_ok=True)
    result = run_build(["--input", str(source), "--topic", topic], out_dir)
    assert result.returncode == 0, f"build_sheet.py が失敗しました: {result.stderr}"
    return Path(result.stdout.strip())


def open_sheet(
    browser: Browser,
    sheet_path: Path,
    *,
    viewport: tuple[int, int] = (1280, 800),
    init_scripts: tuple[str, ...] = (),
    context: BrowserContext | None = None,
) -> SheetPage:
    """指摘シートを file:// として開き、読み込み完了まで待つ。"""
    if context is None:
        context = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]})
    for script in init_scripts:
        context.add_init_script(script=script)
    page = context.new_page()
    opened = SheetPage(page=page)
    page.on("console", lambda message: opened.console_errors.append(message.text) if message.type == "error" else None)
    page.on("pageerror", lambda error: opened.page_errors.append(str(error)))
    page.on("requestfinished", lambda request: opened.finished_requests.append(request.url))
    page.on("requestfailed", lambda request: opened.failed_requests.append((request.url, request.failure)))
    page.goto(sheet_path.resolve().as_uri())
    page.wait_for_selector('body[data-ready="1"]', timeout=READY_TIMEOUT_MS)
    return opened


def stage_point(page: Page, x_pct: float, y_pct: float) -> tuple[float, float]:
    """ステージの % 座標を、ビューポートの座標にする。"""
    box = page.locator("#vp-content").bounding_box()
    assert box is not None, "ステージの矩形が取れません"
    return (box["x"] + box["width"] * x_pct / 100, box["y"] + box["height"] * y_pct / 100)


def drag(page: Page, start: tuple[float, float], offset: tuple[int, int]) -> None:
    """始点を整数の CSS px に丸めてから、整数の距離だけドラッグする。"""
    x0, y0 = round(start[0]), round(start[1])
    page.mouse.move(x0, y0)
    page.mouse.down()
    page.mouse.move(x0 + offset[0], y0 + offset[1], steps=4)
    page.mouse.up()


def call_frame_api(page: Page, name: str) -> None:
    """iframe の中の作品が公開している操作（window.vpRun）を呼ぶ。eval は CSP で止まるため使わない。"""
    page.evaluate("(name) => { document.getElementById('vp-frame').contentWindow.vpRun[name](); }", name)


def frame_center(page: Page, selector: str) -> tuple[float, float]:
    """iframe の中の要素の中心を、ビューポートの座標で返す。"""
    point = page.evaluate(FRAME_CENTER_JS, selector)
    return (point["x"], point["y"])


def count_pixels(browser: Browser, png_bytes: bytes, rule: str) -> int:
    """PNG を canvas に描き、条件に合う画素を数える。"""
    data_url = "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")
    context = browser.new_context()
    page = context.new_page()
    page.set_content("<canvas id='probe'></canvas>")
    total = page.evaluate("(" + COUNT_PIXELS_JS + ")", [data_url, rule])
    context.close()
    return total


def write_png(path: Path, width: int, height: int, rgb: tuple[int, int, int]) -> None:
    """単色の PNG を標準ライブラリだけで書く。"""
    raw = b"".join(b"\x00" + bytes(rgb) * width for _ in range(height))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    path.write_bytes(PNG_SIGNATURE + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def pad_png(base: bytes, target_size: int) -> bytes:
    """有効な PNG のまま、IEND の前に私用チャンクを挟んで大きさを合わせる。"""
    iend_start = base.rindex(b"IEND") - 4
    payload_size = target_size - len(base) - 12
    assert payload_size >= 0, "元の PNG が大きすぎます"
    data = b"\x00" * payload_size
    chunk = struct.pack(">I", payload_size) + b"vpPd" + data + struct.pack(">I", zlib.crc32(b"vpPd" + data) & 0xFFFFFFFF)
    return base[:iend_start] + chunk + base[iend_start:]


def read_payload(sheet_path: Path) -> dict:
    """生成したシートの埋め込み JSON を読む。"""
    match = PAYLOAD_PATTERN.search(sheet_path.read_text(encoding="utf-8"))
    assert match is not None, "シートに #vp-payload がありません"
    return json.loads(match.group(1))


def write_source(directory: Path, name: str, text: str) -> Path:
    path = directory / name
    path.write_text(text, encoding="utf-8")
    return path


def encode_still_variants(browser: Browser, png_bytes: bytes) -> tuple[bytes, bytes]:
    """Playwright のページで JPEG / WebP のバイト列を作る。"""
    data_url = "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")
    context = browser.new_context()
    page = context.new_page()
    page.set_content("<canvas id='probe'></canvas>")
    encoded = page.evaluate(
        """async (url) => {
            const image = new Image();
            await new Promise((resolve, reject) => {
              image.onload = resolve;
              image.onerror = () => reject(new Error('decode failed'));
              image.src = url;
            });
            const canvas = document.getElementById('probe');
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            const context = canvas.getContext('2d');
            context.drawImage(image, 0, 0);
            return [canvas.toDataURL('image/jpeg', 0.9), canvas.toDataURL('image/webp', 0.9)];
        }""",
        data_url,
    )
    context.close()
    return (base64.b64decode(encoded[0].split(",", 1)[1]), base64.b64decode(encoded[1].split(",", 1)[1]))


def item_types(page: Page) -> list[str]:
    return [item["type"] for item in page.evaluate("window.visualPinSheet.getItems()")]


def card_texts(page: Page, selector: str) -> list[str]:
    return page.locator(selector).all_text_contents()


def pin_center(page: Page, index: int = 0) -> tuple[float, float]:
    box = page.locator(".vp-pin").nth(index).bounding_box()
    assert box is not None, "ピンの矩形が取れません"
    return (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)


def distance(first: tuple[float, float], second: tuple[float, float]) -> float:
    return math.hypot(first[0] - second[0], first[1] - second[1])


# --- AC-01 / AC-02: 埋め込みと読み込み -------------------------------------


def test_ac01_image_formats(browser: Browser, tmp_path: Path) -> None:
    """AC-01: png/jpg/webp が Base64 で埋め込まれ、エラーなく表示される。"""
    png_path = tmp_path / "still.png"
    write_png(png_path, 240, 180, (180, 200, 160))
    jpeg_bytes, webp_bytes = encode_still_variants(browser, png_path.read_bytes())
    jpeg_path = tmp_path / "still.jpg"
    jpeg_path.write_bytes(jpeg_bytes)
    webp_path = tmp_path / "still.webp"
    webp_path.write_bytes(webp_bytes)

    for source, mime_type in ((png_path, "image/png"), (jpeg_path, "image/jpeg"), (webp_path, "image/webp")):
        sheet = build_sheet(tmp_path, source, topic="img")
        assert f"data:{mime_type};base64," in sheet.read_text(encoding="utf-8"), f"AC-01: {mime_type} の Data URL がありません"
        opened = open_sheet(browser, sheet)
        natural_width = opened.page.evaluate("document.getElementById('vp-image').naturalWidth")
        assert natural_width > 0, f"AC-01: {mime_type} の naturalWidth が 0 です"
        opened.page.wait_for_timeout(SETTLE_MS)
        assert opened.console_errors == [], f"AC-01: {mime_type} のコンソールエラー: {opened.console_errors}"
        assert opened.page_errors == [], f"AC-01: {mime_type} のページ例外: {opened.page_errors}"


def test_ac02_markup_embedding(browser: Browser, tmp_path: Path) -> None:
    """AC-02: html と単独 svg が iframe[srcdoc] の中で描画される。"""
    html_path = write_source(tmp_path, "art.html", SVG_IN_HTML_FIXTURE)
    svg_path = write_source(
        tmp_path,
        "art.svg",
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120">'
        '<circle cx="100" cy="60" r="50" fill="#cfe3e8"></circle></svg>\n',
    )

    for source in (html_path, svg_path):
        sheet = build_sheet(tmp_path, source, topic="markup")
        assert "srcdoc" in sheet.read_text(encoding="utf-8"), f"AC-02: {source.name} に srcdoc がありません"
        opened = open_sheet(browser, sheet)
        width = opened.page.evaluate(
            "document.getElementById('vp-frame').contentDocument.querySelector('svg').getBoundingClientRect().width"
        )
        assert width > 0, f"AC-02: {source.name} の svg の幅が 0 です"
        opened.page.wait_for_timeout(SETTLE_MS)
        assert opened.console_errors == [], f"AC-02: {source.name} のコンソールエラー: {opened.console_errors}"
        assert opened.page_errors == [], f"AC-02: {source.name} のページ例外: {opened.page_errors}"


# --- AC-03〜AC-05 / AC-13: ピンと赤丸 -------------------------------------


def test_ac03_pin_at_center(browser: Browser, tmp_path: Path) -> None:
    """AC-03: ステージ中央のクリックで ① のピンが置かれる。"""
    still = tmp_path / "still.png"
    write_png(still, 400, 300, (210, 210, 200))
    opened = open_sheet(browser, build_sheet(tmp_path, still))
    page = opened.page
    page.mouse.click(*stage_point(page, 50, 50))

    assert page.locator(".vp-card").count() == 1, "AC-03: 指摘カードが 1 件ではありません"
    assert page.locator(".vp-num").first.text_content().strip() == "①", "AC-03: 番号が ① ではありません"
    item = page.evaluate("window.visualPinSheet.getItems()")[0]
    assert abs(item["xPct"] - 50.0) <= 1.5, f"AC-03: xPct が 50.0 から離れています: {item['xPct']}"
    assert abs(item["yPct"] - 50.0) <= 1.5, f"AC-03: yPct が 50.0 から離れています: {item['yPct']}"


def test_ac04_drag_creates_circles(browser: Browser, tmp_path: Path) -> None:
    """AC-04: 8px ちょうどと 40px のドラッグが赤丸として置かれる。"""
    still = tmp_path / "still.png"
    write_png(still, 400, 300, (210, 210, 200))
    opened = open_sheet(browser, build_sheet(tmp_path, still))
    page = opened.page

    drag(page, stage_point(page, 30, 30), (8, 0))
    assert item_types(page) == ["circle"], f"AC-04: 8px のドラッグが赤丸ではありません: {item_types(page)}"
    drag(page, stage_point(page, 30, 60), (40, 0))
    assert item_types(page) == ["circle", "circle"], f"AC-04: 40px のドラッグが赤丸ではありません: {item_types(page)}"

    for index in (0, 1):
        coord = page.locator(".vp-coord").nth(index).text_content() or ""
        assert "中心(" in coord and "範囲(" in coord, f"AC-04: 座標の表示が足りません: {coord}"
        found = COORD_RANGE_PATTERN.search(coord)
        assert found is not None, f"AC-04: 範囲の表示が読めません: {coord}"
        assert float(found.group(1)) > 0 and float(found.group(2)) > 0, f"AC-04: 範囲が正の値ではありません: {coord}"


def test_ac04_drag_preview_visible_during_drag(browser: Browser, tmp_path: Path) -> None:
    """AC-04: 赤丸のドラッグ中は点線プレビューが表示され、離すと消えて確定する。"""
    still = tmp_path / "still.png"
    write_png(still, 400, 300, (210, 210, 200))
    opened = open_sheet(browser, build_sheet(tmp_path, still, topic="preview"))
    page = opened.page

    start_x, start_y = stage_point(page, 30, 30)
    page.mouse.move(start_x, start_y)
    page.mouse.down()
    page.mouse.move(start_x + 60, start_y + 40)
    preview_box = page.locator(".vp-circle-preview").bounding_box()
    assert preview_box is not None and preview_box["width"] > 20 and preview_box["height"] > 20, (
        f"AC-04: ドラッグ中にプレビューが表示されていません: {preview_box}"
    )
    page.mouse.up()
    assert page.locator(".vp-circle-preview").count() == 0, "AC-04: 離した後にプレビューが残っています"
    assert page.locator(".vp-circle").count() == 1, "AC-04: 離した後に赤丸が確定していません"


def test_ac10_png_preview_shown_on_save(browser: Browser, tmp_path: Path) -> None:
    """AC-10: PNG保存後にプレビュー画像が表示され、右クリックで保存・コピーできる。"""
    still = tmp_path / "still.png"
    write_png(still, 200, 150, (200, 210, 190))
    opened = open_sheet(browser, build_sheet(tmp_path, still, topic="pngpreview"))
    page = opened.page

    page.mouse.click(*stage_point(page, 50, 50))
    with page.expect_download():
        page.click("#vp-png")
    page.locator("#vp-png-preview-wrap:not([hidden])").wait_for(timeout=3000)
    src = page.locator("#vp-png-preview").get_attribute("src") or ""
    assert src.startswith("data:image/png;base64,"), f"AC-10: PNG プレビューの src が不正です: {src[:40]}"
    natural_w = page.evaluate("document.getElementById('vp-png-preview').naturalWidth")
    assert natural_w == 200, f"AC-10: PNG プレビューの幅が想定と違います: {natural_w}"


def test_ac05_threshold_and_clamp(browser: Browser, tmp_path: Path) -> None:
    """AC-05: 8px 未満はピン、ステージ外の終点は 0〜100% に収まる。"""
    still = tmp_path / "still.png"
    write_png(still, 400, 300, (210, 210, 200))
    opened = open_sheet(browser, build_sheet(tmp_path, still))
    page = opened.page

    drag(page, stage_point(page, 30, 30), (5, 0))
    assert item_types(page) == ["pin"], f"AC-05: 5px のドラッグがピンではありません: {item_types(page)}"

    drag(page, stage_point(page, 90, 50), (400, 0))
    circle = page.evaluate("window.visualPinSheet.getItems()")[-1]
    end_x = 2 * circle["xPct"] - 90
    assert abs(end_x - 100.0) <= 0.1, f"AC-05: 終点が 100.0% にクランプされていません: {end_x}"
    assert 0.0 <= circle["xPct"] <= 100.0, f"AC-05: 中心が 0〜100% の外です: {circle['xPct']}"


def test_ac13_resize_keeps_alignment(browser: Browser, tmp_path: Path) -> None:
    """AC-13: ビューポートを変えてもピンと #pond の中心が 2.0px 以内で一致する。"""
    pond = write_source(tmp_path, "pond.html", POND_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, pond), viewport=(1280, 800))
    page = opened.page

    page.mouse.click(*frame_center(page, "#pond path"))
    before = distance(pin_center(page), frame_center(page, "#pond path"))
    assert before <= 2.0, f"AC-13: リサイズ前のずれが 2.0px を超えています: {before}"

    page.set_viewport_size({"width": 800, "height": 600})
    page.evaluate("() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
    after = distance(pin_center(page), frame_center(page, "#pond path"))
    assert after <= 2.0, f"AC-13: リサイズ後のずれが 2.0px を超えています: {after}"


def test_ac13_initial_narrow_viewport_renders_and_pins(browser: Browser, tmp_path: Path) -> None:
    """AC-13: 900px 未満の狭幅で初回表示してもステージが潰れずピンを置ける。"""
    pond = write_source(tmp_path, "pond.html", POND_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, pond), viewport=(800, 900))
    page = opened.page

    ov_box = page.locator("#vp-overlay").bounding_box()
    assert ov_box is not None, "AC-13: 狭幅初回表示で #vp-overlay が描画されていません"
    assert ov_box["width"] >= 700, f"AC-13: 狭幅初回表示で #vp-overlay 幅が潰れています: {ov_box}"
    assert ov_box["height"] >= 400, f"AC-13: 狭幅初回表示で #vp-overlay 高さが潰れています: {ov_box}"

    page.mouse.click(*frame_center(page, "#pond path"))
    items = page.evaluate("window.visualPinSheet.getItems()")
    assert len(items) == 1 and items[0]["element"] == "#pond", f"AC-13: 狭幅初回表示でピン配置に失敗しました: {items}"


# --- AC-06: 要素識別子 -----------------------------------------------------


def test_ac06_element_identifier(browser: Browser, tmp_path: Path) -> None:
    """AC-06: #pond / rect.pad / null が順に記録される。"""
    pond = write_source(tmp_path, "pond.html", POND_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, pond))
    page = opened.page

    page.mouse.click(*frame_center(page, "#pond path"))
    page.mouse.click(*frame_center(page, "rect.pad"))
    elements = [item["element"] for item in page.evaluate("window.visualPinSheet.getItems()")]
    assert elements == ["#pond", "rect.pad"], f"AC-06: 要素識別子が想定と違います: {elements}"

    still = tmp_path / "still.png"
    write_png(still, 200, 150, (200, 200, 190))
    opened_still = open_sheet(browser, build_sheet(tmp_path, still, topic="still"))
    page_still = opened_still.page
    page_still.mouse.click(*stage_point(page_still, 40, 40))
    assert page_still.evaluate("window.visualPinSheet.getItems()")[0]["element"] is None, "AC-06: 静止画の要素識別子が null ではありません"
    assert "要素: なし" in (page_still.locator(".vp-element").first.text_content() or ""), "AC-06: カードに 要素: なし がありません"
    page_still.click("#vp-make-text")
    assert "要素: なし" in page_still.input_value("#vp-output"), "AC-06: テキスト出力に 要素: なし がありません"


# --- AC-07: 削除・1つ戻す・全消去 -----------------------------------------


def test_ac07_delete_undo_clear(browser: Browser, tmp_path: Path) -> None:
    """AC-07: 削除で番号が詰まり、1つ戻す・全消去・1つ戻すが順に効く。"""
    still = tmp_path / "still.png"
    write_png(still, 400, 300, (210, 210, 200))
    opened = open_sheet(browser, build_sheet(tmp_path, still))
    page = opened.page

    for x_pct in (20, 40, 60):
        page.mouse.click(*stage_point(page, x_pct, 50))
    memos = page.locator("input.vp-memo")
    for index, memo in enumerate(("メモ1", "メモ2", "メモ3")):
        memos.nth(index).fill(memo)

    page.locator("button.vp-delete").nth(1).click()
    assert card_texts(page, ".vp-num") == ["①", "②"], f"AC-07: 番号が詰まっていません: {card_texts(page, '.vp-num')}"
    assert [memos.nth(i).input_value() for i in range(2)] == ["メモ1", "メモ3"], "AC-07: 残ったメモが想定と違います"

    page.click("#vp-undo")
    assert page.locator(".vp-card").count() == 3, "AC-07: 1つ戻すで 3 件に戻りません"
    assert [page.locator("input.vp-memo").nth(i).input_value() for i in range(3)] == ["メモ1", "メモ2", "メモ3"], "AC-07: 戻したメモが想定と違います"

    page.click("#vp-clear")
    assert page.locator(".vp-card").count() == 0, "AC-07: 全消去で 0 件になりません"

    page.click("#vp-undo")
    assert page.locator(".vp-card").count() == 3, "AC-07: 全消去の 1つ戻すで 3 件に戻りません"


def test_ac07_multi_step_undo(browser: Browser, tmp_path: Path) -> None:
    """AC-07: 1つ戻すを複数回押して 2 ステップ以上前に戻せる。"""
    still = tmp_path / "still.png"
    write_png(still, 200, 150, (200, 200, 190))
    opened = open_sheet(browser, build_sheet(tmp_path, still, topic="undo"))
    page = opened.page

    for pos in ((20, 20), (50, 50), (80, 80)):
        page.mouse.click(*stage_point(page, *pos))
    assert len(page.evaluate("window.visualPinSheet.getItems()")) == 3

    page.click("#vp-undo")
    assert len(page.evaluate("window.visualPinSheet.getItems()")) == 2
    page.click("#vp-undo")
    assert len(page.evaluate("window.visualPinSheet.getItems()")) == 1
    page.click("#vp-undo")
    assert len(page.evaluate("window.visualPinSheet.getItems()")) == 0


def test_ac02_sandboxed_opaque_origin_works(browser: Browser, tmp_path: Path) -> None:
    """AC-02: sandbox='allow-scripts' の不透明オリジン内でも postMessage 経由で描画・ピン配置・要素識別・一時停止が動く。"""
    pond = write_source(tmp_path, "pond.html", POND_FIXTURE)
    sheet_path = build_sheet(tmp_path, pond, topic="sandbox")
    sheet_html = sheet_path.read_text(encoding="utf-8")
    escaped = (
        sheet_html.replace("&", "&amp;")
        .replace('"', "&quot;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )
    host = tmp_path / "paseo-host.html"
    host.write_text(
        f'<!doctype html><html><body style="margin:0">'
        f'<iframe id="host" sandbox="allow-scripts" style="width:1200px;height:800px;border:0" srcdoc="{escaped}"></iframe>'
        f"</body></html>",
        encoding="utf-8",
    )
    context = browser.new_context(viewport={"width": 1220, "height": 820})
    page = context.new_page()
    try:
        page.goto(host.as_uri())
        frame = page.frame_locator("#host")
        frame.locator("body[data-ready='1']").wait_for(timeout=5000)
        ov = frame.locator("#vp-overlay").bounding_box()
        assert ov is not None and ov["width"] >= 700 and ov["height"] >= 400, (
            f"AC-02: sandbox 内で #vp-overlay が潰れています: {ov}"
        )

        # POND_FIXTURE の #pond は (320..520, 220..360) なので中央付近 (420/1280, 290/800) をクリックする
        page.mouse.click(ov["x"] + ov["width"] * (420 / 1280), ov["y"] + ov["height"] * (290 / 800))
        frame.locator(".vp-card").first.wait_for(timeout=3000)
        frame.locator(".vp-element", has_text="#pond").wait_for(timeout=3000)
        frame.locator("#vp-pause").click()
        assert frame.locator("#vp-pause").text_content() == "再開"
    finally:
        context.close()


# --- AC-08: 操作 / 指摘モード ---------------------------------------------


def test_ac08_mode_switch(browser: Browser, tmp_path: Path) -> None:
    """AC-08: 操作モードでは作品が押せ、指摘モードでは指摘が増える。"""
    fixture = write_source(tmp_path, "count.html", COUNT_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, fixture))
    page = opened.page

    page.click("#vp-mode-operate")
    page.mouse.click(*frame_center(page, "#inc"))
    assert page.evaluate(FRAME_TEXT_JS, "#click-count") == "1", "AC-08: 操作モードで作品のボタンが押せていません"
    assert page.locator(".vp-card").count() == 0, "AC-08: 操作モードで指摘が増えています"

    page.click("#vp-mode-pin")
    page.mouse.click(*frame_center(page, "#inc"))
    assert page.locator(".vp-card").count() == 1, "AC-08: 指摘モードで指摘が増えていません"
    assert page.evaluate(FRAME_TEXT_JS, "#click-count") == "1", "AC-08: 指摘モードで作品のボタンが押されています"


# --- AC-09 / AC-20: 一時停止 ----------------------------------------------


def test_ac09_css_animation_pause(browser: Browser, tmp_path: Path) -> None:
    """AC-09: 一時停止で animation-play-state が paused、再開で running になる。"""
    fixture = write_source(tmp_path, "spin.html", CSS_ANIMATION_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, fixture))
    page = opened.page

    page.click("#vp-pause")
    paused = page.evaluate(FRAME_STYLE_JS, ["#spin", "animationPlayState"])
    assert paused == "paused", f"AC-09: 一時停止後の animationPlayState が paused ではありません: {paused}"

    page.click("#vp-pause")
    running = page.evaluate(FRAME_STYLE_JS, ["#spin", "animationPlayState"])
    assert running == "running", f"AC-09: 再開後の animationPlayState が running ではありません: {running}"


def test_ac20_request_animation_frame_pause(browser: Browser, tmp_path: Path) -> None:
    """AC-20: 一時停止中は rAF のカウンタが止まり、再開で増える。"""
    fixture = write_source(tmp_path, "raf.html", RAF_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, fixture))
    page = opened.page

    page.wait_for_timeout(SETTLE_MS)
    page.click("#vp-pause")
    just_after = int(page.evaluate(FRAME_TEXT_JS, "#raf-count"))
    page.wait_for_timeout(300)
    later = int(page.evaluate(FRAME_TEXT_JS, "#raf-count"))
    assert just_after == later, f"AC-20: 一時停止中にカウンタが進みました: {just_after} -> {later}"

    page.click("#vp-pause")
    page.wait_for_timeout(300)
    resumed = int(page.evaluate(FRAME_TEXT_JS, "#raf-count"))
    assert resumed > later, f"AC-20: 再開後にカウンタが増えていません: {later} -> {resumed}"


def test_ac20_cancel_animation_frame(browser: Browser, tmp_path: Path) -> None:
    """AC-20: 注入した制御があっても、作品の cancelAnimationFrame が効く。"""
    fixture = write_source(tmp_path, "raf-cancel.html", RAF_CANCEL_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, fixture))
    page = opened.page

    call_frame_api(page, "oneShotThenCancel")
    page.wait_for_timeout(300)
    one_shot = page.evaluate(FRAME_TEXT_JS, "#one-shot-count")
    assert one_shot == "0", f"AC-20: 取り消した rAF が実行されました: {one_shot}"

    call_frame_api(page, "startLoop")
    page.wait_for_timeout(300)
    running = int(page.evaluate(FRAME_TEXT_JS, "#loop-count"))
    assert running > 0, f"AC-20: rAF のループが動いていません: {running}"
    call_frame_api(page, "stopLoop")
    stopped_at = int(page.evaluate(FRAME_TEXT_JS, "#loop-count"))
    page.wait_for_timeout(300)
    after_stop = int(page.evaluate(FRAME_TEXT_JS, "#loop-count"))
    assert after_stop == stopped_at, f"AC-20: 取り消したループが止まりません: {stopped_at} -> {after_stop}"

    page.click("#vp-pause")
    call_frame_api(page, "scheduleWhilePaused")
    call_frame_api(page, "cancelScheduled")
    page.click("#vp-pause")
    page.wait_for_timeout(300)
    queued = page.evaluate(FRAME_TEXT_JS, "#queued-count")
    assert queued == "0", f"AC-20: 停止中に取り消した rAF が再開後に実行されました: {queued}"
    assert opened.page_errors == [], f"AC-20: 未捕捉の例外があります: {opened.page_errors}"


def test_ac20_stale_cancel_after_pause(browser: Browser, tmp_path: Path) -> None:
    """AC-20: 一時停止のあと、取り消し済みのハンドルをもう一度取り消しても別の予約を消さない。"""
    fixture = write_source(tmp_path, "raf-stale.html", RAF_CANCEL_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, fixture))
    page = opened.page

    # ループを始めた同じタスクで停止し、再開してハンドルとネイティブ ID をずらす
    call_frame_api(page, "startLoopAndPause")
    page.wait_for_timeout(100)
    call_frame_api(page, "resumeAnimations")
    page.wait_for_timeout(100)
    call_frame_api(page, "stopLoop")

    # B を予約し、noop の c を予約して 2 回取り消す（2 回目は生きていないハンドル）
    call_frame_api(page, "scheduleStaleCancelScene")
    page.wait_for_timeout(300)
    stale_b = page.evaluate(FRAME_TEXT_JS, "#stale-b-count")
    assert stale_b == "1", f"AC-20: 生きていないハンドルの取り消しで、別の予約が消えました: {stale_b}"
    assert opened.page_errors == [], f"AC-20: 未捕捉の例外があります: {opened.page_errors}"


# --- AC-10〜AC-12 / AC-15: PNG 書き出し -----------------------------------


def test_ac10_still_image_png(browser: Browser, tmp_path: Path) -> None:
    """AC-10: 静止画シートの PNG 保存が 2 回とも赤い印つきで成功する。"""
    still = tmp_path / "still.png"
    write_png(still, 400, 300, (235, 235, 230))
    opened = open_sheet(browser, build_sheet(tmp_path, still))
    page = opened.page
    page.mouse.click(*stage_point(page, 30, 30))
    drag(page, stage_point(page, 60, 60), (40, 0))

    for attempt in range(2):
        with page.expect_download(timeout=DOWNLOAD_TIMEOUT_MS) as download_info:
            page.click("#vp-png")
        content = Path(download_info.value.path()).read_bytes()
        assert content[:8] == PNG_SIGNATURE, f"AC-10: {attempt + 1} 回目の PNG シグネチャが違います"
        red = count_pixels(browser, content, RED_RULE)
        assert red >= 50, f"AC-10: {attempt + 1} 回目の赤い画素が 50 未満です: {red}"


def test_ac11_svg_png_keeps_parent_style(browser: Browser, tmp_path: Path) -> None:
    """AC-11: 親 style で塗った SVG が、色を保ったまま PNG になる。"""
    fixture = write_source(tmp_path, "blue.html", BLUE_SVG_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, fixture))
    page = opened.page
    page.mouse.click(*frame_center(page, "rect"))

    with page.expect_download(timeout=DOWNLOAD_TIMEOUT_MS) as download_info:
        page.click("#vp-png")
    content = Path(download_info.value.path()).read_bytes()
    assert content[:8] == PNG_SIGNATURE, "AC-11: PNG シグネチャが違います"
    blue = count_pixels(browser, content, BLUE_RULE)
    red = count_pixels(browser, content, RED_RULE)
    assert blue >= 500, f"AC-11: 青い画素が 500 未満です: {blue}"
    assert red >= 50, f"AC-11: 赤い画素が 50 未満です: {red}"


def test_ac12_unsupported_dom(browser: Browser, tmp_path: Path) -> None:
    """AC-12: 画像化できない DOM では案内を出し、テキスト出力は続く。"""
    fixture = write_source(tmp_path, "plain.html", PLAIN_DOM_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, fixture))
    page = opened.page
    page.mouse.click(*stage_point(page, 40, 40))

    page.click("#vp-png")
    page.wait_for_timeout(200)
    status = (page.text_content("#vp-status") or "").strip()
    assert status == "PNG非対応: テキストで共有してください", f"AC-12: 状態欄の文言が違います: {status}"
    assert opened.page_errors == [], f"AC-12: 未捕捉の例外があります: {opened.page_errors}"

    page.click("#vp-make-text")
    assert page.input_value("#vp-output").startswith("【ビジュアル指摘】"), "AC-12: テキスト出力が作られていません"


def test_ac15_text(browser: Browser, tmp_path: Path) -> None:
    """AC-15: 指摘 0 件のとき、文章生成は固定文字列を出して例外を出さない。"""
    still = tmp_path / "still.png"
    write_png(still, 320, 240, (225, 230, 220))
    opened = open_sheet(browser, build_sheet(tmp_path, still))
    page = opened.page

    page.click("#vp-make-text")
    assert page.input_value("#vp-output") == "指摘はまだありません", "AC-15: 指摘 0 件の文言が違います"
    assert opened.page_errors == [], f"AC-15: 未捕捉の例外があります: {opened.page_errors}"


def test_ac15_png(browser: Browser, tmp_path: Path) -> None:
    """AC-15: 指摘 0 件でも PNG 保存が有効な画像を書き出す。"""
    still = tmp_path / "still.png"
    write_png(still, 320, 240, (225, 230, 220))
    opened = open_sheet(browser, build_sheet(tmp_path, still))
    page = opened.page

    with page.expect_download(timeout=DOWNLOAD_TIMEOUT_MS) as download_info:
        page.click("#vp-png")
    content = Path(download_info.value.path()).read_bytes()
    assert content[:8] == PNG_SIGNATURE, "AC-15: PNG シグネチャが違います"
    assert opened.page_errors == [], f"AC-15: 未捕捉の例外があります: {opened.page_errors}"


# --- AC-14: 構造化テキスト -------------------------------------------------


def test_ac14_structured_text(browser: Browser, tmp_path: Path) -> None:
    """AC-14: 番号・種別・座標・要素・メモが読み取り専用欄に出る。"""
    pond = write_source(tmp_path, "pond.html", POND_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, pond), init_scripts=(CLIPBOARD_OFF_SCRIPT,))
    page = opened.page

    page.mouse.click(*frame_center(page, "#pond path"))
    page.locator("input.vp-memo").first.fill("水面を淡く")
    drag(page, frame_center(page, "rect.pad"), (40, 0))
    page.locator("input.vp-memo").nth(1).fill("主線を戻す")
    page.click("#vp-make-text")
    text = page.input_value("#vp-output")
    for expected in ("【ビジュアル指摘】", "①", "②", "[ピン]", "[赤丸]", "%", "水面を淡く", "主線を戻す", "要素: #pond"):
        assert expected in text, f"AC-14: {expected} が出力にありません: {text}"
    page.click("#vp-copy")
    page.wait_for_timeout(200)
    assert opened.page_errors == [], f"AC-14: HTML シートで未捕捉の例外があります: {opened.page_errors}"

    still = tmp_path / "still.png"
    write_png(still, 320, 240, (225, 230, 220))
    opened_still = open_sheet(browser, build_sheet(tmp_path, still, topic="still"), init_scripts=(CLIPBOARD_OFF_SCRIPT,))
    page_still = opened_still.page
    page_still.mouse.click(*stage_point(page_still, 30, 30))
    page_still.locator("input.vp-memo").first.fill("色を変える")
    drag(page_still, stage_point(page_still, 60, 60), (40, 0))
    page_still.locator("input.vp-memo").nth(1).fill("丸ごと直す")
    page_still.click("#vp-make-text")
    still_text = page_still.input_value("#vp-output")
    for expected in ("【ビジュアル指摘】", "①", "②", "[ピン]", "[赤丸]", "%", "色を変える", "丸ごと直す", "要素: なし"):
        assert expected in still_text, f"AC-14: 静止画で {expected} が出力にありません: {still_text}"
    page_still.click("#vp-copy")
    page_still.wait_for_timeout(200)
    assert opened_still.page_errors == [], f"AC-14: 静止画シートで未捕捉の例外があります: {opened_still.page_errors}"


# --- AC-16: 特殊文字と番号 -------------------------------------------------


def test_ac16_payload_escapes_script_close(tmp_path: Path) -> None:
    """AC-16: 埋め込み JSON の中で </script> が外側の script を閉じない。"""
    fixture = write_source(tmp_path, "escape.html", SCRIPT_ESCAPE_FIXTURE)
    sheet = build_sheet(tmp_path, fixture)
    text = sheet.read_text(encoding="utf-8")
    start = text.index('id="vp-payload">') + len('id="vp-payload">')
    end = text.index("</script>", start)
    payload_text = text[start:end]
    assert "</" not in payload_text, "AC-16: 埋め込み JSON に </ が残っています"
    assert "</script>" in read_payload(sheet)["srcdoc"], "AC-16: 復元した srcdoc に </script> がありません"


def test_ac16_screen_special_characters(browser: Browser, tmp_path: Path) -> None:
    """AC-16: 特殊文字を含む作品でもエラーなく動き、21 件目は (21) と出る。"""
    fixture = write_source(tmp_path, "escape.html", SCRIPT_ESCAPE_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, fixture))
    page = opened.page
    page.wait_for_timeout(SETTLE_MS)
    assert opened.console_errors == [], f"AC-16: コンソールエラー: {opened.console_errors}"
    assert opened.page_errors == [], f"AC-16: ページ例外: {opened.page_errors}"

    page.mouse.click(*stage_point(page, 20, 20))
    page.locator("input.vp-memo").first.fill("<b>x</b>")
    assert page.locator("input.vp-memo").first.input_value() == "<b>x</b>", "AC-16: メモがそのまま入っていません"
    assert page.locator("#vp-list b").count() == 0, "AC-16: メモが HTML として解釈されています"

    for index in range(20):
        page.mouse.click(*stage_point(page, 5 + index * 0.5, 60))
    numbers = card_texts(page, ".vp-num")
    assert len(numbers) == 21, f"AC-16: 指摘が 21 件ではありません: {len(numbers)}"
    assert numbers[19] == "⑳", f"AC-16: 20 件目の番号が ⑳ ではありません: {numbers[19]}"
    assert numbers[20] == "(21)", f"AC-16: 21 件目の番号が (21) ではありません: {numbers[20]}"


def test_ac16_newline_memo(browser: Browser, tmp_path: Path) -> None:
    """AC-16: 下書きから戻した改行つきメモは、空白 1 つに置き換えて出力する。"""
    still = tmp_path / "still.png"
    write_png(still, 240, 180, (225, 230, 220))
    sheet = build_sheet(tmp_path, still)
    payload = read_payload(sheet)
    key = "visual-pin:v1:" + payload["sheetId"]
    draft = {
        "v": 1,
        "items": [
            {
                "id": 1,
                "type": "pin",
                "xPct": 40.0,
                "yPct": 40.0,
                "rxPct": 0,
                "ryPct": 0,
                "element": None,
                "memo": "<a>\n改行",
            }
        ],
        "nextId": 2,
    }
    init_script = f"localStorage.setItem({json.dumps(key)}, {json.dumps(json.dumps(draft))});"
    opened = open_sheet(browser, sheet, init_scripts=(init_script,))
    page = opened.page
    assert page.locator(".vp-card").count() == 1, "AC-16: 下書きから 1 件復元されていません"
    page.click("#vp-make-text")
    assert "メモ: <a> 改行" in page.input_value("#vp-output"), "AC-16: 改行が空白 1 つになっていません"
    assert opened.page_errors == [], f"AC-16: 未捕捉の例外があります: {opened.page_errors}"


# --- AC-17 / AC-21 / AC-22: CLI -------------------------------------------


def test_ac17_cli_rejects_bad_input(tmp_path: Path) -> None:
    """AC-17: 不正な入力は終了コード非 0 で、ファイルを作らない。"""
    good_png = tmp_path / "good.png"
    write_png(good_png, 8, 8, (10, 20, 30))
    empty_png = tmp_path / "empty.png"
    empty_png.write_bytes(b"")
    directory = tmp_path / "dir.png"
    directory.mkdir()
    text_file = tmp_path / "note.txt"
    text_file.write_text("not supported", encoding="utf-8")

    cases = {
        "missing": ["--input", str(tmp_path / "nope.png"), "--topic", "bad"],
        "empty": ["--input", str(empty_png), "--topic", "bad"],
        "directory": ["--input", str(directory), "--topic", "bad"],
        "txt": ["--input", str(text_file), "--topic", "bad"],
        "topic": ["--input", str(good_png), "--topic", "../x"],
    }
    for name, args in cases.items():
        out_dir = tmp_path / f"out-{name}"
        out_dir.mkdir()
        result = run_build(args, out_dir)
        assert result.returncode == 1, f"AC-17: {name} の終了コードが 1 ではありません: {result.returncode}"
        assert result.stderr.strip() != "", f"AC-17: {name} の理由が出力されていません"
        assert sorted(out_dir.iterdir()) == [], f"AC-17: {name} でファイルが作られました"

    sequence_dir = tmp_path / "out-sequence"
    sequence_dir.mkdir()
    (sequence_dir / "bad-99.html").write_text("exists", encoding="utf-8")
    result = run_build(["--input", str(good_png), "--topic", "bad"], sequence_dir)
    assert result.returncode == 1, f"AC-17: 連番 99 の終了コードが 1 ではありません: {result.returncode}"
    assert result.stderr.strip() != "", "AC-17: 連番 99 の理由が出力されていません"
    assert sorted(entry.name for entry in sequence_dir.iterdir()) == ["bad-99.html"], "AC-17: 連番 99 でファイルが増えました"


def test_ac21_sequence_and_output_override(tmp_path: Path) -> None:
    """AC-21: 連番は 01 → 02、--output は既存ファイルを上書きする。"""
    good_png = tmp_path / "good.png"
    write_png(good_png, 8, 8, (10, 20, 30))
    out_dir = tmp_path / "out"
    out_dir.mkdir()

    first = run_build(["--input", str(good_png), "--topic", "seq"], out_dir)
    assert first.returncode == 0, f"AC-21: 1 回目が失敗しました: {first.stderr}"
    assert Path(first.stdout.strip()).resolve() == (out_dir / "seq-01.html").resolve(), f"AC-21: 1 回目の出力先が違います: {first.stdout}"

    second = run_build(["--input", str(good_png), "--topic", "seq"], out_dir)
    assert second.returncode == 0, f"AC-21: 2 回目が失敗しました: {second.stderr}"
    assert Path(second.stdout.strip()).resolve() == (out_dir / "seq-02.html").resolve(), f"AC-21: 2 回目の出力先が違います: {second.stdout}"

    target = out_dir / "custom.html"
    target.write_text("OLD", encoding="utf-8")
    third = run_build(["--input", str(good_png), "--topic", "seq", "--output", str(target)], out_dir)
    assert third.returncode == 0, f"AC-21: --output の実行が失敗しました: {third.stderr}"
    content = target.read_text(encoding="utf-8")
    assert content != "OLD", "AC-21: --output が上書きされていません"
    assert 'id="vp-payload"' in content, "AC-21: 上書き後の内容が指摘シートではありません"


def test_default_output_dir_under_current_directory(tmp_path: Path) -> None:
    """--output・--out-dir・VISUAL_PIN_OUTPUT_DIR のいずれも無いときは、カレントディレクトリの visual-pin/ へ書き出す。"""
    good_png = tmp_path / "good.png"
    write_png(good_png, 8, 8, (10, 20, 30))

    result = run_build_without_output_dir(["--input", str(good_png), "--topic", "default"], tmp_path)
    assert result.returncode == 0, f"既定の出力先で失敗しました: {result.stderr}"
    expected = tmp_path / "visual-pin" / "default-01.html"
    stdout_path = Path(result.stdout.strip())
    assert stdout_path.is_absolute(), f"出力パスが絶対パスではありません: {result.stdout}"
    assert stdout_path.resolve() == expected.resolve(), f"既定の出力先が違います: {result.stdout}"
    assert expected.is_file(), "既定の出力先にファイルが作られていません"


def test_out_dir_option_takes_precedence_over_environment(tmp_path: Path) -> None:
    """--out-dir は VISUAL_PIN_OUTPUT_DIR より優先される。"""
    good_png = tmp_path / "good.png"
    write_png(good_png, 8, 8, (10, 20, 30))
    flag_dir = tmp_path / "flag-out"
    env_dir = tmp_path / "env-out"
    env_dir.mkdir()

    result = run_build(["--input", str(good_png), "--topic", "flag", "--out-dir", str(flag_dir)], env_dir)
    assert result.returncode == 0, f"--out-dir の実行が失敗しました: {result.stderr}"
    stdout_path = Path(result.stdout.strip())
    assert stdout_path.is_absolute(), f"出力パスが絶対パスではありません: {result.stdout}"
    assert stdout_path.resolve() == (flag_dir / "flag-01.html").resolve(), f"--out-dir が使われていません: {result.stdout}"
    assert sorted(env_dir.iterdir()) == [], "--out-dir 指定時に環境変数の出力先へ書き込まれました"


def test_output_and_out_dir_conflict(tmp_path: Path) -> None:
    """--output と --out-dir を同時に指定すると終了コード 1 で失敗する。"""
    good_png = tmp_path / "good.png"
    write_png(good_png, 8, 8, (10, 20, 30))
    out_dir = tmp_path / "out"
    out_dir.mkdir()
    target = out_dir / "custom.html"

    result = run_build(["--input", str(good_png), "--topic", "conflict", "--output", str(target), "--out-dir", str(out_dir)], out_dir)
    assert result.returncode == 1, f"--output と --out-dir の同時指定で終了コードが 1 ではありません: {result.returncode}"
    assert "--output と --out-dir は同時に指定できません" in result.stderr, f"エラーメッセージが違います: {result.stderr}"
    assert sorted(out_dir.iterdir()) == [], "--output と --out-dir の同時指定でファイルが作られました"


def test_empty_out_dir_rejected(tmp_path: Path) -> None:
    """空の --out-dir は終了コード 1 で失敗する。"""
    good_png = tmp_path / "good.png"
    write_png(good_png, 8, 8, (10, 20, 30))
    out_dir = tmp_path / "out"
    out_dir.mkdir()

    result = run_build(["--input", str(good_png), "--topic", "empty", "--out-dir", ""], out_dir)
    assert result.returncode == 1, f"空の --out-dir で終了コードが 1 ではありません: {result.returncode}"
    assert "--out-dir が空です" in result.stderr, f"エラーメッセージが違います: {result.stderr}"


def test_empty_output_rejected(tmp_path: Path) -> None:
    """空の --output は終了コード 1 で失敗する。"""
    good_png = tmp_path / "good.png"
    write_png(good_png, 8, 8, (10, 20, 30))
    out_dir = tmp_path / "out"
    out_dir.mkdir()

    result = run_build(["--input", str(good_png), "--topic", "empty-output", "--output", ""], out_dir)
    assert result.returncode == 1, f"空の --output で終了コードが 1 ではありません: {result.returncode}"
    assert "--output が空です" in result.stderr, f"エラーメッセージが違います: {result.stderr}"
    assert sorted(out_dir.iterdir()) == [], "空の --output でファイルが作られました"


def test_empty_output_with_out_dir_conflict(tmp_path: Path) -> None:
    """空の --output と --out-dir の同時指定も終了コード 1 で失敗する。"""
    good_png = tmp_path / "good.png"
    write_png(good_png, 8, 8, (10, 20, 30))
    out_dir = tmp_path / "out"
    out_dir.mkdir()

    result = run_build(["--input", str(good_png), "--topic", "conflict-empty", "--output", "", "--out-dir", str(out_dir)], out_dir)
    assert result.returncode == 1, f"空の --output と --out-dir の同時指定で終了コードが 1 ではありません: {result.returncode}"
    assert "--output と --out-dir は同時に指定できません" in result.stderr, f"エラーメッセージが違います: {result.stderr}"
    assert sorted(out_dir.iterdir()) == [], "空の --output と --out-dir の同時指定でファイルが作られました"


def test_invalid_out_dir_user_rejected(tmp_path: Path) -> None:
    """--out-dir の展開できないユーザー名は終了コード 1 で失敗し、トレースバックを出さない。"""
    good_png = tmp_path / "good.png"
    write_png(good_png, 8, 8, (10, 20, 30))
    out_dir = tmp_path / "out"
    out_dir.mkdir()

    result = run_build(["--input", str(good_png), "--topic", "tilde", "--out-dir", "~__no_such_user_vp__/out"], out_dir)
    assert result.returncode == 1, f"展開できない --out-dir で終了コードが 1 ではありません: {result.returncode}"
    assert "パスを展開できません" in result.stderr, f"エラーメッセージが違います: {result.stderr}"
    assert "Traceback" not in result.stderr, f"トレースバックが出力されました: {result.stderr}"
    assert sorted(out_dir.iterdir()) == [], "展開できない --out-dir でファイルが作られました"


def test_topic_trailing_newline_rejected(tmp_path: Path) -> None:
    """末尾に改行を含む --topic は終了コード 1 で失敗する。"""
    good_png = tmp_path / "good.png"
    write_png(good_png, 8, 8, (10, 20, 30))
    out_dir = tmp_path / "out"
    out_dir.mkdir()

    result = run_build(["--input", str(good_png), "--topic", "bad\n"], out_dir)
    assert result.returncode == 1, f"末尾改行の --topic で終了コードが 1 ではありません: {result.returncode}"
    assert "--topic" in result.stderr, f"エラーメッセージが違います: {result.stderr}"
    assert sorted(out_dir.iterdir()) == [], "不正な --topic でファイルが作られました"


def test_output_same_as_input_rejected(tmp_path: Path) -> None:
    """--output が --input と同じパスなら終了コード 1 で失敗し、入力を壊さない。"""
    source = tmp_path / "same.png"
    write_png(source, 8, 8, (10, 20, 30))
    original = source.read_bytes()
    out_dir = tmp_path / "out"
    out_dir.mkdir()

    result = run_build(["--input", str(source), "--topic", "same", "--output", str(source)], out_dir)
    assert result.returncode == 1, f"入力と同じ --output で終了コードが 1 ではありません: {result.returncode}"
    assert "入力ファイルと同じパスには出力できません" in result.stderr, f"エラーメッセージが違います: {result.stderr}"
    assert source.read_bytes() == original, "入力ファイルが書き換えられました"
    assert sorted(out_dir.iterdir()) == [], "入力と同じ --output でファイルが作られました"


def test_output_overwrite_preserves_existing_mode(tmp_path: Path) -> None:
    """--output で既存ファイルを上書きしても、そのファイルの権限を保つ。"""
    good_png = tmp_path / "good.png"
    write_png(good_png, 8, 8, (10, 20, 30))
    out_dir = tmp_path / "out"
    out_dir.mkdir()
    target = out_dir / "existing.html"
    target.write_text("OLD", encoding="utf-8")
    target.chmod(0o600)

    result = run_build(["--input", str(good_png), "--topic", "preserve", "--output", str(target)], out_dir)
    assert result.returncode == 0, f"既存ファイルの上書きが失敗しました: {result.stderr}"
    assert stat.S_IMODE(target.stat().st_mode) == 0o600, f"既存ファイルの権限が変わりました: {oct(stat.S_IMODE(target.stat().st_mode))}"
    assert target.read_text(encoding="utf-8") != "OLD", "既存ファイルの中身が上書きされていません"


def test_unreadable_output_dir_rejected(tmp_path: Path) -> None:
    """読めない出力先ディレクトリでは終了コード 1 で失敗し、トレースバックを出さない。"""
    if os.geteuid() == 0:
        pytest.skip("root では 0o000 のディレクトリも読めるため")
    good_png = tmp_path / "good.png"
    write_png(good_png, 8, 8, (10, 20, 30))
    out_dir = tmp_path / "out"
    out_dir.mkdir()
    locked_dir = tmp_path / "locked"
    locked_dir.mkdir()
    locked_dir.chmod(0o000)

    try:
        result = run_build(["--input", str(good_png), "--topic", "locked", "--out-dir", str(locked_dir)], out_dir)
    finally:
        locked_dir.chmod(0o700)
    assert result.returncode == 1, f"読めない出力先で終了コードが 1 ではありません: {result.returncode}"
    assert "出力先のディレクトリを読めません" in result.stderr, f"エラーメッセージが違います: {result.stderr}"
    assert "Traceback" not in result.stderr, f"トレースバックが出力されました: {result.stderr}"


def test_ac22_large_image_warning(tmp_path: Path) -> None:
    """AC-22: 20 MiB を超える静止画は警告を出して生成を続ける。"""
    base = tmp_path / "base.png"
    write_png(base, 4, 4, (10, 20, 30))
    base_bytes = base.read_bytes()

    oversized = tmp_path / "oversized.png"
    oversized.write_bytes(pad_png(base_bytes, 20 * MIB + 1))
    result = run_build(["--input", str(oversized), "--topic", "big"], tmp_path / "out-big")
    assert result.returncode == 0, f"AC-22: 20 MiB 超で失敗しました: {result.stderr}"
    assert Path(result.stdout.strip()).is_file(), "AC-22: 20 MiB 超でシートが作られていません"
    assert "20 MiB" in result.stderr, f"AC-22: 20 MiB の警告がありません: {result.stderr}"
    assert any(line.startswith("警告: ") for line in result.stderr.splitlines()), "AC-22: 警告の書式が違います"

    exact = tmp_path / "exact.png"
    exact.write_bytes(pad_png(base_bytes, 20 * MIB))
    result_exact = run_build(["--input", str(exact), "--topic", "exact"], tmp_path / "out-exact")
    assert result_exact.returncode == 0, f"AC-22: ちょうど 20 MiB で失敗しました: {result_exact.stderr}"
    assert "警告: " not in result_exact.stderr, f"AC-22: ちょうど 20 MiB で警告が出ました: {result_exact.stderr}"


# --- AC-18 / AC-19: 下書き -------------------------------------------------


def test_ac18_storage_blocked_fallback(browser: Browser, tmp_path: Path) -> None:
    """AC-18: localStorage が例外を投げても、指摘とテキスト出力は動く。"""
    still = tmp_path / "still.png"
    write_png(still, 320, 240, (225, 230, 220))
    opened = open_sheet(browser, build_sheet(tmp_path, still), init_scripts=(STORAGE_BROKEN_SCRIPT,))
    page = opened.page

    page.mouse.click(*stage_point(page, 40, 40))
    page.locator("input.vp-memo").first.fill("保存できなくても書ける")
    page.click("#vp-make-text")
    assert "保存できなくても書ける" in page.input_value("#vp-output"), "AC-18: メモが出力に入っていません"
    assert opened.page_errors == [], f"AC-18: 未捕捉の例外があります: {opened.page_errors}"


def test_ac19_draft_restore_and_isolation(browser: Browser, tmp_path: Path) -> None:
    """AC-19: 下書きがリロードで戻り、別シートと混ざらず、全消去で消える。"""
    still = tmp_path / "still.png"
    write_png(still, 320, 240, (225, 230, 220))
    sheet_a = build_sheet(tmp_path, still, topic="sheet-a")
    sheet_b = build_sheet(tmp_path, still, topic="sheet-b")
    key_a = "visual-pin:v1:" + read_payload(sheet_a)["sheetId"]

    context = browser.new_context(viewport={"width": 1280, "height": 800})
    opened = open_sheet(browser, sheet_a, context=context)
    page = opened.page
    for index, x_pct in enumerate((20, 45, 70)):
        page.mouse.click(*stage_point(page, x_pct, 40))
        page.locator("input.vp-memo").nth(index).fill(f"下書き{index + 1}")
    before = page.evaluate("window.visualPinSheet.getItems()")
    assert len(before) == 3, "AC-19: 3 件置けていません"

    page.reload()
    page.wait_for_selector('body[data-ready="1"]', timeout=READY_TIMEOUT_MS)
    after = page.evaluate("window.visualPinSheet.getItems()")
    assert after == before, f"AC-19: リロードで復元されていません: {after}"

    other = context.new_page()
    other.goto(sheet_b.resolve().as_uri())
    other.wait_for_selector('body[data-ready="1"]', timeout=READY_TIMEOUT_MS)
    assert other.evaluate("window.visualPinSheet.getItems()") == [], "AC-19: 別シートに下書きが混ざっています"
    assert other.evaluate("(key) => localStorage.getItem(key)", key_a) is not None, "AC-19: 別シートから A の下書きが見えません"

    page.goto(sheet_a.resolve().as_uri())
    page.wait_for_selector('body[data-ready="1"]', timeout=READY_TIMEOUT_MS)
    page.click("#vp-clear")
    assert page.evaluate("(key) => localStorage.getItem(key)", key_a) is None, "AC-19: 全消去で下書きのキーが消えていません"
    context.close()


# --- AC-23: ボタンの属性とキーボード操作 -----------------------------------


def test_ac23_buttons_and_keyboard(browser: Browser, tmp_path: Path) -> None:
    """AC-23: 全ボタンが type=button とラベルを持ち、Tab と Enter / Space で操作できる。"""
    pond = write_source(tmp_path, "pond.html", POND_FIXTURE)
    opened = open_sheet(browser, build_sheet(tmp_path, pond))
    page = opened.page
    page.mouse.click(*frame_center(page, "#pond path"))

    buttons = page.evaluate(
        """() => Array.from(document.querySelectorAll('button')).map((element) => ({
            type: element.getAttribute('type'),
            text: element.textContent.trim(),
            label: element.getAttribute('aria-label')
        }))"""
    )
    assert len(buttons) >= 7, f"AC-23: ボタンが足りません: {len(buttons)}"
    for button in buttons:
        assert button["type"] == "button", f"AC-23: type=button でないボタンがあります: {button}"
        assert button["text"] or button["label"], f"AC-23: ラベルの無いボタンがあります: {button}"

    reached = False
    for _ in range(TAB_LIMIT):
        page.keyboard.press("Tab")
        if page.evaluate("document.activeElement.id") == "vp-mode-operate":
            reached = True
            break
    assert reached, "AC-23: Tab で 操作 ボタンへ移動できません"
    page.keyboard.press("Enter")
    assert page.locator("#vp-mode-operate").get_attribute("aria-pressed") == "true", "AC-23: Enter でモードが切り替わりません"

    reached_make_text = False
    for _ in range(TAB_LIMIT):
        page.keyboard.press("Tab")
        if page.evaluate("document.activeElement.id") == "vp-make-text":
            reached_make_text = True
            break
    assert reached_make_text, "AC-23: Tab で 貼り付ける文章を作る へ移動できません"
    page.keyboard.press("Enter")
    assert page.input_value("#vp-output") != "", "AC-23: Enter で文章が作られません"

    page.focus("#vp-mode-pin")
    page.keyboard.press("Space")
    assert page.locator("#vp-mode-pin").get_attribute("aria-pressed") == "true", "AC-23: Space で指摘モードに戻りません"


# --- AC-24: CSP と参照の警告 ----------------------------------------------


def test_ac24_csp_blocks_external(browser: Browser, tmp_path: Path) -> None:
    """AC-24: 外部 URL と相対パスを警告し、外部への完了リクエストは 0 件になる。"""
    fixture = write_source(tmp_path, "external.html", EXTERNAL_REF_FIXTURE)
    out_dir = tmp_path / "out"
    out_dir.mkdir()
    result = run_build(["--input", str(fixture), "--topic", "ext"], out_dir)
    assert result.returncode == 0, f"AC-24: 生成が失敗しました: {result.stderr}"
    assert "https://example.invalid/x.png" in result.stderr, f"AC-24: 外部 URL の警告がありません: {result.stderr}"
    assert "./a.css" in result.stderr, f"AC-24: 相対パスの警告がありません: {result.stderr}"
    assert any(line.startswith("警告: ") for line in result.stderr.splitlines()), "AC-24: 警告の書式が違います"

    opened = open_sheet(browser, Path(result.stdout.strip()))
    external = [url for url in opened.finished_requests if url.startswith(("http://", "https://"))]
    assert external == [], f"AC-24: 外部への完了リクエストがあります: {external}"
    failures = [(url, failure) for url, failure in opened.failed_requests if url == "https://example.invalid/x.png"]
    assert failures, f"AC-24: 外部画像の要求が記録されていません: {opened.failed_requests}"
    assert "csp" in (failures[0][1] or "").lower(), f"AC-24: CSP 以外の理由で失敗しています: {failures[0][1]}"
