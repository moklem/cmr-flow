import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { env } from '@/lib/env';
import { DAILY_LIMIT, pingAllowed, readLedger, recordCall } from '@/lib/eval/ledger';
import { checkModel, parseCheckArgs } from '@/lib/extraction/bootcheck';
import { ExtractionTransportError } from '@/lib/extraction/client';
import { OpenRouterClient, resolveDataCollection } from '@/lib/extraction/openrouter';
import { parseCompletion } from '@/lib/extraction/parse';

const PING_IMAGE = 'fixtures/cmr-images/pod-clean-100002.jpg';

/**
 * The single model request of `--ping`. This function is the one place a call to OpenRouter is made
 * by this script. It is counted in the local daily ledger (`recordCall`) immediately before the request, and
 * refused (exit 1, no call) when the ledger margin would be passed unless `--force`. The ping is a real
 * request whatever EXTRACTION_MODE says, so it is always counted. It never prints the key or the response content.
 */
async function sendPing(model: string, toolChoice: 'forced' | 'auto', force: boolean): Promise<void> {
  const before = readLedger().count;
  if (!pingAllowed(process.cwd(), new Date(), force)) {
    console.error(`ledger today: ${before} of ${DAILY_LIMIT}. Refusing the ping: it would pass the safety margin of the free daily cap. Use --force to send it anyway.`);
    process.exitCode = 1;
    return;
  }
  const bytes = new Uint8Array(await readFile(PING_IMAGE));
  const client = new OpenRouterClient({
    config: {
      model,
      toolChoice,
      dataCollection: resolveDataCollection(model, env.OPENROUTER_DATA_COLLECTION),
      orderRefPattern: env.DSV_ORDER_REF_REGEX,
      reasoning: env.EXTRACTION_REASONING,
    },
  });
  console.log(`ledger today: ${recordCall()} of ${DAILY_LIMIT} (this ping included)`);
  console.log(`Ping: one request with ${PING_IMAGE} (uses 1 of the 50 free requests per day)`);
  try {
    const res = await client.extract({
      cmrId: 'ping',
      pages: [{ bytes, mime: 'image/jpeg', fileName: 'pod-clean-100002.jpg' }],
      now: new Date(),
    });
    const parsed = parseCompletion(res.raw);
    const fields = parsed.wire ? Object.values(parsed.wire).filter((v) => v !== null && v !== undefined).length : 0;
    console.log(`  status:    HTTP 200`);
    console.log(`  latency:   ${res.latencyMs} ms`);
    console.log(`  provider:  ${res.provider ?? 'unknown'}`);
    console.log(`  model:     ${res.model}`);
    console.log(`  parse:     ${parsed.status}${parsed.repairs.length > 0 ? ` (repairs: ${parsed.repairs.join(', ')})` : ''}`);
    console.log(`  wire fields with a value: ${fields}`);
    if (parsed.status === 'retry') console.warn(`  WARNING: unusable answer (${parsed.reason ?? 'unknown reason'})`);
  } catch (err) {
    if (err instanceof ExtractionTransportError) {
      console.error(`Ping failed: kind=${err.kind} status=${err.status ?? 'none'}${err.retryAfterSeconds !== undefined ? ` retryAfter=${err.retryAfterSeconds}s` : ''}`);
      process.exitCode = 1;
      return;
    }
    throw err;
  }
}

async function main(): Promise<void> {
  const args = parseCheckArgs(process.argv.slice(2));
  const slug = args.model ?? env.EXTRACTION_MODEL;
  const toolChoice = args.toolChoice ?? env.EXTRACTION_TOOL_CHOICE;
  if (!slug) {
    console.error('EXTRACTION_MODEL is not set. Pass --model <slug> or put a dotted OpenRouter vision slug in .env (D-01).');
    process.exit(1);
  }
  const result = await checkModel(slug, toolChoice, {
    dataCollectionSetting: env.OPENROUTER_DATA_COLLECTION,
  });
  console.log(`Model ${slug}, tool choice ${toolChoice}`);
  console.log(`  context length:        ${result.contextLength ?? 'unknown'}`);
  console.log(`  max completion tokens: ${result.maxCompletionTokens ?? 'unknown'}`);
  console.log(`  supports reasoning:    ${result.supportsReasoning ? 'yes (EXTRACTION_REASONING can be set)' : 'no (leave EXTRACTION_REASONING unset)'}`);
  console.log(`  endpoint providers:    ${result.providers.join(', ') || 'none'}`);
  console.table(result.table);
  for (const w of result.warnings) console.warn('WARNING:', w);
  console.log('OK');

  if (args.ping) {
    console.log(`OPENROUTER_API_KEY is ${env.OPENROUTER_API_KEY ? 'set' : 'NOT set'}`);
    if (!env.OPENROUTER_API_KEY) {
      process.exitCode = 1;
      return;
    }
    await sendPing(slug, toolChoice, args.force === true);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
