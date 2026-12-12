using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

// Phase 3 vertical slice shell for the native Windows app (docs/NATIVE_PLAN.md):
// sandboxed-by-choice folder vault state is held in VaultFfi (see VaultFfi.cs);
// this window mirrors the Android/Linux slices — note list, editor, guarded
// save, sync — with every engine call off the UI thread (Task.Run), since
// vault_ffi calls block on disk/Git/SQLite.
namespace Md.Windows;

public sealed partial class App : Application
{
    public App()
    {
        InitializeComponent();
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        MainWindow window = new();
        window.Activate();
    }
}
