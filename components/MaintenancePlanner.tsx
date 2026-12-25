import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { valabilitatea } from '../services/valabilitate';
import { notify } from '../services/notices';
import { scrieTabel } from '../services/exportExcel';
import { MedicalDevice, MaintenanceRecord, MaintenanceType, DeviceStatus, DEVICE_STATUS_RO } from '../types';
import { 
  Calendar, Check, Clock, Save, CalendarDays, 
  ChevronDown, Search, Filter, ClipboardList, 
  AlertCircle, ArrowRight, Activity, FileSpreadsheet, Download, Box
} from 'lucide-react';

import MaintenanceCalendar from './MaintenanceCalendar';

interface MaintenancePlannerProps {
  devices: MedicalDevice[];
  onApplyPlan: (updatedDevices: MedicalDevice[]) => void;
  onSelectDevice?: (device: MedicalDevice) => void;
}

const MONTHS = [
  'Ianuarie', 'Februarie', 'Martie', 'Aprilie', 'Mai', 'Iunie',
  'Iulie', 'August', 'Septembrie', 'Octombrie', 'Noiembrie', 'Decembrie'
];

// Stored values stay in English; Romanian labels are display-only
const FREQUENCY_OPTIONS = [
  'Monthly',
  'Quarterly',
  'Bi-Annually',
  'Annually',
  'Biennially',
  'On-Demand'
];

const FREQUENCY_RO: Record<string, string> = {
  'Monthly': 'Lunar',
  'Quarterly': 'Trimestrial',
  'Bi-Annually': 'Semestrial',
  'Annually': 'Anual',
  'Biennially': 'La 2 ani',
  'On-Demand': 'La cerere'
};

interface ScheduleDraft {
  deviceId: string;
  nextScheduledDate: string;
  frequency: string;
  tasks: string;
  isModified: boolean;
  pendingRecord?: string;
}

const MaintenancePlanner: React.FC<MaintenancePlannerProps> = ({ devices, onApplyPlan, onSelectDevice }) => {
  const [period, setPeriod] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [drafts, setDrafts] = useState<Record<string, ScheduleDraft>>({});
  const [viewMode, setViewMode] = useState<'LIST' | 'CALENDAR'>('LIST');

  // Incremental rendering — mount planner cards in batches while scrolling,
  // instead of the entire fleet at once (heavy: each card holds form controls)
  const BATCH_SIZE = 30;
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(entries => {
      if (entries[0]?.isIntersecting) {
        setVisibleCount(c => c + BATCH_SIZE);
      }
    }, { rootMargin: '600px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [viewMode, visibleCount, devices.length, searchQuery, period]);

  useEffect(() => {
    setVisibleCount(BATCH_SIZE);
  }, [searchQuery, period]);

  const handleCalendarReschedule = useCallback((device: MedicalDevice, newDate: string) => {
    onApplyPlan([{ ...device, nextMaintenanceDate: newDate }]);
  }, [onApplyPlan]);

  const currentYear = new Date().getFullYear();
  const yearOptions = Array.from({ length: 11 }, (_, i) => currentYear + i);

  // Only add drafts for newly added devices; preserve existing user edits
  useEffect(() => {
    setDrafts(prev => {
      let changed = false;
      const next = { ...prev };
      devices.forEach(device => {
        const old = next[device.id];
        if (old?.isModified && device.maintenanceHistory?.some(r =>
            r.id === old.pendingRecord && r.nextScheduledDate === old.nextScheduledDate)) {
          next[device.id] = {...old, isModified: false, pendingRecord: undefined};
          changed = true;
        }
        if (!next[device.id] || (!next[device.id].isModified && device.nextMaintenanceDate &&
            device.nextMaintenanceDate !== next[device.id].nextScheduledDate)) {
          next[device.id] = {
            deviceId: device.id,
            nextScheduledDate: device.nextMaintenanceDate || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
            frequency: 'Annually',
            tasks: 'Inspectie standard de mentenanta preventiva.',
            isModified: false
          };
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [devices]);

  const handleUpdateDraft = useCallback((deviceId: string, updates: Partial<ScheduleDraft>) => {
    setDrafts(prev => ({
      ...prev,
      [deviceId]: { ...prev[deviceId], ...updates, pendingRecord: undefined, isModified: true }
    }));
  }, []);

  const filteredDevices = useMemo(() => {
    const term = (searchQuery || '').toLowerCase().trim();
    return devices.filter(d => {
      if (term && ![d.name, d.model, d.serialNumber, d.department, d.inventoryNumber]
        .some(v => String(v ?? '').toLowerCase().includes(term))) return false;
      if (!period) return true;
      if (d.status === DeviceStatus.RETIRED) return false;
      const days = valabilitatea(d.nextMaintenanceDate?.slice(0,10))?.zile;
      if (days == null) return period === 'missing';
      return period === 'late' ? days < 0 : period === 'soon' && days >= 0 && days <= 30;
    });
  }, [devices, searchQuery, period]);

  const modifiedCount = useMemo(() => 
    devices.filter(d => drafts[d.id]?.isModified).length
  , [devices, drafts]);

  const handleExportSchedule = useCallback(async () => {
    if (filteredDevices.length === 0) return notify('Nu exista dispozitive de exportat.', 'warning');

    const acum = new Date();
    const peStare = filteredDevices.reduce((acc, d) => {
      acc[d.status] = (acc[d.status] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    const randuri = filteredDevices.map(device => {
      const draft = drafts[device.id] || { nextScheduledDate: '', frequency: 'N/A', tasks: 'N/A' };
      const data = new Date((device.nextMaintenanceDate || '').slice(0,10) + 'T00:00:00');
      const fereastra = isNaN(data.getTime())
        ? 'NEPROGRAMAT'
        : `${MONTHS[data.getMonth()].toUpperCase()} ${data.getFullYear()}`;
      return [
        device.name,
        device.manufacturer,
        device.model,
        device.serialNumber,
        device.department,
        device.nextMaintenanceDate?.slice(0,10) || '',
        fereastra,
        FREQUENCY_RO[draft.frequency] || draft.frequency,
        draft.tasks,
        DEVICE_STATUS_RO[device.status] || device.status,
      ];
    });

    try {
      await scrieTabel({
        fisier: `Biomedic_Raport_Echipamente_${acum.toISOString().split('T')[0]}`,
        foaie: 'Raport',
        titlu: 'BIOMEDIC — PROGRAM DE MENTENANTA SI SERVICE',
        subtitlu: `Generat: ${acum.toLocaleString('ro-RO')}  •  ${filteredDevices.length} `
          + `${filteredDevices.length === 1 ? 'dispozitiv' : 'dispozitive'}`
          + `  •  active: ${peStare[DeviceStatus.ACTIVE] || 0}`
          + `  •  in service: ${peStare[DeviceStatus.MAINTENANCE] || 0}`,
        coloane: [
          { cap: 'Denumire dispozitiv', latime: 32 },
          { cap: 'Producator', latime: 20 },
          { cap: 'Model / versiune', latime: 20 },
          { cap: 'Numar serie', latime: 22, centrat: true },
          { cap: 'Departament', latime: 20 },
          { cap: 'Data salvată', latime: 18 },
          { cap: 'Luna programata', latime: 18, centrat: true },
          { cap: 'Ciclu mentenanta', latime: 18, centrat: true },
          { cap: 'Detalii tehnice', latime: 40 },
          { cap: 'Stare dispozitiv', latime: 18, centrat: true },
        ],
        randuri,
      });
    } catch (err) {
      console.error('Export error:', err);
      notify('Generarea raportului a esuat.', 'error');
    }
  }, [filteredDevices, drafts]);

  const commitAllSchedules = useCallback(() => {
    if (modifiedCount === 0) {
      notify('Nu exista modificari de aplicat.', 'info');
      return;
    }

    const updatedDevices = devices.filter(d => drafts[d.id]?.isModified).map(device => {
      const draft = drafts[device.id] as ScheduleDraft | undefined;
      if (draft && draft.isModified) {
        const newRecord: MaintenanceRecord = {
          id: `SCHED-${Date.now()}-${device.id}`,
          date: new Date().toISOString().split('T')[0],
          type: MaintenanceType.PREVENTIVE,
          technician: 'Planificator mentenanta',
          description: `[${draft.frequency}] ${draft.tasks}`,
          nextScheduledDate: draft.nextScheduledDate,
          completed: false
        };
        return {
          ...device,
          maintenanceHistory: [newRecord, ...(device.maintenanceHistory || [])],
          nextMaintenanceDate: draft.nextScheduledDate
        };
      }
      return device;
    });

    setDrafts(prev => {
      const next = {...prev};
      updatedDevices.forEach(d => {
        next[d.id] = {...prev[d.id], pendingRecord: d.maintenanceHistory[0].id};
      });
      return next;
    });
    onApplyPlan(updatedDevices);

  }, [devices, drafts, modifiedCount, onApplyPlan]);

  return (
    <div className="space-y-6 animate-fade-in pb-20">
      {/*
        Fara titlul repetat: in antetul aplicatiei scrie deja "MENTENANTA", chiar
        deasupra. Ramane o linie care spune la ce foloseste ecranul, si uneltele.
      */}
      <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col 2xl:flex-row items-stretch 2xl:items-center justify-between gap-4">
        <div className="flex-1 min-w-0">
          <p className="text-[11px] text-slate-500 font-bold uppercase tracking-wide">
            Programeaza interventiile de service si protocoalele de mentenanta
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch gap-3 sm:gap-4 w-full 2xl:w-auto">
          <div className="flex gap-1 p-1 bg-slate-100 rounded-2xl shrink-0">
            <button onClick={() => setViewMode('LIST')}
              className={`px-5 py-3.5 rounded-xl text-[11px] font-bold transition ${viewMode === 'LIST' ? 'bg-white text-slate-900 shadow' : 'text-slate-600'}`}>
              Lista
            </button>
            <button onClick={() => {if (period === 'missing') setPeriod(''); setViewMode('CALENDAR')}}
              className={`px-5 py-3.5 rounded-xl text-[11px] font-bold transition ${viewMode === 'CALENDAR' ? 'bg-white text-slate-900 shadow' : 'text-slate-600'}`}>
              Calendar
            </button>
          </div>
          <div className="relative flex-1 sm:min-w-[240px]">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 w-5 h-5" />
            <input 
              type="text"
              placeholder="Aparat, serie, inventar sau secție"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-12 pr-6 py-4 bg-slate-50 border-none rounded-2xl focus:ring-4 focus:ring-blue-500/10 outline-none text-sm font-bold shadow-inner"
            />
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <button 
              onClick={handleExportSchedule}
              className="px-4 sm:px-6 py-3.5 sm:py-4 bg-white border-2 border-slate-200 text-slate-600 rounded-2xl font-bold text-[13px] hover:bg-slate-50 transition shadow-sm flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-5 h-5" /> Exportă selecția
            </button>
            <button 
              onClick={commitAllSchedules}
              disabled={modifiedCount === 0}
              /* Umbra grea doar cand butonul chiar face ceva: gol, arata la fel
                 de apasat ca unul activ, si se apasa degeaba. */
              className={`px-5 sm:px-8 py-3.5 sm:py-4 rounded-xl font-bold text-[13px] transition-all flex items-center justify-center gap-2 sm:gap-3 active:scale-95 whitespace-nowrap ${
 modifiedCount > 0
                  ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-lg shadow-blue-600/20'
                  : 'bg-slate-50 text-slate-400 border-2 border-slate-200 cursor-not-allowed'
              }`}
            >
              <Save className="w-5 h-5" /> Aplica Tot ({modifiedCount})
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 items-center text-sm text-slate-700">
        <select aria-label="Termen mentenanță" className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 max-w-full"
          value={period} onChange={e => {setPeriod(e.target.value); if (e.target.value === 'missing') setViewMode('LIST')}}>
          <option value="">Toate aparatele</option>
          <option value="late">Termen depășit</option>
          <option value="soon">Astăzi și următoarele 30 de zile</option>
          <option value="missing">Fără programare</option>
        </select>
        <span role="status">{filteredDevices.length} din {devices.length} · după data salvată</span>
        {(searchQuery || period) && <button className="text-blue-700 font-semibold" onClick={() => {setPeriod(''); setSearchQuery('')}}>Resetează</button>}
      </div>

      {/* Calendar View */}
      {viewMode === 'CALENDAR' && (
        <MaintenanceCalendar
          devices={filteredDevices}
          onReschedule={handleCalendarReschedule}
          onSelectDevice={onSelectDevice}
        />
      )}

      {/* Planning Grid */}
      {viewMode === 'LIST' && (
      <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-6">
        {filteredDevices.slice(0, visibleCount).map(device => (
          <MaintenanceCard
            key={device.id}
            device={device}
            draft={drafts[device.id]}
            onUpdateDraft={handleUpdateDraft}
          />
        ))}

        {/* Sentinel — loads the next batch when scrolled into view */}
        <div ref={sentinelRef} className="h-1 col-span-full" />
        {visibleCount < filteredDevices.length && (
          <div className="col-span-full py-6 flex items-center justify-center gap-3 text-slate-500">
            <div className="w-4 h-4 border-2 border-slate-200 border-t-blue-500 rounded-full animate-spin" />
            <span className="text-[11px] font-bold">Se incarca... {Math.min(visibleCount, filteredDevices.length)} / {filteredDevices.length}</span>
          </div>
        )}

        {filteredDevices.length === 0 && (
          <div className="col-span-full py-32 flex flex-col items-center justify-center text-center">
            <div className="p-8 bg-slate-50 rounded-full mb-6">
              <ClipboardList className="w-16 h-16 text-slate-200" />
            </div>
            <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">Niciun dispozitiv gasit</h3>
            <p className="text-sm text-slate-500 mt-2 font-medium max-w-xs">Ajusteaza cautarea sau adauga dispozitive noi in inventar pentru a incepe planificarea.</p>
          </div>
        )}
      </div>
      )}

      {/* Footer Status Bar */}
      {modifiedCount > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-slate-900 text-white px-8 py-4 rounded-3xl shadow-2xl border border-white/10 flex items-center gap-8 z-50 animate-fade-in">
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center font-black">
              {modifiedCount}
            </div>
            <div>
              <p className="text-[11px] font-bold text-slate-500 leading-none mb-1">Modificari in asteptare</p>
              <p className="text-sm font-bold leading-none">Modificari pregatite</p>
            </div>
          </div>
          <div className="w-px h-8 bg-white/10"></div>
          <button 
            onClick={commitAllSchedules}
            className="px-6 py-2 bg-white text-slate-900 rounded-xl font-bold text-[13px] tracking-normal hover:bg-blue-50 transition active:scale-95 flex items-center gap-2"
          >
            Aplica Acum <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};

const MaintenanceCard = React.memo(({ 
  device, 
  draft: initialDraft, 
  onUpdateDraft 
}: { 
  device: MedicalDevice, 
  draft: ScheduleDraft | undefined, 
  onUpdateDraft: (deviceId: string, updates: Partial<ScheduleDraft>) => void 
}) => {
  const draft = initialDraft || ({ 
    nextScheduledDate: '', 
    frequency: 'Annually', 
    tasks: '', 
    isModified: false 
  } as ScheduleDraft);

  const currentYear = new Date().getFullYear();
  const yearOptions = useMemo(() => Array.from({ length: 11 }, (_, i) => currentYear + i), [currentYear]);

  // Parse current date to get month and year indices
  const currentDate = new Date(draft.nextScheduledDate || Date.now());
  const selectedMonth = currentDate.getUTCMonth(); // 0-11
  const selectedYear = currentDate.getUTCFullYear();

  const handleDatePartChange = useCallback((part: 'month' | 'year', value: number) => {
    const newDate = new Date(draft.nextScheduledDate || Date.now());
    newDate.setUTCDate(1);
    if (part === 'month') newDate.setUTCMonth(value);
    if (part === 'year') newDate.setUTCFullYear(value);
    onUpdateDraft(device.id, { nextScheduledDate: newDate.toISOString().split('T')[0] });
  }, [draft.nextScheduledDate, device.id, onUpdateDraft]);

  return (
    <div 
      className={`bg-white p-6 rounded-[2rem] border-2 transition-all relative overflow-hidden group flex flex-col ${
 draft.isModified 
          ? 'border-blue-400 shadow-2xl shadow-blue-500/10 bg-blue-50/10' 
          : 'border-slate-100 shadow-sm hover:border-slate-200'
      }`}
    >
      <div className="flex justify-between items-start mb-6">
        <div className="flex-1">
          <h4 className="font-black text-slate-900 text-lg leading-tight break-words">{device.name}</h4>
          <p className="text-sm text-slate-600 mt-2">{device.nextMaintenanceDate
            ? 'Termen salvat · ' + device.nextMaintenanceDate.slice(0,10) : 'Fără programare · data propusă nu este salvată'}</p>
          <div className="flex flex-col gap-1 mt-2">
            <div className="flex items-center gap-2 text-[11px] font-bold text-blue-600 bg-blue-50 w-fit px-2 py-0.5 rounded-md uppercase tracking-wide">
              <Box className="w-3 h-3" /> Model: {device.model || 'N/A'}
            </div>
            <div className="flex items-center gap-2 mt-1">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">{device.department || 'Necunoscut'}</span>
              <span className="w-1 h-1 bg-slate-200 rounded-full"></span>
              <span className="text-[11px] font-mono text-slate-500 font-bold">SN: {device.serialNumber || 'N/A'}</span>
            </div>
          </div>
        </div>
        {draft.isModified && (
          <div className="bg-blue-600 text-white p-1.5 rounded-lg animate-pulse shrink-0 ml-2">
            <Check className="w-4 h-4" />
          </div>
        )}
      </div>

      <div className="space-y-6 flex-1">
        <div className="space-y-2">
          <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide block ml-1">Data Programata</label>
          <div className="grid grid-cols-2 gap-2">
            <div className="relative">
              <select 
                value={selectedMonth}
                onChange={(e) => handleDatePartChange('month', parseInt(e.target.value))}
                aria-label="Luna programarii"
                className="w-full bg-slate-50 border border-slate-200 px-3 py-3 rounded-xl text-xs font-bold text-slate-700 outline-none appearance-none cursor-pointer focus:border-blue-500 transition-all"
              >
                {MONTHS.map((m, idx) => <option key={m} value={idx}>{m}</option>)}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
            </div>
            <div className="relative">
              <select 
                value={selectedYear}
                onChange={(e) => handleDatePartChange('year', parseInt(e.target.value))}
                aria-label="Anul programarii"
                className="w-full bg-slate-50 border border-slate-200 px-3 py-3 rounded-xl text-xs font-bold text-slate-700 outline-none appearance-none cursor-pointer focus:border-blue-500 transition-all"
              >
                {Number.isFinite(selectedYear) && !yearOptions.includes(selectedYear) && <option value={selectedYear}>{selectedYear}</option>}
                {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide block ml-1">Frecventa</label>
          <div className="relative">
            <select 
              value={draft.frequency}
              onChange={(e) => onUpdateDraft(device.id, { frequency: e.target.value })}
              aria-label="Frecventa mentenantei"
              className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs font-bold text-slate-700 outline-none appearance-none cursor-pointer focus:border-blue-500 transition-all"
            >
              {FREQUENCY_OPTIONS.map(opt => <option key={opt} value={opt}>{FREQUENCY_RO[opt] || opt}</option>)}
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide block ml-1">Protocol Service / Sarcini</label>
          <textarea
            value={draft.tasks}
            onChange={(e) => onUpdateDraft(device.id, { tasks: e.target.value })}
            placeholder="Descrie calibrarea, curatarea sau inlocuirea pieselor..."
            className="w-full bg-slate-50 border border-slate-200 p-4 rounded-2xl text-xs font-medium text-slate-600 min-h-[80px] outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/5 transition-all resize-none placeholder:text-slate-500"
          />
        </div>
      </div>

      <div className="mt-6 pt-4 border-t border-slate-50 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-blue-400" />
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-tighter">{DEVICE_STATUS_RO[device.status] || device.status}</span>
        </div>
        {!draft.isModified && (
          <span className="text-[11px] font-black text-slate-500 uppercase tracking-wide italic">Nemodificat</span>
        )}
      </div>
    </div>
  );
});

export default MaintenancePlanner;
