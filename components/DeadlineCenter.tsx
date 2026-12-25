import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { Contract, MedicalDevice } from '../types';
import { termeneleTuturor, termeneDeUrmarit } from '../services/termene';
import { checks } from '../services/compliance';
import { scrieTabel } from '../services/exportExcel';
import Portal from './Portal';

type Props = { devices: MedicalDevice[]; contracts: Contract[]; userId: string; finance: boolean;
  onDevice: (d: MedicalDevice) => void; onContracts: () => void };
const input = 'max-w-full rounded-xl border border-slate-200 bg-white p-2.5 text-sm text-slate-800';
export default function DeadlineCenter({devices,contracts,userId,finance,onDevice,onContracts}:Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [day, tick] = useState(new Date().toDateString());
  useEffect(() => {
    const timer = setInterval(() => tick(new Date().toDateString()),60000);
    return () => clearInterval(timer);
  },[]);
  const [central, setCentral] = useState(false);
  const [filter,setFilter] = useState('');
  const [dept,setDept] = useState('');
  const [kind,setKind] = useState('');
  const [query,search] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const key = 'biomedic:read:'+userId;
  const [read,setRead] = useState<Set<string>>(() => {
    try {return new Set(JSON.parse(localStorage.getItem(key) || '[]'));} catch {return new Set();}
  });
  const notices = useMemo(() => {
    const all = finance ? [...new Map([...devices.flatMap(d => d.contracts || []),...contracts].map(c=>[c.contractNumber,c])).values()] : [];
    return termeneDeUrmarit(termeneleTuturor(devices,all)).map(t => ({...t,
      id:JSON.stringify([t.deviceId || t.detaliu,t.fel,t.data,t.zile<0?'late':t.zile===0?'today':'soon'])}));
  },[devices,contracts,finance,day]);
  const unseen = notices.filter(t => !read.has(t.id));
  const controls = useMemo(()=>checks(devices),[devices,day]);
  const match = (fields:unknown[]) => fields.join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const shown = notices.filter(t => (!filter || (filter==='new' ? !read.has(t.id) : filter==='late' ? t.zile<0 : t.zile>=0 && t.zile<=7))
    && match([t.subiect,t.eticheta,t.detaliu]));
  const rows = !central ? [] : controls.filter(r => (!filter || r.state===filter) && (!kind || kind===r.type) &&
    (!dept || dept===r.device.department) && match([r.device.name,r.device.inventoryNumber,r.device.serialNumber]));
  function seen(ids:string[]) {
    const updated = new Set([...read,...ids]);
    const current = new Set(notices.filter(t=>updated.has(t.id)).map(t=>t.id));
    setRead(current);
    try {localStorage.setItem(key,JSON.stringify([...current]));} catch {setError('Citirea este memorată doar temporar.');}
  }
  async function download(pdf:boolean) {
    setBusy(true);setError('');
    try {
      const scope=[dept || 'Toate secțiile',kind || 'Metrologie și CNCAN',filter,query].filter(Boolean).join(' · ');
      if (pdf) await (await import('../services/managementPdf')).managementPdf([],scope,rows);
      else await scrieTabel({fisier:'Verificari',foaie:'Verificări',titlu:'Metrologie și CNCAN',subtitlu:scope,
        coloane:['Aparat','Nr. inventar','Serie','Secție','Verificare','Expirare','Zile rămase','Situație'].map(cap=>({cap,latime:26})),
        randuri:rows.map(({device:d,type,date,days,state})=>[d.name,d.inventoryNumber||'',d.serialNumber,d.department,type,date||'',days??'',state])});
    } catch {setError('Nu s-a putut genera raportul. Reîncearcă.');} finally {setBusy(false);}
  }
  return <>
    <button className="relative shrink-0 rounded-xl p-2.5 text-blue-700 bg-blue-50" aria-label={'Notificări · '+unseen.length+' necitite'}
      title="Notificări și verificări" onClick={()=>dialog.current?.showModal()}>
      <Bell size={20}/>{!!unseen.length && <span className="absolute -top-1 -right-1 bg-red-600 text-white rounded-full text-[10px] font-bold px-1.5">{unseen.length>99?'99+':unseen.length}</span>}
    </button>
    <Portal><dialog ref={dialog} aria-label="Centru de notificări" className="m-auto w-[min(94vw,760px)] max-h-[90dvh] rounded-2xl bg-white text-slate-800 shadow-xl backdrop:bg-slate-950/50">
      <div className="flex flex-col max-h-[88dvh]">
        <div className="p-3 sm:p-5 space-y-3 border-b border-slate-200">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold text-lg">{central?'Metrologie și CNCAN':'Centru de notificări'}</h2>
            <button aria-label="Închide notificările" onClick={()=>dialog.current?.close()} className="p-2"><X size={20}/></button>
          </div>
          <div className="flex text-xs sm:text-sm bg-slate-100 p-1 rounded-xl">
            {['Notificări','Centralizator'].map((v,i)=><button key={v} aria-pressed={central===!!i}
              className={'flex-1 rounded-lg py-2 font-semibold '+(central===!!i?'bg-blue-600 text-white':'text-slate-700')}
              onClick={()=>{setCentral(!!i);setFilter('');search('');setError('');}}>{v}</button>)}
          </div>
          <div className="flex flex-wrap gap-2">
            <input type="search" aria-label="Caută în centru" placeholder={central?'Aparat, inventar sau serie':'Caută în notificări'} className={input+' min-w-0 flex-auto'} value={query} onChange={e=>search(e.target.value)}/>
            <select className={input} aria-label="Filtrează situația" value={filter} onChange={e=>setFilter(e.target.value)}>
              <option value="">Toate</option>
              {central ? ['Expirat','Expiră curând','Dată lipsă sau invalidă','În termen'].map(v=><option key={v}>{v}</option>) :
                <><option value="new">Necitite</option><option value="late">Depășite</option><option value="week">Azi și următoarele 7 zile</option></>}
            </select>
            {central && <>
              <select aria-label="Tip verificare" className={input} value={kind} onChange={e=>setKind(e.target.value)}><option value="">Ambele tipuri</option><option>Metrologie</option><option>CNCAN</option></select>
              <select aria-label="Secția aparatului" className={input} value={dept} onChange={e=>setDept(e.target.value)}><option value="">Toate secțiile</option>
                {[...new Set(controls.map(r=>r.device.department).filter(Boolean))].sort().map(v=><option key={v}>{v}</option>)}</select>
            </>}
          </div>
          <div className="flex items-center flex-wrap gap-3 text-sm font-semibold text-blue-700">
            <span className="mr-auto text-slate-600">{central?rows.length:shown.length} rezultate</span>
            {central ? ['Excel','PDF'].map(v=><button key={v} className="disabled:opacity-40" disabled={!rows.length||busy} onClick={()=>download(v==='PDF')}>{v}</button>) :
              <button onClick={()=>seen(shown.map(t=>t.id))}>Marchează ca citite</button>}
          </div>
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="overflow-auto divide-y divide-slate-100 text-sm">
          {central ? rows.map(({device:d,type,state,date,days})=><button key={d.id+type} onClick={()=>{dialog.current?.close();onDevice(d)}}
            className="w-full text-left p-4 hover:bg-blue-50 flex flex-wrap gap-2 justify-between">
            <span className="break-words min-w-0"><b>{d.name}</b> · {d.inventoryNumber||d.serialNumber}<br/>{d.department} · {type}</span>
            <span className={days==null||days<0?'text-red-700':state==='În termen'?'text-emerald-700':'text-amber-700'}>{state} · {date||'—'}</span>
          </button>) : shown.map((t,i)=><button key={t.id+i} onClick={()=>{
            seen([t.id]);dialog.current?.close();
            const d=devices.find(d=>d.id===t.deviceId);
            if(d) onDevice(d); else if(finance && t.fel==='contract') onContracts();
          }} className={'w-full text-left p-4 flex flex-wrap justify-between gap-2 '+(read.has(t.id)?'':'bg-blue-50')}>
            <span className="min-w-0 break-words"><b>{!read.has(t.id)&&'● '}{t.subiect}</b><br/>{t.eticheta} · {t.detaliu}</span>
            <span className={t.zile<0?'text-red-700':'text-amber-700'}>{t.data} · {t.zile<0?'Depășit':t.zile===0?'Azi':'În '+t.zile+' zile'}</span>
          </button>)}
          {!(central?rows:shown).length && <p className="p-5">Niciun rezultat pentru selecția curentă.</p>}
        </div>
      </div>
    </dialog></Portal>
  </>;
}
