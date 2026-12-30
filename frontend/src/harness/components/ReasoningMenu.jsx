import React from 'react';
import { ActionButton, Menu, MenuItem, MenuTrigger, Text } from '@react-spectrum/s2';
import ChevronDown from '@react-spectrum/s2/icons/ChevronDown';

const LABELS = new Map([['off', 'Off'], ['low', 'Low'], ['high', 'High'], ['max', 'Max']]);
const DEFAULT = 'Server default';
const TITLE = 'Reasoning effort';
const STATUS = {
  loading: 'Loading reasoning levels…',
  ready: 'This model uses the server default.',
  missing: 'The connected server does not provide reasoning levels.',
  failed: 'Unable to load reasoning levels. Try again.',
};
const label = level => level ? LABELS.get(level.id) ?? level.name : DEFAULT;

export default function ReasoningMenu({ options, value, onChange, onRetry }) {
  const { model, levels = [], status } = options;
  const selected = label(levels.find(level => level.id === value));
  const deploymentDefault = levels.find(level => level.id === options.default_effort);
  const canRetry = status === 'missing' || status === 'failed';

  // Preserve the trigger and its focus scope across loading, failure and retry.
  return <MenuTrigger>
    <ActionButton size="S" isQuiet aria-label={[TITLE, model, selected].filter(Boolean).join(' · ')}
      UNSAFE_className="agent-reasoning-trigger">
      <Text><span className="agent-reasoning-value">
        <span>{model || TITLE}</span>
        <strong className="agent-reasoning-current">{selected}</strong>
      </span></Text>
      <ChevronDown />
    </ActionButton>
    <Menu aria-label={TITLE} selectionMode={levels.length ? 'single' : 'none'}
      disallowEmptySelection selectedKeys={levels.length ? [value || 'server-default'] : []}
      shouldCloseOnSelect={Boolean(levels.length)}
      onSelectionChange={keys => {
        const [id] = keys;
        if (id) onChange(id === 'server-default' ? '' : id);
      }}>
      {!levels.length ? <MenuItem id="status" textValue={STATUS[status]} isDisabled={!canRetry}
        onAction={canRetry ? onRetry : undefined} UNSAFE_className="agent-reasoning-status">
        {canRetry && <Text>Retry</Text>}
        <Text slot={canRetry ? 'description' : 'label'}><span role="status">{STATUS[status]}</span></Text>
      </MenuItem> : <>
        <MenuItem id="server-default" aria-label={DEFAULT} textValue={DEFAULT}><Text>{DEFAULT}</Text>
          {deploymentDefault && <Text slot="description">{label(deploymentDefault)}</Text>}
        </MenuItem>
        {levels.map(level => <MenuItem id={level.id} key={level.id}>{label(level)}</MenuItem>)}
      </>}
    </Menu>
  </MenuTrigger>;
}
