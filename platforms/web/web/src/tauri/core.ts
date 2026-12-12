/**
 * Web shim for `@tauri-apps/api/core`: the same `invoke` / `Channel` surface,
 * dispatched to the browser backend registered by `installWebBackend`.
 */
export type InvokeArgs = Record<string, unknown>;

type Handler = (args: Record<string, unknown>) => unknown | Promise<unknown>;

const handlers = new Map<string, Handler>();

/** Backend registration point (web build only). */
export function register(command: string, handler: Handler): void {
  handlers.set(command, handler);
}

export async function invoke<T>(command: string, args?: InvokeArgs): Promise<T> {
  const handler = handlers.get(command);
  if (!handler) {
    throw {
      code: "internal",
      message: `web build: command "${command}" is not implemented`,
    };
  }
  return (await handler(args ?? {})) as T;
}

/**
 * Event channel used by streaming commands. The browser backend talks to the
 * callback directly; `toJSON` keeps the marker shape Tauri's IPC expects.
 */
export class Channel<T> {
  onmessage?: (message: T) => void;

  constructor(onmessage?: (message: T) => void) {
    this.onmessage = onmessage;
  }

  send(message: T): void {
    this.onmessage?.(message);
  }

  toJSON(): string {
    return "__CHANNEL__";
  }
}
