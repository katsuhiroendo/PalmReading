#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p public/model/wasm
base=https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21
fetch() {
  curl --fail --silent --show-error --location --max-time 120 "$1" -o "$2.part"
  mv "$2.part" "$2"
}
fetch "$base/vision_bundle.mjs" public/model/vision_bundle.mjs
for file in vision_wasm_internal.js vision_wasm_internal.wasm vision_wasm_nosimd_internal.js vision_wasm_nosimd_internal.wasm; do
  fetch "$base/wasm/$file" "public/model/wasm/$file"
done
fetch https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task public/model/hand_landmarker.task
