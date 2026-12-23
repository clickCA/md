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
  s.exclude_files  = 'SwiftGit2/**'

  s.dependency 'ExpoModulesCore'

  # SwiftGit2 has no CocoaPod and no upstream Swift package manifest, so it is
  # vendored as the local Swift package in ./SwiftGit2 (libgit2 comes from the
  # pinned static-libgit2 xcframework). React Native supplies spm_dependency.
  unless defined?(spm_dependency)
    require File.join(
      File.dirname(`node --print "require.resolve('react-native/package.json')"`.strip),
      'scripts/react_native_pods'
    )
  end
  spm_dependency(
    s,
    url: File.expand_path('SwiftGit2', __dir__),
    requirement: { kind: 'upToNextMajorVersion', minimumVersion: '0.6.0' },
    products: ['SwiftGit2']
  )
end
