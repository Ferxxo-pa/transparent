#!/usr/bin/env bash
# Simulated supabase CLI for staging-deploy checks. Not used in production.
set -euo pipefail
STORE="${STAGING_SIM_STORE:?}"
LOG="${STAGING_SIM_LOG:?}"
mkdir -p "$STORE"
cmd="${1:-}"
shift || true
echo "$cmd $*" >> "$LOG"

digest_of() {
  printf '%s' "$1" | sha256sum | awk '{print $1}'
}

case "$cmd" in
  link|db)
    exit 0
    ;;
  secrets)
    action="${1:-}"
    shift || true
    case "$action" in
      set)
        while [[ $# -gt 0 ]]; do
          case "$1" in
            --project-ref|--remote) shift 2 ;;
            --remote=*|--yes) shift ;;
            *=*)
              name="${1%%=*}"
              value="${1#*=}"
              printf '%s' "$value" > "$STORE/$name"
              shift
              ;;
            *) shift ;;
          esac
        done
        ;;
      unset)
        while [[ $# -gt 0 ]]; do
          case "$1" in
            --project-ref|--remote) shift 2 ;;
            --remote=*|--yes) shift ;;
            *)
              if [[ "${STAGING_SIM_UNSET_NOOP:-}" == "1" ]]; then
                :
              else
                rm -f "$STORE/$1"
              fi
              shift
              ;;
          esac
        done
        ;;
      list)
        echo "NAME | DIGEST"
        echo "-----|-------"
        for file in "$STORE"/*; do
          [[ -f "$file" ]] || continue
          name="$(basename "$file")"
          value="$(cat "$file")"
          if [[ "${STAGING_SIM_SHOW_VALUES:-}" == "1" ]]; then
            echo "$name | $value"
          else
            echo "$name | $(digest_of "$value")"
          fi
        done
        ;;
      *)
        echo "unknown secrets action" >&2
        exit 1
        ;;
    esac
    ;;
  functions)
    action="${1:-}"
    shift || true
    case "$action" in
      deploy)
        echo "deployed ${1:-}" >> "$LOG"
        ;;
      invoke)
        echo 'Unknown subcommand "invoke" for "supabase functions"' >&2
        exit 1
        ;;
      *)
        echo "unknown functions action" >&2
        exit 1
        ;;
    esac
    ;;
  *)
    echo "unknown command $cmd" >&2
    exit 1
    ;;
esac
