import React from 'react';
import { ActionButton, Disclosure, DisclosureTitle, DisclosurePanel, Text } from '@react-spectrum/s2';
import Layers from '@react-spectrum/s2/icons/Layers';
import Location from '@react-spectrum/s2/icons/Location';
import AttachmentList from './AttachmentList';
import CodeBlock from './CodeBlock';

export default function ResultCards({ message, onFocusLayer }) {
  return <>
    <AttachmentList items={message.attachments} />
    {message.layers.length ? <div className="agent-result-layers" aria-label="Map results">
      {message.layers.map(layer => <div className="agent-result-card" key={layer.id}>
        <Layers /><div><strong>{layer.name}</strong><small>{layer.kind === 'geojson' ? 'OpenStreetMap' : 'Earth Engine'} · Map layer</small></div>
        {layer.bounds ? <ActionButton isQuiet size="S" onPress={() => onFocusLayer(layer)} aria-label={`Zoom to ${layer.name}`}><Location /><Text>Zoom to</Text></ActionButton> : null}
      </div>)}
    </div> : null}
    {message.code ? <Disclosure isQuiet density="compact"><DisclosureTitle>View GEE Python code</DisclosureTitle><DisclosurePanel>
      <CodeBlock code={message.code} language="python" label="GEE Python" />
    </DisclosurePanel></Disclosure> : null}
  </>;
}
