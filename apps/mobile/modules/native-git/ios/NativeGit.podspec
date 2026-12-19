Pod::Spec.new do |s|
  s.name           = 'NativeGit'
  s.version        = '0.1.0'
  s.summary        = 'Native Git bridge for iOS'
  s.homepage       = 'https://github.com'
  s.license        = 'MIT'
  s.author         = 'git-notes'
  s.source         = { :git => '' }
  s.platforms      = { :ios => '15.1' }
  s.source_files   = '**/*.{h,m,swift}'

  s.dependency 'ExpoModulesCore'
  # SwiftGit2 is a thin Swift wrapper over libgit2. Pin the tag you vendor;
  # 0.8.0 does not expose rebase, so pullRebase falls back to fetch+merge there.
  s.dependency 'SwiftGit2', '~> 0.8.0'
end
