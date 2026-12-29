#!/usr/bin/env bash
# Integration smoke test against a running simplehermesui instance.
set -uo pipefail
BASE="${1:-http://127.0.0.1}"
fail=0
pass=0
check() { # name expected actual
  if [ "$2" = "$3" ]; then echo "PASS $1 ($3)"; pass=$((pass+1)); else echo "FAIL $1: expected $2 got $3"; fail=$((fail+1)); fi
}
code() { curl -sS -m 5 -o /tmp/smoke_body -w '%{http_code}' "$@"; }

check "GET / is 200" 200 "$(code "$BASE/")"
grep -q "app.js" /tmp/smoke_body && { echo "PASS index references app.js"; pass=$((pass+1)); } || { echo "FAIL index missing app.js"; fail=$((fail+1)); }
check "GET /app.js is 200" 200 "$(code "$BASE/app.js")"
grep -q 'retryFailed' /tmp/smoke_body && grep -q 'addRetryError' /tmp/smoke_body && { echo "PASS app.js ships failed-send retry"; pass=$((pass+1)); } || { echo "FAIL app.js missing retry"; fail=$((fail+1)); }
check "GET /lib.js is 200" 200 "$(code "$BASE/lib.js")"
grep -q 'inputAfterRetry' /tmp/smoke_body && { echo "PASS lib.js ships retry draft helpers"; pass=$((pass+1)); } || { echo "FAIL lib.js missing retry helpers"; fail=$((fail+1)); }
check "GET /style.css is 200" 200 "$(code "$BASE/style.css")"
grep -q '.msg.user.failed' /tmp/smoke_body && { echo "PASS style.css ships failed-message state"; pass=$((pass+1)); } || { echo "FAIL style.css missing failed state"; fail=$((fail+1)); }
check "SPA fallback /chat is 200" 200 "$(code "$BASE/chat")"
check "missing asset is 404" 404 "$(code "$BASE/nope.js")"
check "proxied /api/status is 200" 200 "$(code "$BASE/api/status")"
grep -q '"gateway_running"' /tmp/smoke_body && { echo "PASS status contains gateway_running"; pass=$((pass+1)); } || { echo "FAIL status body"; fail=$((fail+1)); }
check "proxied /api/auth/me unauthenticated is 401" 401 "$(code "$BASE/api/auth/me")"
check "auth probe /api/ui/session is 200 when logged out" 200 "$(code "$BASE/api/ui/session")"
grep -q '"authenticated":false' /tmp/smoke_body && { echo "PASS auth probe reports authenticated:false"; pass=$((pass+1)); } || { echo "FAIL auth probe body: $(cat /tmp/smoke_body)"; fail=$((fail+1)); }
check "bogus password login is 401" 401 "$(curl -sS -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{"provider":"basic","username":"smoke","password":"wrong","next":""}' "$BASE/auth/password-login")"
ws_code=$(curl -sS -m 5 -o /dev/null -w '%{http_code}' -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' "$BASE/api/ws?ticket=bogus" || true)
check "WS upgrade passes through to gateway (403 bogus ticket)" 403 "$ws_code"
check "GET /app.js serves expandable tool panel" 1 "$(code "$BASE/app.js" >/dev/null; grep -c 'class="tool-panel"' /tmp/smoke_body)"
check "GET /lib.js serves prettyJson tool helpers" 2 "$(code "$BASE/lib.js" >/dev/null; grep -cE 'export function (prettyJson|toolIdOf)' /tmp/smoke_body)"
check "GET /style.css serves tool panel styles" 2 "$(code "$BASE/style.css" >/dev/null; grep -cF '.tool-panel' /tmp/smoke_body)"
check "GET /app.js handles clarify+approval request events" 1 "$(code "$BASE/app.js" >/dev/null; grep -cF 'approval.request' /tmp/smoke_body)"
check "GET /lib.js serves prompt helper exports" 2 "$(code "$BASE/lib.js" >/dev/null; grep -cE 'export function (promptEventReq|encodeClarifyAnswer)' /tmp/smoke_body)"
check "GET /style.css serves settled prompt styles" 2 "$(code "$BASE/style.css" >/dev/null; grep -cF '.prompt-card.settled' /tmp/smoke_body)"
# light-theme contrast: no opacity dimming on prompt cards, darker light muted, accent-aware primary button ink
css="$BASE/style.css"
grep -qF -- '--muted:#57606a' <(curl -sS -m 5 "$css") && { echo "PASS style.css light --muted meets contrast"; pass=$((pass+1)); } || { echo "FAIL light --muted token"; fail=$((fail+1)); }
grep -qF -- '--on-accent:' <(curl -sS -m 5 "$css") && grep -qF '.btn.primary{ background:var(--accent); border-color:var(--accent); color:var(--on-accent); }' <(curl -sS -m 5 "$css") && { echo "PASS style.css primary button uses --on-accent"; pass=$((pass+1)); } || { echo "FAIL --on-accent usage"; fail=$((fail+1)); }
grep -qE '\.prompt-card\.(answered|settled)\{[^}]*opacity' <(curl -sS -m 5 "$css") && { echo "FAIL prompt cards still use opacity dimming"; fail=$((fail+1)); } || { echo "PASS prompt cards avoid opacity dimming"; pass=$((pass+1)); }
# empty state + offline copy
code "$BASE/app.js" >/dev/null
if grep -qF 'empty-state' /tmp/smoke_body && grep -qF 'id="conn"' /tmp/smoke_body && grep -qF 'renderEmptyState' /tmp/smoke_body; then echo "PASS app.js renders empty-state + connection notice"; pass=$((pass+1)); else echo "FAIL app.js missing empty-state/conn"; fail=$((fail+1)); fi
check "GET /lib.js exports empty starters + conn copy" 2 "$(code "$BASE/lib.js" >/dev/null; grep -cE 'export (const EMPTY_STARTERS|function connView)' /tmp/smoke_body)"
check "GET /style.css serves empty-state + conn styles" 2 "$(code "$BASE/style.css" >/dev/null; grep -cE '^\.(empty|conn)\{' /tmp/smoke_body)"
# slash-command palette: keyboard helpers, hint, active row
code "$BASE/app.js" >/dev/null
if grep -qF 'acceptSlash' /tmp/smoke_body && grep -qF 'slash-hint' /tmp/smoke_body && grep -qF 'aria-activedescendant' /tmp/smoke_body; then echo "PASS app.js wires slash palette keyboard + hint"; pass=$((pass+1)); else echo "FAIL app.js missing slash palette wiring"; fail=$((fail+1)); fi
check "GET /lib.js exports slash palette helpers" 5 "$(code "$BASE/lib.js" >/dev/null; grep -cE 'export (const SLASH_CMDS|function (slashQuery|slashMatches|slashKey|helpText))' /tmp/smoke_body)"
check "GET /style.css serves active slash row + hint styles" 2 "$(code "$BASE/style.css" >/dev/null; grep -cE '\.(slash-row\.active|slash-hint)\{' /tmp/smoke_body; true)"
# keyboard / safe-area / focus polish
code "$BASE/style.css" >/dev/null
if grep -qF 'var(--vvh,100dvh)' /tmp/smoke_body && grep -qF '.kb-open .composer' /tmp/smoke_body && [ "$(grep -cF 'env(safe-area-inset-left)' /tmp/smoke_body)" -ge 5 ] && [ "$(grep -cF 'safe-area-inset-right' /tmp/smoke_body)" -ge 5 ]; then echo "PASS style.css uses --vvh, kb-open, and horizontal safe-area insets"; pass=$((pass+1)); else echo "FAIL style.css missing viewport/safe-area rules"; fail=$((fail+1)); fi
grep -qF '.prompt-card:focus' <(curl -sS -m 5 "$css") && grep -qF 'button:focus-visible' <(curl -sS -m 5 "$css") && { echo "PASS style.css has visible focus rings"; pass=$((pass+1)); } || { echo "FAIL missing focus-ring styles"; fail=$((fail+1)); }
code "$BASE/app.js" >/dev/null
if grep -qF 'visualViewport' /tmp/smoke_body && grep -qF 'syncViewport' /tmp/smoke_body && grep -qF 'setProperty(' /tmp/smoke_body; then echo "PASS app.js syncs --vvh from visualViewport"; pass=$((pass+1)); else echo "FAIL app.js missing visualViewport sync"; fail=$((fail+1)); fi
if grep -qF 'focusCardEl' /tmp/smoke_body && grep -qF 'shouldFocusCard' /tmp/smoke_body && grep -qF "refs.drawer.addEventListener('keydown'" /tmp/smoke_body; then echo "PASS app.js focuses prompt cards and closes drawer on Escape"; pass=$((pass+1)); else echo "FAIL app.js missing card focus / drawer Escape"; fail=$((fail+1)); fi
check "GET /lib.js exports viewport + focus helpers" 2 "$(code "$BASE/lib.js" >/dev/null; grep -cE 'export function (viewportMetrics|shouldFocusCard)' /tmp/smoke_body)"
echo "--- $pass passed, $fail failed"
exit $([ "$fail" -eq 0 ] && echo 0 || echo 1)
