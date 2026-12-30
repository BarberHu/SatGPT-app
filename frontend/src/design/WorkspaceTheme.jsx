import React from 'react';
import { Provider } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };

export default function WorkspaceTheme({ children }) {
  return <Provider locale="en-US" colorScheme="light" background="base" styles={style({ height: 'full' })}>
    {children}
  </Provider>;
}
