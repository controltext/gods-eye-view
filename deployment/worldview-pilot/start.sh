#!/usr/bin/env bash
# Preserve the staging service's existing startup override without changing Railway settings.
set -euo pipefail
exec bash "$(dirname -- "${BASH_SOURCE[0]}")/../worldview-original/start.sh"
