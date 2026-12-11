/* Controle mensal de parcelamentos — ALB */
const Parcelamentos = (() => {
 const tipos = [
 ['pmcg','PMCG','Prefeitura Municipal de Campo Grande'],
 ['estado','ESTADO','Parcelamento de débitos estaduais'],
 ['sn_convenc','S.N CONVENC.','Simples Nacional – Parcelamento Convencional'],
 ['sn_pert','S.N - PERT','Simples Nacional – Programa Especial de Regularização Tributária'],
 ['relp_sn','RELP - S.N','Programa de Reescalonamento do Pagamento de Débitos do Simples Nacional'],
 ['rfb_demais','RFB DEMAIS DEB SIMPLIF','Receita Federal – Demais Débitos – Parcelamento Simplificado'],
 ['rfb_inss','RFB INSS - SIMPLIF','Receita Federal – INSS – Parcelamento Simplificado'],
 ['pgfn_sn','PGFN - S.N','Procuradoria-Geral da Fazenda Nacional – Simples Nacional'],
 ['pgfn_demais','PGFN - DEMAIS IMPOSTOS','Procuradoria-Geral da Fazenda Nacional – Demais Impostos'],
 ['pgfn_inss','PGFN - INSS','Procuradoria-Geral da Fazenda Nacional – INSS'],
 ['pgfn_pf','PGFN - PF','Procuradoria-Geral da Fazenda Nacional – Pessoa Física']];
 async function api(path, opts={}) {
  const r=await fetch(API_URL+path,{credentials:'include',...opts});
  const d=await r.json(); if(!r.ok) throw new Error(d.erro||'Falha na consulta'); return d;
 }
 const query=(e,c,m)=>new URLSearchParams({empresaId:e.id,competencia:c,...(m?{modalidade:m}:{})});
 const aplicaveis=e=>tipos.filter(([id])=>!(id==='pmcg'&&e.tipoTributacao==='Comércio')&&!(id==='estado'&&e.tipoTributacao==='Serviço'));
 async function carregar(e,c){
  if(!e.controleParcelamentos)return [];
  try {const d=await api('/api/parcelamentos?'+query(e,c)); if(!Array.isArray(d)||aplicaveis(e).some(([id])=>!d.some(x=>x.modalidade===id)))throw Error('Resposta incompleta'); return d.filter(x=>aplicaveis(e).some(([id])=>id===x.modalidade));} catch(err){console.error(err);return null;}
 }
 function resumo(d,e){return d===null?{erro:true,total:e?aplicaveis(e).length:11,feitos:0}:{total:d.filter(x=>!x.nao_se_aplica).length,feitos:d.filter(x=>!x.nao_se_aplica&&x.concluido&&x.valor.trim()).length};}
 function el(tag,text){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
 function montar(host,e,c,d,atualizar){
  const r=resumo(d,e);const heading=el('div',`Parcelamentos · ${r.erro?'Indisponível':r.feitos+'/'+r.total}`);heading.style.cssText='padding:14px 22px;border-top:1px solid var(--line);font-weight:600;color:var(--ink-2)';host.append(heading);
  if(d===null){const b=el('button','Tentar novamente');b.className='btn btn-secondary';b.onclick=atualizar;host.append(b);return;}
  function dialog(title,description){const dlg=el('dialog');dlg.style.width='min(460px, calc(100% - 32px))';const h=el('h2',title);dlg.append(h,el('p',description));document.body.append(dlg);dlg.addEventListener('close',()=>dlg.remove(),{once:true});return dlg;}
  function button(text,cls){const b=el('button',text);b.type='button';b.className=cls;return b;}
  for(const [id,nome,full] of aplicaveis(e)){
   const row=d.find(x=>x.modalidade===id);const box=el('div');box.className='checklist-item'+(row.concluido?' feito':'');box.style.cursor='pointer';
   const check=el('input');check.type='checkbox';check.className='checkbox-custom';check.checked=!!row.concluido;check.setAttribute('aria-label','Editar '+nome);box.append(check);
   const title=el('span',nome);title.className='checklist-nome';title.title=full;box.append(title);
   if(row.nao_se_aplica){const tag=el('span','N/A');tag.className='tag';box.append(tag);}else if(row.valor){const tag=el('span',row.valor);tag.className='tag';tag.title=row.valor;tag.style.cssText='max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';box.append(tag);}
   const hist=button('','icone-btn hist-btn');hist.title='Ver histórico';hist.setAttribute('aria-label','Ver histórico de '+nome);hist.innerHTML='<svg class="i"><use href="#i-history"/></svg>';box.append(hist);host.append(box);
   function editar(){
    const dlg=dialog(nome,full);const field=el('div');field.className='grupo-form';field.style.marginTop='16px';const label=el('label','Dados do parcelamento');label.htmlFor='par-valor';const input=el('textarea');input.id='par-valor';input.rows=3;input.maxLength=10000;input.value=row.valor||'';input.placeholder='Número, vencimento, observações...';input.style.cssText='width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--line-forte);border-radius:10px;background:var(--surface);color:var(--ink);font:inherit;resize:vertical';field.append(label,input);const aviso=el('small');aviso.style.cssText='display:block;margin-top:6px;color:var(--ink-2)';field.append(aviso);dlg.append(field);
    const controls=el('div');controls.style.cssText='display:flex;flex-wrap:wrap;gap:16px;margin-top:16px';dlg.append(controls);
    function option(name,value){const l=el('label');l.style.cssText='display:flex;align-items:center;gap:8px;cursor:pointer';const x=el('input');x.type='checkbox';x.className='checkbox-custom';x.checked=!!value;x.style.cssText='width:22px;height:22px;flex:none;margin:0';l.append(x,document.createTextNode(name));controls.append(l);return x;}
    const feito=option('Concluído',row.concluido),na=option('Não se aplica',row.nao_se_aplica);
    const msg=el('p');msg.setAttribute('role','alert');dlg.append(msg);const actions=el('div');actions.className='botoes-form';actions.style.marginTop='24px';const cancel=button('Cancelar','btn btn-secondary'),save=button('Confirmar','btn btn-primary');actions.append(cancel,save);dlg.append(actions);let busy=false;
    function refresh(){input.disabled=busy||na.checked;feito.disabled=busy||na.checked||!input.value.trim();na.disabled=busy;cancel.disabled=save.disabled=busy;aviso.textContent=input.value.trim()&&!feito.checked&&!na.checked?'A informação será salva, mas não será contabilizada enquanto não marcar Concluído.':'';}
    input.oninput=()=>{feito.checked=false;refresh();};feito.onchange=refresh;na.onchange=()=>{feito.checked=false;refresh();};cancel.onclick=()=>dlg.close();dlg.addEventListener('cancel',ev=>{if(busy)ev.preventDefault();});
    save.onclick=async()=>{if(busy)return;busy=true;refresh();try{await api('/api/parcelamentos',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({empresaId:e.id,competencia:c,modalidade:id,valor:input.value,concluido:feito.checked,nao_se_aplica:na.checked,versao:row.versao})});dlg.close();toast('Parcelamento salvo.');atualizar();}catch(err){msg.textContent=err.message;toast(err.message,true);}finally{busy=false;refresh();}};
    refresh();dlg.showModal();
   }
   check.onclick=ev=>{ev.preventDefault();ev.stopPropagation();editar();};box.onclick=editar;
   hist.onclick=async ev=>{ev.stopPropagation();try{const logs=await api('/api/parcelamentos/historico?'+query(e,c,id));const dlg=dialog('Histórico',nome);const list=el('div');list.className='hist-lista';if(!logs.length)list.append(el('p','Nenhum registro nesta competência.'));for(const l of logs){const item=el('div');item.className='hist-item';const body=el('div');body.className='hist-corpo';body.append(el('strong',l.usuario_nome||'—'),el('div',`${l.campo}: ${l.valor_anterior??'—'} → ${l.valor_novo??'—'}`));const date=el('small',formatarDataHora(l.criado_em));date.className='hist-quando';body.append(date);item.append(body);list.append(item);}dlg.append(list);const actions=el('div');actions.className='botoes-form';const close=button('Fechar','btn btn-secondary');close.onclick=()=>dlg.close();actions.append(close);dlg.append(actions);dlg.showModal();}catch(err){toast(err.message,true);}};
  }
 }
 return {carregar,resumo,montar};
})();
