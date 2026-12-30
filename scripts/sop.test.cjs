const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),express=require('express');
const model=require('../apps/sop-creator/model'),register=require('../sop-api');
test('Creation history defaults its summary, prints its type, and contributes its date',()=>{
  const doc=model.blank();doc.revisionHistory=[{id:crypto.randomUUID(),type:'creation',date:'2026-11-06',summary:'',revisedBy:'Author',approvedBy:''}];
  const normalized=model.validate(doc);assert.equal(normalized.revisionHistory[0].summary,'SOP Created');
  assert.equal(model.revisedDate(normalized),'2026-11-06');assert.equal(model.reviewStatus(normalized,'2027-11-06').needsReview,false);
  assert.match(require('../apps/sop-creator/document').render(normalized),/<td>Creation<\/td><td>SOP Created<\/td>/);
  doc.revisionHistory[0].summary='Initial procedure for the new equipment';assert.equal(model.validate(doc).revisionHistory[0].summary,doc.revisionHistory[0].summary);
});
test('Annual review flags use dated history, preserve revision dates, and handle calendar boundaries',()=>{
  const doc=model.blank();doc.effectiveDate='2024-02-29';
  assert.equal(model.reviewStatus(doc,'2025-02-28').needsReview,false);
  assert.equal(model.reviewStatus(doc,'2025-03-01').needsReview,true);
  doc.revisionHistory=[{id:crypto.randomUUID(),date:'2024-10-01',summary:'Updated instructions',revisedBy:'Operator',approvedBy:''},{id:crypto.randomUUID(),type:'review',date:'2025-11-06',summary:'',revisedBy:'Reviewer',approvedBy:''}];
  assert.equal(model.revisedDate(doc),'2024-10-01');assert.equal(model.reviewedDate(doc),'2025-11-06');
  assert.equal(model.reviewStatus(doc,'2026-11-06').needsReview,false);
  assert.equal(model.reviewStatus(doc,'2026-11-07').needsReview,true);
  assert.equal(model.reviewStatus({updatedAt:'2026-11-06'},'2026-11-06').needsReview,true);
  const summary={effectiveDate:doc.effectiveDate,revisedDate:model.revisedDate(doc),reviewedDate:model.reviewedDate(doc)};
  assert.deepEqual(model.reviewStatus(summary,'2026-11-07'),model.reviewStatus(doc,'2026-11-07'));
  assert.deepEqual(model.validate(doc).revisionHistory,doc.revisionHistory);
  assert.match(require('../apps/sop-creator/document').render(doc),/Reviewed - No Changes/);
  assert.throws(()=>model.validate({...doc,revisionHistory:[{...doc.revisionHistory[1],type:'unknown'}]}),/Revision or Review/);
  doc.revisionHistory.reverse();assert.equal(model.reviewStatus(doc,'2026-11-06').needsReview,false);
});
test('Safety concerns remain distinct from security and older SOPs still open',()=>{
  const doc=model.blank();doc.safety='Test the safety shower.';doc.security='Restrict panel access.';
  const normalized=model.validate(doc),html=require('../apps/sop-creator/document').render(normalized);
  assert.match(html,/<h2>Safety Concerns<\/h2><ul><li>Test the safety shower\.<\/li>/);
  assert.match(html,/<h2>Security Concerns<\/h2><ul><li>Restrict panel access\.<\/li>/);
  delete doc.safety;assert.equal(model.validate(doc).safety,'');
  assert.throws(()=>model.validate({...doc,safety:5}));
});
test('Revised Date follows the latest valid revision date regardless of row order',()=>{
  const doc=model.blank();assert.equal(model.revisedDate(doc),'');
  doc.revisionHistory=[{date:'2026-11-05'},{date:''},{date:'2026-11-06'},{date:'2026-10-01'}];
  assert.equal(model.revisedDate(doc),'2026-11-06');doc.revisionHistory.reverse();assert.equal(model.revisedDate(doc),'2026-11-06');
  doc.revisionHistory=doc.revisionHistory.filter(row=>row.date!=='2026-11-06');assert.equal(model.revisedDate(doc),'2026-11-05');
  assert.equal(model.revisedDate({revisionHistory:[{date:'2026-02-30'},{date:'invalid'}]}),'');
});
test('Water treatment tags validate, deduplicate, and migrate older SOPs',()=>{
  const doc=model.blank();doc.tags=['pH','Calibration','Instrumentation','pH'];assert.deepEqual(model.validate(doc).tags,['pH','Calibration','Instrumentation']);
  delete doc.tags;assert.deepEqual(model.validate(doc).tags,[]);
  assert.throws(()=>model.validate({...doc,tags:['Unlisted Tag']}),/tag list/);
  assert.throws(()=>model.validate({...doc,tags:model.tags.slice(0,21)}),/20 tags/);
});
test('SOP model preserves the template structure, photos, and ordered steps, while rejecting unsafe data',()=>{
  const doc=model.blank();doc.title='Check A Pump';const step=model.step();step.instruction='Check the gauge.';step.substeps.push({id:crypto.randomUUID(),text:'Record the reading.'});step.photos.push({id:crypto.randomUUID(),data:'data:image/png;base64,aGVsbG8=',caption:'Gauge'});doc.groups[0].steps.push(step);
  assert.deepEqual(model.validate(doc),doc);
  const withTable=structuredClone(doc);withTable.groups[0].steps[0].tables.push(model.table());
  withTable.groups[0].steps[0].tables[0].rows[0]=['Pressure','45 psi'];assert.deepEqual(model.validate(withTable),withTable);
  withTable.groups[0].steps[0].tables[0].rows[0].pop();assert.throws(()=>model.validate(withTable),/column count/);
  const noTables=structuredClone(doc);delete noTables.groups[0].steps[0].tables;assert.deepEqual(model.validate(noTables).groups[0].steps[0].tables,[],'Older SOPs open without tables');
  const older=structuredClone(doc);delete older.revisionHistory;assert.deepEqual(model.validate(older).revisionHistory,[],'Existing SOPs open without a revision table');
  const withHistory=structuredClone(doc);withHistory.revisionHistory.push({id:crypto.randomUUID(),date:'2026-11-05',summary:'Initial issue',revisedBy:'Operations',approvedBy:''});
  assert.deepEqual(model.validate(withHistory),withHistory);
  const numbered=structuredClone(withHistory);numbered.revisionHistory[0].version='1.0';assert.deepEqual(model.validate(numbered),withHistory,'Older numbered entries retain their dates and details without revision numbers');
  withHistory.revisionHistory[0].date='2026-02-30';assert.throws(()=>model.validate(withHistory),/revision effective date/);
  const legacy=structuredClone(doc);legacy.groups[0].steps[0].title='Inspect The Gauge';
  const migrated=model.validate(legacy);
  assert.equal(migrated.groups[0].steps[0].instruction,'Inspect The Gauge\n\nCheck the gauge.');
  assert.equal(migrated.groups[0].steps[0].title,undefined);
  assert.deepEqual(model.validate(migrated),migrated,'Older titles migrate once without losing content');
  assert.deepEqual(model.sections.map(section=>section[1]),['Purpose','Background','Notes','Safety Concerns','Security Concerns','Equipment']);
  assert.throws(()=>model.validate({...doc,effectiveDate:'2026-02-30'}));
  assert.throws(()=>model.validate({...doc,id:'../../file'}));
  assert.throws(()=>model.validate({...doc,groups:[{...doc.groups[0],id:step.id}]}),/Duplicate/);
  step.photos[0].data='data:image/svg+xml;base64,aGVsbG8=';assert.throws(()=>model.validate(doc),/Photos/);
});
test('New SOP setup fills document details and records a single creation with the creator and effective date',()=>{
  const doc=model.create({title:'  Pump Inspection  ',team:'Maintenance',effectiveDate:'2026-11-09',preparedBy:'  Alex Operator  '});
  assert.equal(doc.title,'Pump Inspection');assert.equal(doc.team,'Maintenance');assert.equal(doc.preparedBy,'Alex Operator');assert.equal(doc.effectiveDate,'2026-11-09');
  assert.equal(doc.revisionHistory.length,1);
  assert.deepEqual({...doc.revisionHistory[0],id:undefined},{id:undefined,type:'creation',date:'2026-11-09',summary:'SOP Created',revisedBy:'Alex Operator',approvedBy:''});
  assert.deepEqual(model.validate(doc),doc);assert.equal(model.revisedDate(doc),'2026-11-09');
  for(const bad of [{title:' '},{preparedBy:' '},{team:''},{effectiveDate:''},{effectiveDate:'2026-02-30'}])assert.throws(()=>model.create({title:'Pump',team:'Maintenance',effectiveDate:'2026-11-09',preparedBy:'Alex',...bad}));
});
test('SOP photo sizes retain legacy defaults and survive validation and JSON backups',()=>{
  const doc=model.blank(),step=model.step();doc.groups[0].steps.push(step);
  step.photos.push({id:crypto.randomUUID(),data:'data:image/png;base64,aGVsbG8=',caption:'Gauge'});
  const render=require('../apps/sop-creator/document').render;
  assert.match(render(model.validate(doc)),/--photo-height:180px/);
  for(const scale of [25,50,100,150,200]){
    step.photos[0].scale=scale;
    const restored=model.validate(JSON.parse(JSON.stringify({format:'northglenn-sop',version:1,document:doc})).document);
    assert.equal(restored.groups[0].steps[0].photos[0].scale,scale);
    assert.match(render(restored),new RegExp('--photo-height:'+180*scale/100+'px'));
  }
  for(const scale of [0,24,201,50.5,'100',null]){step.photos[0].scale=scale;assert.throws(()=>model.validate(doc),/Photo size/);}
});
test('SOP deletion requires exact confirmation and current details, preserves recovery data, and blocks stale recreation',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'sop-delete-')),app=express();app.use(express.json({limit:'16mb'}));register(app,{directory});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
  t.after(async()=>{await new Promise(r=>server.close(r));await fs.rm(directory,{recursive:true,force:true});});
  const draft=model.blank();draft.title='Pump <Inspection>';draft.purpose='Retain original instructions.';
  const put=doc=>fetch(base+'/api/sops/'+doc.id,{method:'PUT',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(doc)});
  const saved=await(await put(draft)).json(),other=model.blank();other.title='Keep This SOP';await put(other);
  const remove=(body,origin=base)=>fetch(base+'/api/sops/'+saved.id,{method:'DELETE',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const confirmation={confirmation:'DELETE',title:saved.title,updatedAt:saved.updatedAt};
  assert.equal((await remove(confirmation,'https://elsewhere.example')).status,403);
  for(const word of ['', 'delete',' DELETE'])assert.equal((await remove({...confirmation,confirmation:word})).status,400);
  assert.equal((await remove({...confirmation,title:'Another SOP'})).status,409);
  const newer=await(await put({...saved,purpose:'Newer instructions.'})).json();assert.equal((await remove(confirmation)).status,409,'Concurrent edits require fresh confirmation');
  assert.equal((await remove({...confirmation,updatedAt:newer.updatedAt})).status,200);
  assert.equal((await fetch(base+'/api/sops/'+saved.id)).status,404);
  assert.equal((await(await fetch(base+'/api/sops')).json()).length,1);
  assert.equal((await fetch(base+'/api/sops/'+other.id)).status,200);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(directory,'deleted',saved.id+'.json'),'utf8')),newer);
  assert.equal(JSON.parse(await fs.readFile(path.join(directory,'history',saved.id+'-1.json'),'utf8')).purpose,draft.purpose);
  assert.equal((await put(draft)).status,410,'An old editor cannot recreate a deleted SOP');
  assert.equal((await remove({...confirmation,updatedAt:newer.updatedAt})).status,404);
});
test('SOP API persists drafts and photos, protects concurrent saves per document, and retains previous versions',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'sop-api-'));
  function app(){const instance=express();instance.use(express.json({limit:'16mb'}));register(instance,{directory});return instance;}
  const server=app().listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const base='http://127.0.0.1:'+server.address().port;
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
  const put=(doc,origin=base)=>fetch(base+'/api/sops/'+doc.id,{method:'PUT',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(doc)});
  const draft=model.blank();draft.equipmentPhotos=[{id:crypto.randomUUID(),caption:'Kit',data:'data:image/png;base64,aGVsbG8='}];draft.title='Pump Inspection';draft.groups[0].steps.push(model.step());
  assert.equal((await put(draft,'https://elsewhere.example')).status,403);
  const created=await put(draft);assert.equal(created.status,200);const first=await created.json();assert.equal(first.revision,1);
  assert.equal((await put(draft)).status,409);
  const another=model.blank();another.title='Second SOP';assert.equal((await put(another)).status,200,'Another SOP saves independently');
  assert.equal((await put({...first,equipmentPhotos:undefined})).status,409);
  first.purpose='Routine inspection';const responses=await Promise.all([put(first),put(first)]);assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const latest=await(await fetch(base+'/api/sops/'+first.id)).json();assert.equal(latest.revision,2);assert.equal(latest.purpose,'Routine inspection');
  const backup=JSON.parse(await fs.readFile(path.join(directory,'history',first.id+'-1.json'),'utf8'));assert.equal(backup.purpose,'');
  const library=await(await fetch(base+'/api/sops')).json();assert.equal(library.length,2);assert.equal(library[0].groups,undefined,'Library listing omits photo and document bodies');
  const restarted=app().listen(0,'127.0.0.1');await new Promise(resolve=>restarted.once('listening',resolve));try{const saved=await(await fetch('http://127.0.0.1:'+restarted.address().port+'/api/sops/'+first.id)).json();assert.equal(saved.purpose,'Routine inspection');}finally{await new Promise(resolve=>restarted.close(resolve));}
  await fs.writeFile(path.join(directory,first.id+'.json'),'broken');assert.equal((await put(latest)).status,500);assert.equal(await fs.readFile(path.join(directory,first.id+'.json'),'utf8'),'broken','Unreadable storage is never replaced');
});

test('Equipment photos share photo validation and appear without equipment text',()=>{
  const doc=model.blank(),photo={id:crypto.randomUUID(),caption:'Safety kit',data:'data:image/png;base64,aGVsbG8='};
  delete doc.equipmentPhotos;
  assert.deepEqual(model.validate(doc).equipmentPhotos,[]);
  doc.equipmentPhotos=[photo];
  assert.deepEqual(model.validate(doc),doc);
  assert.match(require('../apps/sop-creator/document').render(doc),/data-preview-section="equipment".*<figcaption>Safety kit<\/figcaption>/);
  assert.throws(()=>model.validate({...doc,equipmentPhotos:[{...photo,data:'file:///test'}]}),/Photos/);
  assert.throws(()=>model.validate({...doc,equipmentPhotos:Array(9).fill(photo)}),/8 equipment/);
  doc.groups[0].steps.push({...model.step(),photos:[photo]});
  assert.throws(()=>model.validate(doc),/Duplicate/);
});
