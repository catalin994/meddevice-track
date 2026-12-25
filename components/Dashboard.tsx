
import Operations, { type InventorySession } from './Operations';
import type { UserRole } from '../types';
import React, { useMemo, Suspense, lazy } from 'react';
import { MedicalDevice, DeviceStatus, MedicalTask, TaskStatus, TaskPriority, DEVICE_STATUS_RO, TASK_PRIORITY_RO, TASK_STATUS_RO, Contract, Referat, ReferatStatus, REFERAT_STATUS_RO, FoundationDoc, referatTotal, normaliseDeviceStatus, AuditEntry } from '../types';
import { Activity, AlertTriangle, CheckCircle, Wrench, CheckSquare, Clock, ShieldCheck, CalendarClock, FileSignature, PackagePlus, FolderOpen } from 'lucide-react';
import { termeneleTuturor, termeneDeUrmarit, metrologieExpirata, metrologieNecunoscuta, areDovadaVerificarii, mentenantaNeconfirmata, Termen, FelTermen } from '../services/termene';
import { situatiaHartiilor } from '../services/dosarAparat';

const DashboardCharts = lazy(() => import('./DashboardCharts'));
const SituatieBuletine = lazy(() => import('./SituatieBuletine'));

interface DashboardProps {
  inventory: InventorySession;
  role?: UserRole;
  onNavigate?: (view: 'INVENTORY' | 'PLANNER' | 'CONTROL') => void;
  devices: MedicalDevice[];
  tasks: MedicalTask[];
  /** Referatele de necesitate, pentru starea lor pe Panou. */
  referate?: Referat[];
  /** Contractele din registrul propriu; cele de pe aparate se adauga la ele. */
  contracteRegistru?: Contract[];
  /** Documentele de fundamentare, pentru situatia hartiilor pe aparate. */
  foundationDocs?: FoundationDoc[];
  /** Fara drept pe Financiar, cele doua sectiuni nu au ce cauta pe Panou. */
  canFinance?: boolean;
  /** Jurnalul, pentru aparatele introduse inainte sa existe data de introducere. */
  auditEntries?: AuditEntry[];
  onSelectDevice?: (id: string) => void;
  /** Ducerea la lista intreaga de tichete, cand cele de pe Panou nu ajung. */
  onOpenTasks?: () => void;
  /** Ducerea in Financiar, la referate sau la contracte. */
  onOpenFinance?: (tab: 'REFERATE' | 'CONTRACTS' | 'BUDGET') => void;
}

/** Cate zile mai sunt pana la o data, negativ daca a trecut. */
const zilePanaLa = (data?: string): number | null => {
  if (!data) return null;
  const t = new Date(data).getTime();
  if (Number.isNaN(t)) return null;
  return Math.ceil((t - Date.now()) / 86400000);
};

const lei = (n: number) => n.toLocaleString('ro-RO', { maximumFractionDigits: 0 });

/** Cate zile au trecut de la o data, in cuvinte. */
const deCand = (iso: string): string => {
  const zile = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (zile <= 0) return 'azi';
  if (zile === 1) return 'ieri';
  if (zile < 7) return `acum ${zile} zile`;
  if (zile < 14) return 'acum o saptamana';
  if (zile < 31) return `acum ${Math.floor(zile / 7)} saptamani`;
  if (zile < 62) return 'acum o luna';
  return `acum ${Math.floor(zile / 30)} luni`;
};

/** Urgentele intai, si la aceeasi urgenta cel deschis mai de curand. */
const RANG_PRIORITATE: Record<TaskPriority, number> = {
  [TaskPriority.CRITICAL]: 0,
  [TaskPriority.HIGH]: 1,
  [TaskPriority.MEDIUM]: 2,
  [TaskPriority.LOW]: 3,
};

/** Cate tichete incap pe Panou fara sa impinga restul paginii afara. */
const TICHETE_PE_PANOU = 8;

const Dashboard: React.FC<DashboardProps> = ({
  devices, tasks, referate = [], contracteRegistru = [], foundationDocs = [], canFinance = false,
  inventory, role, onNavigate, auditEntries = [], onSelectDevice, onOpenTasks, onOpenFinance,
}) => {
  
  const statusData = useMemo(() => {
    const counts = {
      [DeviceStatus.ACTIVE]: 0,
      [DeviceStatus.MAINTENANCE]: 0,
      [DeviceStatus.BROKEN]: 0,
      [DeviceStatus.RETIRED]: 0,
    };
    // Prin normalizare: o stare venita dintr-un import nu mai deschide un cos al
    // ei, cu numaratoarea pornita de la undefined — adica "NaN" sub grafic.
    devices.forEach(d => counts[normaliseDeviceStatus(d.status)]++);
    return Object.entries(counts).map(([name, value]) => ({ name: DEVICE_STATUS_RO[name as DeviceStatus], value }));
  }, [devices]);

  const pendingTasks = useMemo(() => tasks.filter(t => t.status !== TaskStatus.COMPLETED).length, [tasks]);
  const criticalTasks = useMemo(() => tasks.filter(t => t.priority === TaskPriority.CRITICAL && t.status !== TaskStatus.COMPLETED).length, [tasks]);

  /*
   * Tichetele deschise, toate.
   *
   * Panoul arata pana acum doar tichetele critice si ridicate, sub numele
   * "Interventii prioritare" — restul, adica majoritatea muncii de peste zi, se
   * vedeau doar daca intrai in Tichete service. Cine deschidea dimineata
   * aplicatia isi vedea aparatura, termenele si mentenanta, dar nu si ce a
   * lasat in lucru ieri. Acum sunt toate aici, cu urgentele primele.
   */
  const tichete = useMemo(() =>
    tasks
      .filter(t => t.status !== TaskStatus.COMPLETED)
      .slice()
      .sort((a, b) =>
        (RANG_PRIORITATE[a.priority] ?? 9) - (RANG_PRIORITATE[b.priority] ?? 9) ||
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    [tasks]
  );

  /*
   * Mentenantele programate, dar numai cele sustinute de o hartie.
   *
   * Fara filtrul de mai jos, cifra numara datele mostenite dintr-un import:
   * aparate cu "urmatoarea mentenanta" trecuta cu ani in urma, la care nimeni
   * n-a umblat vreodata. O suta de intarzieri false fac cifra sa nu mai
   * insemne nimic.
   */
  const upcomingMaintenance = useMemo(() => {
    const today = new Date();
    const nextMonth = new Date();
    nextMonth.setMonth(today.getMonth() + 1);
    
    return devices
      .filter(d => d.nextMaintenanceDate && areDovadaVerificarii(d))
      .map(d => ({
        ...d,
        daysRemaining: Math.ceil((new Date(d.nextMaintenanceDate!).getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
      }))
      .filter(d => d.daysRemaining <= 30 && d.daysRemaining >= -7) // Show up to 30 days in future and 7 days in past
      .sort((a, b) => a.daysRemaining - b.daysRemaining);
  }, [devices]);

  /**
   * Termenele care se apropie: metrologie, garantie, contracte, CNCAN.
   *
   * Contractele stau in doua locuri: in registrul propriu si inauntrul
   * aparatelor pe care le acopera. Se string la un loc, cate unul pe numar —
   * acelasi contract acopera de obicei mai multe aparate, si altfel ar fi
   * numarat de fiecare data.
   */
  const contracte = useMemo(() => Array.from(new Map<string, Contract>(
    [...contracteRegistru, ...devices.flatMap(d => d.contracts || [])]
      .map(c => [c.contractNumber, c])).values()), [devices, contracteRegistru]);
  const alerts = useMemo(() => termeneDeUrmarit(termeneleTuturor(devices, canFinance ? contracte : [])),
    [devices, contracte, canFinance]);
  const termene = useMemo(
    () => alerts
      .filter(t => t.fel !== 'mentenanta' && t.fel !== 'metrologie' && t.fel !== 'cerere'),
    [alerts]);
  const metrologieRea = useMemo(() => metrologieExpirata(devices), [devices]);
  const metrologieGoala = useMemo(() => metrologieNecunoscuta(devices), [devices]);

  const defecte = useMemo(
    () => devices.filter(d => d.status === DeviceStatus.BROKEN).length, [devices]);
  const sectii = useMemo(
    () => new Set(devices.map(d => (d.department || '').trim()).filter(Boolean)).size, [devices]);
  const intarziate = useMemo(
    () => upcomingMaintenance.filter(d => d.daysRemaining < 0).length, [upcomingMaintenance]);
  /** Aparatele cu o data de mentenanta pe care nimic n-o sustine. */
  const neconfirmate = useMemo(() => mentenantaNeconfirmata(devices), [devices]);

  /*
   * Starea referatelor.
   *
   * Un referat trece prin patru maini pana ajunge comanda, si intre ele sta.
   * Cel depus si neaprobat e cel care blocheaza achizitia, si tocmai el nu se
   * vedea de nicaieri fara sa intri in Financiar si sa deschizi tabul.
   */
  const stareReferate = useMemo(() => {
    const pe: Record<ReferatStatus, Referat[]> = {
      [ReferatStatus.DRAFT]: [], [ReferatStatus.SUBMITTED]: [],
      [ReferatStatus.APPROVED]: [], [ReferatStatus.REJECTED]: [],
      [ReferatStatus.CLOSED]: [],
    };
    referate.forEach(r => { (pe[r.status] || pe[ReferatStatus.DRAFT]).push(r); });
    // Ce e inca in circuit: tot ce nu s-a inchis si nu s-a respins.
    const inLucru = [...pe[ReferatStatus.DRAFT], ...pe[ReferatStatus.SUBMITTED], ...pe[ReferatStatus.APPROVED]]
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    return {
      pe,
      inLucru,
      // Valoarea din referatele care inca asteapta ceva de la cineva.
      valoare: inLucru.reduce((s, r) => s + referatTotal(r.items), 0),
      moneda: referate[0]?.currency || 'RON',
    };
  }, [referate]);

  /*
   * Starea contractelor.
   *
   * Contractul n-are un camp "stare" — starea lui e data de data de sfarsit.
   * Trei cosuri: expirat (aparatele au ramas fara service), aproape expirat
   * (mai e timp de prelungire, dar nu mult) si in derulare.
   */
  const stareContracte = useMemo(() => {
    const expirate: Contract[] = [], apropiate: Contract[] = [], active: Contract[] = [], faraTermen: Contract[] = [];
    contracte.forEach(c => {
      const z = zilePanaLa(c.endDate);
      if (z === null) faraTermen.push(c);
      else if (z < 0) expirate.push(c);
      else if (z <= 90) apropiate.push(c);
      else active.push(c);
    });
    const cuZile = (l: Contract[]) => l
      .map(c => ({ c, zile: zilePanaLa(c.endDate) ?? 0 }))
      .sort((a, b) => a.zile - b.zile);
    return {
      expirate, apropiate, active, faraTermen,
      // Cele care cer o hotarare: intai cele deja expirate.
      deUrmarit: [...cuZile(expirate), ...cuZile(apropiate)],
      // Cat se plateste pe an pentru contractele care inca tin.
      valoareActiva: [...active, ...apropiate].reduce((s, c) => s + (c.annualCost || 0), 0),
    };
  }, [contracte]);

  /*
   * Ultimele aparate introduse in evidenta.
   *
   * Data se ia de pe aparat, unde exista. Aparatele introduse inainte sa existe
   * campul n-o au — pentru ele se cauta in jurnal intrarea de creare, care
   * spune si cine le-a adaugat. Un aparat fara nici una nici alta nu se afiseaza
   * cu o data inventata: pur si simplu nu apare aici, fiind oricum mai vechi
   * decat oricare dintre cele care au una.
   *
   * Nu se ia data achizitiei: un aparat cumparat in 2011 si introdus in evidenta
   * saptamana trecuta e exact ce se cauta aici, si dupa data achizitiei ar fi
   * ultimul din lista.
   */
  const introduseRecent = useMemo(() => {
    const dinJurnal = new Map<string, { data: string; cine?: string }>();
    for (const e of auditEntries) {
      if (e.action !== 'create' || e.entity !== 'device' || !e.entityId) continue;
      const stiut = dinJurnal.get(e.entityId);
      // Daca acelasi aparat are mai multe intrari de creare — o stergere si o
      // punere la loc — conteaza cea dintai.
      if (!stiut || e.timestamp < stiut.data) dinJurnal.set(e.entityId, { data: e.timestamp, cine: e.userName });
    }
    return devices
      .map(d => {
        const j = dinJurnal.get(d.id);
        const data = d.createdAt || j?.data;
        if (!data) return null;
        return { device: d, data, cine: j?.cine as string | undefined };
      })
      .filter((x): x is { device: MedicalDevice; data: string; cine: string | undefined } => x !== null)
      .sort((a, b) => b.data.localeCompare(a.data))
      .slice(0, 8);
  }, [devices, auditEntries]);

  /*
   * Cate aparate au hartia lor, si cate n-au.
   *
   * Referatul stie pentru ce aparate a fost scris; documentul de fundamentare
   * stie referatul pe care il sustine. Deci un aparat are dosarul complet cand e
   * pe un referat care are cel putin un document — si asta nu se putea vedea
   * nicaieri, nici pe aparat, nici la un loc.
   */
  const hartii = useMemo(
    () => situatiaHartiilor(devices, referate, foundationDocs),
    [devices, referate, foundationDocs]);

  return (
    <div className="space-y-5 animate-slide-up">
      <Operations {...{inventory, devices, alerts, role, canFinance, onSelectDevice, onNavigate, onOpenFinance, onOpenTasks}} />
      {/*
        Sase cifre, sase coloane pe ecran lat. Erau cinci, si a sasea ramanea
        singura pe un rand nou — un cartonas orfan cat un sfert de ecran. Pe
        telefon stau doua pe rand: una sub alta insemna sase ecrane de derulat
        pana la primul lucru care cere ceva de facut.
      */}
      <div className="grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-6 gap-3 sm:gap-4">
        <StatCard
          title="Total echipamente" value={devices.length}
          icon={<Activity className="w-5 h-5" />} color="text-blue-600" bgColor="bg-blue-50"
          note={sectii === 1 ? 'o sectie' : `${sectii} sectii`} tone="neutral"
        />
        <StatCard
          title="Aparate defecte" value={defecte}
          icon={<AlertTriangle className="w-5 h-5" />} color="text-red-700" bgColor="bg-red-50"
          note={defecte === 0 ? 'Niciuna' : defecte === 1 ? 'Necesita interventie' : 'Necesita interventii'}
          tone={defecte === 0 ? 'ok' : 'alert'}
        />
        <StatCard
          title="Tichete active" value={pendingTasks}
          icon={<CheckSquare className="w-5 h-5" />} color="text-indigo-600" bgColor="bg-indigo-50"
          note={pendingTasks === 0 ? 'Niciunul deschis' : 'In lucru'}
          tone={pendingTasks === 0 ? 'ok' : 'neutral'}
        />
        <StatCard
          title="Intervenții urgente" value={criticalTasks}
          icon={<AlertTriangle className="w-5 h-5" />} color="text-orange-700" bgColor="bg-orange-50"
          note={criticalTasks === 0 ? 'Niciuna' : 'Imediat'}
          tone={criticalTasks === 0 ? 'ok' : 'alert'}
        />
        {/* Cand nu e nimic de facut in 30 de zile, dar sunt aparate care asteapta
            raportul de service, cifra spune asta in loc sa spuna "e liniste". */}
        <StatCard
          title="Mentenanțe programate" value={upcomingMaintenance.length}
          icon={<Wrench className="w-5 h-5" />} color="text-amber-700" bgColor="bg-amber-50"
          note={upcomingMaintenance.length === 0
                  ? (neconfirmate.length
                      ? `${neconfirmate.length} fara raport atasat`
                      : 'Nimic in 30 zile')
                : intarziate > 0 ? `${intarziate} cu termen depasit` : 'Urm. 30 zile'}
          tone={upcomingMaintenance.length === 0
                  ? (neconfirmate.length ? 'neutral' : 'ok')
                  : intarziate > 0 ? 'alert' : 'warn'}
        />
        {/*
          Metrologia isi merita cifra ei: un aparat cu buletinul expirat nu are
          voie sa fie folosit, si asta nu se vede din nimic altceva de pe ecran.
        */}
        <StatCard
          title="Metrologie expirată" value={metrologieRea.length}
          icon={<ShieldCheck className="w-5 h-5" />} color="text-red-700" bgColor="bg-red-50"
          note={metrologieRea.length === 0
            ? (metrologieGoala.length ? `${metrologieGoala.length} fara buletin trecut` : 'Toate valabile')
            : 'Nu au voie sa fie folosite'}
          tone={metrologieRea.length > 0 ? 'alert' : metrologieGoala.length > 0 ? 'warn' : 'ok'}
        />
      </div>

      {/*
        Tichetele deschise, primele pe pagina.
        Panoul incepea cu termenele si cu mentenanta preventiva — lucruri care
        se misca o data pe luna — iar munca deschisa acum statea intr-o coloana
        ingusta mai jos, si numai partea critica din ea. Ce ai in lucru azi se
        vede primul; ceasurile care ticaie lung au coborat sub el.
      */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 hardware-card p-5 sm:p-8 rounded-3xl">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-5 sm:mb-6">
            <div>
              <h3 className="text-xl font-extrabold tracking-tight text-slate-900">Tichete service deschise</h3>
              <p className="text-[13px] font-semibold text-slate-500 mt-1">
                {tichete.length === 0
                  ? 'Nimic in lucru'
                  : `${tichete.length} ${tichete.length === 1 ? 'tichet' : 'tichete'} in lucru, urgentele primele`}
              </p>
            </div>
            {onOpenTasks && tasks.length > 0 && (
              <button
                onClick={onOpenTasks}
                className="px-3.5 py-2 bg-slate-50 border border-slate-200 text-slate-700 rounded-xl text-[13px] font-semibold hover:border-slate-300 hover:text-slate-900 transition active:scale-95"
              >
                Vezi toate
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {tichete.slice(0, TICHETE_PE_PANOU).map(task => (
              <button
                key={task.id}
                onClick={onOpenTasks}
                disabled={!onOpenTasks}
                className={`w-full text-left group flex items-start gap-3 p-3.5 rounded-2xl border border-slate-100 bg-slate-50 transition-colors ${
                  onOpenTasks ? 'hover:bg-white hover:border-slate-200 cursor-pointer' : 'cursor-default'
                }`}
              >
                {/* Urgenta ca o dunga, nu ca o pastila colorata pe fiecare rand:
                    opt pastile rosii una sub alta nu mai spun care e cea grava. */}
                <span
                  className={`shrink-0 w-1 self-stretch rounded-full ${
                    task.priority === TaskPriority.CRITICAL ? 'bg-red-600'
                    : task.priority === TaskPriority.HIGH ? 'bg-orange-500'
                    : task.priority === TaskPriority.MEDIUM ? 'bg-blue-500'
                    : 'bg-slate-300'
                  }`}
                  aria-hidden="true"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-[15px] font-bold text-slate-900 leading-snug break-words group-hover:text-blue-600 transition-colors">
                    {task.title}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[13px]">
                    <span className={`font-semibold ${
                      task.priority === TaskPriority.CRITICAL ? 'text-red-600'
                      : task.priority === TaskPriority.HIGH ? 'text-orange-600'
                      : 'text-slate-500'
                    }`}>
                      {TASK_PRIORITY_RO[task.priority]}
                    </span>
                    {/* Punctul si textul de dupa el stau in aceeasi bucata:
                        altfel, cand randul se rupe pe telefon, punctul ramane
                        agatat la capat si arata ca o greseala. */}
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="w-1 h-1 rounded-full bg-slate-300 shrink-0" />
                      <span className="font-medium text-slate-600 truncate max-w-[12rem]">{task.department}</span>
                    </span>
                    {task.deviceName && (
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-1 h-1 rounded-full bg-slate-300 shrink-0" />
                        <span className="font-medium text-slate-500 truncate max-w-[14rem]">{task.deviceName}</span>
                      </span>
                    )}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <span className={`inline-block px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap ${
                    task.status === TaskStatus.IN_PROGRESS
                      ? 'bg-blue-50 text-blue-700'
                      : 'bg-slate-100 text-slate-600'
                  }`}>
                    {TASK_STATUS_RO[task.status]}
                  </span>
                  {task.createdAt && (
                    <p className="text-[11px] font-medium text-slate-500 mt-1 whitespace-nowrap">{task.createdAt}</p>
                  )}
                </div>
              </button>
            ))}

            {tichete.length > TICHETE_PE_PANOU && (
              <button
                onClick={onOpenTasks}
                disabled={!onOpenTasks}
                className="w-full py-3 text-[13px] font-semibold text-slate-500 hover:text-blue-600 transition-colors"
              >
                si inca {tichete.length - TICHETE_PE_PANOU} — vezi toate tichetele
              </button>
            )}

            {tichete.length === 0 && (
              <div className="py-14 text-center">
                <CheckCircle className="w-12 h-12 text-emerald-100 mx-auto mb-3" />
                <p className="text-sm font-semibold text-slate-500">
                  {tasks.length === 0 ? 'Niciun tichet deschis inca' : 'Toate tichetele sunt finalizate'}
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 hardware-card p-5 sm:p-8 rounded-3xl">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-6 sm:mb-8">
            <div>
              <h3 className="text-xl font-extrabold tracking-tight text-slate-900">Starea dispozitivelor medicale</h3>
              <p className="text-[13px] font-semibold text-slate-500 mt-1">Distributie status in timp real</p>
            </div>
            <div className="flex items-center gap-2">
               <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
               <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Timp real</span>
            </div>
          </div>
          <Suspense fallback={<div className="h-72 flex items-center justify-center"><div className="w-8 h-8 border-2 border-blue-600/20 border-t-blue-600 rounded-full animate-spin" /></div>}>
            <DashboardCharts statusData={statusData} total={devices.length} />
          </Suspense>
        </div>
      </div>

      {/*
        Buletinele de verificare, cu lista, nu doar cu cifra.

        Cifra de sus spune cate sunt expirate; ca sa afli care, se deschidea
        aparat dupa aparat. Sta deasupra termenelor generale fiindca e singurul
        termen din aplicatie care nu se negociaza cu nimeni: un aparat cu
        buletinul expirat nu are voie sa fie folosit.
      */}
      <Suspense fallback={<div className="hardware-card rounded-3xl h-48 animate-pulse bg-slate-50" />}>
        <SituatieBuletine devices={devices} onSelectDevice={onSelectDevice} />
      </Suspense>

      {/*
        Celelalte termene care se apropie. Metrologia si cererea de verificare
        si-au luat cartonasul lor de mai sus, cu lista intreaga si cu zilele
        scrise; lasate si aici, acelasi aparat ar fi aparut de doua ori pe
        acelasi ecran.
      */}
      {termene.length > 0 && (
        <div className="hardware-card p-5 sm:p-10 rounded-3xl">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-6 sm:mb-8">
            <div>
              <h3 className="text-xl font-extrabold tracking-tight text-slate-900">Alte termene care expira</h3>
              <p className="text-[13px] font-semibold text-slate-500 mt-1">
                Garantii, contracte de service, autorizatii CNCAN
              </p>
            </div>
            <div className="p-3 bg-amber-50 text-amber-700 rounded-2xl"><CalendarClock className="w-6 h-6" /></div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-3 sm:gap-4">
            {termene.slice(0, 24).map((t, i) => (
              <button
                key={`${t.fel}-${t.deviceId || t.subiect}-${i}`}
                onClick={() => t.deviceId && onSelectDevice?.(t.deviceId)}
                disabled={!t.deviceId}
                className={`text-left p-4 sm:p-5 rounded-3xl border flex items-center gap-3 sm:gap-4 transition-all ${
 t.zile < 0 ? 'bg-red-50 border-red-200' : t.zile <= 14 ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-100'
                } ${t.deviceId ? 'hover:shadow-xl hover:shadow-slate-200/50 cursor-pointer' : 'cursor-default'}`}
              >
                <div className={`p-3 shrink-0 rounded-2xl text-white shadow-lg ${
 t.zile < 0 ? 'bg-red-600 shadow-red-600/20' : t.zile <= 14 ? 'bg-amber-500 shadow-amber-500/20' : 'bg-slate-400 shadow-slate-400/20'
                }`}>
                  {t.fel === 'metrologie' ? <ShieldCheck className="w-5 h-5" />
                    : t.fel === 'cerere' ? <FileSignature className="w-5 h-5" />
                    : <CalendarClock className="w-5 h-5" />}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">{t.eticheta}</p>
                  <p className="text-[15px] font-bold text-slate-900 leading-snug line-clamp-2 break-words">{t.subiect}</p>
                  {t.detaliu && <p className="text-xs font-semibold text-slate-500 mt-0.5 truncate">{t.detaliu}</p>}
                </div>
                <div className="text-right shrink-0">
                  <p className={`text-[15px] font-bold whitespace-nowrap ${t.zile < 0 ? 'text-red-600' : 'text-slate-900'}`}>
                    {t.zile < 0 ? 'Expirat' : t.zile === 0 ? 'Azi' : `${t.zile} zile`}
                  </p>
                  <p className="text-[11px] font-semibold text-slate-500 mt-1 whitespace-nowrap">{t.data}</p>
                </div>
              </button>
            ))}
          </div>
          {termene.length > 24 && (
            <p className="text-[12px] font-bold text-slate-500 mt-4 text-center">
              si inca {termene.length - 24} — vezi lista intreaga in Inventar
            </p>
          )}
        </div>
      )}

      {/*
        Ce s-a adaugat de curand in evidenta.
        Panoul spunea cate aparate sunt si care cer ceva, dar nu si care sunt
        noi — asa ca dupa o zi de introdus aparate nu se putea vedea, dintr-o
        privire, ce a intrat. Iar cand lucreaza doi oameni la aceeasi evidenta,
        e singurul loc care arata ce a adaugat celalalt.
      */}
      <div className="hardware-card p-5 sm:p-8 rounded-3xl">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-5 sm:mb-6">
          <div>
            <h3 className="text-xl font-extrabold tracking-tight text-slate-900">Ultimele aparate introduse</h3>
            <p className="text-[13px] font-semibold text-slate-500 mt-1">
              {introduseRecent.length === 0
                ? 'Nimic inregistrat inca'
                : `Cele mai noi ${introduseRecent.length} intrari din evidenta`}
            </p>
          </div>
          <div className="p-3 bg-blue-50 text-blue-600 rounded-2xl"><PackagePlus className="w-6 h-6" /></div>
        </div>

        {introduseRecent.length === 0 ? (
          <p className="text-[13px] font-semibold text-slate-500 leading-relaxed">
            Niciun aparat nu are inca data introducerii. Cele adaugate de acum incolo apar aici,
            cu ziua in care au intrat si cine le-a adaugat.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-4 gap-3 sm:gap-4">
            {introduseRecent.map(({ device, data, cine }) => (
              <button
                key={device.id}
                onClick={() => onSelectDevice?.(device.id)}
                className="text-left p-4 sm:p-5 bg-slate-50 rounded-3xl border border-slate-100 hover:bg-white hover:shadow-sm hover:shadow-slate-200/50 transition-all duration-300 active:scale-[0.98]"
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <span className="text-[11px] font-black uppercase tracking-wide text-blue-600 whitespace-nowrap">
                    {deCand(data)}
                  </span>
                  <span className="text-[11px] font-bold text-slate-400 whitespace-nowrap">
                    {new Date(data).toLocaleDateString('ro-RO', { day: '2-digit', month: 'short' })}
                  </span>
                </div>
                {/* Numele intreg, pe doua randuri daca trebuie: "EQ-90" singur nu
                    spune nimanui despre ce aparat e vorba. */}
                <p className="text-[15px] font-bold text-slate-900 leading-snug line-clamp-2 break-words" title={device.name}>
                  {device.name || device.model || 'Dispozitiv fara nume'}
                </p>
                <p className="text-xs font-semibold text-slate-500 mt-1 truncate">{device.department}</p>
                <p className="text-[11px] font-semibold text-slate-400 mt-1.5 truncate">
                  {device.inventoryNumber ? `Nr. inv. ${device.inventoryNumber}` : 'Fara numar de inventar'}
                  {cine ? ` · ${cine}` : ''}
                </p>
              </button>
            ))}
          </div>
        )}
      </div>

      {/*
        Ce aparate au hartia lor si ce aparate n-au.
        Referatul si documentul de fundamentare se vedeau numai in Financiar, si
        numai unul cate unul. La un control se cere insa invers: pentru aparatul
        asta, unde e hartia? Aici se vede de partea cealalta, pe aparate.
      */}
      {canFinance && (hartii.cuAmandoua.length > 0 || hartii.doarReferat.length > 0) && (
        <div className="hardware-card p-5 sm:p-8 rounded-3xl">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-5 sm:mb-6">
            <div>
              <h3 className="text-xl font-extrabold tracking-tight text-slate-900">Aparate cu dosar de achizitie</h3>
              <p className="text-[13px] font-semibold text-slate-500 mt-1">
                Referatul care le-a cerut si documentul care il sustine
              </p>
            </div>
            <div className="p-3 bg-indigo-50 text-indigo-600 rounded-2xl"><FolderOpen className="w-6 h-6" /></div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 mb-5">
            <div className="p-4 sm:p-5 bg-emerald-50 border border-emerald-200 rounded-2xl">
              <p className="text-[10px] font-black uppercase tracking-wide text-emerald-700 opacity-80">Dosar complet</p>
              <p className="text-2xl font-black text-emerald-800 mt-0.5">{hartii.cuAmandoua.length}</p>
              <p className="text-[11px] font-semibold text-emerald-700 mt-0.5">referat si document</p>
            </div>
            <div className="p-4 sm:p-5 bg-amber-50 border border-amber-200 rounded-2xl">
              <p className="text-[10px] font-black uppercase tracking-wide text-amber-700 opacity-80">Fara document</p>
              <p className="text-2xl font-black text-amber-800 mt-0.5">{hartii.doarReferat.length}</p>
              <p className="text-[11px] font-semibold text-amber-700 mt-0.5">au referat, dar nimic care sa-l sustina</p>
            </div>
            <div className="p-4 sm:p-5 bg-slate-50 border border-slate-200 rounded-2xl">
              <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">Fara hartie</p>
              <p className="text-2xl font-black text-slate-700 mt-0.5">{hartii.faraNimic}</p>
              <p className="text-[11px] font-semibold text-slate-500 mt-0.5">nu sunt pe niciun referat</p>
            </div>
          </div>

          {/*
            Cele fara document primele: alea cer ceva de facut. Cele cu dosarul
            intreg vin dupa, ca sa se vada ca sunt in regula — si tot de aici se
            deschide fisa, unde scrie pe ce referat a intrat aparatul.
          */}
          {hartii.doarReferat.length > 0 && (
            <div className="space-y-2 mb-4">
              <p className="text-[11px] font-black uppercase tracking-wide text-amber-700">
                Au referat, dar nu si document
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {hartii.doarReferat.slice(0, 8).map(d => (
                  <button key={d.id} onClick={() => onSelectDevice?.(d.id)}
                    className="text-left p-3.5 bg-amber-50 border border-amber-200 rounded-2xl hover:bg-amber-100 transition active:scale-[0.98]">
                    <p className="text-[13px] font-bold text-amber-900 leading-snug line-clamp-2 break-words">{d.name}</p>
                    <p className="text-[11px] font-semibold text-amber-700 mt-0.5 truncate">
                      {[d.department, d.inventoryNumber && `nr. inv. ${d.inventoryNumber}`].filter(Boolean).join(' · ')}
                    </p>
                  </button>
                ))}
              </div>
              {hartii.doarReferat.length > 8 && (
                <p className="text-[11px] font-bold text-amber-700">
                  si inca {hartii.doarReferat.length - 8}
                </p>
              )}
            </div>
          )}

          {hartii.cuAmandoua.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-black uppercase tracking-wide text-emerald-700">
                Cu dosarul intreg
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {hartii.cuAmandoua.slice(0, 6).map(d => (
                  <button key={d.id} onClick={() => onSelectDevice?.(d.id)}
                    className="text-left p-3.5 bg-slate-50 border border-slate-100 rounded-2xl hover:bg-white hover:shadow-sm transition active:scale-[0.98]">
                    <p className="text-[13px] font-bold text-slate-900 leading-snug line-clamp-2 break-words">{d.name}</p>
                    <p className="text-[11px] font-semibold text-slate-500 mt-0.5 truncate">
                      {[d.department, d.inventoryNumber && `nr. inv. ${d.inventoryNumber}`].filter(Boolean).join(' · ')}
                    </p>
                  </button>
                ))}
              </div>
              {hartii.cuAmandoua.length > 6 && (
                <p className="text-[11px] font-bold text-slate-500">
                  si inca {hartii.cuAmandoua.length - 6}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/*
        Hartia achizitiei, pe scurt.
        Referatul si contractul isi aveau starea numai inauntrul modulului
        Financiar, fiecare in tabul lui: ca sa afli daca un referat depus s-a
        aprobat, sau daca un contract de service a expirat, trebuia sa intri si
        sa deschizi doua ecrane. Aici e raspunsul dintr-o privire, iar apasarea
        pe oricare duce la lista intreaga. Se vad doar cu drept pe Financiar.
      */}
      {canFinance && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-8">
          <div className="hardware-card p-5 sm:p-7 rounded-3xl">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
              <div>
                <h3 className="text-xl font-extrabold tracking-tight text-slate-900">Starea referatelor</h3>
                <p className="text-[13px] font-semibold text-slate-500 mt-1">
                  {referate.length === 0
                    ? 'Niciun referat inregistrat'
                    : `${stareReferate.inLucru.length} in circuit din ${referate.length}`}
                </p>
              </div>
              <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl"><FileSignature className="w-5 h-5" /></div>
            </div>

            {referate.length === 0 ? (
              <p className="py-10 text-center text-sm font-semibold text-slate-500">
                Referatele adaugate in Financiar apar aici.
              </p>
            ) : (
              <>
                {/* Cate sunt in fiecare stadiu — cifra, nu grafic: sunt cinci
                    stadii si de obicei sub zece referate in fiecare. */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {([ReferatStatus.DRAFT, ReferatStatus.SUBMITTED, ReferatStatus.APPROVED,
                     ReferatStatus.REJECTED, ReferatStatus.CLOSED] as ReferatStatus[]).map(st => {
                    const n = stareReferate.pe[st].length;
                    const ton = st === ReferatStatus.REJECTED ? 'text-red-700 bg-red-50'
                      : st === ReferatStatus.APPROVED ? 'text-emerald-700 bg-emerald-50'
                      : st === ReferatStatus.SUBMITTED ? 'text-amber-700 bg-amber-50'
                      : 'text-slate-600 bg-slate-50';
                    return (
                      <div key={st} className={`px-3 py-2.5 rounded-xl ${n === 0 ? 'text-slate-500 bg-slate-50' : ton}`}>
                        <p className="text-2xl font-extrabold tabular-nums leading-none">{n}</p>
                        <p className="text-[12px] font-semibold mt-1">{REFERAT_STATUS_RO[st]}</p>
                      </div>
                    );
                  })}
                  <div className="px-3 py-2.5 rounded-xl bg-slate-50 text-slate-600">
                    <p className="text-2xl font-extrabold tabular-nums leading-none">
                      {lei(stareReferate.valoare)}
                    </p>
                    <p className="text-[12px] font-semibold mt-1">{stareReferate.moneda} in circuit</p>
                  </div>
                </div>

                {stareReferate.inLucru.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {stareReferate.inLucru.slice(0, 4).map(r => (
                      <button
                        key={r.id}
                        onClick={() => onOpenFinance?.('REFERATE')}
                        disabled={!onOpenFinance}
                        className={`w-full text-left flex items-start gap-3 p-3 rounded-xl border border-slate-100 bg-slate-50 transition-colors ${
                          onOpenFinance ? 'hover:bg-white hover:border-slate-200 cursor-pointer' : 'cursor-default'
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          <p className="text-[14px] font-bold text-slate-900 leading-snug break-words">
                            {r.subject || 'Referat fara obiect'}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[13px]">
                            <span className="font-mono font-medium text-slate-500">nr. {r.number || '—'}</span>
                            {r.department && (
                              <span className="flex items-center gap-2 min-w-0">
                                <span className="w-1 h-1 rounded-full bg-slate-300 shrink-0" />
                                <span className="font-medium text-slate-600 truncate max-w-[10rem]">{r.department}</span>
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <span className={`inline-block px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap ${
                            r.status === ReferatStatus.APPROVED ? 'bg-emerald-50 text-emerald-700'
                            : r.status === ReferatStatus.SUBMITTED ? 'bg-amber-50 text-amber-700'
                            : 'bg-slate-100 text-slate-600'
                          }`}>
                            {REFERAT_STATUS_RO[r.status]}
                          </span>
                          <p className="text-[12px] font-semibold text-slate-600 mt-1 whitespace-nowrap tabular-nums">
                            {lei(referatTotal(r.items))} {r.currency || 'RON'}
                          </p>
                        </div>
                      </button>
                    ))}
                    {stareReferate.inLucru.length > 4 && (
                      <button
                        onClick={() => onOpenFinance?.('REFERATE')}
                        disabled={!onOpenFinance}
                        className="w-full py-2.5 text-[13px] font-semibold text-slate-500 hover:text-blue-600 transition-colors"
                      >
                        si inca {stareReferate.inLucru.length - 4} — vezi toate referatele
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="hardware-card p-5 sm:p-7 rounded-3xl">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
              <div>
                <h3 className="text-xl font-extrabold tracking-tight text-slate-900">Starea contractelor</h3>
                <p className="text-[13px] font-semibold text-slate-500 mt-1">
                  {contracte.length === 0
                    ? 'Niciun contract inregistrat'
                    : `${contracte.length} ${contracte.length === 1 ? 'contract' : 'contracte'}, ${lei(stareContracte.valoareActiva)} RON pe an`}
                </p>
              </div>
              <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl"><ShieldCheck className="w-5 h-5" /></div>
            </div>

            {contracte.length === 0 ? (
              <p className="py-10 text-center text-sm font-semibold text-slate-500">
                Contractele adaugate in Financiar apar aici.
              </p>
            ) : (
              <>
                {/* Contractul n-are camp de stare: o da data de sfarsit. */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className={`px-3 py-2.5 rounded-xl ${stareContracte.expirate.length ? 'bg-red-50 text-red-700' : 'bg-slate-50 text-slate-500'}`}>
                    <p className="text-2xl font-extrabold tabular-nums leading-none">{stareContracte.expirate.length}</p>
                    <p className="text-[12px] font-semibold mt-1">Expirate</p>
                  </div>
                  <div className={`px-3 py-2.5 rounded-xl ${stareContracte.apropiate.length ? 'bg-amber-50 text-amber-700' : 'bg-slate-50 text-slate-500'}`}>
                    <p className="text-2xl font-extrabold tabular-nums leading-none">{stareContracte.apropiate.length}</p>
                    <p className="text-[12px] font-semibold mt-1">Sub 90 zile</p>
                  </div>
                  <div className={`px-3 py-2.5 rounded-xl ${stareContracte.active.length ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-50 text-slate-500'}`}>
                    <p className="text-2xl font-extrabold tabular-nums leading-none">{stareContracte.active.length}</p>
                    <p className="text-[12px] font-semibold mt-1">In derulare</p>
                  </div>
                  <div className="px-3 py-2.5 rounded-xl bg-slate-50 text-slate-600">
                    <p className="text-2xl font-extrabold tabular-nums leading-none">{stareContracte.faraTermen.length}</p>
                    <p className="text-[12px] font-semibold mt-1">Fara termen</p>
                  </div>
                </div>

                {stareContracte.deUrmarit.length > 0 ? (
                  <div className="mt-4 space-y-2">
                    {stareContracte.deUrmarit.slice(0, 4).map(({ c, zile }) => (
                      <button
                        key={c.id || c.contractNumber}
                        onClick={() => onOpenFinance?.('CONTRACTS')}
                        disabled={!onOpenFinance}
                        className={`w-full text-left flex items-start gap-3 p-3 rounded-xl border transition-colors ${
                          zile < 0 ? 'bg-red-50 border-red-100' : 'bg-amber-50 border-amber-100'
                        } ${onOpenFinance ? 'hover:bg-white cursor-pointer' : 'cursor-default'}`}
                      >
                        <div className="flex-1 min-w-0">
                          <p className="text-[14px] font-bold text-slate-900 leading-snug break-words">
                            {c.name || c.provider || 'Contract fara furnizor'}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[13px]">
                            <span className="font-mono font-medium text-slate-500">nr. {c.contractNumber || '—'}</span>
                            {c.provider && c.name && (
                              <span className="flex items-center gap-2 min-w-0">
                                <span className="w-1 h-1 rounded-full bg-slate-300 shrink-0" />
                                <span className="font-medium text-slate-600 truncate max-w-[10rem]">{c.provider}</span>
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className={`text-[14px] font-bold whitespace-nowrap ${zile < 0 ? 'text-red-700' : 'text-amber-700'}`}>
                            {zile < 0 ? 'Expirat' : zile === 0 ? 'Expira azi' : `${zile} zile`}
                          </p>
                          <p className="text-[12px] font-semibold text-slate-500 mt-1 whitespace-nowrap">{c.endDate}</p>
                        </div>
                      </button>
                    ))}
                    {stareContracte.deUrmarit.length > 4 && (
                      <button
                        onClick={() => onOpenFinance?.('CONTRACTS')}
                        disabled={!onOpenFinance}
                        className="w-full py-2.5 text-[13px] font-semibold text-slate-500 hover:text-blue-600 transition-colors"
                      >
                        si inca {stareContracte.deUrmarit.length - 4} — vezi toate contractele
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="mt-4 py-8 text-center">
                    <CheckCircle className="w-10 h-10 text-emerald-100 mx-auto mb-2" />
                    <p className="text-sm font-semibold text-slate-500">
                      Niciun contract expirat sau aproape de termen
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <div className="hardware-card p-5 sm:p-10 rounded-3xl">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-8 sm:mb-10">
          <div>
            <h3 className="text-xl font-extrabold tracking-tight text-slate-900">Monitor Mentenante</h3>
            <p className="text-[13px] font-semibold text-slate-500 mt-1">Program preventiv 30 zile</p>
          </div>
          <div className="p-3 bg-amber-50 text-amber-700 rounded-2xl">
            <Wrench className="w-6 h-6" />
          </div>
        </div>
        
        <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4 sm:gap-6">
          {upcomingMaintenance.map(device => (
            <div key={device.id} className="p-4 sm:p-5 bg-slate-50 rounded-3xl border border-slate-100 flex items-center gap-3 sm:gap-4 group hover:bg-white hover:shadow-sm hover:shadow-slate-200/50 transition-all duration-300">
              <div className={`p-3 shrink-0 rounded-2xl transition-transform group-hover:scale-110 ${device.daysRemaining < 0 ? 'bg-red-600 text-white shadow-lg shadow-red-600/20' : device.daysRemaining < 7 ? 'bg-amber-500 text-white shadow-lg shadow-amber-500/20' : 'bg-blue-600 text-white shadow-lg shadow-blue-600/20'}`}>
                <Clock className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                {/* Numele aparatului, nu modelul singur: "EQ-90" si "Corpuls 3"
                    nu spun nimanui care aparat trebuie scos din sectie. */}
                <p className="text-[15px] font-bold text-slate-900 leading-snug line-clamp-2 break-words" title={device.name}>
                  {device.name || device.model || 'Dispozitiv fara nume'}
                </p>
                <p className="text-xs font-semibold text-slate-500 mt-0.5 truncate">{device.department}</p>
              </div>
              <div className="text-right shrink-0">
                <p className={`text-[15px] font-bold whitespace-nowrap ${device.daysRemaining < 0 ? 'text-red-600' : 'text-slate-900'}`}>
                  {device.daysRemaining < 0 ? 'Intarziat' : `${device.daysRemaining} zile`}
                </p>
                <p className="text-[11px] font-semibold text-slate-500 mt-1 whitespace-nowrap">{device.nextMaintenanceDate}</p>
              </div>
            </div>
          ))}
          {upcomingMaintenance.length === 0 && (
            <div className="col-span-full py-20 text-center bg-slate-50/50 rounded-[2rem] border-2 border-dashed border-slate-100">
              <CheckCircle className="w-16 h-16 text-emerald-100 mx-auto mb-4" />
              <p className="text-sm font-semibold text-slate-500">
                {neconfirmate.length > 0
                  ? `Nicio mentenanta de facut in 30 de zile. ${neconfirmate.length} ${neconfirmate.length === 1 ? 'aparat are o data' : 'aparate au o data'} fara raport de service atasat — pana atunci termenul nu se numara.`
                  : 'Totul operational. Nicio mentenanta programata.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * The badge says what the number means, and changes when the number does.
 *
 * It used to be a fixed string per card, so "Aparate defecte: 0" wore a red
 * "Risc ridicat" and "Intervenții urgente: 0" an orange "Imediat". A hospital
 * with nothing wrong opened the app to a wall of alarm, which is the fastest
 * way to teach people to stop reading the colours. The first card was worse
 * still: "+2.4%" was written into the source, computed from nothing.
 */
const TONES: Record<'ok' | 'warn' | 'alert' | 'neutral', string> = {
  ok:      'bg-emerald-50 text-emerald-700',
  warn:    'bg-amber-50 text-amber-700',
  alert:   'bg-red-50 text-red-700',
  neutral: 'bg-slate-100 text-slate-600',
};

const StatCard = React.memo(({ title, value, icon, note, tone, color, bgColor }: {
  title: string; value: number; icon: React.ReactNode;
  note: string; tone: keyof typeof TONES; color: string; bgColor: string;
}) => (
  <div className="hardware-card min-w-0 p-3 sm:p-4 rounded-2xl group hover:border-blue-200 transition-colors">
    <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
      <div className={`p-2.5 rounded-xl transition-transform group-hover:scale-110 shrink-0 ${bgColor} ${color}`}>
        {icon}
      </div>
      {/* Nota se infasoara pe cartonasul ingust de pe telefon in loc sa iasa. */}
      <span className={`text-[10px] sm:text-[11px] font-bold px-2 py-1 rounded-full text-right leading-tight ${TONES[tone]}`}>{note}</span>
    </div>
    <div>
      <p className="text-[12px] sm:text-[13px] font-bold text-slate-500 leading-snug min-h-[2.1rem]">{title}</p>
      <p className="text-3xl sm:text-4xl font-extrabold text-slate-900 mt-0.5 tabular-nums tracking-tight">{value}</p>
    </div>
  </div>
));

export default React.memo(Dashboard);
