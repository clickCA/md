# native-git

Expo module backing `NativeGitPort` on Android with JGit. `index.ts` is the JS
surface and `android/` the Kotlin implementation.

- JGit `6.10.1.202505221210-r` (Java 11-compatible line; newer majors need Java 17+).
- The module writes `.app-cache/` into `.git/info/exclude`, resets the cache
  path before staging, and validates remote URLs and vault-relative paths.
- Remote URLs: `https://` without embedded credentials, or anonymous `git://`
  for local test remotes. Tokens are passed to JGit out-of-band, never stored
  in `.git/config`.
