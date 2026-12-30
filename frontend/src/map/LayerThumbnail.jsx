import React, { useState } from 'react';
import {
  ActionButton, Content, Dialog, DialogTrigger, Heading, Image, ProgressCircle, Text,
} from '@react-spectrum/s2';
import ImageIcon from '@react-spectrum/s2/icons/Image';
import { publicPath } from '../utils/publicPath.js';

export default function LayerThumbnail({ layer }) {
  const [failedUrl, setFailedUrl] = useState(null);
  const url = publicPath(layer.thumbnail?.url);
  if (layer.thumbnailStatus === 'pending' && !url) return <div className="agent-layer-thumbnail agent-layer-no-preview">
    <ProgressCircle size="S" isIndeterminate aria-label="Generating static preview" />
  </div>;
  if (!url || failedUrl === url) return <div className="agent-layer-thumbnail agent-layer-no-preview"
    role="img" aria-label="Static preview unavailable">
    <ImageIcon /><span className="layer-preview-fallback">{url ? 'Preview unavailable' : 'No preview'}</span>
  </div>;
  const alt = `${layer.name} Static preview`;
  // Image owns its onError. Remove the whole trigger if the preview cannot load.
  return <div className="agent-layer-thumbnail" onErrorCapture={() => setFailedUrl(url)}>
    <DialogTrigger>
      <ActionButton size="XL" isQuiet aria-label={`View layer preview ${layer.name}`}>
        <Image src={url} alt={alt} loading="lazy" />
      </ActionButton>
      <Dialog isDismissible size="M">
        <Heading slot="title">{layer.name}</Heading>
        <Content>
          {/* Opt out of Dialog's cropped hero image slot for the full map extent. */}
          <Image slot={null} src={url} alt={alt} UNSAFE_className="layer-preview-image" />
          <Text>Static layer preview using the same visualization settings as the map.</Text>
        </Content>
      </Dialog>
    </DialogTrigger>
  </div>;
}
