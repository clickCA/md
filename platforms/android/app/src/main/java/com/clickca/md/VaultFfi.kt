package com.clickca.md

import org.json.JSONArray
import org.json.JSONObject

/**
 * Kotlin facade over the Rust engine in `libvault_ffi.so`
 * (core/vault-ffi, JNI bridge `Java_com_clickca_md_VaultFfi_nativeCall`).
 *
 * One JSON request/response channel, identical to the C ABI:
 * `{"op": ..., "root": ...}` in,
 * `{"ok": true, "protocol": 1, "result": ...}` or
 * `{"ok": false, "protocol": 1, "error": {code, message}}` out.
 * Error codes are the docs/api.md vocabulary, classified once in
 * vault-core (`error_code`).
 *
 * FAIL CLOSED: every typed helper goes through [callResult], which
 * throws [FfiException] (`internal`) on a protocol mismatch or any
 * shape mismatch — never a default/empty success. Shared wire fixtures
 * live in packages/ffi-bindings/fixtures (asserted Rust-side).
 * Every call blocks on disk/Git/SQLite — dispatch off the main thread.
 */
object VaultFfi {
    init {
        System.loadLibrary("vault_ffi")
    }

    /** Raw JSON round trip into the engine. */
    external fun nativeCall(requestJson: String): String

    /** Typed failure mirroring FfiError in core/vault-ffi. */
    class FfiException(val code: String, message: String) : Exception(message)

    private fun internal(message: String) = FfiException("internal", message)

    /** The one strict envelope check. Returns the raw `result` value. */
    private fun callResult(request: JSONObject): Any {
        val response = JSONObject(nativeCall(request.toString()))
        val protocol = response.optInt("protocol", -1)
        if (protocol != 1) {
            throw internal("engine protocol $protocol, expected 1")
        }
        if (!response.optBoolean("ok", false)) {
            val error = response.optJSONObject("error")
                ?: throw internal("error response without error body")
            throw FfiException(
                error.optString("code").ifEmpty { "internal" },
                error.optString("message").ifEmpty { "engine error" },
            )
        }
        if (!response.has("result")) throw internal("ok response without result")
        return response.get("result")
    }

    fun vaultCreate(root: String) {
        callResult(JSONObject().put("op", "vault_create").put("root", root))
    }

    fun noteList(root: String): List<String> {
        val result = callResult(JSONObject().put("op", "note_list").put("root", root))
        val arr = result as? JSONArray
            ?: throw internal("note_list result is not an array")
        return (0 until arr.length()).map { i ->
            arr.optString(i).ifEmpty { throw internal("note_list entry $i is not a string") }
        }
    }

    fun noteRead(root: String, path: String): String {
        val req = JSONObject().put("op", "note_read").put("root", root).put("path", path)
        return callResult(req) as? String
            ?: throw internal("note_read result is not a string")
    }

    fun noteWrite(root: String, path: String, content: String, base: String?) {
        val req = JSONObject()
            .put("op", "note_write")
            .put("root", root)
            .put("path", path)
            .put("content", content)
        if (base != null) req.put("base", base)
        callResult(req)
    }

    fun vaultSync(root: String): String {
        val req = JSONObject().put("op", "vault_sync").put("root", root)
        val result = callResult(req) as? JSONObject
            ?: throw internal("vault_sync result is not an object")
        return result.optString("action").ifEmpty {
            throw internal("vault_sync result missing action")
        }
    }
}
