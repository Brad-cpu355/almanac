const headings = {
  sourceId: ["sourceid", "transaction id", "transaktions-id", "transaktionsid"],
  bookedOn: ["bookedon", "booking date", "date", "bokföringsdag", "bokföringsdatum", "bokfdag", "bokdag", "datum"],
  description: ["description", "text", "beskrivning", "transaktionstext"],
  amount: ["amount", "amount (sek)", "amount sek", "belopp", "belopp (sek)", "belopp sek"],
  amountOre: ["amountore"],
};

function parseRows(text, delimiter) {
  const pattern = new RegExp('(?:"((?:[^"]|"")*)"|([^"' + delimiter + '\\r\\n]*))(' +
    delimiter + '|\\r\\n|\\n|\\r|$)', "y");
  const rows = [];
  let row = [];
  while (pattern.lastIndex < text.length) {
    const field = pattern.exec(text);
    if (!field) throw new Error("The CSV contains an invalid quoted field.");
    row.push((field[1]?.replaceAll('""', '"') ?? field[2]).trim());
    if (field[3] !== delimiter) {
      rows.push(row);
      row = [];
    } else if (pattern.lastIndex === text.length) {
      rows.push([...row, ""]);
    }
  }
  return rows;
}

function columnsFor(row) {
  const header = row.map(value => value.toLowerCase());
  return Object.fromEntries(Object.entries(headings).map(([field, aliases]) =>
    [field, header.findIndex(name => aliases.includes(name))]));
}

function readOre(value, inOre) {
  const compact = value.replace(/[\s\u00a0]/g, "").replace("−", "-");
  if (inOre) {
    if (!/^[+-]?\d+$/.test(compact)) throw new Error("AmountOre must contain whole öre.");
    return Number(compact);
  }
  const normalized = /^[-+]?\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(compact) ? compact.replaceAll(".", "") :
    /^[-+]?\d{1,3}(?:,\d{3})+\.\d{1,2}$/.test(compact) ? compact.replaceAll(",", "") : compact;
  if (!/^[+-]?\d+(?:[,.]\d{1,2})?$/.test(normalized)) throw new Error("Use a signed SEK amount with at most two decimals.");
  return Math.round(Number(normalized.replace(",", ".")) * 100);
}

export async function parseAllowanceCsv(text) {
  const source = text.replace(/^\uFEFF/, "").replace(/^sep=[;,\t]\r?\n/i, "");
  for (const delimiter of [";", ",", "\t"]) {
    let rows;
    try {
      rows = parseRows(source, delimiter);
    } catch {
      continue;
    }
    const headerIndex = rows.findIndex(row => {
      const fields = columnsFor(row);
      return fields.bookedOn >= 0 && fields.description >= 0 && (fields.amount >= 0 || fields.amountOre >= 0);
    });
    if (headerIndex < 0) continue;
    const records = rows.slice(headerIndex + 1).filter(row => row.some(Boolean));
    if (!records.length || records.length > 500) throw new Error("Import between 1 and 500 transactions per file.");
    const columns = columnsFor(rows[headerIndex]);
    const inOre = columns.amountOre >= 0;
    const occurrences = new Map();
    return Promise.all(records.map(async (row, index) => {
      try {
        if (row.length !== rows[headerIndex].length) throw new Error("Column count does not match the header.");
        const bookedOn = row[columns.bookedOn];
        const description = row[columns.description];
        if (!/^\d{4}-\d{2}-\d{2}$/.test(bookedOn) || !description) {
          throw new Error("Use a booking date in YYYY-MM-DD format and a description.");
        }
        const amountOre = readOre(row[inOre ? columns.amountOre : columns.amount], inOre);
        let sourceId = row[columns.sourceId];
        if (!sourceId) {
          const key = JSON.stringify([bookedOn, description, amountOre]);
          const occurrence = (occurrences.get(key) ?? 0) + 1;
          occurrences.set(key, occurrence);
          const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
          sourceId = "csv:" + Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("") + ":" + occurrence;
        }
        return { sourceId, bookedOn, description, amountOre };
      } catch (error) {
        throw new Error("CSV record " + (index + 1) + " · " + error.message);
      }
    }));
  }
  throw new Error("CSV needs booking date, description and amount columns. See the transaction file format below.");
}
