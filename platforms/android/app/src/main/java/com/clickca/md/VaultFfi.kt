package com.clickca.md

import org.json.JSONObject

/**
 * Kotlin facade over the Rust engine in `libvault_ffi.so`
 * (core/vault-ffi, JNI bridge `Java_com_clickca_md_VaultFfi_nativeCall`).
 *
 * One JSON request/response channel, identical to the C ABI used by the
 * Linux/Windows apps: `{"op": ..., "root": ...}` in,
 * `{"ok": true, "result": ...}` or `{"ok": false, "error": {code, message}}`
 * out. Error codes are the docs/api.md vocabulary. Every call blocks on
 * disk/Git/SQLite — callers dispatch off the main thread.
 */
object VaultFfi {
    init {
        System.loadLibrary("vault_ffi")
    }

    /** Raw JSON round trip into the engine. */
    external fun nativeCall(requestJson: String): String

    /** Typed failure mirroring FfiError in core/vault-ffi. */
    class FfiException(val code: String, message: String) : Exception(message)

    fun call(request: JSONObject): org.json.JSONArray? {
        val response = JSONObject(nativeCall(request.toString()))
        if (!response.optBoolean("ok", false)) {
            val error = response.optJSONObject("error")
            throw FfiException(
                error?.optString("code", "internal") ?: "internal",
                error?.optString("message", "engine error") ?: "engine error",
            )
        }
        val result = response.opt("result")
        return result as? org.json.JSONArray
    }

    fun callObject(request: JSONObject): JSONObject {
        val response = JSONObject(nativeCall(request.toString()))
        if (!response.optBoolean("ok", false)) {
            val error = response.optJSONObject("error")
            throw FfiException(
                error?.optString("code", "internal") ?: "internal",
                error?.optString("message", "engine error") ?: "engine error",
            )
        }
        return response.optJSONObject("result") ?: JSONObject()
    }

    fun callUnit(request: JSONObject) {
        val response = JSONObject(nativeCall(request.toString()))
        if (!response.optBoolean("ok", false)) {
            val error = response.optJSONObject("error")
            throw FfiException(
                error?.optString("code", "internal") ?: "internal",
                error?.optString("message", "engine error") ?: "engine error",
            )
        }
    }

    fun vaultCreate(root: String) {
        val req = JSONObject().put("op", "vault_create").put("root", root)
        callUnit(req)
    }

    fun noteList(root: String): List<String> {
        val req = JSONObject().put("op", "note_list").put("root", root)
        val arr = call(req) ?: return emptyList()
        return (0 until arr.length()).map { arr.optString(it) }
    }

    fun noteRead(root: String, path: String): String {
        // note_read's result is a bare JSON string, not an object, so it
        // goes through the raw channel instead of callObject.
        val req = JSONObject().put("op", "note_read").put("root", root).put("path", path)
        val response = JSONObject(nativeCall(req.toString()))
        if (!response.optBoolean("ok", false)) {
            val error = response.optJSONObject("error")
            throw FfiException(
                error?.optString("code", "internal") ?: "internal",
                error?.optString("message", "engine error") ?: "engine error",
            )
        }
        return response.optString("result")
    }

    fun noteWrite(root: String, path: String, content: String, base: String?) {
        val req = JSONObject()
            .put("op", "note_write")
            .put("root", root)
            .put("path", path)
            .put("content", content)
        if (base != null) req.put("base", base)
        callUnit(req)
    }

    fun vaultSync(root: String): String {
        val req = JSONObject().put("op", "vault_sync").put("root", root)
        return callObject(req).optString("action", "synced")
    }
}
