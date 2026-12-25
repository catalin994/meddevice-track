import { useTeamInventory } from './useTeamInventory';
import React, { lazy, Suspense, useMemo, useState } from 'react';
import type { InventorySession } from './useInventory';
import Portal from './Portal';
import { Bell, ChartColumn, ScanLine, Gauge, ArrowUpRight, Download, CalendarDays } from 'lucide-react';
import { MedicalDevice, DeviceStatus, DEVICE_STATUS_RO, ROLE_LABELS, UserRole } from '../types';
import { Termen, ETICHETE } from '../services/termene';
import { servicePriority } from '../services/priority';
import { scrieTabel } from '../services/exportExcel';

const Scanner = lazy(() => import('./QRScanner'));
const tabs = [
  { title: 'Alerte', icon: Bell }, { title: 'Priorități service', icon: Gauge },
  { title: 'Inventariere QR', icon: ScanLine }, { title: 'Rapoarte', icon: ChartColumn }
];
const field = 'rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 max-w-full';
const action = 'rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-4 py-2.5 inline-flex items-center gap-2 disabled:opacity-50';
const row = 'w-full text-left flex items-center justify-between gap-3 p-3 border-b border-slate-100 text-sm hover:bg-blue-50';


interface Props {
  inventory: InventorySession;
  devices: MedicalDevice[];
  alerts: Termen[];
  role?: UserRole;
  canFinance: boolean;
  onSelectDevice?: (id: string) => void;
  onNavigate?: (view: 'INVENTORY' | 'PLANNER' | 'CONTROL') => void;
  onOpenFinance?: (tab: 'BUDGET' | 'CONTRACTS') => void;
  onOpenTasks?: () => void;
}

export default function Operations({ inventory, devices, alerts, role, canFinance, onSelectDevice, onNavigate, onOpenFinance, onOpenTasks }: Props) {
  const [tab, select] = useState(-1);
  const [kind, setKind] = useState('');
  const [late, setLate] = useState(false);
  const [dept, setDept] = useState('');
  const [status, setStatus] = useState('');
  const [scanner, scan] = useState(false);
  const {update, saved} = inventory;
  const [round, setRound] = useState('');
  const [code, setCode] = useState('');
  const team = useTeamInventory(inventory.userId,round,tab===2);
  const checked = round ? team.current?.checked ?? new Map<string,number>() : inventory.checked;
  const waiting = !!round && (!team.current || team.busy || !!team.error);
  const blocked = waiting || (!!round && role === 'VIZUALIZARE');
  const [writingPdf, setWritingPdf] = useState(false);
  const [manual, setManual] = useState('');
  const scanTime = (id: string) => new Date(checked.get(id)!).toLocaleString('ro-RO');
  const [message, notify] = useState('');
  const [showDone, toggleDone] = useState(false);
  const [withSerial, includeSerial] = useState(false);
  const [error, setError] = useState('');
  const overdue = alerts.filter(t => t.zile < 0).length;
  const filtered = alerts.filter(t => (!kind || kind === t.fel) && (!late || t.zile < 0));
  const scope = useMemo(() => devices.filter(d => !dept || d.department === dept), [devices, dept]);
  const active = useMemo(() => scope.filter(d => d.status !== DeviceStatus.RETIRED), [scope]);
  const ranked = useMemo(() => tab === 1 ? active.map(d => ({ d, ...servicePriority(d) }))
    .sort((a,b) => b.score - a.score) : [], [active, tab]);
  const done = active.filter(d => checked.has(d.id)).length;
  const report = tab === 2 ? active.filter(d => checked.has(d.id) === showDone)
    : scope.filter(d => !status || d.status === status);

  async function mark(raw: string, typed = false) {
    scan(false);
    if (blocked) return;
    const key = raw.trim().toLowerCase();
    const exact = !typed && devices.find(d => String(d.id) === raw.trim());
    const found = exact ? [exact] : devices.filter(d => key &&
      [d.id, d.serialNumber, ...(typed ? [d.inventoryNumber] : [])].some(v => String(v || '').trim().toLowerCase() === key));
    if (found.length !== 1) return notify(found.length ? 'Cod ambiguu. Verifică seria.' : 'Cod necunoscut.');
    const d = found[0];
    if (!active.includes(d)) return notify('Aparatul este casat sau aparține altei secții.');
    if (round && !checked.has(d.id) && !await team.write(d.id)) return notify('Verificarea nu a fost confirmată în cloud. Verifică lista și reîncearcă.');
    notify(d.name + (checked.has(d.id) ? ' · deja scanat' : ' · verificat'));
    if (!round && !checked.has(d.id)) update(new Map(checked).set(d.id, Date.now()));
    setManual('');
  }

  async function download() {
    setError('');
    const title = tab === 2 ? (showDone ? 'Verificate' : 'Neverificate') : 'Inventar';
    const timestamp = tab === 2 && showDone;
    const headers = ['Aparat', 'Nr. inventar', 'Departament', 'Stare', ...(withSerial ? ['Serie'] : []), ...(timestamp ? ['Verificat la'] : [])];
    try {
      await scrieTabel({ fisier: title, foaie: title, titlu: title,
        subtitlu: [tab === 2 && round ? 'Echipa ' + round : '',dept || 'Toate secțiile', new Date().toLocaleString('ro-RO')].filter(Boolean).join(' · '),
        coloane: headers.map(cap => ({ cap, latime: cap === 'Aparat' ? 42 : 26 })),
        randuri: report.map(d => [d.name, d.inventoryNumber || '', d.department || '', DEVICE_STATUS_RO[d.status] || d.status,
          ...(withSerial ? [d.serialNumber || ''] : []), ...(timestamp ? [scanTime(d.id)] : [])]) });
    } catch { setError('Exportul a eșuat. Încearcă din nou.'); }
  }

  return <section className="hardware-card rounded-2xl overflow-hidden">
    <div className="bg-gradient-to-r from-slate-950 via-blue-950 to-blue-800 text-white p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
      <div>
        <div className="flex items-center gap-2 text-xs font-medium text-blue-100">
          <CalendarDays size={15}/>{new Date().toLocaleDateString('ro-RO',{weekday:'long', day:'numeric', month:'long'})}
          {role && ' · ' + ROLE_LABELS[role]}
        </div>
        <h2 className="text-2xl font-bold tracking-tight mt-2">Situația echipamentelor</h2>
        <button onClick={() => {select(0); setLate(true); setKind('');}}
          className="text-sm text-blue-100 mt-1 hover:underline">
          {overdue ? overdue + (overdue === 1 ? ' termen depășit' : ' termene depășite') : 'Niciun termen depășit în alerte'}
        </button>
      </div>
      <div className="flex flex-wrap gap-2 text-sm font-semibold">
        <button className="bg-white/10 border border-white/25 rounded-xl px-4 py-2.5 hover:bg-white/20"
          onClick={() => onNavigate?.('INVENTORY')}>Inventar</button>
        <button className="bg-white text-blue-900 rounded-xl px-4 py-2.5 inline-flex items-center gap-2"
          onClick={() => role === 'CONTABIL' && canFinance ? onOpenFinance?.('BUDGET') :
            role === 'TEHNICIAN' ? onOpenTasks?.() : onNavigate?.('PLANNER')}>
          {role === 'CONTABIL' && canFinance ? 'Buget' : role === 'TEHNICIAN' ? 'Tichete service' : 'Calendar mentenanță'}
          <ArrowUpRight size={16}/>
        </button>
      </div>
    </div>
    <div className="grid grid-cols-2 md:grid-cols-4 gap-1 p-2">
      {tabs.map(({ title, icon: Icon }, i) => <button key={title} aria-expanded={tab === i}
        onClick={() => {select(tab === i ? -1 : i); setError('');}}
        className={'flex items-center justify-center gap-2 rounded-xl py-3 px-1 text-xs sm:text-sm font-semibold hover:bg-blue-50 ' +
          (tab === i ? 'bg-blue-50 text-blue-700' : 'text-slate-700')}>
        <Icon size={17} className="text-blue-600 shrink-0"/>{title}
        {i === 0 && <span className="bg-blue-100 text-blue-800 px-2 rounded-full">{alerts.length}</span>}
      </button>)}
    </div>
    {tab >= 0 && <div className="border-t border-slate-200 p-4 space-y-3 text-sm text-slate-700">
      <div className="flex flex-wrap gap-3 items-center">
        {tab === 0 ? <>
          <select className={field} aria-label="Tip alertă" value={kind} onChange={e => setKind(e.target.value)}>
            <option value="">Toate termenele</option>
            {Object.entries(ETICHETE).filter(([k]) => canFinance || k !== 'contract').map(([k,v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <label><input type="checkbox" checked={late} onChange={e => setLate(e.target.checked)}/> Doar depășite</label>
        </> : <select className={field} aria-label="Secție" value={dept} onChange={e => {setDept(e.target.value); notify('');}}>
          <option value="">Toate secțiile</option>
          {[...new Set(devices.map(d => d.department).filter(Boolean))].sort().map(v => <option key={v}>{v}</option>)}
        </select>}
        {tab === 2 && <button className={action} disabled={!active.length || blocked} onClick={() => scan(true)}><ScanLine size={16}/> Scanează QR</button>}
        {tab === 3 && <select className={field} aria-label="Stare aparat" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">Toate stările</option>
          {Object.values(DeviceStatus).map(v => <option key={v} value={v}>{DEVICE_STATUS_RO[v]}</option>)}
        </select>}
        {tab === 3 && <button className={action} disabled={writingPdf || !report.length} onClick={async ()=>{
          setWritingPdf(true);setError('');
          try {
            const scope = [dept||'Toate secțiile',status ? DEVICE_STATUS_RO[status as DeviceStatus] : 'Toate stările'].join(' · ');
            await (await import('../services/managementPdf')).managementPdf(report,scope);
          } catch {setError('Raportul PDF nu a putut fi generat.');} finally {setWritingPdf(false);}
        }}>{writingPdf?'Se generează…':'PDF conducere'}</button>}
        {tab >= 2 && <>
          <label><input type="checkbox" checked={withSerial} onChange={e => includeSerial(e.target.checked)}/> Include seria</label>
          <button disabled={!report.length || (tab===2 && waiting)} className={action} onClick={download}><Download size={16}/> Excel ({report.length})</button>
        </>}
      </div>
      {error && <p role="alert">{error}</p>}
      {tab === 1 && <p>Scor orientativ pentru planificare, fără valoare clinică. Defect +40, mentenanță documentată restantă +30, reparații +5 fiecare (max. 20), vechime de la achiziție ≥10 ani +10. Datele lipsă nu adaugă puncte.</p>}
      {tab === 2 && <>
        {team.available && <div className="rounded-xl p-3 bg-blue-50 space-y-2">
          {round ? <>
            <div className="flex items-center flex-wrap gap-3">
              <strong className="break-all">Runda echipei · {round}</strong>
              <button disabled={team.busy} className="underline" onClick={team.refresh}>Actualizează</button>
              <button disabled={team.busy} className="underline" onClick={()=>{setRound('');notify('');setManual('');}}>Revino la personal</button>
            </div>
            <p role="status">{team.error || (team.busy?'Se salvează…':!team.current?'Se sincronizează…':'Actualizare la 15 secunde. Pentru o rundă nouă folosiți alt cod.')}</p>
          </> : <>
            <p>Inventariere în echipă · folosiți același cod de rundă în unitate. Lista personală rămâne separată.</p>
            <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(/^[A-Z0-9-]{3,32}$/.test(code)){setRound(code);notify('');setManual('');toggleDone(false);}}}>
              <input aria-label="Cod rundă" className={field} placeholder="Ex. ATI-2026" maxLength={32} value={code}
                onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g,''))}/>
              <button disabled={code.length<3} className={action}>Intră în rundă</button>
            </form>
          </>}
        </div>}
        {!waiting && <p>Verificate {done} din {active.length} · Aparatele casate sunt excluse.</p>}
        {!round && (saved ? <p>Progres salvat în acest browser pentru contul tău. Reia inventarierea pentru a începe o rundă nouă.</p>
          : <p role="alert">Salvarea locală nu este confirmată. Exportă lista înainte să închizi aplicația.</p>)}
        <form className="flex flex-wrap gap-2" onSubmit={e => {e.preventDefault(); mark(manual, true);}}>
          <input className={field} aria-label="Serie sau număr de inventar" placeholder="Serie sau nr. inventar"
            value={manual} onChange={e => setManual(e.target.value)} />
          <button className={action} disabled={!manual.trim() || blocked}>Confirmă manual</button>
        </form>
        <progress className="w-full accent-blue-600" value={done} max={active.length || 1}/>
        <div className="flex flex-wrap gap-3 items-center">
          <select aria-label="Rezultat inventariere" className={field} value={Number(showDone)} onChange={e => toggleDone(e.target.value === '1')}>
            <option value="0">Neverificate</option><option value="1">Verificate</option>
          </select>
          {!round && <button disabled={!checked.size} className="underline" onClick={() => {
            if (confirm('Ștergi verificările personale din toate secțiile de pe acest dispozitiv?')) { update(new Map()); notify(''); }
          }}>Reia inventarierea</button>}
          <span role="status">{message}</span>
        </div>
      </>}
      <div className="max-h-80 overflow-y-auto [overflow-wrap:anywhere]">
        {tab === 0 && filtered.map((t,i) => <button key={i} className={row}
          onClick={() => t.deviceId ? onSelectDevice?.(t.deviceId) : onOpenFinance?.('CONTRACTS')}>
          <span><b>{t.subiect}</b><br/>{t.eticheta} · {t.detaliu}</span>
          <span className={'shrink-0 font-semibold ' + (t.zile < 0 ? 'text-red-700' : 'text-amber-700')}>{t.data}</span>
        </button>)}
        {tab === 1 && ranked.map(({d, score, reasons}) => <button key={d.id} className={row} onClick={() => onSelectDevice?.(d.id)}>
          <span><b>{d.name} · {d.inventoryNumber || d.serialNumber}</b><br/>{reasons.join(' · ') || 'Fără factori înregistrați'}</span>
          <b className="text-blue-700 shrink-0">{score} / 100</b>
        </button>)}
        {tab >= 2 && !(tab===2 && waiting) && report.map(d => <div key={d.id} className={row}><span>{d.name} · {d.inventoryNumber} {withSerial && d.serialNumber}</span><span>{d.department}</span>
          {tab === 2 && showDone && <div className="text-right text-xs">
            {scanTime(d.id)}
            {(!round || team.current?.mine.has(d.id)) && <button disabled={blocked} className="block ml-auto mt-1 text-blue-700 underline" onClick={async () => {
              if(round) {
                notify(await team.write(d.id,true) ? 'Verificarea ta a fost anulată.' : 'Anularea nu a fost confirmată.');
                return;
              }
              const next = new Map(checked);
              next.delete(d.id);
              update(next);
              notify(d.name + ' · verificare anulată');
            }}>Anulează verificarea</button>}
          </div>}
        </div>)}
        {!(tab===2 && waiting) && !(tab === 0 ? filtered : tab === 1 ? ranked : report).length && <p>Niciun rezultat pentru selecția curentă.</p>}
      </div>
    </div>}
    {scanner && <Suspense fallback={<p>Se deschide camera…</p>}><Portal><Scanner onScan={mark} onClose={() => scan(false)}/></Portal></Suspense>}
  </section>;
}
