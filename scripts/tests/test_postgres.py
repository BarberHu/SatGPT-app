"""Opt-in integration tests with a dedicated migrated *_test database. Never touch a browser profile."""

import hashlib
import json
import os
import threading
import unittest
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from database.engine import engine_from_file
from database.manage import import_snapshot
from harness.app import geo_index
from harness.app.controller import TaskController
from harness.app.session_store import message
from harness.tests.runtime_fixture import (
    SimulatedRuntime,
    client_for,
    result,
    task_body,
    wait_for_task,
)

API = '/api/harness'
GEOM = {'type': 'Polygon', 'coordinates': [[[106, 10], [107, 10], [107, 11], [106, 10]]]}
DIR = os.getenv('SATGPT_PG_TEST_CONFIG_DIR')


@unittest.skipUnless(DIR, 'Set SATGPT_PG_TEST_CONFIG_DIR for real PostgreSQL/PostGIS tests')
class PostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        cls.root = Path(cls.temp.name)
        cls.state = cls.root / 'state' / 'multiuser'
        cls.state.mkdir(parents=True)
        test_key = hashlib.sha256(b'SatGPT isolated integration fixture only').digest()
        (cls.state / 'identity.key').write_bytes(test_key)
        folder = Path(DIR)
        app = folder / 'satgpt_test_app.json'
        admin = folder / 'satgpt_test_migrator.json'
        if any(json.loads(p.read_text())['dbname'] != 'satgpt_test' for p in (admin, app)):
            raise RuntimeError('Dedicated satgpt_test database required')
        (cls.state / 'postgres.json').write_text(json.dumps({'config': str(app)}))
        engine = engine_from_file(admin)
        cls.addClassCleanup(engine.dispose)
        with engine.begin() as db:
            if not db.scalar(text('SELECT identity_digest FROM core.instance')):
                import_snapshot(db, {'conversations': [], 'tasks': [], 'geo_data': []}, test_key, 'fixture')

    def setUp(self):
        self.release = threading.Event()
        self.read_spatial = {}
        self.start()
        self.addCleanup(self.release.set)

    def start(self):
        self.c = TaskController(
            self.root, runtime_factory=lambda *args: SimulatedRuntime(*args, run=self.fake)
        )
        self.addCleanup(self.stop, self.c)
        self.a, self.b = client_for(self.c), client_for(self.c)
        self.addCleanup(self.a.close)
        self.addCleanup(self.b.close)

    def stop(self, controller):
        if not controller.closed.is_set():
            controller.close()

    def fake(self, *, prompt, ctx, stop, **kw):
        if 'HOLD' in prompt:
            while not self.release.wait(0.02):
                if stop.is_set():
                    return result(reason='aborted')
        if ctx.get('area_ref'):
            scope = ctx['geo_context']
            ref = ctx['area_ref']
            area = geo_index.get(scope, ref, ('area',))
            directory = geo_index.artifact_directory(scope, ctx['task_id'])
            directory.mkdir(parents=True, exist_ok=True)
            (directory / ('a' * 32 + '.geojson')).write_text('{}')
            roads = geo_index.publish(
                scope,
                'roads',
                'a' * 32,
                {'count': 0},
                {'bounds': ctx['bounds'], 'analysis_region': area['geometry']},
            )
            self.read_spatial = {
                'scope': scope,
                'area': area,
                'roads': roads,
                'ref': ref,
                'found': geo_index.search(scope, {'area_ref': ref, 'kind': 'roads'}),
            }
        return result(text='Test completed')

    def submit(self, body):
        response = self.a.post(API + '/tasks', json=body)
        self.assertEqual(response.status_code, 202)
        return response.json()

    def test_idempotency_isolation_history_and_soft_delete(self):
        body = task_body(None, 'Test PostgreSQL history')
        task = self.submit(body)
        task_id, cid = task['id'], task['conversation_id']
        receipt = wait_for_task(self.a, task_id)
        self.assertEqual(receipt['status'], 'completed')
        self.assertEqual(self.submit(body)['id'], task_id)
        self.assertEqual(
            self.a.post(API + '/tasks', json={**body, 'prompt': 'Test changed'}).status_code, 409
        )
        base = API + '/conversations/' + cid
        self.assertEqual(len(self.a.get(base).json()['messages']), 2)
        self.assertEqual(self.a.get(API + '/conversations').json()['conversations'][0]['message_count'], 2)
        self.assertIn('completed', self.a.get(API + '/tasks/' + task_id + '/events').text)
        for path in (
            base,
            base + '/messages',
            API + '/tasks/' + task_id,
            API + '/tasks/' + task_id + '/events',
        ):
            self.assertEqual(self.b.get(path).status_code, 404)
        self.assertEqual(self.b.post(API + '/tasks/' + task_id + '/cancel').status_code, 404)
        self.assertEqual(self.b.delete(base).status_code, 404)
        self.assertEqual(self.a.delete(base).status_code, 200)
        self.assertEqual(self.a.get(base).status_code, 404)
        self.assertEqual(self.a.get(API + '/tasks/' + task_id).status_code, 404)

    def test_concurrency_cancel_queue(self):
        self.c.execution_slots = 1
        first = self.submit(task_body(None, 'Test HOLD until cancelled'))
        try:
            second = self.submit(task_body(None, 'Test queued'))
            response = self.a.post(API + '/tasks', json=task_body(first['conversation_id'], 'Test conflict'))
            self.assertEqual(response.status_code, 409)
            for job in [second, first]:
                self.assertEqual(self.a.post(API + '/tasks/' + job['id'] + '/cancel').status_code, 200)
                self.assertEqual(wait_for_task(self.a, job['id'])['status'], 'cancelled')
        finally:
            self.release.set()

    def test_postgis_private_worker_and_revocation(self):
        task = self.submit(task_body(None, 'Test area', analysis_region=GEOM))
        receipt = wait_for_task(self.a, task['id'])
        self.assertEqual(receipt['status'], 'completed', receipt.get('error'))
        actual = self.read_spatial
        self.assertEqual(actual['area']['geometry'], GEOM)
        self.assertEqual(actual['found']['matched'], 1)
        self.assertNotIn('db', actual['scope'])
        self.assertEqual(actual['found']['results'][0]['spatial_match'], 'covers_area')
        with self.assertRaises(ValueError):
            geo_index.get(actual['scope'], actual['ref'])
        store = self.c.store
        owner = actual['scope']['owner']
        with store.connect(owner=owner) as db:
            self.assertEqual(
                db.scalar(
                    text('SELECT ST_SRID(coverage_geom) FROM gis.geo_data WHERE ref=:ref'),
                    {'ref': actual['ref']},
                ),
                4326,
            )
        scope = store.geo_context(owner, task['conversation_id'], task['id'], replay=True)
        try:
            self.assertEqual(geo_index.get(scope, actual['ref'])['geometry'], GEOM)
            with self.assertRaises(ValueError):
                geo_index.publish(scope, 'roads', 'a' * 32, {'count': 0}, {'bounds': task['bounds']})
        finally:
            store.release_geo(scope)

    def test_rls_transaction_and_full_history(self):
        store = self.c.store
        owner = uuid.uuid4().hex
        with store.connect(write=True, owner=owner) as db:
            cid = store.new(db, owner)
            for i in range(211):
                store.append_message(db, owner, cid, message('user', f'Test history {i}', None))
        self.assertEqual(len(self.c.conversation(owner, cid)['messages']), 211)
        pages = []
        cursor = None
        while True:
            view = self.c.message_page(owner, cid, cursor, 37)
            pages[0:0] = view['messages']
            cursor = view['next_before']
            if not cursor:
                break
        self.assertEqual([m['content'] for m in pages], [f'Test history {i}' for i in range(211)])
        for other in (uuid.uuid4().hex, None):
            with store.connect(owner=other) as db:
                self.assertEqual(
                    db.scalar(
                        text('SELECT count(*) FROM core.messages WHERE conversation_id=:c'), {'c': cid}
                    ),
                    0,
                )
        with self.assertRaises(DBAPIError), store.connect(write=True, owner=uuid.uuid4().hex) as db:
            db.execute(text('INSERT INTO core.data_owners(owner) VALUES (:o)'), {'o': uuid.uuid4().hex})

    def test_reload_and_preview_are_owner_scoped(self):
        from harness.tests.test_layer_reload import POLYGON, URL, run_layers

        with patch.object(self.c.runtime, 'run', side_effect=run_layers):
            task = self.submit(task_body(None, 'Test two map layers', analysis_region=POLYGON))
            self.assertEqual(wait_for_task(self.a, task['id'])['status'], 'completed')
        base = API + '/conversations/' + task['conversation_id']
        before = self.a.get(base).json()['messages']
        url = before[1]['layers'][0]['thumbnail']['url']
        self.assertEqual(self.b.get(url).status_code, 404)
        self.assertEqual(self.a.get(url).status_code, 200)
        reload_url = base + '/layers/' + task['id'] + '-0/reload'

        def fresh(payload):
            return {
                'name': payload['visualization']['name'],
                'url': URL.format(name='new'),
                'bounds': payload['bounds'],
                'visualization': payload['visualization'],
            }

        with patch.object(self.c.runtime, 'reload', side_effect=fresh):
            self.assertEqual(self.b.post(reload_url).status_code, 404)
            self.assertEqual(self.a.post(reload_url).status_code, 200)
        after = self.a.get(base).json()['messages']
        self.assertEqual(after[1]['layers'][0]['reload_version'], 1)
        self.assertEqual(after[1]['layers'][1], before[1]['layers'][1])
        self.assertEqual(after[0], before[0])
        page = self.a.get(base + '/messages?limit=1').json()
        self.assertEqual(page['messages'], after[1:])
        self.assertEqual(
            self.a.get(base + '/messages?before=' + str(page['next_before'])).json()['messages'], after[:1]
        )
        self.assertEqual(self.a.get(base + '/messages?limit=101').status_code, 422)

    def test_mismatched_identity_fails_closed(self):
        from harness.app.session_store import open_store

        with TemporaryDirectory() as d:
            state = Path(d)
            with self.assertRaises(RuntimeError):
                open_store(state, required=True)
            (state / 'identity.key').write_bytes(os.urandom(32))
            (state / 'postgres.json').write_bytes((self.state / 'postgres.json').read_bytes())
            with self.assertRaisesRegex(RuntimeError, 'identity'):
                open_store(state, required=True)
            self.assertFalse((state / 'sessions.sqlite3').exists())

    def test_rollback_and_controller_lock(self):
        with self.assertRaises(RuntimeError):
            TaskController(self.root, runtime_factory=SimulatedRuntime)
        owner = uuid.uuid4().hex
        with (
            patch.object(self.c.store, 'append_message', side_effect=ValueError('simulated failure')),
            self.assertRaises(ValueError),
        ):
            self.c.create(owner, 'Test rollback', [1, 1, 2, 2], None, uuid.uuid4().hex)
        self.assertEqual(self.c.list_conversations(owner), [])
        self.assertFalse((self.state / 'sessions.sqlite3').exists())

    def test_restart_interrupts_unfinished_only(self):
        owner = uuid.uuid4().hex
        with self.c.lock:
            receipt = self.c.create(owner, 'Test restart', [1, 1, 2, 2], None, uuid.uuid4().hex)
            self.c.rotating = True
            self.c.closed.set()
        self.c.close()
        self.start()
        self.assertEqual(self.c.get(owner, receipt['id'])['status'], 'interrupted')
        view = self.c.conversation(owner, receipt['conversation_id'])
        self.assertEqual([m['role'] for m in view['messages']], ['user', 'assistant'])

    def workspace_clients(self):
        from database.workspace_api import router

        for client in (self.a, self.b):
            client.app.include_router(router)
        return self.a, self.b

    def test_workspace_area_history_and_isolation(self):
        a, b = self.workspace_clients()
        path = '/api/study-areas'
        item = {'id': 'area-1', 'label': 'Test lake', 'source': 'draw', 'geojson': GEOM}
        self.assertEqual(a.post(path, json=dict(item, owner='spoof')).status_code, 422)
        self.assertEqual(a.post(path, json=item, headers={'Origin': 'https://example.org'}).status_code, 403)
        self.assertEqual(a.post(path, json=item).status_code, 201)
        self.assertEqual(a.post(path, json=item).status_code, 409)
        row = a.get(path).json()[0]
        self.assertEqual(row['geojson']['geometry'], GEOM)
        self.assertGreater(row['area_m2'], 0)
        self.assertIn('no-store', a.get(path).headers['cache-control'])
        self.assertEqual(b.get(path).json(), [])
        saved = path + '/area-1'
        self.assertEqual(b.get(saved + '/revisions').status_code, 404)
        self.assertEqual(b.patch(saved, json={'label': 'Other', 'expected_revision': 1}).status_code, 404)
        patch = {'label': 'Renamed', 'expected_revision': 1}
        self.assertEqual(a.patch(saved, json=patch).json()['revision'], 2)
        self.assertEqual(a.patch(saved, json=patch).status_code, 409)
        layer = '/api/business-layers/area-1?store_namespace=study_areas&store_key=saved'
        self.assertEqual(a.get(layer).json()['data']['label'], 'Renamed')
        self.assertEqual(a.request('DELETE', saved, json={'expected_revision': 2}).status_code, 200)
        self.assertEqual(a.get(layer).status_code, 404)
        self.assertEqual(a.post(saved + '/restore', json={'expected_revision': 3}).json()['revision'], 4)
        versions = a.get(saved + '/revisions').json()
        self.assertEqual([r['revision'] for r in versions], [4, 3, 2, 1])
        self.assertEqual(versions[-1]['label'], 'Test lake')
        self.assertTrue(versions[1]['deleted_at'])
        self.assertEqual(b.post(path, json=item).status_code, 201)
        with self.c.store.connect() as db:
            for table in (
                'gis.study_areas',
                'gis.study_area_revisions',
                'gis.business_layers',
                'workspace.settings',
                'migration.workspace_imports',
            ):
                self.assertTrue(db.scalar(text('SELECT row_security_active(:name)'), {'name': table}))
                self.assertEqual(db.scalar(text('SELECT count(*) FROM ' + table)), 0)

    def test_workspace_import_once_no_resurrection(self):
        a, b = self.workspace_clients()
        path = '/api/workspace/import'
        data = {
            'kind': 'area',
            'item': {'id': 'old', 'label': 'Test imported', 'geojson': GEOM, 'revision': 7},
        }
        self.assertEqual(a.post(path, json=data).status_code, 422)
        data['confirmed'] = True
        self.assertEqual(a.post(path, json=data).json()['status'], 'imported')
        self.assertEqual(
            a.request('DELETE', '/api/study-areas/old', json={'expected_revision': 7}).status_code, 200
        )
        self.assertEqual(a.post(path, json=data).json()['status'], 'already_imported')
        self.assertTrue(a.get('/api/study-areas/old').json()['deleted_at'])
        for coords in (
            [[[1, 1], [2, 2], [1, 2], [2, 1], [1, 1]]],
            [[[1, 1], [2, 2], [0, 1], [1, 0]]],
            [[[181, 0], [0, 1], [0, 2], [181, 0]]],
        ):
            bad = dict(data, item=dict(data['item'], id='retry', geojson=dict(GEOM, coordinates=coords)))
            self.assertEqual(a.post(path, json=bad).status_code, 422)
        multi = {'type': 'MultiPolygon', 'coordinates': [GEOM['coordinates']]}
        valid = dict(data, item=dict(data['item'], id='retry', geojson=multi))
        self.assertEqual(a.post(path, json=valid).json()['status'], 'imported')
        self.assertEqual(a.get('/api/study-areas/retry').json()['geojson']['geometry'], multi)
        self.assertEqual(b.get('/api/study-areas').json(), [])

    def test_workspace_layers_atomic_replace_and_import(self):
        a, b = self.workspace_clients()
        path = '/api/business-layers'
        first = {'id': 'one', 'geojson': GEOM, 'is_visible': False}
        second = {'id': 'two', 'label': 'Test layer'}
        items = {'store_key': 'legacy', 'layers': [first, second]}
        self.assertEqual(a.post(path + '/upsert', json=items).status_code, 200)
        query = path + '?store_key=legacy'
        self.assertFalse(a.get(query).json()['data'][0]['is_visible'])
        self.assertEqual(b.get(query).json()['data'], [])
        resolve = {'store_key': 'legacy', 'layer_ids': ['two', 'one', 'two']}
        result = a.post(path + '/batch-resolve', json=resolve).json()['data']
        self.assertEqual([r['id'] for r in result], resolve['layer_ids'])
        self.assertEqual(b.post(path + '/batch-resolve', json=resolve).status_code, 404)
        bad = dict(items, replace=True, layers=[dict(first, geojson={})])
        self.assertEqual(a.post(path + '/upsert', json=bad).status_code, 422)
        self.assertEqual(len(a.get(query).json()['data']), 2)
        self.assertEqual(
            a.post(path + '/upsert', json=dict(items, replace=True, layers=[first])).status_code, 200
        )
        self.assertEqual(len(a.get(query).json()['data']), 1)
        move = {'confirmed': True, 'kind': 'layer', 'item': dict(items, layers=[second])}
        self.assertEqual(a.post('/api/workspace/import', json=move).json()['status'], 'kept_server')
        self.assertEqual(a.get(path + '/two?store_key=legacy').status_code, 404)

    def test_workspace_settings_cas_and_chat_scope(self):
        a, b = self.workspace_clients()
        path = '/api/workspace'
        scope = a.get(path).json()['scope']
        data = {'key': 'satgpt:basemap:v1', 'value': 'outdoors', 'expected_revision': 0}
        self.assertEqual(b.put(path, json=data, headers={'X-Workspace-Scope': scope}).status_code, 409)
        self.assertEqual(a.put(path, json=data).json(), {'revision': 1})
        self.assertEqual(a.put(path, json=data).status_code, 409)
        self.assertEqual(
            a.put(path, json=dict(data, expected_revision=1, value='light')).json(), {'revision': 2}
        )
        self.assertEqual(a.put(path, json=dict(data, key='token')).status_code, 422)
        legacy = {'confirmed': True, 'kind': 'setting', 'item': data}
        self.assertEqual(a.post(path + '/import', json=legacy).json()['status'], 'kept_server')
        self.assertEqual(a.get(path).json()['settings'][0]['value'], 'light')
        self.assertEqual(b.get(path).json()['settings'], [])
        task = self.submit(task_body(None, 'Test workspace choices'))
        wait_for_task(a, task['id'])
        cid = task['conversation_id']
        choices = {
            'key': 'satgpt:harness:layers:' + cid,
            'value': {'visibility': {'layer': True}, 'removed': []},
            'expected_revision': 0,
        }
        self.assertEqual(b.put(path, json=choices).status_code, 404)
        self.assertEqual(a.put(path, json=choices).status_code, 200)
        self.assertEqual(len(a.get(path).json()['settings']), 2)
        self.assertTrue(a.delete(API + '/conversations/' + cid).is_success)
        self.assertEqual(len(a.get(path).json()['settings']), 1)

    def test_workspace_spatial_snapshots_survive_restart(self):
        a, b = self.workspace_clients()
        task = self.submit(task_body(None, 'Test immutable workspace geometry'))
        wait_for_task(a, task['id'])
        chat = task['conversation_id']
        setup = {'id': 'test-shape', 'label': 'Test area', 'source': 'upload', 'geojson': GEOM}
        self.assertEqual(a.post('/api/study-areas', json=setup).status_code, 201)
        region = 'satgpt:agent:analysis-region:v2:' + chat
        selection = {
            'schema_version': 2,
            'outline_visible': True,
            'aoi': dict(setup, aoi_ref={'id': 'test-shape', 'revision': 1}),
        }
        setting = {'key': region, 'value': selection, 'expected_revision': 0}
        self.assertEqual(b.put('/api/workspace', json=setting).status_code, 404)
        self.assertEqual(a.put('/api/workspace', json=setting).status_code, 200)
        payload = {'store_key': 'test', 'layers': [setup]}
        self.assertEqual(a.post('/api/business-layers/upsert', json=payload).status_code, 200)
        second = {'type': 'Polygon', 'coordinates': [[[0, 0], [1, 0], [1, 1], [0, 0]]]}
        response = a.patch('/api/study-areas/test-shape', json={'geojson': second, 'expected_revision': 1})
        self.assertEqual(response.status_code, 200)
        self.stop(self.c)
        self.start()
        # Retain the synthetic client identity and attach it to the restarted controller.
        a.app.state.controller = self.c
        self.assertEqual(a.get('/api/study-areas').json()[0]['geojson']['geometry'], second)
        saved = a.get('/api/workspace').json()['settings'][0]['value']['aoi']
        self.assertEqual(saved['geojson']['geometry'], GEOM)
        self.assertEqual(saved['aoi_ref']['revision'], 1)
        self.assertEqual(
            a.get('/api/business-layers/test-shape?store_key=test').json()['data']['geojson']['geometry'],
            GEOM,
        )

    def test_workspace_rebuildable_layer_settings(self):
        a, _ = self.workspace_clients()
        view = {'key': 'satgpt:map-view:v1', 'value': {'center': [181, 0], 'zoom': 5}, 'expected_revision': 0}
        self.assertEqual(a.put('/api/workspace', json=view).status_code, 422)
        polygon = {'id': 'one', 'source': 'fishnet', 'label': 'Test grid', 'geojson': GEOM}
        row = {
            'id': 'test',
            'presetId': 'populationDensity',
            'visible': True,
            'opacity': 0.4,
            'aoi': polygon,
            'params': {},
        }
        data = {
            'key': 'satgpt:basic-presets:v1',
            'value': [dict(row, layer={'url': 'temporary'})],
            'expected_revision': 0,
        }
        self.assertEqual(a.put('/api/workspace', json=data).status_code, 422)
        data['value'] = [row]
        self.assertEqual(a.put('/api/workspace', json=data).status_code, 200)
        tiles = {
            'key': 'satgpt:tiles:road:v1',
            'value': [{'geometry': GEOM, 'visible': True, 'levels': ['major']}],
            'expected_revision': 0,
        }
        self.assertEqual(a.put('/api/workspace', json=tiles).status_code, 200)
        saved = a.get('/api/workspace').json()['settings']
        self.assertEqual(saved[0]['value'][0]['opacity'], 0.4)
        self.assertEqual(saved[1]['value'][0]['levels'], ['major'])
        self.assertNotIn('temporary', json.dumps(saved))

    def test_spatial_postgis_relations_dates_and_metadata(self):
        hits = {}

        def run(ctx, **_):
            context = ctx['geo_context']
            directory = Path(ctx['artifact_dir'])
            directory.mkdir(parents=True, exist_ok=True)
            for i, coverage in enumerate(
                (
                    GEOM,
                    {
                        'type': 'Polygon',
                        'coordinates': [[[106.5, 10.1], [107.5, 10.1], [107.5, 10.7], [106.5, 10.1]]],
                    },
                    {
                        'type': 'Polygon',
                        'coordinates': [[[106, 10.7], [106.1, 10.7], [106.1, 11], [106, 10.7]]],
                    },
                    None,
                )
            ):
                value = str(i) * 32
                (directory / (value + '.geojson')).write_text('{}')
                geo_index.publish(
                    context,
                    'roads',
                    value,
                    {'count': i, 'osm_data_time': '2023-05-04T12:34:56Z'},
                    {'label': 'Jakarta', 'bounds': [106, 10, 107, 11], 'analysis_region': coverage},
                )
            args = {
                'kind': 'roads',
                'area_ref': ctx['area_ref'],
                'query': '雅加达道路',
                'start': '2023-05-04',
                'end': '2023-05-05',
            }
            hits.update(geo_index.search(context, args))
            hits['info'] = geo_index.info(context, ctx['area_ref'])
            hits['limited'] = geo_index.search(context, dict(args, limit=1))
            hits['prior'] = geo_index.search(context, {'end': '2023-05-04', 'kind': 'roads'})
            hits['after'] = geo_index.search(context, {'start': '2023-05-05', 'kind': 'roads'})
            return result('Test spatial relations')

        with (
            patch.object(self.c.runtime, 'run', side_effect=run),
            patch.object(geo_index, 'rank', side_effect=AssertionError),
        ):
            task = self.submit(task_body(None, 'Test PostGIS footprint selection', analysis_region=GEOM))
            done = wait_for_task(self.a, task['id'])
            self.assertEqual(done['status'], 'completed', done.get('error'))
        self.assertEqual(hits['matched'], 3)
        self.assertEqual(
            {r['count']: r['spatial_match'] for r in hits['results']},
            {0: 'covers_area', 1: 'intersects_area', 3: 'bbox_overlap_only'},
        )
        self.assertEqual(hits['limited']['matched'], 3)
        self.assertEqual(len(hits['limited']['results']), 1)
        self.assertEqual(hits['prior']['matched'], 0)
        self.assertEqual(hits['after']['matched'], 0)
        self.assertNotIn('geometry', hits['info'])
        self.assertNotIn('legacy_ref', json.dumps(hits))

    def test_spatial_catalog_tamper_and_cross_conversation(self):
        files = {}

        def run(ctx, **_):
            directory = Path(ctx['artifact_dir'])
            directory.mkdir(parents=True, exist_ok=True)
            files['path'] = directory
            files['owner'] = ctx['geo_context']['owner']
            ref = 'b' * 32
            for suffix in ('.png', '-depth.tif', '-extent.tif', '.geojson'):
                (directory / (ref + suffix)).write_bytes(b'test001')
            (directory / ('c' * 32 + '.png')).write_bytes(b'not-published')
            files['ref'] = geo_index.publish(
                ctx['geo_context'],
                'roads',
                ref,
                {'count': 1},
                {'bounds': [106, 10, 107, 11], 'analysis_region': GEOM},
            )
            return result(
                'Test downloads',
                ctx=ctx,
                artifacts=[
                    {
                        'layer': {
                            'name': 'Test depth',
                            'kind': 'image',
                            'artifact_ref': ref,
                            'bounds': [106, 10, 107, 11],
                        }
                    },
                    {
                        'layer': {
                            'name': 'Test roads',
                            'kind': 'geojson',
                            'artifact_ref': ref,
                            'bounds': [106, 10, 107, 11],
                            'renderAs': 'line',
                            'metadata': {},
                        }
                    },
                ],
            )

        with patch.object(self.c.runtime, 'run', side_effect=run):
            task = self.submit(task_body(None, 'Test artifact permissions'))
            done = wait_for_task(self.a, task['id'])
            self.assertEqual(done['status'], 'completed', done.get('error'))
        tid, cid = task['id'], task['conversation_id']
        path = API + f'/conversations/{cid}/tasks/{tid}/artifacts'
        other = self.submit(task_body(None, 'Test another conversation'))
        wait_for_task(self.a, other['id'])
        self.assertEqual(self.a.get(path.replace(cid, other['conversation_id'])).status_code, 404)
        self.assertEqual(self.b.get(path).status_code, 404)
        catalog = self.a.get(path).json()['artifacts']
        self.assertNotIn(str(self.state), json.dumps(catalog))
        self.assertEqual({r['kind'] for r in catalog}, {'preview', 'depth', 'extent', 'geojson'})
        for row in catalog:
            self.assertEqual(row['sha256'], hashlib.sha256(b'test001').hexdigest())
            self.assertEqual(row['size_bytes'], 7)
            self.assertEqual(self.a.get(row['url']).content, b'test001')
            self.assertEqual(self.b.get(row['url']).status_code, 404)
        self.assertEqual(self.a.get(f'/api/previews/{cid}/{tid}/' + 'c' * 32 + '.png').status_code, 404)
        with self.c.store.connect() as db:
            self.assertEqual(db.scalar(text('SELECT count(*) FROM core.artifacts')), 0)
        with self.c.store.connect(owner=files['owner']) as db:
            self.assertEqual(
                db.scalar(text('SELECT count(*) FROM core.artifacts WHERE task_id=:job'), {'job': tid}), 4
            )
        scope = self.c.store.geo_context(files['owner'], other['conversation_id'], other['id'], replay=True)
        try:
            with self.assertRaises(ValueError):
                geo_index.get(scope, files['ref'])
        finally:
            self.c.store.release_geo(scope)
        for row in catalog:
            source = files['path'] / row['url'].split('/')[-1]
            source.write_bytes(b'test002')
            self.assertEqual(self.a.get(row['url']).status_code, 404)
        origin = self.c.store.geo_context(files['owner'], cid, tid, replay=True)
        try:
            with self.assertRaises(ValueError):
                geo_index.get(origin, files['ref'])
        finally:
            self.c.store.release_geo(origin)
        self.assertTrue(all(i['status'] == 'unavailable' for i in self.a.get(path).json()['artifacts']))
        self.assertTrue(self.a.delete(API + '/conversations/' + cid).is_success)
        self.assertEqual(self.a.get(path).status_code, 404)

    def test_spatial_search_rechecks_pinned_flood_files(self):
        data = {}

        def run(ctx, **_):
            scope = ctx['geo_context']
            directory = Path(ctx['artifact_dir'])
            directory.mkdir(parents=True, exist_ok=True)
            ref = 'f' * 32
            files = [directory / f'flood-{ref}.{ext}' for ext in ('json', 'npy')]
            for file in files:
                file.write_bytes(b'fixture')
            key = geo_index.publish(
                scope,
                'flood',
                ref,
                {
                    'event': 'Test flood',
                    'observed_at': '2024-01-20 to 2024-01-22',
                    'crs': 'EPSG:3857',
                    'scale': 30,
                    'observed_fraction': 1,
                },
                {'bounds': [106, 10, 107, 11]},
            )
            data['first'] = geo_index.search(
                scope, {'kind': 'flood', 'start': '2024-01-21', 'end': '2024-01-22'}
            )
            files[1].unlink()
            data['second'] = geo_index.search(scope, {'kind': 'flood'})
            with self.assertRaises(ValueError):
                geo_index.get(scope, key)
            for args in (
                {'limit': 0},
                {'limit': 17},
                {'start': '2025-02-31'},
                {'kind': 'unpublished'},
                {'owner': 'forged'},
            ):
                with self.assertRaises(ValueError):
                    geo_index.search(scope, args)
            return result('Test flood metadata')

        with patch.object(self.c.runtime, 'run', side_effect=run):
            task = self.submit(task_body(None, 'Test flood files'))
            done = wait_for_task(self.a, task['id'])
            self.assertEqual(done['status'], 'completed', done.get('error'))
        self.assertEqual(data['first']['results'][0]['status'], 'ready')
        self.assertEqual(data['second']['results'][0]['status'], 'missing')
        base = API + '/conversations/' + task['conversation_id'] + '/tasks/' + task['id']
        rows = self.a.get(base + '/artifacts').json()['artifacts']
        self.assertEqual(len(rows), 2)
        self.assertTrue(all(row['url'] is None for row in rows))

    def test_spatial_offline_catalog_reconciles_without_replacing_digests(self):
        from database.artifacts import catalog

        test_dir = Path(DIR)
        engine = engine_from_file(test_dir / 'satgpt_test_migrator.json')
        self.addCleanup(engine.dispose)
        with engine.connect() as db, self.assertRaisesRegex(RuntimeError, 'Stop this controller'):
            catalog(db, self.state)
        task = self.submit(task_body(None, 'Test pre-migration preview'))
        wait_for_task(self.a, task['id'])
        self.stop(self.c)
        # Simulate a pre-0003 task in a rolled-back transaction, not the actual live application.
        with engine.connect() as db:
            owner = db.scalar(text('SELECT owner FROM core.tasks WHERE id=:t'), {'t': task['id']})
            tid, cid = task['id'], task['conversation_id']
            directory = self.state / 'artifacts' / owner / cid / tid
            directory.mkdir(parents=True, exist_ok=True)
            filename = 'd' * 32 + '.png'
            preview = directory / filename
            preview.write_bytes(b'fixture')
            url = f'/api/previews/{cid}/{tid}/'
            previews = [
                {'url': url + filename},
                {'url': url + 'e' * 32 + '.png'},
                {'url': '/api/previews/another/task/' + filename},
                {'url': url + '../' + filename},
            ]
            db.execute(
                text("""UPDATE core.tasks SET receipt=jsonb_set(receipt,'{output,previews}',
                    CAST(:v AS jsonb)) WHERE id=:t"""),
                {'t': tid, 'v': json.dumps(previews)},
            )
            catalog(db, self.state)
            read = text('SELECT filename,sha256 FROM core.artifacts WHERE task_id=:t ORDER BY filename')

            def listed():
                return db.execute(read, {'t': tid}).all()

            expected = [(filename, hashlib.sha256(b'fixture').hexdigest()), ('e' * 32 + '.png', None)]
            self.assertEqual(listed(), expected)
            preview.write_bytes(b'changed')
            self.assertGreaterEqual(catalog(db, self.state)['changed'], 1)
            self.assertEqual(listed(), expected)
            (directory / ('e' * 32 + '.png')).write_bytes(b'restored')
            catalog(db, self.state)
            self.assertIsNotNone(listed()[1].sha256)
            self.assertEqual(listed()[0], expected[0])
            wrong = self.state / 'wrong-state'
            wrong.mkdir()
            (wrong / 'identity.key').write_bytes(os.urandom(32))
            with self.assertRaisesRegex(RuntimeError, 'identity'):
                catalog(db, wrong)
