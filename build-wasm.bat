@echo off
rem Builds web\engine\hexseq.wasm (sequencer) and web\engine\dsp.wasm (sound
rem engine) with plain clang (no Emscripten needed).
rem Needs LLVM with wasm-ld:  winget install LLVM.LLVM
setlocal
cd /d "%~dp0"
if not exist web\engine mkdir web\engine
clang++ --target=wasm32 -std=c++17 -O2 -ffreestanding -nostdlib -fno-exceptions -fno-rtti ^
  -Iengine/include ^
  -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=65536 ^
  -o web/engine/hexseq.wasm ^
  engine/src/engine.cpp engine/src/wasm_api.cpp
if errorlevel 1 exit /b 1
echo Built web\engine\hexseq.wasm
clang++ --target=wasm32 -std=c++17 -O2 -ffreestanding -nostdlib -fno-exceptions -fno-rtti ^
  -Isynth/include ^
  -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=131072 -Wl,--export=__wasm_call_ctors ^
  -o web/engine/dsp.wasm ^
  synth/src/dsp.cpp synth/src/voice.cpp synth/src/dsp_wasm.cpp
if errorlevel 1 exit /b 1
echo Built web\engine\dsp.wasm
