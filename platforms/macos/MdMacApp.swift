import SwiftUI
import VaultFfiClient

/// Phase 3 slice shell for the native macOS app (docs/NATIVE_PLAN.md).
/// Shares the VaultFfiClient package with platforms/ios verbatim; this target
/// adds only multiwindow chrome, commands/menus, and shortcuts. Builds
/// via `platforms/macos/project.yml` (XcodeGen) on macOS hosts/CI only.
@main
struct MdMacApp: App {
    var body: some Scene {
        WindowGroup {
            WindowPlaceholder()
        }
        .windowResizability(.contentMinSize)
    }
}

private struct WindowPlaceholder: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("md — macOS (native scaffold)")
                .font(.title2)
            Text("Engine vault-ffi \(VaultFfiClient.version) — workspace lands per docs/NATIVE_PLAN.md parity checklist.")
                .font(.body)
        }
        .padding()
        .frame(minWidth: 720, minHeight: 460)
    }
}
