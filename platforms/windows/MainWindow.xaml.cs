using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

// Phase 3 vertical slice (docs/NATIVE_PLAN.md): note list + editor +
// guarded save + sync over VaultFfi. The vault folder picker is the one
// remaining stub (FolderPicker in the full build); until then the vault
// lives at %LOCALAPPDATA%\md\vaults\default, created on first launch.
namespace Md.Windows;

public sealed partial class MainWindow : Window
{
    private string _vaultRoot = "";
    private string? _currentPath;
    private string? _currentBase;

    public MainWindow()
    {
        InitializeComponent();
        Title = "md";
        NewNoteButton.Click += OnNewNote;
        SaveButton.Click += OnSave;
        SyncButton.Click += OnSync;
        NotesList.SelectionChanged += OnNoteSelected;
        _vaultRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "md", "vaults", "default");
        _ = InitializeAsync();
    }

    private async Task InitializeAsync()
    {
        try
        {
            await Task.Run(() => VaultFfi.VaultCreate(_vaultRoot));
            await RefreshNotesAsync();
            StatusText.Text = "Vault opened";
        }
        catch (FfiException ex)
        {
            StatusText.Text = $"{ex.Code}: {ex.Message}";
        }
    }

    private async Task RefreshNotesAsync()
    {
        List<string> notes = await Task.Run(() => VaultFfi.NoteList(_vaultRoot));
        NotesList.ItemsSource = notes;
    }

    private async void OnNoteSelected(object sender, SelectionChangedEventArgs e)
    {
        if (NotesList.SelectedItem is not string path) return;
        try
        {
            string content = await Task.Run(() => VaultFfi.NoteRead(_vaultRoot, path));
            _currentPath = path;
            _currentBase = content;
            EditorBox.Text = content;
            StatusText.Text = $"Opened {path}";
        }
        catch (FfiException ex)
        {
            StatusText.Text = $"{ex.Code}: {ex.Message}";
        }
    }

    private async void OnNewNote(object sender, RoutedEventArgs e)
    {
        string name = $"untitled-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}.md";
        try
        {
            await Task.Run(() => VaultFfi.NoteWrite(_vaultRoot, name, "# Untitled\n", null));
            await RefreshNotesAsync();
        }
        catch (FfiException ex)
        {
            StatusText.Text = $"{ex.Code}: {ex.Message}";
        }
    }

    private async void OnSave(object sender, RoutedEventArgs e)
    {
        if (_currentPath is null)
        {
            StatusText.Text = "No note open";
            return;
        }
        string path = _currentPath;
        string text = EditorBox.Text;
        string? baseContent = _currentBase;
        try
        {
            await Task.Run(() => VaultFfi.NoteWrite(_vaultRoot, path, text, baseContent));
            _currentBase = text;
            StatusText.Text = $"Saved {path}";
        }
        catch (FfiException ex)
        {
            // `stale` here means the note changed on disk since it was
            // loaded (REL-7): reload instead of overwriting.
            StatusText.Text = $"{ex.Code}: {ex.Message}";
        }
    }

    private async void OnSync(object sender, RoutedEventArgs e)
    {
        try
        {
            string action = await Task.Run(() => VaultFfi.VaultSync(_vaultRoot));
            StatusText.Text = action;
            await RefreshNotesAsync();
        }
        catch (FfiException ex)
        {
            StatusText.Text = $"{ex.Code}: {ex.Message}";
        }
    }
}
