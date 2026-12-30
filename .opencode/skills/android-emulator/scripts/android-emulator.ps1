#requires -Version 7.0
<#
.SYNOPSIS
  Drive a real Android app on a local emulator: build, install, input, assert, screenshot, inspect.

.DESCRIPTION
  Dot-source this file once per shell:

      . .\.opencode\skills\android-emulator\scripts\android-emulator.ps1

  It auto-detects the Android SDK, a JDK (Android Studio JBR), Node (fnm) and
  pnpm, then exposes the helpers below. Every command targets one device
  (`-Serial`, default `emulator-5554`).

  Typical loop:
      Build-AndroidApk                 # release APK (bundles JS, no Metro needed)
      Start-Emulator                   # cold boot, waits for sys.boot_completed
      Install-Apk -Path $apk -Fresh    # -Fresh wipes app data (onboarding)
      Start-App -ClearLogs             # force-stop + launch launcher intent
      Wait-Text 'Open drawer'
      Shot '01-home'                   # -> path of a PNG you can open with the read tool
      Swipe 2 2050 520 2050 280        # left-edge pull; then assert + Shot again
      Get-CrashLog
      Stop-AndroidTestSession -Force

  See ../SKILL.md for the workflow, ../references/testing-playbook.md for the
  general scenario method and ../references/md-scenarios.md for the md app's
  screens, labels, coordinates and flows.

.NOTES
  Parameters can be set once by dot-sourcing with arguments:
      . .\android-emulator.ps1 -Package com.example.app -Avd Pixel_9
  or through environment variables MD_ANDROID_SERIAL, MD_ANDROID_AVD,
  MD_ANDROID_PACKAGE and MD_REPO_ROOT.

  RepoRoot is auto-detected by walking up from the current directory looking
  for `apps/mobile/android/gradlew.bat`; pass -RepoRoot when testing from
  elsewhere (for example when this skill is installed globally).
#>
param(
  [string]$Serial = $(if ($env:MD_ANDROID_SERIAL) { $env:MD_ANDROID_SERIAL } else { 'emulator-5554' }),
  [string]$Avd = $(if ($env:MD_ANDROID_AVD) { $env:MD_ANDROID_AVD } else { 'Pixel_9' }),
  [string]$Package = $(if ($env:MD_ANDROID_PACKAGE) { $env:MD_ANDROID_PACKAGE } else { 'com.clickca.md' }),
  [string]$RepoRoot = $env:MD_REPO_ROOT,
  [string]$WorkDir = (Join-Path $env:TEMP 'opencode\android-test'),
  [int]$BootTimeoutSec = 180
)

$script:Serial = $Serial
$script:Avd = $Avd
$script:Package = $Package
$script:WorkDir = $WorkDir
$script:ShotDir = Join-Path $WorkDir 'shots'
$script:LogDir = Join-Path $WorkDir 'logs'
New-Item -ItemType Directory -Force -Path $script:ShotDir, $script:LogDir | Out-Null

$script:Adb = 'adb'
$script:EmulatorExe = $null
$script:Gradle = $null
$script:RepoRoot = $null

function Resolve-RepoRoot {
  param([string]$Hint)
  $candidates = [System.Collections.Generic.List[string]]::new()
  if ($Hint) { $candidates.Add((Resolve-Path -LiteralPath $Hint -ErrorAction SilentlyContinue | ForEach-Object { $_.Path })) }
  $dir = (Get-Location).Path
  while ($dir) {
    $candidates.Add($dir)
    $parent = Split-Path -Parent $dir
    if ($parent -eq $dir) { break }
    $dir = $parent
  }
  # Skill lives at <repo>/.opencode/skills/android-emulator/scripts
  $candidates.Add((Join-Path $PSScriptRoot '..\..\..\..' | Resolve-Path -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }))
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path (Join-Path $candidate 'apps\mobile\android\gradlew.bat'))) {
      return (Resolve-Path -LiteralPath $candidate).Path
    }
  }
  # No checkout yet (e.g. before the first prebuild): use the skill's repo.
  $fallback = Join-Path $PSScriptRoot '..\..\..\..' | Resolve-Path -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }
  if ($fallback) { return $fallback }
  return (Get-Location).Path
}

function Initialize-AndroidEnv {
  $sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
  if (Test-Path $sdk) {
    $env:ANDROID_HOME = $sdk
    if (-not $env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT = $sdk }
  }

  $front = [System.Collections.Generic.List[string]]::new()
  foreach ($dir in @(
      (Join-Path $sdk 'platform-tools'),
      (Join-Path $sdk 'emulator'),
      (Join-Path $env:LOCALAPPDATA 'pnpm\bin')
    )) {
    if ((Test-Path $dir) -and ($env:PATH -notlike "*$dir*")) { $front.Add($dir) }
  }

  if (-not $env:JAVA_HOME -or -not (Test-Path (Join-Path $env:JAVA_HOME 'bin\java.exe'))) {
    foreach ($candidate in @(
        'C:\Program Files\Android\Android Studio\jbr',
        'C:\Program Files\Eclipse Adoptium\jdk-21*',
        'C:\Program Files\Java\jdk-21*',
        'C:\Program Files\Java\jdk-17*'
      )) {
      $found = Get-Item $candidate -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($found -and (Test-Path (Join-Path $found.FullName 'bin\java.exe'))) {
        $env:JAVA_HOME = $found.FullName
        break
      }
    }
  }
  if ($env:JAVA_HOME) {
    $javaBin = Join-Path $env:JAVA_HOME 'bin'
    if ((Test-Path $javaBin) -and ($env:PATH -notlike "*$javaBin*")) { $front.Insert(0, $javaBin) }
  }

  # Node via fnm (winget install keeps versions under %APPDATA%\fnm\node-versions).
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    $nodeRoot = Join-Path $env:APPDATA 'fnm\node-versions'
    if (Test-Path $nodeRoot) {
      $latest = Get-ChildItem $nodeRoot -Directory |
        Where-Object { Test-Path (Join-Path $_.FullName 'installation\node.exe') } |
        Sort-Object { try { [version]($_.Name.TrimStart('v')) } catch { [version]'0.0.0' } } |
        Select-Object -Last 1
      if ($latest) { $front.Add((Join-Path $latest.FullName 'installation')) }
    }
  }

  if ($front.Count -gt 0) { $env:PATH = ($front -join ';') + ';' + $env:PATH }
  $env:EXPO_NO_TELEMETRY = '1'

  $adbPath = Join-Path $sdk 'platform-tools\adb.exe'
  $script:Adb = if (Test-Path $adbPath) { $adbPath } else { 'adb' }
  $script:EmulatorExe = Join-Path $sdk 'emulator\emulator.exe'
}

# ---------------------------------------------------------------------------
# Low-level adb
# ---------------------------------------------------------------------------

function Invoke-Adb {
  # Forwards every argument to adb for the selected device: Invoke-Adb shell wm size
  & $script:Adb -s $script:Serial @args
}

function Get-DeviceInfo {
  $model = (Invoke-Adb shell getprop ro.product.model | Out-String).Trim()
  $release = (Invoke-Adb shell getprop ro.build.version.release | Out-String).Trim()
  $sdk = (Invoke-Adb shell getprop ro.build.version.sdk | Out-String).Trim()
  $size = ((Invoke-Adb shell wm size | Out-String).Trim() -replace 'Physical size:\s*', '')
  $density = ((Invoke-Adb shell wm density | Out-String).Trim() -replace 'Physical density:\s*', '')
  $nav = (Invoke-Adb shell settings get secure navigation_mode | Out-String).Trim()
  [pscustomobject]@{
    Model          = $model
    Android        = $release
    Api            = $sdk
    Size           = $size
    Density        = $density
    NavigationMode = $nav
  }
}

function Get-ForegroundPackage {
  $dump = (Invoke-Adb shell dumpsys activity activities | Out-String)
  $m = [regex]::Match($dump, '(?:topResumedActivity|mResumedActivity|ResumedActivity)[^\n]*?([A-Za-z0-9_.]+)\/(?:[A-Za-z0-9_.$]+)')
  if ($m.Success) { return $m.Groups[1].Value }
  return $null
}

# ---------------------------------------------------------------------------
# Emulator lifecycle
# ---------------------------------------------------------------------------

function Test-DeviceOnline {
  $devices = & $script:Adb devices 2>$null
  return [bool]($devices | Where-Object { $_ -match "^$([regex]::Escape($script:Serial))\s+device\b" })
}

function Start-Emulator {
  <#
    Starts the AVD and waits until Android has booted.
    Cold boot (`-no-snapshot-load`) is the default: restored snapshots can come
    back with adb stuck `offline` when the adb server was restarted.
  #>
  param([switch]$UseSnapshot, [int]$TimeoutSec = $script:BootTimeoutSec)

  if (Test-DeviceOnline) {
    $boot = (Invoke-Adb shell getprop sys.boot_completed 2>$null | Out-String).Trim()
    if ($boot -eq '1') { Write-Host "Emulator $($script:Serial) already online"; return $true }
  }
  if (-not (Test-Path $script:EmulatorExe)) {
    throw "Android emulator not found at $($script:EmulatorExe). Install it via Android Studio's SDK Manager."
  }
  & $script:Adb start-server 2>$null | Out-Null

  $emuArgs = @('-avd', $script:Avd, '-no-boot-anim', '-netdelay', 'none', '-netspeed', 'full')
  if (-not $UseSnapshot) { $emuArgs += '-no-snapshot-load' }
  Start-Process -FilePath $script:EmulatorExe -ArgumentList $emuArgs | Out-Null

  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $TimeoutSec) {
    if (Test-DeviceOnline) {
      $boot = (Invoke-Adb shell getprop sys.boot_completed 2>$null | Out-String).Trim()
      if ($boot -eq '1') {
        Write-Host "Emulator $($script:Avd) booted in $([math]::Round($sw.Elapsed.TotalSeconds))s"
        return $true
      }
    }
    Start-Sleep -Seconds 2
  }
  throw "Emulator $($script:Avd) did not finish booting within ${TimeoutSec}s (check for a stale 'offline' entry in 'adb devices')."
}

function Stop-Emulator {
  param([switch]$Force)
  if (Test-DeviceOnline) {
    & $script:Adb -s $script:Serial emu kill 2>$null | Out-Null
    $sw = [Diagnostics.Stopwatch]::StartNew()
    while ($sw.Elapsed.TotalSeconds -lt 20 -and (Test-DeviceOnline)) { Start-Sleep -Seconds 1 }
  }
  if ($Force) {
    Get-Process qemu-system-x86_64, emulator -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  }
}

function Stop-AndroidTestSession {
  <# Ends the whole test session: emulator, stray Gradle/Java daemons and the adb server. #>
  param([switch]$Force)
  Stop-Emulator -Force:$Force
  Get-Process java -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  & $script:Adb kill-server 2>$null | Out-Null
}

# ---------------------------------------------------------------------------
# Build / install / launch
# ---------------------------------------------------------------------------

function Build-AndroidApk {
  <#
    Builds <RepoRoot>/apps/mobile (:app) with Gradle and returns the APK path.
    Output is logged to <WorkDir>\logs\gradle-<mode>.log and only the result
    lines are printed, to keep tool output small.
  #>
  param(
    [ValidateSet('Release', 'Debug')][string]$Mode = 'Release',
    [string]$Abis = 'arm64-v8a,x86_64',
    [switch]$Prebuild
  )

  $script:Gradle = Join-Path $script:RepoRoot 'apps\mobile\android\gradlew.bat'
  Push-Location $script:RepoRoot
  try {
    if ($Prebuild -or -not (Test-Path $script:Gradle)) {
      if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        throw 'pnpm is not on PATH; cannot run expo prebuild.'
      }
      Write-Host 'Running expo prebuild (clean)...'
      & pnpm --filter @md/mobile exec expo prebuild --platform android --clean --no-install
      if ($LASTEXITCODE -ne 0) { throw "expo prebuild failed with exit code $LASTEXITCODE" }
    }
    if (-not (Test-Path $script:Gradle)) { throw "Gradle wrapper not found at $($script:Gradle)" }

    $log = Join-Path $script:LogDir "gradle-$($Mode.ToLower()).log"
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $exitCode = 1
    # Local test builds use the throwaway debug key unless a real release
    # keystore is configured; published releases are signed by the Release workflow.
    if ($Mode -eq 'Release' -and -not $env:ANDROID_KEYSTORE_FILE) {
      $env:MD_ALLOW_DEBUG_SIGNING = '1'
    }
    Push-Location (Join-Path $script:RepoRoot 'apps\mobile\android')
    try {
      $gradleOutput = & $script:Gradle "assemble$Mode" "-PreactNativeArchitectures=$Abis" --console=plain 2>&1 |
        Tee-Object -FilePath $log
      $exitCode = $LASTEXITCODE
      $gradleOutput |
        Select-String -Pattern 'BUILD (SUCCESSFUL|FAILED)|FAILURE|What went wrong|^e: |ERROR:|error:' |
        Select-Object -Last 12 |
        ForEach-Object { Write-Host $_.Line }
    } finally {
      Pop-Location
    }
    if ($exitCode -ne 0) {
      throw "gradlew assemble$Mode failed (exit $exitCode). Full log: $log"
    }

    $lower = $Mode.ToLower()
    $apk = Join-Path $script:RepoRoot "apps\mobile\android\app\build\outputs\apk\$lower\app-$lower.apk"
    if (-not (Test-Path $apk)) { throw "APK not found at $apk (see $log)" }
    Write-Host "BUILD OK in $([math]::Round($sw.Elapsed.TotalSeconds))s"
    return $apk
  } finally {
    Pop-Location
  }
}

function Install-Apk {
  <#
    Installs an APK with `adb install -r`. -Fresh uninstalls first (wipes app
    data: good for testing onboarding from scratch).
  #>
  param(
    [Parameter(Mandatory)][string]$Path,
    [switch]$Fresh
  )
  if (-not (Test-Path $Path)) { throw "APK not found: $Path" }
  if ($Fresh) {
    & $script:Adb -s $script:Serial uninstall $script:Package 2>$null | Out-Null
  }
  $out = & $script:Adb -s $script:Serial install -r $Path 2>&1 | Select-Object -Last 2
  $out | ForEach-Object { Write-Host $_ }
  if (($out -join "`n") -notmatch 'Success') { throw "adb install failed for $Path" }
}

function Start-App {
  <#
    Force-stops the package (clean launch) and starts its launcher activity.
    -ClearLogs clears logcat first so crash checks only show this run.
  #>
  param([switch]$ClearLogs)
  Invoke-Adb shell am force-stop $script:Package | Out-Null
  if ($ClearLogs) { Clear-Logs }
  Invoke-Adb shell monkey -p $script:Package -c android.intent.category.LAUNCHER 1 2>$null | Out-Null
}

function Stop-App {
  Invoke-Adb shell am force-stop $script:Package | Out-Null
}

# ---------------------------------------------------------------------------
# UI tree: read state, find nodes, tap by label
# ---------------------------------------------------------------------------

function Get-UiXml {
  <#
    Returns the current accessibility tree as [xml]. uiautomator refuses to
    dump while the UI is animating or the app is busy, so retry a few times
    and never reuse an older dump.
  #>
  for ($i = 0; $i -lt 6; $i++) {
    $raw = (& $script:Adb -s $script:Serial exec-out uiautomator dump /dev/tty 2>$null) -join ''
    $start = $raw.IndexOf('<?xml')
    if ($start -ge 0) {
      $end = $raw.LastIndexOf('</hierarchy>')
      if ($end -gt $start) {
        $doc = $raw.Substring($start, $end - $start + 12)
        try { return [xml]$doc } catch { }
      }
    }
    Start-Sleep -Milliseconds 800
  }
  throw 'uiautomator dump failed (device offline, screen off, or UI never idled)'
}

function Show-Ui {
  <# Prints every node that has visible text or a content-desc, with bounds. #>
  $xml = Get-UiXml
  $xml.SelectNodes('//node') | Where-Object { $_.text -or $_.'content-desc' } | ForEach-Object {
    $label = if ($_.text) { $_.text } else { '[' + $_.'content-desc' + ']' }
    '{0,-26} {1,-72} {2}' -f $_.bounds, ($label -replace "`n", ' '), ([string]$_.class).Replace('android.widget.', '')
  }
}

function Get-NodeCenter {
  param([Parameter(Mandatory)]$Node)
  $m = [regex]::Match([string]$Node.bounds, '\[(\d+),(\d+)\]\[(\d+),(\d+)\]')
  if (-not $m.Success) { throw "Node has no bounds: $($Node.bounds)" }
  return @{
    x = [int](([int64]$m.Groups[1].Value + [int64]$m.Groups[3].Value) / 2)
    y = [int](([int64]$m.Groups[2].Value + [int64]$m.Groups[4].Value) / 2)
  }
}

function Find-UiNode {
  <# Returns the first node whose text or content-desc matches $Text (substring unless -Exact). #>
  param([Parameter(Mandatory)][string]$Text, [switch]$Exact)
  $xml = Get-UiXml
  return $xml.SelectNodes('//node') | Where-Object {
    $t = "$($_.text)$($_.'content-desc')"
    if ($Exact) { $t -ceq $Text } else { $t.Contains($Text) }
  } | Select-Object -First 1
}

function Has-Text {
  param([Parameter(Mandatory)][string]$Text, [switch]$Exact)
  try { return [bool](Find-UiNode -Text $Text -Exact:$Exact) } catch { return $false }
}

function Wait-Text {
  param([Parameter(Mandatory)][string]$Text, [double]$Seconds = 20, [switch]$Exact)
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $Seconds) {
    try { if (Has-Text -Text $Text -Exact:$Exact) { return $true } } catch { }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Wait-No-Text {
  param([Parameter(Mandatory)][string]$Text, [double]$Seconds = 10, [switch]$Exact)
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $Seconds) {
    try { if (-not (Has-Text -Text $Text -Exact:$Exact)) { return $true } } catch { }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Tap-Text {
  <#
    Taps the first node whose text or content-desc contains $Text. Polls up to
    WaitSec for the node so it also works right after a screen transition.
    Returns $true when tapped.
  #>
  param([Parameter(Mandatory)][string]$Text, [switch]$Exact, [double]$WaitSec = 3)
  $sw = [Diagnostics.Stopwatch]::StartNew()
  do {
    try {
      $node = Find-UiNode -Text $Text -Exact:$Exact
      if ($node) {
        $c = Get-NodeCenter $node
        Tap-Point $c.x $c.y
        return $true
      }
    } catch { }
    if ($sw.Elapsed.TotalSeconds -ge $WaitSec) { break }
    Start-Sleep -Milliseconds 350
  } while ($true)
  return $false
}

function Tap-Point {
  param([Parameter(Mandatory)][int]$X, [Parameter(Mandatory)][int]$Y)
  Invoke-Adb shell input tap $X $Y | Out-Null
}

function Swipe {
  <# Swipe from (X1,Y1) to (X2,Y2) over DurationMs milliseconds. #>
  param(
    [Parameter(Mandatory)][int]$X1, [Parameter(Mandatory)][int]$Y1,
    [Parameter(Mandatory)][int]$X2, [Parameter(Mandatory)][int]$Y2,
    [int]$DurationMs = 280
  )
  Invoke-Adb shell input swipe $X1 $Y1 $X2 $Y2 $DurationMs | Out-Null
}

function Type-Text {
  <#
    Types into the focused field. `adb input text` is ASCII only; spaces become
    %s, shell metacharacters are escaped. Tap the field first.
  #>
  param([Parameter(Mandatory)][AllowEmptyString()][string]$Text)
  $escaped = $Text -replace '([\\&<>()|;^*$`"''%#])', '\$1' -replace ' ', '%s'
  Invoke-Adb shell input text $escaped | Out-Null
}

function Clear-FocusedText {
  <# Deletes up to $Chars characters before the cursor in the focused field. #>
  param([int]$Chars = 40)
  $codes = @('KEYCODE_MOVE_END') + @(1..$Chars | ForEach-Object { 'KEYCODE_DEL' })
  Invoke-Adb shell input keyevent @codes | Out-Null
}

function Key-Event {
  <# e.g. Key-Event KEYCODE_ENTER, Key-Event KEYCODE_HOME. #>
  param([Parameter(Mandatory)][string]$Key)
  Invoke-Adb shell input keyevent $Key | Out-Null
}

function Press-Back {
  Key-Event KEYCODE_BACK
}

# ---------------------------------------------------------------------------
# Screenshots
# ---------------------------------------------------------------------------

function Shot {
  <#
    Captures the screen and pulls the PNG to <ShotDir>\<Name>.png.
    Prints and returns the local path; open that path with the read tool to
    actually look at the frame (layout, icons, clipping, contrast).
  #>
  param([string]$Name = "shot-$(Get-Date -Format 'HHmmss')")
  New-Item -ItemType Directory -Force -Path $script:ShotDir | Out-Null
  $local = Join-Path $script:ShotDir "$Name.png"
  Invoke-Adb shell screencap -p /sdcard/oc-shot.png | Out-Null
  & $script:Adb -s $script:Serial pull /sdcard/oc-shot.png $local 2>$null | Out-Null
  Invoke-Adb shell rm -f /sdcard/oc-shot.png | Out-Null
  if (-not (Test-Path $local)) { throw "Screenshot failed: $local was not created" }
  return $local
}

# ---------------------------------------------------------------------------
# Logs, theme, device state
# ---------------------------------------------------------------------------

function Clear-Logs { Invoke-Adb logcat -c 2>$null | Out-Null }

function Get-CrashLog {
  param([int]$Lines = 40)
  Invoke-Adb logcat -d -t 600 AndroidRuntime:E AndroidRuntime:F '*:S' | Select-Object -Last $Lines
}

function Get-RnLog {
  param([int]$Lines = 60)
  Invoke-Adb logcat -d -t 1500 ReactNativeJS:V AndroidRuntime:E '*:S' | Select-Object -Last $Lines
}

function Set-DarkMode {
  param([Parameter(Mandatory)][bool]$Dark)
  $mode = if ($Dark) { 'yes' } else { 'no' }
  (Invoke-Adb shell cmd uimode night $mode | Out-String).Trim()
}

function Set-AirplaneMode {
  param([Parameter(Mandatory)][bool]$Enabled)
  $mode = if ($Enabled) { 'enable' } else { 'disable' }
  (Invoke-Adb shell cmd connectivity airplane-mode $mode | Out-String).Trim()
}

function Set-FontScale {
  <# 1.0 is the default; 1.3 is Android's "Large" accessibility setting. #>
  param([Parameter(Mandatory)][double]$Scale)
  (Invoke-Adb shell settings put system font_scale $Scale | Out-String).Trim()
}

$script:RepoRoot = Resolve-RepoRoot -Hint $RepoRoot
Initialize-AndroidEnv
$script:Gradle = Join-Path $script:RepoRoot 'apps\mobile\android\gradlew.bat'
