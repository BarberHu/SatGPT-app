"""PostGIS filters scoped to the current anonymous conversation and its visible tasks."""

from datetime import date

from sqlalchemy import text

from harness.app import geo_index

from . import artifacts

VISIBLE = """ FROM gis.geo_data d
    LEFT JOIN core.tasks t ON (t.owner,t.conversation_id,t.id)=(d.owner,d.conversation_id,d.task_id)
    WHERE d.owner=:owner AND d.conversation_id=:conversation_id
    AND (d.task_id IS NULL OR t.status='completed' OR (t.id=:task_id AND t.status='running'))"""


def resolve(db, context, ref, kinds):
    if not isinstance(ref, str) or not geo_index.REF.fullmatch(ref):
        raise ValueError('Invalid spatial reference')
    record = db.scalar(text('SELECT d.value' + VISIBLE + ' AND d.ref=:ref'), {**context, 'ref': ref})
    if not record or record['kind'] not in kinds or not artifacts.verify_spatial(db, context, record):
        raise ValueError('Spatial reference unavailable')
    return record


def validate(filters):
    if not isinstance(filters, dict) or set(filters) - {'kind', 'query', 'area_ref', 'start', 'end', 'limit'}:
        raise ValueError('Unknown search filter')
    if 'kind' in filters and filters['kind'] not in geo_index.KINDS:
        raise ValueError('Invalid spatial kind')
    query = filters.get('query', '')
    limit = filters.get('limit', 8)
    if not isinstance(query, str) or len(query) > 160 or type(limit) is not int or not 1 <= limit <= 16:
        raise ValueError('Invalid spatial query')
    for k in ('start', 'end'):
        if k in filters and date.fromisoformat(filters[k]).isoformat() != filters[k]:
            raise ValueError('Invalid date')
    if 'start' in filters and 'end' in filters and filters['start'] >= filters['end']:
        raise ValueError('Invalid date range')
    return query, limit


def candidate_query(filters):
    """Use separate GiST paths. Unknown footprints only participate via bbox overlap."""
    condition = VISIBLE
    if 'kind' in filters:
        condition += ' AND d.kind=:kind'
    if 'start' in filters or 'end' in filters:
        # Date ranges can span multiple days. Keep the original [start, end) semantics,
        # including records with ISO timestamps or multiple observation dates.
        source = """(CASE WHEN d.kind='flood' THEN d.value->>'observed_at'
                    ELSE d.value->>'snapshot_at' END)"""
        checks = []
        if 'start' in filters:
            checks.append('max(found[1]) >= :start')
        if 'end' in filters:
            checks.append('min(found[1]) < :end')
        condition += f""" AND EXISTS (SELECT FROM regexp_matches({source},
                   '(?<![0-9])[0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}}(?![0-9])','g') AS dates(found)
                   HAVING {' AND '.join(checks)})"""
    fields = "SELECT d.value - 'geometry' AS record,"
    if 'area_ref' not in filters:
        return fields + ' NULL AS relation' + condition
    # Resolve the area from the authenticated conversation; never take geometry from model filters.
    target = """WITH target AS MATERIALIZED (
        SELECT coverage_geom AS geom FROM gis.geo_data
        WHERE ref=:area_ref AND owner=:owner AND conversation_id=:conversation_id
        AND kind='area' AND coverage_geom IS NOT NULL AND task_id IS NULL
    ) """
    required = '(SELECT geom FROM target)'
    return (
        target
        + fields
        + f""" CASE WHEN ST_Covers(d.coverage_geom,{required})
                THEN 'covers_area' ELSE 'intersects_area' END AS relation
           {condition} AND d.coverage_geom IS NOT NULL AND ST_Intersects(d.coverage_geom,{required})
           UNION ALL
           {fields} 'bbox_overlap_only' AS relation
           {condition} AND d.coverage_geom IS NULL AND gis.search_envelope(d.value) && {required}
           AND ST_Intersects(gis.search_envelope(d.value),ST_Envelope({required}))"""
    )


def search(db, context, filters):
    query, limit = validate(filters)
    if 'area_ref' in filters:
        ref = filters['area_ref']
        if (
            not isinstance(ref, str)
            or not geo_index.REF.fullmatch(ref)
            or not db.scalar(
                text("""
              SELECT true FROM gis.geo_data WHERE ref=:area_ref AND owner=:owner
              AND conversation_id=:conversation_id AND kind='area' AND task_id IS NULL
              AND coverage_geom IS NOT NULL"""),
                {**context, 'area_ref': ref},
            )
        ):
            raise ValueError('Area unavailable')
    ranked = []
    for record, relation in db.execute(text(candidate_query(filters)), {**context, **filters}):
        score = geo_index.match(record, query)
        if score >= 0:
            ranked.append((score, record['registered_at'], record['data_ref'], record, relation))
    # Retain multilingual matching, tie breaks and ready-first ordering without
    # opening files outside the result window once enough intact hits are found.
    ranked.sort(key=lambda item: item[:3], reverse=True)
    ready, missing = [], []
    for _, _, _, record, relation in ranked:
        ok = artifacts.verify_spatial(db, context, record)
        row = {**geo_index.metadata(record), 'status': 'ready' if ok else 'missing'}
        if relation:
            row['spatial_match'] = relation
        (ready if ok else missing).append(row)
        if len(ready) >= limit:
            break
    return {'results': (ready + missing)[:limit], 'matched': len(ranked)}
