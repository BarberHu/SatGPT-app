import React, { useState } from 'react';
import { parseDate } from '@internationalized/date';
import { Badge, Button, ButtonGroup, Content, DatePicker, Form, InlineAlert, NumberField } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { defaultPresetParams, localDate } from '../config/presetLayerCatalog';

const fill = style({ width: 'full', minWidth: 0 });
const yearFormat = { useGrouping: false, maximumFractionDigits: 0 };

export default function PresetParameterForm({ preset, onApply, disabled, initialParams, editing, onCancel }) {
  const [params] = useState(() => initialParams || defaultPresetParams(preset));
  const [error, setError] = useState('');
  const endLimit = parseDate(localDate(new Date()));

  function submit(event) {
    event.preventDefault();
    if (disabled) return;
    setError('');
    // Spectrum's named fields submit raw numbers and calendar dates (no time zone shift).
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try { onApply(values); }
    catch (cause) { setError(cause.message); }
  }

  return <Form UNSAFE_className="preset-parameters" onSubmit={submit}>
    {preset.model && <Badge size="S" variant="informative" fillStyle="subtle">Model-based index</Badge>}
    <p>{preset.infoText}</p>
    {preset.form === 'years' && <div className="preset-years">
      {['start', 'end'].map(side => <NumberField key={side} size="M" styles={fill}
        name={`year_${side}`} label={side === 'start' ? 'Start year' : 'End year'}
        defaultValue={Number(params[`year_${side}`])} minValue={1984} maxValue={2021}
        formatOptions={yearFormat} isRequired />)}
    </div>}
    {preset.form === 'dates' && <>
      <DatePicker name="time_start" label="Start date" size="S" styles={fill} isRequired
        minValue={parseDate(preset.model ? '2020-03-28' : '2000-11-01')} maxValue={endLimit}
        defaultValue={parseDate(params.time_start)} />
      <DatePicker name="time_end" label="End date (exclusive)" size="S" styles={fill} isRequired
        maxValue={endLimit} defaultValue={parseDate(params.time_end)} />
      <small>{preset.minRecentWindow}–{preset.maxRecentWindow} days. Source observations may lag. {preset.model ? 'Uses a preceding 3-year baseline.' : 'Selects monthly MODIS products by timestamp.'}</small>
      {preset.model && <NumberField size="S" styles={fill} name="cloud_threshold" label="Maximum scene cloud cover (%)"
        minValue={0} maxValue={100} defaultValue={Number(params.cloud_threshold)} isRequired />}
    </>}
    {preset.form === 'fixed' && <small>Fixed dataset · {preset.detailText}</small>}
    {error && <InlineAlert variant="negative" fillStyle="subtleFill"><Content>{error}</Content></InlineAlert>}
    <ButtonGroup size="M">
      <Button variant="accent" type="submit" isDisabled={disabled}>{editing ? 'Apply to this layer' : 'Load layer'}</Button>
      {onCancel && <Button variant="secondary" type="button" onPress={onCancel}>Cancel</Button>}
    </ButtonGroup>
  </Form>;
}
