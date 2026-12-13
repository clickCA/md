import AppleUI
import SwiftUI

/// Native iOS app (Phase E): OS chrome only — the shared AppleUI workspace
/// (packages/apple-ui) owns the session, editor, and sync UI. Sandbox root
/// from VaultClient.sandboxedRoot().
@main
struct MdApp: App {
    var body: some Scene {
        WindowGroup {
            VaultWorkspaceView(root: VaultClient.sandboxedRoot())
        }
    }
}
