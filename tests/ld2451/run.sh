#!/bin/sh
# Compile et lance les tests PC du composant LD2451 (c++ ou zig c++ ; ex. pip install ziglang).
set -e
cd "$(dirname "$0")"
CXX=${CXX:-c++}
OUT=${TMPDIR:-/tmp}/test_ld2451
$CXX -std=c++17 -Wall -Wextra -DUSE_SENSOR -DUSE_BINARY_SENSOR -DUSE_TEXT_SENSOR -Istubs -I../../components/ld2451 \
  test_ld2451.cpp ../../components/ld2451/ld2451.cpp -o "$OUT"
"$OUT"
