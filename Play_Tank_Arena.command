#!/bin/bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
HTML="$DIR/Tank_Arena.html"

if [ ! -f "$HTML" ] && command -v node >/dev/null 2>&1; then
  node "$DIR/tools/build.js"
fi

if [ ! -f "$HTML" ]; then
  echo "未找到 Tank_Arena.html，请先运行 npm run build。"
  exit 1
fi

# 优先使用系统默认网页浏览器（https 协议处理器），避免 .html 默认关联到代码编辑器
BROWSER_ID="$(/usr/bin/python3 - <<'PY' 2>/dev/null || true
import plistlib, os
p = os.path.expanduser('~/Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist')
try:
    with open(p, 'rb') as f:
        data = plistlib.load(f)
    for h in data.get('LSHandlers', []):
        if h.get('LSHandlerURLScheme') == 'https' and h.get('LSHandlerRoleAll'):
            print(h['LSHandlerRoleAll'])
            break
except Exception:
    pass
PY
)"

if [ -n "$BROWSER_ID" ] && open -b "$BROWSER_ID" "$HTML" >/dev/null 2>&1; then
  exit 0
fi

for app in "Google Chrome" "Arc" "Safari" "Brave Browser" "Microsoft Edge" "Firefox"; do
  if open -a "$app" "$HTML" >/dev/null 2>&1; then
    exit 0
  fi
done

open "$HTML"
