import AppleUI
import Foundation
import SwiftUI

/// Native macOS app (Phase E): multiwindow chrome + shared AppleUI workspace
/// (same package as iOS). Vault root under Application Support.
@main
struct MdMacApp: App {
    var body: some Scene {
        WindowGroup {
            VaultWorkspaceView(root: Self.vaultRoot)
        }
        .windowResizability(.contentMinSize)
    }

    private static var vaultRoot: String {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("md/default", isDirectory: true).path
    }
}
