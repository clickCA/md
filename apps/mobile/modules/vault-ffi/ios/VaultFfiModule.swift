import ExpoModulesCore

/**
 Expo module bridge to the Rust engine (`core/vault-ffi`) on iOS:
 links the static `libvault_ffi.a` built by `make mobile-ffi-ios`
 through the UniFFI-generated Swift bindings and exposes JSON dispatch
 to JS. Mirrors the Kotlin module in the android/ source set.

 Every engine call is synchronous and blocking (disk/Git/SQLite), so
 each one runs on the serial `vault-ffi` queue — never on the JS
 thread. Rejections carry the `docs/api.md` code vocabulary (see
 [VaultFfiGlue]); `apps/mobile/src/lib/ipc.ts` turns them into the
 `{ code, message }` payloads the Tauri/web adapters throw. Arguments
 are never logged: they may hold credentials.

 Session lifecycle: `sessionOpen(root)` opens (or replaces) the
 session and starts a background poll of its event stream; every
 non-empty batch is emitted as `onVaultEvent` with an `eventsJson`
 payload (a JSON array string of `{type, …}` objects, ready for
 `JSON.parse` on the JS side). `sessionClose` stops the poll and
 releases the Rust session.
 */
public final class VaultFfiModule: Module {
  private let engineQueue = DispatchQueue(label: "vault-ffi")
  private let pollQueue = DispatchQueue(label: "vault-ffi-poll")
  private let stateLock = NSLock()

  private var session: JsonVaultSession?
  private var pollTimer: DispatchSourceTimer?

  public func definition() -> ModuleDefinition {
    Name("VaultFfi")

    Events("onVaultEvent")

    // Cheap path lookups only (no engine call): the dev screen's vault
    // home inside the app sandbox, mirroring Android's filesDir.
    Function("defaultVaultDir") { () -> String in
      Self.sandboxURL().appendingPathComponent("vaults/default").path
    }

    Function("sandboxDir") { () -> String in
      Self.sandboxURL().path
    }

    AsyncFunction("invoke") { (command: String, argsJson: String) -> String in
      try VaultFfiGlue.statelessInvoke(command: command, argsJson: argsJson)
    }.runOnQueue(engineQueue)

    AsyncFunction("sessionOpen") { (root: String) -> String in
      self.closeSession()
      do {
        let opened = try JsonVaultSession.open(root: root)
        self.install(opened)
        self.startPolling(opened)
        return opened.root()
      } catch let error as VaultClientError {
        throw VaultFfiGlue.engineError(error)
      }
    }.runOnQueue(engineQueue)

    AsyncFunction("sessionInvoke") { (command: String, argsJson: String) -> String in
      guard let current = self.currentSession() else {
        throw EngineException(
          code: "vault",
          message: "VaultFfi: no session open — call sessionOpen first"
        )
      }
      do {
        return try current.invoke(command: command, argsJson: argsJson)
      } catch let error as VaultClientError {
        throw VaultFfiGlue.engineError(error)
      }
    }.runOnQueue(engineQueue)

    AsyncFunction("sessionClose") {
      self.closeSession()
    }.runOnQueue(engineQueue)

    OnDestroy {
      self.closeSession()
    }
  }

  /// Private app-data root; Application Support is the iOS analogue of
  /// Android's `filesDir` (not user-visible, persists across launches).
  private static func sandboxURL() -> URL {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
  }

  private func currentSession() -> JsonVaultSession? {
    stateLock.lock()
    defer { stateLock.unlock() }
    return session
  }

  private func install(_ opened: JsonVaultSession) {
    stateLock.lock()
    session = opened
    stateLock.unlock()
  }

  private func startPolling(_ opened: JsonVaultSession) {
    let timer = DispatchSource.makeTimerSource(queue: pollQueue)
    timer.schedule(deadline: .now(), repeating: .milliseconds(500))
    timer.setEventHandler { [weak self] in
      let eventsJson = opened.pollEventsJson()
      guard VaultFfiGlue.shouldEmit(eventsJson: eventsJson) else { return }
      self?.sendEvent("onVaultEvent", ["eventsJson": eventsJson])
    }
    stateLock.lock()
    pollTimer?.cancel()
    pollTimer = timer
    stateLock.unlock()
    timer.resume()
  }

  private func closeSession() {
    stateLock.lock()
    let timer = pollTimer
    pollTimer = nil
    session = nil
    stateLock.unlock()
    timer?.cancel()
    // Dropping the last reference runs JsonVaultSession's deinit, which
    // frees the Rust handle.
  }
}
