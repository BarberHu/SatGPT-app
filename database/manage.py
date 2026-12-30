"""Offline bootstrap, one-source import and exact reconciliation. No application secrets on argv."""

import argparse
import hashlib
import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path

from alembic import command
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from .artifacts import catalog
from .engine import LOCK_ID, check_version, engine_from_file, migration_config
from .records import as_message, encode, insert_geo, insert_message, insert_task


def upgrade(db, role):
    if not re.fullmatch(r'[a-z][a-z0-9_]{0,62}', role):
        raise ValueError('Invalid application role')
    if not db.scalar(text("SELECT EXISTS (SELECT FROM pg_extension WHERE extname='postgis')")):
        raise RuntimeError('Provision PostGIS using the database administrator first.')
    config = migration_config()
    config.attributes['connection'] = db
    command.upgrade(config, 'head')
    for grant in (
        'USAGE ON SCHEMA core,gis,workspace,migration',
        'SELECT,INSERT ON gis.study_area_revisions,migration.workspace_imports',
        'SELECT,INSERT,UPDATE ON gis.study_areas,gis.business_layers,workspace.settings',
        'SELECT ON public.alembic_version,core.instance',
        'SELECT,INSERT ON core.data_owners,gis.geo_data,core.artifacts',
        'SELECT,INSERT,UPDATE ON core.conversations,core.messages,core.tasks',
        'USAGE ON ALL SEQUENCES IN SCHEMA core',
        'EXECUTE ON FUNCTION core.pending_tasks(boolean)',
    ):
        db.execute(text(f'GRANT {grant} TO "{role}"'))


def read_snapshot(path):
    # Read a consistent SQLite snapshot. Never instantiate the live SQLite store during migration.
    with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as src:
        src.row_factory = sqlite3.Row
        src.execute('BEGIN')
        if (
            src.execute('PRAGMA integrity_check').fetchone()[0] != 'ok'
            or src.execute('PRAGMA foreign_key_check').fetchone()
        ):
            raise RuntimeError('Source integrity check failed')
        rows = {
            name: [dict(row) for row in src.execute(f'SELECT * FROM {name} ORDER BY rowid')]
            for name in ('conversations', 'tasks', 'geo_data')
        }
    if any(t['status'] not in {'completed', 'cancelled', 'interrupted', 'failed'} for t in rows['tasks']):
        raise RuntimeError('Drain the source queue before migrating')
    return rows


def reconcile(db, source):
    expected = dict(
        owners=len({c['owner'] for c in source['conversations']}),
        messages=sum(len(json.loads(c['messages'])) for c in source['conversations']),
        **{k: len(v) for k, v in source.items()},
    )
    for name, count in expected.items():
        table = {'geo_data': 'gis.geo_data', 'owners': 'core.data_owners'}.get(name, 'core.' + name)
        if db.scalar(text('SELECT count(*) FROM ' + table)) != count:
            raise RuntimeError('Row count mismatch for ' + name)
    for old in source['conversations']:
        cid = {'cid': old['id']}
        current = db.execute(text('SELECT * FROM core.conversations WHERE id=:cid'), cid).mappings().one()
        if (
            any(
                old[k] != current[k]
                for k in ('owner', 'native_id', 'native_state', 'recover_context', 'deleted')
            )
            or current['updated'].isoformat() != old['updated']
        ):
            raise RuntimeError('Conversation metadata mismatch')
        items = db.execute(
            text('SELECT * FROM core.messages WHERE conversation_id=:cid ORDER BY seq'), cid
        ).mappings()
        if [as_message(r) for r in items] != json.loads(old['messages']):
            raise RuntimeError('Message snapshot mismatch')
    for key, table, ident, payload in [
        ('tasks', 'core.tasks', 'id', 'receipt'),
        ('geo_data', 'gis.geo_data', 'ref', 'value'),
    ]:
        result = db.execute(text(f'SELECT * FROM {table}')).mappings()
        lookup = {r[ident]: r for r in result}
        for row in source[key]:
            current = lookup[row[ident]]
            if any(current[k] != (json.loads(v) if k == payload else v) for k, v in row.items()):
                raise RuntimeError('Record mismatch in ' + table)
    return expected


def import_snapshot(db, source, identity, label, *, verify=False):
    check_version(db)
    if not db.scalar(text('SELECT pg_try_advisory_xact_lock(:key)'), {'key': LOCK_ID}):
        raise RuntimeError('Stop the target controller first')
    digest = hashlib.sha256(encode(source).encode()).hexdigest()
    if len(identity) != 32:
        raise ValueError('Invalid state identity key')
    binding = hashlib.sha256(identity).hexdigest()
    old = db.scalar(text('SELECT identity_digest FROM core.instance'))
    if old and old != binding:
        raise RuntimeError('This database belongs to a different state directory')
    previous = db.scalar(text('SELECT digest FROM migration.imports WHERE source=:label'), {'label': label})
    if previous and previous != digest:
        raise RuntimeError('Source changed. Rehearse into a fresh database.')
    if previous or verify:
        if not previous or not old:
            raise RuntimeError('Unknown migration source')
        return reconcile(db, source)
    if old or db.scalar(text('SELECT EXISTS(SELECT FROM core.data_owners)')):
        raise RuntimeError('Refusing to merge independent stores')
    db.execute(text('INSERT INTO core.instance(identity_digest) VALUES (:binding)'), {'binding': binding})
    for c in source['conversations']:
        db.execute(text('INSERT INTO core.data_owners(owner) VALUES (:owner) ON CONFLICT DO NOTHING'), c)
        db.execute(
            text("""INSERT INTO core.conversations(id,owner,native_id,native_state,recover_context,updated,deleted)
            VALUES (:id,:owner,:native_id,:native_state,:recover_context,:updated,:deleted)"""),
            dict(c, deleted=bool(c['deleted']), recover_context=bool(c['recover_context'])),
        )
    for t in source['tasks']:
        job = json.loads(t['receipt'])
        if (job['id'], job['conversation_id'], job['status']) != (t['id'], t['conversation_id'], t['status']):
            raise RuntimeError('Inconsistent task receipt')
        insert_task(db, t['owner'], t['request_id'], t['fingerprint'], job)
    for c in source['conversations']:
        for seq, msg in enumerate(json.loads(c['messages']), 1):
            insert_message(db, c['owner'], c['id'], seq, msg)
    for g in source['geo_data']:
        insert_geo(
            db, g['ref'], g['owner'], g['conversation_id'], g['task_id'], g['kind'], json.loads(g['value'])
        )
    counts = reconcile(db, source)
    db.execute(
        text('INSERT INTO migration.imports VALUES (:label,:digest,CAST(:counts AS jsonb),now())'),
        {'label': label, 'digest': digest, 'counts': encode(counts)},
    )
    return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['upgrade', 'import', 'verify', 'catalog'])
    parser.add_argument('--config', required=True)
    parser.add_argument('--app-role')
    parser.add_argument('--state', type=Path)
    parser.add_argument('--label')
    args = parser.parse_args()
    engine = engine_from_file(args.config)
    try:
        with engine.begin() as db:
            if args.action == 'upgrade':
                if not args.app_role:
                    parser.error('upgrade needs --app-role')
                upgrade(db, args.app_role)
                print('Schema ready. PostGIS', db.scalar(text('SELECT postgis_lib_version()')))
            elif args.action == 'catalog':
                if not args.state:
                    parser.error('catalog needs --state')
                print('Artifact catalog', catalog(db, args.state))
            else:
                if not args.state or not args.label:
                    parser.error('supply --state and --label')
                source = read_snapshot(args.state / 'sessions.sqlite3')
                counts = import_snapshot(
                    db,
                    source,
                    (args.state / 'identity.key').read_bytes(),
                    args.label,
                    verify=args.action == 'verify',
                )
                print('Reconciled', counts)
                if args.action == 'import':
                    print('Artifact catalog', catalog(db, args.state))
    except SQLAlchemyError as exc:
        raise SystemExit(
            f'Database operation rolled back ({type(exc).__name__}, '
            f'SQLSTATE {getattr(getattr(exc, "orig", None), "sqlstate", None)})'
        ) from None
    finally:
        engine.dispose()


if __name__ == '__main__':
    main()
