Pod::Spec.new do |s|
  s.name           = 'VaultFfi'
  s.version        = '0.1.0'
  s.summary        = 'Rust engine bridge for the md Expo app.'
  s.description    = 'Expo module over core/vault-ffi (UniFFI): JSON dispatch, vault sessions and their event stream.'
  s.license        = { :type => 'MIT OR Apache-2.0' }
  s.author         = 'md contributors'
  s.homepage       = 'https://github.com/clickCA/md'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://github.com/clickCA/md.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = 'VaultFfiModule.swift', 'VaultFfiGlue.swift',
                   'generated-swift/*.swift'

  # Static Rust library with one slice per iOS device/simulator arch.
  # Built by `make mobile-ffi-ios` on macOS before `pod install`; never
  # committed.
  s.vendored_frameworks = 'nativeFrameworks/VaultFfi.xcframework'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
    # Hand-written module map for the generated UniFFI C header (the
    # generated `vault_ffiFFI.modulemap` name is not discovered by clang).
    'SWIFT_INCLUDE_PATHS' => '"$(PODS_TARGET_SRCROOT)/FFI"',
    'HEADER_SEARCH_PATHS' => '"$(PODS_TARGET_SRCROOT)/FFI"',
  }

  # The app target imports VaultFfi, whose generated Swift imports the
  # clang FFI modules; explicit-module builds must resolve them from the
  # consumer target too.
  s.user_target_xcconfig = {
    'SWIFT_INCLUDE_PATHS' => '"$(inherited) $(PODS_ROOT)/../../modules/vault-ffi/ios/FFI"',
    'HEADER_SEARCH_PATHS' => '"$(inherited) $(PODS_ROOT)/../../modules/vault-ffi/ios/FFI"',
  }

  # The Rust std and engine deps (libgit2, OpenSSL, SQLite) resolve these
  # system libraries at final link time.
  s.libraries = 'c++', 'z', 'resolv', 'iconv'
  s.frameworks = 'Security', 'CoreFoundation', 'SystemConfiguration'
end
