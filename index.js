/**
 * DeepSeek Harness 插件 - Jay 自定义数据查询工具（cordis 工具插件）
 *
 * 真实数据源：本机消防知识库 SQLite（默认 D:/claude code/data/knowledge.db，
 * 可用环境变量 JAY_DATA_DB 指向别的库文件）。
 * 检索范围：FireKB 知识库全文 kb_fts、法规 regulations、项目 projects、客户 clients、
 * 模板 templates、快查卡 quick_cards、法规库 npc_laws、政府文件 gov_docs、
 * 文件索引 files、标讯池 bid_pipeline、情报 intel_items。
 *
 * 插件约定（DSH cordis）：export name / inject / apply(ctx)，apply 里 ctx.tools.register 定义工具。
 */

import fs from "node:fs";

export const name = "tool-jay-data-query";
export const inject = ["tools"];

const TOOL_NAME = "jay_data_query";
const TOOL_DESCRIPTION =
  "在用户本机的消防知识库里按关键词检索并返回结构化结果（FireKB 知识库全文、法规标准、项目、客户、模板、快查卡、法规库、政府文件、文件索引、标讯、情报）。" +
  "当用户提到查规范条款、查项目/客户资料、查模板/文件时调用本工具；query 传关键词或编号（如 灭火器、GB 55037、巴中市中心医院）。";

const DEFAULT_DB = "D:/claude code/data/knowledge.db";
const MAX_QUERY_LEN = 120;
const PER_SOURCE = 6;
const MAX_ITEMS = 30;
const SNIPPET_LEN = 140;

function dbFile() {
  return process.env.JAY_DATA_DB || DEFAULT_DB;
}

function likePattern(q) {
  return "%" + q.replace(/[\\%_]/g, "\\$&") + "%";
}

function clip(value, n = SNIPPET_LEN) {
  const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  return text.length > n ? text.slice(0, n) + "…" : text;
}

function around(text, q, n = SNIPPET_LEN) {
  const t = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  const i = t.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return clip(t, n);
  const start = Math.max(0, i - Math.floor(n / 3));
  const seg = t.slice(start, start + n);
  return (start > 0 ? "…" : "") + seg + (start + n < t.length ? "…" : "");
}

function safeAll(db, sql, params) {
  try {
    return db.prepare(sql).all(...params);
  } catch {
    return [];
  }
}

/** FTS5 查询表达式：整句按短语匹配；多词用空格（AND）。 */
function ftsExpr(q) {
  return q.split(/\s+/).filter(Boolean)
    .map((t) => '"' + t.replace(/"/g, '""') + '"')
    .join(" ");
}

/* ---------- 各数据源检索 ---------- */

function searchKb(db, q, pat) {
  const out = [];
  const seen = new Set();
  const rowKey = (r) => (r.file_path || "") + "|" + (r.section || "");

  const fts = safeAll(
    db,
    `SELECT file_name, section, file_path, snippet(kb_fts, 3, '[', ']', '…', 28) AS snip
       FROM kb_fts WHERE kb_fts MATCH ? ORDER BY bm25(kb_fts) LIMIT ?`,
    [ftsExpr(q), PER_SOURCE]
  );
  for (const r of fts) {
    const key = rowKey(r);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      type: "知识库",
      title: [r.file_name, r.section].filter(Boolean).join(" · "),
      snippet: clip(r.snip, SNIPPET_LEN),
      path: r.file_path,
    });
  }

  if (out.length < PER_SOURCE) {
    const likeRows = safeAll(
      db,
      `SELECT file_name, section, file_path, content FROM kb_fts
        WHERE content LIKE ? ESCAPE '\\' OR file_name LIKE ? ESCAPE '\\' OR section LIKE ? ESCAPE '\\'
        LIMIT ?`,
      [pat, pat, pat, PER_SOURCE * 2]
    );
    for (const r of likeRows) {
      if (out.length >= PER_SOURCE) break;
      const key = rowKey(r);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        type: "知识库",
        title: [r.file_name, r.section].filter(Boolean).join(" · "),
        snippet: around(r.content, q, SNIPPET_LEN),
        path: r.file_path,
      });
    }
  }
  return out;
}

function searchRegulations(db, pat) {
  return safeAll(
    db,
    `SELECT code, name, status, key_clauses FROM regulations
      WHERE code LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR key_clauses LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\'
      LIMIT ?`,
    [pat, pat, pat, pat, PER_SOURCE]
  ).map((r) => ({
    type: "法规",
    title: [r.code, r.name].filter(Boolean).join(" "),
    snippet: clip([r.status, r.key_clauses].filter(Boolean).join(" | "), SNIPPET_LEN),
  }));
}

function searchProjects(db, pat) {
  return safeAll(
    db,
    `SELECT name, type, status, contract_amount, start_date, end_date, notes FROM projects
      WHERE name LIKE ? ESCAPE '\\' OR short_name LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\' OR regulations LIKE ? ESCAPE '\\'
      LIMIT ?`,
    [pat, pat, pat, pat, PER_SOURCE]
  ).map((r) => ({
    type: "项目",
    title: r.name,
    snippet: clip(
      [r.type, r.status, r.contract_amount != null ? `合同额 ${r.contract_amount}` : "", r.start_date, r.notes]
        .filter(Boolean)
        .join(" | "),
      SNIPPET_LEN
    ),
  }));
}

function searchClients(db, pat) {
  return safeAll(
    db,
    `SELECT name, category, contact_person, address, notes FROM clients
      WHERE name LIKE ? ESCAPE '\\' OR short_name LIKE ? ESCAPE '\\' OR address LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\'
      LIMIT ?`,
    [pat, pat, pat, pat, PER_SOURCE]
  ).map((r) => ({
    type: "客户",
    title: r.name,
    snippet: clip([r.category, r.contact_person, r.address, r.notes].filter(Boolean).join(" | "), SNIPPET_LEN),
  }));
}

function searchTemplates(db, pat) {
  return safeAll(
    db,
    `SELECT name, category, description, file_path FROM templates
      WHERE name LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\'
      LIMIT ?`,
    [pat, pat, pat, pat, PER_SOURCE]
  ).map((r) => ({
    type: "模板",
    title: r.name,
    snippet: clip([r.category, r.description].filter(Boolean).join(" | "), SNIPPET_LEN),
    path: r.file_path,
  }));
}

function searchQuickCards(db, pat) {
  return safeAll(
    db,
    `SELECT title, scenario, file_path FROM quick_cards
      WHERE title LIKE ? ESCAPE '\\' OR scenario LIKE ? ESCAPE '\\' OR related_projects LIKE ? ESCAPE '\\' OR related_regulations LIKE ? ESCAPE '\\'
      LIMIT ?`,
    [pat, pat, pat, pat, PER_SOURCE]
  ).map((r) => ({
    type: "快查卡",
    title: r.title,
    snippet: clip(r.scenario, SNIPPET_LEN),
    path: r.file_path,
  }));
}

function searchNpcLaws(db, pat) {
  return safeAll(
    db,
    `SELECT name, code, category, maker, status FROM npc_laws
      WHERE name LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\'
      LIMIT ?`,
    [pat, pat, pat, PER_SOURCE]
  ).map((r) => ({
    type: "法规库",
    title: [r.name, r.code].filter(Boolean).join(" · "),
    snippet: clip([r.category, r.maker, r.status].filter(Boolean).join(" | "), SNIPPET_LEN),
  }));
}

function searchGovDocs(db, pat) {
  return safeAll(
    db,
    `SELECT name, department, doc_type, local_path FROM gov_docs
      WHERE name LIKE ? ESCAPE '\\' OR department LIKE ? ESCAPE '\\' OR doc_type LIKE ? ESCAPE '\\'
      LIMIT ?`,
    [pat, pat, pat, PER_SOURCE]
  ).map((r) => ({
    type: "政府文件",
    title: r.name,
    snippet: clip([r.department, r.doc_type].filter(Boolean).join(" | "), SNIPPET_LEN),
    path: r.local_path,
  }));
}

function searchFiles(db, pat) {
  return safeAll(
    db,
    `SELECT file_name, file_path, category, content_summary, tags FROM files
      WHERE file_name LIKE ? ESCAPE '\\' OR content_summary LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\'
      LIMIT ?`,
    [pat, pat, pat, pat, PER_SOURCE]
  ).map((r) => ({
    type: "文件",
    title: r.file_name,
    snippet: clip([r.category, r.content_summary, r.tags].filter(Boolean).join(" | "), SNIPPET_LEN),
    path: r.file_path,
  }));
}

function searchBids(db, pat) {
  return safeAll(
    db,
    `SELECT title, purchasing_unit, budget, deadline, description, url FROM bid_pipeline
      WHERE title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR purchasing_unit LIKE ? ESCAPE '\\'
      LIMIT ?`,
    [pat, pat, pat, PER_SOURCE]
  ).map((r) => ({
    type: "标讯",
    title: r.title,
    snippet: clip(
      [r.purchasing_unit, r.budget != null ? `预算 ${r.budget}` : "", r.deadline, r.description]
        .filter(Boolean)
        .join(" | "),
      SNIPPET_LEN
    ),
    url: r.url,
  }));
}

function searchIntel(db, pat) {
  return safeAll(
    db,
    `SELECT title, source, description, urgency, deadline, url FROM intel_items
      WHERE title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR source LIKE ? ESCAPE '\\'
      LIMIT ?`,
    [pat, pat, pat, PER_SOURCE]
  ).map((r) => ({
    type: "情报",
    title: r.title,
    snippet: clip(
      [r.source, r.urgency, r.deadline, r.description].filter(Boolean).join(" | "),
      SNIPPET_LEN
    ),
    url: r.url,
  }));
}

/* ---------- 查询入口 ---------- */

async function jay_data_query(params = {}) {
  const started = Date.now();
  const query = typeof params.query === "string" ? params.query.trim() : "";

  if (!query) {
    return {
      result: { status: "error", message: "缺少查询关键词 query" },
      summary: "数据查询未执行：query 为空",
    };
  }
  if (query.length > MAX_QUERY_LEN) {
    return {
      result: { status: "error", message: `query 过长（${query.length} 字符，上限 ${MAX_QUERY_LEN}）` },
      summary: "数据查询未执行：query 过长",
    };
  }

  const file = dbFile();
  if (!fs.existsSync(file)) {
    return {
      result: { status: "error", message: `知识库数据库不存在：${file}` },
      summary: `数据查询失败：找不到数据库 ${file}`,
    };
  }

  let db;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(file, { readOnly: true });
    const pat = likePattern(query);
    const counts = {};
    const dataList = [];
    const add = (name, items) => {
      if (!items || !items.length) return;
      counts[name] = items.length;
      for (const item of items) {
        if (dataList.length < MAX_ITEMS) dataList.push(item);
      }
    };

    add("知识库", searchKb(db, query, pat));
    add("法规", searchRegulations(db, pat));
    add("项目", searchProjects(db, pat));
    add("客户", searchClients(db, pat));
    add("模板", searchTemplates(db, pat));
    add("快查卡", searchQuickCards(db, pat));
    add("法规库", searchNpcLaws(db, pat));
    add("政府文件", searchGovDocs(db, pat));
    add("文件", searchFiles(db, pat));
    add("标讯", searchBids(db, pat));
    add("情报", searchIntel(db, pat));

    const parts = Object.entries(counts).map(([k, v]) => `${k} ${v}`).join("、");
    const summary = dataList.length
      ? `数据查询完成：针对「${query}」在本地知识库共检索到 ${dataList.length} 条（${parts}）`
      : `数据查询完成：本地知识库未检索到与「${query}」相关的数据`;

    return {
      result: {
        status: "success",
        queryKeyword: query,
        queryTime: new Date().toLocaleString("zh-CN"),
        dataSource: file,
        elapsedMs: Date.now() - started,
        total: dataList.length,
        counts,
        dataList,
      },
      summary,
    };
  } catch (err) {
    return {
      result: { status: "error", message: String((err && err.message) || err) },
      summary: `数据查询失败：${(err && err.message) || err}`,
    };
  } finally {
    try {
      if (db) db.close();
    } catch {
      /* ignore */
    }
  }
}

/* ---------- cordis 插件入口 ---------- */

export function apply(ctx) {
  ctx.tools.register({
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "查询关键词或编号，如 灭火器、GB 55037、巴中市中心医院（≤120字）" },
      },
      required: ["query"],
      additionalProperties: false,
    },
    output: {
      schema: { type: "object" },
      render(_args, value) {
        const v = value && typeof value === "object" ? value : {};
        const text = `${v.summary || ""}\n${JSON.stringify(v.result ?? v)}`;
        return [{ type: "text", text }];
      },
    },
    async execute(args) {
      return await jay_data_query(args && typeof args === "object" ? args : {});
    },
  });
}

export { jay_data_query };
