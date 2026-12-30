import ExpoModulesCore
import SwiftGit2
import Foundation

// SwiftGit2 exposes only part of libgit2. Where an operation is unavailable
// this module falls back to the closest supported behavior (merge instead of
// rebase) and says so inline. Android's JGit module is the reference
// implementation - see NativeGitModule.kt.
public class NativeGitModule: Module {

  private func credentials(from token: String) -> Credentials {
    token.isEmpty ? .default : .plaintext(username: "git", password: token)
  }

  private func repoState(_ repo: Repository) -> [String: Any] {
    let headBranch =
      (try? repo.HEAD().get().name.replacingOccurrences(of: "refs/heads/", with: ""))
      ?? "main"
    let localBranches = (try? repo.localBranches().get().map { $0.name }) ?? [headBranch]

    var changes: [[String: String]] = []
    var hasConflicts = false

    if let statusEntries = try? repo.status().get() {
      for entry in statusEntries {
        let path =
          entry.indexToWorkDir?.newFile?.path
          ?? entry.headToIndex?.newFile?.path
          ?? ""
        if path.isEmpty || path.split(separator: "/").contains(where: { $0.hasPrefix(".") }) {
          continue
        }

        if entry.status.contains(.conflicted) {
          hasConflicts = true
          changes.append(["path": path, "status": "C"])
        } else if entry.status.contains(.workTreeNew) || entry.status.contains(.indexNew) {
          changes.append(["path": path, "status": "U"])
        } else if entry.status.contains(.workTreeModified)
          || entry.status.contains(.indexModified)
          || entry.status.contains(.workTreeDeleted) {
          changes.append(["path": path, "status": "M"])
        }
      }
    }

    // SwiftGit2 does not expose ahead/behind in this version.
    return [
      "branch": headBranch,
      "branches": localBranches,
      "ahead": 0,
      "behind": 0,
      "changes": changes,
      "hasConflicts": hasConflicts,
    ]
  }

  public func definition() -> ModuleDefinition {
    Name("NativeGit")

    AsyncFunction("getRepoState") { (vaultPath: String) -> [String: Any] in
      let repo = try Repository.at(URL(fileURLWithPath: vaultPath)).get()
      return self.repoState(repo)
    }

    AsyncFunction("cloneRepo") { (url: String, targetPath: String, token: String) -> [String: Any] in
      guard let remoteURL = URL(string: url) else {
        throw NSError(
          domain: "NativeGit",
          code: 1,
          userInfo: [NSLocalizedDescriptionKey: "Invalid repository URL"]
        )
      }
      let localURL = URL(fileURLWithPath: targetPath)
      try FileManager.default.createDirectory(at: localURL, withIntermediateDirectories: true)

      let repo = try Repository.clone(
        from: remoteURL,
        to: localURL,
        credentials: self.credentials(from: token)
      ).get()
      return self.repoState(repo)
    }

    AsyncFunction("initLocalRepo") { (targetPath: String) -> [String: Any] in
      let localURL = URL(fileURLWithPath: targetPath)
      try FileManager.default.createDirectory(at: localURL, withIntermediateDirectories: true)
      let repo = try Repository.create(at: localURL).get()
      return self.repoState(repo)
    }

    AsyncFunction("fetch") { (vaultPath: String, token: String) -> [String: Any] in
      let repo = try Repository.at(URL(fileURLWithPath: vaultPath)).get()
      let remote = try repo.remote(named: "origin").get()
      try repo.fetch(remote, credentials: self.credentials(from: token)).get()
      return self.repoState(repo)
    }

    AsyncFunction("pullRebase") { (vaultPath: String, token: String) -> [String: Any] in
      let repo = try Repository.at(URL(fileURLWithPath: vaultPath)).get()
      let remote = try repo.remote(named: "origin").get()
      let creds = self.credentials(from: token)

      try repo.fetch(remote, credentials: creds).get()
      let head = try repo.HEAD().get()
      let branchName = head.name.replacingOccurrences(of: "refs/heads/", with: "")

      // No rebase API in SwiftGit2: merge the fetched tip instead. Conflicts
      // surface through repoState and are resolved by the shared resolver.
      if let remoteBranch = try? repo.remoteBranch(named: "origin/\(branchName)").get() {
        _ = try? repo.merge(remoteBranch)
      }
      return self.repoState(repo)
    }

    AsyncFunction("commitAndPush") { (vaultPath: String, message: String, token: String) -> [String: Any] in
      let repo = try Repository.at(URL(fileURLWithPath: vaultPath)).get()
      let creds = self.credentials(from: token)
      let sig = Signature(name: "md", email: "md@local")

      try repo.add(path: ".").get()
      _ = try? repo.commit(message: message, signature: sig).get()

      if let remote = try? repo.remote(named: "origin").get() {
        try repo.push(remote: remote, credentials: creds).get()
      }
      return self.repoState(repo)
    }

    AsyncFunction("checkoutBranch") { (vaultPath: String, branch: String, autoStash: Bool) -> [String: Any] in
      _ = autoStash // SwiftGit2 stash support varies by tag; not wired yet.
      let repo = try Repository.at(URL(fileURLWithPath: vaultPath)).get()

      if let localBranch = try? repo.localBranch(named: branch).get() {
        try repo.checkout(localBranch, strategy: .Safe).get()
      } else if let remoteBranch = try? repo.remoteBranch(named: "origin/\(branch)").get() {
        let headCommit = try repo.commit(remoteBranch.oid).get()
        let created = try repo.createBranch(named: branch, oid: headCommit.oid).get()
        try repo.checkout(created, strategy: .Safe).get()
      }
      return self.repoState(repo)
    }

    AsyncFunction("createBranch") { (vaultPath: String, branch: String) -> [String: Any] in
      let repo = try Repository.at(URL(fileURLWithPath: vaultPath)).get()
      let head = try repo.HEAD().get()
      let created = try repo.createBranch(named: branch, oid: head.oid).get()
      try repo.checkout(created).get()
      return self.repoState(repo)
    }

    AsyncFunction("markResolved") { (vaultPath: String, relPath: String, content: String) in
      let fileURL = URL(fileURLWithPath: vaultPath).appendingPathComponent(relPath)
      try FileManager.default.createDirectory(
        at: fileURL.deletingLastPathComponent(),
        withIntermediateDirectories: true
      )
      try content.write(to: fileURL, atomically: true, encoding: .utf8)

      let repo = try Repository.at(URL(fileURLWithPath: vaultPath)).get()
      try repo.add(path: relPath).get()
    }

    AsyncFunction("continueRebaseOrMerge") { (vaultPath: String) -> [String: Any] in
      // Merge-based fallback: commit the resolved index.
      let repo = try Repository.at(URL(fileURLWithPath: vaultPath)).get()
      let sig = Signature(name: "md", email: "md@local")
      _ = try? repo.commit(message: "Resolve merge conflicts", signature: sig).get()
      return self.repoState(repo)
    }

    AsyncFunction("abortRebaseOrMerge") { (vaultPath: String) -> [String: Any] in
      let repo = try Repository.at(URL(fileURLWithPath: vaultPath)).get()
      let head = try repo.HEAD().get()
      let commit = try repo.commit(head.oid).get()
      try repo.reset(to: commit, mode: .hard).get()
      return self.repoState(repo)
    }

    AsyncFunction("getRemoteUrl") { (vaultPath: String) -> String? in
      let repo = try Repository.at(URL(fileURLWithPath: vaultPath)).get()
      guard let remote = try repo.remote(named: "origin").get() as Remote? else {
        return nil
      }
      // SwiftGit2 versions differ on whether Remote.URL is a String or URL.
      return String(describing: remote.URL)
    }

    AsyncFunction("setRemoteUrl") { (vaultPath: String, remoteUrl: String, token: String, initialPush: Bool) -> [String: Any] in
      guard let url = URL(string: remoteUrl) else {
        throw NSError(
          domain: "NativeGit",
          code: 1,
          userInfo: [NSLocalizedDescriptionKey: "Invalid remote URL"]
        )
      }

      let repo = try Repository.at(URL(fileURLWithPath: vaultPath)).get()
      // SwiftGit2 cannot update an existing remote URL; only add a missing one.
      if (try? repo.remote(named: "origin").get()) == nil {
        try repo.addRemote(named: "origin", url: url).get()
      }

      if initialPush {
        let sig = Signature(name: "md", email: "md@local")
        try repo.add(path: ".").get()
        _ = try? repo.commit(message: "Initial vault commit", signature: sig).get()
        let remote = try repo.remote(named: "origin").get()
        try repo.push(remote: remote, credentials: self.credentials(from: token)).get()
      }
      return self.repoState(repo)
    }
  }
}
