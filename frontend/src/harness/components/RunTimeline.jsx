import React, { useEffect, useState } from 'react';
import { Disclosure, DisclosurePanel, DisclosureTitle, ProgressCircle } from '@react-spectrum/s2';
import AlertTriangle from '@react-spectrum/s2/icons/AlertTriangle';
import Checkmark from '@react-spectrum/s2/icons/Checkmark';
import InfoCircle from '@react-spectrum/s2/icons/InfoCircle';
import Lightbulb from '@react-spectrum/s2/icons/Lightbulb';
import StopProcessing from '@react-spectrum/s2/icons/StopProcessing';
import Tools from '@react-spectrum/s2/icons/Tools';
import CodeBlock from './CodeBlock';

const labels = { running: 'Running', done: 'Done', error: 'Failed', unknown: 'No result received' };
const excerpt = value => String(value || '').replace(/\s+/g, ' ').slice(0, 180);

function Fold({ className, label, children }) {
  return <Disclosure isQuiet density="compact" size="S" UNSAFE_className={className}>
    <DisclosureTitle><span className="agent-timeline-title">{label}</span></DisclosureTitle>
    <DisclosurePanel>{children}</DisclosurePanel>
  </Disclosure>;
}

function TimelineRow({ row }) {
  const tool = row.kind === 'tool';
  const Icon = tool ? (row.status === 'error' ? AlertTriangle : Tools) : row.kind === 'reasoning' ? Lightbulb : InfoCircle;
  const label = tool ? row.name || 'Tool' : row.kind === 'reasoning' ? 'Thinking' : 'Status';
  const preview = tool ? excerpt(row.arguments || row.result) : excerpt(row.text);
  return <div data-event-id={row.id} data-kind={row.kind}>
    <Fold className="agent-timeline-row" label={<>
      <Icon /><span className="agent-timeline-label">{label}</span>
      <span className="agent-timeline-excerpt">{preview || (row.streaming ? 'Generating…' : '')}</span>
      {tool && <small>{labels[row.status] || row.status}</small>}
    </>}>
      <div className="agent-timeline-detail">
        {tool ? <>
          {row.arguments ? <><p>Arguments</p><CodeBlock code={row.arguments} language="json" /></> : null}
          {row.result ? <><p>Tool output</p><CodeBlock code={row.result} /></> : null}
          {!row.result && row.status === 'running' ? <p>Waiting for tool result…</p> : null}
        </> : <div className="agent-thought-text">{row.text}</div>}
      </div>
    </Fold>
  </div>;
}

export function timelinePhases(rows = []) {
  const phases = [];
  for (const row of rows) {
    const key = `${row.turn ?? 'unassigned'}:${row.step ?? 'unassigned'}`;
    let phase = phases.at(-1);
    if (!phase || phase.key !== key) {
      phase = { id: row.id, key, rows: [] };
      phases.push(phase);
    }
    phase.rows.push(row);
  }
  return phases;
}

export default function RunTimeline({ rows = [], run = {}, pending = false, reconnecting, assistantLabel = null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!pending) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pending]);
  const hasTimeline = rows.length > 0 || pending || Boolean(run.startedAt);
  const identity = assistantLabel && <span className="agent-assistant-label">
    {assistantLabel}
    {!hasTimeline && run.status === 'failed' ? <small className="agent-failure">Incomplete</small> : null}
  </span>;
  if (!hasTimeline) return identity;
  const started = Date.parse(run.startedAt);
  const ended = pending ? now : Date.parse(run.finishedAt);
  const seconds = Number.isFinite(started) && Number.isFinite(ended) ? Math.max(0, Math.floor((ended - started) / 1000)) : null;
  const status = { queued: 'Queued', starting: 'Starting', running: 'Running', cancelling: 'Stopping',
    cleaning: 'Finishing', cancelled: 'Stopped', failed: 'Interrupted', interrupted: 'Interrupted', completed: 'Completed' };
  const failed = ['failed', 'interrupted'].includes(run.status);
  const title = reconnecting && !failed ? 'Reconnecting…' : status[run.status] || (pending ? 'Running' : 'Completed');
  const phases = timelinePhases(rows);
  return <section aria-label="Run timeline"><Fold className="agent-run-timeline"
    label={<>{identity}<span className="agent-run-status">
      {pending ? <ProgressCircle size="S" isIndeterminate aria-label="Running" /> : run.status === 'cancelled' ? <StopProcessing /> : failed ? <AlertTriangle /> : <Checkmark />}
      <span>{title}{seconds !== null ? ` · ${seconds}s` : ''}</span>
    </span></>}>
    <div className="agent-run-phases">{phases.map((phase, index) => {
      const live = pending && index === phases.length - 1;
      const tools = phase.rows.filter(row => row.kind === 'tool');
      const errors = tools.filter(row => row.status === 'error').length;
      const label = tools.length ? `${live ? 'Running' : 'Ran'} ${tools.length} tool${tools.length === 1 ? '' : 's'}${errors ? ` · ${errors} failed` : ''}`
        : live ? 'Analyzing' : 'Analysis complete';
      return <Fold key={phase.id} className="agent-run-phase"
        label={<span>{label}</span>}>
        {phase.rows.map(row => <TimelineRow key={row.id} row={row} />)}
      </Fold>;
    })}
    {!rows.length && pending ? <p className="agent-run-waiting">{run.status === 'queued'
      ? 'Waiting for an execution slot…' : 'Waiting for agent events…'}</p> : null}</div>
  </Fold></section>;
}
