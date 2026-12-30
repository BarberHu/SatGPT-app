import React from 'react';
import { ActionButton, Button, Form, ProgressCircle, StatusLight, Text, TextArea } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import ArrowUpSend from '@react-spectrum/s2/icons/ArrowUpSend';
import Close from '@react-spectrum/s2/icons/Close';
import Edit from '@react-spectrum/s2/icons/Edit';
import Location from '@react-spectrum/s2/icons/Location';
import Polygon5 from '@react-spectrum/s2/icons/Polygon5';
import StopProcessing from '@react-spectrum/s2/icons/StopProcessing';
import ReasoningMenu from './ReasoningMenu';
import { regionPresentation } from '../map/regionPresentation';

export default function Composer({ value, onChange, onSend, onStop, busy, pending, stopping, stopDisabled, disabled,
  mapReady, region, onEditRegion, areaControls, reasoning, reasoningEffort, onReasoningChange, onReasoningRetry }) {
  const area = regionPresentation(region, mapReady);
  const canSend = Boolean(value.trim()) && !disabled && !region?.editing && !busy && !pending;
  const send = event => {
    event.preventDefault();
    if (canSend) onSend();
  };
  const handleKey = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent?.isComposing && !event.isComposing && event.keyCode !== 229) send(event);
  };
  return <div className="agent-composer-wrap">
    <Form UNSAFE_className="agent-composer" onSubmit={send}>
      <TextArea aria-label="Message" value={value} onChange={onChange} onKeyDown={handleKey}
        styles={style({ width: 'full', minWidth: 0, maxHeight: 160 })}
        placeholder="Ask about the map, explore data, or start an analysis…" />
      <div className="agent-composer-area">
        <div className={`agent-region-entry agent-region-entry--${area.state}`} role="group" aria-label="Analysis area">
          {area.state === 'viewport' ? <>
            <span className="agent-region-viewport"><Location /><span>{area.label}</span></span>
            <ActionButton size="S" onPress={onEditRegion} isDisabled={!region?.ready || pending} aria-label="Draw analysis area">
              <Polygon5 /><Text>Draw area</Text>
            </ActionButton>
          </> : <>
            <Polygon5 />
            <span className="agent-region-label" role="status" title={area.label}>{area.label}</span>
            {area.state === 'confirmed' && <ActionButton isQuiet size="S" onPress={onEditRegion}
              isDisabled={!region?.ready || pending} aria-label="Edit analysis area"><Edit /></ActionButton>}
            <ActionButton isQuiet size="S" onPress={region?.editing ? region.cancel : region?.clear}
              isDisabled={pending} aria-label={region?.editing ? 'Cancel area editing' : 'Clear analysis area'}><Close /></ActionButton>
          </>}
        </div>
        {areaControls}
        {area.hint && (region?.error
          ? <StatusLight size="S" variant="negative" role="status">{area.hint}</StatusLight>
          : <p className="agent-region-hint">{area.hint}</p>)}
      </div>
      <div className="agent-composer-actions">
        {reasoning && <ReasoningMenu options={reasoning} value={reasoningEffort} onChange={onReasoningChange} onRetry={onReasoningRetry} />}
        {busy ? <Button type="button" variant="negative" onPress={onStop} isDisabled={stopping || stopDisabled}
          aria-label={stopping ? 'Stopping' : 'Stop response'}>
          {stopping ? <ProgressCircle size="S" isIndeterminate aria-label="Stopping" /> : <StopProcessing />}
        </Button> : <Button type="submit" variant="accent" isDisabled={!canSend} aria-label={pending ? 'Sending' : 'Send'}>
          {pending ? <ProgressCircle size="S" isIndeterminate aria-label="Sending" /> : <ArrowUpSend />}
        </Button>}
      </div>
    </Form>
    <p className="agent-composer-note">SatGPT can make mistakes. Check observation dates and data sources.</p>
  </div>;
}
