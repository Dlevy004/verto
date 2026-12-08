import { randomUUID } from 'node:crypto';
import { Document, MongoClient, MongoServerError } from 'mongodb';

/** One insert attempt of the demo and what the validator should do with it. */
interface ValidationCase {
  name: string;
  shouldPass: boolean;
  doc: Document;
}

/** Builds a payload document of the given type; the fields are the part that differs per type. */
function payload(type: string, fields: Document): Document {
  return {
    request_id: randomUUID(),
    project_id: 'demo-validation',
    type,
    markdown_raw: 'A request text that is long enough',
    rich_text: { type: 'doc' },
    fields,
    created_at: new Date(),
    is_demo: true,
  };
}

const bugFields = {
  steps_to_reproduce: ['Open the cart'],
  severity: 'MAJOR',
  regression_of_delivered: false,
};

/** The insert attempts: one failure for the required field of each request type, and some that pass. */
const CASES: ValidationCase[] = [
  { name: 'BUG without the environment', shouldPass: false, doc: payload('BUG', bugFields) },
  {
    name: 'BUG with the environment',
    shouldPass: true,
    doc: payload('BUG', { ...bugFields, environment: { browser: 'Safari 17', os: 'macOS Sonoma' } }),
  },
  {
    name: 'BUG with an unknown severity',
    shouldPass: false,
    doc: payload('BUG', { ...bugFields, severity: 'HUGE', environment: { browser: 'a', os: 'b' } }),
  },
  { name: 'FEATURE without acceptance criteria', shouldPass: false, doc: payload('FEATURE', {}) },
  {
    name: 'FEATURE with an empty criteria list',
    shouldPass: false,
    doc: payload('FEATURE', { acceptance_criteria: [] }),
  },
  {
    name: 'FEATURE with acceptance criteria',
    shouldPass: true,
    doc: payload('FEATURE', { acceptance_criteria: ['It works on mobile'] }),
  },
  { name: 'UI_UX without screens', shouldPass: false, doc: payload('UI_UX', {}) },
  {
    name: 'CONTENT without pages',
    shouldPass: false,
    doc: payload('CONTENT', { word_count: 300 }),
  },
  {
    name: 'CONTENT with pages',
    shouldPass: true,
    doc: payload('CONTENT', { pages: ['Home'], word_count: 300 }),
  },
  {
    name: 'TECHNICAL without the change kind',
    shouldPass: false,
    doc: payload('TECHNICAL', { component: 'AuthService' }),
  },
  {
    name: 'TECHNICAL with an unknown change kind',
    shouldPass: false,
    doc: payload('TECHNICAL', { component: 'AuthService', change_kind: 'MAGIC' }),
  },
  {
    name: 'TECHNICAL with all required fields',
    shouldPass: true,
    doc: payload('TECHNICAL', { component: 'AuthService', change_kind: 'UPGRADE' }),
  },
  { name: 'An unknown request type', shouldPass: false, doc: payload('PURCHASE', {}) },
];

/** Tries every insert and shows whether MongoDB accepted it. Exits with an error if a result is not as expected. */
async function main(): Promise<void> {
  const client = new MongoClient(process.env.MONGO_URL as string);
  await client.connect();
  const collection = client.db('verto').collection('request_payloads');
  const inserted: string[] = [];
  let unexpected = 0;

  try {
    const [info] = await client.db('verto').listCollections({ name: 'request_payloads' }).toArray();
    const options = (info as unknown as { options: { validationAction: string; validationLevel: string } })
      .options;
    console.log(
      `Validator of request_payloads: validationAction=${options.validationAction}, validationLevel=${options.validationLevel}\n`,
    );

    const results = [];
    let firstError: MongoServerError | null = null;
    for (const testCase of CASES) {
      let outcome: string;
      let passed: boolean;
      try {
        await collection.insertOne(testCase.doc);
        inserted.push(testCase.doc.request_id as string);
        outcome = 'accepted';
        passed = true;
      } catch (error) {
        const e = error as MongoServerError;
        outcome = `rejected (code ${e.code}: ${e.message})`;
        passed = false;
        firstError ??= e;
      }
      const asExpected = passed === testCase.shouldPass;
      if (!asExpected) unexpected++;
      results.push({
        case: testCase.name,
        expected: testCase.shouldPass ? 'accepted' : 'rejected',
        outcome,
        'as expected': asExpected ? 'yes' : 'NO',
      });
    }
    console.table(results);

    if (firstError) {
      console.log('Validation details of the first rejected insert:');
      console.log(JSON.stringify(firstError.errInfo, null, 2).slice(0, 800), '\n');
    }

    // The two example queries of the course specification
    const manyCriteria = await collection.countDocuments({
      type: 'FEATURE',
      $expr: { $gte: [{ $size: '$fields.acceptance_criteria' }, 3] },
    });
    const allFeatures = await collection.countDocuments({ type: 'FEATURE' });
    const criticalAll = await collection.countDocuments({
      type: 'BUG',
      'fields.severity': 'CRITICAL',
    });
    const criticalMac = await collection
      .find({ type: 'BUG', 'fields.severity': 'CRITICAL', 'fields.environment.os': /macOS/ })
      .project({ _id: 0, request_id: 1, 'fields.environment.os': 1 })
      .toArray();

    console.log(`Features with at least 3 acceptance criteria: ${manyCriteria} of ${allFeatures}`);
    console.log(`Critical bugs: ${criticalAll}, of them on macOS: ${criticalMac.length}`);
    if (criticalMac.length > 0) console.table(criticalMac.slice(0, 5));
  } finally {
    // the accepted demo documents are removed again
    await collection.deleteMany({ request_id: { $in: inserted } });
    await client.close();
  }

  if (unexpected > 0) {
    console.error(`\n${unexpected} insert(s) did not behave as expected.`);
    process.exit(1);
  }
  console.log('\nAll inserts behaved as expected. Demo documents removed.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});