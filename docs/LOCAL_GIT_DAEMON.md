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

## 8. Corporate networks, `10.x.x.x`, and enterprise hosting

Policies vary by organization and network. Confirm with your network/security
team before opening ports, changing firewall/VPN settings, or using tokens.

### 8.1 Private addressing and the emulator's virtual network

`10.0.0.0/8`, `172.16.0.0/12`, and `192.168.0.0/16` are the RFC 1918 private
ranges. `10.x.x.x` is common in corporate LANs, VPN pools, and cloud VPCs, so it is
not inherently "the host". The emulator's `10.0.2.0/24` is a virtual NAT network
local to the emulator process: `10.0.2.1` = virtual router/gateway, `10.0.2.2` =
host loopback alias (`127.0.0.1`), `10.0.2.3` = DNS, `10.0.2.15` = emulator NIC by default.
A `10.x` emulator address is not the corporate `10.x` network; a host daemon bound
to `127.0.0.1` is unreachable from other machines (`10.0.2.2` means the PC only inside the emulator).

**Alternative: `adb reverse`.** It forwards a device-local port to the host's
loopback over adb (emulator or physical USB device), with no inbound firewall rule or LAN exposure:

```powershell
adb -e reverse tcp:9418 tcp:9418   # emulator
adb -d reverse tcp:9418 tcp:9418   # physical USB device (or use -s <serial>)
adb -e reverse --list
```

On the device, clone `git://127.0.0.1:9418/md-test-remote.git` (use `127.0.0.1`,
not `10.0.2.2` or the PC's IP). Re-run `adb reverse` after reconnect; mappings do
not survive reconnect or adb restart. If 9418 is busy on the device, map another
port (`adb reverse tcp:19418 tcp:9418`) and clone `git://127.0.0.1:19418/md-test-remote.git`.

**VPN and routing overlap.** The emulator's `10.0.2.0/24` and corporate `10.x`
networks are separate namespaces, so `10.0.2.2` inside the emulator still means the
PC. On the PC, full-tunnel VPNs or split DNS can affect host-side access to internal
Git hosts (e.g. GitHub Enterprise Server). Do not change VPN/routes for a demo; ask IT.

### 8.2 Why plain `git://` is not enterprise-appropriate

- `git daemon` speaks plaintext, unauthenticated `git://` on TCP 9418: no TLS, no
  user authentication, no audit identity, no repository-level authorization. With
  `--enable=receive-pack`, anyone with TCP reachability can write; `--export-all`
  exposes everything under the base path.
- Corporate networks often block inbound ports and non-standard egress; 9418 is
  frequently filtered. An inbound rule on a corporate laptop can violate endpoint
  policy and may be blocked, reverted, or flagged by managed firewalls or EDR.
- Never put real or company notes on a `git://` daemon. Keep it bound to
  `127.0.0.1` for emulator-only testing, use a temporary directory, stop it
  afterwards, and never enable it on public Wi-Fi or untrusted networks.

### 8.3 Enterprise-grade alternatives (preferred)

Use the organization's managed Git host over HTTPS (TLS) or SSH: GitHub Enterprise
Cloud/Server, GitLab (SaaS/self-managed), Bitbucket Data Center/Cloud, or Azure
DevOps Server/Repos. md on Android supports HTTPS with a PAT via **Clone from URL**
and **Connect GitHub remote**. For non-GitHub hosts, use the HTTPS clone URL with
that host's token/password convention (GitLab PAT, Azure DevOps PAT); basic-auth
and token rules differ by host. Prefer short-lived, least-privilege, repo-scoped
tokens and never commit them. md's current Android JGit adapter lacks SSH support;
if only SSH is allowed, ask IT about an approved HTTPS remote or managed Git bridge.

Where IT permits only managed devices and identity, enroll the phone in
MDM/Intune/Jamf, use SSO + conditional access, require device compliance, and
keep the repo in a private project/group with branch protection and required
reviews. For automation, use a dedicated service/bot account or a fine-grained
PAT scoped to that one repo (or host equivalent). Emulators may fail compliance
or attestation checks; ask IT for an approved test setup.

Corporate TLS interception: on modern Android (API 24+), apps do not trust
user-added CAs by default; trusting an org CA needs a network security config or an
approved test profile. The emulator does not inherit the Windows certificate store
or host proxy settings, so host-side TLS inspection does not automatically apply
inside it. If the network transparently intercepts TLS, the emulator sees an
org-signed cert and fails unless it trusts that CA; never disable certificate validation.

### 8.4 Segmentation, firewall, and zero-trust checklist

- Prefer loopback + `10.0.2.2` or `adb reverse`: no inbound rule, no LAN
  exposure. If LAN testing is approved, isolate devices on a lab VLAN/guest SSID
  (client isolation off only there), apply inbound default-deny, and allow TCP 9418
  only from the test device IP to the test host IP on Private/domain profiles.
- Corporate Wi-Fi may enforce 802.1X and use client/AP isolation, captive portals,
  DNS filtering, or peer-to-peer blocking, so a phone may not reach a laptop even
  on the "same Wi-Fi"; USB `adb reverse` or a lab SSID avoids this. Zero-trust/
  ZTNA agents and host firewalls may also block unsolicited inbound or NAT
  traversal: don't bypass; get a security exception or use a lab/managed Git server.
- Egress: reaching `github.com` or an enterprise Git host needs HTTPS 443 to the
  approved host, via the corporate proxy if required. Configure Git's proxy with
  IT's values, e.g. `git config --global http.proxy "http://proxy.example.com:8080"`;
  plain `git://` does not traverse typical HTTP proxies.
- Audit: a local daemon has no audit trail (`--verbose` logs only to a console);
  managed hosts give audit logs, access reviews, and DLP. Use a dedicated private
  test repo, remove it afterwards, and rotate tokens. Keep Git patched, run the
  daemon as a standard user (not Administrator), restrict the dedicated temp directory, and stop daemons when done.

### 8.5 Quick decision table

| Situation | Recommended path | Network / firewall | Credentials |
| --- | --- | --- | --- |
| Emulator on the same PC | Loopback daemon + `git://10.0.2.2:9418/md-test-remote.git`, or `adb reverse` + `git://127.0.0.1:9418/md-test-remote.git` | Easiest: no inbound rule, no LAN exposure | None; test data only |
| Physical phone on an approved isolated lab network | Daemon on the lab IP/VLAN + `git://<lab-IP>:9418/md-test-remote.git` | Lab VLAN/SSID; ACL allows TCP 9418 from phone IP to host IP only | None; test data only |
| Real work at an organization | Managed Git host over HTTPS for md (SSH only where supported); private repo, SSO, MDM/compliance, least-privilege tokens; never `git://` | Approved corporate network/VPN/proxy | SSO/conditional access; repo-scoped token |

## Windows notes

- Run the daemon in its own PowerShell terminal: it stays in the foreground.
- If port 9418 is already in use, stop the old process or pick another port
  and update the clone URL. `--reuseaddr` avoids `TIME_WAIT` bind errors when
  restarting the daemon.
- Use forward slashes in `--base-path` (as in `$baseGit` above) to avoid
  escaping issues.
