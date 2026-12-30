"""One bounded pool per backend, no credentials in worker payloads or connection URLs."""

import json
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL

LOCK_ID = 73427501


def engine_from_file(path):
    opts = json.loads(Path(path).read_text(encoding='utf-8-sig'))
    url = URL.create(
        'postgresql+psycopg',
        username=opts['user'],
        password=opts['password'],
        host=opts['host'],
        port=int(opts['port']),
        database=opts['dbname'],
    )
    return create_engine(
        url,
        pool_size=5,
        max_overflow=7,
        pool_timeout=5,
        pool_pre_ping=True,
        hide_parameters=True,
        connect_args={
            'connect_timeout': 4,
            'application_name': 'satgpt',
            'sslmode': opts.get('sslmode', 'prefer'),
            'options': '-c timezone=UTC -c lock_timeout=5000 -c idle_in_transaction_session_timeout=30000',
        },
    )


def bind_owner(db, owner):
    if not owner:
        raise ValueError('Missing browser identity')
    db.execute(text("SELECT set_config('satgpt.owner', :owner, true)"), {'owner': owner})


def check_version(db):
    from alembic.script import ScriptDirectory

    cfg = migration_config()
    if (
        db.scalar(text('SELECT version_num FROM public.alembic_version'))
        != ScriptDirectory.from_config(cfg).get_current_head()
    ):
        raise RuntimeError('Run the offline SatGPT database upgrade before starting the backend.')


def migration_config():
    from alembic.config import Config

    config = Config()
    config.set_main_option('script_location', str(Path(__file__).parent / 'migrations').replace('%', '%%'))
    return config
