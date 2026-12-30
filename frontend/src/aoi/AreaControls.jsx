import React, { useEffect, useRef, useState } from 'react';
import {
  ActionButton, Button, ButtonGroup, Checkbox, Content, CustomDialog, DialogContainer, FileTrigger, Form,
  Heading, InlineAlert, Menu, MenuItem, MenuTrigger, SearchField, StatusLight, Text, TextField,
} from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import FolderOpen from '@react-spectrum/s2/icons/FolderOpen';
import DataUpload from '@react-spectrum/s2/icons/DataUpload';
import Close from '@react-spectrum/s2/icons/Close';
import More from '@react-spectrum/s2/icons/More';
import Refresh from '@react-spectrum/s2/icons/Refresh';
import { useAoiLibrary } from './AoiLibraryContext';
import { aoiSnapshot, exportAoiGeoJSON, newAoiId, snapshotFromRecord } from './snapshot.js';
import { formatGeometryArea, geometryAreaSquareMeters } from '../utils/geometryArea';
import BrowserImport from '../workspace/BrowserImport.jsx';
import './areas.css';

export default function AreaControls({ current, scopeKey, disabled, onUse, onEdit, onLocate, onClear,
  outlineVisible = true, onToggleOutline, historyOnly = false, hideEditAction = false, compact = false }) {
  const library = useAoiLibrary();
  const [view, setView] = useState(null), [draft, setDraft] = useState(null), [label, setLabel] = useState('');
  const [target, setTarget] = useState(null), [search, setSearch] = useState(''), [deleted, setDeleted] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const saveId = useRef(null), operation = useRef(0), scope = useRef(scopeKey);
  scope.current = scopeKey;
  useEffect(() => { operation.current++; setView(null); setBusy(false); setError(''); setNotice(''); }, [scopeKey]);
  useEffect(() => () => { operation.current++; }, []);
  const run = async action => {
    const token = ++operation.current, owner = scope.current;
    setBusy(true); setError('');
    try { await action(() => token === operation.current && owner === scope.current); }
    catch (cause) { if (token === operation.current && owner === scope.current) setError(cause.message || 'Unable to save this area. Original data has been kept.'); }
    finally { if (token === operation.current) setBusy(false); }
  };
  const startSave = (input, reference = null) => {
    setDraft(aoiSnapshot(input)); setLabel(input.label || 'Analysis area'); setTarget(reference);
    saveId.current = reference || historyOnly ? newAoiId() : input.id || newAoiId(); setError(''); setView('save');
  };
  const save = asNew => run(async stillCurrent => {
    const record = await library.save(draft, { label, id: !asNew && target ? target.id : saveId.current,
      expectedRevision: !asNew && target ? target.revision : undefined });
    if (stillCurrent()) { setNotice(`“${record.label}” saved${library.server ? ' to the server' : ' locally'}. Choose Use in Saved areas to apply it.`); setView(historyOnly ? null : 'library'); }
  });
  const exportArea = row => {
    const data = exportAoiGeoJSON(row);
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/geo+json' }));
    const link = document.createElement('a'); link.href = url; link.download = `${row.label.replace(/[^\w -]/g, '_') || 'area'}.geojson`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importFile = async files => {
    const file = files?.[0];
    if (!file) return;
    const owner = scope.current, token = ++operation.current;
    try {
      if (file.size > 2_000_000) throw new Error('Choose a GeoJSON file smaller than 2 MB.');
      const input = JSON.parse(await file.text());
      if (owner !== scope.current || token !== operation.current) return;
      const aoi = aoiSnapshot({ geojson: input, source: 'upload', label: input.properties?.label || input.properties?.name || file.name.replace(/\.(geo)?json$/i, '') });
      startSave(aoi);
    } catch (cause) { if (owner === scope.current && token === operation.current) setError(cause.message || 'Unable to read this GeoJSON.'); }
  };
  const use = (row, edit) => {
    try { (edit ? onEdit : onUse)?.(snapshotFromRecord(row)); setView(null); setError(''); setNotice(''); }
    catch (cause) { setError(cause.message); }
  };
  const rows = library.records.filter(row => Boolean(row.deleted_at) === deleted && row.label.toLowerCase().includes(search.toLowerCase()));
  const duplicate = draft && library.records.some(row => !row.deleted_at && row.id !== target?.id
    && JSON.stringify(row.geojson.geometry) === JSON.stringify(draft.geojson.geometry));
  const close = () => {
    if (view === 'import' && busy) return;
    operation.current++;
    setView(null);
    setBusy(false);
    setError('');
  };
  const showLibrary = () => { setView('library'); setError(''); library.reload(); };
  const boundaryLabel = outlineVisible ? 'Hide boundary' : 'Show boundary';
  const canSave = !busy && Boolean(label.trim()) && library.ready;
  const hasActions = !historyOnly && current && (onToggleOutline || onClear);
  return <div className="aoi-controls">
    {!historyOnly && <ActionButton size="S" isDisabled={disabled} onPress={showLibrary}>
      <FolderOpen /><Text>Saved areas</Text>
    </ActionButton>}
    {current && <ActionButton size="S" isDisabled={disabled || !library.ready} onPress={() => startSave(current,
      historyOnly ? null : current.edit_ref || current.aoi_ref)}>{historyOnly ? 'Save this area' : 'Save area'}</ActionButton>}
    {!historyOnly && !hideEditAction && current && onEdit && <ActionButton size="S" isDisabled={disabled}
      onPress={() => { try { onEdit(current); } catch (e) { setNotice(e.message); } }}>Edit area</ActionButton>}
    {hasActions && (compact ? <MenuTrigger key={`${scopeKey}:${current.id}`}>
      <ActionButton size="S" isDisabled={disabled} aria-label="More area actions"><More /></ActionButton>
      <Menu aria-label="Area actions" onAction={key => key === 'outline' ? onToggleOutline() : onClear()}>
        {onToggleOutline && <MenuItem id="outline">{boundaryLabel}</MenuItem>}
        {onClear && <MenuItem id="remove">Remove selection</MenuItem>}
      </Menu>
    </MenuTrigger> : <>
      {onToggleOutline && <ActionButton isQuiet size="S" isDisabled={disabled} onPress={onToggleOutline}>{boundaryLabel}</ActionButton>}
      {onClear && <ActionButton isQuiet size="S" isDisabled={disabled} onPress={onClear}>Remove selection</ActionButton>}
    </>)}
    {!view && notice && <small role="status">{notice}</small>}
    <DialogContainer onDismiss={close}>
      {view && <CustomDialog size={view === 'save' ? 'M' : 'L'} isDismissible={view !== 'import' || !busy} UNSAFE_className="aoi-dialog">
        <div className="aoi-heading">
          <Heading slot="title">{view === 'save' ? 'Save area' : view === 'import' ? 'Import browser data' : 'Saved areas'}</Heading>
          <ActionButton isQuiet aria-label="Close saved areas" isDisabled={view === "import" && busy} onPress={close}><Close /></ActionButton>
        </div>
        <div className="aoi-body">
          {view === 'import' ? <BrowserImport onBack={showLibrary} onBusy={setBusy} refresh={library.reload} /> : <>
          <p>{library.server ? 'Saved on the server for this anonymous browser session. Clearing site cookies removes access. Export GeoJSON to keep a copy.'
            : 'Saved in this browser for this site. Export GeoJSON to keep a backup or move an area to another device.'}</p>
          {(error || library.error) && <InlineAlert styles={style({ width: 'full' })} variant="negative" fillStyle="subtleFill">
            <Content>{error || library.error}</Content>
          </InlineAlert>}
          {view === 'save' ? <Form UNSAFE_className="aoi-save-form" onSubmit={event => {
            event.preventDefault();
            event.stopPropagation();
            if (canSave) save(false);
          }}>
            <TextField label="Area name" autoFocus value={label} maxLength={100} isRequired
              styles={style({width: 'full'})} onChange={setLabel} />
            <p>{draft && formatGeometryArea(geometryAreaSquareMeters(draft.geojson.geometry))} · {draft?.source}</p>
            {duplicate && <p>The same geometry is already in Saved areas. You can keep a separate named copy.</p>}
            <ButtonGroup>
              <Button type="submit" variant="accent" isDisabled={!canSave}>{busy ? 'Saving…' : target ? 'Save changes' : library.server ? 'Save to server' : 'Save locally'}</Button>
              {target && <Button type="button" variant="secondary" isDisabled={!canSave} onPress={() => save(true)}>Save as new</Button>}
              <Button type="button" variant="secondary" isDisabled={busy} onPress={() => setView(historyOnly ? null : 'library')}>Cancel</Button>
            </ButtonGroup>
          </Form> : <>
            <div className="aoi-toolbar">
              <SearchField aria-label="Find a saved area" placeholder="Find an area" value={search} onChange={setSearch}
                styles={style({ flexGrow: 1, minWidth: 0 })} />
              <Checkbox isEmphasized isSelected={deleted} onChange={setDeleted}>Show deleted</Checkbox>
              <FileTrigger acceptedFileTypes={['.json', '.geojson']} onSelect={importFile}>
                <ActionButton isDisabled={busy || !library.ready} aria-label="Import saved area GeoJSON">
                  <DataUpload /><Text>Import GeoJSON</Text>
                </ActionButton>
              </FileTrigger>
              {library.server && <ActionButton isDisabled={busy || !library.ready} onPress={() => { setError(''); setView('import'); }}>
                Import browser data
              </ActionButton>}
              <ActionButton isDisabled={busy} onPress={() => run(async () => { await (library.retry || library.reload)(); })}>
                <Refresh /><Text>Retry / refresh</Text>
              </ActionButton>
            </div>
            {notice && <div role="status"><StatusLight variant="positive">{notice}</StatusLight></div>}
            {!library.ready && <p role="status">Saved areas are not available yet. Original data has been kept.</p>}
            {library.ready && !rows.length && <p className="aoi-empty">No {deleted ? 'deleted' : 'saved'} areas found.</p>}
            <div className="aoi-list">{rows.map(row =>
              <article key={row.id} aria-label={`Saved area ${row.label}`}>
                <div className="aoi-row-info">
                  <strong>{row.label}</strong>
                  <small>{formatGeometryArea(geometryAreaSquareMeters(row.geojson.geometry))} · {row.source}{library.server && ' · v' + row.revision} · {new Date(row.updated_at).toLocaleDateString('en-US')}</small>
                </div>
                <div className="aoi-actions">
                  {row.deleted_at ? <Button size="S" variant="accent" isDisabled={busy} onPress={() => run(() => library.restore(row))}>Restore</Button> : <>
                    <Button size="S" variant="accent" isDisabled={busy || !onUse} onPress={() => use(row, false)}>Use</Button>
                    <ActionButton size="S" isDisabled={busy || !onLocate} onPress={() => onLocate?.(snapshotFromRecord(row))}>Locate</ActionButton>
                    <ActionButton size="S" isDisabled={busy || !onEdit} onPress={() => use(row, true)}>Edit on map</ActionButton>
                    <ActionButton size="S" isDisabled={busy} onPress={() => startSave(row, { id: row.id, revision: row.revision })}>Rename</ActionButton>
                    <ActionButton size="S" isDisabled={busy} onPress={() => run(() => library.remove(row))}>Delete</ActionButton>
                  </>}
                  <ActionButton size="S" onPress={() => exportArea(row)}>Export GeoJSON</ActionButton>
                </div>
              </article>)}</div>
          </>}
          </>}
        </div>
      </CustomDialog>}
    </DialogContainer>
  </div>;
}
