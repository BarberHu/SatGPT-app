"""Same-origin, browser-owned workspace routes for SatGPT."""

import hashlib
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import ValidationError
from sqlalchemy import text

from basic import business_layer_store as legacy
from harness.app.identity import owner_for

from . import workspace as repo
from .workspace_models import (
    Area,
    Change,
    EditArea,
    ImportedArea,
    ImportItem,
    LayerSet,
    Resolve,
    Setting,
)

router = APIRouter()


def scope_id(owner):
    # Reject stale tabs after a new anonymous session. This identifier grants no access.
    return hashlib.sha256(('workspace:' + owner).encode()).hexdigest()[:32]


def browser(request: Request):
    owner = owner_for(request)
    if request.headers.get('x-workspace-scope', scope_id(owner)) != scope_id(owner):
        raise HTTPException(409, 'Browser session changed. Reload this page.')
    return owner


Owner = Annotated[str, Depends(browser)]


def storage(request, required=True):
    store = request.app.state.controller.store
    if getattr(store, 'backend', None) == 'postgresql':
        return store
    if required:
        raise HTTPException(503, 'PostgreSQL workspace is not configured.')


@router.get('/api/workspace')
def bootstrap(request: Request, owner: Owner):
    store = storage(request, False)
    if store is None:
        return {'storage': 'local'}
    with store.connect(owner=owner) as db:
        rows = (
            db.execute(
                text("""SELECT key,value,revision FROM workspace.settings s
           WHERE s.owner=:o AND (s.conversation_id IS NULL OR EXISTS
             (SELECT FROM core.conversations c WHERE c.owner=s.owner AND c.id=s.conversation_id AND NOT c.deleted))
           ORDER BY key"""),
                {'o': owner},
            )
            .mappings()
            .all()
        )
        return {'storage': 'postgresql', 'scope': scope_id(owner), 'settings': rows}


@router.put('/api/workspace')
def save_setting(request: Request, owner: Owner, setting: Setting):
    with repo.writing(storage(request), owner) as db:
        return {'revision': repo.write_setting(db, owner, setting)}


@router.post('/api/workspace/import')
def import_item(request: Request, owner: Owner, payload: ImportItem):
    try:
        model = {'area': ImportedArea, 'layer': LayerSet, 'setting': Setting}[payload.kind].model_validate(
            payload.item
        )
    except ValidationError:
        raise HTTPException(422, 'Invalid browser item. Original data has been kept.') from None
    with repo.writing(storage(request), owner) as db:
        return {'status': repo.import_once(db, owner, payload, model)}


@router.get('/api/study-areas')
def list_areas(request: Request, owner: Owner):
    with storage(request).connect(owner=owner) as db:
        return repo.areas(db, owner)


@router.post('/api/study-areas', status_code=201)
def create(request: Request, owner: Owner, payload: Area):
    with repo.writing(storage(request), owner) as db:
        return repo.create_area(db, owner, payload)


@router.get('/api/study-areas/{ident}')
def read(request: Request, owner: Owner, ident: str):
    with storage(request).connect(owner=owner) as db:
        return repo.get_area(db, owner, ident)


@router.get('/api/study-areas/{ident}/revisions')
def revisions(request: Request, owner: Owner, ident: str):
    with storage(request).connect(owner=owner) as db:
        repo.get_area(db, owner, ident)
        return db.scalars(
            text("""SELECT snapshot FROM gis.study_area_revisions
            WHERE owner=:o AND id=:id ORDER BY revision DESC"""),
            {'o': owner, 'id': ident},
        ).all()


@router.patch('/api/study-areas/{ident}')
def edit(request: Request, owner: Owner, ident: str, payload: EditArea):
    with repo.writing(storage(request), owner) as db:
        return repo.change_area(db, owner, ident, payload, 'edit')


@router.delete('/api/study-areas/{ident}')
def remove(request: Request, owner: Owner, ident: str, payload: Change):
    with repo.writing(storage(request), owner) as db:
        return repo.change_area(db, owner, ident, payload, 'delete')


@router.post('/api/study-areas/{ident}/restore')
def restore(request: Request, owner: Owner, ident: str, payload: Change):
    with repo.writing(storage(request), owner) as db:
        return repo.change_area(db, owner, ident, payload, 'restore')


@router.post('/api/business-layers/upsert')
def upsert(request: Request, owner: Owner, payload: LayerSet):
    store = storage(request, False)
    if store is None:
        rows = legacy.upsert_business_layers(
            owner_id=owner,
            store_namespace=payload.store_namespace,
            store_key=payload.store_key,
            layers=[layer.model_dump() for layer in payload.layers],
        )
    else:
        with repo.writing(store, owner) as db:
            rows = repo.write_layers(db, owner, payload)
    return {'success': True, 'data': rows}


def read_layers(request, owner, namespace, key, ids=None):
    store = storage(request, False)
    if store is None and ids is not None:
        rows = legacy.resolve_business_layers(
            owner_id=owner, store_namespace=namespace, store_key=key, layer_ids=ids
        )
    else:
        with storage(request).connect(owner=owner) as db:
            rows = repo.layers(db, owner, namespace, key, ids)
    if ids is not None and len(rows) != len(ids):
        raise HTTPException(404, 'Business layer not found.')
    return rows


@router.get('/api/business-layers')
def list_layers(
    request: Request, owner: Owner, store_key: str, store_namespace: str = 'business_layer_store'
):
    return {'success': True, 'data': read_layers(request, owner, store_namespace, store_key)}


@router.get('/api/business-layers/{layer_id}')
def get_layer(
    request: Request,
    owner: Owner,
    layer_id: str,
    store_key: str,
    store_namespace: str = 'business_layer_store',
):
    return {'success': True, 'data': read_layers(request, owner, store_namespace, store_key, [layer_id])[0]}


@router.post('/api/business-layers/batch-resolve')
def resolve(request: Request, owner: Owner, payload: Resolve):
    return {
        'success': True,
        'data': read_layers(request, owner, payload.store_namespace, payload.store_key, payload.layer_ids),
    }
