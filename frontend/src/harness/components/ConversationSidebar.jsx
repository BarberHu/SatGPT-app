import { isActiveTask } from '../taskStatus';
import React, { useRef, useState } from 'react';
import {
  ActionButton, Button, ButtonGroup, Content, Dialog, DialogContainer, Heading, InlineAlert,
  ProgressCircle, StatusLight, Text,
} from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import Close from '@react-spectrum/s2/icons/Close';
import Add from '@react-spectrum/s2/icons/Add';
import ConversationActions from './ConversationActions';

function groupedConversations(conversations) {
  const now = new Date(), start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const groups = [{ label: null, rows: [] }, { label: 'Today', rows: [] }, { label: 'Earlier', rows: [] }];
  for (const item of conversations) {
    const date = typeof item.updated_at === 'string' && item.updated_at ? new Date(item.updated_at) : null;
    const group = !date || !Number.isFinite(date.getTime()) ? 0 : date.toDateString() === now.toDateString() ? 1 : date < start ? 2 : 0;
    groups[group].rows.push(item);
  }
  return groups.filter(group => group.rows.length);
}

export default function ConversationSidebar({ conversations, currentId, disabled, onNew, onSelect, onCollapse, onDelete, deleteError, collapseButtonRef }) {
  const [selected, setSelected] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);
  const submitting = useRef(false);
  const newChatButton = useRef(null);
  const confirmDelete = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setDeleting(true);
    setFailed(false);
    try {
      if (await onDelete(selected.id)) {
        setSelected(null);
        // The invoking row is gone. Return focus to the nearest stable action.
        window.requestAnimationFrame(() => newChatButton.current?.focus());
      }
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      submitting.current = false;
      setDeleting(false);
    }
  };
  return <aside className="agent-history" aria-label="Conversation history" onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented && event.currentTarget.contains(event.target) && onCollapse) {
      event.stopPropagation();
      onCollapse();
    }
  }}>
    <div className="agent-history-header">
      <h2>Conversations</h2>
      <ActionButton ref={newChatButton} size="S" isQuiet onPress={onNew} isDisabled={disabled} aria-label="New chat">
        <Add />
      </ActionButton>
      {onCollapse && <ActionButton ref={collapseButtonRef} size="S" isQuiet
        aria-label="Close conversation history"
        onPress={onCollapse}>
        <Close />
      </ActionButton>}
    </div>
    <nav className="agent-conversations" aria-label="Conversations">
      {conversations.length === 0 ? <p className="agent-history-empty">Your conversations will appear here</p> : null}
      {groupedConversations(conversations).map(group => <section key={group.label || 'undated'}>
      {group.label ? <h3 className="agent-history-label">{group.label}</h3> : null}
      {group.rows.map(item => {
        const active = isActiveTask(item.task_status);
        const statusLabel = { queued: 'Queued', starting: 'Starting', running: 'Running',
          cancelling: 'Stopping', cleaning: 'Finishing' }[item.task_status];
        return <div key={item.id} className="agent-conversation-row">
          <ActionButton isQuiet isDisabled={disabled && item.id !== currentId} aria-label={item.title}
            UNSAFE_className={`agent-conversation ${item.id === currentId ? 'is-current' : ''}`}
            aria-current={item.id === currentId ? 'page' : undefined} onPress={() => onSelect(item.id)}>
            <Text><span className="agent-conversation-line">
              <span className="agent-conversation-title" title={item.title}>{item.title}</span>
              {active ? <span role="status" aria-label={statusLabel}>
                <ProgressCircle size="S" isIndeterminate aria-label={statusLabel} />
              </span> : item.unread && item.id !== currentId ? <StatusLight variant="informative" role="status" size="S" aria-label="Unread response" /> : null}
            </span></Text>
          </ActionButton>
          {onDelete && <ConversationActions title={item.title} disabled={disabled || active}
            onDelete={() => { setFailed(false); setSelected(item); }} />}
        </div>;
      })}</section>)}
    </nav>
    <DialogContainer onDismiss={() => { if (!submitting.current) setSelected(null); }}>
      {selected && <Dialog size="S" isKeyboardDismissDisabled={deleting} UNSAFE_className="agent-delete-dialog">
        <Heading slot="title">Delete conversation?</Heading>
        <Content>
          <p>This will delete “{selected.title}” from your conversation history. This cannot be undone.</p>
          {failed && <InlineAlert styles={style({ width: 'full' })} variant="negative" fillStyle="subtleFill">
            <Content>{deleteError || 'Unable to delete the conversation. Please try again.'}</Content>
          </InlineAlert>}
        </Content>
        <ButtonGroup>
          <Button autoFocus variant="secondary" isDisabled={deleting} onPress={() => setSelected(null)}>Cancel</Button>
          <Button variant="negative" isDisabled={deleting} onPress={confirmDelete}>{deleting ? 'Deleting…' : 'Delete'}</Button>
        </ButtonGroup>
      </Dialog>}
    </DialogContainer>
  </aside>;
}
