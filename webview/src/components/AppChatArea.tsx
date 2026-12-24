import { ChatScreen } from './ChatScreen';
import type { ChatScreenProps } from './ChatScreen';
import { useUIState } from '../contexts/UIStateContext';

const CHAT_ROOT_STYLE: React.CSSProperties = {
  display: 'flex',
  flex: 1,
  minHeight: 0,
  flexDirection: 'column',
  overflow: 'hidden',
};

const HIDDEN_CHAT_ROOT_STYLE: React.CSSProperties = {
  ...CHAT_ROOT_STYLE,
  visibility: 'hidden',
  pointerEvents: 'none',
};

/**
 * Main chat area extracted from App.tsx — the chat screen stays mounted across
 * view switches (Keep-Alive) so model catalog, scroll position, and draft
 * attachments survive settings/history navigation. HistoryView is rendered as
 * a sibling fixed overlay from App.tsx so the hidden chat layer never hides it.
 */
export const AppChatArea = (props: ChatScreenProps) => {
  const { currentView } = useUIState();
  const isChatView = currentView === 'chat';

  return (
    <div
      style={isChatView ? CHAT_ROOT_STYLE : HIDDEN_CHAT_ROOT_STYLE}
      aria-hidden={isChatView ? undefined : true}
      data-app-chat-area=""
    >
      <ChatScreen {...props} />
    </div>
  );
};
