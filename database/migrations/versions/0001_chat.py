"""Browser-owned chat, durable queue and the spatial references used by tasks."""

import sqlalchemy as sa
from alembic import op
from geoalchemy2 import Geometry

revision = '0001_chat'
down_revision = None


def upgrade():
    op.execute('CREATE SCHEMA core')
    op.execute('CREATE SCHEMA gis')
    op.execute('CREATE SCHEMA migration')
    op.execute("""
        CREATE TABLE core.data_owners (
            owner text PRIMARY KEY CHECK (owner ~ '^[a-f0-9]{32}$'),
            created_at timestamptz NOT NULL DEFAULT now()
        )""")
    op.execute("""
        CREATE TABLE core.conversations (
            id text PRIMARY KEY, owner text NOT NULL REFERENCES core.data_owners,
            native_id text NOT NULL UNIQUE, native_state text NOT NULL DEFAULT 'new',
            recover_context boolean NOT NULL DEFAULT false,
            updated timestamptz NOT NULL DEFAULT now(), deleted boolean NOT NULL DEFAULT false,
            UNIQUE (owner, id)
        )""")
    op.execute(
        'CREATE INDEX conversations_recent ON core.conversations(owner, updated DESC, id) WHERE NOT deleted'
    )
    op.execute("""
        CREATE TABLE core.tasks (
            id text PRIMARY KEY, owner text NOT NULL, conversation_id text NOT NULL,
            queue_seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
            request_id text NOT NULL, fingerprint text NOT NULL,
            status text NOT NULL CHECK (status IN ('queued','starting','running','cancelling','cleaning',
                'completed','cancelled','failed','interrupted')),
            receipt jsonb NOT NULL CHECK (receipt->>'id'=id AND receipt->>'status'=status
                AND receipt->>'conversation_id'=conversation_id),
            UNIQUE(owner,request_id), UNIQUE(owner,conversation_id,id),
            FOREIGN KEY (owner,conversation_id) REFERENCES core.conversations(owner,id)
        )""")
    op.execute("""CREATE UNIQUE INDEX tasks_one_active ON core.tasks(conversation_id)
        WHERE status IN ('queued','starting','running','cancelling','cleaning')""")
    op.execute("CREATE INDEX tasks_waiting ON core.tasks(queue_seq) WHERE status='queued'")
    op.execute('CREATE INDEX tasks_latest ON core.tasks(owner,conversation_id,queue_seq DESC)')
    op.execute("""
        CREATE TABLE core.messages (
            id text PRIMARY KEY, owner text NOT NULL, conversation_id text NOT NULL,
            seq bigint NOT NULL CHECK (seq > 0), task_id text,
            role text NOT NULL, content text NOT NULL, created_at timestamptz NOT NULL,
            details jsonb NOT NULL DEFAULT '{}',
            UNIQUE (conversation_id,seq),
            FOREIGN KEY (owner,conversation_id) REFERENCES core.conversations(owner,id),
            FOREIGN KEY (owner,conversation_id,task_id) REFERENCES core.tasks(owner,conversation_id,id)
        )""")
    op.execute('CREATE INDEX messages_by_task ON core.messages(owner,conversation_id,task_id)')
    op.create_table(
        'geo_data',
        sa.Column('ref', sa.Text(), primary_key=True),
        sa.Column('owner', sa.Text(), nullable=False),
        sa.Column('conversation_id', sa.Text(), nullable=False),
        sa.Column('task_id', sa.Text()),
        sa.Column('kind', sa.Text(), nullable=False),
        sa.Column('value', sa.dialects.postgresql.JSONB(), nullable=False),
        sa.Column('coverage_geom', Geometry('GEOMETRY', srid=4326, spatial_index=False)),
        sa.ForeignKeyConstraint(
            ['owner', 'conversation_id'], ['core.conversations.owner', 'core.conversations.id']
        ),
        sa.ForeignKeyConstraint(
            ['owner', 'conversation_id', 'task_id'],
            ['core.tasks.owner', 'core.tasks.conversation_id', 'core.tasks.id'],
        ),
        schema='gis',
    )
    op.execute('CREATE INDEX geo_scope ON gis.geo_data(owner, conversation_id, kind)')
    op.execute('CREATE INDEX geo_bounds ON gis.geo_data USING gist(coverage_geom)')
    op.execute("""CREATE TABLE migration.imports (
        source text PRIMARY KEY, digest text NOT NULL, counts jsonb NOT NULL,
        imported_at timestamptz NOT NULL DEFAULT now())""")
    op.execute("""CREATE TABLE core.instance (
        singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton), identity_digest text NOT NULL)""")
    for table in ('core.data_owners', 'core.conversations', 'core.messages', 'core.tasks', 'gis.geo_data'):
        op.execute(f'ALTER TABLE {table} ENABLE ROW LEVEL SECURITY')
        op.execute(f"""CREATE POLICY browser_owner ON {table}
            USING (owner = nullif(current_setting('satgpt.owner', true),''))
            WITH CHECK (owner = nullif(current_setting('satgpt.owner', true),''))""")
    # Only the single dispatcher can see queue identifiers across owners. No messages or receipts.
    op.execute("""CREATE FUNCTION core.pending_tasks(recover boolean)
        RETURNS TABLE (owner text, id text) LANGUAGE sql STABLE SECURITY DEFINER
        SET search_path = pg_catalog AS $$
        SELECT t.owner,t.id FROM core.tasks t JOIN core.conversations c ON c.id=t.conversation_id
        WHERE NOT c.deleted AND (t.status='queued' OR
            (recover AND t.status IN ('starting','running','cancelling','cleaning')))
        ORDER BY t.queue_seq LIMIT CASE WHEN recover THEN 100 ELSE 1 END
        $$""")
    op.execute('REVOKE ALL ON FUNCTION core.pending_tasks(boolean) FROM PUBLIC')


def downgrade():
    raise RuntimeError('Restore a verified backup into a separate database. In-place data loss is disabled.')
