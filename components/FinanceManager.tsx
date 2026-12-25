
import React, { useState, useMemo, useCallback, useRef, Suspense, lazy } from 'react';
import {
  Receipt, ShieldCheck, TrendingUp, Plus, X, Search, Loader2, Upload, FileText,
  CheckCircle, AlertTriangle, Clock, Trash2, Pencil, Download, Wallet, CalendarClock, Landmark,
  FolderOpen, FileSpreadsheet, FileSignature, ShoppingCart, FolderTree,
  Eye,
} from 'lucide-react';
import { MedicalDevice, Invoice, InvoiceStatus, Contract, Referat, FoundationDoc, Comanda, normaliseInvoiceStatus } from '../types';
import ContractManager from './ContractManager';
import { saveFileAs, dataUrlToBlob } from '../services/fileService';
import { buildPath, uploadDataUrl, resolveSource } from '../services/fileStorage';

import Portal from './Portal';
import useEscape from './useEscape';
import useTragere from './useTragere';
import Pager, { usePagination, PageSizePicker } from './Pager';
import ConfirmDialog from './ConfirmDialog';
import { extractInvoiceFields, pdfItemsToText } from '../services/invoiceParse';
import {
  triaza, gasesteRaport, iaCuvintele, punCuvintele, CUVINTE_IMPLICITE, RaportGasit,
} from '../services/trierFacturi';
import { deschidePdf, inchidePdf, textulPaginilor } from '../services/pdfLucru';
import CampBani from './CampBani';
const VerificaFacturi = React.lazy(() => import('./VerificaFacturi'));
import { potrivesteAparate, deLegatSingur, Potrivire } from '../services/asociereAparate';
import { notify } from '../services/notices';
import { scrieTabel } from '../services/exportExcel';
import { ocrPdf, needsOcr } from '../services/invoiceOcr';
const FinanceCharts = lazy(() => import('./FinanceCharts'));
const ReferatManager = lazy(() => import('./ReferatManager'));
const FoundationDocManager = lazy(() => import('./FoundationDocManager'));
const BugetPanel = lazy(() => import('./BugetPanel'));
const ComenziManager = lazy(() => import('./ComenziManager'));
const DosarAchizitie = lazy(() => import('./DosarAchizitie'));

interface FinanceManagerProps {
  devices: MedicalDevice[];
  invoices: Invoice[];
  referate: Referat[];
  foundationDocs: FoundationDoc[];
  comenzi: Comanda[];
  /** Contractele din tabelul lor, inclusiv cele fara niciun aparat bifat. */
  contracte?: Contract[];
  onUpsertInvoice: (invoice: Invoice) => void;
  onDeleteInvoice: (id: string) => void;
  onSaveContract: (contract: Contract, deviceIds: string[]) => void;
  onUpsertReferat: (r: Referat) => void;
  onDeleteReferat: (id: string) => void;
  onUpsertFoundationDoc: (d: FoundationDoc) => void;
  onDeleteFoundationDoc: (id: string) => void;
  onUpsertComanda: (c: Comanda) => void;
  onDeleteComanda: (id: string) => void;
  canDelete: boolean;
  /** Tab-ul cu care se deschide modulul, cand se vine dintr-un anume loc. */
  tabInitial?: FinanceTab;
}

type FinanceTab = 'OVERVIEW' | 'DOSARE' | 'INVOICES' | 'BUDGET' | 'REFERATE' | 'FUNDAMENTARE' | 'COMENZI' | 'CONTRACTS';

const emptyForm = () => ({
  invoiceNumber: '',
  supplier: '',
  issueDate: new Date().toISOString().split('T')[0],
  dueDate: '',
  amount: 0,
  currency: 'RON',
  status: InvoiceStatus.NOT_UPLOADED,
  uploadedAt: '',
  contractNumber: '',
  orderNumber: '',
  budgetArticle: '',
  description: '',
  fileUrl: '',
  fileName: '',
  fileSize: 0,
});

/**
 * Statusul unei facturi vechi poate fi orice sir din vremea platilor; il
 * aducem la cele doua stari actuale de fiecare data cand il citim.
 */
export const effectiveStatus = (inv: Invoice): InvoiceStatus =>
  normaliseInvoiceStatus(inv.status);

const STATUS_STYLES: Record<InvoiceStatus, string> = {
  [InvoiceStatus.UPLOADED]: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  [InvoiceStatus.NOT_UPLOADED]: 'bg-amber-50 text-amber-700 border-amber-200',
};

const STATUS_LABELS: Record<InvoiceStatus, string> = {
  [InvoiceStatus.UPLOADED]: 'Incarcata ConectX',
  [InvoiceStatus.NOT_UPLOADED]: 'Neincarcata ConectX',
};


export interface BulkDraft {
  /** Cheie stabila: randurile se sterg din lista, iar indicele se muta. */
  key: string;
  include: boolean;
  /**
   * Hotarat de om, nu de regula.
   *
   * Bifa de la citire e o presupunere a aplicatiei, dupa cuvinte. Fara semnul
   * asta nu se putea spune, intr-un teanc de trei sute, care au fost deja
   * privite si care doar au ramas cum le-a pus regula.
   */
  verificata?: boolean;
  isDuplicate: boolean;
  invoiceNumber: string;
  supplier: string;
  issueDate: string;
  dueDate: string;
  amount: number;
  currency: string;
  contractNumber: string;
  /** Comanda de la care a plecat factura, cand e trecuta pe ea. */
  orderNumber: string;
  /** Ce s-a facturat, citit din tabelul de pozitii al facturii. */
  description: string;
  /** Recunoscuta ca a serviciului tehnic, dupa denumire. */
  aMea: boolean;
  /** Pomeneste un aparat de-al nostru, dar niciun cuvant nu s-a potrivit. */
  poate: boolean;
  /** De ce a fost socotita a noastra — scris, ca sa se vada cand regula greseste. */
  motive: string[];
  /** Raportul de service gasit pe aparat, cand exista. */
  raport: RaportGasit | null;
  deviceIds: string[];
  /** De ce a fost legat fiecare aparat — se vede si se poate schimba. */
  potriviri: Potrivire[];
  /**
   * Fisierul de pe disc, nu continutul lui.
   *
   * Un folder de doua sute de facturi ar fi insemnat vreo cincizeci de
   * megaocteti de base64 tinuti in memorie cat timp cineva se uita prin lista.
   * File-ul e doar o trimitere spre disc; se citeste la salvare, pentru cele
   * pastrate, si la deschiderea previzualizarii.
   */
  file: File | null;
  fileName: string;
  /** Ce n-a mers la citire, ca sa nu para o factura goala. */
  eroare?: string;
  /** Din ce subfolder vine, cand folderul ales are mai multe. */
  cale?: string;
}

/** Browserele care nu stiu de webkitdirectory lasa sa se aleaga doar fisiere. */
const stieFoldere = typeof HTMLInputElement !== 'undefined'
  && 'webkitdirectory' in HTMLInputElement.prototype;

/** Invoice PDFs live in Storage now; older ones are still inline. */
const downloadInvoicePdf = async (inv: Invoice) => {
  const source = await resolveSource({ path: inv.filePath, url: inv.fileUrl });
  if (source.blob || source.dataUrl) {
    await saveFileAs(inv.fileName || `${inv.invoiceNumber}.pdf`, source.blob || source.dataUrl!);
  }
};

const FinanceManager: React.FC<FinanceManagerProps> = ({
  devices, invoices, referate, foundationDocs, comenzi, contracte = [],
  onUpsertInvoice, onDeleteInvoice, onSaveContract,
  onUpsertReferat, onDeleteReferat, onUpsertFoundationDoc, onDeleteFoundationDoc,
  onUpsertComanda, onDeleteComanda,
  canDelete, tabInitial,
}) => {
  // Sumarul e punctul de plecare obisnuit, dar cand se intra de pe Panou,
  // apasand pe un referat sau pe un contract, se deschide direct lista lui.
  const [tab, setTab] = useState<FinanceTab>(tabInitial || 'OVERVIEW');
  // Cand se apasa pe insigna de documente a unui referat, se trece pe tab-ul
  // celalalt cu lista deja restransa la dosarul lui.
  const [dosarReferat, setDosarReferat] = useState<string | null>(null);
  /** Referatul din care se incepe o fundamentare noua, o singura data. */
  const [faDinReferat, setFaDinReferat] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm());
  // The browser's own confirm() looked like a system fault next to the rest of
  // the app, and on a phone it is a grey slab with the site's hostname on it.
  const [pendingDelete, setPendingDelete] = useState<Invoice | null>(null);
  useEscape(() => setIsEditing(false), isEditing);
  const [selectedDeviceIds, setSelectedDeviceIds] = useState<string[]>([]);
  const [deviceSearch, setDeviceSearch] = useState('');
  const [listSearch, setListSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | InvoiceStatus>('ALL');
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractNote, setExtractNote] = useState('');
  // Ce a citit efectiv din PDF. Cand un camp iese gresit, asta e diferenta
  // dintre "textul e bun, tiparul a gresit" si "PDF-ul nu contine text".
  const [readLines, setReadLines] = useState<string[]>([]);
  const [showRead, setShowRead] = useState(false);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  // Bulk folder import
  const bulkInputRef = useRef<HTMLInputElement>(null);
  const [bulkDrafts, setBulkDrafts] = useState<BulkDraft[] | null>(null);
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 });
  const [isBulkProcessing, setIsBulkProcessing] = useState(false);
  const [isBulkSaving, setIsBulkSaving] = useState(false);
  /** Cautare in lista: un folder de o luna are peste o suta de facturi. */
  const [bulkFiltru, setBulkFiltru] = useState('');
  /** Factura pentru care se aleg aparatele, si cautarea din fereastra. */
  const [aparateLa, setAparateLa] = useState<string | null>(null);
  const [cautaAparat, setCautaAparat] = useState('');

  const bifate = useMemo(() => (bulkDrafts || []).filter(d => d.include).length, [bulkDrafts]);
  /** "ale mele" / "fara raport" / cele inca nehotarate / tot ce e in folder. */
  const [bulkVedere, setBulkVedere] = useState<'ALE_MELE' | 'FARA_RAPORT' | 'NEVERIFICATE' | 'TOT'>('ALE_MELE');
  /** Verificarea una cate una: ordinea facturilor, fixata cand a pornit. */
  const [verific, setVerific] = useState<string[] | null>(null);
  /** Inchiderea listei citite, cand ar pierde munca. */
  const [intrebInchidereBulk, setIntrebInchidereBulk] = useState(false);
  // Lista de cuvinte e a lor, nu a mea: fiecare spital scrie altfel pe facturi,
  // iar o regula pe care n-o poti corecta devine repede una in care nu ai
  // incredere. Se schimba din aceeasi fereastra, si se aplica pe loc.
  const [cuvinteDeschis, setCuvinteDeschis] = useState(false);
  const [cuvinteText, setCuvinteText] = useState('');
  const numarate = useMemo(() => {
    const d = bulkDrafts || [];
    return {
      aleMele: d.filter(x => x.aMea).length,
      poate: d.filter(x => x.poate).length,
      faraRaport: d.filter(x => (x.aMea || x.poate) && !x.raport).length,
      neverificate: d.filter(x => !x.verificata).length,
    };
  }, [bulkDrafts]);
  const bulkVizibile = useMemo(() => {
    const q = bulkFiltru.toLowerCase().trim();
    const dupaVedere = (bulkDrafts || []).filter(d =>
      bulkVedere === 'TOT' ? true
      : bulkVedere === 'FARA_RAPORT' ? ((d.aMea || d.poate) && !d.raport)
      : bulkVedere === 'NEVERIFICATE' ? !d.verificata
      : (d.aMea || d.poate));
    if (!q) return dupaVedere;
    return dupaVedere.filter(d =>
      d.invoiceNumber.toLowerCase().includes(q)
      || d.supplier.toLowerCase().includes(q)
      || d.description.toLowerCase().includes(q)
      || d.fileName.toLowerCase().includes(q)
      || (d.cale || '').toLowerCase().includes(q));
  }, [bulkDrafts, bulkFiltru, bulkVedere]);

  const devicesMap = useMemo(() => new Map(devices.map(d => [d.id, d])), [devices]);

  const globalContracts = useMemo(() => Array.from(
    new Map<string, Contract>(
      devices.flatMap(d => d.contracts || []).map(c => [c.contractNumber, c])
    ).values()
  ), [devices]);

  // ---- Overview aggregations ----
  const dominantCurrency = useMemo(() => {
    const counts: Record<string, number> = {};
    invoices.forEach(i => { counts[i.currency] = (counts[i.currency] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'RON';
  }, [invoices]);

  const totals = useMemo(() => {
    const inCurrency = invoices.filter(i => i.currency === dominantCurrency);
    const thisYear = new Date().getFullYear().toString();
    return {
      yearTotal: inCurrency.filter(i => i.issueDate?.startsWith(thisYear)).reduce((s, i) => s + i.amount, 0),
      neincarcatValoare: inCurrency
        .filter(i => effectiveStatus(i) === InvoiceStatus.NOT_UPLOADED)
        .reduce((s, i) => s + i.amount, 0),
      neincarcatNumar: invoices.filter(i => effectiveStatus(i) === InvoiceStatus.NOT_UPLOADED).length,
      contractsAnnual: globalContracts.reduce((s, c) => s + (c.annualCost || 0), 0),
    };
  }, [invoices, dominantCurrency, globalContracts]);

  const monthlyData = useMemo(() => {
    const now = new Date();
    const sums = new Map<string, number>();
    for (const invoice of invoices) {
      if (invoice.currency !== dominantCurrency || !invoice.issueDate) continue;
      const key = invoice.issueDate.slice(0, 7);
      sums.set(key, (sums.get(key) || 0) + invoice.amount);
    }
    return Array.from({length: 12}, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
      const month = String(d.getMonth() + 1).padStart(2, '0');
      return {
        month: d.toLocaleDateString('ro-RO', {month:'short', year:'2-digit'}),
        total: sums.get(d.getFullYear() + '-' + month) || 0,
        previous: sums.get((d.getFullYear() - 1) + '-' + month) || 0,
      };
    });
  }, [invoices, dominantCurrency]);

  const expiringContracts = useMemo(() => {
    const today = new Date();
    const limit = new Date();
    limit.setDate(limit.getDate() + 90);
    return globalContracts
      .filter(c => { const end = new Date(c.endDate); return end >= today && end <= limit; })
      .sort((a, b) => a.endDate.localeCompare(b.endDate));
  }, [globalContracts]);

  const topDevicesByCost = useMemo(() => {
    const costs = new Map<string, number>();
    invoices.forEach(inv => {
      if (inv.currency !== dominantCurrency) return;
      const share = inv.deviceIds.length > 0 ? inv.amount / inv.deviceIds.length : 0;
      inv.deviceIds.forEach(id => costs.set(id, (costs.get(id) || 0) + share));
    });
    return Array.from(costs.entries())
      .map(([id, total]) => ({ device: devicesMap.get(id), total }))
      .filter(x => x.device)
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);
  }, [invoices, devicesMap, dominantCurrency]);

  // ---- Invoice list filtering ----
  const filteredInvoices = useMemo(() => {
    const q = listSearch.toLowerCase();
    return invoices
      .filter(inv => statusFilter === 'ALL' || effectiveStatus(inv) === statusFilter)
      .filter(inv => !q ||
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.supplier.toLowerCase().includes(q) ||
        (inv.contractNumber || '').toLowerCase().includes(q) ||
        (inv.description || '').toLowerCase().includes(q) ||
        // also by the devices the cost is attached to, which is how someone
        // usually arrives here: from a piece of equipment, not from a number
        (inv.deviceIds || []).some(id => {
          const d = devices.find(x => x.id === id);
          return !!d && (d.name.toLowerCase().includes(q) || (d.serialNumber || '').toLowerCase().includes(q));
        }))
      .sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || ''));
  }, [invoices, listSearch, statusFilter, devices]);

  const { pageItems: pagedInvoices, page, pageSize, setPageSize, pageCount, goToPage, topRef } =
    usePagination(filteredInvoices, 'meditrack_invoices_page_size');

  // ---- PDF auto-detection ----
  /*
   * Citirea unei facturi, indiferent de unde vine fisierul.
   *
   * Era legata de evenimentul input-ului, deci singurul drum spre ea trecea
   * prin fereastra de alegere a fisierului. Acum primeste un File, si-l poate
   * da si input-ul, si un fisier tras cu mouse-ul peste formular.
   */
  const citesteFactura = useCallback(async (file: File | null | undefined) => {
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setExtractNote(`"${file.name}" nu e un PDF. Factura se incarca in format PDF.`);
      return;
    }
    setIsExtracting(true);
    setExtractNote('');
    try {
      const arrayBuffer = await file.arrayBuffer();
      const base64 = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsDataURL(new Blob([arrayBuffer], { type: 'application/pdf' }));
      });

      const pdf = await deschidePdf(arrayBuffer);
      // Documentul se inchide la sfarsit, orice s-ar intampla: altfel ramane
      // viu in memorie, cu firul lui, pana se inchide pagina.
      let text = '';
      let prinOcr = false;
      let ocrEsuat = '';
      try {
      // O pagina o data: coordonatele o iau de la capat la fiecare pagina, iar
      // randurile se reconstruiesc din ele.
      const pagini: string[] = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const content = await (await pdf.getPage(i)).getTextContent();
        pagini.push(pdfItemsToText(content.items as any));
      }
      text = pagini.join('\n');

      // Textul propriu al PDF-ului se arata din acest moment, chiar daca e
      // slab si chiar daca OCR-ul de mai jos nu porneste: "PDF-ul nu contine
      // text" e un raspuns, "citirea a esuat" nu e.
      setReadLines(text.split('\n').filter(Boolean));

      // Factura scanata nu are text, are o poza a paginii. Fara asta, toate
      // campurile ieseau goale si nimic nu spunea de ce.
      if (needsOcr(text)) {
        setExtractNote('PDF-ul pare scanat — se citeste cu OCR, dureaza putin...');
        try {
          text = await ocrPdf(pdf, (pag, din, procent) =>
            setExtractNote(`Se citeste cu OCR: pagina ${pag} din ${din} (${procent}%)`));
          prinOcr = true;
        } catch {
          // Motorul OCR se descarca la prima folosire. Fara internet, sau in
          // spatele unui proxy care blocheaza CDN-ul, nu porneste — si merita
          // spus asta, nu "a esuat".
          ocrEsuat = 'PDF-ul e scanat (nu contine text), iar motorul OCR nu s-a putut incarca — verifica internetul sau completeaza manual';
        }
      }
      } finally {
        await inchidePdf(pdf);
      }
      const fields = extractInvoiceFields(text, file.name, devices, globalContracts);
      if (prinOcr) setReadLines(fields.lines);

      setForm(prev => ({
        ...prev,
        invoiceNumber: fields.invoiceNumber || prev.invoiceNumber,
        amount: fields.amount || prev.amount,
        currency: fields.currency,
        issueDate: fields.issueDate || prev.issueDate,
        // Scadenta era citita si aruncata: campul exista in formular, dar nimic
        // nu il completa, si se tasta de mana la fiecare factura.
        dueDate: fields.dueDate || prev.dueDate,
        contractNumber: fields.contractNumber || prev.contractNumber,
        orderNumber: fields.orderNumber || prev.orderNumber,
        supplier: fields.supplier || prev.supplier,
        description: fields.description || prev.description,
        fileUrl: base64,
        fileName: file.name,
        fileSize: file.size,
      }));
      if (fields.deviceIds.length > 0) {
        setSelectedDeviceIds(prev => Array.from(new Set([...prev, ...fields.deviceIds])));
      }
      // Spune si ce a gasit, si ce n-a gasit: un camp ramas gol se vede greu
      // intr-un formular lung, iar suma gresita se corecteaza doar daca stii
      // ca trebuie sa te uiti la ea.
      const gasit = [
        fields.invoiceNumber && `nr. ${fields.invoiceNumber}`,
        fields.amount && `${fields.amount.toLocaleString('ro-RO', { minimumFractionDigits: 2 })} ${fields.currency}`,
        fields.issueDate && `emisa ${fields.issueDate}`,
        fields.dueDate && `scadenta ${fields.dueDate}`,
        fields.deviceIds.length && `${fields.deviceIds.length} dispozitiv${fields.deviceIds.length === 1 ? '' : 'e'}`,
        fields.contractNumber && `contract ${fields.contractNumber}`,
        fields.orderNumber && `comanda ${fields.orderNumber}`,
      ].filter(Boolean);
      const lipsa = [
        !fields.invoiceNumber && 'numarul',
        !fields.amount && 'suma',
        !fields.issueDate && 'data',
      ].filter(Boolean);
      setExtractNote(
        ocrEsuat ? ocrEsuat
        : (prinOcr ? 'Scanat, citit cu OCR. ' : '')
          + (gasit.length ? `Detectat: ${gasit.join(' · ')}` : 'PDF atasat, dar nu am recunoscut niciun camp')
          + (lipsa.length ? ` — completeaza ${lipsa.join(' si ')}` : '')
      );
    } catch (err: any) {
      setExtractNote(`PDF atasat, dar citirea a esuat${err?.message ? `: ${err.message}` : ''}`);
    } finally {
      setIsExtracting(false);
      if (pdfInputRef.current) pdfInputRef.current.value = '';
    }
  }, [devices, globalContracts]);

  const handlePdfUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    void citesteFactura(e.target.files?.[0]);
  }, [citesteFactura]);

  // ---- Bulk folder import ----
  /*
   * Citirea unui teanc de facturi, indiferent de unde vin fisierele.
   *
   * La fel ca mai sus: era legata de input, deci se putea ajunge la ea doar
   * alegand un folder. Acum primeste o lista de fisiere, iar lista poate veni
   * si dintr-o mana care trage un teanc de PDF-uri peste pagina.
   */
  const proceseazaFacturi = useCallback(async (toate: File[]) => {
    /*
     * In ordinea din folder, cum le vede omul pe calculator. Browserul le da
     * dintr-un folder in ce ordine vrea el, si verificarea una cate una ar fi
     * sarit de la factura 48 la 5 si apoi la 54.
     */
    const cale = (f: File) => ((f as any).webkitRelativePath as string) || f.name;
    const files = toate
      .filter(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'))
      .sort((a, b) => cale(a).localeCompare(cale(b), 'ro', { numeric: true, sensitivity: 'base' }));
    if (files.length === 0) {
      // Un folder de facturi are si altceva in el. Tacerea ar parea defectiune.
      notify(toate.length
        ? `${toate.length} fisier${toate.length === 1 ? '' : 'e'}, dar niciun PDF.`
        : 'Nu s-a ales niciun fisier.', 'warning');
      if (bulkInputRef.current) bulkInputRef.current.value = '';
      return;
    }

    setIsBulkProcessing(true);
    setBulkProgress({ done: 0, total: files.length });
    setBulkDrafts(null);
    const cuvinte = iaCuvintele();

    const existingNumbers = new Set(invoices.map(i => i.invoiceNumber.toLowerCase().trim()).filter(Boolean));
    const seenInBatch = new Set<string>();
    const drafts: (BulkDraft | undefined)[] = new Array(files.length);

    /*
     * Textul fiecarei facturi, cate trei deodata pe firul comun.
     *
     * Una dupa alta, citirea astepta la fiecare pagina dupa firul de lucru, care
     * statea apoi degeaba cat se analiza textul. Cu trei in zbor, firul are
     * mereu ceva de facut. Mai multe n-ar ajuta — e un singur fir — si ar tine
     * mai multe facturi deodata in memorie.
     */
    const texte: (string | Error)[] = new Array(files.length);
    let urmatoarea = 0;
    let gata = 0;
    const lucreaza = async () => {
      while (urmatoarea < files.length) {
        const fi = urmatoarea++;
        try {
          const pagini = await textulPaginilor(await files[fi].arrayBuffer(), items => pdfItemsToText(items));
          texte[fi] = pagini.join('\n');
        } catch (err: any) {
          texte[fi] = err instanceof Error ? err : new Error(String(err));
        }
        setBulkProgress({ done: ++gata, total: files.length });
      }
    };
    await Promise.all([lucreaza(), lucreaza(), lucreaza()]);

    /*
     * Analiza, apoi, in ordinea fisierelor. Duplicatele din acelasi folder se
     * recunosc dupa ordinea lor — prima e originalul — si citite in paralel ar
     * fi iesit la intamplare care e care.
     */
    for (let fi = 0; fi < files.length; fi++) {
      const file = files[fi];
      const cale = ((file as any).webkitRelativePath as string || '')
        .split('/').slice(0, -1).join('/');
      try {
        const text = texte[fi];
        if (text instanceof Error) throw text;

        const fields = extractInvoiceFields(text, file.name, devices, globalContracts);
        const dataFact = fields.issueDate || new Date().toISOString().split('T')[0];
        const triere = triaza(fields.description, fields.deviceIds, devices, cuvinte);
        const numKey = fields.invoiceNumber.toLowerCase().trim();
        const isDuplicate = !!numKey && (existingNumbers.has(numKey) || seenInBatch.has(numKey));
        if (numKey) seenInBatch.add(numKey);

        drafts[fi] = ({
          key: `${fi}-${file.name}`,
          // Bifate din start doar cele recunoscute ca ale noastre: dintr-un
          // folder de treizeci, restul nu are ce cauta in aplicatie.
          include: !isDuplicate && triere.aMea,
          isDuplicate,
          invoiceNumber: fields.invoiceNumber || file.name.replace(/\.pdf$/i, ''),
          supplier: fields.supplier,
          issueDate: fields.issueDate || new Date().toISOString().split('T')[0],
          dueDate: fields.dueDate,
          amount: fields.amount,
          currency: fields.currency,
          contractNumber: fields.contractNumber,
          orderNumber: fields.orderNumber,
          description: fields.description,
          aMea: triere.aMea, poate: triere.poate, motive: triere.motive,
          raport: gasesteRaport(deLegatSingur(fields.potriviri), devices, dataFact),
          // Se leaga singure doar potrivirile sigure — seria si modelul. Ce
          // vine din denumire sau din contract se propune in fereastra.
          deviceIds: deLegatSingur(fields.potriviri),
          potriviri: fields.potriviri,
          file,
          fileName: file.name,
          cale,
        });
      } catch (err: any) {
        drafts[fi] = ({
          key: `${fi}-${file.name}`,
          include: false, isDuplicate: false,
          invoiceNumber: file.name.replace(/\.pdf$/i, ''), supplier: '', amount: 0, currency: 'RON',
          issueDate: new Date().toISOString().split('T')[0], dueDate: '',
          contractNumber: '', orderNumber: '', description: '', aMea: false, poate: false, motive: [], raport: null,
          deviceIds: [], potriviri: [], file, fileName: file.name, cale,
          eroare: err?.message ? `Nu s-a putut citi: ${err.message}` : 'Nu s-a putut citi PDF-ul',
        });
      }
    }

    setIsBulkProcessing(false);
    setBulkDrafts(drafts.filter(Boolean) as BulkDraft[]);
    if (bulkInputRef.current) bulkInputRef.current.value = '';
  }, [devices, globalContracts, invoices]);

  const handleBulkImport = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    void proceseazaFacturi(Array.from(e.target.files || []));
  }, [proceseazaFacturi]);

  /* Facturile trase cu mouse-ul: peste toata pagina, sau peste caseta de
     import PDF din formularul unei singure facturi. */
  const tragereLista = useTragere(useCallback((f: File[]) => { void proceseazaFacturi(f); }, [proceseazaFacturi]));
  const tragereFormular = useTragere(useCallback((f: File[]) => { void citesteFactura(f[0]); }, [citesteFactura]), true);

  const updateBulkDraft = useCallback((key: string, updates: Partial<BulkDraft>) => {
    setBulkDrafts(prev => prev ? prev.map(d => d.key === key ? { ...d, ...updates } : d) : prev);
  }, []);

  /** Scoate din lista facturile de care nu e nevoie. Fisierele raman pe disc. */
  const stergeDinLista = useCallback((chei: string[]) => {
    const deScos = new Set(chei);
    setBulkDrafts(prev => prev ? prev.filter(d => !deScos.has(d.key)) : prev);
  }, []);

  const bifeazaToate = useCallback((valoare: boolean) => {
    setBulkDrafts(prev => prev ? prev.map(d => ({ ...d, include: valoare })) : prev);
  }, []);

  /**
   * Deschide PDF-ul, ca sa se poata alege uitandu-te la el, nu ghicind dupa
   * numele fisierului.
   */
  const vezuPdf = useCallback((d: BulkDraft) => {
    if (!d.file) return;
    const url = URL.createObjectURL(d.file);
    const fereastra = window.open(url, '_blank', 'noopener');
    if (!fereastra) notify('Browserul a blocat fereastra cu factura.', 'warning');
    // Nu imediat: Chrome nu apuca sa citeasca blob-ul daca se elibereaza acum.
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }, []);

  /**
   * Pachetul pentru ConectX: factura si raportul ei de service, impreuna.
   *
   * Incarcarea propriu-zisa nu se poate face de aici — ConectX e alt sistem, si
   * n-am cum sa intru in el in numele nimanui. Dar tot ce se face inainte de ea
   * da: un dosar pe factura, cu ambele documente inauntru, gata de urcat.
   */
  const [seFacePachet, setSeFacePachet] = useState(false);
  const descarcaPachetele = useCallback(async () => {
    if (!bulkDrafts) return;
    const alese = bulkDrafts.filter(d => d.include && d.file);
    if (alese.length === 0) return;
    setSeFacePachet(true);
    try {
      const curat = (t: string) => t.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
      // Numele incepe cu numarul facturii, ca perechea sa stea una langa alta
      // in orice lista de fisiere, si ca la ConectX sa se scrie "1001" in
      // casuta de cautare si sa apara amandoua.
      const numeleLor = (d: BulkDraft) => {
        const baza = `${curat(d.invoiceNumber || 'factura')}`
          + `${d.supplier ? ` - ${curat(d.supplier).slice(0, 40)}` : ''}`;
        return { factura: `${baza} - factura.pdf`, raport: `${baza} - raport service.pdf` };
      };
      const continutulRaportului = async (d: BulkDraft): Promise<Blob | null> => {
        if (!d.raport) return null;
        const sursa = await resolveSource({ path: d.raport.fisier.path, url: d.raport.fisier.url })
          .catch(() => ({ blob: null, dataUrl: null } as any));
        return sursa.blob || (sursa.dataUrl ? dataUrlToBlob(sursa.dataUrl) : null);
      };

      let faraRaport = 0;
      let fisiere = 0;

      /*
       * Fisierele se urca in ConectX unul cate unul, deci trebuie sa ajunga
       * rasfirate pe disc, nu impachetate. Cand browserul stie sa scrie
       * intr-un folder ales — Chrome si Edge pe calculator — se scriu direct
       * acolo, si nu mai e nimic de dezarhivat. In rest, un zip fara dosare,
       * din care ies toate fisierele odata.
       */
      const alegeFolder = (window as any).showDirectoryPicker;
      if (typeof alegeFolder === 'function') {
        let dir: any;
        try {
          dir = await alegeFolder({ mode: 'readwrite', id: 'conectx' });
        } catch (err: any) {
          if (err?.name === 'AbortError') { setSeFacePachet(false); return; }
          dir = null;
        }
        if (dir) {
          const scrie = async (nume: string, continut: Blob) => {
            const h = await dir.getFileHandle(nume, { create: true });
            const w = await h.createWritable();
            await w.write(continut);
            await w.close();
            fisiere++;
          };
          for (const d of alese) {
            const n = numeleLor(d);
            await scrie(n.factura, d.file!);
            const raport = await continutulRaportului(d);
            if (raport) await scrie(n.raport, raport); else faraRaport++;
          }
          notify(`${fisiere} fisiere puse in folder`
            + (faraRaport ? ` — ${faraRaport} fara raport de service` : ''),
            faraRaport ? 'warning' : 'success');
          setSeFacePachet(false);
          return;
        }
      }

      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      for (const d of alese) {
        const n = numeleLor(d);
        zip.file(n.factura, d.file!); fisiere++;
        const raport = await continutulRaportului(d);
        if (raport) { zip.file(n.raport, raport); fisiere++; } else faraRaport++;
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      await saveFileAs(`Pentru_ConectX_${new Date().toISOString().split('T')[0]}.zip`, blob);
      notify(`${fisiere} fisiere, fara dosare — se dezarhiveaza odata`
        + (faraRaport ? ` · ${faraRaport} fara raport de service` : ''),
        faraRaport ? 'warning' : 'success');
    } catch (err: any) {
      notify(`Fisierele nu au putut fi scoase${err?.message ? `: ${err.message}` : ''}`, 'error');
    } finally {
      setSeFacePachet(false);
    }
  }, [bulkDrafts]);

  const handleBulkSave = useCallback(async () => {
    if (!bulkDrafts) return;
    const toSave = bulkDrafts.filter(d => d.include && d.invoiceNumber.trim());
    if (toSave.length === 0) return;
    setIsBulkSaving(true);
    setBulkProgress({ done: 0, total: toSave.length });
    for (let i = 0; i < toSave.length; i++) {
      const d = toSave[i];
      const id = crypto.randomUUID();
      // PDF-ul se citeste de pe disc abia acum, doar pentru cele pastrate.
      let filePath: string | undefined;
      let inlineUrl: string | undefined;
      if (d.file) {
        inlineUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(d.file!);
        }).catch(() => undefined);
      }
      if (inlineUrl?.startsWith('data:')) {
        const uploaded = await uploadDataUrl(buildPath('invoices', id, id, d.fileName || 'factura.pdf'), inlineUrl);
        if (uploaded.path) { filePath = uploaded.path; inlineUrl = undefined; }
      }
      setBulkProgress({ done: i + 1, total: toSave.length });
      await onUpsertInvoice({
        id,
        invoiceNumber: d.invoiceNumber.trim(),
        supplier: d.supplier.trim() || 'Necunoscut',
        issueDate: d.issueDate,
        dueDate: d.dueDate || undefined,
        amount: d.amount,
        currency: d.currency,
        status: InvoiceStatus.NOT_UPLOADED,
        contractNumber: d.contractNumber || undefined,
        orderNumber: d.orderNumber || undefined,
        description: d.description.trim() || undefined,
        deviceIds: d.deviceIds,
        filePath,
        fileUrl: inlineUrl,
        fileName: d.fileName || undefined,
        fileSize: d.file?.size,
      });
    }
    setIsBulkSaving(false);
    setBulkDrafts(null);
    setTab('INVOICES');
    notify(`${toSave.length} factur${toSave.length === 1 ? 'a salvata' : 'i salvate'}`, 'success');
  }, [bulkDrafts, onUpsertInvoice]);

  // ---- Centralizator Excel export ----
  const handleExportExcel = useCallback(async () => {
    if (invoices.length === 0) return;
    const randuri = [...invoices]
      .sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || ''))
      .map(inv => [
        inv.invoiceNumber,
        inv.supplier,
        inv.issueDate,
        inv.dueDate || '',
        inv.amount,
        inv.currency,
        STATUS_LABELS[effectiveStatus(inv)],
        inv.uploadedAt || '',
        inv.contractNumber || '',
        inv.orderNumber || '',
        inv.deviceIds.map(id => devicesMap.get(id)?.name || id).join(', '),
        inv.deviceIds.map(id => devicesMap.get(id)?.serialNumber || '').filter(Boolean).join(', '),
        inv.description || '',
      ]);
    await scrieTabel({
      fisier: `Centralizator_Facturi_${new Date().toISOString().split('T')[0]}`,
      foaie: 'Centralizator Facturi',
      titlu: 'BIOMEDIC — CENTRALIZATOR FACTURI',
      subtitlu: `Generat: ${new Date().toLocaleString('ro-RO')}  •  ${invoices.length} `
        + `${invoices.length === 1 ? 'factura' : 'facturi'}`,
      coloane: [
        { cap: 'Nr. factura', latime: 18 }, { cap: 'Furnizor', latime: 28 },
        { cap: 'Data emiterii', latime: 14, centrat: true }, { cap: 'Scadenta', latime: 13, centrat: true },
        { cap: 'Suma', latime: 13, centrat: true }, { cap: 'Moneda', latime: 9, centrat: true },
        { cap: 'Stare ConectX', latime: 18, centrat: true }, { cap: 'Data incarcarii', latime: 16, centrat: true },
        { cap: 'Contract', latime: 18 }, { cap: 'Comanda', latime: 14 },
        { cap: 'Dispozitive', latime: 34 }, { cap: 'Serii', latime: 28 },
        { cap: 'Descriere', latime: 40 },
      ],
      randuri,
    });
  }, [invoices, devicesMap]);

  // ---- Form handlers ----
  const openNew = useCallback(() => {
    setForm(emptyForm());
    setSelectedDeviceIds([]);
    setEditingId(null);
    setExtractNote('');
    setIsEditing(true);
  }, []);

  const openEdit = useCallback((inv: Invoice) => {
    setForm({
      invoiceNumber: inv.invoiceNumber,
      supplier: inv.supplier,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate || '',
      amount: inv.amount,
      currency: inv.currency,
      status: normaliseInvoiceStatus(inv.status),
      uploadedAt: inv.uploadedAt || '',
      contractNumber: inv.contractNumber || '',
      orderNumber: inv.orderNumber || '',
      budgetArticle: inv.budgetArticle || '',
      description: inv.description || '',
      fileUrl: inv.fileUrl || '',
      fileName: inv.fileName || '',
      fileSize: inv.fileSize || 0,
    });
    setSelectedDeviceIds(inv.deviceIds || []);
    setEditingId(inv.id);
    setExtractNote('');
    setIsEditing(true);
  }, []);

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    const id = editingId || crypto.randomUUID();

    // The PDF goes to Storage; keeping it inline would put a whole document
    // inside the invoice row and drag it through every sync.
    let filePath: string | undefined;
    let inlineUrl: string | undefined = form.fileUrl || undefined;
    if (inlineUrl?.startsWith('data:')) {
      const uploaded = await uploadDataUrl(buildPath('invoices', id, id, form.fileName || 'factura.pdf'), inlineUrl);
      if (uploaded.path) { filePath = uploaded.path; inlineUrl = undefined; }
    }

    // Data incarcarii se pune singura la trecerea pe "incarcata" si se sterge
    // daca cineva o da inapoi — altfel ar ramane o data care spune ca s-a
    // intamplat ceva ce nu s-a intamplat.
    const uploadedAt = form.status === InvoiceStatus.UPLOADED
      ? (form.uploadedAt || new Date().toISOString().split('T')[0])
      : undefined;

    const invoice: Invoice = {
      id,
      invoiceNumber: form.invoiceNumber.trim(),
      supplier: form.supplier.trim(),
      issueDate: form.issueDate,
      dueDate: form.dueDate || undefined,
      amount: form.amount,
      currency: form.currency,
      status: form.status,
      uploadedAt,
      contractNumber: form.contractNumber || undefined,
      orderNumber: form.orderNumber.trim() || undefined,
      budgetArticle: form.budgetArticle.trim() || undefined,
      deviceIds: selectedDeviceIds,
      description: form.description || undefined,
      filePath,
      fileUrl: inlineUrl,
      fileName: form.fileName || undefined,
      fileSize: form.fileSize || undefined,
    };
    onUpsertInvoice(invoice);
    setIsEditing(false);
  }, [editingId, form, selectedDeviceIds, onUpsertInvoice]);

  /**
   * Trecerea unei facturi pe "incarcata" e o bifa, nu o editare: se face de
   * zeci de ori pe luna, iar deschisul formularului de fiecare data ar fi
   * patru atingeri in loc de una.
   */
  const toggleUploaded = useCallback((inv: Invoice) => {
    const acum = normaliseInvoiceStatus(inv.status) === InvoiceStatus.UPLOADED;
    onUpsertInvoice({
      ...inv,
      status: acum ? InvoiceStatus.NOT_UPLOADED : InvoiceStatus.UPLOADED,
      uploadedAt: acum ? undefined : new Date().toISOString().split('T')[0],
    });
  }, [onUpsertInvoice]);

  const toggleDevice = useCallback((id: string) => {
    setSelectedDeviceIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  }, []);

  const filteredFormDevices = useMemo(() => {
    const q = deviceSearch.toLowerCase();
    if (!q) return devices.slice(0, 30);
    return devices.filter(d =>
      d.name.toLowerCase().includes(q) ||
      d.serialNumber.toLowerCase().includes(q) ||
      d.department.toLowerCase().includes(q)
    ).slice(0, 30);
  }, [devices, deviceSearch]);

  const fmt = (n: number) => n.toLocaleString('ro-RO', { maximumFractionDigits: 2 });

  return (
    <div className="space-y-6 animate-fade-in">
      {/*
        Titlul paginii scrie deja "FINANCIAR" in antetul aplicatiei, chiar
        deasupra. Repetat aici, cu iconita si subtitlu, manca o suta de pixeli
        din care nu se afla nimic nou. Ramane doar randul de treaba: butoanele
        si sectiunile.
      */}
      <div className="bg-white p-4 sm:p-5 rounded-3xl shadow-sm border border-slate-100">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="flex items-center gap-3">
            <div className="hidden">
              <Wallet className="w-8 h-8" />
            </div>
            <div>
              <p className="text-[13px] text-slate-500 font-medium">Dosarul achizitiei, de la referat la factura</p>
            </div>
          </div>
          <div className={`flex-col sm:flex-row gap-3 ${tab === 'REFERATE' || tab === 'FUNDAMENTARE' || tab === 'COMENZI' || tab === 'DOSARE' ? 'hidden' : 'flex'}`}>
            {/*
              webkitdirectory: fara el butonul spunea "Import Folder PDF" dar
              deschidea un selector de fisiere — folderul nu se putea alege.
              Nu e in tipurile React, si nu exista pe iOS; acolo se alege ca
              pana acum, mai multe fisiere odata, iar textul o spune.
            */}
            <input ref={bulkInputRef} type="file" accept="application/pdf" multiple
              {...(stieFoldere ? { webkitdirectory: '', directory: '' } as any : {})}
              onChange={handleBulkImport} className="hidden" />
            <button onClick={() => bulkInputRef.current?.click()} disabled={isBulkProcessing}
              title={stieFoldere ? 'Alege un folder cu facturi PDF' : 'Alege facturile PDF'}
              className="px-4 py-3 bg-white text-slate-700 border border-slate-200 rounded-xl font-bold text-[13px] hover:border-slate-300 hover:text-slate-900 transition active:scale-95 flex items-center gap-2 disabled:opacity-50">
              {isBulkProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderOpen className="w-4 h-4" />}
              {isBulkProcessing
                ? `Se citesc ${bulkProgress.done}/${bulkProgress.total}...`
                : stieFoldere ? 'Alege un folder' : 'Alege facturi PDF'}
            </button>
            <button onClick={openNew} className="px-4 py-3 bg-blue-600 text-white rounded-xl font-bold text-[13px] hover:bg-blue-700 transition shadow-sm shadow-blue-600/20 active:scale-95 flex items-center gap-2">
              <Plus className="w-4 h-4" /> Adauga factura
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 mt-4">
          {([
            ['OVERVIEW', 'Sumar', TrendingUp, 'Sumar'],
            ['DOSARE', 'Dosare', FolderTree, 'Dosare'],
            ['INVOICES', 'Facturi', Receipt, 'Facturi'],
            ['BUDGET', 'Buget', Landmark, 'Buget'],
            ['REFERATE', 'Referate', FileSignature, 'Referate'],
            ['FUNDAMENTARE', 'Fundamentari', FolderOpen, 'Fundamentari'],
            ['COMENZI', 'Comenzi', ShoppingCart, 'Comenzi'],
            ['CONTRACTS', 'Contracte', ShieldCheck, 'Contracte'],
          ] as [FinanceTab, string, any, string][]).map(([key, label, Icon, scurt]) => (
            <button key={key} onClick={() => setTab(key)}
              className={`flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-[13px] font-semibold transition ${tab === key ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/20' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`}>
              <Icon className="w-4 h-4 shrink-0" />
              <span className="lg:hidden">{scurt || label}</span>
              <span className="hidden lg:inline">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ============ OVERVIEW ============ */}
      {tab === 'OVERVIEW' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard icon={<Receipt className="w-5 h-5" />} label={`Facturat ${new Date().getFullYear()}`} value={`${fmt(totals.yearTotal)} ${dominantCurrency}`} tone="blue" />
            <KpiCard icon={<Clock className="w-5 h-5" />} label="Neincarcate in ConectX" value={`${totals.neincarcatNumar}`} tone={totals.neincarcatNumar > 0 ? 'amber' : 'blue'} />
            <KpiCard icon={<Wallet className="w-5 h-5" />} label="Valoare neincarcata" value={`${fmt(totals.neincarcatValoare)} ${dominantCurrency}`} tone="indigo" />
            <KpiCard icon={<Landmark className="w-5 h-5" />} label="Contracte / an" value={`${fmt(totals.contractsAnnual)}`} tone="indigo" />
          </div>

          <div className="bg-white p-5 sm:p-8 rounded-3xl shadow-sm border border-slate-100">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-sm font-black text-slate-900 tracking-tight">Cheltuieli lunare</h3>
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">Ultimele 12 luni · {dominantCurrency}</span>
            </div>
            <Suspense fallback={<div className="h-64 flex items-center justify-center"><Loader2 className="w-8 h-8 text-blue-600 animate-spin" /></div>}>
              <FinanceCharts monthlyData={monthlyData} currency={dominantCurrency} />
            </Suspense>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Expiring contracts */}
            <div className="bg-white p-5 sm:p-8 rounded-3xl shadow-sm border border-slate-100">
              <h3 className="text-sm font-black text-slate-900 tracking-tight mb-6 flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-amber-500" /> Contracte care expira (90 zile)
              </h3>
              {expiringContracts.length === 0 ? (
                <p className="text-[13px] text-slate-500 font-bold tracking-normal py-8 text-center">Niciun contract nu expira curand</p>
              ) : (
                <div className="space-y-3">
                  {expiringContracts.map(c => (
                    <div key={c.contractNumber} className="flex items-center justify-between p-4 bg-amber-50/50 border border-amber-100 rounded-2xl">
                      <div>
                        <p className="text-sm font-black text-slate-900">{c.provider}</p>
                        <p className="text-[11px] font-mono text-slate-500">{c.contractNumber}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs font-black text-amber-600">{c.endDate}</p>
                        <p className="text-[11px] font-bold text-slate-500">{fmt(c.annualCost)}/an</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Top devices by cost */}
            <div className="bg-white p-5 sm:p-8 rounded-3xl shadow-sm border border-slate-100">
              <h3 className="text-sm font-black text-slate-900 tracking-tight mb-6 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-blue-500" /> Top dispozitive dupa cost
              </h3>
              {topDevicesByCost.length === 0 ? (
                <p className="text-[13px] text-slate-500 font-bold tracking-normal py-8 text-center">Nicio factura asociata cu dispozitive</p>
              ) : (
                <div className="space-y-3">
                  {topDevicesByCost.map(({ device, total }, i) => (
                    <div key={device!.id} className="flex items-center gap-4 p-4 bg-slate-50 rounded-2xl">
                      <span className="w-7 h-7 shrink-0 bg-slate-900 text-white rounded-lg flex items-center justify-center text-[11px] font-black">{i + 1}</span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-black text-slate-900 truncate">{device!.name}</p>
                        <p className="text-[11px] font-mono text-slate-500">SN: {device!.serialNumber}</p>
                      </div>
                      <p className="text-sm font-black text-blue-600 shrink-0">{fmt(total)} {dominantCurrency}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============ INVOICES ============ */}
      {tab === 'INVOICES' && (
        /*
         * Toata pagina de facturi primeste fisiere trase cu mouse-ul.
         *
         * Nu doar un patrat punctat undeva sus: cine vine cu un teanc de PDF-uri
         * din mail sau dintr-un folder le lasa unde se uita, adica peste lista.
         * Chenarul albastru apare abia cand chiar e un fisier in mana — o
         * selectie de text trasa dintr-o parte in alta a paginii nu-l aprinde.
         */
        <div className="space-y-4 relative" {...tragereLista.proprietati}>
          {tragereLista.peDeasupra && (
            <div className="absolute inset-0 z-30 rounded-[2rem] border-2 border-dashed border-blue-500 bg-blue-50/85 backdrop-blur-[1px] flex flex-col items-center justify-center gap-3 pointer-events-none">
              <div className="p-4 bg-blue-600 text-white rounded-2xl shadow-lg shadow-blue-600/20">
                <Upload className="w-7 h-7" />
              </div>
              <p className="text-base font-bold text-blue-900">Lasa facturile aici</p>
              <p className="text-[13px] font-medium text-blue-700">
                PDF-uri sau un folder intreg — se citesc si se propun spre salvare
              </p>
            </div>
          )}

          {/* Ce se poate trage, spus inainte sa incerce cineva. */}
          <button
            onClick={() => bulkInputRef.current?.click()}
            disabled={isBulkProcessing}
            className="w-full flex items-center justify-center gap-3 px-4 py-4 bg-white border-2 border-dashed border-slate-200 text-slate-500 rounded-[1.5rem] hover:border-blue-300 hover:text-blue-700 hover:bg-blue-50/40 transition-colors disabled:opacity-50"
          >
            <Upload className="w-5 h-5 shrink-0" />
            <span className="text-[14px] font-semibold text-center">
              {isBulkProcessing
                ? `Se citesc ${bulkProgress.done}/${bulkProgress.total}...`
                : <>Trage facturile PDF aici <span className="hidden sm:inline font-medium text-slate-500">sau apasa ca sa le alegi</span></>}
            </span>
          </button>

          <div className="bg-white p-5 sm:p-6 rounded-[2rem] shadow-sm border border-slate-100 flex flex-col lg:flex-row gap-4">
            <div className="relative flex-1 min-w-[15rem]">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 w-4 h-4" />
              <input
                value={listSearch}
                onChange={e => setListSearch(e.target.value)}
                placeholder="Cauta dupa numar, furnizor sau contract..."
                className="w-full pl-11 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-4 focus:ring-blue-500/10"
              />
            </div>
            <div className="flex gap-2 flex-wrap items-center">
              {(['ALL', InvoiceStatus.NOT_UPLOADED, InvoiceStatus.UPLOADED] as const).map(s => (
                <button key={s} onClick={() => setStatusFilter(s)}
                  className={`px-4 py-3 rounded-xl text-[11px] font-bold transition ${statusFilter === s ? 'bg-slate-900 text-white' : 'bg-slate-50 text-slate-500 hover:text-slate-900'}`}>
                  {s === 'ALL' ? 'Toate' : STATUS_LABELS[s]}
                </button>
              ))}
              <button onClick={handleExportExcel} disabled={invoices.length === 0}
                className="px-4 py-3 bg-emerald-600 text-white rounded-xl text-[11px] font-bold hover:bg-emerald-700 transition flex items-center gap-2 disabled:opacity-40 shadow-lg shadow-emerald-600/20"
                title="Exporta centralizatorul facturilor in Excel">
                <FileSpreadsheet className="w-4 h-4" /> Centralizator
              </button>
              <PageSizePicker value={pageSize} onChange={setPageSize} />
            </div>
          </div>

          <div ref={topRef} className="scroll-mt-4" />

          {filteredInvoices.length === 0 ? (
            <div className="py-20 text-center bg-white rounded-[2rem] border-4 border-dashed border-slate-50 flex flex-col items-center">
              <Receipt className="w-16 h-16 text-slate-100 mb-4" />
              <p className="text-slate-500 font-bold text-sm tracking-tight">Nicio factura inregistrata</p>
              <button onClick={openNew} className="mt-6 px-8 py-3 bg-blue-600 text-white rounded-xl text-[13px] font-bold tracking-normal">+ Adauga prima factura</button>
            </div>
          ) : (
            <div className="space-y-3">
              {pagedInvoices.map(inv => {
                const st = effectiveStatus(inv);
                return (
                  <div key={inv.id} className="bg-white p-6 rounded-[2rem] border border-slate-100 shadow-sm hover:shadow-lg transition-all flex flex-col lg:flex-row lg:items-center gap-4">
                    <div className="flex items-center gap-4 flex-1 min-w-0">
                      <div className={`p-3 rounded-2xl shrink-0 ${st === InvoiceStatus.UPLOADED ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                        <Receipt className="w-6 h-6" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-3 flex-wrap">
                          <p className="text-sm font-black text-slate-900">{inv.invoiceNumber}</p>
                          <span className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${STATUS_STYLES[st]}`}>{STATUS_LABELS[st]}</span>
                          {inv.contractNumber && (
                            <span className="px-2.5 py-0.5 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-lg text-[11px] font-bold flex items-center gap-1">
                              <ShieldCheck className="w-3 h-3" />{inv.contractNumber}
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-bold text-slate-500 mt-1 truncate">
                          {inv.supplier} · {inv.issueDate}{inv.dueDate ? ` · scadenta ${inv.dueDate}` : ''}
                          {st === InvoiceStatus.UPLOADED && inv.uploadedAt ? ` · incarcata ${inv.uploadedAt}` : ''}
                        </p>
                        {inv.deviceIds.length > 0 && (
                          <p className="text-[11px] font-bold text-slate-500 mt-0.5 truncate">
                            {inv.deviceIds.slice(0, 3).map(id => devicesMap.get(id)?.name || id).join(', ')}
                            {inv.deviceIds.length > 3 ? ` +${inv.deviceIds.length - 3}` : ''}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-4 shrink-0">
                      <p className="text-lg font-black text-slate-900">{fmt(inv.amount)} <span className="text-xs text-slate-500">{inv.currency}</span></p>
                      {(inv.filePath || inv.fileUrl) && (
                        <button onClick={() => downloadInvoicePdf(inv)} className="p-2.5 bg-slate-50 text-slate-500 hover:text-blue-600 rounded-xl transition" title="Descarca PDF" aria-label="Descarca PDF">
                          <Download className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        onClick={() => toggleUploaded(inv)}
                        className={`p-2.5 rounded-xl transition ${st === InvoiceStatus.UPLOADED
 ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          : 'bg-slate-50 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50'}`}
                        title={st === InvoiceStatus.UPLOADED
                          ? 'Marcheaza ca neincarcata in ConectX'
                          : 'Marcheaza ca incarcata in ConectX'}
                        aria-label={st === InvoiceStatus.UPLOADED
                          ? `Marcheaza factura ${inv.invoiceNumber} ca neincarcata in ConectX`
                          : `Marcheaza factura ${inv.invoiceNumber} ca incarcata in ConectX`}
                      >
                        <CheckCircle className="w-4 h-4" />
                      </button>
                      <button onClick={() => openEdit(inv)} className="p-2.5 bg-slate-50 text-slate-500 hover:text-blue-600 rounded-xl transition" title="Editeaza" aria-label="Editeaza">
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button onClick={() => setPendingDelete(inv)} className="p-2.5 bg-slate-50 text-slate-500 hover:text-red-600 rounded-xl transition" title="Sterge" aria-label={`Sterge factura ${inv.invoiceNumber}`}>
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
              <Pager page={page} pageCount={pageCount} pageSize={pageSize}
                total={filteredInvoices.length} onGoTo={goToPage} />
            </div>
          )}
        </div>
      )}

      {/* ============ REFERATE ============ */}
      {tab === 'REFERATE' && (
        <Suspense fallback={<div className="py-20 text-center text-slate-500 font-bold text-sm">Se incarca...</div>}>
          <ReferatManager
            referate={referate}
            devices={devices}
            foundationDocs={foundationDocs}
            onUpsert={onUpsertReferat}
            onDelete={onDeleteReferat}
            canDelete={canDelete}
            onShowDocs={(id) => { setDosarReferat(id); setTab('FUNDAMENTARE'); }}
            onLeagaDoc={onUpsertFoundationDoc}
            /* Lista ramane filtrata pe referat: dupa salvare, acolo se vede ce
               s-a facut din el. */
            onFaFundamentare={(id) => { setDosarReferat(id); setFaDinReferat(id); setTab('FUNDAMENTARE'); }}
          />
        </Suspense>
      )}

      {/* ============ DOCUMENTE DE FUNDAMENTARE ============ */}
      {tab === 'FUNDAMENTARE' && (
        <Suspense fallback={<div className="py-20 text-center text-slate-500 font-bold text-sm">Se incarca...</div>}>
          <FoundationDocManager
            docs={foundationDocs}
            referate={referate}
            devices={devices}
            onUpsert={onUpsertFoundationDoc}
            onDelete={onDeleteFoundationDoc}
            canDelete={canDelete}
            filtruReferat={dosarReferat}
            onClearFiltruReferat={() => setDosarReferat(null)}
            faDinReferat={faDinReferat}
            onPornitDinReferat={() => setFaDinReferat(null)}
          />
        </Suspense>
      )}

      {/* ============ BUGET ============ */}
      {tab === 'BUDGET' && (
        <Suspense fallback={<div className="py-20 flex justify-center"><Loader2 className="w-8 h-8 text-blue-600 animate-spin" /></div>}>
          <BugetPanel docs={foundationDocs} invoices={invoices} moneda={dominantCurrency} />
        </Suspense>
      )}

      {/* ============ DOSARE ============ */}
      {tab === 'DOSARE' && (
        <Suspense fallback={<div className="py-20 flex justify-center"><Loader2 className="w-8 h-8 text-blue-600 animate-spin" /></div>}>
          <DosarAchizitie
            referate={referate}
            foundationDocs={foundationDocs}
            comenzi={comenzi}
            invoices={invoices}
            devices={devices}
          />
        </Suspense>
      )}

      {/* ============ COMENZI ============ */}
      {tab === 'COMENZI' && (
        <Suspense fallback={<div className="py-20 flex justify-center"><Loader2 className="w-8 h-8 text-blue-600 animate-spin" /></div>}>
          <ComenziManager
            comenzi={comenzi}
            invoices={invoices}
            referate={referate}
            devices={devices}
            onUpsert={onUpsertComanda}
            onDelete={onDeleteComanda}
            canDelete={canDelete}
          />
        </Suspense>
      )}

      {/* ============ CONTRACTS ============ */}
      {tab === 'CONTRACTS' && (
        <ContractManager devices={devices} invoices={invoices} contracte={contracte} onSaveContract={onSaveContract} />
      )}

      {/* ============ BULK IMPORT REVIEW MODAL ============ */}
      {bulkDrafts && (
        <Portal>
        <div className="fixed inset-0 z-[500] scrim flex items-center justify-center p-4">
          <div className="bg-white rounded-[2rem] shadow-2xl w-full max-w-6xl modal-shell overflow-hidden flex flex-col animate-fade-in">
            <div className="p-6 sm:p-8 border-b border-slate-100 flex justify-between items-center bg-slate-50 shrink-0">
              <div className="min-w-0">
                <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">Facturile citite</h3>
                <p className="text-[11px] text-slate-500 font-black uppercase mt-1 tracking-wide">
                  {bulkDrafts.length} citite · {numarate.aleMele} ale serviciului tehnic · {bifate} de pastrat
                  {bulkDrafts.some(d => d.isDuplicate) && <span className="text-amber-500"> · {bulkDrafts.filter(d => d.isDuplicate).length} exista deja</span>}
                  {bulkDrafts.some(d => d.eroare) && <span className="text-red-500"> · {bulkDrafts.filter(d => d.eroare).length} necitite</span>}
                </p>
              </div>
              <button onClick={() => setIntrebInchidereBulk(true)} aria-label="Inchide" className="p-3 bg-white text-slate-500 rounded-2xl hover:text-slate-900 transition shadow-sm border border-slate-200"><X className="w-5 h-5" /></button>
            </div>

            {/*
              Trei vederi, fiindca asta e ordinea muncii: intai care sunt ale
              mele, apoi carora le lipseste raportul de service — fara el nu se
              poate urca in ConectX — si abia la nevoie tot teancul.
            */}
            <div className="px-4 sm:px-6 pt-3 flex flex-wrap items-center gap-2 shrink-0">
              {([
                ['ALE_MELE', `Ale mele (${numarate.aleMele + numarate.poate})`],
                ['FARA_RAPORT', `Fara raport de service (${numarate.faraRaport})`],
                ['NEVERIFICATE', `Neverificate (${numarate.neverificate})`],
                ['TOT', `Toate (${bulkDrafts.length})`],
              ] as ['ALE_MELE' | 'FARA_RAPORT' | 'NEVERIFICATE' | 'TOT', string][]).map(([id, text]) => (
                <button key={id} onClick={() => setBulkVedere(id)}
                  className={`px-4 py-2 rounded-xl text-[11px] font-black uppercase tracking-wide transition ${
 bulkVedere === id ? 'bg-slate-900 text-white shadow-lg' : 'bg-slate-50 text-slate-600 hover:text-slate-900'
                  }`}>
                  {text}
                </button>
              ))}
              {/*
                Drumul obisnuit printr-un teanc mare: una cate una, cu factura
                deschisa. Merge prin lista vazuta acum — "Ale mele" sau "Toate",
                cu cautarea pusa — in ordinea ei.
              */}
              <button onClick={() => setVerific(bulkVizibile.map(d => d.key))}
                disabled={bulkVizibile.length === 0}
                className="ml-auto px-5 py-2.5 bg-blue-600 text-white rounded-xl text-[12px] font-black shadow-lg shadow-blue-600/20 hover:bg-blue-700 transition active:scale-95 disabled:opacity-40 flex items-center gap-2">
                <Eye className="w-4 h-4" />
                Verifica una cate una
                <span className="px-1.5 py-0.5 bg-white/20 rounded-md text-[11px] tabular-nums">{bulkVizibile.length}</span>
              </button>
            </div>

            {/* Ce se poate face cu lista intreaga, ca sa nu se bifeze o suta de randuri unul cate unul */}
            <div className="px-4 sm:px-6 py-3 border-b border-slate-100 flex flex-wrap items-center gap-2 shrink-0">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input value={bulkFiltru} onChange={e => setBulkFiltru(e.target.value)}
                  placeholder="Cauta dupa numar, furnizor, denumire sau nume de fisier..."
                  aria-label="Cauta in facturile citite"
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500/20" />
              </div>
              <button onClick={() => bifeazaToate(true)}
                className="px-4 py-2.5 bg-slate-50 border border-slate-200 text-slate-600 rounded-xl text-[11px] font-black uppercase tracking-wide hover:bg-slate-100 transition">
                Bifeaza toate
              </button>
              <button onClick={() => bifeazaToate(false)}
                className="px-4 py-2.5 bg-slate-50 border border-slate-200 text-slate-600 rounded-xl text-[11px] font-black uppercase tracking-wide hover:bg-slate-100 transition">
                Debifeaza toate
              </button>
              <button
                onClick={() => { setCuvinteText(iaCuvintele().join('\n')); setCuvinteDeschis(true); }}
                title="Cuvintele dupa care se recunosc facturile serviciului tehnic"
                className="px-4 py-2.5 bg-blue-50 border border-blue-100 text-blue-700 rounded-xl text-[11px] font-black uppercase tracking-wide hover:bg-blue-100 transition">
                Cuvintele mele
              </button>
              <button
                onClick={() => stergeDinLista(bulkDrafts.filter(d => !d.include).map(d => d.key))}
                disabled={bifate === bulkDrafts.length}
                title="Scoate din lista facturile nebifate. Fisierele raman pe disc."
                className="px-4 py-2.5 bg-red-50 border border-red-100 text-red-600 rounded-xl text-[11px] font-black uppercase tracking-wide hover:bg-red-100 transition disabled:opacity-40">
                <Trash2 className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />
                Sterge nebifatele ({bulkDrafts.length - bifate})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-2">
              {/* Column headers */}
              <div className="hidden lg:grid grid-cols-[24px_1fr_1.1fr_1.5fr_128px_112px_80px_104px_76px] gap-3 px-4 pb-1">
                {['', 'Nr. factura', 'Furnizor', 'Denumire produs / serviciu', 'Data', 'Suma', 'Moneda', 'Asocieri', ''].map((h, i) => (
                  <p key={i} className="text-[11px] font-black text-slate-500 uppercase tracking-wide">{h}</p>
                ))}
              </div>
              {bulkVizibile.length === 0 && (
                <div className="py-16 text-center">
                  <FolderOpen className="w-14 h-14 text-slate-200 mx-auto mb-3" />
                  <p className="text-sm font-black text-slate-500 tracking-tight">
                    {bulkDrafts.length === 0 ? 'Ai scos toate facturile din lista' : 'Nicio factura cu textul cautat'}
                  </p>
                </div>
              )}
              {bulkVizibile.map(d => (
                <div key={d.key} className={`grid grid-cols-1 lg:grid-cols-[24px_1fr_1.1fr_1.5fr_128px_112px_80px_104px_76px] gap-3 items-center p-4 rounded-2xl border transition ${d.eroare ? 'bg-red-50/60 border-red-200' : d.isDuplicate ? 'bg-amber-50/60 border-amber-200' : d.include ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-100 opacity-60'}`}>
                  <button onClick={() => updateBulkDraft(d.key, { include: !d.include, verificata: true })}
                    aria-label={`${d.include ? 'Nu pastra' : 'Pastreaza'} factura ${d.invoiceNumber}`}
                    className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition ${d.include ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300 bg-white'}`}>
                    {d.include && <CheckCircle className="w-4 h-4" />}
                  </button>
                  <div className="min-w-0">
                    <input value={d.invoiceNumber} onChange={e => updateBulkDraft(d.key, { invoiceNumber: e.target.value })}
                      aria-label="Numarul facturii"
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono font-bold outline-none focus:ring-2 focus:ring-blue-500/20" />
                    {d.isDuplicate && <p className="text-[11px] font-black text-amber-600 uppercase tracking-wide mt-1">Duplicat — exista deja</p>}
                    {d.eroare && <p className="text-[11px] font-black text-red-600 mt-1">{d.eroare}</p>}
                    <p className="text-[11px] text-slate-500 font-bold truncate mt-0.5" title={d.cale ? `${d.cale}/${d.fileName}` : d.fileName}>
                      {d.cale ? `${d.cale}/` : ''}{d.fileName}
                    </p>
                    {/* De ce e a noastra, si daca are raportul langa ea. */}
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      {d.aMea && (
                        <span className="px-2 py-0.5 bg-blue-50 text-blue-700 border border-blue-200 rounded-md text-[10px] font-black uppercase tracking-wide"
                              title={`Recunoscuta dupa: ${d.motive.join(', ')}`}>
                          a mea · {d.motive[0]}
                        </span>
                      )}
                      {d.poate && (
                        <span className="px-2 py-0.5 bg-slate-100 text-slate-600 border border-slate-200 rounded-md text-[10px] font-black uppercase tracking-wide"
                              title={`Pomeneste: ${d.motive.join(', ')}`}>
                          poate a mea · aparat cunoscut
                        </span>
                      )}
                      {(d.aMea || d.poate) && (d.raport ? (
                        <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-md text-[10px] font-black uppercase tracking-wide"
                              title={`${d.raport.fisier.name} — ${d.raport.device.name}, la ${d.raport.distanta} zile de factura`}>
                          raport de service
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 bg-red-50 text-red-700 border border-red-200 rounded-md text-[10px] font-black uppercase tracking-wide"
                              title="Fara raport nu se poate urca in ConectX. Scaneaza-l la fisa aparatului.">
                          fara raport
                        </span>
                      ))}
                    </div>
                  </div>
                  <input value={d.supplier} onChange={e => updateBulkDraft(d.key, { supplier: e.target.value })} placeholder="Furnizor"
                    aria-label="Furnizorul"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500/20" />
                  {/*
                    Numarul si furnizorul spun de la cine vine hartia, nu pentru
                    ce e. Dintr-un folder cu treizeci de facturi de la aceeasi
                    firma, alegerea se face dupa denumirea de aici.
                  */}
                  <input value={d.description} onChange={e => updateBulkDraft(d.key, { description: e.target.value })}
                    placeholder="Denumirea din factura"
                    title={d.description}
                    aria-label="Denumirea produsului sau serviciului"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500/20" />
                  <input type="date" value={d.issueDate} onChange={e => updateBulkDraft(d.key, { issueDate: e.target.value })}
                    aria-label="Data emiterii"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-bold outline-none" />
                  <CampBani valoare={d.amount} onChange={n => updateBulkDraft(d.key, { amount: n })} moneda=""
                    eticheta="Suma"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-bold outline-none text-right" />
                  <select value={d.currency} onChange={e => updateBulkDraft(d.key, { currency: e.target.value })}
                    aria-label="Moneda"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-bold outline-none">
                    <option>RON</option><option>EUR</option><option>USD</option>
                  </select>
                  {/*
                    Asocierea nu se mai vede doar ca o cifra: se deschide, se
                    citeste motivul fiecarei potriviri, si se corecteaza. Cand
                    regula greseste, altfel n-ar avea nimeni ce sa faca.
                  */}
                  <div className="flex flex-col gap-1">
                    <button onClick={() => { setAparateLa(d.key); setCautaAparat(''); }}
                      title={d.potriviri.length
                        ? d.potriviri.map(x => `${devicesMap.get(x.deviceId)?.name || x.deviceId} — ${x.motiv}`).join('\n')
                        : 'Alege aparatele de pe factura'}
                      aria-label={`Aparatele facturii ${d.invoiceNumber}`}
                      className={`px-2 py-1 rounded-lg text-[11px] font-bold text-center border transition hover:brightness-95 ${
 d.deviceIds.length > 0
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : d.potriviri.length > 0
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-slate-100 text-slate-500 border-slate-200'
                      }`}>
                      {d.deviceIds.length > 0
                        ? `${d.deviceIds.length} aparat${d.deviceIds.length > 1 ? 'e' : ''}`
                        : d.potriviri.length > 0
                          ? `${d.potriviri.length} de ales`
                          : 'fara aparat'}
                    </button>
                    {d.contractNumber && <span className="px-2 py-1 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-lg text-[11px] font-bold text-center truncate" title={d.contractNumber}>{d.contractNumber}</span>}
                  </div>
                  {/* Deschide factura si scoate-o din lista: alegerea se face uitandu-te la ea */}
                  <div className="flex items-center gap-2 justify-end">
                    <button onClick={() => vezuPdf(d)} disabled={!d.file}
                      title="Deschide factura" aria-label={`Deschide factura ${d.fileName}`}
                      className="p-2.5 bg-slate-50 border border-slate-200 text-slate-500 rounded-xl hover:text-blue-600 hover:border-blue-200 transition disabled:opacity-30">
                      <FileText className="w-4 h-4" />
                    </button>
                    <button onClick={() => stergeDinLista([d.key])}
                      title="Scoate din lista" aria-label={`Scoate din lista factura ${d.fileName}`}
                      className="p-2.5 bg-slate-50 border border-slate-200 text-slate-500 rounded-xl hover:text-red-600 hover:border-red-200 transition">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="p-6 bg-slate-50 border-t border-slate-100 flex flex-col sm:flex-row justify-between items-center gap-4 shrink-0">
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                {isBulkSaving
                  ? `Se salveaza ${bulkProgress.done}/${bulkProgress.total}...`
                  : 'Facturile se salveaza ca neincarcate in ConectX — le bifezi dupa ce le urci'}
              </p>
              <div className="flex gap-3">
                <button onClick={() => setIntrebInchidereBulk(true)} className="px-8 py-4 text-slate-500 font-bold text-[13px] tracking-normal">Anuleaza</button>
                <button onClick={descarcaPachetele} disabled={seFacePachet || bifate === 0}
                  title="Scoate fisierele rasfirate — factura si raportul ei, fiecare separat, gata de urcat unul cate unul"
                  className="px-6 py-4 bg-slate-900 text-white rounded-2xl font-bold text-[13px] tracking-normal hover:bg-slate-800 transition active:scale-95 disabled:opacity-50 flex items-center gap-2">
                  {seFacePachet ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  Scoate fisierele
                </button>
                <button onClick={handleBulkSave} disabled={isBulkSaving || bifate === 0}
                  className="px-10 py-4 bg-blue-600 text-white rounded-2xl font-bold text-[13px] tracking-normal shadow-xl shadow-blue-600/20 hover:bg-blue-700 transition active:scale-95 disabled:opacity-50 flex items-center gap-2">
                  {isBulkSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
                  Salveaza {bifate} factur{bifate === 1 ? 'a' : 'i'}
                </button>
              </div>
            </div>
          </div>

          {verific && (
            <React.Suspense fallback={null}>
              <VerificaFacturi
                chei={verific}
                drafts={bulkDrafts}
                devicesMap={devicesMap}
                onSchimba={updateBulkDraft}
                onAparate={key => { setAparateLa(key); setCautaAparat(''); }}
                onSalveaza={() => { setVerific(null); void handleBulkSave(); }}
                onScoateFisierele={() => { void descarcaPachetele(); }}
                seSalveaza={isBulkSaving}
                blocat={!!aparateLa || cuvinteDeschis || intrebInchidereBulk}
                onInchide={() => setVerific(null)}
              />
            </React.Suspense>
          )}

          {/* Aparatele unei facturi: ce s-a gasit, de ce, si ce se poate schimba. */}
          {aparateLa && (() => {
            const d = bulkDrafts.find(x => x.key === aparateLa);
            if (!d) return null;
            const q = cautaAparat.toLowerCase().trim();
            const propuse = d.potriviri.map(x => x.deviceId);
            // Intai cele gasite de aplicatie, apoi restul inventarului.
            const lista = [
              ...devices.filter(x => propuse.includes(x.id)),
              ...devices.filter(x => !propuse.includes(x.id) && (!q ? d.deviceIds.includes(x.id) : true)),
            ].filter(x => !q || `${x.name} ${x.serialNumber} ${x.department} ${x.model} ${x.manufacturer}`.toLowerCase().includes(q));
            const comuta = (id: string) => updateBulkDraft(d.key, {
              deviceIds: d.deviceIds.includes(id) ? d.deviceIds.filter(x => x !== id) : [...d.deviceIds, id],
            });
            return (
              <div className="fixed inset-0 z-[560] scrim flex items-center justify-center p-0 sm:p-6">
                <div className="bg-white w-full max-w-xl h-[100dvh] sm:h-auto sm:max-h-[88dvh] flex flex-col rounded-none sm:rounded-[2rem] shadow-2xl overflow-hidden">
                  <div className="px-6 py-5 border-b border-slate-100 shrink-0">
                    <h3 className="text-lg font-black text-slate-900 tracking-tight">Aparatele de pe factura</h3>
                    <p className="text-[12px] font-semibold text-slate-500 mt-1 leading-relaxed">
                      Factura <span className="font-black text-slate-700">{d.invoiceNumber}</span>
                      {d.description ? <> · {d.description}</> : null}
                    </p>
                  </div>
                  <div className="px-6 py-3 shrink-0">
                    <input value={cautaAparat} onChange={e => setCautaAparat(e.target.value)}
                      placeholder="Cauta orice aparat din inventar..."
                      aria-label="Cauta aparatul"
                      className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-200 focus:border-blue-500 rounded-xl text-sm font-semibold outline-none" />
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-6 pb-4 space-y-2">
                    {lista.length === 0 && (
                      <p className="py-12 text-center text-[13px] font-bold text-slate-500">
                        {q ? 'Niciun aparat gasit' : 'Aplicatia n-a recunoscut niciun aparat pe factura. Cauta-l dupa nume sau serie.'}
                      </p>
                    )}
                    {lista.slice(0, 200).map(x => {
                      const bifat = d.deviceIds.includes(x.id);
                      const motiv = d.potriviri.find(pp => pp.deviceId === x.id)?.motiv;
                      return (
                        <button key={x.id} type="button" onClick={() => comuta(x.id)}
                          className={`w-full text-left px-4 py-3 rounded-2xl border-2 transition flex items-center gap-3 ${
 bifat ? 'bg-emerald-50 border-emerald-200' : 'bg-slate-50 border-slate-100 hover:border-slate-200'
                          }`}>
                          <span className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 ${
 bifat ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300 bg-white'
                          }`}>{bifat && <CheckCircle className="w-3.5 h-3.5" />}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[14px] font-bold text-slate-900 truncate">{x.name}</span>
                            <span className="block text-[11px] font-bold text-slate-500 truncate">
                              {[x.serialNumber, x.department, x.model].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                          {motiv && (
                            <span className="px-2 py-0.5 bg-blue-50 text-blue-700 border border-blue-200 rounded-md text-[10px] font-black uppercase tracking-wide shrink-0 max-w-[45%] truncate"
                                  title={`Gasit dupa ${motiv}`}>{motiv}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between gap-3 shrink-0">
                    <span className="text-[11px] font-black text-slate-500 uppercase tracking-wide">
                      {d.deviceIds.length} legate
                    </span>
                    <button onClick={() => setAparateLa(null)}
                      className="px-6 py-3 bg-slate-900 text-white rounded-xl font-black text-[11px] uppercase tracking-wide hover:bg-slate-800 transition">
                      Gata
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          <ConfirmDialog
            open={intrebInchidereBulk}
            tone="neutral"
            title="Inchizi lista facturilor citite?"
            body={<>
              Cele <span className="font-black text-slate-900">{bulkDrafts.length}</span> facturi citite
              {numarate.neverificate < bulkDrafts.length && <> si hotararile tale despre {bulkDrafts.length - numarate.neverificate} dintre ele</>}
              {' '}se pierd — nimic nu s-a salvat inca. Fisierele raman pe disc.
            </>}
            confirmLabel="Inchide fara sa salvez"
            cancelLabel="Inapoi la lista"
            onCancel={() => setIntrebInchidereBulk(false)}
            onConfirm={() => { setIntrebInchidereBulk(false); setVerific(null); setBulkDrafts(null); }}
          />

          {cuvinteDeschis && (
            <div className="fixed inset-0 z-[560] scrim flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-lg rounded-[2rem] shadow-2xl overflow-hidden flex flex-col">
                <div className="px-6 py-5 border-b border-slate-100">
                  <h3 className="text-lg font-black text-slate-900 tracking-tight">Cuvintele mele</h3>
                  <p className="text-[12px] font-semibold text-slate-500 mt-1 leading-relaxed">
                    O factura e a serviciului tehnic daca denumirea produsului sau serviciului contine
                    unul dintre cuvintele de mai jos. Cate unul pe rand, fara diacritice si fara
                    terminatii: <span className="font-mono">reparat</span> prinde si reparatie, si
                    reparatii, si reparata.
                  </p>
                </div>
                <textarea value={cuvinteText} onChange={e => setCuvinteText(e.target.value)}
                  aria-label="Cuvintele dupa care se recunosc facturile"
                  className="m-6 p-4 h-64 bg-slate-50 border-2 border-slate-200 focus:border-blue-500 rounded-2xl text-[13px] font-mono outline-none resize-none" />
                <div className="px-6 pb-6 flex flex-wrap gap-3 justify-between">
                  <button onClick={() => setCuvinteText(CUVINTE_IMPLICITE.join('\n'))}
                    className="px-5 py-3 text-slate-500 font-black text-[11px] uppercase tracking-wide">
                    Inapoi la lista initiala
                  </button>
                  <div className="flex gap-3">
                    <button onClick={() => setCuvinteDeschis(false)}
                      className="px-5 py-3 text-slate-500 font-black text-[11px] uppercase tracking-wide">Renunta</button>
                    <button
                      onClick={() => {
                        const noi = cuvinteText.split('\n').map(x => x.trim()).filter(Boolean);
                        punCuvintele(noi);
                        // Trierea se reface pe loc: altfel ar trebui ales folderul din nou.
                        setBulkDrafts(prev => prev && prev.map(d => {
                          const t = triaza(d.description, d.deviceIds, devices, noi);
                          return { ...d, ...t, include: d.isDuplicate ? d.include : (d.include || t.aMea) };
                        }));
                        setCuvinteDeschis(false);
                        notify(`${noi.length} cuvinte — lista s-a triat din nou`, 'success');
                      }}
                      className="px-6 py-3 bg-blue-600 text-white rounded-xl font-black text-[11px] uppercase tracking-wide hover:bg-blue-700 transition">
                      Salveaza si triaza
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
        </Portal>
      )}

      {/* ============ INVOICE MODAL ============ */}
      {isEditing && (
        <Portal>
        <div className="fixed inset-0 z-[500] scrim flex items-center justify-center p-4">
          <div className="bg-white rounded-[2rem] shadow-2xl w-full max-w-4xl modal-shell overflow-hidden flex flex-col animate-fade-in">
            <div className="p-6 sm:p-8 border-b border-slate-100 flex justify-between items-center bg-slate-50 shrink-0">
              <div>
                <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">{editingId ? 'Editeaza Factura' : 'Factura Noua'}</h3>
                <p className="text-[11px] text-slate-500 font-black uppercase mt-1 tracking-wide">Asociaza cu contracte si dispozitive</p>
              </div>
              <button onClick={() => setIsEditing(false)} className="p-3 bg-white text-slate-500 rounded-2xl hover:text-slate-900 transition shadow-sm border border-slate-200"><X className="w-5 h-5" /></button>
            </div>

            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 sm:p-8 space-y-8">
              {/* PDF upload / auto-detect. Si aici se poate lasa un fisier tras
                  cu mouse-ul: cine completeaza o factura de mana are de obicei
                  PDF-ul deschis alaturi. */}
              <div
                className={`p-6 rounded-3xl text-white transition-colors ${
                  tragereFormular.peDeasupra ? 'bg-blue-700 ring-2 ring-blue-400 ring-offset-2' : 'bg-slate-900'
                }`}
                {...tragereFormular.proprietati}
              >
                <input ref={pdfInputRef} type="file" accept="application/pdf" onChange={handlePdfUpload} className="hidden" />
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 justify-between">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 bg-blue-600 rounded-xl"><FileText className="w-5 h-5" /></div>
                    <div>
                      <p className="text-xs font-black uppercase tracking-wide">Import PDF factura</p>
                      <p className="text-[11px] text-white/50 font-bold mt-0.5">
                        {tragereFormular.peDeasupra
                          ? 'Lasa factura aici'
                          : form.fileName || 'Trage PDF-ul aici sau alege-l — se citesc numarul, suma, dispozitivele si contractul'}
                      </p>
                    </div>
                  </div>
                  <button type="button" onClick={() => pdfInputRef.current?.click()} disabled={isExtracting}
                    className="px-6 py-3 bg-white text-slate-900 rounded-xl text-[11px] font-bold hover:bg-blue-50 transition flex items-center gap-2 disabled:opacity-50 shrink-0">
                    {isExtracting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                    {isExtracting ? 'Se analizeaza...' : 'Incarca PDF'}
                  </button>
                </div>
                {extractNote && (
                  <div className="mt-4 flex items-center gap-2 px-4 py-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
                    <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                    <p className="text-[11px] font-bold text-emerald-300">{extractNote}</p>
                  </div>
                )}

                {/*
                  Cand un camp iese gresit, singura intrebare care conteaza e
                  daca textul citit din PDF e bun. Daca e, tiparul a gresit;
                  daca e gol sau amestecat, PDF-ul e de vina. Fara asta,
                  raspunsul e "nu merge" si atat.
                */}
                {readLines.length > 0 && (
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => setShowRead(v => !v)}
                      aria-expanded={showRead}
                      className="flex items-center gap-2 px-3 py-2 text-[11px] font-bold text-white/60 hover:text-white transition"
                    >
                      <FileText className="w-3.5 h-3.5 shrink-0" />
                      {showRead ? 'Ascunde' : 'Vezi'} textul citit din PDF ({readLines.length} randuri)
                    </button>
                    {showRead && (
                      <pre className="mt-2 max-h-64 overflow-auto rounded-xl bg-black/40 border border-white/10 p-3 text-[11px] leading-relaxed text-white/70 whitespace-pre-wrap break-words">
                        {readLines.join('\n')}
                      </pre>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <Field label="Numar factura" required>
                  <input required value={form.invoiceNumber} onChange={e => setForm(p => ({ ...p, invoiceNumber: e.target.value }))} placeholder="ex. FCT-2026-0042" className="fin-input" />
                </Field>
                <Field label="Furnizor" required>
                  <input required value={form.supplier} onChange={e => setForm(p => ({ ...p, supplier: e.target.value }))} placeholder="ex. GE HealthCare" className="fin-input" />
                </Field>
                <Field label="Data emiterii" required>
                  <input required type="date" value={form.issueDate} onChange={e => setForm(p => ({ ...p, issueDate: e.target.value }))} className="fin-input" />
                </Field>
                <Field label="Data scadentei">
                  <input type="date" value={form.dueDate} onChange={e => setForm(p => ({ ...p, dueDate: e.target.value }))} className="fin-input" />
                </Field>
                <Field label="Suma" required>
                  <div className="flex gap-2">
                    <input required type="number" step="0.01" min="0" value={form.amount || ''} onChange={e => setForm(p => ({ ...p, amount: parseFloat(e.target.value) || 0 }))} placeholder="0.00" className="fin-input" style={{ flex: '1 1 auto', minWidth: 0 }} />
                    <select value={form.currency} onChange={e => setForm(p => ({ ...p, currency: e.target.value }))} className="fin-input" style={{ flex: '0 0 auto', width: '6.5rem' }}>
                      <option>RON</option><option>EUR</option><option>USD</option>
                    </select>
                  </div>
                </Field>
                <Field label="Status">
                  <select value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value as InvoiceStatus }))} className="fin-input">
                    <option value={InvoiceStatus.NOT_UPLOADED}>Neincarcata ConectX</option>
                    <option value={InvoiceStatus.UPLOADED}>Incarcata ConectX</option>
                  </select>
                </Field>
                <Field label="Contract asociat">
                  <select value={form.contractNumber} onChange={e => setForm(p => ({ ...p, contractNumber: e.target.value }))} className="fin-input">
                    <option value="">— Fara contract —</option>
                    {globalContracts.map(c => (
                      <option key={c.contractNumber} value={c.contractNumber}>{c.contractNumber} · {c.provider}</option>
                    ))}
                  </select>
                </Field>
                {/* Firul spre comanda emisa: cu el, comanda stie cat s-a facturat. */}
                <Field label="Comanda">
                  <input value={form.orderNumber} onChange={e => setForm(p => ({ ...p, orderNumber: e.target.value }))}
                    placeholder="nr. comenzii, ex. 1984" className="fin-input" />
                </Field>
                {/* Pagina de buget il deduce cand lipseste; scris aici, are ultimul cuvant. */}
                <Field label="Articol bugetar">
                  <input value={form.budgetArticle} onChange={e => setForm(p => ({ ...p, budgetArticle: e.target.value }))}
                    placeholder="ex. 200109 — gol, se deduce din contract" className="fin-input" />
                </Field>
                <Field label="Descriere">
                  <input value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} placeholder="ex. Revizie anuala, piese schimb..." className="fin-input" />
                </Field>
              </div>

              {/* Device association */}
              <div className="bg-slate-50 p-6 rounded-3xl border border-slate-100">
                <div className="flex items-center justify-between mb-4">
                  <p className="text-xs font-black text-slate-900 uppercase tracking-wide">Dispozitive asociate</p>
                  <span className="text-[11px] font-black text-blue-600 uppercase">{selectedDeviceIds.length} selectate</span>
                </div>
                <div className="relative mb-4">
                  <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 w-4 h-4" />
                  <input value={deviceSearch} onChange={e => setDeviceSearch(e.target.value)} placeholder="Cauta dupa nume, serie sau departament..."
                    className="w-full pl-11 pr-4 py-3 bg-white border border-slate-200 rounded-xl text-xs font-bold outline-none" />
                </div>
                <div className="max-h-52 overflow-y-auto space-y-2 pr-1">
                  {/* Selected devices pinned on top */}
                  {selectedDeviceIds.filter(id => !filteredFormDevices.some(d => d.id === id)).map(id => {
                    const d = devicesMap.get(id);
                    if (!d) return null;
                    return (
                      <DeviceRow key={id} device={d} selected onToggle={() => toggleDevice(id)} />
                    );
                  })}
                  {filteredFormDevices.map(d => (
                    <DeviceRow key={d.id} device={d} selected={selectedDeviceIds.includes(d.id)} onToggle={() => toggleDevice(d.id)} />
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setIsEditing(false)} className="px-8 py-4 text-slate-500 font-bold text-[13px] tracking-normal">Anuleaza</button>
                <button type="submit" className="px-10 py-4 bg-blue-600 text-white rounded-2xl font-bold text-[13px] tracking-normal shadow-xl shadow-blue-600/20 hover:bg-blue-700 transition active:scale-95">
                  {editingId ? 'Salveaza modificarile' : 'Inregistreaza factura'}
                </button>
              </div>
            </form>
          </div>
        </div>
        </Portal>
      )}

      <ConfirmDialog
        open={!!pendingDelete}
        title="Stergi factura?"
        icon={<Trash2 className="w-8 h-8 sm:w-10 sm:h-10" />}
        body={<>
          Factura <span className="font-black text-slate-900">{pendingDelete?.invoiceNumber}</span>
          {pendingDelete?.supplier ? <> de la <span className="font-black text-slate-900">{pendingDelete.supplier}</span></> : null}
          {' '}se sterge definitiv din evidenta.
        </>}
        confirmLabel="Sterge factura"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => { if (pendingDelete) onDeleteInvoice(pendingDelete.id); setPendingDelete(null); }}
      />

      {/* Local input styling */}
      <style>{`.fin-input{width:100%;padding:0.85rem 1.1rem;background:#f8fafc;border:1px solid #e2e8f0;border-radius:1rem;font-size:0.85rem;font-weight:700;outline:none}.fin-input:focus{box-shadow:0 0 0 4px rgba(37,99,235,0.08)}`}</style>
    </div>
  );
};

const KpiCard = ({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: string; tone: 'blue' | 'amber' | 'red' | 'indigo' }) => {
  const tones = {
    blue: 'bg-blue-50 text-blue-600',
    amber: 'bg-amber-50 text-amber-700',
    red: 'bg-red-50 text-red-700',
    indigo: 'bg-indigo-50 text-indigo-600',
  };
  return (
    <div className="bg-white p-6 rounded-[2rem] border border-slate-100 shadow-sm">
      <div className={`inline-flex p-2.5 rounded-xl mb-4 ${tones[tone]}`}>{icon}</div>
      <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">{label}</p>
      <p className="text-xl font-black text-slate-900 mt-1 truncate">{value}</p>
    </div>
  );
};

const DeviceRow = ({ device, selected, onToggle }: { device: MedicalDevice; selected: boolean; onToggle: () => void }) => (
  <div onClick={onToggle}
    className={`p-3 rounded-xl border cursor-pointer flex items-center gap-3 transition ${selected ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-slate-100 hover:border-blue-200'}`}>
    <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 ${selected ? 'bg-white/20 border-white/40' : 'border-slate-200'}`}>
      {selected && <CheckCircle className="w-3.5 h-3.5" />}
    </div>
    <div className="flex-1 min-w-0">
      <p className={`text-xs font-black truncate ${selected ? 'text-white' : 'text-slate-900'}`}>{device.name}</p>
      <p className={`text-[11px] font-mono ${selected ? 'text-white/60' : 'text-slate-500'}`}>SN: {device.serialNumber} · {device.department}</p>
    </div>
  </div>
);

const Field = ({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) => (
  <div className="space-y-1.5">
    <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">{label}{required && ' *'}</label>
    {children}
  </div>
);

export default React.memo(FinanceManager);
