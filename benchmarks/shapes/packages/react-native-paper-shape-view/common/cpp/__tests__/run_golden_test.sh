#!/usr/bin/env bash
# Regenerates golden_data.h from golden.json, compiles ShapeGeometry + golden_test.cpp standalone
# (no cmake, no RN headers — the geometry core has none), and runs the parity check.
set -euo pipefail
cd "$(dirname "$0")"

node ../__fixtures__/generate_golden_data_header.mjs

CXX=${CXX:-clang++}
OUT=$(mktemp -t golden_test)
"$CXX" -std=c++17 -O2 -Wall -Wextra -o "$OUT" golden_test.cpp ../ShapeGeometry.cpp
"$OUT"
