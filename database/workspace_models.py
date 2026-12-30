"""Validate rebuildable workspace state, without retaining runtime URLs or credentials."""

import json
import math
import re
from datetime import datetime
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from shapely.errors import ShapelyError
from shapely.geometry import shape

from basic.preset_layers import PRESETS, effective_parameters

AREA_KEY = 'satgpt:basic-study-area:v2'
PRESETS_KEY = 'satgpt:basic-presets:v1'
VIEW_KEY = 'satgpt:map-view:v1'
DISPLAY_KEY = 'satgpt:map-display:v1'
TILE_KEYS = ('satgpt:tiles:road:v1', 'satgpt:tiles:building:v1')
BASEMAP_KEY = 'satgpt:basemap:v1'
REASONING_KEY = 'satgpt:harness:reasoning-effort'
PER_CHAT = re.compile(r'satgpt:(agent:analysis-region:v2|harness:layers):(webgis-[0-9a-f]{32})')
Identifier = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r'^[A-Za-z0-9_.:-]{1,160}$')]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Revision = Annotated[int, Field(strict=True, gt=0, le=2**53 - 1)]


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False, str_strip_whitespace=True)


class Area(Input):
    id: Identifier
    label: Name
    source: Identifier = 'upload'
    geojson: dict


class ImportedArea(Area):
    revision: Revision = 1
    created_at: datetime | None = None
    updated_at: datetime | None = None
    deleted_at: datetime | None = None


class Change(Input):
    expected_revision: Revision


class EditArea(Change):
    label: Name | None = None
    source: Identifier | None = None
    geojson: dict | None = None


class Layer(Input):
    id: Identifier
    label: Name | None = None
    kind: Identifier | None = None
    source: Identifier | None = None
    geometry_type: Identifier | None = None
    bounds: dict[str, float] | None = None
    center: dict[str, float] | None = None
    geojson: dict | None = None
    created_at: str | None = Field(default=None, max_length=64)
    updated_at: str | None = Field(default=None, max_length=64)
    is_active: bool | None = None
    is_visible: bool | None = None
    sort_index: int | None = Field(default=None, ge=0, le=2**31 - 1)
    origin: Identifier | None = None
    layer_role: Identifier | None = None


class LayerSet(Input):
    store_namespace: Identifier | None = 'business_layer_store'
    store_key: Identifier
    layers: list[Layer] = Field(max_length=500)
    replace: bool = False


class Resolve(Input):
    store_namespace: Identifier | None = 'business_layer_store'
    store_key: Identifier
    layer_ids: list[Identifier] = Field(max_length=500)


class Setting(Input):
    key: str = Field(max_length=192)
    value: dict | list | str | None
    expected_revision: int = Field(ge=0, le=2**53 - 1, strict=True)


class ImportItem(Input):
    confirmed: Literal[True]
    kind: Literal['area', 'layer', 'setting']
    item: dict


class Reference(Input):
    id: Identifier
    revision: Revision


class Snapshot(BaseModel):
    # Discard derived bounds, transient handles and any client-supplied URLs.
    id: Identifier
    source: Identifier
    label: Name
    geojson: dict
    aoi_ref: Reference | None = None
    edit_ref: Reference | None = None


class Selection(Input):
    schema_version: Literal[2]
    aoi: Snapshot | None
    outline_visible: bool


class Preset(Input):
    id: Identifier
    presetId: Identifier
    aoi: Snapshot
    params: dict
    visible: bool
    opacity: float = Field(ge=0, le=1)


class View(Input):
    center: tuple[float, float]
    zoom: float = Field(ge=0, le=24)
    bearing: float = Field(default=0, ge=-360, le=360)
    pitch: float = Field(default=0, ge=0, le=85)


class Display(Input):
    grid: bool
    terrain: bool
    buildings: bool


class Tiles(Input):
    geometry: dict
    visible: bool
    levels: list[Literal['major', 'secondary', 'local']] | None = Field(default=None, max_length=3)


class Choices(Input):
    visibility: dict[str, bool]
    removed: list[str]


def encode(value, limit=2_000_000):
    try:
        raw = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
        if r'\u0000' in raw or len(raw.encode()) > limit:
            raise ValueError()
        return raw
    except (ValueError, TypeError, RecursionError):
        raise HTTPException(422, 'Invalid or oversized workspace data.') from None


def feature(data, *, polygon=True):
    """Check the source ring before GEOS can close it implicitly. Never repair user geometry."""
    encode(data)
    geom = data.get('geometry') if data.get('type') == 'Feature' else data
    try:
        kind, coords = geom['type'], geom['coordinates']
        levels = {
            'Point': 0,
            'LineString': 1,
            'MultiPoint': 1,
            'Polygon': 2,
            'MultiLineString': 2,
            'MultiPolygon': 3,
        }
        if polygon and kind not in ('Polygon', 'MultiPolygon'):
            raise ValueError()

        def check(points, depth):
            if not isinstance(points, list) or not points:
                raise ValueError()
            if depth:
                if (
                    depth == 1
                    and kind in ('Polygon', 'MultiPolygon')
                    and (len(points) < 4 or points[0] != points[-1])
                ):
                    raise ValueError()
                for child in points:
                    check(child, depth - 1)
            elif (
                len(points) != 2
                or any(type(n) not in (int, float) or not math.isfinite(n) for n in points)
                or abs(points[0]) > 180
                or abs(points[1]) > 90
            ):
                raise ValueError()

        check(coords, levels[kind])
        geometry = {'type': kind, 'coordinates': coords}
        parsed = shape(geometry)
        if parsed.is_empty or not parsed.is_valid or (polygon and parsed.area <= 0):
            raise ValueError()
        props = data.get('properties') or {}
        if not isinstance(props, dict):
            raise TypeError()
        return {'type': 'Feature', 'properties': props, 'geometry': geometry}
    except (IndexError, KeyError, ValueError, TypeError, ShapelyError, OverflowError):
        raise HTTPException(422, 'Choose a valid WGS84 geometry with closed polygon rings.') from None


def area_feature(area):
    result = feature(area.geojson)
    result['properties'].update(id=area.id, label=area.label, source=area.source)
    return result


def validated_value(key, value):
    """Return a normalized setting plus the conversation it must belong to, if any."""
    match = PER_CHAT.fullmatch(key)
    cid = match[2] if match else None
    try:
        if (
            key not in (AREA_KEY, VIEW_KEY, BASEMAP_KEY, REASONING_KEY, PRESETS_KEY, DISPLAY_KEY, *TILE_KEYS)
            and not match
        ):
            raise ValueError()
        if value is None:
            return None, cid
        if key == VIEW_KEY:
            view = View.model_validate(value)
            if abs(view.center[0]) > 180 or abs(view.center[1]) > 85:
                raise ValueError()
            value = view.model_dump()
        elif key == DISPLAY_KEY:
            value = Display.model_validate(value).model_dump()
        elif key in TILE_KEYS:
            if not isinstance(value, list) or len(value) > 500:
                raise ValueError()
            tiles = []
            for entry in value:
                tile = Tiles.model_validate(entry)
                tile.geometry = feature(tile.geometry)['geometry']
                tiles.append(tile.model_dump())
            value = tiles
        elif key == BASEMAP_KEY:
            if value not in ('default', 'light', 'satellite-streets', 'outdoors'):
                raise ValueError()
        elif key == REASONING_KEY:
            if value not in ('', 'default', 'off', 'low', 'medium', 'high', 'max'):
                raise ValueError()
        elif key == PRESETS_KEY:
            if not isinstance(value, list) or len(value) > 200:
                raise ValueError()
            rows = []
            for raw in value:
                row = Preset.model_validate(raw)
                if row.presetId not in PRESETS or any(r['id'] == row.id for r in rows):
                    raise ValueError()
                row.params = effective_parameters(row.presetId, row.params)
                row.aoi.geojson = area_feature(row.aoi)
                rows.append(row.model_dump())
            value = rows
        elif key == AREA_KEY or match[1] == 'agent:analysis-region:v2':
            selection = Selection.model_validate(value)
            if selection.aoi:
                selection.aoi.geojson = area_feature(selection.aoi)
            value = selection.model_dump()
        else:
            choices = Choices.model_validate(value)
            for ident in [*choices.visibility, *choices.removed]:
                if not ident or len(ident) > 320 or '://' in ident or '?' in ident:
                    raise ValueError()
            value = choices.model_dump()
        return encode(value, limit=8_000_000), cid
    except (TypeError, ValueError, KeyError, OverflowError, ValidationError):
        raise HTTPException(422, 'Invalid workspace setting.') from None
