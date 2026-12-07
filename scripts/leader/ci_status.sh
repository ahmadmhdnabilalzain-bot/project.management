#!/usr/bin/env bash
# Usage: ci_status.sh N [N...]  -> required check summary per PR head
R=ahmadmhdnabilalzain-bot/project.management
REQ="markdown-lint governance secret-scan workflow-lint lint typecheck test build"
for n in "$@"; do
  pr=$(gh api repos/$R/pulls/$n)
  sha=$(jq -r .head.sha <<<"$pr"); ms=$(jq -r .mergeable_state <<<"$pr"); dr=$(jq -r .draft <<<"$pr")
  runs=$(gh api "repos/$R/commits/$sha/check-runs?per_page=100" --jq '[.check_runs[] | {name, status, conclusion}]')
  out=""
  for c in $REQ; do
    s=$(jq -r --arg c "$c" '[.[] | select(.name==$c)] | if length==0 then "none" else (.[0] | if .status=="completed" then .conclusion else .status end) end' <<<"$runs")
    case $s in success|skipped) ;; *) out="$out $c=$s";; esac
  done
  other=$(jq -r '[.[] | select(.status=="completed" and (.conclusion=="failure" or .conclusion=="cancelled")) | .name] | join(",")' <<<"$runs")
  echo "#$n ${sha:0:8} draft=$dr ms=$ms req:${out:- ALLGREEN} ${other:+FAILED:$other}"
done
