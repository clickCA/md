import Foundation
import VaultFfiClient

/// App-level handle: the sandboxed vault lives in the app container's
/// Documents directory (mobile rule — no raw-path folder picker, same as
/// Android). The client itself is the shared package type.
enum VaultClient {
    static func sandboxed(vaultName: String = "default") -> VaultFfiClient {
        let base = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let root = base.appendingPathComponent("vaults/\(vaultName)", isDirectory: true)
        return VaultFfiClient(root: root.path)
    }
}
