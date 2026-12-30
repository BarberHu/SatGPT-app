import React from 'react';
import { SharedMapViewport, useSharedMap } from '../map/SharedMapContext';
import BasicMapController from '../map/basic/BasicMapController';
import { ToggleButton, Tooltip, TooltipTrigger } from '@react-spectrum/s2';
import GridTypeLines from '@react-spectrum/s2/icons/GridTypeLines';
import { useAppContext } from '../context/AppContext';

function GridToggle() {
  const { gridClickEnabled, setGridClickEnabled } = useAppContext();
  return <TooltipTrigger>
    <ToggleButton isEmphasized aria-label="Toggle grid selection" isSelected={gridClickEnabled}
      onChange={setGridClickEnabled}><GridTypeLines /></ToggleButton>
    <Tooltip>{gridClickEnabled ? 'Hide grid and selected boundary' : 'Show grid and enable selection'}</Tooltip>
  </TooltipTrigger>;
}

/** Basic presentation binds to the common workspace; it never creates a map. */
export default function MapContainer({ active = true }) {
  const map = useSharedMap();
  return <>
    <SharedMapViewport active={active} />
    {map.ready && map.basicPort ? <BasicMapController map={map.basicPort} styleRevision={map.styleRevision}>
      <GridToggle />
    </BasicMapController> : null}
  </>;
}
