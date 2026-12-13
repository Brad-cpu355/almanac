import test from "node:test";
import assert from "node:assert/strict";
import {extractWebText} from "../src/vault-web.js";
import {inspectionSuggestions} from "../src/vault-reminders.js";
test("HTML extraction ignores scripts and preserves table labels",()=>{
 const text=extractWebText("<script>bad()</script><table><tr><td>Besiktas senast</td><td>2027-11-30</td></tr></table>","text/html");
 assert.equal(text,"Besiktas senast 2027-11-30");
 assert.equal(inspectionSuggestions([{chunk_text:text,chunk_index:0}]).renewal_date.value,"2027-11-30");
});
test("MHTML quoted printable extraction",()=>{
 const raw='Content-Type: multipart/related; boundary="abc"\r\n\r\n--abc\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n<p>Besiktas senast 2027-11-30</p><p>=C3=85r</p>\r\n--abc--';
 assert.match(extractWebText(raw,"multipart/related"),/År/);
});
test("Invalid and conflicting dates are not proposed",()=>{
 const row=chunk_text=>({chunk_text,chunk_index:0});
 assert.deepEqual(inspectionSuggestions([row("Besiktas senast 2027-02-30")]),{});
 assert.deepEqual(inspectionSuggestions([row("Besiktas senast 2027-11-30"),row("Besiktas senast 2028-11-30")]),{});
});
