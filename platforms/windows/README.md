# Windows — C# + WinUI 3, P/Invoke engine

Native Windows app per `docs/NATIVE_PLAN.md` (VetCare architecture):
WinUI 3 (Windows App SDK, Fluent) calling `core/vault-ffi` through the
C ABI (`vault_ffi.dll`, P/Invoke in `VaultFfi.cs`; UniFFI/C-ABI bindings).

| | |
| --- | --- |
| Build (Windows host) | `make windows-app` |
| Storage | `%LOCALAPPDATA%\md\vaults\default` today; folder picker in the full build |
| Status | 🔶 written; compiled by CI on `windows-latest` (no Windows toolchain on the Linux dev host) |
