import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAllowanceCsv } from "../public/allowance-csv.js";

test("Swedish CSV supports decimal commas, escaped fields and repeat imports", async () => {
  const csv = '\uFEFFsep=;\r\nBokföringsdatum;Beskrivning;Belopp\r\n' +
    '2026-12-01;"Market; ""City""";-1 234,56\r\n'.repeat(2);
  const transactions = await parseAllowanceCsv(csv);
  assert.equal(transactions[0].description, 'Market; "City"');
  assert.equal(transactions[0].amountOre, -123456);
  assert.notEqual(transactions[0].sourceId, transactions[1].sourceId);
  assert.deepEqual(await parseAllowanceCsv(csv), transactions);
});

test("comma-separated CSV preserves explicit IDs and uses integer öre when labeled", async () => {
  const csv = 'sourceId,bookedOn,description,amountOre\n' +
    'bank-1,2026-12-02,"Books, comics",-501\n';
  assert.deepEqual(await parseAllowanceCsv(csv), [
    { sourceId: "bank-1", bookedOn: "2026-12-02", description: "Books, comics", amountOre: -501 },
  ]);
  await assert.rejects(parseAllowanceCsv(csv.replace("-501", "-50.1")), /whole öre/);
});
