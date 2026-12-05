#!/usr/bin/env python3
"""Áp 3 chỗ sửa vào index.html: bảng chọn animation nhện trong Cài đặt giao dịch.

Cách dùng (đặt cạnh index.html):  python3 patch_index.py [đường_dẫn/index.html]
Tạo bản sao lưu index.html.bak rồi ghi đè index.html. Chạy lại nhiều lần vẫn an toàn.
"""
import re, shutil, sys

path = sys.argv[1] if len(sys.argv) > 1 else "index.html"
src = open(path, encoding="utf-8").read()
out = src

CSS = """<style id="spider-skin-settings-style">
.spider-skin-panel{margin-top:2px;padding:11px;border:1px solid #2b4059;border-radius:10px;background:rgba(10,23,39,.72)}
.spider-skin-panel>strong{display:block;margin-bottom:9px;font-size:11px;letter-spacing:.3px}
</style>
"""
PANEL = """
      <section class="spider-skin-panel" aria-label="Animation nhện">
        <strong>ANIMATION NHỆN</strong>
        <div id="spiderSkinSettings"></div>
      </section>"""

# 1) CSS
if "spider-skin-settings-style" not in out:
    out, n = re.subn(r"</head>", CSS + "</head>", out, count=1)
    assert n == 1, "Không tìm thấy </head>"

# 2) Khối HTML ngay sau panel commission trong #tradeSettingsDialog
if 'id="spiderSkinSettings"' not in out:
    pat = r'(id="commissionRefresh"[^>]*>[^<]*</button>\s*</section>)'
    out, n = re.subn(pat, lambda m: m.group(1) + PANEL, out, count=1)
    assert n == 1, "Không tìm thấy panel commission trong hộp Cài đặt giao dịch"

# 3) Đổi version script để trình duyệt tải bản mới
out = re.sub(r"(spider-skins\.js|spider-chart\.js)\?v=[^\"']+",
             r"\1?v=20261205-skins2", out)

if out == src:
    print("Không có gì thay đổi (đã áp trước đó).")
else:
    shutil.copyfile(path, path + ".bak")
    open(path, "w", encoding="utf-8").write(out)
    print("Đã sửa", path, "(bản sao lưu:", path + ".bak)")
