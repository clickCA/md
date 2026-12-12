import CVaultFfi
import Foundation

/// Swift client over the vault_ffi C ABI (core/vault-ffi), shared by
/// platforms/ios and platforms/macos. One JSON channel, identical to the Linux/
/// Windows/Android slices: `{"op": ..., "root": ...}` in,
/// `{"ok": true, "result": ...}` or a typed `VaultFfiError` (docs/api.md
/// codes) out.
///
/// Every call blocks in Rust (disk/Git/SQLite), so each hops to a detached
/// task — never call the C functions on the main actor.
public struct VaultFfiError: Error, Sendable {
    public var code: String { rawCode }
    public var message: String
    private var rawCode: String
    public init(code: String, message: String) {
        self.rawCode = code
        self.message = message
    }
}

public actor VaultFfiClient {
    public let root: String

    public init(root: String) {
        self.root = root
    }

    public static var version: String {
        String(cString: vault_ffi_version())
    }

    private func callRaw(_ request: [String: Any]) async throws -> Any {
        let data = try JSONSerialization.data(withJSONObject: request)
        let json = String(decoding: data, as: UTF8.self)
        return try await Task.detached(priority: .userInitiated) {
            let cRequest = strdup(json)!
            defer { free(cRequest) }
            guard let raw = vault_ffi_call(cRequest) else {
                throw VaultFfiError(code: "internal", message: "engine returned null")
            }
            defer { vault_ffi_free_string(raw) }
            let text = String(cString: raw)
            let object = try JSONSerialization.jsonObject(with: Data(text.utf8))
            guard let dict = object as? [String: Any],
                  let ok = dict["ok"] as? Bool else {
                throw VaultFfiError(code: "internal", message: "malformed engine response")
            }
            // Fail closed on protocol drift — never guess at a new shape.
            guard (dict["protocol"] as? Int) == 1 else {
                throw VaultFfiError(code: "internal", message: "engine protocol mismatch, expected 1")
            }
            if !ok {
                let error = dict["error"] as? [String: Any]
                throw VaultFfiError(
                    code: error?["code"] as? String ?? "internal",
                    message: error?["message"] as? String ?? "engine error"
                )
            }
            guard let result = dict["result"] else {
                throw VaultFfiError(code: "internal", message: "ok response without result")
            }
            return result
        }.value
    }

    public func noteList() async throws -> [String] {
        let result = try await callRaw(["op": "note_list", "root": root])
        guard let list = result as? [String] else {
            throw VaultFfiError(code: "internal", message: "note_list result is not a string array")
        }
        return list
    }

    public func noteRead(path: String) async throws -> String {
        let result = try await callRaw(["op": "note_read", "root": root, "path": path])
        guard let text = result as? String else {
            throw VaultFfiError(code: "internal", message: "note_read result is not a string")
        }
        return text
    }

    /// Guarded write: `base` is the content last seen; a mismatch throws
    /// code `stale` (REL-7), never a silent overwrite.
    public func noteWrite(path: String, content: String, base: String?) async throws {
        var request: [String: Any] = ["op": "note_write", "root": root, "path": path, "content": content]
        if let base { request["base"] = base }
        _ = try await callRaw(request)
    }

    public func vaultSync() async throws -> String {
        let result = try await callRaw(["op": "vault_sync", "root": root]) as? [String: Any]
        guard let action = result?["action"] as? String, !action.isEmpty else {
            throw VaultFfiError(code: "internal", message: "vault_sync result missing action")
        }
        return action
    }
}
