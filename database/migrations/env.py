"""The offline CLI supplies a connection. Never copy a DSN into alembic.ini."""

from alembic import context

context.configure(connection=context.config.attributes['connection'], version_table_schema='public')
with context.begin_transaction():
    context.run_migrations()
