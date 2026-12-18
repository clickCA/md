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


BENCH_DIR   ?= /tmp/quire-bench
BENCH_NOTES ?= 2000
BENCH_WORDS ?= 120

ANDROID_AVD    ?= mdtest35
ANDROID_SERIAL ?= emulator-5554

# Matches the Expo iOS deployment target (apps/mobile/ios Podfile default).
IOS_DEPLOYMENT_TARGET ?= 16.4

.PHONY: help setup dev dev-landing dev-web desktop desktop-build lint lint-js lint-rust android-emulator android-emulator-stop mobile-ffi mobile-ffi-ios mobile-app mobile-app-release mobile-run mobile-dev mobile-e2e mobile-e2e-run generate generate-check release-local stale-refs-check \
        format format-js format-rust format-check format-check-js format-check-rust \
        typecheck test test-js test-rust test-ffi test-web test-mobile test-property soak build build-js build-landing build-web build-rust \
        bundle-check supply-chain deploy-web web-smoke android-log bench bench-check check clean

help: ## Show available targets
	@grep -E '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

setup: ## Install dependencies (pnpm + cargo fetch)
	$(PNPM) install
	$(CARGO) fetch --locked

dev: ## Run the web app dev server (shared React UI + browser backend; alias of dev-web, http://localhost:1421)
	$(PNPM) --filter md-web dev

dev-landing: ## Run the landing page dev server
	$(PNPM) --filter md-landing dev

dev-web: ## Run the browser (web/PWA) build of the app (http://localhost:1421)
	$(PNPM) --filter md-web dev

desktop: ## Run the Tauri desktop app in dev (same React UI, native Rust shell; http://localhost:1420)
	$(PNPM) --filter md-desktop exec tauri dev

desktop-build: ## Build the Tauri desktop bundle for this OS (signed only when TAURI_SIGNING_PRIVATE_KEY is set)
	@if [ -n "$${TAURI_SIGNING_PRIVATE_KEY:-}$${TAURI_PRIVATE_KEY:-}" ]; then \
	  $(PNPM) --filter md-desktop exec tauri build; \
	else \
	  echo "desktop-build: no updater signing key set — unsigned bundles (--no-sign)"; \
	  $(PNPM) --filter md-desktop exec tauri build --no-sign; \
	fi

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

test: test-js test-rust test-mobile ## Run all tests (Vitest + cargo + jest-expo smoke)

test-js: ## Vitest, single run (UI browser suite + web backend suite)
	$(PNPM) test

test-web: ## Browser-vault backend tests for the web build (Vitest, node)
	$(PNPM) --filter md-web test:web

test-mobile: ## jest-expo smoke + ipc tests; plus the JVM glue test when the local Android toolchain is present
	$(PNPM) --filter md-mobile test
	@if [ -f "$(HOME)/Android/env.sh" ]; then . "$(HOME)/Android/env.sh"; export JAVA_HOME ANDROID_HOME ANDROID_SDK_ROOT; \
	  if [ -n "$${JAVA_HOME:-}" ] && [ -n "$${ANDROID_HOME:-}" ]; then \
	    $(CARGO) build -q -p vault-ffi && \
	    $(PNPM) --filter md-mobile exec expo prebuild --platform android --no-install && \
	    cd apps/mobile/android && ./gradlew :vault-ffi:testDebugUnitTest -PvaultFfiJnaPath="$${CARGO_TARGET_DIR:-$(CURDIR)/target}/debug" --console=plain; \
	  else \
	    echo "test-mobile: skipping JVM glue test (~/Android/env.sh present but JAVA_HOME/ANDROID_HOME unset)"; \
	  fi; \
	else \
	  echo "test-mobile: no ~/Android/env.sh — skipping JVM glue test (the jest run above still covers the JS adapter)"; \
	fi

test-rust: ## cargo test over the workspace
	$(CARGO) test --workspace

test-ffi: ## cargo test for the Android FFI facade (core/vault-ffi)
	$(CARGO) test -p vault-ffi

build: build-js build-rust build-web ## Build everything

build-js: ## Frontend production build
	$(PNPM) build

build-landing: ## Build the landing page (static site in apps/landing/dist)
	$(PNPM) build:landing

build-web: ## Web/PWA bundle (apps/web/dist-web) for the Worker deployment
	$(PNPM) --filter md-web build

deploy-web: ## Deploy the web build to Cloudflare Workers (needs wrangler login)
	$(PNPM) --filter md-web deploy:web

web-smoke: build-web ## Boot the built web app in Chromium and create a vault end to end
	$(PNPM) --filter md-web exec node e2e/web-smoke.mjs

build-rust: ## Compile the Rust workspace
	$(CARGO) build --workspace

bundle-check: ## Enforce the frontend bundle budget (run after make build-js)
	$(PNPM) --filter md-web size

supply-chain: ## Rust supply-chain policy (cargo-deny: advisories, licenses, bans, sources) — needs cargo-deny
	$(CARGO) deny check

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

bench-check: ## Nightly perf gate: every bench phase must stay within tools/bench/budget.txt
	$(MAKE) bench | tee $(BENCH_DIR).txt
	@awk 'BEGIN { while ((getline l < "tools/bench/budget.txt") > 0) { sub(/#.*/, "", l); if (l !~ /[^ ]/) continue; split(l, p, "="); budget[p[1]] = p[2] + 0 } } /^BENCH / { split($$2, kv, "="); k = kv[1]; ms = kv[2] + 0; if (!(k in budget)) { printf "missing budget for %s (%d ms)\n", k, ms; bad = 1 } else if (ms > budget[k]) { printf "REGRESSION %s: %d ms > %d ms budget\n", k, ms, budget[k]; bad = 1 } else printf "ok  %-14s %5d ms  (budget %d ms)\n", k, ms, budget[k] } END { if (bad) { print "bench gate failed"; exit 1 } }' $(BENCH_DIR).txt

android-log: ## Follow the app's logcat output for a connected device
	$(HOME)/Android/Sdk/platform-tools/adb logcat --pid=$$($(HOME)/Android/Sdk/platform-tools/adb shell pidof -s com.clickca.md)

# Apps (docs/adr/2026-12-15-expo-mobile-tauri-desktop.md):
# apps/desktop = Tauri shell + React UI (+ web PWA mode); apps/mobile = Expo (React Native)
# over the vault-ffi module.

android-emulator: ## Boot the Android emulator AVD (ANDROID_AVD=mdtest35, ANDROID_SERIAL=emulator-5554; see docs/RUNNING.md §5)
	@if [ -f "$(HOME)/Android/env.sh" ]; then . "$(HOME)/Android/env.sh"; export ANDROID_HOME ANDROID_SDK_ROOT; fi; \
	EMU="$${ANDROID_HOME:-$(HOME)/Android/Sdk}/emulator/emulator"; \
	ADB="$${ANDROID_HOME:-$(HOME)/Android/Sdk}/platform-tools/adb"; \
	[ -x "$$EMU" ] || { echo "android-emulator: emulator not found at $$EMU — install it with sdkmanager (see docs/RUNNING.md §5)" >&2; exit 1; }; \
	SERIAL="$(ANDROID_SERIAL)"; \
	PORT="$${SERIAL##*-}"; \
	case "$$PORT" in ''|*[!0-9]*) echo "android-emulator: ANDROID_SERIAL must look like emulator-<port> (got '$(ANDROID_SERIAL)')" >&2; exit 1;; esac; \
	if "$$ADB" devices | grep -q "^$$SERIAL[[:space:]][[:space:]]*device"; then \
	  echo "android-emulator: $$SERIAL already booted — skipping (stop it with 'make android-emulator-stop')"; exit 0; \
	fi; \
	"$$EMU" -list-avds | grep -qx "$(ANDROID_AVD)" || { echo "android-emulator: AVD '$(ANDROID_AVD)' not found — available: $$("$$EMU" -list-avds | tr '\n' ' ') (create one per docs/RUNNING.md §5)" >&2; exit 1; }; \
	echo "android-emulator: booting $(ANDROID_AVD) as $$SERIAL (log: /tmp/md-emulator.log)"; \
	nohup "$$EMU" -avd "$(ANDROID_AVD)" -port "$$PORT" >/tmp/md-emulator.log 2>&1 & \
	for i in $$(seq 1 90); do \
	  BOOTED=$$("$$ADB" -s "$$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true); \
	  if [ "$$BOOTED" = "1" ]; then echo "android-emulator: $$SERIAL booted — run 'make mobile-run'"; exit 0; fi; \
	  sleep 2; \
	done; \
	echo "android-emulator: $$SERIAL did not finish booting in 180s — see /tmp/md-emulator.log" >&2; exit 1

android-emulator-stop: ## Stop the Android emulator gracefully (ANDROID_SERIAL=emulator-5554, or =all for every emulator)
	@if [ -f "$(HOME)/Android/env.sh" ]; then . "$(HOME)/Android/env.sh"; export ANDROID_HOME ANDROID_SDK_ROOT; fi; \
	ADB="$${ANDROID_HOME:-$(HOME)/Android/Sdk}/platform-tools/adb"; \
	if [ "$(ANDROID_SERIAL)" = "all" ]; then \
	  SERIALS=$$("$$ADB" devices | awk '$$1 ~ /^emulator-/ && $$2=="device" {print $$1}'); \
	else \
	  SERIALS="$(ANDROID_SERIAL)"; \
	fi; \
	[ -n "$$SERIALS" ] || { echo "android-emulator-stop: no emulator running"; exit 0; }; \
	for S in $$SERIALS; do \
	  "$$ADB" devices | grep -q "^$$S[[:space:]]" || { echo "android-emulator-stop: $$S is not running — nothing to stop"; exit 0; }; \
	  echo "android-emulator-stop: stopping $$S (adb emu kill)"; \
	  "$$ADB" -s "$$S" emu kill || true; \
	done; \
	for i in $$(seq 1 30); do \
	  RUNNING=0; \
	  for S in $$SERIALS; do "$$ADB" devices | grep -q "^$$S[[:space:]]" && RUNNING=1; done; \
	  if [ "$$RUNNING" = "0" ]; then echo "android-emulator-stop: stopped"; exit 0; fi; \
	  sleep 1; \
	done; \
	echo "android-emulator-stop: still shutting down — check '$$ADB devices'" >&2; exit 1

# mobile-ffi uses the NDK shim technique generalized
# over both ABIs the Expo app ships: arm64-v8a (devices) and x86_64 (the
# Linux emulator, so dev builds need no arm64 translation). The .so
# files land in the vault-ffi module's staging folder, which the
# withVaultFfi config plugin copies into the app's jniLibs at prebuild.
mobile-ffi: ## Cross-build libvault_ffi.so (arm64 + x86_64) into the vault-ffi module staging folder — needs Android SDK/NDK
	@if [ -f "$(HOME)/Android/env.sh" ]; then . "$(HOME)/Android/env.sh"; fi; \
	[ -n "$${NDK_HOME:-}" ] || { echo "mobile-ffi: set NDK_HOME (or create ~/Android/env.sh)" >&2; exit 1; }; \
	TC="$$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin" && \
	SHIMS="$$HOME/.cache/md/android-shims" && mkdir -p "$$SHIMS" && \
	for spec in "aarch64-linux-android arm64-v8a" "x86_64-linux-android x86_64"; do \
	  set -- $$spec; triple="$$1"; abi="$$2"; suffix=$$(printf '%s' "$$triple" | tr '-' '_'); \
	  for tool in clang clang++; do \
	    printf '#!/bin/sh\nexec %s/%s21-%s "$$@"\n' "$$TC" "$$triple" "$$tool" > "$$SHIMS/$$triple-$$tool"; \
	    chmod +x "$$SHIMS/$$triple-$$tool"; \
	  done && \
	  for tool in ar ranlib nm strip objcopy as ld; do ln -sf "$$TC/llvm-$$tool" "$$SHIMS/$$triple-$$tool"; done && \
	  env "PATH=$$SHIMS:$$PATH" "CC_$$suffix=$$SHIMS/$$triple-clang" "AR_$$suffix=$$SHIMS/$$triple-ar" "RUSTFLAGS=-C linker=$$SHIMS/$$triple-clang" \
	    $(CARGO) build --release -p vault-ffi --target "$$triple" && \
	  mkdir -p "apps/mobile/modules/vault-ffi/nativeLibs/$$abi" && \
	  cp "$${CARGO_TARGET_DIR:-target}/$$triple/release/libvault_ffi.so" "apps/mobile/modules/vault-ffi/nativeLibs/$$abi/" || exit 1; \
	done && \
	echo "mobile-ffi: staged libvault_ffi.so (arm64-v8a, x86_64) into apps/mobile/modules/vault-ffi/nativeLibs/"

# iOS only consumes vault-ffi's staticlib; the crate also builds a cdylib for
# Android/JNA, and that throwaway dylib link has symbols iOS resolves from the
# app's compiler-rt at final link time (dynamic_lookup keeps the link honest
# about that). The .a itself is never linked here.
mobile-ffi-ios: ## Build the iOS vault-ffi xcframework (device + arm64 simulator) into the module staging folder — macOS + Xcode only
	@[ "$$(uname -s)" = "Darwin" ] || { echo "mobile-ffi-ios: needs macOS with Xcode (iOS SDK + xcodebuild -create-xcframework); GitHub macOS runners are the only Mac for this repo" >&2; exit 1; }
	@command -v xcodebuild >/dev/null 2>&1 || { echo "mobile-ffi-ios: xcodebuild not found — install Xcode" >&2; exit 1; }
	IPHONEOS_DEPLOYMENT_TARGET=$(IOS_DEPLOYMENT_TARGET) \
	  RUSTFLAGS="$${RUSTFLAGS:-} -C link-arg=-Wl,-undefined,dynamic_lookup" \
	  $(CARGO) build --release -p vault-ffi --target aarch64-apple-ios
	IPHONEOS_DEPLOYMENT_TARGET=$(IOS_DEPLOYMENT_TARGET) \
	  RUSTFLAGS="$${RUSTFLAGS:-} -C link-arg=-Wl,-undefined,dynamic_lookup" \
	  $(CARGO) build --release -p vault-ffi --target aarch64-apple-ios-sim
	rm -rf apps/mobile/modules/vault-ffi/ios/nativeFrameworks/VaultFfi.xcframework
	mkdir -p apps/mobile/modules/vault-ffi/ios/nativeFrameworks
	xcodebuild -create-xcframework \
	  -library $${CARGO_TARGET_DIR:-target}/aarch64-apple-ios/release/libvault_ffi.a \
	  -library $${CARGO_TARGET_DIR:-target}/aarch64-apple-ios-sim/release/libvault_ffi.a \
	  -output apps/mobile/modules/vault-ffi/ios/nativeFrameworks/VaultFfi.xcframework
	rm -rf apps/mobile/modules/vault-ffi/ios/generated-swift
	mkdir -p apps/mobile/modules/vault-ffi/ios/generated-swift
	cp apps/mobile/generated/swift-bindings/*.swift apps/mobile/modules/vault-ffi/ios/generated-swift/
	@echo "mobile-ffi-ios: staged VaultFfi.xcframework and the Swift bindings in apps/mobile/modules/vault-ffi/ios/"

mobile-app: mobile-ffi ## Build the Expo-flavoured debug APK (engine .so + prebuild + Gradle; JDK 17 + Android SDK)
	@if [ -f "$(HOME)/Android/env.sh" ]; then . "$(HOME)/Android/env.sh"; export JAVA_HOME ANDROID_HOME ANDROID_SDK_ROOT; fi; \
	$(PNPM) --filter md-mobile exec expo prebuild --platform android --no-install && \
	cd apps/mobile/android && ./gradlew :app:assembleDebug --console=plain

# Minified (R8), arm64-only release APK. Signs with the CI keystore when
# ANDROID_KEYSTORE_FILE + the password/alias env vars are set (release.yml),
# otherwise the template's debug-keystore signing keeps it installable.
# --no-clean: SDK 58 prebuild defaults to wiping the native project, which
# would delete the debug APK built just before it in the same CI job.
mobile-app-release: mobile-ffi ## Build the Expo-flavoured release APK, arm64 only (engine .so + prebuild + Gradle; JDK 17 + Android SDK)
	@if [ -f "$(HOME)/Android/env.sh" ]; then . "$(HOME)/Android/env.sh"; export JAVA_HOME ANDROID_HOME ANDROID_SDK_ROOT; fi; \
	$(PNPM) --filter md-mobile exec expo prebuild --platform android --no-install --no-clean && \
	cd apps/mobile/android && ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a -PmdAndroidAbis=arm64-v8a --console=plain

mobile-run: mobile-app ## Build + install + launch the Expo app on a connected device/emulator
	@if [ -f "$(HOME)/Android/env.sh" ]; then . "$(HOME)/Android/env.sh"; export ANDROID_HOME ANDROID_SDK_ROOT; fi; \
	ADB="$${ANDROID_HOME:-$(HOME)/Android/Sdk}/platform-tools/adb"; \
	SERIAL=$$("$$ADB" devices | awk '$$2=="device" {print $$1; exit}'); \
	[ -n "$$SERIAL" ] || { echo "mobile-run: no device/emulator connected — run 'make android-emulator' (or attach a device), then retry" >&2; exit 1; }; \
	"$$ADB" -s "$$SERIAL" install -r -d -g apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk && \
	"$$ADB" -s "$$SERIAL" shell am start -n com.clickca.md/.MainActivity && \
	echo "mobile-run: launched on $$SERIAL — serve JS with: make mobile-dev"

mobile-dev: ## Start the Expo dev server for the dev client (Metro, --dev-client)
	$(PNPM) --filter md-mobile exec expo start --dev-client

# Dev-client debug APKs reach the shell only via a Metro server, so this
# target owns build+install+reverse+Metro+Maestro and tears down on exit.
mobile-e2e: mobile-app mobile-e2e-run ## Build the debug APK, install it on a booted emulator/device, and run the Maestro flows (apps/mobile/e2e/) against a Metro server this target starts

mobile-e2e-run: ## Install the already-built debug APK and run the Maestro flows (apps/mobile/e2e/) against a Metro server this target starts
	@if [ -f "$(HOME)/Android/env.sh" ]; then . "$(HOME)/Android/env.sh"; export JAVA_HOME ANDROID_HOME ANDROID_SDK_ROOT PATH; fi; \
	ADB="$${ANDROID_HOME:-$(HOME)/Android/Sdk}/platform-tools/adb"; \
	[ -x "$$ADB" ] || { echo "mobile-e2e: adb not found at $$ADB — set ANDROID_HOME or create ~/Android/env.sh (see docs/RUNNING.md) " >&2; exit 1; }; \
	if "$$ADB" devices | grep -q "^$(ANDROID_SERIAL)[[:space:]][[:space:]]*device"; then SERIAL="$(ANDROID_SERIAL)"; \
	else SERIAL=$$("$$ADB" devices | awk '$$2=="device" {print $$1; exit}'); fi; \
	[ -n "$$SERIAL" ] || { echo "mobile-e2e: no device/emulator connected — run 'make android-emulator' (or attach a device), then retry" >&2; exit 1; }; \
	if command -v maestro >/dev/null 2>&1; then MAESTRO=maestro; \
	elif [ -x "$$HOME/.maestro/bin/maestro" ]; then MAESTRO="$$HOME/.maestro/bin/maestro"; \
	else echo "mobile-e2e: installing Maestro (get.maestro.mobile.dev)"; curl -fsSL https://get.maestro.mobile.dev | bash >/dev/null; MAESTRO="$$HOME/.maestro/bin/maestro"; fi; \
	[ -n "$$MAESTRO" ] && "$$MAESTRO" --version >/dev/null 2>&1 || { echo "mobile-e2e: Maestro CLI unavailable after install attempt" >&2; exit 1; }; \
	echo "mobile-e2e: installing debug APK on $$SERIAL"; \
	"$$ADB" -s "$$SERIAL" install -r -d -g apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk; \
	"$$ADB" -s "$$SERIAL" reverse tcp:8081 tcp:8081; \
	METRO_LOG=/tmp/md-metro-e2e.log; \
	trap 'kill -TERM -$$METRO_PID 2>/dev/null || true; "$$ADB" -s "$$SERIAL" reverse --remove tcp:8081 >/dev/null 2>&1 || true' EXIT; \
	echo "mobile-e2e: starting Metro on :8081 (log: $$METRO_LOG)"; \
	CI=1 setsid $(PNPM) --filter md-mobile exec expo start --dev-client --port 8081 >"$$METRO_LOG" 2>&1 & METRO_PID=$$!; \
	for i in $$(seq 1 90); do \
	  kill -0 $$METRO_PID 2>/dev/null || { echo "mobile-e2e: Metro exited early — see $$METRO_LOG" >&2; cat "$$METRO_LOG" >&2; exit 1; }; \
	  if curl -fs http://127.0.0.1:8081/ >/dev/null 2>&1; then break; fi; \
	  if [ "$$i" = "90" ]; then echo "mobile-e2e: Metro did not come up in 180s — see $$METRO_LOG" >&2; exit 1; fi; \
	  sleep 2; \
	done; \
	echo "mobile-e2e: warming the JS bundle transform so the cold-start budget measures app launch, not first transform"; \
	curl -fs -H "expo-platform: android" -H "accept: application/expo+json,application/json" "http://127.0.0.1:8081/?platform=android" -o /tmp/md-e2e-manifest.json || { echo "mobile-e2e: Metro manifest fetch failed — see /tmp/md-metro-e2e.log" >&2; exit 1; }; \
	BUNDLE_URL=$$(sed -n 's/.*"launchAsset"[^}]*"url":"\([^"]*\)".*/\1/p' /tmp/md-e2e-manifest.json | head -n 1); \
	case "$$BUNDLE_URL" in \
	  http://*|https://*) WARM_URL="$$BUNDLE_URL" ;; \
	  /*) WARM_URL="http://127.0.0.1:8081$$BUNDLE_URL" ;; \
	  *) echo "mobile-e2e: no launchAsset url in Metro manifest (/tmp/md-e2e-manifest.json)" >&2; exit 1 ;; \
	esac; \
	curl -fs "$$WARM_URL" -o /dev/null || { echo "mobile-e2e: bundle warm-up request failed for $$WARM_URL" >&2; exit 1; }; \
	echo "mobile-e2e: running Maestro flows on $$SERIAL (artifacts: ~/.maestro/tests)"; \
	"$$MAESTRO" test apps/mobile/e2e && echo "mobile-e2e: all flows passed on $$SERIAL"

generate: ## Regenerate design tokens and UniFFI Kotlin + Swift bindings
	$(CARGO) run -q -p md-codegen tokens
	$(CARGO) build -q -p vault-ffi
	$(CARGO) run -q -p vault-ffi --bin uniffi-bindgen -- generate \
	  --library $${CARGO_TARGET_DIR:-target}/debug/libvault_ffi.so --language kotlin \
	  --out-dir apps/mobile/generated/kotlin-bindings
	$(CARGO) run -q -p vault-ffi --bin uniffi-bindgen -- generate --no-format \
	  --library $${CARGO_TARGET_DIR:-target}/debug/libvault_ffi.so --language swift \
	  --out-dir apps/mobile/generated/swift-bindings

generate-check: ## Fail when generated outputs drift from their sources
	$(MAKE) generate
	@drift="$$(git status --porcelain -- apps/mobile/generated packages/ui/src/tokens.generated.css apps/mobile/src/theme/tokens.generated.ts)"; \
	if [ -n "$$drift" ]; then echo "generated outputs drift:"; echo "$$drift"; exit 1; fi; \
	echo "generated outputs in sync"

release-local: ## Assemble local release artifacts (desktop + web + mobile) into dist-release/
	./tools/release-local.sh

# References to things that no longer exist. Bare "compose" is not gated: live
# code legitimately has compose_prompt and EditorComposer. docs/adr keeps the
# history on purpose; lockfiles carry transitive package names.
STALE_REF_PATTERN := apps/android|Tokens\.kt|(^|[^/[:alnum:]_-])contracts/(tokens\.json|commands|README\.md)|(^|[^/[:alnum:]_-])bench/(budget\.txt|README\.md)|\bandroid-(app|run|ffi-lib)\b|\bbuild-ffi\b|androidx\.compose|@Composable|[Cc]ompose shell|\b(ffi_version|vault_is_vault|vault_clone_url|ffiVersion|vaultIsVault|vaultCloneUrl)\b

stale-refs-check: ## Fail on references to removed paths, make targets and FFI exports (docs/adr is exempt)
	@hits="$$(git grep -n -I -E '$(STALE_REF_PATTERN)' -- . ':!docs/adr' ':!pnpm-lock.yaml' ':!Cargo.lock' || true)"; \
	hits="$$(printf '%s\n' "$$hits" | grep -v -E '^Makefile:[0-9]+:STALE_REF_PATTERN :=' || true)"; \
	if [ -n "$$hits" ]; then echo "$$hits"; echo "stale-refs-check: the references above point at removed things (fix them, or record the history in docs/adr)"; exit 1; fi; \
	echo "stale-refs-check: no stale references"

check: stale-refs-check lint format-check typecheck test build build-landing bundle-check ## Full verification suite (mirrors CI)

clean: ## Remove build artifacts
	$(CARGO) clean
	rm -rf apps/web/dist-web apps/desktop/dist apps/landing/dist dist-release apps/mobile/android apps/mobile/ios apps/mobile/.expo apps/mobile/dist
