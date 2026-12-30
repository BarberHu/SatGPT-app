import React from 'react';
import {
  ActionButton, Badge, Content, Dialog, DialogTrigger, Divider, Header, Heading, Image,
  Picker, PickerItem, Tab, TabList, Text, TextField, Tooltip, TooltipTrigger,
} from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import Camera from '@react-spectrum/s2/icons/Camera';
import Chat from '@react-spectrum/s2/icons/Chat';
import Layers from '@react-spectrum/s2/icons/Layers';
import Settings from '@react-spectrum/s2/icons/Settings';
import { publicPath } from '../utils/publicPath.js';
import WorkspaceHelp from './WorkspaceHelp';

function WorkspaceSettings() {
  return <DialogTrigger>
    <TooltipTrigger>
      <ActionButton isQuiet aria-label="Settings"><Settings /></ActionButton>
      <Tooltip>Settings</Tooltip>
    </TooltipTrigger>
    <Dialog size="S" isDismissible>
      <Heading slot="title">Settings</Heading>
      <Header><Badge variant="neutral">Coming soon</Badge></Header>
      <Content>
        <p className="satgpt-settings-note">
          SatGPT currently uses the server configuration. Support for personal Harness API keys is planned.
          This workspace does not collect or store your key.
        </p>
        <TextField label="Harness API Key" type="password" isDisabled autoComplete="off"
          styles={style({ width: 'full' })} placeholder="Available in a future release" />
      </Content>
    </Dialog>
  </DialogTrigger>;
}

export default function WorkspaceHeader({ mode, canCapture, capturing, onCapture, captureHint,
  basemaps, basemapId, canChangeBasemap, basemapSwitching, onBasemapChange }) {
  return <header className="satgpt-topbar" aria-label="SatGPT workspace">
    <div className="satgpt-topbar-brand">
      <Image UNSAFE_className="satgpt-topbar-mark" src={publicPath('/assets/images/satgpt-avatar.png')}
        width={30} height={30} alt="" />
      <Image UNSAFE_className="satgpt-topbar-wordmark" src={publicPath('/assets/images/satgpt-wordmark.png')}
        width={2954} height={369} alt="SatGPT Logo" />
    </div>
    <TabList UNSAFE_className="satgpt-mode-tabs">
      <Tab id="basic" data-mode="basic" aria-label="Static layers">
        <Layers /><Text UNSAFE_className="satgpt-mode-label">Static layers</Text>
      </Tab>
      <Tab id="agent" data-mode="agent" aria-label="Intelligent analysis">
        <Chat /><Text UNSAFE_className="satgpt-mode-label">Intelligent analysis</Text>
      </Tab>
    </TabList>
    <div className="satgpt-topbar-actions">
      {basemaps?.length > 1 && <div className="satgpt-basemap" aria-busy={basemapSwitching}>
        <Text UNSAFE_className="satgpt-basemap-label">Basemap</Text>
        <Picker aria-label="Basemap" value={basemapId} onChange={onBasemapChange}
          isDisabled={!canChangeBasemap} menuWidth={192} styles={style({ width: 'full', minWidth: 0 })}>
          {basemaps.map(({ id, label }) => <PickerItem key={id} id={id}>{label}</PickerItem>)}
        </Picker>
      </div>}
      <TooltipTrigger>
        <ActionButton isQuiet aria-label="Save map image" isPending={capturing}
          isDisabled={!canCapture} aria-description={!canCapture ? captureHint : undefined}
          onPress={onCapture}><Camera /></ActionButton>
        <Tooltip>Save current map image</Tooltip>
      </TooltipTrigger>
      <Divider orientation="vertical" size="S" styles={style({ height: 20 })} />
      <WorkspaceHelp mode={mode} />
      <WorkspaceSettings />
    </div>
  </header>;
}
