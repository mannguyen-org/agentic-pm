#!/usr/bin/env python3
"""REP-01 · Script cron của Hermes (18:00, --no-agent): in tin Telegram soạn sẵn của PM API.

Hermes gửi nguyên văn stdout tới Telegram. Lỗi thì thoát 1, stdout rỗng, để Hermes báo lỗi.
Biến: PM_API (URL gốc pm-api), PM_REPORT_TOKEN (service token role reporter, chỉ đọc).
Hermes lọc môi trường của script, nên nếu thiếu biến thì đọc file PM_REPORT_ENV_FILE
(mặc định /opt/data/secrets/pm-report.env, do register-cron.sh ghi lúc deploy, chmod 600).
Chỉ dùng thư viện chuẩn.
"""
import json
import os
import sys
import urllib.error
import urllib.request

DEFAULT_ENV_FILE = "/opt/data/secrets/pm-report.env"
KEYS = ("PM_API", "PM_REPORT_TOKEN")
# Cloudflare chặn UA mặc định "Python-urllib/x" (lỗi 1010, HTTP 403): luôn gửi UA riêng.
USER_AGENT = "agentic-pm-hermes/1.0 (+REP-01)"


def load_settings():
    values = {k: os.environ.get(k, "") for k in KEYS}
    if all(values.values()):
        return values
    path = os.environ.get("PM_REPORT_ENV_FILE", DEFAULT_ENV_FILE)
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, _, val = line.partition("=")
                key = key.strip()
                if key in KEYS and not values[key]:
                    values[key] = val.strip().strip('"').strip("'")
    except OSError:
        pass
    return values


def main():
    s = load_settings()
    missing = [k for k in KEYS if not s[k]]
    if missing:
        print("fetch_report: thiếu " + ", ".join(missing), file=sys.stderr)
        return 1
    url = s["PM_API"].rstrip("/") + "/reports/daily"
    headers = {
        "Authorization": "Bearer " + s["PM_REPORT_TOKEN"],
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
    }
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            data = json.loads(res.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print("fetch_report: %s trả HTTP %d" % (url, e.code), file=sys.stderr)
        return 1
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        print("fetch_report: không đọc được %s (%s)" % (url, type(e).__name__), file=sys.stderr)
        return 1
    text = data.get("text") if isinstance(data, dict) else None
    if not isinstance(text, str) or not text.strip():
        print("fetch_report: JSON không có trường text", file=sys.stderr)
        return 1
    sys.stdout.write(text.rstrip("\n") + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
