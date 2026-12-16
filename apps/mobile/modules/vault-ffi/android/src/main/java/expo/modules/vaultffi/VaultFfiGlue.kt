package expo.modules.vaultffi

import uniffi.vault_client.VaultClientException
import uniffi.vault_ffi.vaultInvoke

/**
 * Engine error as the JS adapter sees it: the `docs/api.md` code
 * vocabulary plus the engine's detail message. The Expo module turns
 * this into a promise rejection; `apps/mobile/src/lib/ipc.ts` then
 * rethrows it as a plain `{ code, message }` payload, matching the
 * Tauri and web adapters. Arguments are never carried here — call
 * args may hold credentials and must never be logged.
 */
class EngineException(val code: String, message: String) : Exception(message)

/**
 * Pure glue between the UniFFI bindings and the Expo module: error
 * mapping, the stateless invoke call, and the session-event poll
 * filter. Kept free of Android/Expo imports so it runs in a plain JVM
 * unit test against the host `libvault_ffi.so` (`make test-mobile`
 * points `jna.library.path` at the `cargo build -p vault-ffi` output).
 */
object VaultFfiGlue {

  /** Map a UniFFI error to its `docs/api.md` code + detail message. */
  fun engineError(error: VaultClientException): EngineException {
    val (code, detail) = when (error) {
      is VaultClientException.Auth -> "auth" to error.detail
      is VaultClientException.Vault -> "vault" to error.detail
      is VaultClientException.PathEscape -> "path-escape" to error.detail
      is VaultClientException.InvalidInput -> "invalid-input" to error.detail
      is VaultClientException.Io -> "io" to error.detail
      is VaultClientException.Internal -> "internal" to error.detail
      is VaultClientException.Stale -> "stale" to error.detail
    }
    return EngineException(code, detail)
  }

  /** Stateless JSON dispatch through the generated bindings. */
  fun statelessInvoke(command: String, argsJson: String): String {
    return try {
      vaultInvoke(command, argsJson)
    } catch (error: VaultClientException) {
      throw engineError(error)
    }
  }

  /**
   * Whether a drained session-event batch is worth emitting to JS:
   * `pollEventsJson` yields `"[]"` when nothing is queued, and that
   * steady-state heartbeat must not spam the JS thread every poll.
   */
  fun shouldEmit(eventsJson: String): Boolean {
    val trimmed = eventsJson.trim()
    return trimmed.isNotEmpty() && trimmed != "[]"
  }
}
