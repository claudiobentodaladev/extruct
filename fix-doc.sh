#!/usr/bin/env bash
# Run from the repo root. Idempotent: only rewrites links to the removed migration guide
# and the old 14-api-reference.md name; everything else in your docs is left alone.
set -euo pipefail
files=$(ls README.md DOCS.md CHANGELOG.md docs/*.md 2>/dev/null)

# 1. API reference was renumbered 14 -> 13
sed -i 's#\./docs/14-api-reference\.md#./docs/13-api-reference.md#g; s#\./14-api-reference\.md#./13-api-reference.md#g' $files

# 2. The migration guide no longer exists: remove or redirect every link to it
[ -f README.md ]  && sed -i '/\[migration guide\](\.\/docs\/13-migration\.md)/d; s/deployment, migration from 0\.1, and the complete/deployment, and the complete/' README.md
[ -f docs/06-authentication.md ] && sed -i 's#\[migration guide\](\./13-migration\.md)#[security guide](./05-security.md\#oauth-and-redirects)#' docs/06-authentication.md
[ -f docs/12-deployment.md ]     && sed -i 's#^Next: \[Migration guides\](\./13-migration\.md)\.#Next: [Complete API reference](./13-api-reference.md).#' docs/12-deployment.md
[ -f DOCS.md ]      && sed -i '/\[Migration guides\](\.\/docs\/13-migration\.md)/d; s#^| 14 | \[Complete API reference\]#| 13 | [Complete API reference]#' DOCS.md
[ -f CHANGELOG.md ] && sed -i 's# (breaking defaults, see docs/13-migration\.md)# (breaking defaults)#' CHANGELOG.md
echo "done"
