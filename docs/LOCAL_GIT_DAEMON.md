# Local `git://` daemon on Windows

This guide shows how to host a throwaway Git remote on a Windows PC so md can
clone and push from the Android emulator, or a phone on the same LAN, without
GitHub. `git daemon` serves repositories over unauthenticated, unencrypted
`git://` on TCP port 9418. Use it only for test data.

## 1. Create a bare test repository

In PowerShell, create an empty bare repo and seed it with a commit on `main`
from a fresh scratch folder:

```powershell
$base = 'C:\Users\<you>\AppData\Local\Temp\opencode\md-remotes'
New-Item -ItemType Directory -Force -Path $base | Out-Null
git init --bare "$base\md-test-remote.git"

$seed = Join-Path $env:TEMP ("md-seed-" + [guid]::NewGuid().ToString('N'))
git init -b main $seed
Set-Location $seed
'# Test note' | Set-Content README.md
git add .
git -c user.name="md tester" -c user.email="md-tester@example.invalid" commit -m "Initial commit"
git remote add origin "$base\md-test-remote.git"
git push -u origin main
git --git-dir="$base\md-test-remote.git" symbolic-ref HEAD refs/heads/main
```

Only test content is needed; keep the bare repo under a temporary directory.
The last line points the bare repo's `HEAD` at `main` so fresh clones check it
out. You can inspect the bare repo locally with
`git clone "$base\md-test-remote.git" "$env:TEMP\md-test-clone"` into a fresh
folder.

## 2. Start the daemon for the Android emulator

Inside the standard Android emulator, `10.0.2.2` is a special alias for the
host computer's loopback (`127.0.0.1`). A daemon bound to `127.0.0.1:9418` on
the PC is reachable from the emulator as
`git://10.0.2.2:9418/md-test-remote.git`. This is not the PC's LAN IP: do not
type the PC's actual `10.x.x.x` LAN address into the emulator unless the
daemon listens on that interface and routing/firewall permits it; `10.0.2.2`
is the reliable emulator choice.

The emulator's user-mode network (`10.0.2.x`) uses:

| Address | Meaning |
| --- | --- |
| `10.0.2.1` | router / gateway |
| `10.0.2.2` | host loopback alias |
| `10.0.2.3` | first DNS server |
| `10.0.2.15` | emulator's own address by default |

The daemon is started from PowerShell. With modern Git, `git daemon` serves
only upload-pack (clone/fetch) unless receive-pack is explicitly enabled, so a
plain start is read-only for pushes. For a reusable setup that lets md push,
use forward slashes in `--base-path` (to avoid escaping issues) and enable both
services:

```powershell
$base = 'C:\Users\<you>\AppData\Local\Temp\opencode\md-remotes'
$baseGit = $base -replace '\\', '/'
git daemon --reuseaddr --base-path="$baseGit" --export-all --enable=upload-pack --enable=receive-pack --verbose --listen=127.0.0.1 --port=9418
```

If pushes fail and the daemon console prints
`'receive-pack': service not enabled for '<path>'`, the daemon was started
without `--enable=receive-pack`: stop it, add the flag, and retry. JGit reports
that same condition to md as `access denied or repository not exported`; md maps
it to a read-only-remote message that mentions `--enable=receive-pack`.

## 3. Clone in md

1. On the md onboarding screen, choose **Clone from URL…**.
2. Enter `git://10.0.2.2:9418/md-test-remote.git` (or the LAN URL below).
3. Leave the access token empty for `git://` (tokens are only needed for HTTPS
   GitHub URLs). Optionally set a vault name.
4. After cloning, **Source control** shows the `git://` URL with
   **Change remote**.

## 4. Physical phone on the same Wi-Fi/LAN

A loopback-only daemon is not reachable from a phone. Stop it, then bind to all
interfaces with `--listen=0.0.0.0` or the LAN interface (for example
`192.168.1.20`). Find the PC's Wi-Fi IPv4 address with:

```powershell
ipconfig
Get-NetIPAddress -AddressFamily IPv4
```

Allow TCP 9418 through Windows Firewall for **Private** networks (elevated
PowerShell; the Wi-Fi profile must also be Private):

```powershell
New-NetFirewallRule -DisplayName "git daemon 9418" -Direction Inbound -Protocol TCP -LocalPort 9418 -Action Allow -Profile Private
```

Start the daemon on the LAN interface, reusing the variables from above:

```powershell
git daemon --reuseaddr --base-path="$baseGit" --export-all --enable=upload-pack --enable=receive-pack --verbose --listen=0.0.0.0 --port=9418
```

On the phone, clone `git://<PC-LAN-IP>:9418/md-test-remote.git`. LAN addresses
often start with `192.168.`, `10.`, or `172.16`–`172.31`. Phone and PC must be
on the same network and the router must not have AP/client isolation enabled.
Verify from another machine where possible:

```powershell
Test-NetConnection <PC-LAN-IP> -Port 9418
```

## 5. Export control and push security

- `--export-all` exposes every repository under `--base-path` to anyone who can
  reach port 9418. For a tighter setup, omit `--export-all` and create an empty
  marker file inside each repo you want to serve:

  ```powershell
  New-Item "$base\md-test-remote.git\git-daemon-export-ok" -ItemType File -Force
  ```

- Depending on the Git version, `git daemon` may serve only read-only
  `upload-pack` (clone/fetch) by default. To test pushes with md, start it with
  `--enable=receive-pack` (and `--enable=upload-pack` if you want to be
  explicit).
- **Warning:** `receive-pack` over unauthenticated `git://` lets anyone who
  can reach the port write to the repo. Acceptable only for isolated local
  testing, never for real notes or an untrusted network.

## 6. Verify

From the PC:

```powershell
Test-NetConnection 127.0.0.1 -Port 9418
```

From inside the emulator (`0` means reachable):

```powershell
adb -e shell 'toybox nc -z 10.0.2.2 9418; echo $?'
```

Then clone in md, push a test commit, and inspect the bare repo:

```powershell
git --git-dir="$base\md-test-remote.git" log --oneline --all
```

## 7. Stop and clean up

Press `Ctrl+C` in the daemon terminal, or find and kill the listener:

```powershell
Get-NetTCPConnection -LocalPort 9418 -State Listen
Stop-Process -Id <pid>   # replace <pid> with the OwningProcess shown above
```

The bare repo and commits pushed from md are test data under your temp folder.
Stop the daemon and delete the test folders when done.


## Security note

`git://` is unauthenticated and unencrypted — md accepts it only with an empty
access token, purely for local test remotes like the one above. Never use it
for real notes or on untrusted networks. Real sync should use an `https://`
GitHub repository with a personal access token (stored in the Android Keystore,
never written into the URL or `.git/config`). On managed or corporate networks,
use the organisation's HTTPS Git host with a repo-scoped token instead of a
local daemon.

## Windows notes

- Run the daemon in its own PowerShell terminal: it stays in the foreground.
- If port 9418 is already in use, stop the old process or pick another port
  and update the clone URL. `--reuseaddr` avoids `TIME_WAIT` bind errors when
  restarting the daemon.
- Use forward slashes in `--base-path` (as in `$baseGit` above) to avoid
  escaping issues.
