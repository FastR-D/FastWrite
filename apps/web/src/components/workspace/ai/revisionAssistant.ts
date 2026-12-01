import { useEffect, useMemo } from "react";
import { useExternalStoreRuntime } from "@assistant-ui/react";
import type { ExternalStoreAdapter } from "@assistant-ui/react";

export interface AiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  rationale?: string;
}

export type AiPanelState = "idle" | "running" | "applying" | "accepted" | "error" | "stopped";
type Message = AiChatMessage & { proposal?: boolean };

export function useRevisionAssistant({
  messages, hasProposal, instruction, disabled, running, onChange, onSend, onStop
}: {
  messages: AiChatMessage[];
  hasProposal: boolean;
  instruction: string;
  disabled: boolean;
  running: boolean;
  onChange: (text: string) => void;
  onSend: (text: string) => Promise<void>;
  onStop: () => void;
}) {
  const history = useMemo(() => {
    const index = hasProposal ? messages.map(message => message.role).lastIndexOf("assistant") : -1;
    return index < 0 ? messages : messages.map((message, current) => current === index ? { ...message, proposal: true } : message);
  }, [hasProposal, messages]);
  const runtime = useExternalStoreRuntime<Message>({
    messages: history,
    convertMessage: convertRevisionMessage,
    isDisabled: disabled,
    isRunning: running,
    onNew: async message => {
      const text = message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n");
      await onSend(text);
    },
    onCancel: async () => onStop()
  });
  const composer = runtime.thread.composer;
  useEffect(() => composer.unstable_on("textChange", ({ text, origin }) => {
    if (origin === "user") onChange(text);
  }), [composer, onChange]);
  useEffect(() => { composer.setText(instruction); }, [composer, instruction]);
  return runtime;
}

const convertRevisionMessage: NonNullable<ExternalStoreAdapter<Message>["convertMessage"]> = message => ({
  id: message.id,
  role: message.role,
  content: message.proposal
    ? [{ type: "data", name: "revision-proposal", data: { id: message.id } }]
    : message.content
});
