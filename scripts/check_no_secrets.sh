#!/usr/bin/env bash
# Fails when a tracked file looks like it holds a secret or a real connection string. CI runs it.
# It cannot see personal data in CSV, XLSX or JSON files: look at those yourself before committing.
set -euo pipefail
cd "$(dirname "$0")/.."
pattern='GOCSPX-[A-Za-z0-9_-]{10}|sb_secret_[A-Za-z0-9_-]{10}|sb_publishable_[A-Za-z0-9_-]{20}|eyJ[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{10,}|1//0[A-Za-z0-9_-]{30}|postgres(ql)?://[^[:space:]:@<>$]+:[^[:space:]@<>$[]{6,}@|\b[a-z]{20}\.supabase\.co'
hits=$(git ls-files -z -- . ':!:package-lock.json' ':!:scripts/check_no_secrets.sh' | xargs -0 grep -InE "$pattern" 2>/dev/null || true)
if [ -n "$hits" ]; then
  echo "Possible secrets or real project addresses in tracked files:" >&2
  echo "$hits" | cut -c1-200 >&2
  exit 1
fi
echo "no secret patterns found"
