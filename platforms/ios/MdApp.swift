import SwiftUI
import VaultFfiClient

/// Phase 3 slice shell for the native iOS app (docs/NATIVE_PLAN.md).
/// Builds via `platforms/ios/project.yml` (XcodeGen) on macOS hosts/CI only.
/// Engine access goes through the shared VaultFfiClient package
/// (packages/ffi-bindings/apple) — always off the main actor, since FFI
/// calls block on disk/Git/SQLite.
@main
struct MdApp: App {
    var body: some Scene {
        WindowGroup {
            VaultHomePlaceholder()
        }
    }
}

private struct VaultHomePlaceholder: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("md — iOS (native scaffold)")
                .font(.title2)
            Text("Engine vault-ffi \(VaultFfiClient.version) — workspace lands per docs/NATIVE_PLAN.md parity checklist.")
                .font(.body)
        }
        .padding()
    }
}
