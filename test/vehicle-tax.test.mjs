import assert from "node:assert/strict";
import {test} from "node:test";
import {taxNotes} from "../public/vehicle-tax.js";

test("tax review refreshes the generated breakdown and preserves owner notes",()=>{
 const first={month:"MAJ",tax:1200,fee:74};
 const revised={month:"JUNI",tax:2200,fee:80};
 const personal="Check the invoice before paying.";
 const expected="Planning reminder, not official payment deadline. Payment month: JUNI. Annual tax 2200 SEK; register fee 80 SEK.";
 assert.equal(taxNotes(revised,taxNotes(first)),expected);
 assert.equal(taxNotes(revised,taxNotes(first)+"\n"+personal),expected+"\n"+personal);
 assert.equal(taxNotes(revised,personal),personal);
 assert.equal(taxNotes(revised,expected),expected);
});
