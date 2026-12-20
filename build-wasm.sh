#!/bin/sh
# Builds web/engine/hexseq.wasm with plain clang (no Emscripten needed).
# macOS: Apple's clang lacks wasm-ld -> brew install llvm lld, then
#        CXX=$(brew --prefix llvm)/bin/clang++ ./build-wasm.sh
set -e
cd "$(dirname "$0")"
CXX="${CXX:-clang++}"
mkdir -p web/engine
"$CXX" --target=wasm32 -std=c++17 -O2 -ffreestanding -nostdlib -fno-exceptions -fno-rtti \
  -Iengine/include \
  -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=65536 \
  -o web/engine/hexseq.wasm \
  engine/src/engine.cpp engine/src/wasm_api.cpp
echo "Built web/engine/hexseq.wasm"
