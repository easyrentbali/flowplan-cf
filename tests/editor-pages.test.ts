import {test} from 'node:test';
import assert from 'node:assert/strict';
import {editorPages} from '../lib/editor-pages';
test('an opened page can create inline content before the sidebar knows it exists',()=>{
 const known=[{id:'other',kind:'database',space_id:'old'}],opened={id:'new',kind:'document',space_id:'current'};
 const merged=editorPages(known,opened);assert.equal(merged.find(p=>p.id==='new')?.kind,'document');assert.equal(merged[0],opened);assert.equal(known.length,1);
});
test('current page endpoint metadata wins over a stale sidebar snapshot without duplicating the page',()=>{
 const known=[{id:'new',kind:'document',space_id:'old'},{id:'other',kind:'database',space_id:'old'}],opened={id:'new',kind:'document',space_id:'current'};
 const merged=editorPages(known,opened);assert.equal(merged.length,2);assert.equal(merged[0].space_id,'current');assert.equal(known[0].space_id,'old');assert.equal(merged[1],known[1]);
});
test('absent current metadata retains existing editor source behavior and stable array identity',()=>{
 const known=[{id:'one',kind:'document'}];assert.equal(editorPages(known),known);assert.equal(editorPages(known,known[0]),known);
});
