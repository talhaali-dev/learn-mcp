import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { assertVector, citeOrAbstain, deterministicEmbedding, splitRules } from '../../src/retrieval';

type Policy = { company: string; documents: Array<{ documentId: string; title: string; content: string }> };
type Question = { company: string; question: string; documentId?: string; line?: number; abstain?: boolean };
const root = new URL('../../', import.meta.url);
const questions = JSON.parse(readFileSync(new URL('evals/retrieval.json', root), 'utf8')) as Question[];
const policies = ['shared', 'enterprise'].map((company) => JSON.parse(
  readFileSync(new URL(`policies/${company}.json`, root), 'utf8')) as Policy);
function cosine(a: number[], b: number[]) { return a.reduce((sum, value, index) => sum + value * b[index], 0); }

it('keeps vectors at 1,024 dimensions and rejects malformed rule lists', () => {
  expect(assertVector(deterministicEmbedding('test')).length).toBe(1024);
  expect(() => assertVector([1, 2])).toThrow();
  expect(() => splitRules('1. First rule\n3. Third rule')).toThrow();
  expect(() => splitRules('not numbered')).toThrow();
});

it('meets the fixed retrieval and abstention gates for both companies', () => {
  let found = 0;
  let abstained = 0;
  for (const question of questions) {
    const policy = policies.find((item) => item.company === question.company)!;
    const vector = deterministicEmbedding(question.question);
    const ranked = policy.documents.flatMap((document) => splitRules(document.content).map((rule) => ({
      documentId: document.documentId, title: document.title, line: rule.line, content: rule.content,
      similarity: cosine(vector, deterministicEmbedding(rule.content)),
    }))).sort((a, b) => b.similarity - a.similarity).slice(0, 3);
    const result = citeOrAbstain(ranked, 0.2);
    if (question.abstain) {
      expect(result.abstained, question.question).toBe(true);
      abstained++;
    } else if (result.passages.some((item) => item.documentId === question.documentId && item.line === question.line)) {
      found++;
    } else throw new Error(`Expected ${question.company}/${question.documentId}:${question.line} for ${question.question}`);
  }
  expect(found).toBe(10);
  expect(abstained).toBe(2);
  console.log(`Retrieval: ${found}/10 found in top three; ${abstained}/2 correct abstentions.`);
});
