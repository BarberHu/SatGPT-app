import React, { useId, useState } from 'react';
import { ActionButton, Badge, Text } from '@react-spectrum/s2';
import ChevronDown from '@react-spectrum/s2/icons/ChevronDown';
import ChevronUp from '@react-spectrum/s2/icons/ChevronUp';
import Layers from '@react-spectrum/s2/icons/Layers';
import './layers.css';

/** Keep the scroll area mounted so switching modes or drawing never resets layer controls. */
export default function LayerPanel({ count, children, className = '', scrollClassName = '', editing = false,
  open, onOpenChange }) {
  const [localOpen, setLocalOpen] = useState(true);
  const contentId = useId();
  const preferredOpen = open ?? localOpen;
  const expanded = preferredOpen && !editing;
  const Chevron = expanded ? ChevronUp : ChevronDown;
  return <section className={`workspace-layer-panel ${className}${expanded ? '' : ' is-collapsed'}${editing ? ' is-editing' : ''}`} aria-label="Current layers">
    <ActionButton isQuiet UNSAFE_className="workspace-layer-heading" aria-expanded={expanded}
      aria-controls={contentId} isDisabled={editing}
      onPress={() => onOpenChange ? onOpenChange(!preferredOpen) : setLocalOpen(!preferredOpen)}>
      <Text><span className="layer-panel-title"><Layers /><strong>Current layers</strong>
        <Badge size="S" variant={count ? 'informative' : 'neutral'} fillStyle="subtle"
          UNSAFE_className="workspace-layer-count">{count}</Badge>
        <Chevron /></span></Text>
    </ActionButton>
    <div id={contentId} className={`workspace-layer-scroll ${scrollClassName}`} hidden={!expanded}>{children}</div>
  </section>;
}
