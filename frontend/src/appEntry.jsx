import React from 'react';
import ReactDOM from 'react-dom/client';
import 'mapbox-gl/dist/mapbox-gl.css';
import '@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css';
import './styles/main.css';
import ModeRoot from './ModeRoot';
import WorkspaceBoot from './workspace/WorkspaceBoot';
import WorkspaceTheme from './design/WorkspaceTheme';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode><WorkspaceTheme><WorkspaceBoot><ModeRoot /></WorkspaceBoot></WorkspaceTheme></React.StrictMode>
);
