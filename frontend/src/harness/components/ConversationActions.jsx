import React, { useEffect, useState } from 'react';
import { ActionButton, Menu, MenuItem, MenuTrigger, Text } from '@react-spectrum/s2';
import More from '@react-spectrum/s2/icons/More';
import Delete from '@react-spectrum/s2/icons/Delete';

export default function ConversationActions({ title, disabled, onDelete }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  return <MenuTrigger isOpen={open && !disabled} onOpenChange={setOpen}>
    <ActionButton isQuiet size="S" aria-label={`Conversation options: ${title}`} isDisabled={disabled}>
      <More />
    </ActionButton>
    <Menu aria-label={`Actions for ${title}`} onKeyDown={event => {
      if (event.key === 'Tab') setOpen(false);
      else event.continuePropagation();
    }} onAction={() => { if (!disabled) onDelete(); }}>
      <MenuItem id="delete" isDestructive isDisabled={disabled}><Delete /><Text>Delete</Text></MenuItem>
    </Menu>
  </MenuTrigger>;
}
