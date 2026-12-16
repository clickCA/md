#!/usr/bin/env bash
# Board helpers for the pick-up-issue skill (project "md — Expo mobile P0 · Desktop + Web P1").
# Convention: Status Todo = ready to pick up (lowest number first); blank = blocked; the human
# merges, and the merge closes the issue and moves the card to Done automatically.
set -euo pipefail

OWNER="${MD_PROJECT_OWNER:-clickCA}"
NUMBER="${MD_PROJECT_NUMBER:-3}"
PROJECT_ID="${MD_PROJECT_ID:-PVT_kwHOBRzZ7c4Bv8_9}"
STATUS_FIELD_ID="${MD_STATUS_FIELD_ID:-PVTSSF_lAHOBRzZ7c4Bv8_9zht7Oag}"
declare -A OPTION_ID=(
  ["Todo"]="f75ad846"
  ["In Progress"]="47fc9ee4"
  ["Done"]="98236657"
)

usage() {
  echo "usage: $0 next | show <issue> | set <issue> <Todo|In Progress|Done|clear>" >&2
  exit 2
}

items_json() {
  gh project item-list "$NUMBER" --owner "$OWNER" --limit 200 --format json
}

item_id_for() {
  items_json | jq -r --argjson n "$1" \
    '.items[] | select(.content.number == $n) | .id' | head -n 1
}

case "${1:-}" in
  next)
    [ $# -eq 1 ] || usage
    items_json | jq -r '.items[] | select(.status == "Todo" and .content.number != null) | .content.number' | sort -n
    ;;
  show)
    [ $# -eq 2 ] || usage
    items_json | jq -r --argjson n "$2" \
      '.items[] | select(.content.number == $n)
       | "#\(.content.number) \(.title)\n  Status=\(.status // "none") Priority=\(.priority // "-") Size=\(.size // "-")"'
    ;;
  set)
    [ $# -eq 3 ] || usage
    issue="$2"; value="$3"
    id="$(item_id_for "$issue")"
    [ -n "$id" ] || { echo "issue #$issue is not on the board" >&2; exit 1; }
    if [ "$value" = "clear" ]; then
      gh project item-edit --id "$id" --project-id "$PROJECT_ID" --field-id "$STATUS_FIELD_ID" --clear
    else
      opt="${OPTION_ID[$value]:-}"
      [ -n "$opt" ] || { echo "unknown status: $value (expected Todo, In Progress, Done, clear)" >&2; exit 2; }
      gh project item-edit --id "$id" --project-id "$PROJECT_ID" --field-id "$STATUS_FIELD_ID" --single-select-option-id "$opt"
    fi
    echo "#$issue -> ${value:-}"
    ;;
  *)
    usage
    ;;
esac
