"""Anonymous study areas, versioned selections and durable business layers."""

from alembic import op

revision = '0002_workspace'
down_revision = '0001_chat'


def upgrade():
    op.execute('CREATE SCHEMA workspace')
    op.execute("""
        CREATE TABLE gis.study_areas (
            owner text NOT NULL REFERENCES core.data_owners, id text NOT NULL,
            label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 100),
            source text NOT NULL, geojson jsonb NOT NULL,
            geom geometry(MultiPolygon,4326) GENERATED ALWAYS AS
              (ST_Multi(ST_GeomFromGeoJSON(geojson->'geometry'))) STORED NOT NULL,
            revision bigint NOT NULL CHECK (revision > 0),
            created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
            deleted_at timestamptz, PRIMARY KEY (owner,id),
            CHECK (NOT ST_IsEmpty(geom) AND ST_IsValid(geom) AND
                   ST_CoveredBy(geom, ST_MakeEnvelope(-180,-90,180,90,4326)))
        )""")
    op.execute('CREATE INDEX study_area_lookup ON gis.study_areas(owner, updated_at DESC)')
    op.execute('CREATE INDEX study_area_geom ON gis.study_areas USING gist(geom) WHERE deleted_at IS NULL')
    op.execute("""
        CREATE TABLE gis.study_area_revisions (
            owner text NOT NULL, id text NOT NULL, revision bigint NOT NULL,
            snapshot jsonb NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (owner,id,revision),
            FOREIGN KEY (owner,id) REFERENCES gis.study_areas(owner,id)
        )""")
    op.execute("""
        CREATE TABLE gis.business_layers (
            owner text NOT NULL REFERENCES core.data_owners,
            store_namespace text NOT NULL, store_key text NOT NULL, id text NOT NULL,
            sort_index integer NOT NULL DEFAULT 0, payload jsonb NOT NULL,
            geom geometry(Geometry,4326) GENERATED ALWAYS AS
              (ST_GeomFromGeoJSON(payload #> '{geojson,geometry}')) STORED,
            updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
            PRIMARY KEY (owner,store_namespace,store_key,id),
            CHECK (payload->>'id'=id),
            CHECK (geom IS NULL OR (ST_IsValid(geom) AND NOT ST_IsEmpty(geom)))
        )""")
    op.execute(
        'CREATE INDEX business_layer_geom ON gis.business_layers USING gist(geom) WHERE deleted_at IS NULL'
    )
    op.execute("""
        CREATE TABLE workspace.settings (
            owner text NOT NULL REFERENCES core.data_owners, key text NOT NULL,
            conversation_id text, value jsonb, revision bigint NOT NULL CHECK (revision > 0),
            updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (owner,key),
            FOREIGN KEY (owner,conversation_id) REFERENCES core.conversations(owner,id)
        )""")
    op.execute('CREATE INDEX settings_conversation ON workspace.settings(owner,conversation_id)')
    op.execute("""
        CREATE TABLE migration.workspace_imports (
            owner text NOT NULL REFERENCES core.data_owners,
            kind text NOT NULL, source_key text NOT NULL, digest text NOT NULL,
            imported_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (owner,kind,source_key)
        )""")
    for table in (
        'gis.study_areas',
        'gis.study_area_revisions',
        'gis.business_layers',
        'workspace.settings',
        'migration.workspace_imports',
    ):
        op.execute(f'ALTER TABLE {table} ENABLE ROW LEVEL SECURITY')
        op.execute(f"""CREATE POLICY browser_owner ON {table}
            USING (owner = nullif(current_setting('satgpt.owner', true),''))
            WITH CHECK (owner = nullif(current_setting('satgpt.owner', true),''))""")


def downgrade():
    raise RuntimeError('Restore a verified backup into a separate database to roll back.')
