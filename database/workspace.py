"""All writes are scoped to a verified browser and run in one Postgres transaction."""

import hashlib
from contextlib import contextmanager

from fastapi import HTTPException
from sqlalchemy import text

from .workspace_models import (
    Area,
    ImportedArea,
    area_feature,
    encode,
    feature,
    validated_value,
)

AREA_FIELDS = """
    id, label, source, geojson, revision, created_at, updated_at, deleted_at,
    ST_XMin(geom) AS west, ST_YMin(geom) AS south, ST_XMax(geom) AS east, ST_YMax(geom) AS north,
    ST_Area(geom::geography) AS area_m2"""
CONFLICT = 'A newer version exists. Reload before saving.'


@contextmanager
def writing(store, owner):
    with store.connect(owner=owner, write=True) as db:
        db.execute(
            text('INSERT INTO core.data_owners(owner) VALUES (:o) ON CONFLICT DO NOTHING'), {'o': owner}
        )
        yield db


def area_record(row):
    data = dict(row)
    bounds = {key: data.pop(key) for key in ('west', 'south', 'east', 'north')}
    for key in ('created_at', 'updated_at', 'deleted_at'):
        if data[key]:
            data[key] = data[key].isoformat()
    geometry_type = data['geojson']['geometry']['type']
    return dict(
        data,
        bounds=bounds,
        kind=geometry_type.lower(),
        geometry_type=geometry_type,
        center={'lng': (bounds['east'] + bounds['west']) / 2, 'lat': (bounds['north'] + bounds['south']) / 2},
    )


def areas(db, owner, ident=None, *, active=False, ids=None):
    sql = f'SELECT {AREA_FIELDS} FROM gis.study_areas WHERE owner=:o'
    params = {'o': owner}
    if active:
        sql += ' AND deleted_at IS NULL'
    if ident is not None:
        sql += ' AND id=:id'
        params['id'] = ident
    if ids is not None:
        sql += ' AND id=ANY(:ids)'
        params['ids'] = ids
    result = db.execute(text(sql + ' ORDER BY updated_at DESC,id'), params)
    return [area_record(r) for r in result.mappings()]


def get_area(db, owner, ident):
    rows = areas(db, owner, ident)
    if not rows:
        raise HTTPException(404, 'Saved area not found.')
    return rows[0]


def record_revision(db, owner, row):
    if not row:
        raise HTTPException(409, CONFLICT)
    snapshot = area_record(row)
    db.execute(
        text("""INSERT INTO gis.study_area_revisions(owner,id,revision,snapshot)
                  VALUES (:o,:id,:revision,CAST(:data AS jsonb))"""),
        {'o': owner, 'id': row['id'], 'revision': row['revision'], 'data': encode(snapshot, 2_100_000)},
    )
    return snapshot


def create_area(db, owner, area, *, importing=False):
    data = area.model_dump()
    params = {'o': owner, 'revision': 1, 'created_at': None, 'updated_at': None, 'deleted_at': None}
    params.update(data, geojson=encode(area_feature(area)))
    row = (
        db.execute(
            text(f"""
        INSERT INTO gis.study_areas(owner,id,label,source,geojson,revision,created_at,updated_at,deleted_at)
        VALUES (:o,:id,:label,:source,CAST(:geojson AS jsonb),:revision,
                COALESCE(:created_at,now()),COALESCE(:updated_at,now()),:deleted_at)
        ON CONFLICT DO NOTHING RETURNING {AREA_FIELDS}"""),
            params,
        )
        .mappings()
        .first()
    )
    if not row and importing:
        return None
    return record_revision(db, owner, row)


def change_area(db, owner, ident, change, action):
    current = get_area(db, owner, ident)
    if current['revision'] != change.expected_revision or bool(current['deleted_at']) != (
        action == 'restore'
    ):
        raise HTTPException(409, CONFLICT)
    updates = change.model_dump(exclude_none=True)
    area = Area(id=ident, **{k: updates.get(k, current[k]) for k in ('label', 'source', 'geojson')})
    row = (
        db.execute(
            text(f"""
        UPDATE gis.study_areas SET label=:label,source=:source,geojson=CAST(:geojson AS jsonb),
            revision=revision+1,updated_at=now(),deleted_at=CASE WHEN :deleting THEN now() ELSE NULL END
        WHERE owner=:o AND id=:id AND revision=:revision RETURNING {AREA_FIELDS}"""),
            {
                'o': owner,
                'id': ident,
                'revision': change.expected_revision,
                'deleting': action == 'delete',
                'label': area.label,
                'source': area.source,
                'geojson': encode(area_feature(area)),
            },
        )
        .mappings()
        .first()
    )
    return record_revision(db, owner, row)


def write_layers(db, owner, payload, *, importing=False):
    namespace = payload.store_namespace or 'business_layer_store'
    if namespace == 'study_areas':
        raise HTTPException(422, 'The saved area namespace is read only.')
    params = {'o': owner, 'ns': namespace, 'key': payload.store_key}
    ids = [r.id for r in payload.layers]
    if len(ids) != len(set(ids)):
        raise HTTPException(422, 'Duplicate layer identifiers.')
    # Serialize exact replacements with incremental upserts for this namespace.
    db.execute(
        text('SELECT pg_advisory_xact_lock(hashtextextended(:scope, 0))'),
        {'scope': encode([owner, namespace, payload.store_key])},
    )
    if payload.replace and not importing:
        db.execute(
            text("""UPDATE gis.business_layers SET deleted_at=now(),updated_at=now()
            WHERE owner=:o AND store_namespace=:ns AND store_key=:key
            AND deleted_at IS NULL AND NOT(id=ANY(:ids))"""),
            dict(params, ids=ids),
        )
    conflict = (
        'NOTHING'
        if importing
        else """UPDATE SET sort_index=excluded.sort_index,
        payload=excluded.payload,updated_at=now(),deleted_at=NULL"""
    )
    results = []
    for i, layer in enumerate(payload.layers):
        data = layer.model_dump(exclude_none=True)
        if layer.geojson is not None:
            data['geojson'] = feature(layer.geojson, polygon=False)
            data['geometry_type'] = data['geojson']['geometry']['type']
        data.setdefault('sort_index', i)
        row = db.scalar(
            text(f"""INSERT INTO gis.business_layers(owner,store_namespace,store_key,id,sort_index,payload)
            VALUES (:o,:ns,:key,:id,:pos,CAST(:data AS jsonb))
            ON CONFLICT (owner,store_namespace,store_key,id) DO {conflict} RETURNING payload"""),
            dict(params, id=layer.id, pos=data['sort_index'], data=encode(data, 2_100_000)),
        )
        if row:
            results.append(row)
    return results


def layers(db, owner, namespace, key, ids=None):
    # Project the current saved areas without a second, potentially stale geometry copy.
    if namespace == 'study_areas':
        rows = areas(db, owner, active=True, ids=ids) if key == 'saved' else []
    else:
        query = """SELECT payload FROM gis.business_layers WHERE owner=:o AND store_namespace=:ns
                   AND store_key=:key AND deleted_at IS NULL"""
        params = {'o': owner, 'ns': namespace or 'business_layer_store', 'key': key}
        if ids is not None:
            query += ' AND id=ANY(:ids)'
            params['ids'] = ids
        rows = db.scalars(text(query + ' ORDER BY sort_index,id'), params).all()
    if ids is None:
        return rows
    lookup = {row['id']: row for row in rows}
    return [lookup[i] for i in ids if i in lookup]


def write_setting(db, owner, setting, *, importing=False):
    raw, cid = validated_value(setting.key, setting.value)
    params = {'o': owner, 'key': setting.key, 'value': raw, 'revision': setting.expected_revision, 'cid': cid}
    if cid and not db.scalar(
        text("""SELECT true FROM core.conversations WHERE owner=:o AND id=:cid
                                      AND NOT deleted FOR SHARE"""),
        params,
    ):
        raise HTTPException(404, 'Conversation not found.')
    if not setting.expected_revision:
        sql = """INSERT INTO workspace.settings(owner,key,conversation_id,value,revision)
              VALUES (:o,:key,:cid,CAST(:value AS jsonb),1) ON CONFLICT DO NOTHING"""
    else:
        sql = """UPDATE workspace.settings SET value=CAST(:value AS jsonb),revision=revision+1,updated_at=now()
                 WHERE owner=:o AND key=:key AND revision=:revision"""
    revision = db.scalar(text(sql + ' RETURNING revision'), params)
    if not revision and not importing:
        raise HTTPException(409, CONFLICT)
    return revision


def import_once(db, owner, request, model):
    """One confirmed browser item and its receipt commit together. Never overwrite server edits."""
    if isinstance(model, ImportedArea):
        source = model.id
    elif request.kind == 'layer':
        if len(model.layers) != 1 or model.replace or model.store_namespace != 'business_layer_store':
            raise HTTPException(422, 'Import one browser layer at a time.')
        source = encode([model.store_key, model.layers[0].id])
    else:
        if model.expected_revision != 0 or model.value is None:
            raise HTTPException(422, 'Import cannot replace existing settings.')
        source = model.key
    digest = hashlib.sha256(encode(request.item, 8_000_000).encode()).hexdigest()
    inserted = db.scalar(
        text("""INSERT INTO migration.workspace_imports(owner,kind,source_key,digest)
           VALUES (:o,:kind,:source,:digest) ON CONFLICT DO NOTHING RETURNING true"""),
        {'o': owner, 'kind': request.kind, 'source': source, 'digest': digest},
    )
    if not inserted:
        return 'already_imported'
    writer = {'area': create_area, 'layer': write_layers, 'setting': write_setting}[request.kind]
    return 'imported' if writer(db, owner, model, importing=True) else 'kept_server'
