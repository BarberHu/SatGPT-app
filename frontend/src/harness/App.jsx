import { workspaceStorage, REASONING_KEY as REASONING_PREFERENCE } from '../workspace/storage.js';
import React, { useEffect, useRef, useState } from 'react';
import { ActionButton, Content, InlineAlert, Tooltip, TooltipTrigger } from '@react-spectrum/s2';
import Add from '@react-spectrum/s2/icons/Add';
import Chat from '@react-spectrum/s2/icons/Chat';
import ChevronDoubleLeft from '@react-spectrum/s2/icons/ChevronDoubleLeft';
import ChevronDown from '@react-spectrum/s2/icons/ChevronDown';
import Close from '@react-spectrum/s2/icons/Close';
import History from '@react-spectrum/s2/icons/History';
import FloatingPanel, { useCompactMap } from '../workspace/FloatingPanel';
import { useAgentChat } from './hooks/useAgentChat';
import { useAgentMap } from './hooks/useAgentMap';
import { useAgentRegion } from './hooks/useAgentRegion';
import { chatApi } from './chatApi';
import AreaControls from '../aoi/AreaControls';
import { getBoundsFromGeometry } from '../utils/aoi';
import { regionKey, selectionKey } from './map/regionSelection';
import ConversationSidebar from './components/ConversationSidebar';
import MessageList from './components/MessageList';
import Composer from './components/Composer';
import TaskProgress from './components/TaskProgress';
import MapWorkspace from './components/MapWorkspace';
import './app.css';
import '../styles/theme.css';


function readReasoningPreference() {
  try { return workspaceStorage().getItem(REASONING_PREFERENCE) ?? ''; }
  catch { return ''; }
}

export default function HarnessApp({ active = true }) {
  const narrow = useCompactMap();
  const [desktopOpen, setDesktopOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const open = narrow ? mobileOpen : desktopOpen;
  const setOpen = narrow ? setMobileOpen : setDesktopOpen;
  const [prompt, setPrompt] = useState('');
  const [reasoning, setReasoning] = useState({ status: 'loading' });
  const [reasoningRequest, setReasoningRequest] = useState(0);
  const [reasoningPreference, setReasoningPreference] = useState(readReasoningPreference);
  const historyButton = useRef(null);
  const historyCollapseButton = useRef(null);
  const focusAfterRender = useRef(null);
  const chat = useAgentChat({ visible: active && open && !historyOpen });
  const conversationKey = chat.conversationId ?? chat.draftKey;
  const map = useAgentMap(chat.conversationId, chat.messages);
  const region = useAgentRegion(chat.conversationId, chat.messages, active, chat.draftKey);
  useEffect(() => {
    if (!active) return undefined;
    const request = new AbortController();
    setReasoning({ status: 'loading' });
    chatApi.reasoning(request.signal).then(options => {
      if (!request.signal.aborted) setReasoning({ ...options, status: 'ready' });
    }).catch(error => {
      if (!request.signal.aborted) setReasoning({ status: error.status === 404 ? 'missing' : 'failed' });
    });
    return () => request.abort();
  }, [active, reasoningRequest]);
  const reasoningEffort = reasoning.levels?.some(level => level.id === reasoningPreference) ? reasoningPreference : '';
  const chooseReasoning = effort => {
    setReasoningPreference(effort);
    try { workspaceStorage().setItem(REASONING_PREFERENCE, effort); }
    catch { /* The preference still applies while the page is open. */ }
  };
  useEffect(() => {
    const target = focusAfterRender.current?.current;
    if (target) { target.focus(); focusAfterRender.current = null; }
  }, [historyOpen]);
  useEffect(() => { setPrompt(''); }, [conversationKey]);

  const conversationTitle = chat.conversations.find(item => item.id === chat.conversationId)?.title
    || chat.messages.find(item => item.role === 'user')?.content || 'New chat';
  const showHistory = show => {
    focusAfterRender.current = show ? historyCollapseButton : historyButton;
    setHistoryOpen(show);
  };
  const changeConversation = async id => {
    if (chat.deleting) return;
    map.prepareConversationChange(Boolean(id && id !== chat.conversationId));
    if (await chat.changeConversation(id) && historyOpen) showHistory(false);
  };
  const deleteConversation = async id => {
    if (!await chat.deleteConversation(id)) return false;
    map.forgetConversation(id);
    try {
      workspaceStorage().removeItem(regionKey(id));
      workspaceStorage().removeItem(selectionKey(id));
    } catch { /* A storage restriction must not turn a successful deletion into a failure. */ }
    return true;
  };
  const navigationDisabled = chat.loading || chat.pending || chat.stopping || chat.deleting;
  const send = async () => {
    if (region.editing || region.error || chat.loading || chat.deleting) return;
    const text = prompt.trim();
    const geometry = region.snapshot();
    const area = geometry ? getBoundsFromGeometry(geometry) : null;
    const bounds = area ? [area.west, area.south, area.east, area.north] : map.bounds();
    if (text && bounds && await chat.send(text, bounds, geometry, region.metadata(), region.attach, reasoningEffort)) setPrompt('');
  };
  const editRegion = () => {
    if (region.begin() && narrow) setMobileOpen(false);
  };
  const focusLayer = layer => {
    if (narrow) {
      setMobileOpen(false);
      window.requestAnimationFrame(() => map.focusLayer(layer));
    } else map.focusLayer(layer);
  };
  return <div className="harness-app harness-shell" data-chat-collapsed={!open}>
    <FloatingPanel className="agent-chat-panel" label="conversation panel" icon={Chat} openText="Open chat"
      minWidth={360} defaultWidth={480} maxWidth={720} open={open} onOpenChange={setOpen}>
      {historyOpen && <ConversationSidebar conversations={chat.conversations} currentId={chat.conversationId}
        disabled={navigationDisabled} onNew={() => changeConversation()} onSelect={changeConversation}
        onDelete={deleteConversation} deleteError={chat.error} collapseButtonRef={historyCollapseButton}
        onCollapse={() => showHistory(false)} />}
      <section className="agent-chat" aria-label="Agent conversation" hidden={historyOpen}>
        <div className="agent-conversation-header">
          <TooltipTrigger>
            <ActionButton ref={historyButton} isQuiet aria-expanded={historyOpen} aria-label="Open conversation history"
              onPress={() => showHistory(true)}><History /></ActionButton>
            <Tooltip>Conversation history</Tooltip>
          </TooltipTrigger>
          <h2 title={conversationTitle}>{conversationTitle}</h2>
          {!historyOpen && <TooltipTrigger>
            <ActionButton isQuiet aria-label="New chat" onPress={() => changeConversation()} isDisabled={navigationDisabled}>
              <Add />
            </ActionButton>
            <Tooltip>New chat</Tooltip>
          </TooltipTrigger>}
          <TooltipTrigger>
            <ActionButton isQuiet aria-label="Collapse conversation panel" aria-expanded={open}
              onPress={() => setOpen(false)}>{narrow ? <ChevronDown /> : <ChevronDoubleLeft />}</ActionButton>
            <Tooltip>Collapse conversation panel</Tooltip>
          </TooltipTrigger>
        </div>
        <MessageList key={conversationKey} items={chat.items} loading={chat.loading}
          reconnecting={chat.reconnecting} onSuggest={setPrompt} onFocusLayer={focusLayer} />
        {chat.error && <div className="agent-chat-error">
          <InlineAlert variant="negative" fillStyle="subtleFill"><Content>
            {chat.error} <ActionButton isQuiet size="S" aria-label="Dismiss error" onPress={chat.clearError}><Close /></ActionButton>
          </Content></InlineAlert>
        </div>}
        {chat.activity ? <TaskProgress key={chat.activity.id} activity={chat.activity}
          reconnecting={chat.reconnecting} stopping={chat.stopping} /> : null}
        <Composer value={prompt} onChange={setPrompt} onSend={send} onStop={chat.stop}
          region={region} onEditRegion={editRegion}
          reasoning={reasoning} reasoningEffort={reasoningEffort} onReasoningChange={chooseReasoning}
          onReasoningRetry={() => setReasoningRequest(request => request + 1)}
          areaControls={<AreaControls hideEditAction current={region.aoi} scopeKey={`${active ? 'agent' : 'inactive'}:${conversationKey}`} disabled={!active || !region.ready || region.editing || chat.loading || chat.pending}
            onUse={region.use} onEdit={aoi => { if (region.begin(aoi) && narrow) setMobileOpen(false); }}
            onLocate={aoi => focusLayer({ bounds: [aoi.bounds.west,aoi.bounds.south,aoi.bounds.east,aoi.bounds.north] })}
            outlineVisible={region.outlineVisible} onToggleOutline={region.toggleOutline} /> }
          busy={chat.busy} pending={chat.pending} stopping={chat.stopping} stopDisabled={chat.loading || chat.deleting}
          mapReady={map.ready} disabled={chat.loading || chat.busy || chat.pending || chat.stopping || chat.deleting || !map.ready || region.editing || Boolean(region.error)} />
      </section>
    </FloatingPanel>
    <MapWorkspace map={map} region={region} active={active}
      onConfirmRegion={() => { if (region.confirm() && narrow) setMobileOpen(true); }} />
  </div>;
}
