import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { handleVault,validPdfPages } from "../src/vault.js";
import { askVault } from "../src/vault-ai.js";
import { consumeVaultJobs, enqueueVault, recoverVaultJobs } from "../src/vault-jobs.js";
import worker from "../src/worker.js";

const id = "01000000-0000-4000-8000-000000000001";
const setup = (t, status = "pending") => {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL("../migrations/0004_family_document_vault.sql", import.meta.url), "utf8"));
  sql.prepare(`INSERT INTO vault_documents(id,title,r2_key,file_type,file_size,uploaded_by,status)
    VALUES(?, 'Note.txt','vault/file','text/plain',10,'test@example.com',?)`).run(id,status);
  sql.exec(readFileSync(new URL("../migrations/vault/0005_processing_jobs.sql", import.meta.url), "utf8"));
  sql.exec(readFileSync(new URL("../migrations/vault/0008_selected_category.sql", import.meta.url), "utf8"));
  if (!t.name.startsWith("category migration")) {
    sql.exec(readFileSync(new URL("../migrations/vault/0009_book_and_health_categories.sql", import.meta.url), "utf8"));
    sql.exec("ALTER TABLE vault_documents ADD COLUMN ai_processing_enabled INTEGER NOT NULL DEFAULT 1 CHECK(ai_processing_enabled IN (0,1))");
    sql.exec(readFileSync(new URL("../migrations/vault/0015_pdf_ocr.sql",import.meta.url),"utf8"));
  }
  const prepare = query => ({
    bind: (...args) => {
      const stmt = sql.prepare(query);
      return {
        first: async () => stmt.get(...args),
        all: async () => ({results:stmt.all(...args)}),
        run: async () => ({meta:stmt.run(...args)}),
      };
    },
  });
  const queued = [], vectors = new Map();
  const env = {
    DB: {
      prepare: query => ({ ...prepare(query), run: () => prepare(query).bind().run() }),
      async batch(statements) { for (const statement of statements) await statement.run(); },
    },
    VAULT_FILES: { get: async () => ({ text: async () => "A family test note." }) },
    VAULT_QUEUE: {
      send: async body => queued.push(body),
      sendBatch: async batch => queued.push(...batch.map(message => message.body)),
    },
    VAULT_INDEX: {
      upsert: async batch => batch.forEach(vector => vectors.set(vector.id, vector)),
      deleteByIds: async ids => ids.forEach(key => vectors.delete(key)),
    },
    AI: {
      run: async (_model, input) => input.text
        ? { data: input.text.map(() => Array(1024).fill(0.5)) }
        : { response: '{"title":"Test","summary":"A summary"}' },
    },
  };
  const consume = () => consumeVaultJobs({messages:[{
    body:{id},
    ack() {},
    retry() { assert.fail("Unexpected queue retry"); },
  }]},env);
  const doc = () => sql.prepare("SELECT * FROM vault_documents WHERE id=?").get(id);
  return {env,sql,queued,vectors,consume,doc};
};

function pdfWithTrailingPage(content){
  const stream=text=>"<< /Length "+text.length+" >>\nstream\n"+text+"\nendstream";
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] /MediaBox [0 0 612 792] >>",
    "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Page /Parent 2 0 R /Contents 7 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream("BT /F1 12 Tf 50 700 Td (Test insurance policy with native text) Tj ET"),
    stream(content)
  ];
  let data="%PDF-1.4\n",xref="xref\n0 8\n0000000000 65535 f \n";
  objects.forEach((obj,i)=>{
    xref+=String(data.length).padStart(10,"0")+" 00000 n \n";
    data+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";
  });
  return new Blob([data,xref,"trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n"+data.length+"\n%%EOF"]);
}
test("native PDF processing skips a blank final page but never discards visible content",async t=>{
  for(const [content,status] of [["q Q","ready"],["q 10 10 100 100 re f Q","failed"]]){
    const {sql,env,consume,doc}=setup(t);
    sql.exec("UPDATE vault_documents SET file_type='application/pdf'");
    env.VAULT_FILES.get=async()=>pdfWithTrailingPage(content);
    await consume();
    assert.equal(doc().status,status);
    if(status==="failed")assert.match(doc().processing_error,/Run OCR/);
    else assert.equal(sql.prepare("SELECT page_number FROM vault_chunks").get().page_number,1);
  }
});

test("PDF OCR validates page text and preserves page numbers through queue processing",async t=>{
  for(const invalid of [null,[],[" "],["ok",{}],["a".repeat(120001)]])assert.equal(validPdfPages(invalid),false);
  const pages=["Native policy details","","OCR premium 2174 SEK"];
  assert.ok(validPdfPages(pages));
  const {sql,consume,doc}=setup(t);
  sql.prepare("UPDATE vault_documents SET file_type='application/pdf',pdf_ocr_pages=?").run(JSON.stringify(pages));
  await consume();
  assert.equal(doc().status,"ready");
  assert.deepEqual(sql.prepare("SELECT page_number,chunk_text FROM vault_chunks ORDER BY chunk_index").all().map(r=>[r.page_number,r.chunk_text]),[[1,pages[0]],[3,pages[2]]]);
});

test("recovery requeues a legacy stalled note and duplicate deliveries index it once", async t => {
  const {env,sql,queued,vectors,consume,doc} = setup(t,"processing");
  sql.exec("UPDATE vault_documents SET category='Car',category_selected=1");
  await recoverVaultJobs(env);
  assert.deepEqual(queued,[{id}]);
  await Promise.all([consume(),consume()]);
  assert.equal(doc().status,"ready");
  assert.equal(doc().title,"Test");
  assert.equal(doc().category,"Car");
  assert.equal(doc().processing_attempts,1);
  assert.equal(vectors.size,1);
  assert.equal(sql.prepare("SELECT count(*) AS total FROM vault_chunks").get().total,1);
});

test("transient indexing errors back off, then safely replace partially saved chunks", async t => {
  const {env,sql,vectors,consume,doc} = setup(t);
  const upsert = env.VAULT_INDEX.upsert;
  env.VAULT_INDEX.upsert = async () => { throw new Error("private provider response"); };
  await consume();
  assert.equal(doc().status,"pending");
  assert.match(doc().processing_error,/search index/);
  assert.ok(doc().processing_due_at > Date.now());
  await consume();
  assert.equal(doc().processing_attempts,1);
  sql.exec("UPDATE vault_documents SET processing_due_at=0");
  env.VAULT_INDEX.upsert = upsert;
  await consume();
  assert.equal(doc().status,"ready");
  assert.equal(doc().processing_error,null);
  assert.equal(doc().processing_attempts,2);
  assert.equal(vectors.size,1);
});

test("recovery preserves active claims and fails expired claims at the attempt limit", async t => {
  const {env,sql,queued,doc} = setup(t,"processing");
  sql.prepare("UPDATE vault_documents SET processing_attempts=3,processing_due_at=?").run(Date.now()+60_000);
  await recoverVaultJobs(env);
  assert.equal(doc().status,"processing");
  sql.exec("UPDATE vault_documents SET processing_due_at=0");
  await recoverVaultJobs(env);
  assert.equal(doc().status,"failed");
  assert.match(doc().processing_error,/stopped/);
  assert.deepEqual(queued,[]);
});

test("failed queue sends stay recoverable and a missing original fails immediately", async t => {
  const {env,queued,consume,doc} = setup(t);
  env.VAULT_QUEUE.send = async () => { throw new Error(); };
  await enqueueVault(env,id);
  assert.match(doc().processing_error,/Queue unavailable/);
  await recoverVaultJobs(env);
  assert.deepEqual(queued,[{id}]);
  env.VAULT_FILES.get = async () => null;
  await consume();
  assert.equal(doc().status,"failed");
  assert.equal(doc().processing_attempts,1);
  assert.match(doc().processing_error,/original file is missing/);
});

test("Vault API and development Worker deny requests without verified Access JWTs", async () => {
  const env = {
    VAULT_DEVELOPMENT:"true",
    VAULT_ACCESS_ISSUER:"https://test.cloudflareaccess.com",
    VAULT_ACCESS_AUDIENCE:"private-audience",
    VAULT_ALLOWED_EMAILS:"test@example.com",
  };
  const request = new Request("https://example.com/api/vault/retry/"+id,{
    method:"POST",
    headers:{"Origin":"https://example.com","Cf-Access-Authenticated-User-Email":"test@example.com"},
  });
  assert.equal((await handleVault(request,env)).status,403);
  assert.equal((await worker.fetch(request,env)).status,403);
});

test("the development migration preserves existing tasks and enables dated task creation", async t => {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  sql.exec(`
    CREATE TABLE tasks (id TEXT PRIMARY KEY, text TEXT, done INTEGER, created_at INTEGER, completed_at INTEGER);
    INSERT INTO tasks VALUES ('existing', 'Existing task', 0, 0, NULL);
  `);
  sql.exec(readFileSync(new URL("../migrations/vault/0006_task_due_dates.sql", import.meta.url), "utf8"));
  const env = {
    DB: {
      prepare(query) {
        const stmt = sql.prepare(query);
        return {
          bind: (...args) => ({run: async () => stmt.run(...args)}),
          all: async () => ({results:stmt.all()}),
        };
      },
    },
  };
  const url = "https://example.com/api/tasks";
  const created = await worker.fetch(new Request(url, {
    method: "POST",
    headers: {"Content-Type":"application/json"},
    body: JSON.stringify({text:"Read the meter",dueDate:"2026-12-09"}),
  }),env);
  assert.equal(created.status,201);
  const task = await created.json();
  assert.equal(task.dueDate,"2026-12-09");
  const tasks = await (await worker.fetch(new Request(url),env)).json();
  assert.equal(tasks.find(entry => entry.id === task.id).dueDate,task.dueDate);
  assert.equal(tasks.find(entry => entry.id === "existing").dueDate,null);
});

test("Vault answers prioritize an employer mention and include adjacent dates", async t => {
  const {env,sql}=setup(t,"ready");
  const unrelated="01000000-0000-4000-8000-000000000002";
  sql.prepare(`INSERT INTO vault_documents(id,title,r2_key,file_type,file_size,uploaded_by,status)
    VALUES(?, 'Another document','vault/other','text/plain',10,'test@example.com','ready')`).run(unrelated);
  const chunk=sql.prepare("INSERT INTO vault_chunks(chunk_id,document_id,chunk_text,chunk_index) VALUES (?,?,?,?)");
  chunk.run(id+":0",id,"January 2011 to December 2013",0);
  chunk.run(id+":1",id,"CSC\nSolutions engineer",1);
  chunk.run(unrelated+":0",unrelated,"A different employer from 2005 to 2008",0);
  env.VAULT_INDEX.query=async()=>({matches:[{id:unrelated+":0",score:0.99}]});
  const ai=env.AI.run;
  env.AI.run=async (model,input)=>{
    if(input.text)return ai(model,input);
    const {excerpts}=JSON.parse(input.messages[1].content);
    assert.ok(excerpts.some(row=>row.chunk_text.includes("CSC")));
    assert.ok(excerpts.some(row=>row.chunk_text.includes("January 2011")));
    assert.ok(excerpts.every(row=>row.document===id));
    return {response:"January 2011 to December 2013 [2]."};
  };
  assert.match((await askVault(env,"When did I work at CSC?")).answer,/January 2011/);
  assert.match((await askVault(env,"When did I work at csc?",id)).answer,/December 2013/);
});

test("authenticated development task links persist, deduplicate, and reject cross-origin updates", async t => {
  const {sql}=setup(t,"ready");
  sql.exec("CREATE TABLE tasks(id TEXT PRIMARY KEY,text TEXT,done INTEGER,created_at INTEGER,completed_at INTEGER,due_date TEXT)");
  sql.exec(readFileSync(new URL("../migrations/vault/0007_task_vault_sources.sql", import.meta.url), "utf8"));
  const {publicKey,privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
  const issuer="https://test.cloudflareaccess.com", audience="test-vault";
  const email="test@example.com", origin="https://example.com";
  const key={...publicKey.export({format:"jwk"}),kid:"vault-test"};
  const base64=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned=base64({alg:"RS256",kid:key.kid})+"."+base64({
    iss:issuer,aud:[audience],email,exp:Math.floor(Date.now()/1000)+300,
  });
  const token=unsigned+"."+sign("RSA-SHA256",Buffer.from(unsigned),privateKey).toString("base64url");
  t.mock.method(globalThis,"fetch",async()=>Response.json({keys:[key]}));
  const env={
    VAULT_DEVELOPMENT:"true",VAULT_ACCESS_ISSUER:issuer,VAULT_ACCESS_AUDIENCE:audience,VAULT_ALLOWED_EMAILS:email,
    VAULT_FILES:{},
    DB:{
      prepare(query){
        const stmt=sql.prepare(query);
        const bind=(...args)=>({
          run:async()=>stmt.run(...args),
          first:async()=>stmt.get(...args),
          all:async()=>({results:stmt.all(...args)}),
        });
        return {...bind(),bind};
      },
    },
  };
  const request=(path,method="GET",body,requestOrigin=origin)=>worker.fetch(new Request(origin+"/api/tasks"+path,{
    method,body:JSON.stringify(body),
    headers:{"Content-Type":"application/json","Origin":requestOrigin,"Cf-Access-Jwt-Assertion":token},
  }),env);
  const created=await request("","POST",{text:"Follow up",vaultDocumentIds:[id,id]});
  assert.equal(created.status,201);
  const task=await created.json();
  assert.deepEqual(task.vaultDocumentIds,[id]);
  const existing=await (await request("","POST",{text:"Existing task"})).json();
  const target="/"+existing.id;
  assert.equal((await request(target,"PUT",{addVaultDocumentId:id},"https://other.example.com")).status,403);
  for(let i=0;i<2;i++){
    const updated=await request(target,"PUT",{addVaultDocumentId:id});
    assert.equal(updated.status,200);
    assert.deepEqual((await updated.json()).vaultDocumentIds,[id]);
  }
  const tasks=await (await request("")).json();
  assert.deepEqual(tasks.find(item=>item.id===existing.id).vaultDocumentIds,[id]);

  sql.prepare("INSERT INTO vault_chunks(chunk_id,document_id,chunk_text,chunk_index) VALUES (?,?,?,0)")
    .run(id+":0",id,"Parkster parking invoice for a test vehicle.");
  const searchUrl=origin+"/api/vault/documents?text=parkster";
  assert.equal((await worker.fetch(new Request(searchUrl),env)).status,403);
  const search=()=>worker.fetch(new Request(searchUrl,{headers:{"Cf-Access-Jwt-Assertion":token}}),env);
  const matches=(await (await search()).json()).documents;
  assert.deepEqual(matches.map(document=>document.id),[id]);
  assert.match(matches[0].text_match,/Parkster/);
  const preview=()=>worker.fetch(new Request(origin+"/api/vault/text/"+id+"?preview=1",{headers:{"Cf-Access-Jwt-Assertion":token}}),env);
  assert.deepEqual(await (await preview()).json(),{excerpt:"Parkster parking invoice for a test vehicle."});
  sql.prepare("UPDATE vault_chunks SET chunk_text=? WHERE document_id=?").run("Parkster".repeat(100),id);
  assert.deepEqual(await (await preview()).json(),{excerpt:"Parkster".repeat(75)});
  sql.exec("UPDATE vault_documents SET status='failed'");
  assert.equal((await preview()).status,404);
  assert.deepEqual((await (await search()).json()).documents,[]);

  const production={...env,VAULT_DEVELOPMENT:undefined,VAULT_ALLOWED_EMAILS:undefined};
  const signedRequest=path=>new Request(origin+path,{headers:{"Cf-Access-Jwt-Assertion":token}});
  assert.equal((await worker.fetch(signedRequest("/api/vault/documents"),production)).status,503);
  production.VAULT_ALLOWED_EMAILS=email+",another@example.com";
  assert.equal((await worker.fetch(signedRequest("/api/vault/documents"),production)).status,503);
  production.VAULT_ALLOWED_EMAILS="another@example.com";
  assert.equal((await worker.fetch(signedRequest("/api/vault/documents"),production)).status,403);
  production.VAULT_ALLOWED_EMAILS=email;
  assert.equal((await worker.fetch(signedRequest("/api/vault/documents"),production)).status,200);
  const privateTasks=await (await worker.fetch(new Request(origin+"/api/tasks"),production)).json();
  assert.ok(privateTasks.every(item=>!Object.hasOwn(item,"vaultDocumentIds")));
  const authorizedTasks=await (await worker.fetch(signedRequest("/api/tasks"),production)).json();
  assert.deepEqual(authorizedTasks.find(item=>item.id===existing.id).vaultDocumentIds,[id]);
  await t.test("Vault count and storage cover the full inventory without calling AI",async()=>{
    sql.exec(`
      WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<202)
      INSERT INTO vault_documents(id,title,r2_key,file_type,file_size,uploaded_by,status)
      SELECT 'inventory-'||i,'Document','inventory/'||i,'text/plain',1,'test@example.com',
        CASE i WHEN 1 THEN 'deleting' WHEN 2 THEN 'processing' WHEN 3 THEN 'pending' ELSE 'ready' END
      FROM n
    `);
    const ask=(question,engine="advanced",accessToken=token,requestOrigin=origin)=>worker.fetch(
      new Request(origin+"/api/vault/ask",{
        method:"POST",body:JSON.stringify({question,engine}),
        headers:{"Content-Type":"application/json","Origin":requestOrigin,"Cf-Access-Jwt-Assertion":accessToken},
      }),env);
    assert.equal((await ask("How many documents are in the Vault?","advanced","")).status,403);
    assert.equal((await ask("How many documents are in the Vault?","deep",token,"https://other.example.com")).status,403);
    const total=await ask("How many documents are in the Vault?");
    assert.equal(total.status,200);
    assert.deepEqual(await total.json(),{answer:"There are 202 documents in the Vault.",engine:"database",sources:[]});
    assert.equal((await ask("How many parking invoices are in the Vault?")).status,503);
    const listUrl = origin + "/api/vault/documents";
    assert.equal((await worker.fetch(new Request(listUrl),env)).status,403);
    const inventory = async () => (await worker.fetch(signedRequest("/api/vault/documents"),env)).json();
    const listed = await inventory();
    assert.equal(listed.documents.length,200);
    assert.deepEqual(listed.storage,{files:202,bytes:211});
    sql.exec("UPDATE vault_documents SET status='deleting'");
    const empty=await ask("How many documents in the vault?");
    assert.equal((await empty.json()).answer,"There are 0 documents in the Vault.");
    assert.deepEqual((await inventory()).storage,{files:0,bytes:0});
  });
  await t.test("book inventory is complete and counts files once across AI settings",async()=>{
    const insert = sql.prepare(`
      INSERT INTO vault_documents(id,title,category,r2_key,file_type,file_size,uploaded_by,status)
      VALUES (?,?,?,?,'image/png',1,'test@example.com',?)
    `);
    const chunks = sql.prepare("INSERT INTO vault_chunks(chunk_id,document_id,chunk_text,chunk_index) VALUES (?,?,?,?)");
    for(let n=1;n<=9;n++){
      const book = "book-"+n;
      insert.run(book,"Title "+n,"Books",book,n===9?"pending":"ready");
      chunks.run(book+":0",book,"Excerpt mentioning Title "+n,0);
      chunks.run(book+":1",book,"Another excerpt about Title "+n,1);
    }
    insert.run("other","Title outside Books","Other","other","ready");
    insert.run("removed-book","Deleting book","Books","removed-book","deleting");
    const ask = (question,engine,documentId=null) => worker.fetch(new Request(origin+"/api/vault/ask",{
      method:"POST",body:JSON.stringify({question,engine,documentId}),
      headers:{"Content-Type":"application/json","Origin":origin,"Cf-Access-Jwt-Assertion":token},
    }),env);
    for(const engine of ["standard","advanced","deep"]){
      const count = await ask("How many books are listed?",engine);
      assert.equal(count.status,200);
      assert.deepEqual(await count.json(),{
        answer:"There are 9 files in the Vault’s Books category.",engine:"database",sources:[],
      });
      const response = await ask("Provide a list of my books",engine);
      assert.equal(response.status,200);
      const list = await response.json();
      assert.equal(list.engine,"database");
      assert.deepEqual(list.sources.map(source=>source.id),Array.from({length:9},(_,n)=>"book-"+(n+1)));
      assert.equal(list.answer.split("\n").filter(line=>line.startsWith("- ")).length,9);
      assert.equal(list.sources[0].url,"/api/vault/files/book-1");
    }
    assert.equal((await ask("Which books are about finance?","advanced")).status,503);
    assert.equal((await ask("How many books are listed?","standard",id)).status,503);
    sql.exec("UPDATE vault_documents SET status='deleting' WHERE category='Books'");
    assert.deepEqual(await (await ask("What books do I have?","standard")).json(),{
      answer:"There are no files in the Vault’s Books category.",engine:"database",sources:[],
    });
  });
});

test("category migration preserves document records, search chunks, and cascading cleanup", t => {
  const {sql,doc} = setup(t, "ready");
  sql.exec("PRAGMA foreign_keys=ON");
  sql.exec("UPDATE vault_documents SET category='Car', category_selected=1, processing_attempts=2");
  sql.prepare("INSERT INTO vault_chunks VALUES (?,?,?,?,?)").run(id+":0",id,"Existing searchable text",0,7);
  const original = doc();
  sql.exec(readFileSync(new URL("../migrations/vault/0009_book_and_health_categories.sql", import.meta.url), "utf8"));
  assert.deepEqual(doc(),original);
  assert.equal(sql.prepare("SELECT page_number FROM vault_chunks").get().page_number,7);
  assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
  const category = sql.prepare("UPDATE vault_documents SET category=? WHERE id=?");
  for (const name of ["Books","Health & Medical"]) {
    category.run(name,id);
    assert.equal(doc().category,name);
  }
  assert.throws(() => category.run("Invalid",id),/CHECK constraint failed/);
  sql.prepare("DELETE FROM vault_documents WHERE id=?").run(id);
  assert.equal(sql.prepare("SELECT COUNT(*) AS count FROM vault_chunks").get().count,0);
});

test("Computers & Tech migration retains document data and links and supports AI categorization", async t => {
  const {sql,env,doc,consume}=setup(t);
  const migrate=name=>sql.exec(readFileSync(new URL("../migrations/vault/"+name+".sql",import.meta.url),"utf8"));
  sql.exec("PRAGMA foreign_keys=ON");
  migrate("0011_financial_renewals");
  migrate("0012_renewal_documents");
  migrate("0014_vehicle_identity");
  migrate("0017_household_assets");
  sql.exec(`
    INSERT INTO renewals(id,owner_email,name,renewal_date,created_at,updated_at)
    VALUES('renewal','test@example.com','Warranty','2027-01-01',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
    INSERT INTO household_assets(id,owner_email,kind,name)
    VALUES('computer','test@example.com','Appliance','Desktop PC');
    UPDATE vault_documents SET category='Health & Medical', processing_attempts=1,
      ai_processing_enabled=0, pdf_ocr_pages='["Page text"]';
  `);
  sql.prepare("INSERT INTO vault_chunks VALUES (?,?,?,?,?)").run(id+":0",id,"Saved page text",0,3);
  sql.prepare("INSERT INTO renewal_documents VALUES (?,?,?)").run("renewal",id,"2026-01-01");
  sql.prepare("INSERT INTO asset_documents VALUES (?,?)").run("computer",id);

  const linkedTables=["vault_chunks","renewal_documents","asset_documents"];
  const readRows=table=>sql.prepare("SELECT * FROM "+table).all();
  const original=doc();
  const originalLinks=linkedTables.map(readRows);
  migrate("0018_computers_and_tech_category");
  assert.deepEqual(doc(),original);
  assert.deepEqual(linkedTables.map(readRows),originalLinks);
  assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
  assert.throws(()=>sql.exec("UPDATE vault_documents SET category='Invalid'"),/CHECK constraint failed/);

  sql.exec("UPDATE vault_documents SET ai_processing_enabled=1");
  const run=env.AI.run;
  env.AI.run=(model,input)=>{
    if(input.text)return run(model,input);
    assert.match(input.messages[0].content,/Computers & Tech/);
    return {response:'{"title":"PC specifications","category":"Computers & Tech"}'};
  };
  await consume();
  assert.equal(doc().status,"ready");
  assert.equal(doc().category,"Computers & Tech");
  sql.prepare("DELETE FROM vault_documents WHERE id=?").run(id);
  assert.deepEqual(linkedTables.map(readRows),[[],[],[]]);
});

test("Vault indexes a book screenshot and assigns the Books category", async t => {
  const {env,sql,vectors,consume,doc} = setup(t);
  sql.exec("UPDATE vault_documents SET file_type='image/png', original_filename='screenshot.png'");
  env.VAULT_FILES.get = async () => ({arrayBuffer:async () => new Uint8Array([1,2,3]).buffer});
  env.AI.toMarkdown = async ([file]) => {
    assert.equal(file.name,"screenshot.png");
    assert.equal(file.blob.type,"image/png");
    return [{data:"The Summer Book by Tove Jansson",format:"markdown"}];
  };
  const run = env.AI.run;
  env.AI.run = async (model,input) => {
    if (input.text) return run(model,input);
    assert.match(input.messages[0].content,/Books, Health & Medical/);
    assert.match(input.messages[1].content,/The Summer Book by Tove Jansson/);
    return {response:'{"title":"The Summer Book","category":"Books"}'};
  };
  await consume();
  assert.equal(doc().status,"ready");
  assert.equal(doc().category,"Books");
  assert.equal(doc().title,"The Summer Book");
  assert.equal(sql.prepare("SELECT chunk_text FROM vault_chunks").get().chunk_text,"The Summer Book by Tove Jansson");
  assert.equal(vectors.size,1);
  env.VAULT_INDEX.query = async () => ({matches:[]});
  env.AI.run = async (model,input) => {
    if (input.text) return run(model,input);
    assert.match(input.messages[1].content,/The Summer Book by Tove Jansson/);
    return {response:"The Summer Book is by Tove Jansson [1]."};
  };
  const result = await askVault(env,"Who wrote The Summer Book?");
  assert.match(result.answer,/Tove Jansson/);
  assert.equal(result.sources[0].id,id);
});
