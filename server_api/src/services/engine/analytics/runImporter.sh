#!/bin/sh
set -eu
: "${AC_ANALYTICS_BASE_URL:?Set AC_ANALYTICS_BASE_URL}"
: "${AC_ANALYTICS_KEY:?Set AC_ANALYTICS_KEY}"
: "${AC_ANALYTICS_CLUSTER_ID:?Set AC_ANALYTICS_CLUSTER_ID}"
cd "$(dirname "$0")"
if [ -f importer.js ]; then
  exec node --max-old-space-size=8072 importer.js "$@"
fi
exec node --max-old-space-size=8072 --import tsx importer.ts "$@"
