import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {attachments,sweepAttachments} from '../src/item-attachments.js';
test('attachment upload, validation, persistence and orphan cleanup',async()=>{
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE events(id TEXT PRIMARY KEY); CREATE TABLE checklist_items(id TEXT PRIMARY KEY,list_id TEXT); INSERT INTO events VALUES ('keep'),('remove'); INSERT INTO checklist_items VALUES ('keep-item','shopping'),('remove-item','shopping');");
 const db={prepare(q){const stmt=sql.prepare(q);function wrap(args){return {bind(...a){return wrap(a)},async run(){return stmt.run(...args)},async first(){return stmt.get(...args)},async all(){return {results:stmt.all(...args)}}}}return wrap([])}};
 const files=new Map();const env={DB:db,VAULT_FILES:{async put(k,v){files.set(k,v)},async get(k){return files.has(k)?{body:files.get(k)}:null},async delete(k){files.delete(k)}}};
 const url='https://test.example/api/attachments/event/remove';
 async function add(parent,kind,target){const body=new FormData();body.set('kind',kind);if(kind==='file')body.set('file',new Blob(['test'],{type:'application/pdf'}),'test.pdf');else body.set('target',target);return attachments(new Request(url,{method:'POST',headers:{Origin:'https://test.example'},body}),env,parent,'owner');}
 assert.equal((await add('event:remove','link','javascript:alert(1)')).status,400);
 const a=await add('event:remove','file');assert.equal(a.status,201);const {id}=await a.json();
 const b=await add('event:keep','file');assert.equal(b.status,201);
 assert.equal((await add('list:shopping:keep-item','link','https://example.com')).status,201);
 assert.equal((await add('list:shopping:remove-item','link','https://example.com')).status,201);
 assert.equal((await add('list:wrong-list:keep-item','link','https://example.com')).status,201);
 const listed=await attachments(new Request(url),env,'event:remove','owner');assert.equal((await listed.json()).length,1);
 const downloaded=await attachments(new Request(url+'?attachment='+id),env,'event:remove','owner');assert.equal(await downloaded.text(),'test');
 assert.equal((await attachments(new Request(url+'?attachment='+id),env,'event:keep','owner')).status,404);
 sql.exec("DELETE FROM events WHERE id='remove'; DELETE FROM checklist_items WHERE id='remove-item'");await sweepAttachments(env);
 assert.equal(files.size,1);assert.equal(sql.prepare("SELECT count(*) AS n FROM item_attachments WHERE parent='event:remove'").get().n,0);
 assert.deepEqual(sql.prepare("SELECT parent FROM item_attachments ORDER BY parent").all().map(row=>row.parent),['event:keep','list:shopping:keep-item']);
 await sweepAttachments(env);assert.equal(files.size,1);sql.close();
});
