"""Local capability for existing file-based workers. Only the backend opens PostgreSQL."""

import json
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from harness.app import geo_index

from . import artifacts, geo_search
from .records import encode


class SpatialBridge:
    def __init__(self, store, state):
        self.store = store
        self.state = state
        self.grants = {}
        self.lock = threading.Lock()
        bridge = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                try:
                    self.connection.settimeout(6)
                    size = int(self.headers.get('Content-Length', '0'))
                    if self.path != '/spatial' or not 0 < size <= 2_000_000:
                        raise ValueError()
                    with bridge.lock:
                        grant = bridge.grants.get(self.headers.get('Authorization'))
                    if not grant:
                        raise ValueError()
                    value = bridge.execute(grant, json.loads(self.rfile.read(size)))
                    body = encode(value).encode()
                except (ValueError, KeyError, IndexError, TypeError, OSError, SQLAlchemyError):
                    self.send_error(400)
                    return
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, args=(0.1,), daemon=True)
        self.thread.start()

    def issue(self, owner, cid, job, *, replay=False):
        token = 'Bearer ' + secrets.token_urlsafe(32)
        context = {
            'owner': owner,
            'conversation_id': cid,
            'task_id': job,
            'replay': replay,
            'root': str(self.state),
        }
        with self.lock:
            self.grants[token] = context
        return {**context, 'port': self.server.server_port, 'grant': token}

    def revoke(self, context):
        with self.lock:
            self.grants.pop(context['grant'], None)

    def execute(self, context, request):
        op = request['op']
        publish = op == 'publish'
        if context['replay'] and op != 'get':
            raise ValueError()
        with self.store.connect(owner=context['owner'], write=publish) as db:
            status = db.scalar(
                text(
                    """SELECT t.status FROM core.tasks t JOIN core.conversations c ON t.conversation_id=c.id
                WHERE t.id=:task_id AND t.owner=:owner AND c.id=:conversation_id AND NOT c.deleted"""
                    + (' FOR SHARE OF t' if publish else '')
                ),
                context,
            )
            if status not in (('completed',) if context['replay'] else ('running', 'starting')):
                raise ValueError()
            if op == 'get':
                return geo_search.resolve(db, context, request['ref'], request['kinds'])
            if op == 'metadata':
                return geo_index.metadata(geo_search.resolve(db, context, request['ref'], geo_index.KINDS))
            if publish:
                key = artifacts.scope(context['owner'], context['conversation_id'], context['task_id'])
                files = artifacts.spatial_files(request['kind'], request['artifact'])
                ref = geo_index.index_artifact(
                    db, context, request['kind'], request['artifact'], request['summary'], request['area']
                )
                if ref:
                    artifacts.register(db, self.state, key, files)
                    # A repeated reference must still point at the original verified files.
                    published = geo_search.resolve(db, context, ref, (request['kind'],))
                    if published['task_id'] != context['task_id']:
                        raise ValueError('Spatial reference belongs to another task')
                return ref
            if op == 'search':
                return geo_search.search(db, context, request['args'])
            raise ValueError()

    def close(self):
        with self.lock:
            self.grants.clear()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
