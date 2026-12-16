/**
 * Payload of the module's `onVaultEvent` event: one drained batch of
 * the session's event stream as a JSON array string (the Rust
 * `poll_events_json` shape — `{type, …}` objects). Kept as a string
 * at this layer so the Kotlin poll loop never needs a JSON library;
 * `apps/mobile/src/lib/ipc.ts` parses and fans it out per event.
 */
export type VaultEventPayload = {
  eventsJson: string;
};

export type VaultFfiModuleEvents = {
  onVaultEvent: (params: VaultEventPayload) => void;
};
