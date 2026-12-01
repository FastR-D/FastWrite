import { createContext, useContext, type ReactNode, type Ref } from "react";
import { AssistantRuntimeProvider, ComposerPrimitive, MessagePrimitive, ThreadPrimitive, useAuiState } from "@assistant-ui/react";
import type { ReviseCommandId } from "@fastwrite/shared";
import { Alert, Button, Icon, icons } from "../../ui";
import buttonStyles from "../../ui/primitives/Button.module.css";
import { AiRunActivity } from "./AiRunActivity";
import { useRevisionAssistant, type AiChatMessage, type AiPanelState } from "./revisionAssistant";
import styles from "./AiWorkspace.module.css";

interface RevisionAssistantProps {
  conversationKey: string;
  assistantName: string;
  messages: AiChatMessage[];
  state: AiPanelState;
  error: string;
  empty?: ReactNode;
  proposal?: ReactNode;
  instruction: string;
  hasSelection: boolean;
  inputRef: Ref<HTMLTextAreaElement>;
  shortcuts: ReadonlyArray<{ id: ReviseCommandId; label: string }>;
  context: ReactNode;
  onChange: (value: string) => void;
  onSend: (value: string) => Promise<void>;
  onShortcut: (id: ReviseCommandId) => void;
  onMore: () => void;
  onStop: () => void;
}

const RevisionPresentation = createContext<{ assistantName: string; proposal: ReactNode }>({ assistantName: "", proposal: null });

function RevisionMessage() {
  const { assistantName } = useContext(RevisionPresentation);
  const assistant = useAuiState(state => state.message.role === "assistant");
  return <MessagePrimitive.Root className={`revise-message revise-message--${assistant ? "assistant" : "user"} ${styles.message} ${assistant ? styles.assistant : styles.user}`}>
    {assistant ? <header className={styles.messageHeading}>
      <span className={styles.assistantIcon}><Icon name={icons.sparkle} size={14} /></span>
      <span>{assistantName}</span>
    </header> : null}
    <MessagePrimitive.Parts components={messageParts} />
  </MessagePrimitive.Root>;
}

const messageParts = {
  Text: ({ text }: { text: string }) => <p className={styles.messageText}>{text}</p>,
  data: { by_name: { "revision-proposal": function RevisionProposal() {
    return useContext(RevisionPresentation).proposal;
  } } }
};

export default function RevisionAssistant({
  conversationKey, assistantName, messages, state, error, empty, proposal,
  instruction, hasSelection, inputRef, shortcuts, context, onChange, onSend, onShortcut, onMore, onStop
}: RevisionAssistantProps) {
  const running = state === "running";
  const applying = state === "applying";
  const runtime = useRevisionAssistant({
    messages, hasProposal: Boolean(proposal), instruction, running,
    disabled: !hasSelection || applying,
    onChange, onSend, onStop
  });

  return <AssistantRuntimeProvider runtime={runtime}>
    <RevisionPresentation.Provider value={{ assistantName, proposal }}>
      <ThreadPrimitive.Root className={styles.thread}>
        <ThreadPrimitive.Viewport key={conversationKey} className={`revise-chat__messages ${styles.messages}`} role="log" aria-label="修改对话" aria-live="polite" aria-relevant="additions" scrollToBottomOnRunStart={false}>
          <div className={styles.messageContent}>
            <ThreadPrimitive.Messages>{() => <RevisionMessageRow />}</ThreadPrimitive.Messages>
            {running ? <AiRunActivity title="正在生成修改候选…" /> : null}
            {state === "stopped" ? <AiRunActivity title="已停止生成" stopped /> : null}
            {error ? <Alert tone="error">{error}</Alert> : null}
            {!hasSelection && !running ? empty : null}
          </div>
        </ThreadPrimitive.Viewport>
        <ThreadPrimitive.ScrollToBottom className={`button button--secondary ${styles.latest}`} aria-label="回到最新消息">
          <Icon name={icons.chevronDown} />回到最新
        </ThreadPrimitive.ScrollToBottom>
      </ThreadPrimitive.Root>
      <ComposerPrimitive.Root className={`revise-composer ${styles.composer}`}>
        {context}
        <div className={`revise-shortcuts ${styles.shortcuts}`} role="group" aria-label="快捷修改指令">
          {shortcuts.map(shortcut => <Button variant="ghost" className="revise-shortcut" size="small" key={shortcut.id} disabled={!hasSelection || running || applying} onClick={() => onShortcut(shortcut.id)}>{shortcut.label}</Button>)}
          <Button variant="ghost" className="revise-shortcut" size="small" icon={<Icon name={icons.ellipsis} />} disabled={!hasSelection || running || applying} onClick={onMore}>更多操作</Button>
        </div>
        <div className={`revise-composer__input ${styles.inputBox}`}>
          <ComposerPrimitive.Input ref={inputRef} className={styles.input} minRows={2} maxRows={6} placeholder={hasSelection ? "提出进一步修改要求…" : "先选择需要修改的文本"} disabled={!hasSelection || running || applying} addAttachmentOnPaste={false} aria-label="修改要求" title="Enter 发送，Shift + Enter 换行" />
          <div className={styles.inputActions}>
            {running ? <ComposerPrimitive.Cancel className={`button button--secondary ${buttonStyles.small}`}><Icon name={icons.circleSlash} />停止生成</ComposerPrimitive.Cancel>
              : <ComposerPrimitive.Send disabled={applying} className={`button ${styles.send} ${buttonStyles.small}`}><Icon name={icons.send} />{applying ? "应用中" : "发送"}</ComposerPrimitive.Send>}
          </div>
        </div>
      </ComposerPrimitive.Root>
    </RevisionPresentation.Provider>
  </AssistantRuntimeProvider>;
}

function RevisionMessageRow() {
  const hasParts = useAuiState(state => state.message.parts.length > 0);
  return hasParts ? <RevisionMessage /> : null;
}
