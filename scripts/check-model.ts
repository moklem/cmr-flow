import 'dotenv/config';
import { env } from '@/lib/env';
import { checkModel } from '@/lib/extraction/bootcheck';

async function main(): Promise<void> {
  const slug = env.EXTRACTION_MODEL;
  if (!slug) {
    console.error('EXTRACTION_MODEL is not set. Pick a dotted OpenRouter vision slug and put it in .env (D-01).');
    process.exit(1);
  }
  const result = await checkModel(slug, env.EXTRACTION_TOOL_CHOICE, {
    dataCollectionSetting: env.OPENROUTER_DATA_COLLECTION,
  });
  console.log(`Model ${slug}, EXTRACTION_TOOL_CHOICE=${env.EXTRACTION_TOOL_CHOICE}`);
  console.table(result.table);
  for (const w of result.warnings) console.warn('WARNING:', w);
  console.log('OK');
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
