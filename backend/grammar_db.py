import json
import os
import sqlite3
from typing import Any, Dict, List, Optional

DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "grammar.sqlite")


def _connect() -> sqlite3.Connection:
    if not os.path.isfile(DB_PATH):
        raise FileNotFoundError(f"Grammar database not found at {DB_PATH}")
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def _serialize_point(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "hsk_level": row["hsk_level"],
        "hsk_order": row["hsk_order"],
        "pattern": row["pattern"],
        "short_title": row["short_title"],
        "cluster_id": row["cluster_id"],
        "cluster_name": row["cluster_name"],
        "cluster_color": row["cluster_color"],
        "subcategory": row["subcategory"],
        "importance": row["importance"],
        "when_to_use": row["when_to_use"],
        "how_to_use": row["how_to_use"],
        "examples": json.loads(row["examples_json"]),
    }


def get_grammar_summary() -> Dict[str, Any]:
    conn = _connect()
    try:
        cur = conn.cursor()
        total = cur.execute("SELECT COUNT(*) FROM grammar_points").fetchone()[0]

        levels = [
            {"level": r["hsk_level"], "order": r["hsk_order"], "count": r["cnt"]}
            for r in cur.execute(
                """
                SELECT hsk_level, hsk_order, COUNT(*) AS cnt
                FROM grammar_points
                GROUP BY hsk_level, hsk_order
                ORDER BY hsk_order ASC
                """
            ).fetchall()
        ]

        importance_counts = {
            str(r["importance"]): r["cnt"]
            for r in cur.execute(
                "SELECT importance, COUNT(*) AS cnt FROM grammar_points GROUP BY importance"
            ).fetchall()
        }

        cluster_rows = cur.execute(
            """
            SELECT c.id, c.name, c.description, c.color, c.sort_order,
                   COUNT(p.id) AS total_count,
                   SUM(CASE WHEN p.importance = 3 THEN 1 ELSE 0 END) AS core_count
            FROM grammar_clusters c
            LEFT JOIN grammar_points p ON p.cluster_id = c.id
            GROUP BY c.id
            ORDER BY c.sort_order ASC
            """
        ).fetchall()

        level_by_cluster: Dict[str, Dict[str, int]] = {}
        for r in cur.execute(
            """
            SELECT cluster_id, hsk_level, COUNT(*) AS cnt
            FROM grammar_points
            GROUP BY cluster_id, hsk_level
            """
        ).fetchall():
            level_by_cluster.setdefault(r["cluster_id"], {})[r["hsk_level"]] = r["cnt"]

        clusters = [
            {
                "id": r["id"],
                "name": r["name"],
                "description": r["description"],
                "color": r["color"],
                "total": r["total_count"] or 0,
                "core_count": r["core_count"] or 0,
                "by_level": level_by_cluster.get(r["id"], {}),
            }
            for r in cluster_rows
        ]

        return {
            "total": total,
            "levels": levels,
            "clusters": clusters,
            "importance_counts": importance_counts,
        }
    finally:
        conn.close()


def query_grammar_points(
    level: Optional[str] = None,
    cluster: Optional[str] = None,
    importance: Optional[int] = None,
    q: Optional[str] = None,
) -> List[Dict[str, Any]]:
    conn = _connect()
    try:
        where: List[str] = []
        params: List[Any] = []
        if level and level != "ALL":
            where.append("p.hsk_level = ?")
            params.append(level)
        if cluster and cluster != "ALL":
            where.append("p.cluster_id = ?")
            params.append(cluster)
        if importance and importance in (1, 2, 3):
            where.append("p.importance = ?")
            params.append(importance)
        if q and q.strip():
            like = f"%{q.strip()}%"
            where.append(
                "(p.pattern LIKE ? OR p.short_title LIKE ? OR p.subcategory LIKE ? OR p.when_to_use LIKE ? OR p.how_to_use LIKE ? OR p.examples_json LIKE ?)"
            )
            params.extend([like] * 6)

        clause = ("WHERE " + " AND ".join(where)) if where else ""
        sql = f"""
            SELECT p.*, c.name AS cluster_name, c.color AS cluster_color
            FROM grammar_points p
            JOIN grammar_clusters c ON c.id = p.cluster_id
            {clause}
            ORDER BY p.hsk_order ASC, p.importance DESC, p.id ASC
        """
        rows = conn.execute(sql, params).fetchall()
        return [_serialize_point(r) for r in rows]
    finally:
        conn.close()


def get_grammar_point(point_id: int) -> Optional[Dict[str, Any]]:
    conn = _connect()
    try:
        row = conn.execute(
            """
            SELECT p.*, c.name AS cluster_name, c.color AS cluster_color
            FROM grammar_points p
            JOIN grammar_clusters c ON c.id = p.cluster_id
            WHERE p.id = ?
            """,
            (point_id,),
        ).fetchone()
        return _serialize_point(row) if row else None
    finally:
        conn.close()
