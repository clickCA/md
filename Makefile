# Quire — root command interface
#
# One entry point for developers; native tooling per ecosystem:
#   pnpm   -> JavaScript workspace (canonical scripts live in package.json)
#   cargo  -> Rust workspace (canonical invocations live HERE, not in pnpm)
#   make   -> cross-ecosystem orchestration (this file)
#
# CI (.github/workflows/ci.yml) calls these same targets — keep them in
# sync by never redefining a workflow in two places. New workflows start
# as a make target; promote nothing to pnpm unless it is JS-native.

.DEFAULT_GOAL := help
SHELL := /usr/bin/env bash
.SHELLFLAGS := -eu -o pipefail -c

PNPM  ?= pnpm
CARGO ?= cargo

# Tauri builds release by default (there is no --release flag). Shipping
# artifacts use that default; opt into debug only for local iteration:
#   make android ANDROID_BUILD_FLAGS=--debug
ANDROID_BUILD_FLAGS ?=
# Shipping APKs are arm64; the emulator e2e needs x86_64 (see android-debug).
ANDROID_TARGET ?= aarch64
ANDROID_E2E_APK ?= md-app/src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk

BENCH_DIR   ?= /tmp/quire-bench
BENCH_NOTES ?= 2000
BENCH_WORDS ?= 120

.PHONY: help setup dev dev-landing lint lint-js lint-rust \
        format format-js format-rust format-check format-check-js format-check-rust \
        typecheck test test-js test-rust build build-js build-landing build-rust \
        bundle-check supply-chain docker-ci android android-debug android-e2e android-log pacman-publish bench check clean

help: ## Show available targets
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

setup: ## Install dependencies (pnpm + cargo fetch)
	$(PNPM) install
	$(CARGO) fetch --locked

dev: ## Run the desktop app (Tauri + Vite dev servers)
	$(PNPM) --filter md-app tauri dev

dev-landing: ## Run the landing page dev server
	$(PNPM) --filter md-landing dev

lint: lint-js lint-rust ## Lint JS and Rust

lint-js: ## oxlint over the JS workspace
	$(PNPM) lint

lint-rust: ## Clippy over the Rust workspace (warnings are errors)
	$(CARGO) clippy --workspace --all-targets -- -D warnings

format: format-js format-rust ## Apply formatters (Prettier + rustfmt)

format-js:
	$(PNPM) format

format-rust:
	$(CARGO) fmt --all

format-check: format-check-js format-check-rust ## Verify formatting only (no writes)

format-check-js:
	$(PNPM) format:check

format-check-rust:
	$(CARGO) fmt --all -- --check

typecheck: ## TypeScript check, no emit
	$(PNPM) typecheck

test: test-js test-rust ## Run all tests (Vitest + cargo)

test-js: ## Vitest, single run
	$(PNPM) test

test-rust: ## cargo test over the workspace
	$(CARGO) test --workspace

build: build-js build-rust ## Build everything

build-js: ## Frontend production build
	$(PNPM) build

build-landing: ## Build the landing page (static site in landing/dist)
	$(PNPM) build:landing

build-rust: ## Compile the Rust workspace
	$(CARGO) build --workspace

bundle-check: ## Enforce the frontend bundle budget (run after make build-js)
	node scripts/check-bundle-size.mjs

supply-chain: ## Rust supply-chain policy (cargo-deny: advisories, licenses, bans, sources) — needs cargo-deny
	$(CARGO) deny check

docker-ci: ## Build the CI builder image (baked Tauri Linux deps) — used by ci.yml / release.yml
	docker build -t ghcr.io/clickca/md-ci:latest ./docker/ci

bench: ## Large-workspace perf snapshot (release; NOT part of make test)
	rm -rf $(BENCH_DIR)
	$(CARGO) run --release -q -p vault-core --bin vault-cli -- init-remote $(BENCH_DIR)/remote.git
	$(CARGO) run --release -q -p vault-core --bin vault-cli -- init $(BENCH_DIR)/vault $(BENCH_DIR)/remote.git
	$(CARGO) run --release -q -p vault-core --bin vault-cli -- bench $(BENCH_DIR)/vault $(BENCH_NOTES) $(BENCH_WORDS)

pacman-publish: ## Refresh pacman repo (md-repo) from the latest release
	packaging/arch/publish.sh $(TAG)

android: ## Build signed release APK (arm64) — needs Android SDK/NDK + keystore.properties
	@if [ -f "$(HOME)/Android/env.sh" ]; then . "$(HOME)/Android/env.sh"; fi; \
	[ -n "$${ANDROID_HOME:-}" ] || { echo "android: set ANDROID_HOME (or create ~/Android/env.sh)" >&2; exit 1; }; \
	[ -n "$${NDK_HOME:-}" ] || { echo "android: set NDK_HOME (or create ~/Android/env.sh)" >&2; exit 1; }; \
	export ANDROID_SDK_ROOT="$${ANDROID_SDK_ROOT:-$$ANDROID_HOME}"; \
	TC="$$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin" && \
	SHIMS="$$HOME/.cache/md/android-shims" && mkdir -p "$$SHIMS" && \
	for p in x86_64-linux-android aarch64-linux-android armv7a-linux-androideabi i686-linux-android; do \
	  for tool in clang clang++; do \
	    printf '#!/bin/sh\nexec %s/%s21-%s "$$@"\n' "$$TC" "$$p" "$$tool" > "$$SHIMS/$$p-$$tool"; \
	    chmod +x "$$SHIMS/$$p-$$tool"; \
	  done; \
	  for tool in ar ranlib nm strip objcopy as ld; do ln -sf "$$TC/llvm-$$tool" "$$SHIMS/$$p-$$tool"; done; \
	done && \
	PATH="$$SHIMS:$$PATH" \
	CC_aarch64_linux_android="$$SHIMS/aarch64-linux-android-clang" \
	AR_aarch64_linux_android="$$SHIMS/aarch64-linux-android-ar" \
	$(PNPM) --filter md-app exec tauri android build $(ANDROID_BUILD_FLAGS) --apk --target $(ANDROID_TARGET)

android-debug: ## Debug APK for the emulator (x86_64) + e2e harness
	$(MAKE) android ANDROID_TARGET=x86_64 ANDROID_BUILD_FLAGS=--debug

android-e2e: ## Run the Android e2e suite on a booted emulator/device (installs the debug APK)
	adb install -r "$(ANDROID_E2E_APK)"
	$(PNPM) --filter md-app test:android-e2e

android-log: ## Follow the app's logcat output for a connected device
	$(HOME)/Android/Sdk/platform-tools/adb logcat --pid=$$($(HOME)/Android/Sdk/platform-tools/adb shell pidof -s com.clickca.md)

check: lint format-check typecheck test build build-landing bundle-check ## Full verification suite (mirrors CI)

clean: ## Remove build artifacts
	$(CARGO) clean
	rm -rf md-app/dist landing/dist
