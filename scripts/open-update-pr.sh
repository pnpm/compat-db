#!/usr/bin/env bash
# Commits the regenerated data to the standing `data-update` branch and makes
# sure exactly one open PR carries it. The branch is force-pushed: each day's
# run replaces yesterday's unreviewed diff rather than stacking on top of it,
# so the PR always shows the full distance between main and today's scan.
#
# A PR created with the workflow's own GITHUB_TOKEN does not trigger CI on
# itself — a deliberate GitHub restriction. If CI on the update PR matters,
# swap the token for a GitHub App's or fine-grained PAT.
set -euo pipefail

if [[ -z "$(git status --porcelain -- db.json data)" ]]; then
  echo 'Nothing changed; no PR needed.'
  exit 0
fi

git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git checkout -B data-update
git add db.json data
git commit -m 'chore: daily database update'
git push --force origin data-update

title='chore: daily database update'
if [[ -z "$(gh pr list --head data-update --state open --json number --jq '.[].number')" ]]; then
  gh pr create --title "$title" --body-file .work/summary.md
else
  gh pr edit data-update --title "$title" --body-file .work/summary.md
fi
