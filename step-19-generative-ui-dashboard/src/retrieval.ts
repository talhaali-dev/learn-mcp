import type { Db } from './db';
import type { TenantContext } from './tenant';

export const DIMENSIONS = 1024;
export const MODEL = '@cf/baai/bge-m3';
export const POLICY_THRESHOLD = 0.62;
export const PRODUCT_THRESHOLD = 0.58;

const synonym: Record<string, string> = {
  refunds: 'return', returned: 'return', returns: 'return', exchange: 'return',
  discounts: 'discount', markdown: 'discount', rebates: 'discount',
  invoices: 'invoice', payment: 'pay', payments: 'pay',
  refrigerated: 'cold', refrigeration: 'cold', cooling: 'cold', vaccines: 'vaccine',
  days: 'day', months: 'month',
};
const stop = new Set(['a', 'an', 'and', 'are', 'at', 'be', 'can', 'do', 'for', 'from', 'i', 'in', 'is', 'it', 'my', 'of', 'on', 'our', 'the', 'this', 'to', 'we', 'what', 'when', 'with']);
function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((word) => word.length > 2 && !stop.has(word))
    .map((word) => synonym[word] ?? word);
}
function hash(word: string): number {
  let value = 2166136261;
  for (const char of word) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return (value >>> 0) % DIMENSIONS;
}
export function deterministicEmbedding(text: string): number[] {
  const vector = Array<number>(DIMENSIONS).fill(0);
  for (const token of tokens(text)) vector[hash(token)] += 1;
  const norm = Math.hypot(...vector) || 1;
  return vector.map((entry) => entry / norm);
}
export function assertVector(value: unknown): number[] {
  if (!Array.isArray(value) || value.length !== DIMENSIONS || value.some((item) => typeof item !== 'number' || !Number.isFinite(item)))
    throw new Error(`Embedding model must return ${DIMENSIONS} finite numbers.`);
  return value as number[];
}
export async function embed(bindings: Env, texts: string[]): Promise<number[][]> {
  if (!texts.length || texts.length > 32 || texts.some((text) => !text.trim() || text.length > 2000))
    throw new Error('Embed between 1 and 32 nonempty texts of at most 2,000 characters.');
  if (bindings.EMBEDDER_MODE === 'test') return texts.map((text) => assertVector(deterministicEmbedding(text)));
  const response: unknown = await bindings.AI.run(MODEL, { text: texts });
  const data = response && typeof response === 'object' && 'data' in response ? response.data : undefined;
  if (!Array.isArray(data) || data.length !== texts.length) throw new Error('Embedding model returned the wrong number of vectors.');
  return data.map(assertVector);
}
function vectorLiteral(vector: number[]): string { return `[${assertVector(vector).join(',')}]`; }

export type Passage = { documentId: string; title: string; line: number; content: string; similarity: number };
export type PolicyResult = { abstained: boolean; message: string; passages: Passage[] };
export function citeOrAbstain(rows: Passage[], threshold: number): PolicyResult {
  const passages = rows.filter((row) => row.similarity >= threshold).slice(0, 3);
  return passages.length ? { abstained: false, message: 'Answer only from these passages and cite each document and line.', passages }
    : { abstained: true, message: 'The company policies do not cover this question. Say so; do not guess.', passages: [] };
}
export async function searchPolicy(db: Db, ctx: TenantContext, vector: number[], threshold = POLICY_THRESHOLD): Promise<PolicyResult> {
  // Keep this small tenant-scoped corpus exact; a global ANN index can lose recall after RLS filtering.
  await db.query("SELECT set_config('enable_indexscan', 'off', true)");
  const result = await db.query<{ document_id: string; title: string; line: number; content: string; similarity: number }>(
    `SELECT p.document_id, d.title, p.line, p.content, 1 - (p.embedding <=> $2::vector) AS similarity
     FROM policy_passages p JOIN policy_documents d USING (org_id, document_id)
     WHERE p.org_id = $1 ORDER BY p.embedding <=> $2::vector LIMIT 3`, [ctx.orgId, vectorLiteral(vector)]);
  return citeOrAbstain(result.rows.map((row) => ({ documentId: row.document_id, title: row.title,
    line: row.line, content: row.content, similarity: Number(row.similarity) })), threshold);
}

export type ProductHit = { productId: string; name: string; description: string; similarity: number; matchType: 'code' | 'meaning' };
export async function findProducts(db: Db, ctx: TenantContext, vector: number[], question: string, threshold = PRODUCT_THRESHOLD): Promise<ProductHit[]> {
  await db.query("SELECT set_config('enable_indexscan', 'off', true)");
  const result = await db.query<{ product_id: string; name: string; description: string; similarity: number; code_match: boolean }>(
    `SELECT product_id, name, description, 1 - (description_embedding <=> $2::vector) AS similarity,
       position(lower(product_id) in lower($3)) > 0 AS code_match
     FROM products WHERE org_id = $1 AND description_embedding IS NOT NULL
     ORDER BY code_match DESC, description_embedding <=> $2::vector LIMIT 5`, [ctx.orgId, vectorLiteral(vector), question]);
  return result.rows.filter((row) => row.code_match || Number(row.similarity) >= threshold).map((row) => ({
    productId: row.product_id, name: row.name, description: row.description, similarity: Number(row.similarity),
    matchType: row.code_match ? 'code' : 'meaning',
  }));
}

export type Rule = { line: number; content: string };
export function splitRules(content: string): Rule[] {
  if (content.length > 12000) throw new Error('Policy document is too large (12,000 characters maximum).');
  const lines = content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length || lines.length > 30) throw new Error('Provide 1 to 30 numbered rules.');
  return lines.map((text, index) => {
    const match = /^(\d+)[.)]\s+(.+)$/.exec(text);
    if (!match || Number(match[1]) !== index + 1 || match[2].length > 1000)
      throw new Error('Use consecutive numbered rules, one per line, each at most 1,000 characters.');
    return { line: index + 1, content: match[2] };
  });
}
export async function replacePolicy(db: Db, ctx: TenantContext, documentId: string, title: string, rules: Rule[], vectors: number[][]): Promise<void> {
  if (rules.length !== vectors.length) throw new Error('Each rule needs one embedding.');
  await db.query(`INSERT INTO policy_documents (org_id, document_id, title) VALUES ($1,$2,$3)
    ON CONFLICT (org_id,document_id) DO UPDATE SET title = EXCLUDED.title, updated_at = now()`, [ctx.orgId, documentId, title]);
  await db.query('DELETE FROM policy_passages WHERE org_id = $1 AND document_id = $2', [ctx.orgId, documentId]);
  for (const [index, rule] of rules.entries()) {
    await db.query(`INSERT INTO policy_passages (org_id,document_id,line,content,embedding)
      VALUES ($1,$2,$3,$4,$5::vector)`, [ctx.orgId, documentId, rule.line, rule.content, vectorLiteral(vectors[index])]);
  }
}
export async function indexProducts(db: Db, ctx: TenantContext, vectors: Array<{ productId: string; description: string; vector: number[] }>): Promise<void> {
  for (const entry of vectors) {
    await db.query(`UPDATE products SET description = $3, description_embedding = $4::vector
      WHERE org_id = $1 AND product_id = $2`, [ctx.orgId, entry.productId, entry.description, vectorLiteral(entry.vector)]);
  }
}
