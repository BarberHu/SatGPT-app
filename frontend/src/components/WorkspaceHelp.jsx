import React from 'react';
import {
  ActionButton, Content, Dialog, DialogTrigger, Heading, Image, InlineAlert, Link, Tooltip, TooltipTrigger,
} from '@react-spectrum/s2';
import HelpCircle from '@react-spectrum/s2/icons/HelpCircle';
import { publicPath } from '../utils/publicPath.js';

const imageUrl = publicPath('/assets/help/satgpt-pro-2-0-interface-overview.png');
const imageAlt = 'Annotated SATGPT screenshots. Static layers shows the layer library, grid selection, and a loaded water classification layer. Intelligent analysis shows conversation history, the prompt composer, and a drawn analysis area on the map.';

export default function WorkspaceHelp({ mode }) {
  return <DialogTrigger>
    <TooltipTrigger>
      <ActionButton isQuiet aria-label="Help"><HelpCircle /></ActionButton>
      <Tooltip>Help</Tooltip>
    </TooltipTrigger>
    <Dialog size="XL" isDismissible>
      <Heading slot="title">SATGPT User Guide</Heading>
      <Content>
        <div className="satgpt-help-tutorial-heading">
          <Heading level={3} slot={null}>SATGPT Pro 2.0 Interface Overview</Heading>
          <Link href={imageUrl} target="_blank" rel="noopener noreferrer">Open full-size image</Link>
        </div>
        <p className="satgpt-help-hint">{mode === 'agent'
          ? 'Ask about the current map view, draw an area, or choose a saved area before sending your question.'
          : 'Select a grid cell on the map, then load a layer from the library. Use Current layers to compare results.'}</p>
        <Image slot={null} UNSAFE_className="satgpt-help-image" src={imageUrl} alt={imageAlt}
          width={1920} height={2736} renderError={() =>
            <InlineAlert variant="notice" fillStyle="subtleFill">
              <Content>Unable to load the tutorial image. Try opening the full-size image.</Content>
            </InlineAlert>} />
      </Content>
    </Dialog>
  </DialogTrigger>;
}
