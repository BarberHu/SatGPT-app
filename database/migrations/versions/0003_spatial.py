"""Immutable artifact fingerprints and spatial search for anonymous conversations."""

from alembic import op

revision = '0003_spatial'
down_revision = '0002_workspace'


def upgrade():
    op.execute(r"""
        CREATE TABLE core.artifacts (
            owner text NOT NULL, conversation_id text NOT NULL, task_id text NOT NULL,
            filename text NOT NULL CHECK (filename ~
                '^([a-f0-9]{32}(\.png|\.geojson|-(depth|extent)\.tif)|flood-[a-f0-9]{32}\.(json|npy))$'),
            kind text NOT NULL CHECK (kind IN ('preview','thumbnail','geojson','depth','extent',
                'flood_recipe','flood_pixels')),
            relative_path text GENERATED ALWAYS AS
                ('artifacts/' || owner || '/' || conversation_id || '/' || task_id || '/' || filename) STORED,
            size_bytes bigint CHECK (size_bytes >= 0),
            sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
            registered_at timestamptz NOT NULL DEFAULT now(),
            CHECK ((sha256 IS NULL) = (size_bytes IS NULL)),
            PRIMARY KEY (owner,conversation_id,task_id,filename),
            FOREIGN KEY (owner,conversation_id,task_id)
                REFERENCES core.tasks(owner,conversation_id,id)
        )""")
    op.execute('ALTER TABLE core.artifacts ENABLE ROW LEVEL SECURITY')
    op.execute("""CREATE POLICY browser_owner ON core.artifacts
        USING (owner = nullif(current_setting('satgpt.owner',true),''))
        WITH CHECK (owner = nullif(current_setting('satgpt.owner',true),''))""")
    # Index bounds separately. A coarse footprint must never be classified as exact coverage.
    op.execute("""CREATE FUNCTION gis.search_envelope(item jsonb)
        RETURNS geometry LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
        SELECT public.ST_MakeEnvelope(
            (item->'bounds'->>0)::float8,(item->'bounds'->>1)::float8,
            (item->'bounds'->>2)::float8,(item->'bounds'->>3)::float8,4326)
        $$""")
    op.execute("""CREATE INDEX geo_bbox_fallback ON gis.geo_data
        USING gist(gis.search_envelope(value)) WHERE coverage_geom IS NULL""")
    op.execute("""CREATE INDEX geo_by_task ON gis.geo_data(owner,conversation_id,task_id)
                  WHERE task_id IS NOT NULL""")


def downgrade():
    raise RuntimeError('Restore a verified backup in isolation. In-place data loss is disabled.')
