import ExpoModulesCore

/**
 Engine error as the JS adapter sees it: the `docs/api.md` code
 vocabulary plus the engine's detail message. The Expo module turns
 this into a promise rejection; `apps/mobile/src/lib/ipc.ts` then
 rethrows it as a plain `{ code, message }` payload, matching the
 Tauri and web adapters. Arguments are never carried here — call
 args may hold credentials and must never be logged.
 */
final class EngineException: Exception, @unchecked Sendable {
  init(code: String, message: String) {
    super.init(name: "EngineException", description: message, code: code)
  }
}

/**
 Pure glue between the UniFFI bindings and the Expo module: error
 mapping, the stateless invoke call, and the session-event poll
 filter. Mirrors the Kotlin `VaultFfiGlue` in the android/ source set.
 */
enum VaultFfiGlue {

  /// Map a UniFFI error to its `docs/api.md` code + detail message.
  static func engineError(_ error: VaultClientError) -> EngineException {
    switch error {
    case .Auth(let detail):
      return EngineException(code: "auth", message: detail)
    case .Vault(let detail):
      return EngineException(code: "vault", message: detail)
    case .PathEscape(let detail):
      return EngineException(code: "path-escape", message: detail)
    case .InvalidInput(let detail):
      return EngineException(code: "invalid-input", message: detail)
    case .Io(let detail):
      return EngineException(code: "io", message: detail)
    case .Internal(let detail):
      return EngineException(code: "internal", message: detail)
    case .Stale(let detail):
      return EngineException(code: "stale", message: detail)
    }
  }

  /// Stateless JSON dispatch through the generated bindings.
  static func statelessInvoke(command: String, argsJson: String) throws -> String {
    do {
      return try vaultInvoke(command: command, argsJson: argsJson)
    } catch let error as VaultClientError {
      throw engineError(error)
    }
  }

  /**
   Whether a drained session-event batch is worth emitting to JS:
   `pollEventsJson` yields `"[]"` when nothing is queued, and that
   steady-state heartbeat must not spam the JS thread every poll.
   */
  static func shouldEmit(eventsJson: String) -> Bool {
    let trimmed = eventsJson.trimmingCharacters(in: .whitespacesAndNewlines)
    return !trimmed.isEmpty && trimmed != "[]"
  }
}
