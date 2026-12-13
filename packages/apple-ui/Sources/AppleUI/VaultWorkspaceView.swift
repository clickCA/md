import Foundation
import SwiftUI
import VaultFfiClient

/// The one shared workspace view for iOS + macOS (Phase E consolidation).
/// Owns a UniFFI `VaultSession` for `root`, lists notes, opens/saves with
/// guarded writes (base tracking for `stale`), and polls session events
/// (external changes, sync results) on a timer — the SwiftUI twin of the
/// Linux flagship's worker architecture.
public struct VaultWorkspaceView: View {
    public let root: String

    @State private var session: VaultSession?
    @State private var notes: [String] = []
    @State private var currentPath: String?
    @State private var currentBase: String?
    @State private var editorText: String = ""
    @State private var status: String = "Opening vault…"

    public init(root: String) {
        self.root = root
    }

    public var body: some View {
        NavigationSplitView {
            List(notes, id: \.self) { path in
                Button(path) { openNote(path) }
            }
            .navigationTitle("Notes")
        } detail: {
            VStack(alignment: .leading, spacing: 8) {
                Text(status)
                    .font(.caption)
                    .foregroundStyle(MdTokens.mutedForegroundDark)
                if let currentPath {
                    Text(currentPath).font(.headline)
                    TextEditor(text: $editorText)
                        .font(.system(.body, design: .monospaced))
                } else {
                    Text("Select a note").foregroundStyle(.secondary)
                }
                HStack {
                    Button("Save") { saveCurrent() }
                    Button("Sync") { syncNow() }
                    Button("New") { newNote() }
                }
            }
            .padding()
            // Same look as every platform (generated design tokens).
            .background(MdTokens.backgroundDark)
            .foregroundStyle(MdTokens.foregroundDark)
        }
        .task { await openSession() }
    }

    @MainActor
    private func openSession() async {
        do {
            let s = try await Task.detached(priority: .userInitiated) {
                try VaultSession.create(root: self.root, remoteUrl: nil)
            }.value
            session = s
            refresh()
            pollLoop()
        } catch {
            status = "\(error)"
        }
    }

    @MainActor
    private func pollLoop() {
        Task { @MainActor in
            while let session {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                let events = await Task.detached(priority: .background) {
                    session.pollEvents()
                }.value
                for event in events {
                    if case .externalChanges(let paths) = event {
                        status = "External changes: \(paths.joined(separator: ", "))"
                        refresh()
                    }
                }
            }
        }
    }

    @MainActor
    private func refresh() {
        guard let session else { return }
        Task.detached(priority: .userInitiated) { [session] in
            let list = (try? session.noteList()) ?? []
            await MainActor.run { self.notes = list }
        }
    }

    @MainActor
    private func openNote(_ path: String) {
        guard let session else { return }
        Task.detached(priority: .userInitiated) { [session] in
            if let content = try? session.noteRead(path: path) {
                await MainActor.run {
                    self.currentPath = path
                    self.currentBase = content
                    self.editorText = content
                    self.status = "Opened \(path)"
                }
            }
        }
    }

    @MainActor
    private func saveCurrent() {
        guard let session, let currentPath else {
            status = "No note open"
            return
        }
        let text = editorText
        let base = currentBase
        Task.detached(priority: .userInitiated) { [session] in
            do {
                // Guarded write: stale base surfaces as VaultClientError.stale.
                try session.noteWrite(path: currentPath, content: text, base: base)
                await MainActor.run {
                    self.currentBase = text
                    self.status = "Saved \(currentPath)"
                }
            } catch {
                await MainActor.run { self.status = "\(error)" }
            }
        }
    }

    @MainActor
    private func syncNow() {
        guard let session else { return }
        Task.detached(priority: .userInitiated) { [session] in
            do {
                let dto = try session.sync(credentials: nil)
                await MainActor.run {
                    self.status = dto.action
                    self.refresh()
                }
            } catch {
                await MainActor.run { self.status = "\(error)" }
            }
        }
    }

    @MainActor
    private func newNote() {
        guard let session else { return }
        let name = "untitled-\(Int(Date().timeIntervalSince1970 * 1000)).md"
        Task.detached(priority: .userInitiated) { [session] in
            _ = try? session.noteWrite(path: name, content: "# Untitled\n", base: nil)
            await MainActor.run { self.refresh() }
        }
    }
}
