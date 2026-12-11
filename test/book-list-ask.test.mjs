import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/worker.js";

async function setup(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  const env = {
    DB: {
      prepare(query) {
        const statement = () => sql.prepare(query);
        const bind = (...args) => ({
          run: async () => ({meta:{changes:Number(statement().run(...args).changes)}}),
          first: async () => statement().get(...args),
          all: async () => ({results:statement().all(...args)}),
        });
        return {...bind(),bind};
      },
      batch: statements => Promise.all(statements.map(statement => statement.run())),
    },
    get AI_BUDGET() { assert.fail("Book List queries must not touch the Vault budget"); },
  };
  const origin = "https://almanac.example";
  const request = (path, body, token, requestOrigin = origin) => worker.fetch(
    new Request(origin + "/api/lists" + path, {
      method: body === undefined ? "GET" : "POST",
      body: JSON.stringify(body),
      headers: {"Origin":requestOrigin,"Content-Type":"application/json","X-List-Unlock":token || ""},
    }), env);
  assert.equal((await request("")).status, 200);
  sql.exec(`
    INSERT INTO checklists(id,name) VALUES ('books','Book List'),('private-other','Other list');
    INSERT INTO checklist_items(id,list_id,label,checked) VALUES
      ('b1','books','The Summer Book',0),('b2','books','The Hobbit',1),
      ('s1','shopping','Shopping secret',0),('o1','private-other','Other list secret',0);
  `);
  const inputs = [];
  env.AI = {run: async (model, input) => {
    inputs.push({model,input});
    return {response:"The Hobbit is checked."};
  }};
  return {sql,request,env,inputs};
}

test("Ask the Book List reads only its entries and never changes the list", async t => {
  const {request,sql,inputs} = await setup(t);
  const items = () => sql.prepare("SELECT * FROM checklist_items ORDER BY id").all();
  const before = items();
  const question = {question:"Which books are checked?",items:[{label:"Forged book"}]};
  const response = await request("/books/ask",question);
  assert.equal(response.status,200);
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  assert.deepEqual(await response.json(),{answer:"The Hobbit is checked."});
  assert.equal(inputs[0].model,"@cf/meta/llama-3.1-8b-instruct-fast");
  assert.deepEqual(JSON.parse(inputs[0].input.messages[1].content),{
    question:question.question,
    books:[{label:"The Summer Book",checked:false},{label:"The Hobbit",checked:true}],
    total:2,checked:1,unchecked:1,
  });
  assert.deepEqual(items(),before);
  for (const id of ["shopping","private-other","missing"])
    assert.equal((await request("/"+id+"/ask",question)).status,403);
  assert.equal((await request("/books/ask",question,null,"https://other.example")).status,403);
  assert.equal((await request("/books/ask",{question:" "})).status,400);
  sql.exec("INSERT INTO checklists(id,name) VALUES ('duplicates','Book List')");
  assert.equal((await request("/books/ask",question)).status,403);
  assert.equal(inputs.length,1);
});

test("Book List AI requires the current unlock and drops answers after relocking", async t => {
  const {sql,request,env,inputs} = await setup(t);
  const password = "test-passphrase";
  for (const id of ["books","private-other"])
    assert.equal((await request("/"+id+"/lock",{password})).status,200);
  const {token:otherToken} = await (await request("/private-other/unlock",{password})).json();
  const question = {question:"Which books are checked?"};
  for (const token of ["",otherToken,"books.9999999999999."+ "A".repeat(43)])
    assert.equal((await request("/books/ask",question,token)).status,403);
  assert.equal(inputs.length,0);
  const {token} = await (await request("/books/unlock",{password})).json();
  assert.equal((await request("/books/ask",question,token)).status,200);
  assert.equal(inputs.length,1);
  env.AI.run = async () => {
    sql.prepare("UPDATE checklist_locks SET verifier=? WHERE list_id='books'").run("different-verifier");
    return {response:"Private answer"};
  };
  const response = await request("/books/ask",question,token);
  assert.equal(response.status,403);
  assert.doesNotMatch(await response.text(),/Private answer/);
});
