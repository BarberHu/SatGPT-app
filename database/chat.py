"""PostgreSQL repository for the single Harness dispatcher and browser-scoped requests."""

import hashlib
import uuid
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from harness.app.session_store import ACTIVE, message

from . import artifacts
from .engine import LOCK_ID, bind_owner, check_version, engine_from_file
from .records import as_message, encode, insert_message, insert_task
from .spatial import SpatialBridge


class PostgresStore:
    backend = 'postgresql'

    def __init__(self, state: Path, config: Path):
        self.state = state
        self.engine = engine_from_file(config)
        self.lease = self.spatial = None
        try:
            self.lease = self.engine.connect().execution_options(isolation_level='AUTOCOMMIT')
            check_version(self.lease)
            if not self.lease.scalar(
                text("""SELECT bool_and(row_security_active(name)) FROM unnest(ARRAY[
                    'core.data_owners','core.messages','core.conversations','core.tasks','gis.geo_data',
                    'gis.study_areas','gis.study_area_revisions','gis.business_layers',
                    'workspace.settings','migration.workspace_imports','core.artifacts'
                ]) AS protected(name)""")
            ):
                raise RuntimeError('Use the RLS-protected application role, not the migration role')
            key_hash = hashlib.sha256((state / 'identity.key').read_bytes()).hexdigest()
            if self.lease.scalar(text('SELECT identity_digest FROM core.instance')) != key_hash:
                raise RuntimeError('Database and browser identity state do not match')
            if not self.lease.scalar(text('SELECT pg_try_advisory_lock(:key)'), {'key': LOCK_ID}):
                raise RuntimeError('Another controller is already using this SatGPT database')
            self._recover()
            self.spatial = SpatialBridge(self, state)
        except BaseException:
            self.close()
            raise

    def close(self):
        if self.spatial:
            self.spatial.close()
            self.spatial = None
        if self.lease is not None:
            self.lease.invalidate()  # end the session and release its advisory lock
            self.lease.close()
            self.lease = None
        self.engine.dispose()

    def check_dispatcher(self):
        if self.lease is None or self.lease.invalidated:
            raise SQLAlchemyError('Lost database lease')
        self.lease.execute(text('SELECT 1'))

    @contextmanager
    def connect(self, *, owner=None, write=False):
        with self.engine.begin() as db:
            if not write:
                db.execute(text('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'))
            if owner:
                bind_owner(db, owner)
            yield db

    def _recover(self):
        while True:
            with self.connect(write=True) as db:
                pending = db.execute(text('SELECT * FROM core.pending_tasks(true)')).all()
                if not pending:
                    break
                for owner, tid in pending:
                    bind_owner(db, owner)
                    job = self.read_task(db, owner, tid)
                    error = 'The service restarted before the task finished.'
                    job.update(
                        status='interrupted',
                        finished_at=datetime.now(UTC).isoformat(),
                        error=error,
                        output=None,
                        revision=job['revision'] + 1,
                    )
                    self.save_task(db, job)
                    if not db.scalar(
                        text("SELECT 1 FROM core.messages WHERE task_id=:id AND role='assistant'"),
                        {'id': tid},
                    ):
                        self.append_message(
                            db,
                            owner,
                            job['conversation_id'],
                            message(
                                'assistant', error, tid, status='interrupted', finished_at=job['finished_at']
                            ),
                        )

    @staticmethod
    def new(db, owner):
        bind_owner(db, owner)
        db.execute(
            text('INSERT INTO core.data_owners(owner) VALUES (:o) ON CONFLICT DO NOTHING'), {'o': owner}
        )
        cid = 'webgis-' + uuid.uuid4().hex
        db.execute(
            text('INSERT INTO core.conversations(id,owner,native_id) VALUES (:cid,:o,:native)'),
            {'cid': cid, 'o': owner, 'native': 'satgpt-' + uuid.uuid4().hex},
        )
        return cid

    @staticmethod
    def owned(db, owner, cid):
        row = (
            db.execute(
                text('SELECT * FROM core.conversations WHERE id=:cid AND owner=:o AND NOT deleted'),
                {'cid': cid, 'o': owner},
            )
            .mappings()
            .first()
        )
        if row is None:
            raise FileNotFoundError('Conversation not found')
        return row

    @staticmethod
    def current_id(db, owner):
        return db.scalar(
            text(
                'SELECT id FROM core.conversations WHERE owner=:o AND NOT deleted '
                'ORDER BY updated DESC,id LIMIT 1'
            ),
            {'o': owner},
        )

    @staticmethod
    def summaries(db, owner):
        rows = db.execute(
            text("""
            SELECT c.id,c.updated, (SELECT left(content,80) FROM core.messages WHERE conversation_id=c.id
                AND role='user' ORDER BY seq LIMIT 1) AS title,
                (SELECT max(seq) FROM core.messages WHERE conversation_id=c.id) AS total,
                t.id AS task_id,t.status FROM core.conversations c
            LEFT JOIN LATERAL (SELECT id,status FROM core.tasks WHERE owner=c.owner AND conversation_id=c.id
                               ORDER BY queue_seq DESC LIMIT 1) t ON true
            WHERE c.owner=:owner AND NOT c.deleted ORDER BY c.updated DESC,c.id
        """),
            {'owner': owner},
        )
        for r in rows:
            yield (
                r.id,
                r.title or 'New chat',
                r.updated.isoformat(),
                r.total or 0,
                ({'id': r.task_id, 'status': r.status} if r.task_id else None),
            )

    @staticmethod
    def delete(db, cid):
        db.execute(text('UPDATE core.conversations SET deleted=true WHERE id=:cid'), {'cid': cid})

    @staticmethod
    def native_state(db, cid, state):
        db.execute(
            text('UPDATE core.conversations SET native_state=:s WHERE id=:cid'), {'s': state, 'cid': cid}
        )

    @staticmethod
    def messages(db, row):
        rows = db.execute(
            text('SELECT * FROM core.messages WHERE conversation_id=:cid ORDER BY seq'), {'cid': row['id']}
        ).mappings()
        return [as_message(r) for r in rows]

    @staticmethod
    def page(db, row, before, limit):
        rows = (
            db.execute(
                text(
                    'SELECT * FROM core.messages WHERE conversation_id=:cid AND seq<:n '
                    'ORDER BY seq DESC LIMIT :limit'
                ),
                {'cid': row['id'], 'n': before or 9223372036854775807, 'limit': limit + 1},
            )
            .mappings()
            .all()
        )
        return [as_message(r) for r in reversed(rows[:limit])], rows[limit - 1]['seq'] if len(
            rows
        ) > limit else None

    @staticmethod
    def append_message(db, owner, cid, item):
        db.execute(text('UPDATE core.conversations SET updated=clock_timestamp() WHERE id=:c'), {'c': cid})
        seq = db.scalar(
            text('SELECT coalesce(max(seq),0)+1 FROM core.messages WHERE conversation_id=:c'), {'c': cid}
        )
        insert_message(db, owner, cid, seq, item)

    def save_layer_message(self, db, cid, item, messages, *, touch=True):
        owner = db.scalar(
            text("""UPDATE core.messages SET details=jsonb_set(details,'{layers}',CAST(:layers AS jsonb))
                                     WHERE id=:id AND conversation_id=:cid AND role='assistant' RETURNING owner"""),
            {'id': item['id'], 'cid': cid, 'layers': encode(item['layers'])},
        )
        if not owner:
            raise FileNotFoundError('Layer not found')
        key = artifacts.scope(owner, cid, item['job_id'])
        artifacts.register(db, self.state, key, artifacts.output_files(key, item))
        if touch:
            db.execute(
                text('UPDATE core.conversations SET updated=clock_timestamp() WHERE id=:c'), {'c': cid}
            )

    @staticmethod
    def previous(db, owner, request_id):
        return (
            db.execute(
                text('SELECT receipt,fingerprint FROM core.tasks WHERE owner=:o AND request_id=:r'),
                {'o': owner, 'r': request_id},
            )
            .mappings()
            .first()
        )

    insert_task = staticmethod(insert_task)

    @staticmethod
    def latest(db, owner, cid):
        return db.scalar(
            text(
                'SELECT receipt FROM core.tasks WHERE conversation_id=:c AND owner=:o '
                'ORDER BY queue_seq DESC LIMIT 1'
            ),
            {'c': cid, 'o': owner},
        )

    def has_active_task(self, db, owner, cid):
        return (self.latest(db, owner, cid) or {}).get('status') in ACTIVE

    @staticmethod
    def next_queued(db):
        row = db.execute(text('SELECT * FROM core.pending_tasks(false)')).first()
        if row is None:
            return None
        bind_owner(db, row.owner)
        return (
            db.execute(
                text("""SELECT t.owner,t.receipt,c.native_id FROM core.tasks t
            JOIN core.conversations c ON c.id=t.conversation_id
            WHERE t.id=:id AND t.status='queued' AND NOT c.deleted"""),
                {'id': row.id},
            )
            .mappings()
            .first()
        )

    @staticmethod
    def read_task(db, owner, job_id):
        result = db.scalar(
            text("""SELECT t.receipt FROM core.tasks t JOIN core.conversations c
            ON t.conversation_id=c.id WHERE t.id=:id AND t.owner=:o AND NOT c.deleted"""),
            {'id': job_id, 'o': owner},
        )
        if result is None:
            raise FileNotFoundError('Task not found')
        return result

    def save_task(self, db, job):
        updated = db.execute(
            text(
                'UPDATE core.tasks SET status=:s, receipt=CAST(:value AS jsonb) WHERE id=:id RETURNING owner,conversation_id'
            ),
            {'s': job['status'], 'value': encode(job), 'id': job['id']},
        )
        row = updated.first()
        if not row:
            raise FileNotFoundError('Task not found')
        if job['status'] == 'completed':
            key = artifacts.scope(row.owner, row.conversation_id, job['id'])
            artifacts.register(db, self.state, key, artifacts.output_files(key, job.get('output') or {}))

    def artifact_list(self, owner, cid, tid):
        with self.connect(owner=owner) as db:
            task = self.read_task(db, owner, tid)
            if task['status'] != 'completed' or task['conversation_id'] != cid:
                raise FileNotFoundError('Task not found')
            output = task.get('output') or {}
            latest = db.scalar(
                text("""SELECT details FROM core.messages WHERE owner=:o AND conversation_id=:c
                 AND task_id=:t AND role='assistant'"""),
                {'o': owner, 'c': cid, 't': tid},
            )
            return artifacts.describe(db, self.state, artifacts.scope(owner, cid, tid), latest or output)

    def resolve_artifact(self, db, owner, cid, tid, filename):
        return artifacts.resolve_artifact(db, self.state, artifacts.scope(owner, cid, tid), filename)

    def geo_context(self, owner, cid, job, *, replay=False):
        return self.spatial.issue(owner, cid, job, replay=replay)

    def release_geo(self, context):
        if context:
            self.spatial.revoke(context)
