import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = await readFile(join(root, 'skills/monthly-sales-review/SKILL.md'), 'utf8');
const output = join(root, 'src/generated/skills.ts');
await mkdir(dirname(output), { recursive: true });
await writeFile(output, `// Generated from skills/monthly-sales-review/SKILL.md.\nexport const monthlySalesReview = ${JSON.stringify(source)};\n`);
