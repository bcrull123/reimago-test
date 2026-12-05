#!/usr/bin/env bash
# Round 45 — put the keys on one of our own servers WITHOUT them passing through a chat.
# Run as root on the server:  engine-secrets
# It asks for each key and for the off-site backup database address. What you type or paste is hidden (nothing shows, not even dots). Press Enter alone
# to skip one and keep whatever is there. Nothing is printed back except how many characters were saved.
set -uo pipefail
ENV=/etc/engine/env
[ -f "$ENV" ] || { echo "No $ENV on this machine."; exit 1; }

save() { # name value
  local tmp; tmp="$(mktemp)"
  grep -v "^$1=" "$ENV" > "$tmp" || true
  printf "%s='%s'\n" "$1" "$2" >> "$tmp"
  cat "$tmp" > "$ENV"; rm -f "$tmp"
}

ask() { # name label hidden(1/0)
  local name="$1" label="$2" hidden="${3:-1}" v="" have="not set yet"
  grep -q "^$name=" "$ENV" && have="already set"
  echo
  echo "$label"
  printf '  %s. Paste it and press Enter (Enter alone = skip): ' "$have"
  if [ "$hidden" = 1 ]; then IFS= read -rs v; echo; else IFS= read -r v; fi
  v="$(printf '%s' "$v" | tr -d '\r\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
  if [ -z "$v" ]; then echo "  skipped"; return; fi
  case "$v" in *"'"*|*"\\"*) echo "  NOT saved: it contains a ' or a \\ which this file cannot hold. Tell Claude."; return;; esac
  save "$name" "$v"
  echo "  saved (${#v} characters)"
}

echo "Keys for this install. Everything you paste is hidden."
ask XAI_API_KEY          "1 of 12  xAI (Grok) API key"
ask ANTHROPIC_API_KEY    "2 of 12  Anthropic (Claude) API key"
ask FIRECRAWL_API_KEY    "3 of 12  Firecrawl API key (reads websites)"
ask SERPER_API_KEY       "4 of 12  Serper API key (photo search)"
ask RESEND_API_KEY       "5 of 12  Resend API key (email)"
ask OPENPROVIDER_USERNAME "6 of 12  Openprovider username (this one is shown as you type)" 0
ask OPENPROVIDER_PASSWORD "7 of 12  Openprovider password"
ask BACKUP_DATABASE_URL  "8 of 12  Off-site backup database address (starts with postgresql://, from Neon)"
ask OPENPROVIDER_SANDBOX_USERNAME "9 of 12  Openprovider PRACTICE (sandbox) username (shown as you type)" 0
ask OPENPROVIDER_SANDBOX_PASSWORD "10 of 12  Openprovider PRACTICE (sandbox) password"
ask PAYPAL_CLIENT_ID     "11 of 12  PayPal app client ID (shown as you type)" 0
ask PAYPAL_CLIENT_SECRET "12 of 12  PayPal app secret"

chown root:engine "$ENV"; chmod 640 "$ENV"
cp "$ENV" /root/engine-env.backup; chmod 600 /root/engine-env.backup
systemctl restart engine
sleep 7
curl -s -o /dev/null http://127.0.0.1:3000/ || true
sleep 1
echo
echo "Restarted. What the engine now sees (true or false only, never a value):"
for k in XAI_API_KEY ANTHROPIC_API_KEY FIRECRAWL_API_KEY SERPER_API_KEY RESEND_API_KEY OPENPROVIDER_USERNAME OPENPROVIDER_PASSWORD BACKUP_DATABASE_URL OPENPROVIDER_SANDBOX_USERNAME OPENPROVIDER_SANDBOX_PASSWORD PAYPAL_CLIENT_ID PAYPAL_CLIENT_SECRET; do
  if grep -q "^$k='..*'" "$ENV"; then echo "  $k = true"; else echo "  $k = false"; fi
done
systemctl is-active --quiet engine && echo "Engine is running." || echo "Engine did NOT start. Tell Claude."
