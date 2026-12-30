import React, { useEffect, useState } from 'react';
import { Button, Content, InlineAlert, ProgressCircle } from '@react-spectrum/s2';
import { initializeWorkspace } from './storage.js';
import './workspace.css';

function SyncNotice({ store }) {
  const [state, setState] = useState(store.status);
  useEffect(() => {
    const unsubscribe = store.subscribe(() => setState(store.status()));
    const save = () => { if (document.visibilityState === 'hidden') store.flush({ leaving: true }); };
    const leave = () => store.flush({ leaving: true });
    document.addEventListener('visibilitychange', save);
    window.addEventListener('pagehide', leave);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', save);
      window.removeEventListener('pagehide', leave);
    };
  }, [store]);
  if (state === 'ready' || state === 'saving') return null;
  const conflict = state === 'conflict';
  return <div className="workspace-sync" role="alert">
    <InlineAlert variant="negative" fillStyle="subtleFill">
      <Content>{conflict ? 'Workspace changed in another tab or session. Reload to use the server version.'
        : 'Workspace changes have not been saved. Keep this tab open and retry.'}</Content>
    </InlineAlert>
    <Button size="S" variant="secondary" onPress={() => conflict ? window.location.reload() : store.flush({ retry: true })}>
      {conflict ? 'Reload' : 'Retry save'}
    </Button>
  </div>;
}

export default function WorkspaceBoot({ children }) {
  const [attempt, retry] = useState(0);
  const [state, setState] = useState({});
  useEffect(() => {
    let active = true;
    initializeWorkspace().then(store => { if (active) setState({ ready: true, store }); })
      .catch(() => { if (active) setState({ failed: true }); });
    return () => { active = false; };
  }, [attempt]);
  if (!state.ready) return <div className="workspace-boot">
    {state.failed ? <>
      <InlineAlert variant="negative"><Content>Workspace unavailable. Your saved data has been kept.</Content></InlineAlert>
      <Button variant="accent" onPress={() => { setState({}); retry(n => n + 1); }}>Retry</Button>
    </> : <ProgressCircle aria-label="Loading workspace" isIndeterminate />}
  </div>;
  return <>{children}{state.store && <SyncNotice store={state.store} />}</>;
}
