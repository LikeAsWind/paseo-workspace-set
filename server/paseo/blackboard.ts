import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { BlackboardAuthorRole, BlackboardPost, BlackboardPostType } from "../../shared/events";

interface PostRow {
  id: string;
  set_id: string;
  session_id: string;
  seq: number;
  author: string;
  author_role: string;
  workspace_id: string | null;
  type: string;
  title: string | null;
  body: string;
  mentions_json: string;
  read_by_json: string;
  reply_to: number | null;
  created_at: string;
}

export class BlackboardStore {
  private db: DatabaseSync;

  close(): void {
    this.db.close();
  }

  constructor(dbPath: string) {
    mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS blackboard_posts (
        id TEXT PRIMARY KEY,
        set_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        author TEXT NOT NULL,
        author_role TEXT NOT NULL,
        workspace_id TEXT,
        type TEXT NOT NULL,
        title TEXT,
        body TEXT NOT NULL,
        mentions_json TEXT NOT NULL,
        read_by_json TEXT NOT NULL,
        reply_to INTEGER,
        created_at TEXT NOT NULL,
        UNIQUE(set_id, session_id, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_bb_session_seq ON blackboard_posts (set_id, session_id, seq);
    `);
  }

  post(input: {
    setId: string;
    sessionId: string;
    author: string;
    authorRole?: BlackboardAuthorRole;
    workspaceId?: string;
    type?: BlackboardPostType;
    title?: string;
    body: string;
    mentions?: string[];
    replyTo?: number | null;
  }): BlackboardPost {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const authorRole = input.authorRole ?? "worker";
    const type = input.type ?? "update";
    const mentions = Array.from(new Set(input.mentions ?? []));
    const readBy = [input.author];

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM blackboard_posts WHERE set_id = ? AND session_id = ?")
        .get(input.setId, input.sessionId) as { max_seq: number } | undefined;
      const seq = (row?.max_seq ?? 0) + 1;

      this.db
        .prepare(
          `INSERT INTO blackboard_posts
          (id, set_id, session_id, seq, author, author_role, workspace_id, type, title, body, mentions_json, read_by_json, reply_to, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.setId,
          input.sessionId,
          seq,
          input.author,
          authorRole,
          input.workspaceId ?? null,
          type,
          input.title ?? null,
          input.body,
          JSON.stringify(mentions),
          JSON.stringify(readBy),
          input.replyTo ?? null,
          createdAt,
        );
      this.db.exec("COMMIT");

      return {
        id,
        setId: input.setId,
        sessionId: input.sessionId,
        seq,
        author: input.author,
        authorRole,
        workspaceId: input.workspaceId,
        type,
        title: input.title,
        body: input.body,
        mentions,
        readBy,
        replyTo: input.replyTo ?? null,
        createdAt,
      };
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  list(query: {
    setId: string;
    sessionId: string;
    fromSeq?: number;
    toSeq?: number;
    workspaceId?: string;
    limit?: number;
  }): { items: BlackboardPost[]; total: number } {
    const clauses = ["set_id = ?", "session_id = ?"];
    const params: Array<string | number> = [query.setId, query.sessionId];
    if (query.fromSeq !== undefined) {
      clauses.push("seq >= ?");
      params.push(query.fromSeq);
    }
    if (query.toSeq !== undefined) {
      clauses.push("seq <= ?");
      params.push(query.toSeq);
    }
    if (query.workspaceId) {
      clauses.push("workspace_id = ?");
      params.push(query.workspaceId);
    }
    const where = clauses.join(" AND ");
    const totalRow = this.db.prepare(`SELECT COUNT(*) AS cnt FROM blackboard_posts WHERE ${where}`).get(...params) as { cnt: number };
    const limit = Math.max(1, Math.min(100, query.limit ?? 50));
    const rows = this.db
      .prepare(`SELECT * FROM blackboard_posts WHERE ${where} ORDER BY seq DESC LIMIT ?`)
      .all(...params, limit) as unknown as PostRow[];
    return {
      items: rows.reverse().map(parseRow),
      total: totalRow?.cnt ?? 0,
    };
  }

  markRead(setId: string, sessionId: string, seqs: number[], reader: string): void {
    if (seqs.length === 0 || !reader) return;
    const select = this.db.prepare("SELECT id, read_by_json FROM blackboard_posts WHERE set_id = ? AND session_id = ? AND seq = ?");
    const update = this.db.prepare("UPDATE blackboard_posts SET read_by_json = ? WHERE id = ?");
    for (const seq of seqs) {
      const row = select.get(setId, sessionId, seq) as { id: string; read_by_json: string } | undefined;
      if (!row) continue;
      let list: string[] = [];
      try {
        list = JSON.parse(row.read_by_json) as string[];
      } catch {
        list = [];
      }
      if (!list.includes(reader)) {
        list.push(reader);
        update.run(JSON.stringify(list), row.id);
      }
    }
  }

  unreadFor(setId: string, sessionId: string, reader: string): BlackboardPost[] {
    const rows = this.db
      .prepare("SELECT * FROM blackboard_posts WHERE set_id = ? AND session_id = ? ORDER BY seq DESC LIMIT 30")
      .all(setId, sessionId) as unknown as PostRow[];
    return rows
      .map(parseRow)
      .filter((p) => !p.readBy.includes(reader) && (p.mentions.length === 0 || p.mentions.includes(reader)))
      .reverse();
  }
}

function parseRow(row: PostRow): BlackboardPost {
  return {
    id: row.id,
    setId: row.set_id,
    sessionId: row.session_id,
    seq: row.seq,
    author: row.author,
    authorRole: (row.author_role as BlackboardAuthorRole) || "worker",
    workspaceId: row.workspace_id ?? undefined,
    type: (row.type as BlackboardPostType) || "update",
    title: row.title ?? undefined,
    body: row.body,
    mentions: safeArray(row.mentions_json),
    readBy: safeArray(row.read_by_json),
    replyTo: row.reply_to,
    createdAt: row.created_at,
  };
}

function safeArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
