/**
 * Inline AI (selection text operations) — wire types + thin invoke wrappers.
 * Contract: docs/api.md § Inline AI (text); DTOs mirror `commands/ai.rs`
 * and live in `@md/shared` (the injected-transport IPC contract).
 *
 * The inline surface NEVER modifies the vault: `ai_text` returns a candidate
 * replacement string and the editor decides what happens to it (diff preview
 * → accept/reject), per ADR 2026-11-06-inline-ai-surface.md.
 */

import { getIpc, type AiEvent, type AiTextArgs, type AiTextResult } from "@md/shared";
import type { AgentProviderId, AgentProviderInfo } from "@/lib/agent";

export type { AiEvent, AiTextArgs, AiTextResult };

export async function runAiText(args: AiTextArgs): Promise<AiTextResult> {
  return getIpc().runAiText(args);
}

export async function stopAi(): Promise<void> {
  return getIpc().stopAi();
}

/**
 * Which CLI runs inline AI: the provider the user picked for the agent
 * panel when it is installed, otherwise the first available one. `null`
 * when no CLI is on PATH — the UI shows an install hint, never an error.
 */
export function pickAiProvider(
  providers: AgentProviderInfo[],
  preferred: AgentProviderId | null,
): AgentProviderInfo | null {
  if (preferred) {
    const match = providers.find((p) => p.id === preferred && p.available);
    if (match) return match;
  }
  return providers.find((p) => p.available) ?? null;
}
