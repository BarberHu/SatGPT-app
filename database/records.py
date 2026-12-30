"""Lossless records shared by the offline importer and the live store."""

import json

from sqlalchemy import text

FIXED = {'id', 'role', 'content', 'job_id', 'created_at'}


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def insert_message(db, owner, cid, seq, item):
    db.execute(
        text("""
        INSERT INTO core.messages(id,owner,conversation_id,seq,task_id,role,content,created_at,details)
        VALUES (:id,:owner,:cid,:seq,:job,:role,:content,:created,CAST(:details AS jsonb))
    """),
        {
            'id': item['id'],
            'owner': owner,
            'cid': cid,
            'seq': seq,
            'job': item.get('job_id'),
            'role': item['role'],
            'content': item['content'],
            'created': item['created_at'],
            'details': encode({k: v for k, v in item.items() if k not in FIXED}),
        },
    )


def as_message(row):
    return dict(
        row['details'],
        id=row['id'],
        role=row['role'],
        content=row['content'],
        created_at=row['created_at'].isoformat(),
        job_id=row['task_id'],
    )


def insert_task(db, owner, request_id, fingerprint, job):
    db.execute(
        text("""
        INSERT INTO core.tasks(id,conversation_id,owner,request_id,fingerprint,status,receipt)
        VALUES (:id,:cid,:owner,:key,:fp,:status,CAST(:receipt AS jsonb))
    """),
        {
            'id': job['id'],
            'cid': job['conversation_id'],
            'owner': owner,
            'key': request_id,
            'fp': fingerprint,
            'status': job['status'],
            'receipt': encode(job),
        },
    )


def insert_geo(db, ref, owner, cid, job_id, kind, record):
    geom = record.get('geometry')
    db.execute(
        text("""
        INSERT INTO gis.geo_data(ref,owner,conversation_id,task_id,kind,value,coverage_geom)
        VALUES (:ref,:owner,:cid,:job,:kind,CAST(:value AS jsonb),
                ST_SetSRID(ST_GeomFromGeoJSON(CAST(:geometry AS text)),4326))
        ON CONFLICT (ref) DO NOTHING
    """),
        {
            'ref': ref,
            'owner': owner,
            'cid': cid,
            'job': job_id,
            'kind': kind,
            'value': encode(record),
            'geometry': encode(geom) if geom else None,
        },
    )
