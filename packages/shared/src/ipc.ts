/**
 * Typed IPC contract shared by every host UI (see docs/api.md).
 *
 * This package is DOM-free and transport-free: a host registers its
 * `invoke` (and `Channel` constructor, when streaming commands need one)
 * before mounting the UI — the desktop host registers the real Tauri
 * functions, the web host registers its browser shim, tests register a
 * mock. `createIpc` builds a self-contained client around one transport;
 * `registerInvoke` installs it as the singleton behind the exported
 * `invoke` / `Channel` used by existing call sites.
 *
 * Commands reject with a structured payload `{ code, message }` (FND-13).
 * Plain-string rejections (older plugin paths, ad-hoc errors) are still
 * accepted so every call site can use one error pipeline.
 */

export type AppErrorCode =
  "auth" | "vault" | "path-escape" | "invalid-input" | "io" | "internal" | "stale";

export type AppErrorPayload = { code: AppErrorCode; message: string };

export function isAppError(e: unknown): e is AppErrorPayload {
  return (
    typeof e === "object" &&
    e !== null &&
    "code" in e &&
    "message" in e &&
    typeof (e as { code: unknown }).code === "string" &&
    typeof (e as { message: unknown }).message === "string"
  );
}

/** Human-readable text from any rejection shape (AppError, string, Error). */
export function errorMessage(e: unknown): string {
  if (isAppError(e)) return e.message;
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}

/** The note changed on disk since the editor loaded it — the save was
    refused instead of clobbering external edits (REL-7). */
export function isStale(e: unknown): boolean {
  return isAppError(e) && e.code === "stale";
}

/**
 * Auth failures: prefer the typed `auth` code, fall back to the loose regex
 * for transports that surface plain text (git2 push vs gix fetch).
 */
export function isAuthError(e: unknown): boolean {
  if (isAppError(e)) return e.code === "auth";
  return /auth|credential/i.test(errorMessage(e));
}

/* ── transport ────────────────────────────────────────────────────────── */

export type InvokeArgs = Record<string, unknown>;

/** The one function a host must provide: command name + args in, result out. */
export type InvokeFn = <T>(command: string, args?: InvokeArgs) => Promise<T>;

/**
 * Structural minimum of a streaming channel (the Tauri `Channel`, the web
 * shim's channel, and test fakes all satisfy it). `toJSON` and the
 * `__TAURI_TO_IPC_KEY__` serializer are what make a channel survive being
 * passed as a command argument on the desktop transport.
 */
export interface IpcChannel<T> {
  onmessage?: ((message: T) => void) | null;
  readonly id?: number;
  send?(message: T): void;
  toJSON?: () => string;
  __TAURI_TO_IPC_KEY__?: () => string;
}

export interface ChannelCtor {
  new <T>(onmessage?: (message: T) => void): IpcChannel<T>;
}

export interface IpcTransport {
  invoke: InvokeFn;
  Channel?: ChannelCtor;
}

/** Fallback vault location when the backend has no opinion (desktop demo). */
export const DEFAULT_DIR = "/tmp/md-vault";

/* ── inline-AI DTOs (mirror `commands/ai.rs`; see docs/api.md) ──────── */

export type AgentProviderId = "opencode" | "codex" | "claude";

/** One streamed chunk from the running CLI (reply text or diagnostics). */
export type AiEvent = { kind: "output"; stream: "stdout" | "stderr"; text: string };

export interface AiTextResult {
  status: "done" | "cancelled" | "timeout";
  text: string;
  durationMs: number;
}

export interface AiTextArgs {
  dir: string;
  provider: AgentProviderId;
  instruction: string;
  /** Note content fenced off as data (the selection being rewritten). */
  context?: string;
  /** Called per streamed stdout chunk while the run is in flight. */
  onChunk?: (text: string) => void;
}

/* ── the client ───────────────────────────────────────────────────────── */

export interface Ipc {
  invoke: InvokeFn;
  Channel: ChannelCtor;
  /** Platform-appropriate vault location, or `fallbackDir` when unavailable. */
  resolveDefaultDir(fallbackDir?: string): Promise<string>;
  /** Vault file bytes as base64 (`read_file_bytes`). */
  readFileBytes(dir: string, path: string): Promise<string>;
  /** Store base64 bytes under `assets/` (`save_image`); returns the vault path. */
  saveImageBytes(dir: string, data: string, ext: string): Promise<string>;
  runAiText(args: AiTextArgs): Promise<AiTextResult>;
  stopAi(): Promise<void>;
}

function createChannelClass(getTransport: () => IpcTransport | undefined): ChannelCtor {
  const cls = class Channel<T> implements IpcChannel<T> {
    readonly id?: number;
    #inner: IpcChannel<T> | undefined;
    #handler: ((message: T) => void) | null;

    constructor(onmessage?: (message: T) => void) {
      this.#handler = onmessage ?? null;
      const ctor = getTransport()?.Channel;
      if (ctor) {
        this.#inner = new ctor<T>((message) => this.#handler?.(message));
        this.id = this.#inner.id;
      }
    }

    get onmessage(): ((message: T) => void) | null {
      return this.#handler;
    }

    set onmessage(handler: ((message: T) => void) | null) {
      this.#handler = handler;
      if (this.#inner) {
        // Keep the transport-side handler pointed at us: some transports
        // ignore the constructor callback and only read this property.
        try {
          this.#inner.onmessage = (message) => this.#handler?.(message);
        } catch {
          /* a read-only fake channel — local dispatch still works via send() */
        }
      }
    }

    send(message: T): void {
      if (this.#inner?.send) {
        this.#inner.send(message);
      } else {
        this.#handler?.(message);
      }
    }

    toJSON(): string {
      return this.#inner?.toJSON?.() ?? "__CHANNEL__";
    }

    __TAURI_TO_IPC_KEY__(): string {
      const inner = this.#inner?.["__TAURI_TO_IPC_KEY__"];
      return inner ? inner.call(this.#inner) : this.toJSON();
    }
  };
  return cls as unknown as ChannelCtor;
}

/** Build a typed client around one injected transport. */
export function createIpc(
  invokeOrTransport: InvokeFn | IpcTransport,
  ChannelCtorArg?: ChannelCtor,
): Ipc {
  const transport: IpcTransport =
    typeof invokeOrTransport === "function"
      ? { invoke: invokeOrTransport, Channel: ChannelCtorArg }
      : invokeOrTransport;
  const { invoke } = transport;
  const Channel = createChannelClass(() => transport);

  return {
    invoke,
    Channel,
    async resolveDefaultDir(fallbackDir: string = DEFAULT_DIR): Promise<string> {
      try {
        const d = await invoke<string>("default_vault_dir");
        if (d) return d;
      } catch {
        // fall back to the caller's default
      }
      return fallbackDir;
    },
    readFileBytes(dir: string, path: string): Promise<string> {
      return invoke<string>("read_file_bytes", { dir, path });
    },
    saveImageBytes(dir: string, data: string, ext: string): Promise<string> {
      return invoke<string>("save_image", { dir, data, ext });
    },
    async runAiText(args: AiTextArgs): Promise<AiTextResult> {
      const channel = new Channel<AiEvent>();
      channel.onmessage = (event) => {
        if (event.kind === "output" && event.stream === "stdout") args.onChunk?.(event.text);
      };
      return invoke<AiTextResult>("ai_text", {
        dir: args.dir,
        provider: args.provider,
        instruction: args.instruction,
        options: { context: args.context },
        onEvent: channel,
      });
    },
    async stopAi(): Promise<void> {
      try {
        await invoke("ai_stop");
      } catch {
        /* never started or already stopped */
      }
    },
  };
}

/* ── registered singleton (what hosts install before mounting) ──────── */

let currentTransport: IpcTransport | undefined;
let currentIpc: Ipc | undefined;

const noTransport = (): AppErrorPayload => ({
  code: "internal",
  message:
    "@md/shared: no IPC transport registered — the host must call registerInvoke() before mounting the UI",
});

/** Install a transport as the singleton behind `invoke` / `Channel` / `getIpc()`. */
export function registerTransport(transport: IpcTransport): Ipc {
  currentTransport = transport;
  currentIpc = createIpc(transport);
  return currentIpc;
}

/** Register an `invoke` fn (plus its `Channel` ctor) as the singleton transport. */
export function registerInvoke(invoke: InvokeFn, ChannelCtorArg?: ChannelCtor): Ipc {
  return registerTransport({ invoke, Channel: ChannelCtorArg });
}

/** The singleton client; throws when no host has registered a transport yet. */
export function getIpc(): Ipc {
  if (!currentIpc) throw noTransport();
  return currentIpc;
}

/** Dispatch through the registered transport (the pre-extraction call shape). */
export function invoke<T>(command: string, args?: InvokeArgs): Promise<T> {
  if (!currentTransport) return Promise.reject(noTransport());
  return currentTransport.invoke<T>(command, args);
}

/**
 * Streaming channel backed by the registered transport's `Channel` ctor
 * (falling back to a local dispatch when the transport has none).
 */
export const Channel: ChannelCtor = createChannelClass(() => currentTransport);
