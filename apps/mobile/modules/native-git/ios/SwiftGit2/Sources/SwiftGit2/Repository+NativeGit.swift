//
//  Repository+NativeGit.swift
//  SwiftGit2
//
//  Local additions the native-git Expo module calls on top of upstream
//  SwiftGit2. Kept here (not in the module) so the pod imports one library.
//

import Clibgit2
import Foundation

public enum ResetMode {
	case soft
	case mixed
	case hard

	var gitResetType: git_reset_t {
		switch self {
		case .soft: return GIT_RESET_SOFT
		case .mixed: return GIT_RESET_MIXED
		case .hard: return GIT_RESET_HARD
		}
	}
}

public extension ReferenceType {
	/// Branch-style name for a reference; `Branch` and `TagReference` keep
	/// their own stored `name`.
	var name: String { shortName ?? longName }
}

public extension Repository {
	/// Fetch with credentials, matching the `fetch(_:)` above.
	func fetch(_ remote: Remote, credentials: Credentials) -> Result<(), NSError> {
		var remotePointer: OpaquePointer?
		let lookupResult = git_remote_lookup(&remotePointer, pointer, remote.name)
		guard lookupResult == GIT_OK.rawValue, let remotePointer = remotePointer else {
			return .failure(NSError(gitError: lookupResult, pointOfFailure: "git_remote_lookup"))
		}
		defer { git_remote_free(remotePointer) }

		var options = git_fetch_options()
		let initResult = git_fetch_init_options(&options, UInt32(GIT_FETCH_OPTIONS_VERSION))
		guard initResult == GIT_OK.rawValue else {
			return .failure(NSError(gitError: initResult, pointOfFailure: "git_fetch_init_options"))
		}
		options.callbacks = remoteCallbacks(credentials: credentials)

		let fetchResult = git_remote_fetch(remotePointer, nil, &options, nil)
		guard fetchResult == GIT_OK.rawValue else {
			return .failure(NSError(gitError: fetchResult, pointOfFailure: "git_remote_fetch"))
		}
		return .success(())
	}

	/// Merge a branch tip into HEAD, leaving conflicts in the index and
	/// working tree for the shared resolver.
	func merge(_ branch: Branch) -> Result<(), NSError> {
		var commitPointer: OpaquePointer?
		var oid = branch.oid.oid
		let lookupResult = git_commit_lookup(&commitPointer, pointer, &oid)
		guard lookupResult == GIT_OK.rawValue, let commit = commitPointer else {
			return .failure(NSError(gitError: lookupResult, pointOfFailure: "git_commit_lookup"))
		}
		defer { git_commit_free(commit) }

		var heads: [OpaquePointer?] = [commit]
		let mergeResult = heads.withUnsafeMutableBufferPointer { buffer in
			git_merge(pointer, buffer.baseAddress, 1, nil, nil)
		}
		guard mergeResult == GIT_OK.rawValue else {
			return .failure(NSError(gitError: mergeResult, pointOfFailure: "git_merge"))
		}
		return .success(())
	}

	/// Create a branch at `oid` without checking it out.
	func createBranch(named name: String, oid: OID) -> Result<Branch, NSError> {
		var commitPointer: OpaquePointer?
		var oidValue = oid.oid
		let lookupResult = git_commit_lookup(&commitPointer, pointer, &oidValue)
		guard lookupResult == GIT_OK.rawValue, let commit = commitPointer else {
			return .failure(NSError(gitError: lookupResult, pointOfFailure: "git_commit_lookup"))
		}
		defer { git_commit_free(commit) }

		var referencePointer: OpaquePointer?
		let createResult = git_branch_create(&referencePointer, pointer, name, commit, 0)
		guard createResult == GIT_OK.rawValue, let reference = referencePointer,
			let branch = Branch(reference) else {
			return .failure(NSError(gitError: createResult, pointOfFailure: "git_branch_create"))
		}
		git_reference_free(reference)
		return .success(branch)
	}

	/// Reset HEAD to a commit, optionally discarding index and worktree.
	func reset(to commit: Commit, mode: ResetMode) -> Result<(), NSError> {
		var oid = commit.oid.oid
		var objectPointer: OpaquePointer?
		let lookupResult = git_object_lookup(&objectPointer, pointer, &oid, GIT_OBJECT_COMMIT)
		guard lookupResult == GIT_OK.rawValue, let object = objectPointer else {
			return .failure(NSError(gitError: lookupResult, pointOfFailure: "git_object_lookup"))
		}
		defer { git_object_free(object) }

		let resetResult = git_reset(pointer, object, mode.gitResetType, nil)
		guard resetResult == GIT_OK.rawValue else {
			return .failure(NSError(gitError: resetResult, pointOfFailure: "git_reset"))
		}
		return .success(())
	}

	/// Push the current branch to `remote`.
	func push(remote: Remote, credentials: Credentials) -> Result<(), NSError> {
		var headPointer: OpaquePointer?
		let headResult = git_repository_head(&headPointer, pointer)
		guard headResult == GIT_OK.rawValue, let head = headPointer else {
			return .failure(NSError(gitError: headResult, pointOfFailure: "git_repository_head"))
		}
		defer { git_reference_free(head) }
		guard let headName = git_reference_name(head) else {
			return .failure(NSError(gitError: GIT_ERROR.rawValue, pointOfFailure: "git_reference_name"))
		}

		var remotePointer: OpaquePointer?
		let lookupResult = git_remote_lookup(&remotePointer, pointer, remote.name)
		guard lookupResult == GIT_OK.rawValue, let remotePointer = remotePointer else {
			return .failure(NSError(gitError: lookupResult, pointOfFailure: "git_remote_lookup"))
		}
		defer { git_remote_free(remotePointer) }

		var options = git_push_options()
		let initResult = git_push_init_options(&options, UInt32(GIT_PUSH_OPTIONS_VERSION))
		guard initResult == GIT_OK.rawValue else {
			return .failure(NSError(gitError: initResult, pointOfFailure: "git_push_init_options"))
		}
		options.callbacks = remoteCallbacks(credentials: credentials)

		let refspec = "\(String(cString: headName)):\(String(cString: headName))"
		var refspecPointer = UnsafeMutablePointer<Int8>(mutating: (refspec as NSString).utf8String)
		var refspecs = withUnsafeMutablePointer(to: &refspecPointer) {
			git_strarray(strings: $0, count: 1)
		}

		let pushResult = git_remote_push(remotePointer, &refspecs, &options)
		guard pushResult == GIT_OK.rawValue else {
			return .failure(NSError(gitError: pushResult, pointOfFailure: "git_remote_push"))
		}
		return .success(())
	}

	/// Add a remote; SwiftGit2 only looks them up.
	func addRemote(named name: String, url: URL) -> Result<Remote, NSError> {
		var remotePointer: OpaquePointer?
		let createResult = git_remote_create(&remotePointer, pointer, name, url.absoluteString)
		guard createResult == GIT_OK.rawValue, let remote = remotePointer else {
			return .failure(NSError(gitError: createResult, pointOfFailure: "git_remote_create"))
		}
		defer { git_remote_free(remote) }
		return .success(Remote(remote))
	}
}

private func remoteCallbacks(credentials: Credentials) -> git_remote_callbacks {
	var callbacks = git_remote_callbacks()
	git_remote_init_callbacks(&callbacks, UInt32(GIT_REMOTE_CALLBACKS_VERSION))
	callbacks.credentials = credentialsCallback
	callbacks.payload = credentials.toPointer()
	return callbacks
}
