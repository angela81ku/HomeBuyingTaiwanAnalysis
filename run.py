#!/usr/bin/env python3
"""
台北買房 vs 投資 — 一鍵啟動器
============================================
給不懂程式的人用：直接執行這個檔案即可。

  Windows：在檔案上按右鍵 →「用 Python 開啟」，或在資料夾按住 Shift 右鍵
           開 PowerShell，輸入：  python run.py
  Mac/Linux：在終端機輸入：       python3 run.py

它會啟動一個本機小伺服器並自動開啟瀏覽器。關閉時回到此視窗按 Ctrl+C。
只需要 Python 3（大多數電腦已內建），不需要安裝任何套件、不需要 Node。
"""
import http.server
import socketserver
import webbrowser
import threading
import os
import sys

PORT_RANGE = range(5510, 5530)  # 若埠口被占用會自動往後找


def find_port():
    import socket
    for p in PORT_RANGE:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(("127.0.0.1", p)) != 0:  # 連不上 = 沒被占用
                return p
    return PORT_RANGE.start


def main():
    # Windows 主控台預設非 UTF-8，先把輸出切成 UTF-8 以免印中文當掉
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass

    # 切換到此腳本所在資料夾，確保找得到 index.html
    here = os.path.dirname(os.path.abspath(__file__))
    os.chdir(here)

    if not os.path.exists("index.html"):
        print("找不到 index.html，請確認 run.py 與 index.html 在同一個資料夾。")
        input("按 Enter 結束…")
        return

    port = find_port()
    url = f"http://127.0.0.1:{port}/index.html"

    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass  # 安靜模式，不洗版

    httpd = socketserver.TCPServer(("127.0.0.1", port), Handler)

    print("=" * 50)
    print("  台北買房 vs 投資 — 財務試算工具")
    print("=" * 50)
    print(f"  已啟動，瀏覽器網址： {url}")
    print("  若瀏覽器沒自動打開，請手動複製上面網址貼到瀏覽器。")
    print("  要關閉：回到此視窗按 Ctrl+C")
    print("=" * 50)

    threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已關閉，掰掰 👋")
        httpd.shutdown()


if __name__ == "__main__":
    main()
