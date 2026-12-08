#!/usr/bin/env bash
# Downloads the papers the notes in this folder are based on into ./pdf/.
# The PDFs (about 38 MB) are not kept in git.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p pdf
while read -r id slug; do
  out="pdf/$id-$slug.pdf"
  [ -s "$out" ] && continue
  echo "fetching $id ($slug)"
  curl -sSfL -o "$out" "https://arxiv.org/pdf/$id"
done <<'LIST'
2506.18096 deep-research-agents-roadmap
2508.12752 deep-research-survey
2512.02038 deep-research-systematic-survey
2402.14207 storm
2506.11763 deepresearch-bench
2510.14240 liveresearchbench
2309.11495 chain-of-verification
2305.14251 factscore
2403.18802 long-form-factuality-safe
2504.21776 webthinker
2503.13657 why-multi-agent-systems-fail
LIST
