#!/bin/sh
set -eu

workspace=$(cd "$PROJECT_DIR/.." && pwd)
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR="$LISTENER_RUST_TARGET_DIR"

set -- build --locked --manifest-path "$workspace/crates/listener-ios-ffi/Cargo.toml" \
    --lib --target "$LISTENER_RUST_TARGET"
if [ "$LISTENER_RUST_PROFILE" = release ]; then
    set -- "$@" --release
fi

cargo "$@"
