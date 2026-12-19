import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  X, Check, ChevronLeft, ChevronRight, Loader2, AlertTriangle, FileText,
  Box, CheckCircle2, Download, Keyboard, Copy,
} from 'lucide-react';
import { MedicalDevice } from '../types';
import type { BulkDraft } from './FinanceManager';
import CampData from './CampData';
import CampBani from './CampBani';
const PdfCanvasViewer = React.lazy(() => import('./PdfCanvasViewer'));

/**
 * Facturile, una cate una: factura in stanga, ce s-a citit din ea in dreapta,
 * si doua butoane mari — "pastrez" si "nu-mi trebuie".
 *
 * Lista de facturi citite era un tabel cu cate un rand pe factura. Ca sa
 * hotarasti despre una, deschideai PDF-ul intr-o fila noua, te uitai, inchideai
 * fila, te intorceai, gaseai randul si bifai. La trei sute de facturi, asta
 * inseamna trei sute de file deschise si inchise, si un rand gresit bifat din
 * cand in cand fiindca lista s-a mutat intre timp.
 *
 * Aici factura e deja deschisa cand ajungi la ea, iar hotararea te duce la
 * urmatoarea. Se poate lucra numai din tastatura — Enter pastreaza, X arunca,
 * sagetile merg inainte si inapoi — si se vede tot timpul cat mai e.
 *
 * Ce se hotaraste aici nu salveaza nimic: se bifeaza sau se debifeaza in lista,
 * exact ca de mana. Salvarea ramane un pas al ei, la sfarsit, cand se stie ce
 * ramane — si pana atunci orice hotarare se poate intoarce.
 */

interface Props {
  /** Ordinea de verificat, fixata la deschidere: o lista care se muta sub mana ar incurca hotararile. */
  chei: string[];
  drafts: BulkDraft[];
  devicesMap: Map<string, MedicalDevice>;
  onSchimba: (key: string, u: Partial<BulkDraft>) => void;
  onAparate: (key: string) => void;
  onSalveaza: () => void;
  onScoateFisierele: () => void;
  seSalveaza: boolean;
  /** Alta fereastra deschisa deasupra: tastele sunt ale ei, nu ale noastre. */
  blocat?: boolean;
  onInchide: () => void;
}

const camp = 'w-full bg-white border-2 border-slate-200 rounded-xl px-3.5 py-2.5 text-[14px] font-bold text-slate-900 outline-none focus:border-blue-500 transition-colors';

const fmt = (n: number) => n.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Tasta apasata intr-un camp de scris e a campului. */
const scrieCineva = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
};

const VerificaFacturi: React.FC<Props> = ({
  chei, drafts, devicesMap, onSchimba, onAparate, onSalveaza, onScoateFisierele,
  seSalveaza, blocat, onInchide,
}) => {
  const dupaCheie = useMemo(() => new Map(drafts.map(d => [d.key, d])), [drafts]);
  /* Facturile scoase din lista intre timp nu mai au ce cauta in rand. */
  const ordine = useMemo(() => chei.filter(k => dupaCheie.has(k)), [chei, dupaCheie]);

  /* Se porneste de la prima neverificata: cine revine dupa o pauza nu ia totul de la capat. */
  const [poz, setPoz] = useState(() => {
    const i = chei.findIndex(k => !drafts.find(d => d.key === k)?.verificata);
    return i === -1 ? 0 : i;
  });
  const d = poz < ordine.length ? dupaCheie.get(ordine[poz]) : undefined;
  const gata = poz >= ordine.length;

  const verificate = ordine.filter(k => dupaCheie.get(k)?.verificata).length;
  /*
   * In antet se numara numai hotararile omului. Bifa pusa de regula la citire
   * nu e "pastrata": dupa prima factura pastrata, antetul spunea "39 pastrate",
   * fiindca numara si cele bifate dinainte de aplicatie.
   */
  const pastrateDeTine = ordine.filter(k => { const x = dupaCheie.get(k); return x?.verificata && x.include; }).length;
  const deoparte = verificate - pastrateDeTine;
  /* La sfarsit conteaza ce se va salva: si cele sarite, ramase cum le-a pus regula. */
  const pastrate = ordine.filter(k => dupaCheie.get(k)?.include).length;
  const sariteBifate = ordine.filter(k => { const x = dupaCheie.get(k); return !x?.verificata && x?.include; }).length;
  const pastrateToate = drafts.filter(x => x.include).length;
  const primaNeverificata = ordine.findIndex(k => !dupaCheie.get(k)?.verificata);

  /* PDF-ul facturii de acum, citit de pe disc abia cand se ajunge la ea. */
  const [pdf, setPdf] = useState<ArrayBuffer | null>(null);
  const [pdfRau, setPdfRau] = useState(false);
  useEffect(() => {
    let viu = true;
    setPdf(null);
    setPdfRau(false);
    if (!d?.file) { setPdfRau(true); return; }
    d.file.arrayBuffer().then(b => { if (viu) setPdf(b); }, () => { if (viu) setPdfRau(true); });
    return () => { viu = false; };
  }, [d?.key, d?.file]);
  const cadePdf = useCallback(() => setPdfRau(true), []);

  const inainte = useCallback(() => setPoz(p => Math.min(ordine.length, p + 1)), [ordine.length]);
  const inapoi = useCallback(() => setPoz(p => Math.max(0, p - 1)), []);
  const hotaraste = useCallback((pastrez: boolean) => {
    if (!d) return;
    onSchimba(d.key, { include: pastrez, verificata: true });
    inainte();
  }, [d, onSchimba, inainte]);

  /* Tastele. Numai cand nu se scrie intr-un camp si nu e alta fereastra deasupra. */
  useEffect(() => {
    if (blocat) return;
    const apasa = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (scrieCineva(e.target)) { (e.target as HTMLElement).blur(); return; }
        e.preventDefault(); onInchide(); return;
      }
      if (scrieCineva(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (gata) return;
      if (e.key === 'Enter' || e.key.toLowerCase() === 'k') { e.preventDefault(); hotaraste(true); }
      else if (e.key.toLowerCase() === 'x' || e.key === 'Delete') { e.preventDefault(); hotaraste(false); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); inainte(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); inapoi(); }
    };
    window.addEventListener('keydown', apasa);
    return () => window.removeEventListener('keydown', apasa);
  }, [blocat, gata, hotaraste, inainte, inapoi, onInchide]);

  const procent = ordine.length ? Math.round((verificate / ordine.length) * 100) : 100;
  const aparate = (d?.deviceIds || []).map(id => devicesMap.get(id)).filter(Boolean) as MedicalDevice[];

  return (
    <div className="fixed inset-0 z-[530] bg-slate-100 flex flex-col animate-fade-in" role="dialog" aria-modal="true" aria-label="Verifica facturile una cate una">
      {/* ── capul: unde esti, si cat mai e ── */}
      <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center gap-4 shrink-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-3 flex-wrap">
            <h3 className="text-[16px] font-black text-slate-900 tracking-tight">Verifici facturile</h3>
            <span className="text-[12px] font-bold text-slate-500 tabular-nums">
              {gata ? `${ordine.length} din ${ordine.length}` : `${poz + 1} din ${ordine.length}`}
              {' · '}{verificate} verificate · <span className="text-blue-700">{pastrateDeTine} pastrate</span>
              {deoparte > 0 && <> · {deoparte} deoparte</>}
            </span>
          </div>
          <div className="mt-2 h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div className="h-full bg-blue-600 rounded-full transition-all" style={{ width: `${procent}%` }} />
          </div>
        </div>
        <button onClick={onInchide} aria-label="Inapoi la lista"
          className="flex items-center gap-2 px-4 py-2.5 bg-slate-50 border border-slate-200 text-slate-700 rounded-xl text-[12px] font-bold hover:bg-slate-100 transition shrink-0">
          <X className="w-4 h-4" /> <span className="hidden sm:inline">Inapoi la lista</span>
        </button>
      </div>

      {gata ? (
        /* ── sfarsitul: ce ramane, si ce se face cu el ── */
        <div className="flex-1 overflow-y-auto flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white rounded-3xl border border-slate-200 shadow-xl p-6 sm:p-8 text-center">
            <CheckCircle2 className="w-14 h-14 text-emerald-500 mx-auto mb-4" />
            <h4 className="text-xl font-black text-slate-900 tracking-tight">Ai trecut prin toate</h4>
            <p className="text-[14px] font-semibold text-slate-600 mt-2">
              Din {ordine.length} {ordine.length === 1 ? 'factura' : 'facturi'} pastrezi{' '}
              <span className="font-black text-blue-700">{pastrate}</span>.
              {primaNeverificata !== -1 && (
                <span className="block text-amber-700 mt-1">
                  {ordine.length - verificate} {ordine.length - verificate === 1 ? 'a ramas sarita' : 'au ramas sarite'} — raman
                  cum le-a pus aplicatia{sariteBifate > 0 ? `, ${sariteBifate} dintre ele bifate` : ', nebifate'}.
                </span>
              )}
            </p>
            <p className="text-[12px] font-semibold text-slate-500 mt-3">
              Nimic nu s-a salvat inca. Se salveaza in aplicatie numai cele pastrate — {pastrateToate} in tot teancul.
            </p>
            <div className="mt-6 flex flex-col gap-2">
              <button onClick={onSalveaza} disabled={seSalveaza || pastrateToate === 0}
                className="w-full px-6 py-4 bg-blue-600 text-white rounded-2xl font-bold text-[14px] shadow-xl shadow-blue-600/20 hover:bg-blue-700 transition active:scale-[0.99] disabled:opacity-50 flex items-center justify-center gap-2">
                {seSalveaza ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                Salveaza {pastrateToate} {pastrateToate === 1 ? 'factura' : 'facturi'} in aplicatie
              </button>
              <button onClick={onScoateFisierele} disabled={pastrateToate === 0}
                className="w-full px-6 py-3.5 bg-white border-2 border-slate-200 text-slate-700 rounded-2xl font-bold text-[13px] hover:border-slate-300 transition disabled:opacity-50 flex items-center justify-center gap-2">
                <Download className="w-4 h-4" /> Scoate fisierele pentru ConectX
              </button>
              <div className="flex gap-2">
                {primaNeverificata !== -1 && (
                  <button onClick={() => setPoz(primaNeverificata)}
                    className="flex-1 px-4 py-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-2xl font-bold text-[12px] hover:bg-amber-100 transition">
                    La prima sarita
                  </button>
                )}
                <button onClick={() => setPoz(Math.max(0, ordine.length - 1))}
                  className="flex-1 px-4 py-3 bg-slate-50 border border-slate-200 text-slate-700 rounded-2xl font-bold text-[12px] hover:bg-slate-100 transition">
                  Inapoi la ultima
                </button>
                <button onClick={onInchide}
                  className="flex-1 px-4 py-3 bg-slate-50 border border-slate-200 text-slate-700 rounded-2xl font-bold text-[12px] hover:bg-slate-100 transition">
                  La lista
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : d && (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          {/* ── factura ── */}
          <div className="h-[42vh] lg:h-auto lg:flex-1 min-w-0 bg-slate-800 flex flex-col">
            {pdfRau ? (
              <div className="flex-1 flex flex-col items-center justify-center text-slate-300 gap-2 p-6 text-center">
                <FileText className="w-10 h-10" />
                <p className="text-[13px] font-bold">Factura nu se poate afisa.</p>
                <p className="text-[12px] text-slate-400">{d.eroare || d.fileName}</p>
              </div>
            ) : !pdf ? (
              <div className="flex-1 flex items-center justify-center"><Loader2 className="w-8 h-8 text-slate-400 animate-spin" /></div>
            ) : (
              <React.Suspense fallback={<div className="flex-1 flex items-center justify-center"><Loader2 className="w-8 h-8 text-slate-400 animate-spin" /></div>}>
                <div className="flex-1 min-h-0 flex flex-col">
                  <PdfCanvasViewer key={d.key} data={pdf} onFail={cadePdf} />
                </div>
              </React.Suspense>
            )}
          </div>

          {/* ── ce s-a citit, si hotararea ── */}
          <div className="lg:w-[440px] xl:w-[480px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col min-h-0 flex-1 lg:flex-none">
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
              {/* De ce a fost pusa unde e — regula se vede, ca sa se vada si cand greseste. */}
              <div className="flex flex-wrap gap-1.5">
                {d.verificata && (
                  <span className={`px-2.5 py-1 rounded-lg text-[11px] font-black ${d.include ? 'bg-blue-600 text-white' : 'bg-slate-700 text-white'}`}>
                    {d.include ? 'Ai pastrat-o' : 'Ai lasat-o deoparte'}
                  </span>
                )}
                {d.isDuplicate && (
                  <span className="px-2.5 py-1 bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[11px] font-black flex items-center gap-1">
                    <Copy className="w-3 h-3" /> Exista deja in aplicatie
                  </span>
                )}
                {d.eroare && (
                  <span className="px-2.5 py-1 bg-red-50 text-red-700 border border-red-200 rounded-lg text-[11px] font-black">{d.eroare}</span>
                )}
                {d.aMea && (
                  <span className="px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-black"
                    title={`Recunoscuta dupa: ${d.motive.join(', ')}`}>
                    Pare a ta · {d.motive[0]}
                  </span>
                )}
                {d.poate && (
                  <span className="px-2.5 py-1 bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-[11px] font-black">
                    Poate a ta · pomeneste un aparat
                  </span>
                )}
                {!d.aMea && !d.poate && !d.eroare && (
                  <span className="px-2.5 py-1 bg-slate-100 text-slate-500 border border-slate-200 rounded-lg text-[11px] font-black">
                    Niciun cuvant de-al tau
                  </span>
                )}
                {(d.aMea || d.poate) && (d.raport ? (
                  <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-black"
                    title={`${d.raport.fisier.name} — ${d.raport.device.name}`}>
                    Are raport de service
                  </span>
                ) : (
                  <span className="px-2.5 py-1 bg-red-50 text-red-700 border border-red-200 rounded-lg text-[11px] font-black">
                    Fara raport de service
                  </span>
                ))}
              </div>

              <div>
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">Ce s-a facturat</p>
                <textarea value={d.description} rows={2}
                  onChange={e => onSchimba(d.key, { description: e.target.value })}
                  placeholder="Denumirea din factura nu s-a putut citi"
                  aria-label="Denumirea produsului sau serviciului"
                  className={`${camp} mt-1 resize-none !text-[15px]`} />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">Furnizor</p>
                  <input value={d.supplier} onChange={e => onSchimba(d.key, { supplier: e.target.value })}
                    aria-label="Furnizorul" className={`${camp} mt-1`} />
                </div>
                <div>
                  <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">Nr. factura</p>
                  <input value={d.invoiceNumber} onChange={e => onSchimba(d.key, { invoiceNumber: e.target.value })}
                    aria-label="Numarul facturii" className={`${camp} mt-1 font-mono`} />
                </div>
                <div>
                  <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">Data</p>
                  <div className="mt-1">
                    <CampData value={d.issueDate} eticheta="Data emiterii" className={camp}
                      onChange={v => onSchimba(d.key, { issueDate: v })} />
                  </div>
                </div>
                <div>
                  <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">Suma</p>
                  <div className="mt-1">
                    <CampBani valoare={d.amount} moneda={d.currency} eticheta="Suma facturii" className={camp}
                      onChange={n => onSchimba(d.key, { amount: n })} />
                  </div>
                </div>
                <div>
                  <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">Moneda</p>
                  <select value={d.currency} onChange={e => onSchimba(d.key, { currency: e.target.value })}
                    aria-label="Moneda" className={`${camp} mt-1`}>
                    <option>RON</option><option>EUR</option><option>USD</option>
                  </select>
                </div>
              </div>

              {/* Aparatele, cu numele lor, nu doar o cifra. */}
              <div>
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">Aparate</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {aparate.map(a => (
                    <span key={a.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 border border-emerald-100 rounded-lg text-[12px] font-bold text-emerald-900 max-w-full">
                      <Box className="w-3 h-3 shrink-0" /><span className="truncate">{a.name}</span>
                    </span>
                  ))}
                  <button type="button" onClick={() => onAparate(d.key)}
                    className="px-2.5 py-1 rounded-lg border border-dashed border-slate-300 text-[12px] font-bold text-slate-600 hover:border-blue-400 hover:text-blue-700 transition">
                    {aparate.length ? 'Schimba'
                      : d.potriviri.length ? `${d.potriviri.length} ${d.potriviri.length === 1 ? 'propus' : 'propuse'} — alege`
                      : 'Alege aparatele'}
                  </button>
                </div>
              </div>

              <p className="text-[11px] font-semibold text-slate-400 truncate" title={d.cale ? `${d.cale}/${d.fileName}` : d.fileName}>
                {d.cale ? `${d.cale}/` : ''}{d.fileName}
              </p>
            </div>

            {/* ── hotararea ── */}
            <div className="shrink-0 border-t border-slate-200 bg-slate-50 p-3 sm:p-4 space-y-2.5">
              {d.isDuplicate && (
                <p className="text-[11px] font-bold text-amber-800 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  Pastrata, ar intra a doua oara. Verifica numarul inainte.
                </p>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <button onClick={() => hotaraste(false)}
                  className={`px-4 py-4 rounded-2xl border-2 font-black text-[14px] transition active:scale-[0.98] flex flex-col items-center gap-0.5 ${
                    d.verificata && !d.include ? 'bg-slate-700 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-700 hover:border-slate-500'
                  }`}>
                  <span className="flex items-center gap-2"><X className="w-4 h-4" /> Nu-mi trebuie</span>
                  <span className="text-[10px] font-bold opacity-60 hidden sm:block">tasta X</span>
                </button>
                <button onClick={() => hotaraste(true)}
                  className={`px-4 py-4 rounded-2xl border-2 font-black text-[14px] transition active:scale-[0.98] flex flex-col items-center gap-0.5 ${
                    d.verificata && d.include ? 'bg-blue-700 border-blue-700 text-white' : 'bg-blue-600 border-blue-600 text-white hover:bg-blue-700'
                  } shadow-lg shadow-blue-600/20`}>
                  <span className="flex items-center gap-2"><Check className="w-4 h-4" /> Pastrez</span>
                  <span className="text-[10px] font-bold opacity-70 hidden sm:block">tasta Enter</span>
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <button onClick={inapoi} disabled={poz === 0}
                  className="px-3 py-2 text-[12px] font-bold text-slate-600 hover:text-slate-900 rounded-lg disabled:opacity-30 flex items-center gap-1">
                  <ChevronLeft className="w-4 h-4" /> Inapoi
                </button>
                <span className="hidden sm:flex items-center gap-1.5 text-[10px] font-bold text-slate-400">
                  <Keyboard className="w-3.5 h-3.5" /> ← → navighezi · Esc iesi
                </span>
                <button onClick={inainte}
                  className="px-3 py-2 text-[12px] font-bold text-slate-600 hover:text-slate-900 rounded-lg flex items-center gap-1">
                  Sari <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              {d.amount > 0 && (
                <p className="text-center text-[11px] font-bold text-slate-500 tabular-nums">
                  {fmt(d.amount)} {d.currency}{d.issueDate ? ` · ${d.issueDate.split('-').reverse().join('.')}` : ''}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default VerificaFacturi;
