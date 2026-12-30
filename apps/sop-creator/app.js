(() => {
  'use strict';
  const $=id=>document.getElementById(id),model=SOPModel;
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let previewWindow,previewWindowTimer;
  const previewWindowName='sop-preview-'+crypto.randomUUID();
  function updatePreviewWindow(){
    if(previewWindow&&!previewWindow.closed)previewWindow.postMessage({type:'sop-preview-update',title:doc.title||'Untitled Procedure',html:SOPDocument.render(doc)},location.origin);
  }
  window.addEventListener('message',event=>{
    if(event.origin===location.origin&&event.source===previewWindow&&event.data?.type==='sop-preview-ready')updatePreviewWindow();
  });
  $('open-preview-window').onclick=()=>{
    if(previewWindow&&!previewWindow.closed){updatePreviewWindow();previewWindow.focus();return;}
    previewWindow=window.open('./preview.html?v=20261106-mobileview1',previewWindowName,'popup,width=1000,height=900,resizable=yes,scrollbars=yes');
    if(!previewWindow)message('Allow pop-ups for this site to open the preview window.',true);
  };
  let doc=model.blank(),dirty=false,saving=false,sequence=0,localSaved=false,navigatingToLibrary=false,draftQueue=Promise.resolve(),confirmResolve;
  const database=new Promise((resolve,reject)=>{
    const request=indexedDB.open('operations-sop-creator',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('drafts');
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
  database.catch(()=>{});
  async function local(operation,value){
    const db=await database;
    return new Promise((resolve,reject)=>{
      const transaction=db.transaction('drafts',operation==='get'?'readonly':'readwrite');
      const store=transaction.objectStore('drafts');
      const request=operation==='get'?store.get('current'):operation==='delete'?store.delete('current'):store.put(value,'current');
      transaction.oncomplete=()=>resolve(request.result);transaction.onerror=()=>reject(transaction.error);transaction.onabort=()=>reject(transaction.error);
    });
  }
  function status(){
    $('save-status').textContent=saving?'Saving SOP…':dirty?'Unsaved Changes'+(localSaved?' · Draft Kept In This Browser':''):doc.revision?'Saved':'New SOP';
    $('save-button').disabled=saving;
    for(const id of ['new-button','library-button','files-button'])$(id).disabled=saving;
  }
  function fitWorkspace(){const workspace=document.querySelector('.sop-workspace');workspace.style.setProperty('--workspace-height',Math.max(360,innerHeight-workspace.getBoundingClientRect().top-24)+'px');if($('editor').getClientRects().length)for(const input of $('procedure-groups').querySelectorAll('[data-step-instruction],[data-substep]'))sizeWritingField(input);}
  window.addEventListener('resize',fitWorkspace);
  new ResizeObserver(fitWorkspace).observe(document.querySelector('.toolbar'));
  let previewVisible=true,previewWidth=55;
  try{const settings=JSON.parse(localStorage.getItem('sop-preview-layout')||'null');if(settings){previewVisible=settings.visible!==false;if(Number.isFinite(settings.width))previewWidth=Math.max(35,Math.min(65,settings.width));}}catch{}
  function previewLayout(){
    const workspace=document.querySelector('.sop-workspace');
    workspace.classList.toggle('preview-closed',!previewVisible);
    workspace.style.setProperty('--editor-share',(100-previewWidth)+'fr');
    workspace.style.setProperty('--preview-share',previewWidth+'fr');
    $('toggle-preview').textContent=previewVisible?'Hide Preview':'Show Preview';
    $('toggle-preview').setAttribute('aria-expanded',String(previewVisible));
    $('preview-divider').setAttribute('aria-valuenow',String(Math.round(previewWidth)));
    $('preview-divider').setAttribute('aria-valuetext',Math.round(previewWidth)+'% Preview Width');
    try{localStorage.setItem('sop-preview-layout',JSON.stringify({visible:previewVisible,width:previewWidth}));}catch{}
    requestAnimationFrame(fitWorkspace);
  }
  $('toggle-preview').onclick=()=>{previewVisible=!previewVisible;previewLayout();};
  const divider=$('preview-divider');
  let dragPointer=null;
  function endResize(event){if(dragPointer!==event.pointerId)return;dragPointer=null;document.body.classList.remove('resizing-preview');}
  divider.addEventListener('pointerdown',event=>{
    if(event.button!==0||innerWidth<1100||!previewVisible)return;
    event.preventDefault();divider.focus();dragPointer=event.pointerId;divider.setPointerCapture(event.pointerId);document.body.classList.add('resizing-preview');
  });
  divider.addEventListener('pointermove',event=>{
    if(dragPointer!==event.pointerId)return;
    const bounds=document.querySelector('.sop-workspace').getBoundingClientRect(),available=bounds.width-divider.offsetWidth;
    previewWidth=Math.max(35,Math.min(65,100-(event.clientX-bounds.left-divider.offsetWidth/2)/available*100));previewLayout();
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture'])divider.addEventListener(event,endResize);
  divider.addEventListener('keydown',event=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    event.preventDefault();previewWidth=event.key==='Home'?35:event.key==='End'?65:Math.max(35,Math.min(65,previewWidth+(event.key==='ArrowLeft'?1:-1)*(event.shiftKey?5:1)));previewLayout();
  });
  divider.addEventListener('dblclick',()=>{previewWidth=55;previewLayout();});
  $('close-preview').onclick=()=>{if(innerWidth<1100){$('edit-view').click();$('preview-view').focus();}else{previewVisible=false;previewLayout();$('toggle-preview').focus();}};
  previewLayout();
  let messageTimer;
  function message(text,error=false){
    clearTimeout(messageTimer);
    $('message').hidden=!text;$('message').textContent=text;$('message').className=error?'error':'success';
    requestAnimationFrame(fitWorkspace);
    if(text)messageTimer=setTimeout(()=>{$('message').hidden=true;requestAnimationFrame(fitWorkspace);},error?7000:4000);
  }
  function persist(){
    const snapshot={doc:structuredClone(doc),dirty};localSaved=false;
    draftQueue=draftQueue.catch(()=>{}).then(()=>local('put',snapshot)).then(()=>{localSaved=true;status();}).catch(()=>{localSaved=false;status();message('This browser could not keep a recovery draft. Save your SOP or download a backup before leaving.',true);});
    return draftQueue;
  }
  function changed(){dirty=true;sequence++;status();renderPreview();persist();}
  async function request(url,options){
    const response=await fetch(url,{cache:'no-store',...options});
    let data;try{data=await response.json();}catch{throw Error('The SOP service is unavailable. Your draft is still here.');}
    if(!response.ok)throw Error(data.error||'Unable to complete that request.');return data;
  }
  async function save(){
    if(saving)return false;
    if(!doc.title.trim()){message('Enter a title before saving.',true);document.querySelector('[data-meta="title"]').focus();return false;}
    const savedSequence=sequence,snapshot=structuredClone(doc);saving=true;status();
    try{
      const saved=await request('/api/sops/'+doc.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(snapshot)});
      doc.revision=saved.revision;dirty=sequence!==savedSequence;
      await persist();message(dirty?'SOP saved. Your newer edits still need saving.':'SOP saved to the library.');return !dirty;
    }catch(error){message(error.message,true);return false;}finally{saving=false;status();}
  }
  function askToLeave(){
    if(!dirty)return Promise.resolve(true);
    return new Promise(resolve=>{confirmResolve=resolve;$('confirm-dialog').showModal();});
  }
  function finishConfirm(result){$('confirm-dialog').close();const resolve=confirmResolve;confirmResolve=null;resolve?.(result);}
  $('confirm-cancel').onclick=()=>finishConfirm(false);
  $('confirm-discard').onclick=()=>finishConfirm(true);
  $('confirm-save').onclick=async()=>{const button=$('confirm-save');button.disabled=true;try{if(await save())finishConfirm(true);}finally{button.disabled=false;}};
  $('confirm-dialog').addEventListener('cancel',event=>{event.preventDefault();finishConfirm(false);});
  function field(label,attributes,value,multiline=false){return '<label>'+escape(label)+(multiline?'<textarea '+attributes+' rows="3" maxlength="20000">'+escape(value)+'</textarea>':'<input '+attributes+' maxlength="300" value="'+escape(value)+'">')+'</label>';}
  function controls(kind,id,index,total){return '<div class="item-controls"><button type="button" data-action="'+kind+'-up" data-id="'+id+'" aria-label="Move '+kind+' Up"'+(index===0?' disabled':'')+'>↑</button><button type="button" data-action="'+kind+'-down" data-id="'+id+'" aria-label="Move '+kind+' Down"'+(index===total-1?' disabled':'')+'>↓</button><button type="button" data-action="'+kind+'-remove" data-id="'+id+'" class="remove" aria-label="Remove '+kind+'">Remove</button></div>';}
  function renderEditor(){
    for(const element of document.querySelectorAll('[data-meta]'))element.value=doc[element.dataset.meta];
    $('context-fields').innerHTML=model.sections.map(([key,label])=>field(label,'data-meta="'+key+'"',doc[key],true)).join('');
    renderTags();renderEquipmentPhotos();renderSteps();renderRevisions();renderPreview();status();
  }
  function renderTags(){
    $('tag-options').innerHTML=model.tagGroups.map(group=>'<fieldset><legend>'+escape(group.label)+'</legend><div class="tag-group-options">'+group.tags.map(tag=>'<label class="tag-option"><input type="checkbox" data-sop-tag="'+escape(tag)+'"><span>'+escape(tag)+'</span></label>').join('')+'</div></fieldset>').join('');
    renderTagSelection();filterTags();
  }
  function renderTagSelection(){
    $('tag-count').textContent=doc.tags.length+' Selected';
    $('selected-sop-tags').innerHTML=doc.tags.map(tag=>'<button type="button" data-remove-tag="'+escape(tag)+'" aria-label="Remove '+escape(tag)+' Tag">'+escape(tag)+' <span aria-hidden="true">×</span></button>').join('');
    for(const checkbox of $('tag-options').querySelectorAll('[data-sop-tag]'))checkbox.checked=doc.tags.includes(checkbox.dataset.sopTag);
  }
  function filterTags(){
    const query=$('tag-search').value.trim().toLowerCase();let matches=0;
    for(const group of $('tag-options').querySelectorAll('fieldset')){
      let visible=0;for(const label of group.querySelectorAll('.tag-option')){label.hidden=!label.textContent.toLowerCase().includes(query);if(!label.hidden)visible++;}
      group.hidden=!visible;matches+=visible;
    }
    $('tag-empty').hidden=matches>0;
  }
  $('tag-search').oninput=filterTags;
  $('tag-options').addEventListener('change',event=>{
    const input=event.target;if(!input.matches('[data-sop-tag]'))return;
    if(input.checked&&doc.tags.length>=20){input.checked=false;return message('Choose up to 20 tags for an SOP.',true);}
    doc.tags=input.checked?[...doc.tags,input.dataset.sopTag]:doc.tags.filter(tag=>tag!==input.dataset.sopTag);
    renderTagSelection();changed();
  });
  $('selected-sop-tags').onclick=event=>{const button=event.target.closest('[data-remove-tag]');if(button){doc.tags=doc.tags.filter(tag=>tag!==button.dataset.removeTag);renderTagSelection();changed();}};
  function renderRevisions(){
    $('revision-entries').innerHTML=doc.revisionHistory.length?doc.revisionHistory.map((row,index)=>'<section class="revision-entry"><div class="group-heading"><strong>History Entry</strong>'+controls('revision',row.id,index,doc.revisionHistory.length)+'</div><div class="fields"><div><label>Entry Type<select data-revision="'+row.id+'" data-revision-field="type"><option value="creation"'+(row.type==='creation'?' selected':'')+'>Creation</option><option value="revision"'+(!row.type||row.type==='revision'?' selected':'')+'>Revision</option><option value="review"'+(row.type==='review'?' selected':'')+'>Review - No Changes</option></select></label></div>'+[['date','Entry Date'],['revisedBy','Performed By'],['approvedBy','Approved By'],['summary','Change Summary']].map(([key,label])=>'<div class="'+(key==='summary'?'wide':'')+'">'+field(label,'data-revision="'+row.id+'" data-revision-field="'+key+'"'+(key==='date'?' type="date"':''),row[key],key==='summary')+'</div>').join('')+'</div></section>').join(''):'<p class="help">No revision entries yet.</p>';
    for(const input of $('revision-entries').querySelectorAll('[data-revision-field="summary"]'))input.maxLength=2000;
  }
  $('add-revision').onclick=()=>{
    if(doc.revisionHistory.length>=100)return message('Use up to 100 revision entries per SOP.',true);
    const now=new Date(),date=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
    const row={id:crypto.randomUUID(),type:'revision',date,summary:'',revisedBy:doc.preparedBy,approvedBy:''};
    doc.revisionHistory.push(row);changed();renderRevisions();$('revision-entries').querySelector('[data-revision="'+row.id+'"]').focus();
  };
  $('revision-entries').addEventListener('click',event=>{
    const button=event.target.closest('[data-action]');if(!button)return;
    const action=button.dataset.action.slice('revision-'.length);
    if(action==='remove'&&!window.confirm('Remove this revision entry?'))return;
    move(doc.revisionHistory,button.dataset.id,action);changed();renderRevisions();
  });
  function editPhotos(photos,label){
    return '<div class="photos">'+photos.map((photo,i)=>'<figure class="photo-editor"><img src="'+photo.data+'" alt="'+label+' photo '+(i+1)+'">'+field('Photo Caption','data-caption="'+photo.id+'"',photo.caption)+'<label class="photo-size" for="photo-size-'+photo.id+'"><span>Photo Size</span><input type="range" id="photo-size-'+photo.id+'" data-photo-size="'+photo.id+'" min="25" max="200" step="5" value="'+(photo.scale??100)+'" aria-valuetext="'+(photo.scale??100)+' percent"><output for="photo-size-'+photo.id+'">'+(photo.scale??100)+'%</output></label>'+controls('photo',photo.id,i,photos.length)+'</figure>').join('')+'</div>';
  }
  function renderEquipmentPhotos(){
    $('equipment-photos').innerHTML=editPhotos(doc.equipmentPhotos,'Equipment')+
      '<div class="step-actions"><label class="photo-upload">+ Add Equipment Photo<input type="file" data-equipment-upload accept="image/png,image/jpeg,image/webp" aria-label="Add Equipment Photo"></label></div>';
  }
  $('equipment-photos').addEventListener('click',event=>{
    const button=event.target.closest('[data-action]');if(!button)return;
    const direction=button.dataset.action.slice('photo-'.length);
    if(direction==='remove'&&!window.confirm('Remove this photo from the SOP?'))return;
    move(doc.equipmentPhotos,button.dataset.id,direction);changed();renderEquipmentPhotos();
  });
  function renderSteps(){
    let number=0;
    $('procedure-groups').innerHTML=doc.groups.map((group,gi)=>'<section class="procedure-group" data-group="'+group.id+'"><div class="group-heading"><strong>Section '+(gi+1)+'</strong>'+controls('section',group.id,gi,doc.groups.length)+'</div>'+field('Section Heading (Optional)','data-group-title="'+group.id+'"',group.title)+'<div class="steps">'+group.steps.map((step,si)=>'<article class="step-editor" data-step="'+step.id+'"><div class="step-heading"><h3>Step '+(++number)+'</h3>'+controls('step',step.id,si,group.steps.length)+'</div>'+field('Instructions','data-step-instruction="'+step.id+'"',step.instruction,true)+'<div class="substeps">'+step.substeps.map((sub,i)=>'<div class="substep-editor">'+field('Substep '+String.fromCharCode(97+i),'data-substep="'+sub.id+'"',sub.text,true)+controls('substep',sub.id,i,step.substeps.length)+'</div>').join('')+'</div>'+editTables(step.tables)+''+editPhotos(step.photos,'Step')+'<div class="step-actions"><button type="button" data-action="add-substep" data-id="'+step.id+'">+ Add Substep</button><button type="button" data-action="add-table" data-id="'+step.id+'">+ Add Table</button><label class="photo-upload">+ Add Photo<input type="file" data-photo="'+step.id+'" accept="image/png,image/jpeg,image/webp" aria-label="Add Photo To Step '+number+'"></label></div></article>').join('')+'</div><button class="add-step" type="button" data-action="add-step" data-id="'+group.id+'">+ Add Step</button></section>').join('');
    for(const input of $('procedure-groups').querySelectorAll('[data-step-instruction],[data-substep]')){
      input.rows=1;input.placeholder=input.dataset.stepInstruction?'Type step instructions...':'Type substep instructions...';input.setAttribute('aria-describedby','procedure-shortcuts');sizeWritingField(input);
    }
  }
  function sizeWritingField(input){input.style.height='auto';input.style.height=Math.max(52,input.scrollHeight+2)+'px';}
  function editTables(tables){
    return tables.map((table,index)=>'<section class="table-editor" data-table-editor="'+table.id+'"><div class="group-heading"><strong>Table '+(index+1)+'</strong>'+controls('table',table.id,index,tables.length)+'</div>'+field('Table Caption (Optional)','data-table-caption="'+table.id+'"',table.caption)+'<div class="table-editor-scroll"><table><thead><tr>'+table.headers.map((header,column)=>'<th><input data-table="'+table.id+'" data-table-row="-1" data-table-column="'+column+'" value="'+escape(header)+'" maxlength="2000" aria-label="Column '+(column+1)+' Header"><button type="button" data-action="table-column-remove" data-id="'+table.id+'" data-index="'+column+'"'+(table.headers.length===1?' disabled':'')+' aria-label="Remove Column '+(column+1)+'">Remove Column</button></th>').join('')+'<th class="table-row-actions"><span class="sr-only">Row Actions</span></th></tr></thead><tbody>'+table.rows.map((row,rowIndex)=>'<tr>'+row.map((cell,column)=>'<td><textarea rows="2" maxlength="2000" data-table="'+table.id+'" data-table-row="'+rowIndex+'" data-table-column="'+column+'" aria-label="Row '+(rowIndex+1)+', Column '+(column+1)+'">'+escape(cell)+'</textarea></td>').join('')+'<td class="table-row-actions"><button type="button" data-action="table-row-remove" data-id="'+table.id+'" data-index="'+rowIndex+'"'+(table.rows.length===1?' disabled':'')+' aria-label="Remove Row '+(rowIndex+1)+'">Remove Row</button></td></tr>').join('')+'</tbody></table></div><div class="step-actions"><button type="button" data-action="table-row-add" data-id="'+table.id+'">+ Add Row</button><button type="button" data-action="table-column-add" data-id="'+table.id+'">+ Add Column</button></div></section>').join('');
  }
  $('sop-document').addEventListener('load',event=>{
    const image=event.target;
    SOPDocument.sizePhoto(image);
  },true);
  function renderPreview(){
    clearTimeout(previewWindowTimer);previewWindowTimer=setTimeout(updatePreviewWindow,100);
    $('revised-date').textContent=model.revisedDate(doc)||'Not Recorded';
    document.title=(doc.title.trim()||'SOP Creator')+' | Northglenn Operations';
    $('sop-document').innerHTML=SOPDocument.render(doc);
    SOPPreviewEditor.bind(doc);
  }
  const allPhotos=()=>doc.equipmentPhotos.concat(allSteps().flatMap(s=>s.photos));
  const allSteps=()=>doc.groups.flatMap(group=>group.steps);
  const allTables=()=>allSteps().flatMap(step=>step.tables);
  $('editor').addEventListener('focusin',event=>{
    if(event.target.matches('[data-step-instruction],[data-substep]'))sizeWritingField(event.target);
    if(innerWidth<1100)return;
    const step=event.target.closest('[data-step]'),key=event.target.dataset.meta;
    const target=step?document.querySelector('[data-preview-step="'+step.dataset.step+'"]'):event.target.dataset.revisionField?document.querySelector('.document-revisions'):key?document.querySelector('[data-preview-section="'+key+'"]')||document.querySelector('.document-header'):null;
    if(target){const preview=$('preview');preview.scrollTop+=target.getBoundingClientRect().top-preview.getBoundingClientRect().top-76;}
  });
  $('editor').addEventListener('input',event=>{
    const input=event.target,d=input.dataset;
    if(d.table){const table=allTables().find(table=>table.id===d.table),row=Number(d.tableRow),column=Number(d.tableColumn);if(row===-1)table.headers[column]=input.value;else table.rows[row][column]=input.value;}
    else if(d.tableCaption)allTables().find(table=>table.id===d.tableCaption).caption=input.value;
    else if(d.revisionField){
      const row=doc.revisionHistory.find(row=>row.id===d.revision);row[d.revisionField]=input.value;
      if(d.revisionField==='type'&&input.value==='creation'&&(!row.summary.trim()||row.summary.trim()==='N/A')){
        row.summary='SOP Created';
        input.closest('.revision-entry').querySelector('[data-revision-field="summary"]').value=row.summary;
      }
    }
    else if(d.meta)doc[d.meta]=input.value;
    else if(d.groupTitle)doc.groups.find(g=>g.id===d.groupTitle).title=input.value;
    else if(d.stepInstruction)allSteps().find(s=>s.id===d.stepInstruction).instruction=input.value;
    else if(d.substep)allSteps().flatMap(s=>s.substeps).find(s=>s.id===d.substep).text=input.value;
    else if(d.caption)allPhotos().find(p=>p.id===d.caption).caption=input.value;
    else if(d.photoSize){
      const photo=allPhotos().find(p=>p.id===d.photoSize);photo.scale=Number(input.value);
      input.closest('.photo-size').querySelector('output').value=photo.scale+'%';
      input.setAttribute('aria-valuetext',photo.scale+' percent');
    }
    else return;
    if(d.stepInstruction||d.substep)sizeWritingField(input);
    changed();
  });
  function focusWriting(id,substep=false,position=0){
    const input=$('procedure-groups').querySelector('['+(substep?'data-substep':'data-step-instruction')+'="'+id+'"]');
    input?.focus();input?.setSelectionRange(position,position);
  }
  function finishWriting(id,substep=false,position=0){changed();renderSteps();focusWriting(id,substep,position);}
  $('procedure-groups').addEventListener('keydown',event=>{
    const input=event.target;
    if(!input.matches('[data-step-instruction],[data-substep]')||event.isComposing||event.keyCode===229)return;
    const subId=input.dataset.substep,step=allSteps().find(item=>subId?item.substeps.some(sub=>sub.id===subId):item.id===input.dataset.stepInstruction);
    if(!step)return;
    const group=doc.groups.find(item=>item.steps.includes(step)),stepIndex=group.steps.indexOf(step),subIndex=subId?step.substeps.findIndex(sub=>sub.id===subId):-1;
    const start=input.selectionStart,end=input.selectionEnd;
    if(event.altKey&&!event.ctrlKey&&!event.metaKey&&['ArrowUp','ArrowDown'].includes(event.key)){
      event.preventDefault();
      const fields=[...$('procedure-groups').querySelectorAll('[data-step-instruction],[data-substep]')],index=fields.indexOf(input),next=fields[index+(event.key==='ArrowUp'?-1:1)];
      if(next){next.focus();next.setSelectionRange(next.value.length,next.value.length);}return;
    }
    if(event.altKey)return;
    if(event.key==='Tab'&&!event.ctrlKey&&!event.metaKey&&start===0&&end===0){
      if(!event.shiftKey&&!subId&&stepIndex>0&&!step.substeps.length&&!step.photos.length&&!step.tables.length){
        const parent=group.steps[stepIndex-1];
        if(parent.substeps.length>=26)return;
        event.preventDefault();const sub={id:crypto.randomUUID(),text:input.value};parent.substeps.push(sub);group.steps.splice(stepIndex,1);finishWriting(sub.id,true);
      }else if(event.shiftKey&&subId){
        event.preventDefault();
        if(allSteps().length>=200)return message('Use up to 200 steps per SOP.',true);
        const next=model.step();next.instruction=input.value;next.substeps=step.substeps.splice(subIndex+1);step.substeps.splice(subIndex,1);group.steps.splice(stepIndex+1,0,next);finishWriting(next.id);
      }
      return;
    }
    if(event.key!=='Enter'||event.shiftKey)return;
    event.preventDefault();
    if(event.ctrlKey||event.metaKey){
      const next=allSteps()[allSteps().indexOf(step)+1];
      if(next)return focusWriting(next.id,false,next.instruction.length);
      if(allSteps().length>=200)return message('Use up to 200 steps per SOP.',true);
      const created=model.step();group.steps.splice(stepIndex+1,0,created);return finishWriting(created.id);
    }
    if(subId){
      if(!input.value.trim()){
        if(allSteps().length>=200)return message('Use up to 200 steps per SOP.',true);
        const next=model.step();next.substeps=step.substeps.splice(subIndex+1);step.substeps.splice(subIndex,1);group.steps.splice(stepIndex+1,0,next);return finishWriting(next.id);
      }
      if(step.substeps.length>=26)return message('Use up to 26 substeps per step.',true);
      const sub={id:crypto.randomUUID(),text:input.value.slice(end)};step.substeps[subIndex].text=input.value.slice(0,start);step.substeps.splice(subIndex+1,0,sub);return finishWriting(sub.id,true);
    }
    if(!input.value.trim()){
      const next=group.steps[stepIndex+1];
      if(next)focusWriting(next.id);else input.closest('.procedure-group').querySelector('.add-step').focus();
      return;
    }
    if(allSteps().length>=200)return message('Use up to 200 steps per SOP.',true);
    const next=model.step();next.instruction=input.value.slice(end);step.instruction=input.value.slice(0,start);
    // When splitting text, its following substeps and photos follow the trailing text.
    if(next.instruction){next.substeps=step.substeps;next.photos=step.photos;next.tables=step.tables;step.substeps=[];step.photos=[];step.tables=[];}
    group.steps.splice(stepIndex+1,0,next);finishWriting(next.id);
  });
  function move(list,id,action){const index=list.findIndex(item=>item.id===id);if(action==='remove')list.splice(index,1);else{const destination=index+(action==='up'?-1:1);if(destination>=0&&destination<list.length)[list[index],list[destination]]=[list[destination],list[index]];}}
  $('procedure-groups').addEventListener('click',event=>{
    const button=event.target.closest('[data-action]');if(!button)return;
    const {action,id}=button.dataset;let focus;
    if(action==='add-step'){
      if(allSteps().length>=200)return message('Use up to 200 steps per SOP.',true);
      const step=model.step();doc.groups.find(g=>g.id===id).steps.push(step);focus='[data-step-instruction="'+step.id+'"]';
    }else if(action==='add-table'){
      const step=allSteps().find(step=>step.id===id);if(step.tables.length>=6)return message('Use up to 6 tables per step.',true);
      const table=model.table();step.tables.push(table);focus='[data-table-caption="'+table.id+'"]';
    }else if(action.startsWith('table-')){
      const step=allSteps().find(step=>step.tables.some(table=>table.id===id)),table=step?.tables.find(table=>table.id===id);if(!table)return;
      focus='[data-table-caption="'+id+'"]';
      const index=Number(button.dataset.index);
      if(action==='table-row-add'){
        if(table.rows.length>=50)return message('Use up to 50 rows per table.',true);
        table.rows.push(table.headers.map(()=>''));focus='[data-table="'+id+'"][data-table-row="'+(table.rows.length-1)+'"][data-table-column="0"]';
      }else if(action==='table-column-add'){
        if(table.headers.length>=8)return message('Use up to 8 columns per table.',true);
        table.headers.push('Column '+(table.headers.length+1));table.rows.forEach(row=>row.push(''));focus='[data-table="'+id+'"][data-table-row="-1"][data-table-column="'+(table.headers.length-1)+'"]';
      }else if(action==='table-row-remove'){
        if(table.rows.length===1||!Number.isInteger(index)||index<0||index>=table.rows.length||!window.confirm('Remove this table row and its contents?'))return;
        table.rows.splice(index,1);
      }else if(action==='table-column-remove'){
        if(table.headers.length===1||!Number.isInteger(index)||index<0||index>=table.headers.length||!window.confirm('Remove this table column and its contents?'))return;
        table.headers.splice(index,1);table.rows.forEach(row=>row.splice(index,1));
      }else if(['table-up','table-down','table-remove'].includes(action)){
        if(action==='table-remove'&&!window.confirm('Remove this table and its contents?'))return;
        move(step.tables,id,action.slice('table-'.length));
        if(action==='table-remove')focus='[data-step-instruction="'+step.id+'"]';
      }else return;
    }else if(action==='add-substep'){
      const step=allSteps().find(s=>s.id===id);if(step.substeps.length>=26)return message('Use up to 26 substeps per step.',true);
      const sub={id:crypto.randomUUID(),text:''};step.substeps.push(sub);focus='[data-substep="'+sub.id+'"]';
    }else{
      const [kind,direction]=action.split('-');
      let list=kind==='section'?doc.groups:kind==='step'?doc.groups.find(g=>g.steps.some(s=>s.id===id))?.steps:kind==='substep'?allSteps().find(s=>s.substeps.some(sub=>sub.id===id))?.substeps:allSteps().find(s=>s.photos.some(p=>p.id===id))?.photos;
      if(!list)return;
      if(direction==='remove'&&!window.confirm('Remove this '+kind+' from the SOP?'))return;
      move(list,id,direction);
    }
    changed();renderSteps();if(focus)document.querySelector(focus)?.focus();
  });
  $('add-section').onclick=()=>{
    if(doc.groups.length>=30)return message('Use up to 30 procedure sections.',true);
    const group={id:crypto.randomUUID(),title:'',steps:[]};doc.groups.push(group);changed();renderSteps();document.querySelector('[data-group-title="'+group.id+'"]').focus();
  };
  $('editor').addEventListener('change',async event=>{
    const input=event.target,equipment=input.hasAttribute('data-equipment-upload');
    if((!equipment&&!input.dataset.photo)||!input.files[0])return;
    const photosFor=value=>equipment?value.equipmentPhotos:value.groups.flatMap(g=>g.steps).find(s=>s.id===input.dataset.photo)?.photos;
    const photos=photosFor(doc),file=input.files[0];
    try{
      if(photos.length>=8)throw Error(equipment?'Use up to 8 equipment photos.':'Use up to 8 photos per step.');
      if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>20000000)throw Error('Choose a PNG, JPEG, or WebP photo under 20 MB.');
      const bitmap=await createImageBitmap(file);
      const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const context=canvas.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
      if(photosFor(doc)!==photos)return;
      const photo={id:crypto.randomUUID(),data:canvas.toDataURL('image/jpeg',.9),caption:''};
      const candidate=structuredClone(doc);photosFor(candidate).push(photo);model.validate(candidate);
      photos.push(photo);changed();if(equipment)renderEquipmentPhotos();else renderSteps();document.querySelector('[data-caption="'+photo.id+'"]').focus();
    }catch(error){message(error.message,true);}finally{input.value='';}
  });
  $('save-button').onclick=save;
  function beginNewSOP(){
    $('new-sop-form').reset();$('new-sop-error').textContent='';
    $('new-sop-team').innerHTML=document.querySelector('[data-meta="team"]').innerHTML;
    $('new-sop-team').value=doc.team;
    const now=new Date();$('new-sop-date').value=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
    $('new-sop-dialog').showModal();$('new-sop-name').focus();
  }
  $('new-sop-form').onsubmit=event=>{
    event.preventDefault();
    try{
      const next=model.create(Object.fromEntries(new FormData(event.target)));
      doc=next;sequence++;message('');renderEditor();changed();$('new-sop-dialog').close();
      document.querySelector('[data-meta="purpose"]').focus();
    }catch(error){$('new-sop-error').textContent=error.message;}
  };
  $('new-button').onclick=async()=>{if(await askToLeave())beginNewSOP();};
  $('print-button').onclick=async()=>{await Promise.all([...$('sop-document').querySelectorAll('img')].map(image=>image.decode().catch(()=>{})));await document.fonts.ready;window.print();};
  $('library-button').onclick=async()=>{
    if(saving||navigatingToLibrary)return;
    await persist();
    if(!localSaved)return message('Your draft could not be kept in this browser. Save the SOP or download a backup before opening the library.',true);
    navigatingToLibrary=true;location.assign('./library.html');
  };
  window.addEventListener('pageshow',()=>{navigatingToLibrary=false;});
  $('files-button').onclick=()=>$('files-dialog').showModal();
  for(const button of document.querySelectorAll('[data-close]'))button.onclick=()=>$(button.dataset.close).close();
  $('download-button').onclick=()=>{
    const blob=new Blob([JSON.stringify({format:'northglenn-sop',version:1,document:doc},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=(doc.title||'SOP').replace(/[^a-zA-Z0-9-]/g,'-').slice(0,80)+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  $('import-file').onchange=async event=>{
    const file=event.target.files[0];if(!file)return;
    try{
      if(file.size>16000000)throw Error('Choose an SOP backup under 16 MB.');
      const backup=JSON.parse(await file.text());if(backup.format!=='northglenn-sop'||backup.version!==1)throw Error('Choose an SOP Creator backup.');
      const next=model.validate(backup.document);$('files-dialog').close();if(!await askToLeave())return;
      doc={...next,id:crypto.randomUUID(),revision:0};renderEditor();changed();message('Backup imported as a new SOP. Save it to add it to the library.');
    }catch(error){message('Import failed: '+error.message,true);}finally{event.target.value='';}
  };
  for(const view of ['edit','preview'])$(view+'-view').onclick=()=>{document.querySelector('.sop-workspace').dataset.view=view;$('edit-view').setAttribute('aria-pressed',String(view==='edit'));$('preview-view').setAttribute('aria-pressed',String(view==='preview'));requestAnimationFrame(fitWorkspace);};
  document.addEventListener('operations:before-navigate',event=>event.detail.waitUntil((async()=>{if(saving)return false;const allowed=await askToLeave();if(allowed){dirty=false;await draftQueue;await local('delete').catch(()=>{});}return allowed;})()));
  window.addEventListener('beforeunload',event=>{if((dirty||saving)&&!navigatingToLibrary){event.preventDefault();event.returnValue='';}});
  $('editor').inert=true;
  (async()=>{let recovered=false;try{const recovery=await local('get');if(recovery){doc=model.validate(recovery.doc);recovered=true;dirty=Boolean(recovery.dirty);localSaved=true;if(dirty)message('Restored your unfinished draft from this browser.');}}catch{message('Browser draft recovery is unavailable. Save your SOP to the library before leaving.',true);}finally{renderEditor();$('editor').inert=false;document.querySelector('main').inert=false;}
    const url=new URL(location.href),requested=url.searchParams.get('sop'),newSOP=url.searchParams.get('new')==='1',importSOP=url.searchParams.get('import')==='1';
    if(importSOP){url.searchParams.delete('import');history.replaceState(null,'',url);}
    if(requested||newSOP){
      url.searchParams.delete('sop');url.searchParams.delete('new');history.replaceState(null,'',url);
      if(!await askToLeave())return;
      if(newSOP){beginNewSOP();return;}
      try{doc=model.validate(await request('/api/sops/'+encodeURIComponent(requested)));dirty=false;sequence++;renderEditor();await persist();message('Opened saved SOP.');}
      catch(error){message(error.message,true);}
    }
    if(importSOP){$('files-dialog').showModal();$('import-file').focus();}
    else if(!requested&&!recovered)beginNewSOP();
  })();
})();
