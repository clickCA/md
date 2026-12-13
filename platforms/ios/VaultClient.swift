import Foundation

/// Sandbox root for the managed vault (mobile rule — no raw-path picker).
/// The shared AppleUI workspace owns the session created under this root.
enum VaultClient {
    static func sandboxedRoot(vaultName: String = "default") -> String {
        let base = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        return base
            .appendingPathComponent("vaults/\(vaultName)", isDirectory: true)
            .path
    }
}
