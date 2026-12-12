import Foundation
import VaultFfiClient

/// App-level handle: the sandboxed vault lives in the app container's
/// Documents directory (mobile rule — no raw-path folder picker, same as
/// Android). The session type itself is the UniFFI-generated
/// `VaultSession` from the shared VaultFfiClient package.
enum VaultClient {
    static func sandboxed(vaultName: String = "default") throws -> VaultSession {
        let base = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let root = base.appendingPathComponent("vaults/\(vaultName)", isDirectory: true)
        return try VaultSession.create(root: root.path, remoteUrl: nil)
    }
}
