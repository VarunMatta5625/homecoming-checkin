#!/usr/bin/env bash
# Compares one campus schema in a merged database with what that campus's live project held when it was backed up.
#   bash 7-verify.sh <campus: vskp|blr|hyd> <backup folder> <output folder> <command that runs psql on the target...>
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd); c=$1; src=$2; out=$3; shift 3
# The same two queries as for the live project, pointed at this campus's schemas. The lock number is the one intended
# change inside function bodies, and index definitions name their schema: both are evened out before hashing.
rewrite() { C=$c perl -pe 's/\bsheet_reader\b/sheet_reader_$ENV{C}/g; s/\bsheet\b(?!_)/sheet_$ENV{C}/g unless /^\s*--/; s/\bpublic\b/$ENV{C}/g;
  s/p\.prosrc, p\.prosecdef/regexp_replace(p.prosrc, \x27pg_advisory_xact_lock\\([0-9]\\)\x27, \x27pg_advisory_xact_lock(1)\x27, \x27g\x27) as prosrc, p.prosecdef/;
  s/md5\(indexdef\)/md5(replace(indexdef, \x27 ON $ENV{C}.\x27, \x27 ON public.\x27))/' "$1"; }
for part in 1-inventory:target-inventory 3-fingerprint:target-fingerprint; do
  { echo "set search_path = $c, extensions;"; rewrite "$here/${part%:*}.sql"; } | "$@" -X -q -t -A -v ON_ERROR_STOP=1 > "$out/$c-${part#*:}.json"
done
node "$here/7-compare.mjs" "$c" "$src" "$out"
