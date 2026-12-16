package expo.modules.vaultffi

import android.util.Log
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import uniffi.vault_client.VaultClientException
import uniffi.vault_ffi.JsonVaultSession
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * Expo module bridge to the Rust engine (`core/vault-ffi`): loads
 * `libvault_ffi.so` through the UniFFI-generated Kotlin bindings (JNA,
 * as the Compose app does) and exposes JSON dispatch to JS.
 *
 * Every engine call is synchronous and blocking (disk/Git/SQLite), so
 * each one runs on a background executor — never on the JS thread and
 * never on the module queue. Rejections carry the `docs/api.md` code
 * vocabulary (see [VaultFfiGlue]); `apps/mobile/src/lib/ipc.ts` turns
 * them into the `{ code, message }` payloads the Tauri/web adapters
 * throw. Arguments are never logged: they may hold credentials.
 *
 * Session lifecycle: `sessionOpen(root)` opens (or replaces) the
 * session and starts a background poll of its event stream; every
 * non-empty batch is emitted as `onVaultEvent` with an `eventsJson`
 * payload (a JSON array string of `{type, …}` objects, ready for
 * `JSON.parse` on the JS side). `sessionClose` stops the poll and
 * frees the Rust session.
 */
class VaultFfiModule : Module() {

  private val executor = Executors.newCachedThreadPool { runnable ->
    Thread(runnable, "vault-ffi").apply { isDaemon = true }
  }
  private val pollScheduler = Executors.newSingleThreadScheduledExecutor { runnable ->
    Thread(runnable, "vault-ffi-poll").apply { isDaemon = true }
  }

  @Volatile private var session: JsonVaultSession? = null

  @Volatile private var pollTask: ScheduledFuture<*>? = null

  override fun definition() = ModuleDefinition {
    Name("VaultFfi")

    Events("onVaultEvent")

    // Cheap path lookup only (no engine call, no IO beyond filesDir):
    // the dev screen's vault home inside the app sandbox.
    Function("defaultVaultDir") {
      val context = requireNotNull(appContext.reactContext) { "VaultFfi: no React context" }
      File(context.filesDir, "vaults/default").absolutePath
    }

    AsyncFunction("invoke") { command: String, argsJson: String, promise: Promise ->
      runBlocking(promise, command) {
        VaultFfiGlue.statelessInvoke(command, argsJson)
      }
    }

    AsyncFunction("sessionOpen") { root: String, promise: Promise ->
      runBlocking(promise, "sessionOpen") {
        closeSession()
        val opened = try {
          JsonVaultSession.open(root)
        } catch (error: VaultClientException) {
          throw VaultFfiGlue.engineError(error)
        }
        session = opened
        startPolling(opened)
        opened.root()
      }
    }

    AsyncFunction("sessionInvoke") { command: String, argsJson: String, promise: Promise ->
      runBlocking(promise, command) {
        val current = session
          ?: throw EngineException("vault", "VaultFfi: no session open — call sessionOpen first")
        try {
          current.invoke(command, argsJson)
        } catch (error: VaultClientException) {
          throw VaultFfiGlue.engineError(error)
        }
      }
    }

    // md_parse_spans for the editor-feel spike (#130): spans cross
    // the bridge as a JSON array string (UTF-16 offsets + kind
    // payloads), parsed by apps/mobile/src/editor/spans.ts. Runs
    // on the engine executor like every other engine call.
    AsyncFunction("mdParseSpans") { text: String, promise: Promise ->
      runBlocking(promise, "mdParseSpans") {
        VaultFfiGlue.mdParseSpansJson(text)
      }
    }

    AsyncFunction("sessionClose") { promise: Promise ->
      executor.execute {
        try {
          closeSession()
          promise.resolve()
        } catch (throwable: Throwable) {
          promise.reject("internal", throwable.message, null)
        }
      }
    }

    OnDestroy {
      closeSession()
      pollScheduler.shutdownNow()
      executor.shutdownNow()
    }
  }

  /**
   * Run one blocking engine call on the background executor and settle
   * the promise there. Logs carry only the command name and elapsed
   * milliseconds (the spike's latency evidence lands in logcat) —
   * never the arguments.
   */
  private fun runBlocking(promise: Promise, command: String, block: () -> String) {
    executor.execute {
      val startedNs = System.nanoTime()
      try {
        val result = block()
        val elapsedMs = (System.nanoTime() - startedNs) / 1_000_000
        Log.d(TAG, "$command ${elapsedMs}ms")
        promise.resolve(result)
      } catch (error: EngineException) {
        promise.reject(error.code, error.message, null)
      } catch (throwable: Throwable) {
        promise.reject("internal", throwable.message ?: "VaultFfi: engine call failed", null)
      }
    }
  }

  private fun startPolling(opened: JsonVaultSession) {
    pollTask = pollScheduler.scheduleWithFixedDelay(
      {
        try {
          val eventsJson = opened.pollEventsJson()
          if (VaultFfiGlue.shouldEmit(eventsJson)) {
            sendEvent("onVaultEvent", mapOf<String, Any>("eventsJson" to eventsJson))
          }
        } catch (throwable: Throwable) {
          // The session was closed (or replaced) under this poll tick;
          // closeSession cancels the task, so a failure here is a race
          // on the way out, not a JS-visible error.
          Log.d(TAG, "event poll stopped: ${throwable.javaClass.simpleName}")
        }
      },
      0,
      POLL_INTERVAL_MS,
      TimeUnit.MILLISECONDS,
    )
  }

  private fun closeSession() {
    pollTask?.cancel(false)
    pollTask = null
    session?.close()
    session = null
  }

  private companion object {
    const val TAG = "vault-ffi"
    const val POLL_INTERVAL_MS = 500L
  }
}
