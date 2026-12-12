using System.Runtime.InteropServices;
using System.Text.Json;

// P/Invoke facade over vault_ffi.dll (core/vault-ffi C ABI,
// packages/ffi-bindings/c/vault_ffi.h). One JSON channel, identical to the
// Linux/Android slices: {"op": ..., "root": ...} in,
// {"ok": true, "result": ...} or {"ok": false, "error": {code, message}} out.
// Error codes are the docs/api.md vocabulary. All calls BLOCK (disk/Git/
// SQLite) — invoke off the UI thread (Task.Run).
namespace Md.Windows;

public sealed class FfiException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public static partial class VaultFfi
{
    [LibraryImport("vault_ffi", StringMarshalling = StringMarshalling.Utf8)]
    private static partial IntPtr vault_ffi_call(string requestJson);

    [LibraryImport("vault_ffi")]
    private static partial void vault_ffi_free_string(IntPtr ptr);

    [LibraryImport("vault_ffi", StringMarshalling = StringMarshalling.Utf8, EntryPoint = "vault_ffi_version")]
    private static partial string vault_ffi_version();

    public static string Version => vault_ffi_version();

    private static JsonElement CallRaw(object request)
    {
        string json = JsonSerializer.Serialize(request);
        IntPtr raw = vault_ffi_call(json);
        if (raw == IntPtr.Zero)
            throw new FfiException("internal", "vault_ffi_call returned null");
        try
        {
            string text = Marshal.PtrToStringUTF8(raw) ?? "{}";
            using JsonDocument doc = JsonDocument.Parse(text);
            JsonElement root = doc.RootElement.Clone();
            // Fail closed on protocol drift — never guess at a new shape.
            if (!root.TryGetProperty("protocol", out JsonElement protocol)
                || protocol.GetInt32() != 1)
            {
                throw new FfiException("internal", "engine protocol mismatch, expected 1");
            }
            if (!root.GetProperty("ok").GetBoolean())
            {
                JsonElement error = root.GetProperty("error");
                throw new FfiException(
                    error.GetProperty("code").GetString() ?? "internal",
                    error.GetProperty("message").GetString() ?? "engine error");
            }
            return root.GetProperty("result").Clone();
        }
        finally
        {
            vault_ffi_free_string(raw);
        }
    }

    private static Dictionary<string, object?> Req(string op, string root)
        => new() { ["op"] = op, ["root"] = root };

    public static void VaultCreate(string root)
        => CallRaw(Req("vault_create", root));

    public static List<string> NoteList(string root)
    {
        JsonElement result = CallRaw(Req("note_list", root));
        if (result.ValueKind != JsonValueKind.Array)
            throw new FfiException("internal", "note_list result is not an array");
        var list = new List<string>();
        foreach (JsonElement item in result.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.String)
                throw new FfiException("internal", "note_list entry is not a string");
            list.Add(item.GetString()!);
        }
        return list;
    }

    public static string NoteRead(string root, string path)
    {
        var req = Req("note_read", root);
        req["path"] = path;
        JsonElement result = CallRaw(req);
        if (result.ValueKind != JsonValueKind.String)
            throw new FfiException("internal", "note_read result is not a string");
        return result.GetString()!;
    }

    public static void NoteWrite(string root, string path, string content, string? baseContent)
    {
        var req = Req("note_write", root);
        req["path"] = path;
        req["content"] = content;
        if (baseContent is not null) req["base"] = baseContent;
        CallRaw(req);
    }

    public static string VaultSync(string root)
    {
        JsonElement result = CallRaw(Req("vault_sync", root));
        if (!result.TryGetProperty("action", out JsonElement action)
            || action.ValueKind != JsonValueKind.String
            || string.IsNullOrEmpty(action.GetString()))
        {
            throw new FfiException("internal", "vault_sync result missing action");
        }
        return action.GetString()!;
    }
}
