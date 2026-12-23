#!/bin/sh
# Your real family's wiki on this laptop, kept apart from the test site.
#
# The test site (`pnpm dev`, port 3000, .wrangler/state) holds a made-up
# family: tests add and delete records there and it gets wiped and reseeded.
# This one has its own database and files in ~/FamilyWiki (outside the
# project folder; set FAMILY_WIKI_DATA to move it), runs on port 4000, and is
# never seeded or tested against.
#
#   pnpm family                 start it (applies migrations first)
#   pnpm family admin <email>   create your admin account (asks for a password)
#   pnpm family backup [file]   write a backup zip of it
set -e

DATA="${FAMILY_WIKI_DATA:-$HOME/FamilyWiki}/data"
PORT="${PORT:-4000}"
mkdir -p "$DATA"
# Marks the folder as a real family's wiki: `pnpm seed` refuses any folder that
# has this file, however it is pointed there (src/seed/guard.ts).
: > "$DATA/.family-wiki"
export LOCAL_STATE_PATH="$DATA" FAMILY_WIKI=1 PORT SERVER_URL="http://localhost:$PORT"
echo "Family wiki data: $DATA"

case "${1:-start}" in
  start)
    pnpm payload migrate
    echo "Open http://localhost:$PORT"
    exec pnpm dev
    ;;
  admin)
    shift
    exec pnpm payload run scripts/familyAdmin.ts "$@"
    ;;
  backup)
    shift
    exec pnpm payload run scripts/backup.ts "$@"
    ;;
  *)
    echo "Usage: pnpm family [start | admin <email> | backup [file]]" >&2
    exit 1
    ;;
esac
