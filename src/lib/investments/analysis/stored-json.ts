import { type SQL, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

/**
 * One part of a stored JSON column, as text: a run's output can be large, and
 * most readers need a small piece of it. Null when the part or the JSON isn't there.
 */
export function jsonPart(column: AnySQLiteColumn, path: string): SQL<string | null> {
  return sql<
    string | null
  >`case when json_valid(${column}) then json_extract(${column}, ${path}) end`;
}

export function parseJson(text: string | null | undefined): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
