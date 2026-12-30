"""Task-bound local files. Only explicit worker publications and trusted output references are indexed."""

import hashlib
import re
import stat
from collections import Counter
from pathlib import Path

from sqlalchemy import text

from .engine import LOCK_ID, check_version

IDENT = re.compile(r'[a-f0-9]{32}')
CHAT = re.compile(r'webgis-[a-f0-9]{32}')
FILE = re.compile(
    r'(?:[a-f0-9]{32}(?:\.png|\.geojson|-(?:depth|extent)\.tif)|flood-[a-f0-9]{32}\.(?:json|npy))'
)
SCOPE = 'owner=:owner AND conversation_id=:cid AND task_id=:tid'


def scope(owner, cid, tid):
    if not (IDENT.fullmatch(owner) and CHAT.fullmatch(cid) and IDENT.fullmatch(tid)):
        raise ValueError('Invalid artifact scope')
    return {'owner': owner, 'cid': cid, 'tid': tid}


def path_for(state, key, filename):
    if not FILE.fullmatch(filename):
        raise FileNotFoundError('Unknown artifact')
    path = Path(state)
    for part in ('artifacts', key['owner'], key['cid'], key['tid'], filename):
        path = path / part
        if path.is_symlink() or path.is_junction():
            raise FileNotFoundError('Invalid artifact path')
    return path


def fingerprint(path):
    """Hash by stream. Reject links, special files and files changed during enumeration."""
    info = path.stat(follow_symlinks=False)
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise FileNotFoundError('Invalid artifact')
    with path.open('rb') as handle:
        digest = hashlib.file_digest(handle, 'sha256').hexdigest()
    after = path.stat(follow_symlinks=False)
    if (info.st_ino, info.st_size, info.st_mtime_ns) != (after.st_ino, after.st_size, after.st_mtime_ns):
        raise FileNotFoundError('Unstable artifact')
    return info.st_size, digest


def spatial_files(kind, ref):
    if not isinstance(ref, str) or not IDENT.fullmatch(ref):
        raise ValueError('Invalid artifact identifier')
    if kind == 'flood':
        return {f'flood-{ref}.json': 'flood_recipe', f'flood-{ref}.npy': 'flood_pixels'}
    if kind in ('roads', 'buildings', 'pois'):
        return {f'{ref}.geojson': 'geojson'}
    raise ValueError('Unsupported artifact kind')


def output_files(key, output):
    """Only project filenames belonging to this task. Never store a URL from the result."""
    files = {}
    prefix = f'/api/previews/{key["cid"]}/{key["tid"]}/'

    def preview(value, kind):
        url = value.get('url') if isinstance(value, dict) else None
        if isinstance(url, str) and url.startswith(prefix):
            name = url[len(prefix) :]
            if FILE.fullmatch(name) and name.endswith('.png'):
                files[name] = kind

    for item in output.get('previews') or []:
        preview(item, 'preview')
    for layer in output.get('layers') or []:
        if not isinstance(layer, dict):
            continue
        preview(layer.get('thumbnail'), 'thumbnail')
        ref = layer.get('artifact_ref')
        if isinstance(ref, str) and IDENT.fullmatch(ref):
            if layer.get('kind') == 'image':
                files.update(
                    {f'{ref}.png': 'preview', f'{ref}-depth.tif': 'depth', f'{ref}-extent.tif': 'extent'}
                )
            elif layer.get('kind') == 'geojson':
                files[f'{ref}.geojson'] = 'geojson'
        flood = layer.get('flood_result') or {}
        if isinstance(flood, dict) and isinstance(flood.get('ref'), str) and IDENT.fullmatch(flood['ref']):
            files.update(spatial_files('flood', flood['ref']))
    return files


def register(db, state, key, files, *, audit=False):
    """Pin the first digest; a re-import must never legitimize a changed file."""
    counts = Counter()
    if not files:
        return counts
    known = {
        r.filename: r
        for r in db.execute(text(f'SELECT filename,size_bytes,sha256 FROM core.artifacts WHERE {SCOPE}'), key)
    }
    for filename, kind in files.items():
        old = known.get(filename)
        if old and not audit:
            continue
        try:
            size, digest = fingerprint(path_for(state, key, filename))
        except OSError:
            size = digest = None
        if old and old.sha256:
            if not digest:
                counts['missing'] += 1
            elif (old.size_bytes, old.sha256) != (size, digest):
                counts['changed'] += 1
            else:
                counts['verified'] += 1
            continue
        params = {**key, 'name': filename, 'kind': kind, 'size': size, 'digest': digest}
        if not old:
            db.execute(
                text("""INSERT INTO core.artifacts
                (owner,conversation_id,task_id,filename,kind,size_bytes,sha256)
                VALUES (:owner,:cid,:tid,:name,:kind,:size,:digest) ON CONFLICT DO NOTHING"""),
                params,
            )
        elif digest and audit:
            # Only the offline migrator can fill an unverified, previously missing reference.
            db.execute(
                text(f"""UPDATE core.artifacts SET size_bytes=:size,sha256=:digest
                   WHERE {SCOPE} AND filename=:name AND sha256 IS NULL"""),
                params,
            )
        counts['registered' if digest else 'missing'] += 1
    return counts


def verify_file(state, key, row):
    try:
        path = path_for(state, key, row.filename)
        if row.sha256 and fingerprint(path) == (row.size_bytes, row.sha256):
            return path
    except OSError:
        pass
    raise FileNotFoundError('Artifact unavailable')


def resolve_artifact(db, state, key, filename):
    row = db.execute(
        text(f"""SELECT filename,size_bytes,sha256 FROM core.artifacts
             WHERE {SCOPE} AND filename=:name"""),
        {**key, 'name': filename},
    ).first()
    if row is None:
        raise FileNotFoundError('Artifact unavailable')
    return verify_file(state, key, row)


def verify_spatial(db, context, record):
    if record['kind'] == 'area':
        return True
    key = scope(context['owner'], context['conversation_id'], record['task_id'])
    try:
        for name in spatial_files(record['kind'], record['legacy_ref']):
            resolve_artifact(db, context['root'], key, name)
    except (FileNotFoundError, ValueError):
        return False
    return True


def describe(db, state, key, output):
    """Expose logical metadata only. Internal mask files never become public download links."""
    allowed = output_files(key, output)
    rows = db.execute(
        text(f"""SELECT filename,kind,size_bytes,sha256,registered_at
           FROM core.artifacts WHERE {SCOPE} ORDER BY filename"""),
        key,
    )
    result = []
    for row in rows:
        try:
            verify_file(state, key, row)
            status = 'ready'
        except FileNotFoundError:
            status = 'unavailable'
        url = None
        if status == 'ready' and row.filename in allowed:
            base = f'/api/harness/conversations/{key["cid"]}/tasks/{key["tid"]}'
            if row.kind in ('preview', 'thumbnail'):
                url = f'/api/previews/{key["cid"]}/{key["tid"]}/{row.filename}'
            if row.kind == 'geojson':
                url = f'{base}/osm/{row.filename}'
            if row.kind in ('depth', 'extent'):
                url = f'{base}/flexth/{row.filename}'
        result.append(
            {
                'kind': row.kind,
                'status': status,
                'size_bytes': row.size_bytes,
                'sha256': row.sha256,
                'registered_at': row.registered_at,
                'url': url,
            }
        )
    return result


def catalog(db, state):
    """Offline, idempotent reconciliation from owned records, never by guessing directory ownership."""
    check_version(db)
    if not db.scalar(text('SELECT pg_try_advisory_xact_lock(:key)'), {'key': LOCK_ID}):
        raise RuntimeError('Stop this controller before cataloging artifacts')
    identity = (state / 'identity.key').read_bytes()
    if (
        len(identity) != 32
        or db.scalar(text('SELECT identity_digest FROM core.instance'))
        != hashlib.sha256(identity).hexdigest()
    ):
        raise RuntimeError('Artifact state and database identity do not match')
    counts = Counter()
    tasks = db.execute(
        text("""SELECT t.owner,t.conversation_id,t.id,t.receipt->'output' AS output,
           m.details->'layers' AS layers,m.details->'previews' AS previews
           FROM core.tasks t JOIN core.conversations c ON (c.owner,c.id)=(t.owner,t.conversation_id)
           LEFT JOIN core.messages m ON (m.owner,m.conversation_id,m.task_id)=(t.owner,t.conversation_id,t.id)
               AND m.role='assistant'
           WHERE NOT c.deleted AND t.status='completed' ORDER BY t.queue_seq"""),
        execution_options={'yield_per': 50},
    )
    for task in tasks:
        key = scope(task.owner, task.conversation_id, task.id)
        files = output_files(key, task.output or {})
        files.update(output_files(key, {'layers': task.layers, 'previews': task.previews}))
        for row in db.execute(
            text(f"""SELECT kind,value->>'legacy_ref' AS ref FROM gis.geo_data
                   WHERE {SCOPE} AND kind<>'area'"""),
            key,
        ):
            files.update(spatial_files(row.kind, row.ref))
        for row in db.execute(text(f'SELECT filename,kind FROM core.artifacts WHERE {SCOPE}'), key):
            files[row.filename] = row.kind
        counts.update(register(db, state, key, files, audit=True))
        counts['tasks'] += 1
    return dict(counts)
