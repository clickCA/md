package expo.modules.vaultffi

import uniffi.md_syntax.SpanKind
import uniffi.vault_client.VaultClientException
import uniffi.vault_ffi.mdParseSpans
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

  /**
   * `md_parse_spans` (#130 editor spike) as a JSON array string —
   * the same JSON-string module surface as `invoke`, so JS parses
   * one shape everywhere. Each entry carries `kind` plus UTF-16
   * offsets (the unit RN/Android selection uses; see
   * `apps/mobile/src/editor/spans.ts`) and the kind's payload
   * (`level`, `lang`, `checked`, `ordered`, `dest`, `target`)
   * when it has one. Keys are always in that fixed order because
   * the string is built by hand: the module has no JSON library
   * dependency, and only `lang`/`dest`/`target` need escaping.
   */
  fun mdParseSpansJson(text: String): String {
    val spans = mdParseSpans(text)
    val out = StringBuilder("[")
    for ((index, span) in spans.withIndex()) {
      if (index > 0) out.append(',')
      out.append('{')
      out.append("\"kind\":").append(kindJson(span.kind))
      out.append(",\"startUtf16\":").append(span.startUtf16)
      out.append(",\"endUtf16\":").append(span.endUtf16)
      when (val kind = span.kind) {
        is SpanKind.Heading -> out.append(",\"level\":").append(kind.level)
        is SpanKind.FencedCode -> out.append(",\"lang\":").append(jsonString(kind.lang))
        is SpanKind.Task -> out.append(",\"checked\":").append(kind.checked)
        is SpanKind.ListItem -> out.append(",\"ordered\":").append(kind.ordered)
        is SpanKind.Link -> out.append(",\"dest\":").append(jsonString(kind.dest))
        is SpanKind.Image -> out.append(",\"dest\":").append(jsonString(kind.dest))
        is SpanKind.Wikilink -> out.append(",\"target\":").append(jsonString(kind.target))
        else -> Unit
      }
      out.append('}')
    }
    return out.append(']').toString()
  }

  private fun kindJson(kind: SpanKind): String =
    when (kind) {
      is SpanKind.Heading -> "\"heading\""
      SpanKind.Bold -> "\"bold\""
      SpanKind.Italic -> "\"italic\""
      SpanKind.InlineCode -> "\"inlineCode\""
      is SpanKind.FencedCode -> "\"fencedCode\""
      SpanKind.Blockquote -> "\"blockquote\""
      is SpanKind.ListItem -> "\"listItem\""
      is SpanKind.Task -> "\"task\""
      is SpanKind.Link -> "\"link\""
      is SpanKind.Image -> "\"image\""
      is SpanKind.Wikilink -> "\"wikilink\""
      SpanKind.Frontmatter -> "\"frontmatter\""
    }

  private fun jsonString(value: String): String = buildString {
    append('"')
    for (ch in value) {
      when (ch) {
        '"' -> append("\\\"")
        '\\' -> append("\\\\")
        '\n' -> append("\\n")
        '\r' -> append("\\r")
        '\t' -> append("\\t")
        else ->
          if (ch.code < 0x20) append("\\u%04x".format(ch.code)) else append(ch)
      }
    }
    append('"')
  }
}
