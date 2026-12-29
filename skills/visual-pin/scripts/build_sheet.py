#!/usr/bin/env python3
"""静止画・HTML / SVG 作品から、指摘を書き込む「指摘シート」HTML を 1 枚生成する CLI。

指摘シートはブラウザで `file://` として開き、作品の上にピンと赤丸を置いてメモを書き、
「貼り付ける文章を作る」で得たテキストを AI の会話へ貼る。必要なら赤ペン付きの PNG も保存する。

使い方:
    python3 scripts/build_sheet.py \\
      --input <対象ファイルパス> --topic <英数字スラッグ> \\
      [--title <表示タイトル>] [--output <出力HTMLパス>] [--out-dir <出力先ディレクトリ>]

    --output を指定すると、その HTML パスへ書き出す（--out-dir とは同時に指定できない）。
    --output を省くと <topic>-NN.html へ連番で書き出す。出力先ディレクトリは
    --out-dir、環境変数 VISUAL_PIN_OUTPUT_DIR、既定値 ./visual-pin の順に使う。

終了コード:
    0 = 指摘シートを生成した
    1 = 入力または出力の誤り（SheetBuildError。理由を標準エラー出力に出す）
    2 = argparse の使い方の誤り

関連ドキュメント:
    - ../SKILL.md
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import stat
import sys
import tempfile
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

TOPIC_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
IMAGE_MIME_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}
MARKUP_KINDS = {".html": "html", ".htm": "html", ".svg": "svg"}
LARGE_INPUT_WARN_BYTES = 20 * 1024 * 1024
MAX_SEQUENCE = 99
DEFAULT_OUTPUT_DIR = Path("visual-pin")
# NamedTemporaryFile は 0600 で作るため、置き換える前に利用者の umask に合わせたモードへ広げる。
FILE_MODE_BASE = 0o666
UMASK_PROBE_MODE = 0o077
OUTPUT_DIR_ENV = "VISUAL_PIN_OUTPUT_DIR"
CSP_CONTENT = (
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; "
    "img-src data: blob:; font-src data:;"
)
XML_NAMESPACE_PREFIX = "http://www.w3.org/"
PAYLOAD_PLACEHOLDER = "__VISUAL_PIN_PAYLOAD__"
TEMPLATE_PATH = Path(__file__).resolve().parent / "pin-template.html"
SHEET_ID_SUFFIX_LENGTH = 6
SHEET_ID_TIMESTAMP_FORMAT = "%Y%m%d%H%M%S"

# 作品の JSON を <script type="application/json"> の中へ入れるためのエスケープ表。
# `<` をそのまま置くと、作品の中の `</script>` が外側の script 要素を閉じてしまう。
JSON_HTML_ESCAPES = (
    ("<", "\\u003c"),
    (">", "\\u003e"),
    ("&", "\\u0026"),
    ("\u2028", "\\u2028"),
    ("\u2029", "\\u2029"),
)

HEAD_PATTERN = re.compile(r"<head\b[^>]*>", re.IGNORECASE)
HTML_PATTERN = re.compile(r"<html\b[^>]*>", re.IGNORECASE)
DOCTYPE_PATTERN = re.compile(r"<!doctype[^>]*>", re.IGNORECASE)
SVG_XML_DECLARATION_PATTERN = re.compile(r"^\s*<\?xml[^>]*\?>", re.IGNORECASE)
SVG_DOCTYPE_PATTERN = re.compile(r"^\s*<!doctype[^>]*>", re.IGNORECASE)

EXTERNAL_URL_PATTERN = re.compile(r"https?://[^\"'\s)<>]+")
ATTRIBUTE_REF_PATTERN = re.compile(r"(?:src|href|xlink:href)\s*=\s*(?:\"([^\"]*)\"|'([^']*)')", re.IGNORECASE)
CSS_URL_PATTERN = re.compile(r"url\(\s*(?:\"([^\"]*)\"|'([^']*)'|([^)]*))\s*\)", re.IGNORECASE)
CSS_IMPORT_PATTERN = re.compile(r"@import\s+(?:\"([^\"]*)\"|'([^']*)')", re.IGNORECASE)
NON_RELATIVE_PREFIXES = ("#", "data:", "blob:", "javascript:", "mailto:", "http:", "https:", "//")

SVG_WRAPPER_TEMPLATE = """<!DOCTYPE html>
<html><head><meta charset="utf-8">{injection}<style>html,body{{margin:0;padding:0;}}</style></head>\
<body>{body}</body></html>"""

# srcdoc の文書へ注入する一時停止の制御。CSS アニメーション・SMIL・requestAnimationFrame だけを止める。
# 作品のスクリプトより前に読み込ませるため、必ず <head> の直後に入れる。
PAUSE_HOOK_SCRIPT = r"""
(function () {
  "use strict";
  var PAUSE_STYLE_ID = "__visualPinPauseStyle";
  var paused = false;
  var frames = new Map();
  var nextHandle = 1;
  var nativeRequest = window.requestAnimationFrame.bind(window);
  var nativeCancel = window.cancelAnimationFrame.bind(window);

  function scheduleFrame(handle) {
    var entry = frames.get(handle);
    if (!entry) return;
    entry.queued = false;
    entry.nativeId = nativeRequest(function (timestamp) {
      if (frames.get(handle) !== entry) return;
      if (paused) {
        // 停止中に届いたフレームは捨てずに予約だけ外し、再開したら入れ直す
        entry.nativeId = null;
        entry.queued = true;
        return;
      }
      // 実行する項目はコールバックを呼ぶ前に消す（ループする作品で Map が増え続けない）
      frames.delete(handle);
      entry.cb(timestamp);
    });
  }

  window.requestAnimationFrame = function (callback) {
    if (typeof callback !== "function") return nativeRequest(callback);
    var handle = nextHandle;
    nextHandle += 1;
    frames.set(handle, { cb: callback, nativeId: null, queued: true });
    if (paused) return handle;
    scheduleFrame(handle);
    return handle;
  };

  window.cancelAnimationFrame = function (handle) {
    var entry = frames.get(handle);
    // 作品が受け取るハンドルは、必ずこのラッパーが振ったもの。Map に無い番号は、
    // 実行済みか取り消し済みで、ネイティブの ID でもない。ここで nativeCancel を
    // 呼ぶと、ID がずれたあとに別の予約を消してしまう。
    if (!entry) return;
    if (entry.nativeId !== null) nativeCancel(entry.nativeId);
    frames.delete(handle);
  };

  function pauseCss() {
    if (document.getElementById(PAUSE_STYLE_ID)) return;
    var style = document.createElement("style");
    style.id = PAUSE_STYLE_ID;
    style.textContent = "*,*::before,*::after{animation-play-state:paused!important}";
    (document.head || document.documentElement).appendChild(style);
  }

  function resumeCss() {
    var style = document.getElementById(PAUSE_STYLE_ID);
    if (style) style.remove();
  }

  function eachSvg(method) {
    var nodes = document.querySelectorAll("svg");
    for (var i = 0; i < nodes.length; i += 1) {
      if (typeof nodes[i][method] === "function") nodes[i][method]();
    }
  }

  function pause() {
    if (paused) return;
    paused = true;
    pauseCss();
    eachSvg("pauseAnimations");
  }

  function resume() {
    if (!paused) return;
    paused = false;
    resumeCss();
    eachSvg("unpauseAnimations");
    var handles = [];
    frames.forEach(function (entry, handle) {
      if (entry.queued) handles.push(handle);
    });
    handles.forEach(function (handle) {
      if (frames.has(handle)) scheduleFrame(handle);
    });
  }

  function describeNode(element) {
    var node = element;
    while (node) {
      var id = node.getAttribute ? node.getAttribute("id") : null;
      if (id) return "#" + id;
      node = node.parentElement;
    }
    var tag = element.localName || "";
    var classes = (element.getAttribute("class") || "").trim().split(/\s+/).filter(Boolean);
    return [tag].concat(classes).join(".");
  }

  function findLargestDrawable() {
    function largest(nodes) {
      var best = null;
      var bestArea = 0;
      for (var i = 0; i < nodes.length; i += 1) {
        var r = nodes[i].getBoundingClientRect();
        var area = r.width * r.height;
        if (area > bestArea) {
          best = nodes[i];
          bestArea = area;
        }
      }
      return best;
    }
    function noAncestor(el, tag) {
      return !el.parentElement || el.parentElement.closest(tag) === null;
    }
    var svgs = Array.prototype.slice.call(document.querySelectorAll("svg")).filter(function (el) {
      return noAncestor(el, "svg");
    });
    var canvases = Array.prototype.slice.call(document.querySelectorAll("canvas")).filter(function (el) {
      return noAncestor(el, "svg") && noAncestor(el, "canvas");
    });
    var vector = largest(svgs.concat(canvases));
    if (vector) return vector;
    return largest(Array.prototype.slice.call(document.querySelectorAll("img")));
  }

  function exportDrawable() {
    var target = findLargestDrawable();
    if (!target) return { unsupported: true };
    var rect = target.getBoundingClientRect();
    var width = Math.max(1, Math.round(rect.width));
    var height = Math.max(1, Math.round(rect.height));
    var dataUrl = null;
    if (target.localName === "svg") {
      var clone = target.cloneNode(true);
      var styles = Array.prototype.slice.call(document.querySelectorAll("style")).map(function (s) {
        return s.textContent;
      }).join("\n");
      if (styles.trim() !== "") {
        var styleEl = document.createElementNS(target.namespaceURI, "style");
        styleEl.textContent = styles;
        clone.insertBefore(styleEl, clone.firstChild);
      }
      if (!clone.getAttribute("xmlns")) clone.setAttribute("xmlns", target.namespaceURI);
      clone.setAttribute("width", String(width));
      clone.setAttribute("height", String(height));
      var xml = new XMLSerializer().serializeToString(clone);
      dataUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
    } else if (target.localName === "canvas") {
      dataUrl = target.toDataURL("image/png");
    } else {
      var canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").drawImage(target, 0, 0, width, height);
      dataUrl = canvas.toDataURL("image/png");
    }
    return {
      unsupported: false,
      dataUrl: dataUrl,
      width: width,
      height: height,
      offsetX: rect.left,
      offsetY: rect.top
    };
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var msg = event.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "vp:pause") {
      if (msg.paused) pause();
      else resume();
      return;
    }
    if (msg.type === "vp:measure") {
      var w = 1280;
      var h = 800;
      if (msg.kind === "svg") {
        var root = document.querySelector("svg");
        var rect = root ? root.getBoundingClientRect() : null;
        if (rect && rect.width > 0) w = Math.round(rect.width);
        if (rect && rect.height > 0) h = Math.round(rect.height);
      } else {
        var sh = document.documentElement ? document.documentElement.scrollHeight : 800;
        h = Math.min(10000, Math.max(800, sh));
      }
      window.parent.postMessage({ type: "vp:measure-result", reqId: msg.reqId, width: w, height: h }, "*");
      return;
    }
    if (msg.type === "vp:hit") {
      var els = document.elementsFromPoint(msg.x, msg.y);
      var found = els.length > 0 ? describeNode(els[0]) : null;
      window.parent.postMessage({ type: "vp:hit-result", reqId: msg.reqId, element: found }, "*");
      return;
    }
    if (msg.type === "vp:export") {
      try {
        var result = exportDrawable();
        window.parent.postMessage(Object.assign({ type: "vp:export-result", reqId: msg.reqId }, result), "*");
      } catch (error) {
        window.parent.postMessage({ type: "vp:export-result", reqId: msg.reqId, failed: true }, "*");
      }
    }
  });

  window.__visualPin = {
    pause: pause,
    resume: resume,
    isPaused: function () {
      return paused;
    }
  };
})();
"""


class SheetBuildError(Exception):
    """入力・出力の誤り。`main()` が捕まえて終了コード 1 にする。"""


@dataclass(frozen=True)
class SheetPayload:
    """指摘シートへ埋め込むメタデータと対象の中身。"""

    sheet_id: str
    title: str
    source_name: str
    kind: str
    image_data_url: str | None
    srcdoc: str | None


@dataclass(frozen=True)
class SourceInput:
    """読み込んだ対象。埋め込みの組み立てに必要な値をまとめる。"""

    path: Path
    topic: str
    kind: str
    data: bytes


def parse_args(argv: list[str]) -> argparse.Namespace:
    """コマンドライン引数を読む。"""
    parser = argparse.ArgumentParser(description="静止画・HTML / SVG 作品の指摘シートを 1 枚生成する")
    parser.add_argument("--input", required=True, help="対象ファイル（.png/.jpg/.jpeg/.webp/.html/.htm/.svg）")
    parser.add_argument("--topic", required=True, help="出力名に使う英数字スラッグ（^[A-Za-z0-9_-]{1,64}$）")
    parser.add_argument("--title", default=None, help="シートの表示タイトル（省略時は入力のファイル名）")
    parser.add_argument("--output", default=None, help="出力先の HTML パス（省略時は連番で採番する）")
    parser.add_argument(
        "--out-dir",
        default=None,
        help="連番で出力する先ディレクトリ（省略時は VISUAL_PIN_OUTPUT_DIR または ./visual-pin）",
    )
    return parser.parse_args(argv)


def validate_topic(topic: str) -> None:
    """`--topic` がパスに使える形かを確かめる。"""
    if TOPIC_PATTERN.fullmatch(topic):
        return
    raise SheetBuildError(f"--topic は英数字・ハイフン・アンダースコアだけで指定してください: {topic!r}")


def read_source(path: Path) -> tuple[str, bytes]:
    """入力を読み、種別（image / html / svg）と中身を返す。"""
    if not path.exists():
        raise SheetBuildError(f"入力が見つかりません: {path}")
    if path.is_dir():
        raise SheetBuildError(f"入力がディレクトリです: {path}")
    suffix = path.suffix.lower()
    if suffix in IMAGE_MIME_TYPES:
        kind = "image"
    elif suffix in MARKUP_KINDS:
        kind = MARKUP_KINDS[suffix]
    else:
        raise SheetBuildError(f"対応していない拡張子です: {path.suffix or '(なし)'}")
    data = read_bytes_or_fail(path)
    if not data:
        raise SheetBuildError(f"入力が空です: {path}")
    return kind, data


def read_bytes_or_fail(path: Path) -> bytes:
    """入力を読む。読めなかったときは理由つきの SheetBuildError にする。"""
    try:
        return path.read_bytes()
    except OSError as error:
        raise SheetBuildError(f"入力を読めません: {path}") from error


def expand_path(raw_path: str) -> Path:
    """`~` を展開したパスを返す。展開できないユーザー名などは SheetBuildError にする。"""
    try:
        return Path(raw_path).expanduser()
    except RuntimeError as error:
        raise SheetBuildError(f"パスを展開できません: {raw_path}") from error


def resolve_path_or_fail(path: Path) -> Path:
    """パスを解決する。解決できないときは SheetBuildError にする。"""
    try:
        return path.resolve()
    except OSError as error:
        raise SheetBuildError(f"パスを解決できません: {path}") from error


def resolve_output_dir(requested_dir: str | None) -> Path:
    """連番で書き出すディレクトリ。`--out-dir`、環境変数、既定値の順に決める。"""
    if requested_dir is not None:
        if not requested_dir:
            raise SheetBuildError("--out-dir が空です")
        return expand_path(requested_dir)
    override = os.environ.get(OUTPUT_DIR_ENV)
    if override:
        return expand_path(override)
    return DEFAULT_OUTPUT_DIR


def resolve_output_path(requested: str | None, requested_dir: str | None, topic: str) -> Path:
    """出力先の絶対パスを決める。`--output` が無ければ連番を採番する。"""
    if requested is not None and requested_dir is not None:
        raise SheetBuildError("--output と --out-dir は同時に指定できません")
    if requested is not None and not requested:
        raise SheetBuildError("--output が空です")
    if requested is not None:
        path = expand_path(requested).absolute()
        if not path.parent.is_dir():
            raise SheetBuildError(f"出力先のディレクトリがありません: {path.parent}")
        return path
    out_dir = resolve_output_dir(requested_dir)
    try:
        out_dir.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        raise SheetBuildError(f"出力先のディレクトリを作れません: {out_dir}") from error
    return next_output_path(out_dir, topic)


def next_output_path(out_dir: Path, topic: str) -> Path:
    """`<topic>-NN.html` の空いている次の番号を返す。空いた番号は埋めない。"""
    pattern = re.compile(rf"^{re.escape(topic)}-(\d{{2}})\.html$")
    try:
        entries = list(out_dir.iterdir())
    except OSError as error:
        raise SheetBuildError(f"出力先のディレクトリを読めません: {out_dir}") from error
    numbers = [int(found.group(1)) for entry in entries if (found := pattern.match(entry.name))]
    highest = max(numbers, default=0)
    if highest >= MAX_SEQUENCE:
        raise SheetBuildError(f"連番が上限 {MAX_SEQUENCE} に達しました: {out_dir}")
    return out_dir / f"{topic}-{highest + 1:02d}.html"


def make_sheet_id(topic: str, data: bytes, output_path: Path, now: datetime) -> str:
    """シート固有の ID を作る。同じ秒に作った別のシートでも重ならないようにする。"""
    digest = hashlib.sha256()
    digest.update(data)
    digest.update(str(resolve_path_or_fail(output_path)).encode("utf-8"))
    digest.update(str(time.time_ns()).encode("utf-8"))
    suffix = digest.hexdigest()[:SHEET_ID_SUFFIX_LENGTH]
    return f"{topic}-{now.strftime(SHEET_ID_TIMESTAMP_FORMAT)}-{suffix}"


def build_image_data_url(suffix: str, data: bytes) -> str:
    """静止画を Base64 Data URL にする。"""
    mime_type = IMAGE_MIME_TYPES[suffix]
    encoded = base64.b64encode(data).decode("ascii")
    return f"data:{mime_type};base64,{encoded}"


def decode_markup(data: bytes, path: Path) -> str:
    """HTML / SVG を UTF-8 として読む。"""
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError as error:
        raise SheetBuildError(f"入力を UTF-8 として読めません: {path}") from error


def build_csp_meta() -> str:
    """外側と srcdoc の両方に置く CSP の meta タグ。"""
    return f'<meta http-equiv="Content-Security-Policy" content="{CSP_CONTENT}">'


def inject_after_first(text: str, patterns: tuple[re.Pattern[str], ...], injection: str) -> str:
    """最初に見つかった目印の直後へ文字列を差し込む。見つからなければ先頭に入れる。"""
    for pattern in patterns:
        found = pattern.search(text)
        if found:
            return f"{text[: found.end()]}{injection}{text[found.end() :]}"
    return f"{injection}{text}"


def strip_svg_prolog(text: str) -> str:
    """単独 SVG の XML 宣言と DOCTYPE を外す（HTML に包み直すため）。"""
    without_declaration = SVG_XML_DECLARATION_PATTERN.sub("", text, count=1)
    return SVG_DOCTYPE_PATTERN.sub("", without_declaration, count=1)


def build_srcdoc(text: str, kind: str) -> str:
    """HTML / SVG を、一時停止の制御と CSP を注入した srcdoc 用の文書にする。"""
    injection = f"{build_csp_meta()}<script>{PAUSE_HOOK_SCRIPT}</script>"
    if kind == "svg":
        return SVG_WRAPPER_TEMPLATE.format(injection=injection, body=strip_svg_prolog(text))
    return inject_after_first(text, (HEAD_PATTERN, HTML_PATTERN, DOCTYPE_PATTERN), injection)


def find_external_urls(text: str) -> list[str]:
    """外部 URL を、出た順・重複なしで返す。XML 名前空間 URI は対象外。"""
    urls: list[str] = []
    for url in EXTERNAL_URL_PATTERN.findall(text):
        if url.startswith(XML_NAMESPACE_PREFIX):
            continue
        if url not in urls:
            urls.append(url)
    return urls


def find_relative_refs(text: str) -> list[str]:
    """相対パスで参照している資産を、出た順・重複なしで返す。"""
    refs: list[str] = []
    for pattern in (ATTRIBUTE_REF_PATTERN, CSS_URL_PATTERN, CSS_IMPORT_PATTERN):
        for found in pattern.finditer(text):
            value = next((group for group in found.groups() if group is not None), "").strip()
            if not value or value.startswith(NON_RELATIVE_PREFIXES):
                continue
            if value not in refs:
                refs.append(value)
    return refs


def report_external_references(text: str) -> None:
    """外部へ出る参照と、読み込まれない相対パス参照を警告する。"""
    for url in find_external_urls(text):
        print(f"警告: 外部 URL を参照しています（ブラウザでは遮断されます）: {url}", file=sys.stderr)
    for ref in find_relative_refs(text):
        print(f"警告: 相対パスの資産を参照しています（読み込まれません）: {ref}", file=sys.stderr)


def warn_large_input(kind: str, data: bytes) -> None:
    """静止画が大きすぎるときに、処理は続けて警告だけ出す。"""
    if kind != "image" or len(data) <= LARGE_INPUT_WARN_BYTES:
        return
    limit_mib = LARGE_INPUT_WARN_BYTES // (1024 * 1024)
    print(f"警告: 入力が {limit_mib} MiB を超えています ({len(data)} bytes)", file=sys.stderr)


def payload_to_json(payload: SheetPayload) -> dict[str, object]:
    """テンプレートが読む JSON のキーへ詰め替える。"""
    return {
        "sheetId": payload.sheet_id,
        "title": payload.title,
        "sourceName": payload.source_name,
        "kind": payload.kind,
        "imageDataUrl": payload.image_data_url,
        "srcdoc": payload.srcdoc,
    }


def render_sheet(template: str, payload: SheetPayload) -> str:
    """テンプレートの差し込み口を、エスケープした JSON で置き換える。"""
    placeholder_count = template.count(PAYLOAD_PLACEHOLDER)
    if placeholder_count != 1:
        raise SheetBuildError(f"テンプレートの差し込み口が 1 つではありません: {placeholder_count}")
    document = json.dumps(payload_to_json(payload), ensure_ascii=False)
    escaped = document
    for raw, encoded in JSON_HTML_ESCAPES:
        escaped = escaped.replace(raw, encoded)
    return template.replace(PAYLOAD_PLACEHOLDER, escaped)


def load_template() -> str:
    """指摘シートのテンプレートを読む。"""
    try:
        return TEMPLATE_PATH.read_text(encoding="utf-8")
    except OSError as error:
        raise SheetBuildError(f"テンプレートを読めません: {TEMPLATE_PATH}") from error


def current_umask() -> int:
    """現在の umask を返す。os.umask は値を書き換えるため、一度取得して元へ戻す。"""
    umask = os.umask(UMASK_PROBE_MODE)
    os.umask(umask)
    return umask


def output_file_mode(path: Path, umask: int) -> int:
    """出力先のモード。既存の通常ファイルの権限を引き継ぎ、新規なら umask に合わせる。"""
    default_mode = FILE_MODE_BASE & ~umask
    try:
        st = path.stat()
    except FileNotFoundError:
        return default_mode
    if not stat.S_ISREG(st.st_mode):
        return default_mode
    return stat.S_IMODE(st.st_mode) & default_mode


def write_atomically(path: Path, content: str) -> None:
    """同じディレクトリの一時ファイルに書いてから置き換える。失敗したら SheetBuildError にし、一時ファイルを残さない。"""
    temp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            "w",
            encoding="utf-8",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as handle:
            temp_path = Path(handle.name)
            handle.write(content)
        os.chmod(temp_path, output_file_mode(path, current_umask()))
        os.replace(temp_path, path)
    except (OSError, UnicodeError) as error:
        if temp_path is not None:
            try:
                temp_path.unlink(missing_ok=True)
            except OSError:
                # 一時ファイルを消せないときも、元の失敗を終了コード 1 の理由として伝える
                pass
        raise SheetBuildError(f"書き出しに失敗しました: {path}") from error


def load_source(path: Path, topic: str) -> SourceInput:
    """入力を読み、大きすぎる静止画だけ警告する。"""
    kind, data = read_source(path)
    warn_large_input(kind, data)
    return SourceInput(path=path, topic=topic, kind=kind, data=data)


def build_payload(source: SourceInput, output_path: Path, title: str) -> SheetPayload:
    """種別ごとの埋め込みを作り、テンプレートへ渡すデータにまとめる。"""
    image_data_url: str | None = None
    srcdoc: str | None = None
    if source.kind == "image":
        image_data_url = build_image_data_url(source.path.suffix.lower(), source.data)
    else:
        text = decode_markup(source.data, source.path)
        report_external_references(text)
        srcdoc = build_srcdoc(text, source.kind)
    return SheetPayload(
        sheet_id=make_sheet_id(source.topic, source.data, output_path, datetime.now()),
        title=title,
        source_name=source.path.name,
        kind=source.kind,
        image_data_url=image_data_url,
        srcdoc=srcdoc,
    )


def build_sheet_file(args: argparse.Namespace) -> Path:
    """検査・埋め込み・書き出しを順に行い、書き出した絶対パスを返す。"""
    validate_topic(args.topic)
    source = load_source(expand_path(args.input), args.topic)
    output_path = resolve_output_path(args.output, args.out_dir, args.topic)
    output_resolved = resolve_path_or_fail(output_path)
    source_resolved = resolve_path_or_fail(source.path)
    if args.output is not None and output_resolved == source_resolved:
        raise SheetBuildError("入力ファイルと同じパスには出力できません")
    title = args.title if args.title else source.path.name
    document = render_sheet(load_template(), build_payload(source, output_path, title))
    write_atomically(output_path, document)
    return resolve_path_or_fail(output_path)


def main(argv: list[str] | None = None) -> int:
    """引数を読み、指摘シートを書き出して終了コードを返す。"""
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        output_path = build_sheet_file(args)
    except SheetBuildError as error:
        print(f"エラー: {error}", file=sys.stderr)
        return 1
    print(output_path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
