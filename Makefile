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
ANDROID_E2E_APK ?= legacy/tauri-app/src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk

BENCH_DIR   ?= /tmp/quire-bench
BENCH_NOTES ?= 2000
BENCH_WORDS ?= 120

.PHONY: help setup dev dev-landing dev-web lint lint-js lint-rust build-ffi build-server linux linux-run android-ffi-lib android-app windows-app apple-app gen-bindings gen-tokens release-local \
        format format-js format-rust format-check format-check-js format-check-rust \
        typecheck test test-js test-rust test-ffi test-web test-property soak build build-js build-landing build-web build-rust \
        bundle-check supply-chain deploy-web web-smoke docker-ci android android-debug android-e2e android-log pacman-publish bench bench-check check clean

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

dev-web: ## Run the browser (web/PWA) build of the app
	$(PNPM) --filter md-app dev:web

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

test: test-js test-rust test-web ## Run all tests (Vitest + cargo)

test-js: ## Vitest, single run
	$(PNPM) test

test-web: ## Browser-vault backend tests for the web build (Vitest, node)
	$(PNPM) --filter md-app test:web

test-rust: ## cargo test over the workspace
	$(CARGO) test --workspace

test-ffi: ## cargo test for the native-app FFI facade (core/vault-ffi, docs/NATIVE_PLAN.md)
	$(CARGO) test -p vault-ffi

build: build-js build-rust build-web ## Build everything

build-js: ## Frontend production build
	$(PNPM) build

build-landing: ## Build the landing page (static site in platforms/landing/dist)
	$(PNPM) build:landing

build-web: ## Web/PWA bundle (platforms/web/dist-web) for the Worker deployment
	$(PNPM) --filter md-app build:web

deploy-web: ## Deploy the web build to Cloudflare Workers (needs wrangler login)
	$(PNPM) --filter md-app deploy:web

web-smoke: build-web ## Boot the built web app in Chromium and create a vault end to end
	$(PNPM) --filter md-app exec node e2e/web-smoke.mjs

build-rust: ## Compile the Rust workspace
	$(CARGO) build --workspace

bundle-check: ## Enforce the frontend bundle budget (run after make build-js)
	$(PNPM) --filter md-app size

supply-chain: ## Rust supply-chain policy (cargo-deny: advisories, licenses, bans, sources) — needs cargo-deny
	$(CARGO) deny check

docker-ci: ## Build the CI builder image (baked Tauri Linux deps) — used by ci.yml / release.yml
	docker build -t ghcr.io/clickca/md-ci:latest ./docker/ci

bench: ## Large-workspace perf snapshot (release; NOT part of make test)
	rm -rf $(BENCH_DIR)
	$(CARGO) run --release -q -p vault-core --bin vault-cli -- init-remote $(BENCH_DIR)/remote.git
	$(CARGO) run --release -q -p vault-core --bin vault-cli -- init $(BENCH_DIR)/vault $(BENCH_DIR)/remote.git
	$(CARGO) run --release -q -p vault-core --bin vault-cli -- bench $(BENCH_DIR)/vault $(BENCH_NOTES) $(BENCH_WORDS)

PROP_CASES ?= 600

test-property: ## Property-based sync convergence sweep (PROP_CASES scales it)
	PROPTEST_CASES=$(PROP_CASES) $(CARGO) test -p vault-core --test property_tests

soak: ## Long-duration reliability targets (release; SOAK-gated, not part of make test)
	SOAK=1 $(CARGO) test --release -p vault-core --test soak_tests -- --nocapture --test-threads=1

bench-check: ## Nightly perf gate: every bench phase must stay within bench/budget.txt
	$(MAKE) bench | tee $(BENCH_DIR)/bench.txt
	@awk 'BEGIN { while ((getline l < "bench/budget.txt") > 0) { sub(/#.*/, "", l); if (l !~ /[^ ]/) continue; split(l, p, "="); budget[p[1]] = p[2] + 0 } } /^BENCH / { split($$2, kv, "="); k = kv[1]; ms = kv[2] + 0; if (!(k in budget)) { printf "missing budget for %s (%d ms)\n", k, ms; bad = 1 } else if (ms > budget[k]) { printf "REGRESSION %s: %d ms > %d ms budget\n", k, ms, budget[k]; bad = 1 } else printf "ok  %-14s %5d ms  (budget %d ms)\n", k, ms, budget[k] } END { if (bad) { print "bench gate failed"; exit 1 } }' $(BENCH_DIR)/bench.txt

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

build-ffi: ## Build the vault-ffi C ABI/JNI library (release) for native apps
	$(CARGO) build --release -p vault-ffi

build-server: ## Build the Axum static web server (server/)
	$(CARGO) build --release -p md-server

# Shared Rust core + fully native UI per platform (docs/NATIVE_PLAN.md):
# core/ owns all domain logic; platforms/<os>/ are thin native shells.
linux: ## Build the native Linux app (Rust + GTK4, direct vault-core import)
	$(CARGO) build --release --manifest-path platforms/linux/Cargo.toml

linux-run: linux ## Run the native Linux app (needs a display)
	platforms/linux/target/release/md

android-ffi-lib: ## Cross-build libvault_ffi.so (arm64) into platforms/android jniLibs — needs Android SDK/NDK
	@if [ -f "$(HOME)/Android/env.sh" ]; then . "$(HOME)/Android/env.sh"; fi; \
	[ -n "$${NDK_HOME:-}" ] || { echo "android-ffi-lib: set NDK_HOME (or create ~/Android/env.sh)" >&2; exit 1; }; \
	TC="$$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin" && \
	SHIMS="$$HOME/.cache/md/android-shims" && mkdir -p "$$SHIMS" && \
	for tool in clang clang++; do \
	  printf '#!/bin/sh\nexec %s/%s21-%s "$$@"\n' "$$TC" aarch64-linux-android "$$tool" > "$$SHIMS/aarch64-linux-android-$$tool"; \
	  chmod +x "$$SHIMS/aarch64-linux-android-$$tool"; \
	done && \
	for tool in ar ranlib nm strip objcopy as ld; do ln -sf "$$TC/llvm-$$tool" "$$SHIMS/aarch64-linux-android-$$tool"; done && \
	PATH="$$SHIMS:$$PATH" \
	CC_aarch64_linux_android="$$SHIMS/aarch64-linux-android-clang" \
	AR_aarch64_linux_android="$$SHIMS/aarch64-linux-android-ar" \
	RUSTFLAGS="-C linker=$$SHIMS/aarch64-linux-android-clang" \
	$(CARGO) build --release -p vault-ffi --target aarch64-linux-android && \
	mkdir -p platforms/android/app/src/main/jniLibs/arm64-v8a && \
	cp target/aarch64-linux-android/release/libvault_ffi.so platforms/android/app/src/main/jniLibs/arm64-v8a/

android-app: android-ffi-lib ## Build the native Android debug APK (Compose + JNI; JDK 17 + Android SDK)
	@if [ -f "$(HOME)/Android/env.sh" ]; then . "$(HOME)/Android/env.sh"; export JAVA_HOME ANDROID_HOME ANDROID_SDK_ROOT; fi; \
	cd platforms/android && ./gradlew :app:assembleDebug --console=plain

windows-app: build-ffi ## Build the native Windows app (WinUI 3) — Windows hosts only
	Copy-Item target\release\vault_ffi.dll platforms\windows\vault_ffi.dll -Force
	dotnet build platforms\windows\Md.Windows.csproj -c Release -r win-x64

apple-app: ## Build iOS + macOS apps via XcodeGen — macOS hosts with Xcode only
	@if [ "$$(uname)" != "Darwin" ]; then echo "apple-app: needs a macOS host with Xcode (see platforms/ios/README.md)" >&2; exit 1; fi; \
	./scripts/build-apple-libs.sh; \
	cd platforms/ios && xcodegen generate && xcodebuild -project Md.xcodeproj -scheme Md -destination 'generic/platform=iOS Simulator' build CODE_SIGNING_ALLOWED=NO; \
	cd ../macos && xcodegen generate && xcodebuild -project MdMac.xcodeproj -scheme MdMac build CODE_SIGNING_ALLOWED=NO

gen-tokens: ## Regenerate native design tokens from packages/design-tokens/tokens.json
	node scripts/gen-tokens.mjs

gen-bindings: ## Regenerate UniFFI Kotlin/Swift bindings into packages/ffi-bindings/
	./scripts/gen-bindings.sh

release-local: ## Assemble local release artifacts (web + linux + ffi + android) into dist-release/
	./scripts/release-local.sh

check: lint format-check typecheck test build build-landing bundle-check ## Full verification suite (mirrors CI)

clean: ## Remove build artifacts
	$(CARGO) clean
	rm -rf legacy/tauri-app/dist platforms/web/dist-web platforms/landing/dist dist-release; $(CARGO) clean --manifest-path platforms/linux/Cargo.toml 2>/dev/null || true
