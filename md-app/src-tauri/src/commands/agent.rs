//! Coding-agent integration: spawn the opencode / codex / Claude Code CLIs
//! against the vault directory and stream their output into the UI.
//!
//! These CLIs are treated as black boxes (FND-12: the command layer is the
//! only boundary). Quire never holds API keys: each agent reads its own
//! auth from the user's HOME, exactly as it would from a terminal. The
//! working directory is always the vault root, so whatever the agent edits —
//! notes or code living in the vault — is captured by the existing git
//! review/sync flow downstream.
//!
//! Runs are one-shot, non-interactive invocations (`opencode run` /
//! `codex exec` / `claude -p`), streamed to the caller over a Tauri
//! [`Channel`]. Cancellation kills the child and marks the run cancelled.

use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::State;
use tauri::ipc::Channel;

use super::blocking;
use crate::error::AppError;

mod cli;
pub(crate) use cli::*;

// ---------------------------------------------------------------------------
// Tauri surface
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProviderDto {
    pub id: String,
    pub label: String,
    pub available: bool,
    pub install_hint: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AgentEvent {
    /// One chunk of output (a raw CLI line, or a normalized assistant text
    /// event).
    Output { stream: String, text: String },
    /// A tool call the agent made (edit, bash, grep, …), normalized across
    /// providers so the panel can show live activity.
    Tool { name: String, detail: String },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunDto {
    pub status: String,
    pub changed_files: Vec<String>,
    pub session_id: Option<String>,
    pub summary: Option<String>,
    pub duration_ms: u64,
}

/// Per-turn options from the UI (see `docs/api.md` for the wire contract).
#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunOptionsDto {
    pub auto_approve: bool,
    pub continue_session: bool,
    pub resume_session_id: Option<String>,
}

/// The one active agent run, so `agent_stop` can cancel it. Guard the
/// invariant "at most one run at a time" by constructing under the lock.
#[derive(Default)]
pub struct AgentState {
    active: Mutex<Option<Arc<ActiveRun>>>,
}

struct ActiveRun {
    cancel: Arc<AtomicBool>,
    child: Arc<Mutex<Option<Child>>>,
}

/// List the providers whose CLI is on PATH. Cheap: PATH probe, no execution.
#[tauri::command]
#[tracing::instrument(level = "debug")]
pub async fn agent_detect() -> Vec<AgentProviderDto> {
    AgentProvider::ALL
        .iter()
        .map(|p| AgentProviderDto {
            id: p.id().to_string(),
            label: p.label().to_string(),
            available: resolve_binary(p.binary()).is_some(),
            install_hint: p.install_hint().to_string(),
        })
        .collect()
}

/// Run the agent. Streams `AgentEvent`s over `on_event` as the CLI produces
/// them; resolves once the process exits (or is cancelled via `agent_stop`)
/// with what it changed.
#[tauri::command]
#[tracing::instrument(level = "debug", err, skip(on_event, state))]
pub async fn agent_run(
    dir: String,
    provider: String,
    prompt: String,
    options: AgentRunOptionsDto,
    on_event: Channel<AgentEvent>,
    state: State<'_, AgentState>,
) -> Result<AgentRunDto, AppError> {
    let provider = parse_provider(&provider)
        .ok_or_else(|| AppError::InvalidInput(format!("unknown agent provider: {provider}")))?;
    if prompt.trim().is_empty() {
        return Err(AppError::InvalidInput("prompt is empty".into()));
    }
    let dir_p = PathBuf::from(&dir);
    if !dir_p.is_dir() {
        return Err(AppError::InvalidInput(format!("not a directory: {dir}")));
    }
    let binary = resolve_binary(provider.binary()).ok_or_else(|| {
        AppError::InvalidInput(format!(
            "{} is not on PATH — {}",
            provider.label(),
            provider.install_hint()
        ))
    })?;

    // One run at a time; construct the registration atomically.
    let cancel = Arc::new(AtomicBool::new(false));
    let child = Arc::new(Mutex::new(None::<Child>));
    {
        let mut active = state.active.lock().unwrap();
        if active.is_some() {
            return Err(AppError::Internal(
                "an agent run is already in progress".into(),
            ));
        }
        *active = Some(Arc::new(ActiveRun {
            cancel: cancel.clone(),
            child: child.clone(),
        }));
    }

    let invocation = AgentInvocation {
        provider,
        binary,
        args: build_args(
            provider,
            &prompt,
            &AgentRunOptions {
                auto_approve: options.auto_approve,
                continue_session: options.continue_session,
                resume_session_id: options.resume_session_id,
            },
        ),
        dir: dir_p,
    };

    let result =
        blocking(move || run_agent_impl(invocation, cancel, child, on_event, PIPE_WAIT_CAP)).await;

    *state.active.lock().unwrap() = None;
    result
}

/// Stop the in-flight agent run, if any. Kills the child; the run resolves
/// with `status: "cancelled"`.
#[tauri::command]
#[tracing::instrument(level = "debug", skip(state))]
pub async fn agent_stop(state: State<'_, AgentState>) -> Result<(), AppError> {
    let Some(run) = state.active.lock().unwrap().take() else {
        return Ok(());
    };
    run.cancel.store(true, Ordering::SeqCst);
    if let Some(child) = run.child.lock().unwrap().as_mut() {
        let _ = child.kill();
    }
    Ok(())
}

/// How long to wait for each output pipe to close before force-killing the
/// child. Two pipes ⇒ at most twice this in the worst case. A named const so
/// tests can drive the identical path with a much shorter cap.
const PIPE_WAIT_CAP: Duration = Duration::from_secs(60);

/// The process part of a run — pure enough to exercise with a fake CLI in
/// tests. Spawns, streams both pipes to `on_event`, watches `cancel`, reaps
/// the child, and reports git changes afterwards. `pipe_wait` is the per-pipe
/// completion cap (60 s in production; see [`PIPE_WAIT_CAP`]).
fn run_agent_impl(
    inv: AgentInvocation,
    cancel: Arc<AtomicBool>,
    child_slot: Arc<Mutex<Option<Child>>>,
    on_event: Channel<AgentEvent>,
    pipe_wait: Duration,
) -> Result<AgentRunDto, AppError> {
    let start = Instant::now();
    let mut cmd = Command::new(&inv.binary);
    cmd.args(&inv.args)
        .current_dir(&inv.dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = super::spawn_with_busy_retry(&mut cmd)
        .map_err(|e| AppError::Io(format!("failed to start {}: {e}", inv.binary.display())))?;
    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");
    *child_slot.lock().unwrap() = Some(child);

    // Monitor thread: kill on cancel (promptly, from outside the reader
    // threads), and exit on its own once the child is gone.
    let monitor_child = child_slot.clone();
    let monitor_cancel = cancel.clone();
    let monitor_stop = Arc::new(AtomicBool::new(false));
    let monitor_stop2 = monitor_stop.clone();
    thread::spawn(move || {
        loop {
            if monitor_stop2.load(Ordering::SeqCst) {
                return;
            }
            if monitor_cancel.load(Ordering::SeqCst) {
                if let Some(c) = monitor_child.lock().unwrap().as_mut() {
                    let _ = c.kill();
                }
                return;
            }
            let exited = monitor_child
                .lock()
                .unwrap()
                .as_mut()
                .and_then(|c| c.try_wait().ok().flatten())
                .is_some();
            if exited {
                return;
            }
            thread::sleep(Duration::from_millis(25));
        }
    });

    // Completion signal between the two readers and this thread.
    let (done_tx, done_rx) = std::sync::mpsc::channel::<&'static str>();

    let cli_result: Arc<Mutex<ClaudeResult>> = Arc::default();
    // Session id observed in the stream (opencode stamps every event with
    // one); lets the next turn resume precisely instead of `--continue`.
    let stream_session: Arc<Mutex<Option<String>>> = Arc::default();

    // stdout reader (provider-specific: claude and opencode emit JSONL)
    let provider = inv.provider;
    let emit = on_event.clone();
    let done = done_tx.clone();
    let result_slot = cli_result.clone();
    let session_slot = stream_session.clone();
    let stdout_reader = thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let line = line.trim_end_matches('\r').to_string();
            match provider {
                AgentProvider::Claude => {
                    for ev in parse_claude_line(&line) {
                        match ev {
                            ClaudeLine::Text(t) => {
                                let _ = emit.send(AgentEvent::Output {
                                    stream: "stdout".into(),
                                    text: t,
                                });
                            }
                            ClaudeLine::Tool { name, detail } => {
                                let _ = emit.send(AgentEvent::Tool { name, detail });
                            }
                            ClaudeLine::Ended {
                                session_id,
                                summary,
                            } => {
                                *result_slot.lock().unwrap() = Some((session_id, summary));
                            }
                        }
                    }
                }
                AgentProvider::Opencode => {
                    for ev in parse_opencode_line(&line) {
                        match ev {
                            OpencodeLine::Text(t) => {
                                let _ = emit.send(AgentEvent::Output {
                                    stream: "stdout".into(),
                                    text: t,
                                });
                            }
                            OpencodeLine::Tool { name, detail } => {
                                let _ = emit.send(AgentEvent::Tool { name, detail });
                            }
                            OpencodeLine::Session(id) => {
                                let mut slot = session_slot.lock().unwrap();
                                if slot.is_none() {
                                    *slot = Some(id);
                                }
                            }
                            OpencodeLine::Error(msg) => {
                                let _ = emit.send(AgentEvent::Output {
                                    stream: "stdout".into(),
                                    text: format!("⚠ {msg}"),
                                });
                            }
                        }
                    }
                }
                AgentProvider::Codex => {
                    let _ = emit.send(AgentEvent::Output {
                        stream: "stdout".into(),
                        text: line,
                    });
                }
            }
        }
        let _ = done.send("stdout");
    });

    // stderr reader (warnings/errors; claude's own lifecycle noise)
    let emit = on_event.clone();
    let done = done_tx.clone();
    let stderr_reader = thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            let line = line.trim_end_matches('\r').to_string();
            if !line.trim().is_empty() {
                let _ = emit.send(AgentEvent::Output {
                    stream: "stderr".into(),
                    text: line,
                });
            }
        }
        let _ = done.send("stderr");
    });
    // Drop the sender clones so the channel closes when both readers finish.
    drop(done_tx);

    // Wait for both pipes to close. The per-pipe cap is a safe net: if a
    // child hangs with an open pipe and no cancel, force-kill instead of
    // blocking the command forever.
    let _ = done_rx.recv_timeout(pipe_wait);
    let _ = done_rx.recv_timeout(pipe_wait);
    monitor_stop.store(true, Ordering::SeqCst);
    if let Some(c) = child_slot.lock().unwrap().as_mut() {
        let _ = c.kill(); // no-op if already exited
    }

    let _ = stdout_reader.join();
    let _ = stderr_reader.join();

    // Cancel wins over the exit code: a user-requested stop is a cancel even
    // though the killed child did not exit cleanly. Anything else that did
    // not exit successfully — non-zero code, signal, or our own force-kill —
    // is a failed run, not a done one; the CLI's stderr is already in the
    // stream for the panel to show.
    let exit_ok = child_slot
        .lock()
        .unwrap()
        .as_mut()
        .and_then(|c| c.wait().ok())
        .is_some_and(|s| s.success());
    let status = if cancel.load(Ordering::SeqCst) {
        "cancelled"
    } else if exit_ok {
        "done"
    } else {
        "error"
    }
    .to_string();
    let (session_id, summary) = cli_result.lock().unwrap().clone().unwrap_or((None, None));
    // Claude reports its session in the terminal `result` event; opencode
    // stamps every streamed event with the session id.
    let session_id = session_id.or_else(|| stream_session.lock().unwrap().clone());
    let changed_files = changed_files_under(&inv.dir).unwrap_or_default();

    Ok(AgentRunDto {
        status,
        changed_files,
        session_id,
        summary,
        duration_ms: start.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    /// The real process loop driven by fake CLI scripts: failure, timeout,
    /// and streaming behavior that the pure-function tests above cannot pin.
    /// Unix-only: `/bin/sh`, PIDs, and signals.
    #[cfg(unix)]
    mod process {
        use super::*;
        use std::os::unix::fs::PermissionsExt;
        use tauri::ipc::InvokeResponseBody;

        /// Write an executable `/bin/sh` script into `dir`.
        fn write_script(dir: &Path, name: &str, body: &str) -> PathBuf {
            let path = dir.join(name);
            std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).expect("write script");
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755))
                .expect("chmod +x");
            path
        }

        /// A scratch dir unique per test (tests share one process, hence the
        /// name + pid suffix).
        fn temp_case(name: &str) -> PathBuf {
            let dir = std::env::temp_dir()
                .join(format!("quire-agent-proc-{name}-{}", std::process::id()));
            std::fs::create_dir_all(&dir).expect("mkdir");
            dir
        }

        /// A channel that records every streamed event for assertions.
        fn harness() -> (Channel<AgentEvent>, Arc<Mutex<Vec<AgentEvent>>>) {
            let events: Arc<Mutex<Vec<AgentEvent>>> = Arc::default();
            let slot = events.clone();
            let channel = Channel::new(move |body: InvokeResponseBody| {
                if let InvokeResponseBody::Json(s) = body
                    && let Ok(e) = serde_json::from_str::<AgentEvent>(&s)
                {
                    slot.lock().unwrap().push(e);
                }
                Ok(())
            });
            (channel, events)
        }

        fn invocation(binary: PathBuf, dir: &Path, args: Vec<String>) -> AgentInvocation {
            // Codex on purpose: its stdout is streamed as raw lines, so the
            // fake CLIs below exercise the run loop itself rather than any
            // provider's JSONL parsing (that has its own unit tests).
            AgentInvocation {
                provider: AgentProvider::Codex,
                binary,
                args,
                dir: dir.to_path_buf(),
            }
        }

        /// `(stream, text)` pairs, in arrival order.
        fn streamed(events: &Mutex<Vec<AgentEvent>>) -> Vec<(String, String)> {
            events
                .lock()
                .unwrap()
                .iter()
                .filter_map(|e| match e {
                    AgentEvent::Output { stream, text } => Some((stream.clone(), text.clone())),
                    AgentEvent::Tool { .. } => None,
                })
                .collect()
        }

        #[test]
        fn zero_exit_reports_done_and_streams_both_pipes() {
            let dir = temp_case("ok");
            let script = write_script(&dir, "cli", "echo out-line; echo err-line >&2");
            let (channel, events) = harness();

            let out = run_agent_impl(
                invocation(script, &dir, vec![]),
                Arc::new(AtomicBool::new(false)),
                Arc::new(Mutex::new(None)),
                channel,
                Duration::from_secs(5),
            )
            .expect("run resolves");

            assert_eq!(out.status, "done");
            assert!(out.changed_files.is_empty(), "no git repo: no changes");
            let got = streamed(&events);
            assert!(
                got.contains(&("stdout".into(), "out-line".into())),
                "{got:?}"
            );
            assert!(
                got.contains(&("stderr".into(), "err-line".into())),
                "{got:?}"
            );
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn silent_zero_exit_reports_done_with_no_events() {
            let dir = temp_case("silent");
            let script = write_script(&dir, "cli", "exit 0");
            let (channel, events) = harness();

            let out = run_agent_impl(
                invocation(script, &dir, vec![]),
                Arc::new(AtomicBool::new(false)),
                Arc::new(Mutex::new(None)),
                channel,
                Duration::from_secs(5),
            )
            .expect("run resolves");

            assert_eq!(out.status, "done");
            assert!(events.lock().unwrap().is_empty());
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn nonzero_exit_reports_error() {
            let dir = temp_case("fail");
            let script = write_script(&dir, "cli", "echo partial output; exit 3");
            let (channel, events) = harness();

            let out = run_agent_impl(
                invocation(script, &dir, vec![]),
                Arc::new(AtomicBool::new(false)),
                Arc::new(Mutex::new(None)),
                channel,
                Duration::from_secs(5),
            )
            .expect("run resolves");

            assert_eq!(out.status, "error");
            let got = streamed(&events);
            assert!(
                got.contains(&("stdout".into(), "partial output".into())),
                "{got:?}"
            );
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn cancel_wins_over_the_exit_code() {
            let dir = temp_case("cancel");
            let script = write_script(&dir, "cli", "exit 0");
            let (channel, _events) = harness();
            let cancel = Arc::new(AtomicBool::new(true));

            let out = run_agent_impl(
                invocation(script, &dir, vec![]),
                cancel,
                Arc::new(Mutex::new(None)),
                channel,
                Duration::from_secs(5),
            )
            .expect("run resolves");

            assert_eq!(out.status, "cancelled");
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn hung_child_holding_a_pipe_is_force_killed_at_the_cap() {
            let dir = temp_case("hang");
            let pid_file = dir.join("child.pid");
            // Record the PID, emit one line, then hold stdout open far past
            // the test's cap — exactly the "hung child with an open pipe"
            // shape the cap exists for.
            let script = write_script(
                &dir,
                "cli",
                "echo $$ > \"$1\"\necho started\ni=0\nwhile [ \"$i\" -lt 300 ]; do sleep 1; i=$((i+1)); done",
            );
            let (channel, _events) = harness();
            let cancel = Arc::new(AtomicBool::new(false));

            let started = Instant::now();
            let out = run_agent_impl(
                invocation(script, &dir, vec![pid_file.to_string_lossy().into_owned()]),
                cancel,
                Arc::new(Mutex::new(None)),
                channel,
                Duration::from_millis(400),
            )
            .expect("run resolves");

            let elapsed = started.elapsed();
            assert_eq!(
                out.status, "error",
                "a force-kill without cancel is a failed run"
            );
            assert!(
                elapsed >= Duration::from_millis(400),
                "cap engaged: {elapsed:?}"
            );
            assert!(
                elapsed < Duration::from_secs(10),
                "must not block for the production cap: {elapsed:?}"
            );

            // The child ran, recorded itself, and was reaped before return.
            let pid: u32 = std::fs::read_to_string(&pid_file)
                .expect("child recorded its pid")
                .trim()
                .parse()
                .expect("pid");
            assert!(
                !Path::new(&format!("/proc/{pid}")).exists(),
                "force-killed child must be reaped"
            );
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}
