import React, { useEffect, useState } from 'react';
import { Button, ButtonGroup, Checkbox, ProgressBar } from '@react-spectrum/s2';
import { previewBrowserData, importSelected } from './legacy.js';
import { workspaceStorage } from './storage.js';
import { areaChanged } from '../aoi/serverRepository.js';

export default function BrowserImport({ onBack, onBusy, refresh }) {
  const [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    previewBrowserData().then(data => { if (active) setPreview(data); });
    return () => { active = false; };
  }, []);
  const busy = progress != null && !result;
  const run = async () => {
    setProgress(0); onBusy(true); setError('');
    try {
      if (!await workspaceStorage().flush()) {
        setError('Resolve unsaved workspace changes before importing.'); setProgress(null); return;
      }
      const items = preview.items.filter((item, i) => selected.has(i));
      const outcome = await importSelected(items, setProgress);
      areaChanged(); await refresh();
      setResult(outcome);
    } finally { onBusy(false); }
  };
  if (result) return <>
    <p role="status">{result.imported} imported · {result.kept} already saved or skipped · {result.failed.length} failed</p>
    {result.failed.map((item, i) => <p key={i}>{item}</p>)}
    <p>Original browser data was kept. Reload to apply the imported workspace settings. Save any open drafts first.</p>
    <ButtonGroup>
      <Button variant="accent" onPress={() => window.location.reload()}>Reload workspace</Button>
      <Button variant="secondary" onPress={onBack}>Back to saved areas</Button>
    </ButtonGroup>
  </>;
  return <>
    <p>Only select your own data from this browser. Selected items will be linked to your current anonymous session.
      Existing server records and original browser data will be kept.</p>
    {preview ? <>
      {preview.warnings.map((item, i) => <p key={i}>{item}</p>)}
      {preview.items.length ? <>
        <Checkbox isSelected={selected.size === preview.items.length} isDisabled={busy}
          isIndeterminate={selected.size > 0 && selected.size < preview.items.length}
          onChange={all => setSelected(new Set(all ? preview.items.keys() : []))}>Select all ({preview.items.length})</Checkbox>
        <div className="workspace-preview">{preview.items.map(({ label }, i) =>
          <Checkbox key={i} isDisabled={busy} isSelected={selected.has(i)}
            onChange={state => { const next = new Set(selected); if (state) next.add(i); else next.delete(i); setSelected(next); }}>
            {label}
          </Checkbox>)}</div>
      </> : <p>No eligible browser data found on this site.</p>}
    </> : <p role="status">Reading browser data…</p>}
    {busy && <ProgressBar label="Importing" value={progress} maxValue={selected.size} />}
    {error && <p role="alert">{error}</p>}
    <ButtonGroup>
      <Button variant="accent" onPress={run} isDisabled={busy || !selected.size}>Import selected ({selected.size})</Button>
      <Button variant="secondary" isDisabled={busy} onPress={onBack}>Cancel</Button>
    </ButtonGroup>
  </>;
}
