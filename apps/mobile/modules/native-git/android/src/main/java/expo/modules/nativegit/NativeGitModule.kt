package expo.modules.nativegit

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.eclipse.jgit.api.CreateBranchCommand
import org.eclipse.jgit.api.Git
import org.eclipse.jgit.api.RebaseCommand
import org.eclipse.jgit.api.ResetCommand
import org.eclipse.jgit.lib.BranchTrackingStatus
import org.eclipse.jgit.lib.Constants
import org.eclipse.jgit.lib.PersonIdent
import org.eclipse.jgit.lib.RefUpdate
import org.eclipse.jgit.lib.Repository
import org.eclipse.jgit.lib.RepositoryState
import org.eclipse.jgit.revwalk.RevWalk
import org.eclipse.jgit.transport.RefSpec
import org.eclipse.jgit.treewalk.TreeWalk
import org.eclipse.jgit.transport.URIish
import org.eclipse.jgit.transport.UsernamePasswordCredentialsProvider
import java.io.File

class NativeGitModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("NativeGit")

    AsyncFunction("getRepoState") { vaultPath: String ->
      withGit(vaultPath) { git -> repoState(git) }
    }

    // Last committed version of one file, used by the mobile diff viewer.
    // Returns null for untracked files or a repository with no commits yet.
    AsyncFunction("readFileAtHead") { vaultPath: String, relPath: String ->
      requireVaultRelativePath(relPath)
      withGit(vaultPath) { git ->
        val repo = git.repository
        val headId = repo.resolve(Constants.HEAD) ?: return@withGit null
        val treeId = RevWalk(repo).use { walk -> walk.parseTree(headId) }
          ?: return@withGit null
        val treeWalk = TreeWalk.forPath(repo, relPath, treeId)
          ?: return@withGit null
        treeWalk.use { walk ->
          val bytes = repo.open(walk.getObjectId(0), Constants.OBJ_BLOB).cachedBytes
          String(bytes, Charsets.UTF_8)
        }
      }
    }

    AsyncFunction("fetch") { vaultPath: String, token: String ->
      withGit(vaultPath) { git ->
        git.fetch()
          .setRemote("origin")
          .setCredentialsProvider(credentials(token))
          .call()
        repoState(git)
      }
    }

    AsyncFunction("pullRebase") { vaultPath: String, token: String ->
      withGit(vaultPath) { git ->
        git.pull()
          .setRemote("origin")
          .setRebase(true)
          .setCredentialsProvider(credentials(token))
          .call()
        // A stopped rebase leaves conflict markers on disk; repoState reports
        // them, and the shared conflict resolver takes over.
        repoState(git)
      }
    }

    AsyncFunction("commitAndPush") { vaultPath: String, message: String, token: String ->
      withGit(vaultPath) { git ->
        git.add().addFilepattern(".").call()
        git.add().setUpdate(true).addFilepattern(".").call()
        // The search index cache is device-local; never let it into a commit
        // even if the vault's own .gitignore does not mention it.
        if (git.repository.resolve(Constants.HEAD) != null) {
          git.reset().addPath(".app-cache/vault-index.json").call()
        }

        if (git.status().call().hasUncommittedChanges()) {
          commit(git, message.ifBlank { "Update notes" })
        }

        // Local-only vaults have no origin yet; pushing would just fail.
        if (git.repository.config.getString("remote", "origin", "url") != null) {
          val branch = git.repository.branch ?: "main"
          git.push()
            .setRemote("origin")
            .setRefSpecs(RefSpec("refs/heads/$branch:refs/heads/$branch"))
            .setCredentialsProvider(credentials(token))
            .call()
        }

        repoState(git)
      }
    }

    AsyncFunction("checkoutBranch") { vaultPath: String, branch: String, autoStash: Boolean ->
      withGit(vaultPath) { git ->
        if (autoStash && !git.status().call().isClean) {
          git.stashCreate().setIncludeUntracked(true).call()
        }

        val localExists = git.branchList().call().any { it.name == "refs/heads/$branch" }
        if (localExists) {
          git.checkout().setName(branch).call()
        } else {
          git.checkout()
            .setCreateBranch(true)
            .setName(branch)
            .setUpstreamMode(CreateBranchCommand.SetupUpstreamMode.TRACK)
            .setStartPoint("origin/$branch")
            .call()
        }
        repoState(git)
      }
    }

    AsyncFunction("createBranch") { vaultPath: String, branch: String ->
      withGit(vaultPath) { git ->
        val repo = git.repository
        val refName = "refs/heads/$branch"
        require(Repository.isValidRefName(refName)) { "Invalid branch name: $branch" }
        if (repo.resolve(Constants.HEAD) == null) {
          // Unborn branch (no commits yet): there is no commit to fork from, so
          // point HEAD at the new branch instead of checking one out.
          val result = repo.updateRef(Constants.HEAD).link(refName)
          require(
            result == RefUpdate.Result.NEW ||
              result == RefUpdate.Result.FORCED ||
              result == RefUpdate.Result.NO_CHANGE
          ) { "Could not create branch $branch: $result" }
        } else {
          git.checkout().setCreateBranch(true).setName(branch).call()
        }
        repoState(git)
      }
    }

    AsyncFunction("markResolved") { vaultPath: String, relPath: String, content: String ->
      requireVaultRelativePath(relPath)
      val file = safeVaultFile(vaultPath, relPath)
      file.parentFile?.mkdirs()
      file.writeText(content)

      withGit(vaultPath) { git ->
        git.add().addFilepattern(relPath).call()
        null
      }
    }

    AsyncFunction("continueRebaseOrMerge") { vaultPath: String ->
      withGit(vaultPath) { git ->
        val state = git.repository.repositoryState
        when {
          state.isRebasing() ->
            git.rebase().setOperation(RebaseCommand.Operation.CONTINUE).call()
          state == RepositoryState.MERGING || state == RepositoryState.MERGING_RESOLVED ->
            commit(git, "Resolve merge conflicts")
        }
        repoState(git)
      }
    }

    AsyncFunction("abortRebaseOrMerge") { vaultPath: String ->
      withGit(vaultPath) { git ->
        val state = git.repository.repositoryState
        when {
          state.isRebasing() ->
            git.rebase().setOperation(RebaseCommand.Operation.ABORT).call()
          state == RepositoryState.MERGING || state == RepositoryState.MERGING_RESOLVED ->
            git.reset().setMode(ResetCommand.ResetType.HARD).call()
        }
        repoState(git)
      }
    }

    AsyncFunction("getRemoteUrl") { vaultPath: String ->
      withGit(vaultPath) { git ->
        git.repository.config.getString("remote", "origin", "url")
      }
    }

    AsyncFunction("setRemoteUrl") { vaultPath: String, remoteUrl: String, token: String, initialPush: Boolean ->
      val safeUrl = validateRemoteUrl(remoteUrl, token)
      withGit(vaultPath) { git ->
        val repo = git.repository
        val remoteExists = git.remoteList().call().any { it.name == "origin" }
        if (remoteExists) {
          git.remoteSetUrl().setRemoteName("origin").setRemoteUri(URIish(safeUrl)).call()
        } else {
          git.remoteAdd().setName("origin").setUri(URIish(safeUrl)).call()
        }

        if (initialPush) {
          // "Commit & push my notes now" must include uncommitted notes even
          // when the vault already has earlier commits, not just a first commit.
          val hasHead = repo.resolve(Constants.HEAD) != null
          git.add().addFilepattern(".").call()
          if (hasHead) {
            git.add().setUpdate(true).addFilepattern(".").call()
            git.reset().addPath(".app-cache/vault-index.json").call()
          }
          val dirty = git.status().call().hasUncommittedChanges()
          if (!hasHead) {
            commit(git, "Initial vault commit")
          } else if (dirty) {
            commit(git, "Update notes")
          }

          val branch = repo.branch ?: "main"
          git.push()
            .setRemote("origin")
            .setRefSpecs(RefSpec("refs/heads/$branch:refs/heads/$branch"))
            .setCredentialsProvider(credentials(token))
            .call()

          // Track origin/<branch> so ahead/behind works immediately.
          val config = repo.config
          config.setString("branch", branch, "remote", "origin")
          config.setString("branch", branch, "merge", "refs/heads/$branch")
          config.save()
        }

        repoState(git)
      }
    }

    AsyncFunction("cloneRepo") { url: String, targetPath: String, token: String ->
      val safeUrl = validateRemoteUrl(url, token)
      val target = File(targetPath)
      if (File(target, ".git").exists()) {
        withGit(targetPath) { git -> repoState(git) }
      } else {
        target.mkdirs()
        require(target.list()?.isEmpty() != false) {
          "Target folder is not empty: $targetPath"
        }
        Git.cloneRepository()
          .setURI(safeUrl)
          .setDirectory(target)
          .setCredentialsProvider(credentials(token))
          .call()
          .use { git -> repoState(git) }
      }
    }

    AsyncFunction("initLocalRepo") { targetPath: String ->
      val target = File(targetPath)
      target.mkdirs()
      if (File(target, ".git").exists()) {
        withGit(targetPath) { git -> repoState(git) }
      } else {
        Git.init()
          .setDirectory(target)
          .setInitialBranch("main")
          .call()
          .use { git -> repoState(git) }
      }
    }
  }

  private fun credentials(token: String): UsernamePasswordCredentialsProvider? =
    if (token.isBlank()) null else UsernamePasswordCredentialsProvider("git", token)

  /**
   * Mirrors packages/core/src/remote-url.ts: HTTPS without embedded credentials,
   * plus anonymous git:// for local test remotes. A token never travels over
   * plaintext or gets written into the remote URL.
   */
  private fun validateRemoteUrl(remoteUrl: String, token: String): String {
    val url = remoteUrl.trim()
    val scheme = url.substringBefore("://", "").lowercase()
    require(scheme == "https" || scheme == "git") {
      "Use an https:// repository URL. md only sends your GitHub token over HTTPS."
    }
    val rest = url.substringAfter("://", "")
    val authority = rest.split('/', '?', '#').first()
    require(authority.isNotEmpty() && !rest.any { it.isWhitespace() }) {
      "That doesn’t look like a repository URL. Copy the HTTPS URL from GitHub, like https://github.com/you/notes.git."
    }
    require(!authority.contains("@")) {
      "Remove the username or token from the URL — md sends your token separately."
    }
    require(scheme != "git" || token.isBlank()) {
      "Tokens are only sent over HTTPS. Leave the token blank for a git:// test remote."
    }
    return url
  }

  private fun requireVaultRelativePath(relPath: String) {
    require(relPath.isNotEmpty() && !relPath.startsWith("/") && !relPath.contains('\\')) {
      "Invalid vault path: $relPath"
    }
    require(relPath.split('/').none { it == ".." || it == "." || it.isEmpty() }) {
      "Invalid vault path: $relPath"
    }
  }

  /** Resolves a vault-relative path and rejects symlink/.. escapes out of the vault. */
  private fun safeVaultFile(vaultPath: String, relPath: String): File {
    val root = File(vaultPath).canonicalFile
    val target = File(root, relPath).canonicalFile
    require(target.path.startsWith(root.path + File.separator)) {
      "Path escapes the vault: $relPath"
    }
    return target
  }

  private fun identity() = PersonIdent("md", "md@local")

  private fun commit(git: Git, message: String) {
    val ident = identity()
    git.commit()
      .setMessage(message)
      .setAuthor(ident)
      .setCommitter(ident)
      .call()
  }

  /**
   * Keeps the `.app-cache/` search index out of `git status` and `git add .`
   * through the repo-local exclude file, without touching the tracked
   * `.gitignore` of synced vaults.
   */
  private fun ensureExcludes(repo: Repository) {
    val exclude = File(repo.directory, "info/exclude")
    exclude.parentFile?.mkdirs()
    val current = if (exclude.exists()) exclude.readText() else ""
    if (current.lineSequence().any { it.trim() == ".app-cache/" || it.trim() == ".app-cache" }) return
    val separator = if (current.isEmpty() || current.endsWith("\n")) "" else "\n"
    exclude.writeText(current + separator + "# md search index cache\n.app-cache/\n")
  }

  private fun <T> withGit(vaultPath: String, block: (Git) -> T): T =
    Git.open(File(vaultPath)).use { git ->
      ensureExcludes(git.repository)
      block(git)
    }

  private fun RepositoryState.isRebasing(): Boolean = name.startsWith("REBASING")

  private fun repoState(git: Git): Map<String, Any> {
    val repo = git.repository
    val branch = repo.branch ?: "main"
    val branches = git.branchList().call().map { Repository.shortenRefName(it.name) }
    val status = git.status().call()

    val seen = linkedMapOf<String, String>()
    fun record(path: String, code: String) {
      // Hidden files (.gitignore, .gitattributes, .app-cache, .DS_Store, …) are
      // not notes: keep them out of the change badge, changed list and diffs.
      if (path.split('/').any { it.startsWith(".") }) return
      val previous = seen[path]
      seen[path] = when {
        previous == "C" || code == "C" -> "C"
        previous == "U" || code == "U" -> "U"
        else -> "M"
      }
    }

    status.conflicting.forEach { record(it, "C") }
    status.untracked.forEach { record(it, "U") }
    status.added.forEach { record(it, "U") }
    status.modified.forEach { record(it, "M") }
    status.changed.forEach { record(it, "M") }
    status.removed.forEach { record(it, "M") }
    status.missing.forEach { record(it, "M") }

    val changes = seen.map { (path, code) -> mapOf("path" to path, "status" to code) }
    val tracking = BranchTrackingStatus.of(repo, branch)
    val state = repo.repositoryState

    return mapOf(
      "branch" to branch,
      "branches" to branches,
      "ahead" to (tracking?.aheadCount ?: 0),
      "behind" to (tracking?.behindCount ?: 0),
      "changes" to changes,
      "hasConflicts" to (
        status.conflicting.isNotEmpty() ||
          state.isRebasing() ||
          state == RepositoryState.MERGING ||
          state == RepositoryState.MERGING_RESOLVED
        )
    )
  }
}
