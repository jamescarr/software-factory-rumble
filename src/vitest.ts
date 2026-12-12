export interface TestCounts {
  passed: number;
  total: number;
}

interface VitestJson {
  testResults?: Array<{ assertionResults?: Array<{ status?: string }> }>;
}

/**
 * Count assertions in `vitest --reporter=json` output. Unreadable text (a missing file, a suite
 * that failed to import and so reported nothing) counts as zero of zero.
 */
export function parseVitestJson(text: string): TestCounts {
  let doc: VitestJson;
  try {
    doc = JSON.parse(text) as VitestJson;
  } catch {
    return { passed: 0, total: 0 };
  }
  let passed = 0;
  let total = 0;
  for (const suite of doc.testResults ?? []) {
    for (const test of suite.assertionResults ?? []) {
      total += 1;
      if (test.status === "passed") passed += 1;
    }
  }
  return { passed, total };
}
