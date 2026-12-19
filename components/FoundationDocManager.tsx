import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FolderOpen, Plus, Search, X, Pencil, Trash2, Download, Upload, Loader2,
  Paperclip, Link2, Unlink, FileDown, CalendarClock, Eye, CheckCircle, Box,
  FileSignature, FileText, PenLine, ChevronDown, Building2, Wallet, Landmark,
} from 'lucide-react';
import {
  FoundationDoc, FoundationDocType, FOUNDATION_DOC_RO, Referat, DeviceFile, MedicalDevice,
  normaliseFoundationType, lunaRo, lunaAcum, lunaUrmatoare, luniIntre, schimbaLuna,
} from '../types';
import Portal from './Portal';
import { AlegeReferat } from './LegaturaReferat';
const FileViewer = React.lazy(() => import('./FileViewer'));
import useEscape from './useEscape';
import CampData from './CampData';
import ConfirmDialog from './ConfirmDialog';
import Pager, { usePagination, PageSizePicker } from './Pager';
import SablonPanel from './SablonPanel';
import { saveFileAs } from '../services/fileService';
import { buildPath, uploadDataUrl, resolveSource } from '../services/fileStorage';
import { fundamentareDocx, numeFisier } from '../services/documenteAchizitie';
import { notify } from '../services/notices';
import useTragere from './useTragere';
import { citesteWord, eFisierWord } from '../services/docxCitit';
import { citesteFundamentareDinWord } from '../services/achizitieWordParse';
import { citesteFundamentarePdf } from '../services/achizitiePdf';
import { fundamentareaDinReferat } from '../services/fundamentareDinReferat';
import { COTA_TVA, cuTva, faraTva } from '../services/tva';
import { citesteBani } from '../services/bani';

/**
 * Documentul de fundamentare, in forma pe care o cere legea.
 *
 * Prima varianta il trata ca pe o anexa la referat — o oferta, un studiu de
 * piata. Documentele reale arata altceva: e actul care justifica angajamentul
 * bugetar, cu numar unic de inregistrare, cu revizii succesive ale aceluiasi
 * document, si cu valoarea in trei coloane — cat era la revizia precedenta,
 * cu cat se schimba, cat devine. Ofertele sunt anexe la referat, nu documente
 * de fundamentare.
 *
 * Fiecare stie carui referat ii apartine, cand porneste de la unul; alocarile
 * lunare pe un contract subsecvent nu pornesc, si raman nelegate.
 */

const TIP_STYLES: Record<FoundationDocType, string> = {
  [FoundationDocType.ACHIZITIE_DIRECTA]: 'bg-blue-50 text-blue-700 border-blue-200',
  [FoundationDocType.CONTRACT_SUBSECVENT]: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  [FoundationDocType.ACORD_CADRU]: 'bg-purple-50 text-purple-700 border-purple-200',
  [FoundationDocType.CONTRACT]: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  [FoundationDocType.COMANDA]: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  [FoundationDocType.ALTUL]: 'bg-slate-100 text-slate-600 border-slate-200',
};

/**
 * Ce se repeta identic pe fiecare document al aceluiasi serviciu. Pe cele doua
 * documente reale compartimentul, programul si codul SSI sunt aceleasi cuvant
 * cu cuvant — tastate din nou de fiecare data.
 */
const RETINUTE = {
  compartment: 'meditrack_df_compartiment',
  program: 'meditrack_df_program',
  ssiCode: 'meditrack_df_ssi',
} as const;

const retinut = (cheie: keyof typeof RETINUTE) => {
  try { return localStorage.getItem(RETINUTE[cheie]) || ''; } catch { return ''; }
};

const gol = () => ({
  referatId: '',
  type: FoundationDocType.ACHIZITIE_DIRECTA,
  number: '',
  date: new Date().toISOString().split('T')[0],
  revision: 0,
  revisionDate: new Date().toISOString().split('T')[0],
  compartment: retinut('compartment'),
  subject: '',
  shortDescription: '',
  description: '',
  budgetArticle: '',
  ssiCode: retinut('ssiCode'),
  program: retinut('program'),
  element: '',
  parameters: '',
  previousValue: 0,
  influence: 0,
  remainingAmount: 0,
  /* Gol inseamna "suma asa cum a fost scrisa", nu "fara TVA". */
  vatRate: 0,
  currency: 'RON',
  supplier: '',
  referenceNumber: '',
  frameworkContract: '',
  frameworkTotal: 0,
  reference: '',
  recurring: false,
  seriesId: '',
  periodMonth: lunaAcum(),
  notes: '',
  filePath: undefined as string | undefined,
  fileUrl: '',
  fileName: '',
});

/**
 * Fraza care leaga documentul de oferta sau de contract.
 *
 * Se propune, nu se impune: pe DF 17835 scrie "Reparația se poate realiza
 * conform ofertei atasate de firma Deltamed...", iar pe DF 17979 e un paragraf
 * intreg despre acordul-cadru. Nicio formula fixa nu le acopera pe amandoua, si
 * o fraza compusa de aplicatie care nu seamana cu niciuna e mai rea decat una
 * scrisa de om.
 */
const frazaPropusa = (f: { type: FoundationDocType; supplier: string; referenceNumber: string; frameworkContract: string }) => {
  const firma = f.supplier.trim();
  const nr = f.referenceNumber.trim();
  const cadru = f.frameworkContract.trim();
  if (!firma && !nr && !cadru) return '';
  if (f.type === FoundationDocType.CONTRACT_SUBSECVENT || cadru) {
    return `Este necesară alocarea sumei aferente contractului subsecvent`
      + `${nr ? ` cu numărul ${nr}` : ''}${firma ? `, încheiat cu firma ${firma}` : ''}`
      + `${cadru ? `, în conformitate cu prevederile acordului-cadru ${cadru}` : ''}.`;
  }
  return `Achiziţia se poate realiza conform ofertei ataşate`
    + `${firma ? ` de firma ${firma}` : ''}${nr ? `, conform ofertei cu numărul ${nr}` : ''}.`;
};

const fmt = (n: number) => n.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Rotunjeste la ban.
 *
 * 19.360,02 + 3.226,67 da 22.586,690000000002 in virgula mobila. Pe hartie nu
 * se vede — se scrie cu doua zecimale — dar valoarea salvata devine punctul de
 * plecare al lunii urmatoare, si eroarea se aduna de douasprezece ori pe an.
 */
const bani = (n: number) => Math.round(n * 100) / 100;

/** O serie lunara: documentele aceluiasi contract, in ordinea lunilor. */
interface Serie {
  seriesId: string;
  documente: FoundationDoc[];
  /** Ultima luna facuta. */
  ultimul: FoundationDoc;
  /** Lunile care ar fi trebuit facute si nu sunt, de la cea mai veche. */
  restante: string[];
}

/**
 * Ce documente lunare mai sunt de facut.
 *
 * Contractele subsecvente cer cate un document pe luna, la nesfarsit, fiecare o
 * revizuire a celui dinainte. Tinut minte de om, se uita — si se uita tocmai
 * lunile in care s-a intamplat altceva. Aici se calculeaza din ce exista deja:
 * ultima luna facuta a fiecarei serii, fata de luna curenta.
 */
const seriiRestante = (docs: FoundationDoc[], pana = lunaAcum()): Serie[] => {
  const dupaSerie = new Map<string, FoundationDoc[]>();
  for (const d of docs) {
    if (!d.recurring) continue;
    const cheie = d.seriesId || d.id;
    (dupaSerie.get(cheie) || dupaSerie.set(cheie, []).get(cheie)!).push(d);
  }
  const serii: Serie[] = [];
  for (const [seriesId, lista] of dupaSerie) {
    const ordonate = [...lista].sort((a, b) =>
      (a.periodMonth || a.date || '').localeCompare(b.periodMonth || b.date || ''));
    const ultimul = ordonate[ordonate.length - 1];
    const facute = new Set(ordonate.map(d => d.periodMonth).filter(Boolean) as string[]);
    const start = ultimul.periodMonth;
    const restante: string[] = [];
    if (start) {
      // Numai lunile de dupa ultima facuta, pana la luna curenta inclusiv. O
      // serie oprita acum trei luni are trei documente de facut, nu unul.
      for (let i = 1; i <= Math.max(0, luniIntre(start, pana)); i++) {
        const luna = lunaUrmatoare(start, i);
        if (!facute.has(luna)) restante.push(luna);
      }
    }
    serii.push({ seriesId, documente: ordonate, ultimul, restante });
  }
  return serii.sort((a, b) => b.restante.length - a.restante.length);
};

/** Documentul de fundamentare, in Word, cu tabelul de valori si semnaturile. */
const descarcaWord = async (d: FoundationDoc, referat?: Referat) => {
  try {
    const blob = await fundamentareDocx(d, referat);
    await saveFileAs(numeFisier(['DF', d.number, d.subject]), blob);
  } catch (err: any) {
    notify(`Generarea documentului a esuat${err?.message ? `: ${err.message}` : ''}`, 'error');
  }
};

const descarcaPdf = async (d: FoundationDoc) => {
  const source = await resolveSource({ path: d.filePath, url: d.fileUrl });
  if (source.blob || source.dataUrl) {
    await saveFileAs(d.fileName || `${d.number || 'document'}.pdf`, source.blob || source.dataUrl!);
  }
};

/**
 * Documentul atasat, in forma pe care o cere vizualizatorul.
 *
 * Pana acum se putea numai descarca: ca sa vezi daca documentul din evidenta e
 * chiar cel semnat, trebuia scos pe disc si deschis cu alta aplicatie.
 */
const documentulFundamentarii = (d: {
  number?: string; filePath?: string; fileUrl?: string; fileName?: string; date?: string;
}): DeviceFile | null => {
  if (!d.filePath && !d.fileUrl) return null;
  return {
    id: `DF-${d.number || 'doc'}`,
    name: d.fileName || `Document ${d.number || ''}.pdf`.replace(/\s+/g, ' ').trim(),
    type: 'achizitie',
    path: d.filePath,
    url: d.fileUrl,
    dateAdded: d.date || '',
  };
};

/** Descarcarea pornita din vizualizator. */
const descarcaFisierul = async (f: DeviceFile) => {
  const sursa = await resolveSource({ path: f.path, url: f.url });
  if (sursa.blob || sursa.dataUrl) await saveFileAs(f.name, sursa.blob || sursa.dataUrl!);
  else notify(sursa.error || 'Fisierul nu a putut fi descarcat.', 'warning');
};

interface Props {
  docs: FoundationDoc[];
  referate: Referat[];
  /** Inventarul, ca documentul sa poata numi aparatele la care se refera. */
  devices?: MedicalDevice[];
  onUpsert: (d: FoundationDoc) => void;
  onDelete: (id: string) => void;
  canDelete: boolean;
  /** Cand se vine dinspre un referat, lista porneste filtrata pe el. */
  filtruReferat: string | null;
  onClearFiltruReferat: () => void;
  /** Referatul din care se incepe un document nou, completat din el. */
  faDinReferat?: string | null;
  /** Spune inapoi ca formularul s-a deschis, ca sa nu se redeschida. */
  onPornitDinReferat?: () => void;
}

const FoundationDocManager: React.FC<Props> = ({
  docs, referate, devices = [], onUpsert, onDelete, canDelete, filtruReferat, onClearFiltruReferat,
  faDinReferat, onPornitDinReferat,
}) => {
  const [cauta, setCauta] = useState('');
  const [filtruTip, setFiltruTip] = useState<'ALL' | FoundationDocType>('ALL');
  const [editez, setEditez] = useState(false);
  const [idEditat, setIdEditat] = useState<string | null>(null);
  const [form, setForm] = useState(gol());
  const [deSters, setDeSters] = useState<FoundationDoc | null>(null);
  const [seSalveaza, setSeSalveaza] = useState(false);
  /** Cat timp nimeni n-a scris in ea, fraza se recompune singura. */
  const [frazaAtinsa, setFrazaAtinsa] = useState(false);
  /** La fel, data reviziei o urmeaza pe cea a documentului pana e schimbata. */
  const [dataRevizieiAtinsa, setDataRevizieiAtinsa] = useState(false);
  /** Documentul deschis la vedere, din lista sau din formular. */
  const [vad, setVad] = useState<DeviceFile | null>(null);
  /** Aparatele la care se refera documentul, si cautarea din lista lor. */
  const [dispozitive, setDispozitive] = useState<string[]>([]);
  const [cautaDispozitiv, setCautaDispozitiv] = useState('');
  /** Documentul caruia i se alege referatul, direct din lista. */
  const [leg, setLeg] = useState<FoundationDoc | null>(null);

  /*
   * De unde a pornit documentul nou.
   *
   * Sunt patru drumuri, si fiecare scuteste altceva de tastat: din referat
   * vine aproape tot, din documentul deja scris vine tot ce e pe el, luna
   * urmatoare vine din cea trecuta, si mai ramane scrisul de mana. Pana acum
   * formularul nu le arata: se deschidea direct pe douazeci de campuri goale,
   * iar zona care citea documentul si completa singura statea la capatul lor.
   */
  const [pornit, setPornit] = useState<
    { fel: 'referat' | 'document' | 'luna'; eticheta: string } | { fel: 'mana' | 'editare' } | null
  >(null);
  /** Fereastra de ales referatul: ca sa porneasca documentul din el, sau doar ca sa-l lege. */
  const [alegReferat, setAlegReferat] = useState<'porneste' | 'leaga' | null>(null);
  /** Partile formularului deschise, dintre cele care se pot strange. */
  const [deschise, setDeschise] = useState<Set<string>>(new Set());
  const comuta = useCallback((cheie: string) => setDeschise(p => {
    const n = new Set(p);
    if (n.has(cheie)) n.delete(cheie); else n.add(cheie);
    return n;
  }), []);
  /** Cum arata formularul cand s-a deschis — ca sa se stie daca s-a scris ceva in el. */
  const [laDeschidere, setLaDeschidere] = useState('');
  const [intrebInchidere, setIntrebInchidere] = useState(false);

  /*
   * Cat timp documentul e deschis la vedere, Escape il inchide numai pe el.
   *
   * Fara asta, apasarea ajungea la amandoua deodata: se inchidea si
   * vizualizatorul, si formularul de sub el — adica tocmai ce completai.
   */
  /*
   * Escape nu mai arunca formularul pe loc: cere inchiderea, care intreaba
   * daca s-a scris ceva. Douazeci de campuri completate, pierdute de o tasta
   * apasata din obisnuinta, sunt o jumatate de ora de munca.
   */
  useEscape(() => cereInchidere(), editez && !vad && !alegReferat && !intrebInchidere);

  const referateDupaId = useMemo(() => new Map(referate.map(r => [r.id, r])), [referate]);
  const referatFiltrat = filtruReferat ? referateDupaId.get(filtruReferat) : null;

  // Venind dinspre un referat, cautarea libera ar restrange si mai mult fara
  // ca cineva sa fi cerut asta.
  useEffect(() => { if (filtruReferat) { setCauta(''); setFiltruTip('ALL'); } }, [filtruReferat]);

  const filtrate = useMemo(() => {
    const q = cauta.toLowerCase().trim();
    return docs
      .filter(d => !filtruReferat || d.referatId === filtruReferat)
      .filter(d => filtruTip === 'ALL' || d.type === filtruTip)
      .filter(d => !q
        || (d.number || '').toLowerCase().includes(q)
        || (d.supplier || '').toLowerCase().includes(q)
        || (d.notes || '').toLowerCase().includes(q)
        || (d.subject || '').toLowerCase().includes(q)
        || (d.description || '').toLowerCase().includes(q)
        || (d.budgetArticle || '').toLowerCase().includes(q)
        || (d.referenceNumber || '').toLowerCase().includes(q)
        || (d.frameworkContract || '').toLowerCase().includes(q)
        || (d.element || '').toLowerCase().includes(q)
        || FOUNDATION_DOC_RO[normaliseFoundationType(d.type)].toLowerCase().includes(q)
        || (referateDupaId.get(d.referatId || '')?.number || '').toLowerCase().includes(q))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [docs, cauta, filtruTip, filtruReferat, referateDupaId]);

  const { pageItems, page, pageSize, setPageSize, pageCount, goToPage, topRef } =
    usePagination(filtrate, 'meditrack_fundamentare_page_size');

  /** Ce se tine minte la deschidere, ca sa se stie la inchidere daca s-a schimbat ceva. */
  const instantaneu = (f: ReturnType<typeof gol>, d: string[]) => JSON.stringify({ f, d });

  /*
   * Partile care pornesc stranse: incadrarea bugetara, cand e deja tinuta
   * minte de la documentul trecut. Restul pornesc deschise sau inchise dupa
   * cum au ceva in ele.
   */
  const deschiseLaPornire = (f: ReturnType<typeof gol>, d: string[]) => {
    const n = new Set<string>();
    if (!f.ssiCode || !f.program) n.add('buget');
    if (f.shortDescription) n.add('scurta');
    if (f.element || f.parameters || f.remainingAmount || f.currency !== 'RON') n.add('detaliiValoare');
    if (d.length) n.add('aparate');
    return n;
  };

  const deschideNou = useCallback(() => {
    const f = { ...gol(), referatId: filtruReferat || '' };
    setForm(f);
    setDispozitive([]);
    setCautaDispozitiv('');
    setFrazaAtinsa(false); setDataRevizieiAtinsa(false);
    setPornit(null);
    setDeschise(deschiseLaPornire(f, []));
    setLaDeschidere(instantaneu(f, []));
    setIdEditat(null); setEditez(true);
  }, [filtruReferat]);

  /**
   * Un document nou, scris din referat.
   *
   * Se deschide completat, nu salvat: raman lucruri pe care numai omul le stie
   * — numarul de inregistrare, codul SSI, ce s-a mai schimbat intre timp — iar
   * o hartie aparuta singura in evidenta, cu numarul gol, e mai rea decat una
   * nescrisa inca.
   */
  const deschideDinReferat = useCallback((r: Referat) => {
    const z = fundamentareaDinReferat(r);
    const g = gol();
    const f = {
      ...g,
      referatId: z.referatId,
      subject: z.subject,
      shortDescription: z.shortDescription,
      description: z.description,
      // Compartimentul retinut de la ultimul document tine locul numai cand
      // referatul nu spune cine l-a emis.
      compartment: z.compartment || g.compartment,
      budgetArticle: z.budgetArticle,
      element: z.element,
      parameters: z.parameters,
      previousValue: z.previousValue,
      influence: z.influence,
      vatRate: z.vatRate,
      currency: z.currency,
      supplier: z.supplier,
      referenceNumber: z.referenceNumber,
      reference: frazaPropusa({
        type: g.type, supplier: z.supplier,
        referenceNumber: z.referenceNumber, frameworkContract: '',
      }),
    };
    setForm(f);
    setDispozitive(z.deviceIds);
    setCautaDispozitiv('');
    setFrazaAtinsa(false); setDataRevizieiAtinsa(false);
    setPornit({ fel: 'referat', eticheta: [r.number, r.subject].filter(Boolean).join(' · ') });
    setDeschise(deschiseLaPornire(f, z.deviceIds));
    // Completat din referat nu e "scris de om": inchiderea fara nicio schimbare
    // nu are de ce sa intrebe.
    setLaDeschidere(instantaneu(f, z.deviceIds));
    setIdEditat(null); setEditez(true);
  }, []);

  /**
   * Referatul ales din formular, nu doar legat: isi da si campurile.
   *
   * Pana acum lista din capul formularului doar lega documentul de referat —
   * il alegeai, si toate campurile ramaneau goale, desi tot ce scria in ele era
   * chiar in referatul ales. Se completeaza numai ce e gol, ca la citirea
   * dintr-un Word: ce a apucat omul sa scrie nu se sterge. Compartimentul e
   * singura exceptie — cel tinut minte de la documentul trecut e o presupunere,
   * cel din referat e un fapt.
   */
  const aplicaReferat = useCallback((r: Referat, siSpune = true) => {
    const z = fundamentareaDinReferat(r);
    setForm(p => {
      const supplier = p.supplier || z.supplier;
      const referenceNumber = p.referenceNumber || z.referenceNumber;
      return {
        ...p,
        referatId: z.referatId,
        subject: p.subject || z.subject,
        shortDescription: p.shortDescription || '',
        description: p.description || z.description,
        compartment: z.compartment || p.compartment,
        budgetArticle: p.budgetArticle || z.budgetArticle,
        element: p.element || z.element,
        parameters: p.parameters || z.parameters,
        influence: p.influence || z.influence,
        // TVA-ul merge cu suma: daca suma era deja scrisa de om, ramane a lui.
        vatRate: p.influence ? p.vatRate : z.vatRate,
        currency: p.influence ? p.currency : z.currency,
        supplier,
        referenceNumber,
        reference: frazaAtinsa ? p.reference : frazaPropusa({ ...p, supplier, referenceNumber }),
      };
    });
    setDispozitive(d => d.length ? d : z.deviceIds);
    if (z.deviceIds.length) setDeschise(p => new Set(p).add('aparate'));
    // Cand se porneste din referat, banda verde din capul formularului spune
    // asta deja; o notificare in plus ar acoperi butoanele din subsol.
    if (siSpune) notify(`Completat din referatul ${r.number || ''}. Verifica sumele inainte sa salvezi.`, 'success');
  }, [frazaAtinsa]);

  /** Inchiderea, cu intrebare cand s-a scris ceva. */
  const cereInchidere = useCallback(() => {
    if (instantaneu(form, dispozitive) !== laDeschidere) setIntrebInchidere(true);
    else setEditez(false);
  }, [form, dispozitive, laDeschidere]);

  useEffect(() => {
    if (!faDinReferat) return;
    const r = referateDupaId.get(faDinReferat);
    if (r) deschideDinReferat(r);
    onPornitDinReferat?.();
  }, [faDinReferat, referateDupaId, deschideDinReferat, onPornitDinReferat]);

  /**
   * Pune sau scoate TVA-ul din influenta.
   *
   * Socoteste, nu bifeaza numai: suma din tabel e cea care se scrie pe hartie,
   * asa ca bifa fara socoteala ar spune despre un numar nemiscat ca e altceva
   * decat e. A doua apasare face drumul invers, ca sa fie de unde sa se
   * intoarca cine a apasat din greseala.
   */
  const puneTva = useCallback(() => {
    setForm(f => f.vatRate
      ? { ...f, influence: faraTva(f.influence || 0, f.vatRate), vatRate: 0 }
      : { ...f, influence: cuTva(f.influence || 0), vatRate: COTA_TVA });
  }, []);

  const deschideEditare = useCallback((d: FoundationDoc) => {
    setLaDeschidere('');
    setForm({
      referatId: d.referatId || '', type: normaliseFoundationType(d.type),
      number: d.number || '', date: d.date,
      revision: d.revision ?? 0, revisionDate: d.revisionDate || d.date,
      compartment: d.compartment || '',
      subject: d.subject || '', shortDescription: d.shortDescription || '',
      description: d.description || '',
      budgetArticle: d.budgetArticle || '', ssiCode: d.ssiCode || '', program: d.program || '',
      element: d.element || '',
      parameters: d.parameters || '',
      previousValue: d.previousValue || 0,
      influence: d.influence ?? ((d.amount || 0) - (d.previousValue || 0)),
      remainingAmount: d.remainingAmount || 0,
      vatRate: d.vatRate || 0,
      currency: d.currency || 'RON',
      supplier: d.supplier || '', referenceNumber: d.referenceNumber || '',
      frameworkContract: d.frameworkContract || '', frameworkTotal: d.frameworkTotal || 0,
      reference: d.reference || '',
      recurring: !!d.recurring, seriesId: d.seriesId || '', periodMonth: d.periodMonth || lunaAcum(),
      notes: d.notes || '', filePath: d.filePath, fileUrl: d.fileUrl || '', fileName: d.fileName || '',
    });
    setDispozitive(d.deviceIds || []);
    setCautaDispozitiv('');
    // Fraza scrisa deja nu se mai rescrie de la sine cand se schimba firma.
    setFrazaAtinsa(!!d.reference);
    setDataRevizieiAtinsa(!!d.revisionDate && d.revisionDate !== d.date);
    setPornit({ fel: 'editare' });
    setIdEditat(d.id);
    setEditez(true);
  }, []);

  /*
   * Instantaneul editarii se ia dupa ce formularul s-a umplut — altfel s-ar
   * compara cu formularul gol de dinainte si orice inchidere ar intreba.
   */
  useEffect(() => {
    if (!editez || laDeschidere || (pornit?.fel !== 'editare' && pornit?.fel !== 'luna')) return;
    setLaDeschidere(instantaneu(form, dispozitive));
    if (pornit.fel === 'editare') setDeschise(deschiseLaPornire(form, dispozitive));
  }, [editez, pornit, laDeschidere, form, dispozitive]);

  /*
   * Aparatele din lista: cele alese raman la vedere oricat de ingusta ar fi
   * cautarea, altfel ar parea ca au disparut cand scrii in caseta.
   */
  const dispozitiveFiltrate = useMemo(() => {
    const q = cautaDispozitiv.toLowerCase().trim();
    const potrivit = (d: MedicalDevice) => !q
      || (d.name || '').toLowerCase().includes(q)
      || (d.serialNumber || '').toLowerCase().includes(q)
      || (d.inventoryNumber || '').toLowerCase().includes(q)
      || (d.department || '').toLowerCase().includes(q);
    return devices.filter(d => dispozitive.includes(d.id) || potrivit(d)).slice(0, 80);
  }, [devices, cautaDispozitiv, dispozitive]);

  const serii = useMemo(() => seriiRestante(docs), [docs]);
  const deFacut = useMemo(() => serii.filter(s => s.restante.length > 0), [serii]);
  const restanteTotal = useMemo(() => deFacut.reduce((n, s) => n + s.restante.length, 0), [deFacut]);

  /**
   * Deschide documentul lunii urmatoare, gata completat din cel dinainte.
   *
   * Ce se schimba de la o luna la alta: revizuirea creste cu unu, valoarea de
   * la revizia precedenta devine cat era totalul, influenta ramane rata lunara,
   * si numele lunii se schimba peste tot unde apare. Ce nu se schimba, ramane.
   *
   * Numarul unic ramane gol intentionat: il da registratura, nu aplicatia.
   */
  const faLunaUrmatoare = useCallback((s: Serie, luna: string) => {
    const p = s.ultimul;
    const precedenta = p.amount || 0;
    const influenta = p.influence || 0;
    const lunaVeche = p.periodMonth || '';
    const azi = new Date().toISOString().split('T')[0];
    // Documentul se dateaza in luna pe care o acopera; daca luna a trecut, in
    // prima ei zi, ca sa nu iasa un act din august datat in octombrie.
    const data = luna === lunaAcum() ? azi : `${luna}-01`;
    const schimba = (t?: string) => schimbaLuna(t || '', lunaVeche, luna);

    setForm({
      ...gol(),
      referatId: p.referatId || '',
      type: normaliseFoundationType(p.type),
      number: '',
      date: data,
      revision: (p.revision ?? 0) + 1,
      revisionDate: data,
      compartment: p.compartment || '',
      subject: schimba(p.subject),
      shortDescription: schimba(p.shortDescription),
      description: schimba(p.description),
      budgetArticle: p.budgetArticle || '',
      ssiCode: p.ssiCode || '',
      program: p.program || '',
      element: p.element || '',
      parameters: p.parameters || '',
      previousValue: precedenta,
      influence: influenta,
      remainingAmount: p.remainingAmount || 0,
      currency: p.currency || 'RON',
      supplier: p.supplier || '',
      referenceNumber: p.referenceNumber || '',
      frameworkContract: p.frameworkContract || '',
      frameworkTotal: p.frameworkTotal || 0,
      reference: schimba(p.reference),
      recurring: true,
      seriesId: s.seriesId,
      periodMonth: luna,
      notes: schimba(p.notes),
      filePath: undefined,
      fileUrl: '',
      fileName: '',
    });
    setFrazaAtinsa(true);          // fraza vine din luna trecuta, nu se rescrie
    setDataRevizieiAtinsa(true);
    setPornit({ fel: 'luna', eticheta: lunaRo(luna) });
    setDispozitive(p.deviceIds || []);
    setDeschise(new Set(['lunar']));
    setLaDeschidere('');
    setIdEditat(null);
    setEditez(true);
  }, []);

  /** Cat se citeste dintr-un PDF — OCR-ul dureaza si trebuie sa se vada. */
  const [citesc, setCitesc] = useState('');

  /** Acelasi mesaj, indiferent din ce fel de fisier s-a citit. */
  const spuneCeSaCitit = useCallback((nume: string, gasite: string[], prinOcr = false) => {
    if (!gasite.length) {
      notify(`"${nume}" s-a atasat, dar nu s-a recunoscut nimic din el. Completeaza de mana.`, 'warning');
      return;
    }
    notify(`Din "${nume}" s-au citit: ${gasite.join(', ')}.`
      + (prinOcr ? ' Documentul e o scanare, deci citirea e mai putin sigura —' : '')
      + ' Verifica inainte sa salvezi.', 'success');
  }, []);

  /*
   * Documentul primit, de oriunde vine: ales din fereastra sau tras peste caseta.
   *
   * Un .docx nu se ataseaza doar, se si citeste. Documentele de fundamentare
   * sunt deja scrise pe formularul spitalului, si pana acum intrau in evidenta
   * tastate a doua oara — numarul, compartimentul, descrierile si tot randul de
   * valori din tabel. Se completeaza doar campurile goale: cine a inceput sa
   * scrie ceva de mana nu vrea sa i se stearga.
   */
  const preiaDocumentul = useCallback(async (file: File | null | undefined) => {
    if (!file) return;

    /*
     * Fisierul se pastreaza intotdeauna, si cand din el s-au citit date.
     *
     * La prima varianta, un .docx isi dadea campurile dar nu se atasa: in
     * formular ramanea numele lui, fara nimic in spate. Documentul din care s-a
     * completat inregistrarea e tocmai cel care trebuie tinut langa ea.
     */
    const dataUrl = await new Promise<string>(res => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result as string);
      fr.readAsDataURL(file);
    });
    setForm(p => ({ ...p, fileUrl: dataUrl, fileName: file.name, filePath: undefined }));
    // Documentul atasat dupa ce s-a pornit din referat nu schimba de unde s-a pornit.
    setPornit(p => (!p || p.fel === 'mana') ? { fel: 'document', eticheta: file.name } : p);

    if (eFisierWord(file) || /\.doc$/i.test(file.name)) {
      try {
        const doc = await citesteWord(file);
        const c = citesteFundamentareDinWord(doc);
        setForm(p => ({
          ...p,
          number: p.number || c.number,
          date: c.date || p.date,
          revision: p.revision || c.revision,
          revisionDate: c.revisionDate || p.revisionDate,
          compartment: p.compartment || c.compartment,
          subject: p.subject || c.subject,
          shortDescription: p.shortDescription || c.shortDescription,
          description: p.description || c.description,
          budgetArticle: p.budgetArticle || c.budgetArticle,
          ssiCode: p.ssiCode || c.ssiCode,
          program: p.program || c.program,
          element: p.element || c.element,
          parameters: p.parameters || c.parameters,
          previousValue: p.previousValue || c.previousValue,
          influence: p.influence || c.influence,
        }));
        spuneCeSaCitit(file.name, c.gasite);
      } catch (err: any) {
        notify(err?.message || 'Documentul Word nu s-a putut citi.', 'error');
      }
      return;
    }

    /*
     * Un PDF se citeste la fel, doar ca de acolo ies randuri de text, nu
     * paragrafe si tabele. Cand pagina n-are text — adica documentul semnat a
     * fost scanat — se trece pe recunoasterea din imagine, care dureaza si iese
     * mai putin sigura; se spune si una, si alta.
     */
    const ePdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (ePdf) {
      setCitesc('Se citeste documentul...');
      try {
        const c = await citesteFundamentarePdf(file, (pagina, dinTotal, procent) =>
          setCitesc(`Se citeste de pe scanare — pagina ${pagina} din ${dinTotal}, ${Math.round(procent)}%`));
        setForm(p => ({
          ...p,
          number: p.number || c.number,
          date: c.date || p.date,
          revision: p.revision || c.revision,
          revisionDate: c.revisionDate || p.revisionDate,
          compartment: p.compartment || c.compartment,
          subject: p.subject || c.subject,
          shortDescription: p.shortDescription || c.shortDescription,
          description: p.description || c.description,
          budgetArticle: p.budgetArticle || c.budgetArticle,
          ssiCode: p.ssiCode || c.ssiCode,
          program: p.program || c.program,
          element: p.element || c.element,
          parameters: p.parameters || c.parameters,
          previousValue: p.previousValue || c.previousValue,
          influence: p.influence || c.influence,
        }));
        spuneCeSaCitit(file.name, c.gasite, c.prinOcr);
      } catch (err: any) {
        notify(err?.message || 'PDF-ul nu s-a putut citi. A ramas atasat.', 'warning');
      } finally {
        setCitesc('');
      }
    }
  }, []);

  const ataseaza = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    await preiaDocumentul(file);
  }, [preiaDocumentul]);

  const tragere = useTragere(useCallback((fisiere: File[]) => { void preiaDocumentul(fisiere[0]); }, [preiaDocumentul]), true);

  const salveaza = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    /*
     * Doua butoane trimit formularul: "Inregistreaza" si "Inregistreaza si
     * descarca Word". Amandoua trec prin aceeasi verificare a campurilor
     * obligatorii; al doilea scoate si documentul. Drumul obisnuit era:
     * salvezi, cauti documentul in lista, apesi pe Word — trei pasi pentru
     * ceva ce se face de fiecare data.
     */
    const siWord = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('data-word') === 'da';
    setSeSalveaza(true);
    const id = idEditat || crypto.randomUUID();
    let filePath = form.filePath;
    let inline: string | undefined = form.fileUrl || undefined;
    if (inline?.startsWith('data:')) {
      const urcat = await uploadDataUrl(buildPath('fundamentare', id, id, form.fileName || 'document.pdf'), inline);
      if (urcat.path) { filePath = urcat.path; inline = undefined; }
    }
    try {
      for (const c of Object.keys(RETINUTE) as (keyof typeof RETINUTE)[]) {
        localStorage.setItem(RETINUTE[c], form[c]);
      }
    } catch { /* comoditate */ }

    // Valoarea actualizata nu se tasteaza: e suma celorlalte doua, exact ca in
    // coloana "7 = 5 + 6" din formular.
    const actualizata = bani((form.previousValue || 0) + (form.influence || 0));

    const doc: FoundationDoc = {
      id,
      referatId: form.referatId || undefined,
      deviceIds: dispozitive.length ? dispozitive : undefined,
      type: form.type,
      number: form.number.trim() || undefined,
      date: form.date,
      revision: form.revision || 0,
      revisionDate: form.revisionDate || form.date,
      compartment: form.compartment.trim() || undefined,
      subject: form.subject.trim() || undefined,
      shortDescription: form.shortDescription.trim() || undefined,
      description: form.description.trim() || undefined,
      budgetArticle: form.budgetArticle.trim() || undefined,
      ssiCode: form.ssiCode.trim() || undefined,
      program: form.program.trim() || undefined,
      element: form.element.trim() || undefined,
      parameters: form.parameters.trim() || undefined,
      previousValue: form.previousValue || undefined,
      influence: form.influence || undefined,
      amount: actualizata || undefined,
      vatRate: form.vatRate || undefined,
      remainingAmount: form.remainingAmount || undefined,
      currency: actualizata ? form.currency : undefined,
      supplier: form.supplier.trim() || undefined,
      referenceNumber: form.referenceNumber.trim() || undefined,
      frameworkContract: form.frameworkContract.trim() || undefined,
      frameworkTotal: form.frameworkTotal || undefined,
      reference: form.reference.trim() || undefined,
      recurring: form.recurring || undefined,
      // Prima luna a unei serii isi da numele seriei; urmatoarele il mostenesc.
      seriesId: form.recurring ? (form.seriesId || id) : undefined,
      periodMonth: form.recurring ? form.periodMonth : undefined,
      notes: form.notes.trim() || undefined,
      filePath,
      fileUrl: inline,
      fileName: form.fileName || undefined,
    };
    onUpsert(doc);
    setSeSalveaza(false);
    setEditez(false);
    notify(idEditat ? 'Documentul a fost salvat.' : `Documentul ${doc.number || ''} a fost inregistrat.`, 'success');
    if (siWord) await descarcaWord(doc, referateDupaId.get(doc.referatId || ''));
  }, [idEditat, form, onUpsert, dispozitive, referateDupaId]);

  return (
    <div className="space-y-4" ref={topRef}>
      {/* Venind dinspre un referat. Pe telefon textul si butonul nu incap unul
          langa altul: randul se rupe, si titlul se stramteaza intr-o coloana
          de trei cuvinte — de aceea se aseaza unul sub altul. */}
      {referatFiltrat && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 px-5 py-4 bg-indigo-50 border-2 border-indigo-100 rounded-2xl">
          <div className="flex items-start gap-3 flex-1 min-w-0">
            <Link2 className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
            <p className="text-[13px] font-bold text-indigo-900 min-w-0">
              Dosarul referatului <span className="font-black">{referatFiltrat.number}</span> — {referatFiltrat.subject}
            </p>
          </div>
          <button
            onClick={onClearFiltruReferat}
            className="w-full sm:w-auto px-4 py-3 bg-white text-indigo-700 border border-indigo-200 rounded-xl text-[11px] font-black uppercase tracking-wide hover:bg-indigo-100 transition shrink-0"
          >
            Vezi toate documentele
          </button>
        </div>
      )}

      {/*
        Documentele lunare care n-au fost facute inca. Contractele subsecvente
        cer cate unul pe luna; tinut minte de om, se uita — si se uita tocmai in
        lunile aglomerate. Aici sunt scrise, cu butonul care le face.
      */}
      {serii.length > 0 && (
        <div className={`p-5 border-2 rounded-[2rem] space-y-3 ${
 deFacut.length > 0 ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'
        }`}>
          <div className="flex items-center gap-3">
            <CalendarClock className={`w-5 h-5 shrink-0 ${deFacut.length > 0 ? 'text-amber-700' : 'text-slate-500'}`} />
            <p className={`text-[13px] font-black tracking-wide ${deFacut.length > 0 ? 'text-amber-900' : 'text-slate-600'}`}>
              {restanteTotal === 0
                ? `${serii.length} contract${serii.length === 1 ? '' : 'e'} lunar${serii.length === 1 ? '' : 'e'} — la zi`
                : `${restanteTotal} document${restanteTotal === 1 ? '' : 'e'} lunar${restanteTotal === 1 ? '' : 'e'} de facut`}
            </p>
          </div>
          {serii.map(s => {
            const plafon = s.ultimul.frameworkTotal || 0;
            const consumat = s.ultimul.amount || 0;
            const rata = s.ultimul.influence || 0;
            const ramas = plafon ? plafon - consumat : 0;
            // Cate luni mai incap la rata de acum. Zero inseamna ca urmatoarea
            // alocare nu mai are din ce sa fie facuta.
            const luniRamase = plafon && rata > 0 ? Math.floor(ramas / rata) : null;
            const procent = plafon ? Math.min(100, Math.round((consumat / plafon) * 100)) : 0;
            const strans = plafon > 0 && luniRamase !== null && luniRamase <= 2;
            return (
              <div key={s.seriesId} className="px-4 py-3 bg-white border border-slate-200 rounded-2xl space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-[14px] font-bold text-slate-900 break-words">{s.ultimul.subject || 'Fara obiect'}</p>
                    <p className="text-[11px] font-bold text-slate-500 mt-0.5">
                      {[s.ultimul.supplier, s.ultimul.referenceNumber].filter(Boolean).join(' · ')}
                      {' · ultimul: '}{lunaRo(s.ultimul.periodMonth || '')}
                      {s.restante.length > 1 && <span className="text-amber-700"> · {s.restante.length} luni in urma</span>}
                    </p>
                  </div>
                  {s.restante.length > 0 ? (
                    <button
                      onClick={() => faLunaUrmatoare(s, s.restante[0])}
                      className="w-full sm:w-auto px-5 py-3 bg-amber-600 text-white rounded-xl text-[11px] font-black uppercase tracking-wide hover:bg-amber-700 transition active:scale-95 shrink-0 flex items-center justify-center gap-2"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Fa documentul pe {lunaRo(s.restante[0])}
                    </button>
                  ) : (
                    <span className="px-4 py-2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-[11px] font-black uppercase tracking-wide shrink-0 text-center">
                      La zi
                    </span>
                  )}
                </div>

                {/* Cat s-a consumat din acordul-cadru. */}
                {plafon > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[11px] font-bold">
                      <span className="text-slate-500">
                        Acord-cadru{s.ultimul.frameworkContract ? ` ${s.ultimul.frameworkContract}` : ''}
                      </span>
                      <span className={strans ? 'text-red-700' : 'text-slate-600'}>
                        {fmt(consumat)} din {fmt(plafon)} · raman {fmt(Math.max(0, ramas))}
                        {luniRamase !== null && (
                          <span className={strans ? 'text-red-700' : 'text-slate-500'}>
                            {' '}({luniRamase === 0 ? 'nu mai incape o luna' : `inca ${luniRamase} lun${luniRamase === 1 ? 'a' : 'i'}`})
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div className={`h-full rounded-full transition-all ${
 procent >= 100 ? 'bg-red-600' : strans ? 'bg-amber-500' : 'bg-emerald-500'
                      }`} style={{ width: `${procent}%` }} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-100 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
            <input
              value={cauta}
              onChange={e => setCauta(e.target.value)}
              placeholder="Cauta dupa numar, furnizor, tip sau referat..."
              aria-label="Cauta in documentele de fundamentare"
              className="w-full pl-11 pr-4 py-3.5 bg-slate-50 border-2 border-slate-200 focus:border-blue-500 rounded-xl text-[15px] font-semibold outline-none"
            />
          </div>
          <button
            onClick={deschideNou}
            className="px-6 py-3.5 bg-blue-600 text-white rounded-xl text-[13px] font-bold tracking-normal shadow-lg shadow-blue-600/20 hover:bg-blue-700 transition active:scale-95 flex items-center justify-center gap-2 shrink-0"
          >
            <Plus className="w-4 h-4" /> Document nou
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(['ALL', ...Object.values(FoundationDocType)] as const).map(t => (
            <button
              key={t}
              onClick={() => setFiltruTip(t as 'ALL' | FoundationDocType)}
              className={`px-4 py-2.5 rounded-xl text-[11px] font-bold transition ${
 filtruTip === t ? 'bg-slate-900 text-white' : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {t === 'ALL' ? 'Toate' : FOUNDATION_DOC_RO[t as FoundationDocType]}
            </button>
          ))}
          <div className="ml-auto flex items-center gap-2">
            <SablonPanel fel="fundamentare" titlu="Document de fundamentare" />
            <PageSizePicker value={pageSize} onChange={setPageSize} />
          </div>
        </div>
      </div>

      {filtrate.length === 0 ? (
        <div className="py-20 text-center bg-white rounded-[2rem] border-4 border-dashed border-slate-50 flex flex-col items-center">
          <FolderOpen className="w-16 h-16 text-slate-100 mb-4" />
          <p className="text-slate-500 font-bold text-sm tracking-tight">
            {docs.length === 0 ? 'Niciun document de fundamentare' : 'Niciun document gasit'}
          </p>
          <button onClick={deschideNou} className="mt-6 px-8 py-3.5 bg-blue-600 text-white rounded-xl text-[13px] font-bold tracking-normal">
            + Adauga document
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {pageItems.map(d => {
            const ref = referateDupaId.get(d.referatId || '');
            return (
              <div key={d.id} className="bg-white p-5 sm:p-6 rounded-[2rem] border border-slate-100 shadow-sm hover:shadow-lg transition-all flex flex-col lg:flex-row lg:items-center gap-4">
                <div className="flex items-start gap-4 flex-1 min-w-0">
                  <div className="p-3 rounded-2xl shrink-0 bg-slate-50 text-slate-600">
                    <Paperclip className="w-6 h-6" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${TIP_STYLES[normaliseFoundationType(d.type)]}`}>
                        {FOUNDATION_DOC_RO[normaliseFoundationType(d.type)]}
                      </span>
                      {d.number && <p className="text-sm font-black text-slate-900">{d.number}/{d.date}</p>}
                      {!!d.revision && (
                        <span className="px-2.5 py-0.5 bg-slate-100 text-slate-600 border border-slate-200 rounded-lg text-[11px] font-bold"
                              title={`Revizuirea ${d.revision}${d.revisionDate ? ` din ${d.revisionDate}` : ''}`}>
                          rev. {d.revision}
                        </span>
                      )}
                      {d.recurring && (
                        <span className="px-2.5 py-0.5 bg-amber-50 text-amber-700 border border-amber-200 rounded-lg text-[11px] font-bold flex items-center gap-1"
                              title={`Document lunar${d.periodMonth ? ` pe ${lunaRo(d.periodMonth)}` : ''}`}>
                          <CalendarClock className="w-3 h-3" />
                          {d.periodMonth ? lunaRo(d.periodMonth) : 'lunar'}
                        </span>
                      )}
                      {/*
                        Insigna e un buton, nu o eticheta.
                        Legatura se putea pune dintr-un singur loc — lista
                        derulanta din capul formularului — deci un document care
                        scria "Fara referat" era o fundatura: trebuia deschis la
                        editare ca sa fie legat. Acum se leaga de unde se vede ca
                        lipseste, si se si schimba de unde se vede ca e pusa.
                      */}
                      <button type="button" onClick={() => setLeg(d)}
                        title={ref ? `Legat de referatul ${ref.number} — apasa ca sa schimbi` : 'Apasa ca sa-l legi de un referat'}
                        className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold flex items-center gap-1 border transition ${
 ref ? 'bg-indigo-50 text-indigo-700 border-indigo-100 hover:bg-indigo-100'
      : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                        }`}>
                        {ref ? <><Link2 className="w-3 h-3" />{ref.number}</>
                             : <><Unlink className="w-3 h-3" />Fara referat</>}
                      </button>
                    </div>
                    {d.subject && <p className="text-[15px] font-bold text-slate-800 mt-1 break-words">{d.subject}</p>}
                    <p className="text-xs font-bold text-slate-500 mt-1">
                      {[d.compartment, d.supplier, d.referenceNumber].filter(Boolean).join(' · ')}
                      {d.budgetArticle ? ` · art. ${d.budgetArticle}` : ''}
                    </p>
                    {d.notes && <p className="text-[13px] font-semibold text-slate-600 mt-1 break-words">{d.notes}</p>}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {!!d.amount && (
                    <div className="text-right">
                      <p className="text-lg font-black text-slate-900">
                        {fmt(d.amount)} <span className="text-xs text-slate-500">{d.currency}</span>
                      </p>
                      {/* Langa referatele care scriu "fara TVA", tacerea ar fi induca in eroare. */}
                      {!!d.vatRate && (
                        <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">
                          cu TVA {d.vatRate}%
                        </p>
                      )}
                      {!!d.influence && (
                        <p className={`text-[11px] font-bold ${d.influence > 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                          {d.influence > 0 ? '+' : ''}{fmt(d.influence)} fata de rev. {Math.max(0, (d.revision || 1) - 1)}
                        </p>
                      )}
                    </div>
                  )}
                  <button onClick={() => descarcaWord(d, ref)}
                    className="p-3 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-xl transition"
                    title="Genereaza documentul in Word"
                    aria-label="Genereaza documentul de fundamentare in Word">
                    <FileDown className="w-4 h-4" />
                  </button>
                  {(d.filePath || d.fileUrl) && (
                    <button onClick={() => setVad(documentulFundamentarii(d))}
                      className="p-3 bg-slate-50 text-slate-500 hover:text-blue-600 rounded-xl transition"
                      title="Vezi documentul" aria-label="Vezi documentul">
                      <Eye className="w-4 h-4" />
                    </button>
                  )}
                  {(d.filePath || d.fileUrl) && (
                    <button onClick={() => descarcaPdf(d)} className="p-3 bg-slate-50 text-slate-500 hover:text-blue-600 rounded-xl transition" title="Descarca documentul scanat" aria-label="Descarca scanul documentului">
                      <Download className="w-4 h-4" />
                    </button>
                  )}
                  <button onClick={() => deschideEditare(d)} className="p-3 bg-slate-50 text-slate-500 hover:text-blue-600 rounded-xl transition" title="Editeaza" aria-label="Editeaza documentul">
                    <Pencil className="w-4 h-4" />
                  </button>
                  {canDelete && (
                    <button onClick={() => setDeSters(d)} className="p-3 bg-slate-50 text-slate-500 hover:text-red-600 rounded-xl transition" title="Sterge" aria-label="Sterge documentul">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          <Pager page={page} pageCount={pageCount} pageSize={pageSize} total={filtrate.length} onGoTo={goToPage} />
        </div>
      )}

      {editez && (() => {
        const refAles = referateDupaId.get(form.referatId || '');
        const aparateAlese = devices.filter(d => dispozitive.includes(d.id));
        const actualizata = bani((form.previousValue || 0) + (form.influence || 0));
        const alegePornirea = !idEditat && pornit === null;
        /* Acordul-cadru are sens numai la contractele care trag dintr-unul. */
        const cuAcord = form.type === FoundationDocType.CONTRACT_SUBSECVENT
          || form.type === FoundationDocType.ACORD_CADRU
          || !!form.frameworkContract || deschise.has('acord');
        const frazaAcum = form.reference || frazaPropusa(form);
        const zonaDocument = (
          <div {...tragere.proprietati}
            className={`p-4 rounded-2xl flex flex-wrap items-center justify-between gap-3 border-2 border-dashed transition-colors ${
              tragere.peDeasupra ? 'bg-blue-50 border-blue-400' : 'bg-slate-50 border-slate-200'
            }`}>
            <div className="flex items-center gap-3 min-w-0">
              <div className={`p-2.5 rounded-xl shrink-0 ${form.fileName ? 'bg-emerald-100 text-emerald-700' : 'bg-white text-slate-500 border border-slate-200'}`}>
                {citesc ? <Loader2 className="w-5 h-5 animate-spin" /> : <Paperclip className="w-5 h-5" />}
              </div>
              <div className="min-w-0">
                <p className="text-[13px] font-black text-slate-900 truncate">
                  {form.fileName || 'Documentul semnat sau scanat'}
                </p>
                <p className="text-[11px] text-slate-500 font-semibold mt-0.5 truncate">
                  {citesc || (tragere.peDeasupra ? 'Da-i drumul aici'
                    : form.fileName ? 'Atasat — se pastreaza langa document'
                    : 'Trage-l aici: Word sau PDF. Campurile goale se completeaza din el.')}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {(form.fileUrl || form.filePath) && (
                <button type="button"
                  onClick={() => setVad(documentulFundamentarii({ ...form, number: form.number || 'nou' }))}
                  className="px-4 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl text-[11px] font-bold hover:border-blue-300 transition flex items-center gap-2">
                  <Eye className="w-4 h-4" /> Vezi
                </button>
              )}
              <label className="px-4 py-2.5 bg-slate-900 text-white rounded-xl text-[11px] font-bold hover:bg-slate-800 transition flex items-center gap-2 cursor-pointer">
                <Upload className="w-4 h-4" /> {form.fileName ? 'Schimba' : 'Alege fisierul'}
                <input type="file" accept="application/pdf,image/*,.docx" onChange={ataseaza} className="hidden" />
              </label>
            </div>
          </div>
        );

        return (
        <Portal>
          {/*
            Invelisul are fundal propriu si deruleaza pe dinauntru. Fara
            bg-white se vedea pagina prin formular — titlul, tab-urile,
            butoanele — iar cu derularea pusa pe scrim antetul si subsolul
            "sticky" nu aveau fata de ce sa se lipeasca, si pluteau prin
            mijlocul paginii.
          */}
          <div className="fixed inset-0 z-[600] scrim flex items-center justify-center p-0 sm:p-6">
            <form onSubmit={salveaza}
              className="bg-white w-full max-w-3xl h-[100dvh] sm:h-auto sm:max-h-[94dvh] overflow-hidden flex flex-col rounded-none sm:rounded-3xl shadow-2xl animate-slide-up">
              <div className="flex items-center justify-between gap-3 px-5 sm:px-8 py-4 sm:py-5 border-b border-slate-100 bg-white shrink-0">
                <div className="min-w-0">
                  <h3 className="text-lg font-black text-slate-900 tracking-tight">
                    {idEditat ? 'Editeaza documentul de fundamentare' : 'Document de fundamentare nou'}
                  </h3>
                  <p className="text-[12px] font-semibold text-slate-500 mt-0.5 truncate">
                    {idEditat
                      ? [form.number && `nr. ${form.number}`, form.subject].filter(Boolean).join(' · ') || 'Fara numar'
                      : 'Campurile cu * sunt obligatorii. Restul se pot completa si mai tarziu.'}
                  </p>
                </div>
                <button type="button" onClick={cereInchidere} aria-label="Inchide" className="p-3 bg-slate-50 text-slate-500 hover:text-slate-900 rounded-xl transition shrink-0">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar p-4 sm:p-7 space-y-4">

                {/*
                  Cum incepe documentul.

                  Cele trei drumuri stau primele, fiindca fiecare scuteste
                  altceva de tastat — si zona care citea documentul si completa
                  singura statea pana acum la capatul a douazeci de campuri,
                  unde ajungeai abia dupa ce le completasesi de mana.
                */}
                {alegePornirea && (
                  <div className="space-y-2.5">
                    <p className="text-[11px] font-black uppercase tracking-wide text-slate-500 ml-1">Cum incepi?</p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <button type="button" onClick={() => setAlegReferat('porneste')}
                        disabled={referate.length === 0}
                        className="text-left p-4 rounded-2xl border-2 border-indigo-200 bg-indigo-50 hover:border-indigo-400 transition disabled:opacity-50 disabled:cursor-not-allowed group">
                        <FileSignature className="w-6 h-6 text-indigo-600 mb-2" />
                        <p className="text-[14px] font-black text-indigo-950">Din referat</p>
                        <p className="text-[11px] font-semibold text-indigo-800/80 mt-1 leading-snug">
                          {referate.length === 0
                            ? 'Nu e niciun referat in evidenta.'
                            : 'Obiectul, justificarea, firma si suma cu TVA vin din referat.'}
                        </p>
                      </button>

                      <label {...tragere.proprietati}
                        className={`text-left p-4 rounded-2xl border-2 border-dashed transition cursor-pointer ${
                          tragere.peDeasupra ? 'border-blue-500 bg-blue-100' : 'border-blue-200 bg-blue-50 hover:border-blue-400'
                        }`}>
                        {citesc ? <Loader2 className="w-6 h-6 text-blue-600 mb-2 animate-spin" /> : <FileText className="w-6 h-6 text-blue-600 mb-2" />}
                        <p className="text-[14px] font-black text-blue-950">Din documentul tau</p>
                        <p className="text-[11px] font-semibold text-blue-800/80 mt-1 leading-snug">
                          {citesc || (tragere.peDeasupra ? 'Da-i drumul aici'
                            : 'Word sau PDF deja scris. Trage-l aici sau apasa — isi da singur datele.')}
                        </p>
                        <input type="file" accept="application/pdf,image/*,.docx" onChange={ataseaza} className="hidden" />
                      </label>

                      <button type="button" onClick={() => setPornit({ fel: 'mana' })}
                        className="text-left p-4 rounded-2xl border-2 border-slate-200 bg-white hover:border-slate-400 transition">
                        <PenLine className="w-6 h-6 text-slate-600 mb-2" />
                        <p className="text-[14px] font-black text-slate-900">Completez de mana</p>
                        <p className="text-[11px] font-semibold text-slate-500 mt-1 leading-snug">
                          Pornesti de la zero. Compartimentul si codurile se tin minte de data trecuta.
                        </p>
                      </button>
                    </div>
                  </div>
                )}

                {/* De unde s-a completat, ca sa se stie ce trebuie verificat. */}
                {pornit && (pornit.fel === 'referat' || pornit.fel === 'document' || pornit.fel === 'luna') && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 px-4 py-3 rounded-2xl bg-emerald-50 border-2 border-emerald-100">
                    <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 hidden sm:block" />
                    <p className="text-[12px] font-bold text-emerald-900 min-w-0 flex-1">
                      {pornit.fel === 'referat' ? 'Completat din referatul '
                        : pornit.fel === 'document' ? 'Completat din documentul '
                        : 'Completat din luna trecuta, pentru '}
                      <span className="font-black">{pornit.eticheta}</span>
                      <span className="font-semibold text-emerald-800/80"> — verifica sumele si numarul inainte sa salvezi.</span>
                    </p>
                    {pornit.fel !== 'luna' && !idEditat && (
                      <button type="button" onClick={() => setPornit(null)}
                        className="self-start sm:self-auto px-3 py-1.5 bg-white border border-emerald-200 text-emerald-800 rounded-lg text-[10px] font-black uppercase tracking-wide hover:bg-emerald-100 transition shrink-0">
                        Alt inceput
                      </button>
                    )}
                  </div>
                )}

                {/* ── 1. identificare ── */}
                <Sectiune nr={1} titlu="Identificare" icoana={<FileSignature className="w-4 h-4" />}>
                  <Camp eticheta="Tipul documentului" obligatoriu>
                    {/*
                      Butoane, nu lista derulanta: sunt sase, se vad toate
                      deodata, si se alege dintr-o apasare in loc de doua.
                    */}
                    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tipul documentului">
                      {Object.values(FoundationDocType).map(t => (
                        <button key={t} type="button" role="radio" aria-checked={form.type === t}
                          onClick={() => setForm(p => ({
                            ...p, type: t,
                            // Fraza depinde si de tip: contractul subsecvent are alta formula.
                            reference: frazaAtinsa ? p.reference : frazaPropusa({ ...p, type: t }),
                          }))}
                          className={`px-3.5 py-2 rounded-xl border-2 text-[12px] font-bold transition ${
                            form.type === t ? 'bg-slate-900 border-slate-900 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                          }`}>
                          {FOUNDATION_DOC_RO[t]}
                        </button>
                      ))}
                    </div>
                  </Camp>

                  {/* "Numar unic de inregistrare: 17835/31.07.2026, revizuirea 7 / data 03.08.2026" */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <Camp eticheta="Numar unic" obligatoriu>
                      <input required value={form.number} onChange={e => setForm(p => ({ ...p, number: e.target.value }))}
                        placeholder="ex. 17835" aria-label="Numarul unic de inregistrare" className="camp" />
                    </Camp>
                    {/*
                      Data reviziei o urmeaza pe cea a documentului cat timp
                      nimeni n-a schimbat-o: pe amandoua documentele reale sunt
                      aceeasi zi, si o data ramasa in urma trece neobservata.
                    */}
                    <Camp eticheta="Data" obligatoriu>
                      <CampData value={form.date} eticheta="Data documentului" className="camp"
                        onChange={v => setForm(p => ({ ...p, date: v,
                          revisionDate: dataRevizieiAtinsa ? p.revisionDate : v }))} />
                    </Camp>
                    <Camp eticheta="Revizuirea">
                      <input type="number" min="0" step="1" value={form.revision}
                        onChange={e => setForm(p => ({ ...p, revision: parseInt(e.target.value) || 0 }))}
                        aria-label="A cata revizuire" className="camp" />
                    </Camp>
                    <Camp eticheta="Data reviziei">
                      <CampData value={form.revisionDate} eticheta="Data reviziei" className="camp"
                        onChange={v => { setDataRevizieiAtinsa(true); setForm(p => ({ ...p, revisionDate: v })); }} />
                    </Camp>
                  </div>

                  <Camp eticheta="Compartiment de specialitate"
                    ajutor={!idEditat && form.compartment && form.compartment === retinut('compartment') && pornit?.fel !== 'referat'
                      ? 'Tinut minte de la documentul trecut.' : undefined}>
                    <input value={form.compartment} onChange={e => setForm(p => ({ ...p, compartment: e.target.value }))}
                      placeholder="ex. Serviciul Tehnic" className="camp" />
                  </Camp>
                </Sectiune>

                {/* ── 2. obiectul ── */}
                <Sectiune nr={2} titlu="Ce se achizitioneaza si de ce" icoana={<FileText className="w-4 h-4" />}>
                  <Camp eticheta="Obiectul documentului (titlul)" obligatoriu>
                    <input required value={form.subject} onChange={e => setForm(p => ({ ...p, subject: e.target.value }))}
                      placeholder="ex. Reparatie defibrilator Corpuls Elicopter 336" className="camp" />
                  </Camp>

                  <Camp eticheta="Starea de fapt si de drept (punctul 3)">
                    <textarea value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
                      placeholder="Ce defectiuni are, de ce e necesara interventia, pe ce oferta sau contract se sprijina..."
                      className="camp min-h-[110px] resize-y" />
                  </Camp>

                  {/*
                    Punctul 2 nu e mereu titlul. Pe DF 17979 titlul e "Contract
                    subsecvent Papapostolul", iar punctul 2 spune "Servicii de
                    intretinere preventiva si reparatii aparatura medicala...".
                    De cele mai multe ori insa e acelasi, asa ca sta strans.
                  */}
                  {deschise.has('scurta') || form.shortDescription ? (
                    <Camp eticheta="Descrierea pe scurt / motivul revizuirii (punctul 2)" ajutor="Lasat gol, pe document se scrie titlul.">
                      <textarea value={form.shortDescription} onChange={e => setForm(p => ({ ...p, shortDescription: e.target.value }))}
                        placeholder={form.subject ? `Gol, se scrie: ${form.subject}` : 'Gol, se scrie titlul de mai sus'}
                        aria-label="Descrierea pe scurt a obiectului sau motivul revizuirii"
                        className="camp min-h-[64px] resize-y" />
                    </Camp>
                  ) : (
                    <button type="button" onClick={() => comuta('scurta')}
                      className="text-[12px] font-bold text-blue-700 hover:text-blue-900 ml-1">
                      + Punctul 2 (descrierea pe scurt) e altul decat titlul
                    </button>
                  )}
                </Sectiune>

                {/* ── 3. firma si temeiul ── */}
                <Sectiune nr={3} titlu="Firma si oferta sau contractul" icoana={<Building2 className="w-4 h-4" />}>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Camp eticheta="Firma ofertanta / contractanta">
                      <input value={form.supplier}
                        onChange={e => setForm(p => ({ ...p, supplier: e.target.value,
                          reference: frazaAtinsa ? p.reference : frazaPropusa({ ...p, supplier: e.target.value }) }))}
                        placeholder="ex. Deltamed" className="camp" />
                    </Camp>
                    <Camp eticheta="Nr. oferta / contract">
                      <input value={form.referenceNumber}
                        onChange={e => setForm(p => ({ ...p, referenceNumber: e.target.value,
                          reference: frazaAtinsa ? p.reference : frazaPropusa({ ...p, referenceNumber: e.target.value }) }))}
                        placeholder="ex. 17834/31.07.2026" className="camp" />
                    </Camp>
                  </div>

                  {cuAcord ? (
                    <Camp eticheta="Nr. acord-cadru">
                      <input value={form.frameworkContract}
                        onChange={e => setForm(p => ({ ...p, frameworkContract: e.target.value,
                          reference: frazaAtinsa ? p.reference : frazaPropusa({ ...p, frameworkContract: e.target.value }) }))}
                        placeholder="ex. 3467/09.02.2024" className="camp" />
                    </Camp>
                  ) : (
                    <button type="button" onClick={() => comuta('acord')}
                      className="text-[12px] font-bold text-blue-700 hover:text-blue-900 ml-1">
                      + Se sprijina pe un acord-cadru
                    </button>
                  )}

                  {/*
                    Fraza se arata asa cum iese pe hartie. Pana acum era o
                    caseta de text care se rescria singura, si nu se vedea care
                    parte e propusa si care scrisa de om; acum se vede ce va
                    scrie, si se rescrie numai cand cineva vrea altceva.
                  */}
                  {frazaAtinsa || deschise.has('fraza') ? (
                    <Camp eticheta="Fraza din document, despre oferta sau contract">
                      <textarea value={form.reference}
                        onChange={e => { setFrazaAtinsa(true); setForm(p => ({ ...p, reference: e.target.value })); }}
                        placeholder="Scrie fraza asa cum trebuie sa apara pe document."
                        aria-label="Fraza cu oferta sau contractul"
                        className="camp min-h-[72px] resize-y" />
                      <button type="button"
                        onClick={() => { setFrazaAtinsa(false); comuta('fraza'); setForm(p => ({ ...p, reference: frazaPropusa(p) })); }}
                        className="text-[11px] font-bold text-slate-500 hover:text-slate-800 ml-1">
                        Refa fraza din firma si numere
                      </button>
                    </Camp>
                  ) : (
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">Pe document va scrie</p>
                          <p className={`text-[13px] font-semibold mt-1 leading-snug ${frazaAcum ? 'text-slate-800' : 'text-slate-400 italic'}`}>
                            {frazaAcum || 'Se compune singura din firma si numarul de mai sus.'}
                          </p>
                        </div>
                        <button type="button" onClick={() => { comuta('fraza'); setForm(p => ({ ...p, reference: p.reference || frazaPropusa(p) })); }}
                          className="px-3 py-1.5 bg-white border border-slate-200 text-slate-700 rounded-lg text-[10px] font-black uppercase tracking-wide hover:border-slate-400 transition shrink-0">
                          Scrie altfel
                        </button>
                      </div>
                    </div>
                  )}
                </Sectiune>

                {/* ── 4. valoarea ── */}
                {/*
                  Valoarea, exact ca in tabelul din formular: coloana 5 e cat era
                  la revizia precedenta, 6 e influenta, iar 7 = 5 + 6 se
                  calculeaza — nu se tasteaza si nu se poate gresi. Influenta sta
                  prima: e singura suma care se scrie la aproape fiecare document.
                */}
                <Sectiune nr={4} titlu="Valoarea" icoana={<Wallet className="w-4 h-4" />}>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Camp eticheta="Influente +/− (suma de acum)" ajutor="Negativ pentru o diminuare.">
                      <CampBani valoare={form.influence} moneda={form.currency} mare
                        eticheta="Influenta, suma cu care se schimba valoarea"
                        onChange={n => setForm(p => ({ ...p, influence: n }))} />
                    </Camp>
                    {/*
                      Ce contin sumele. Referatul estimeaza fara TVA, fundamentarea
                      angajeaza banii care ies din buget, adica cu TVA. Apasarea
                      socoteste, nu doar bifeaza; a doua apasare face drumul invers.
                    */}
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide ml-1">TVA</label>
                      <button type="button" onClick={puneTva}
                        aria-pressed={!!form.vatRate}
                        className={`w-full flex items-center gap-3 px-4 py-3 rounded-2xl border-2 text-left transition ${
                          form.vatRate
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                        }`}>
                        <span className={`w-5 h-5 rounded-md border-2 shrink-0 flex items-center justify-center ${
                          form.vatRate ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300'
                        }`}>
                          {!!form.vatRate && <CheckCircle className="w-3.5 h-3.5" />}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[13px] font-black">
                            {form.vatRate ? `Include TVA ${form.vatRate}%` : `Fara TVA — apasa ca sa adaugi ${COTA_TVA}%`}
                          </span>
                          <span className="block text-[11px] font-semibold text-slate-500 mt-0.5 truncate">
                            {form.vatRate
                              ? `Fara TVA ar fi ${fmt(faraTva(form.influence || 0, form.vatRate))} ${form.currency}`
                              : `Cu TVA ar fi ${fmt(cuTva(form.influence || 0))} ${form.currency}`}
                          </span>
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                    <Camp eticheta="Valoarea la revizia precedenta" ajutor="Zero la un document nou; la revizii, totalul de data trecuta.">
                      <CampBani valoare={form.previousValue} moneda={form.currency}
                        eticheta="Valoarea la revizia precedenta"
                        onChange={n => setForm(p => ({ ...p, previousValue: n }))} />
                    </Camp>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide ml-1">Valoare actualizata (5 + 6)</label>
                      <div className="px-4 py-3.5 bg-slate-900 text-white rounded-2xl flex items-baseline justify-between gap-3">
                        <span className="text-[19px] font-black tabular-nums">{fmt(actualizata)}</span>
                        <span className="text-[11px] font-black text-white/60">{form.currency}</span>
                      </div>
                    </div>
                  </div>

                  {deschise.has('detaliiValoare') ? (
                    <div className="pt-1 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/*
                          Coloana 1 nu e tipul documentului. Pe DF 17979 scrie
                          "Contract subsecvent", dar pe DF 17835 scrie obiectul.
                          Gol, se ia tipul, fiindca asa e mai des.
                        */}
                        <Camp eticheta="Element de fundamentare (coloana 1)">
                          <input value={form.element} onChange={e => setForm(p => ({ ...p, element: e.target.value }))}
                            placeholder={`Gol, se scrie: ${FOUNDATION_DOC_RO[form.type]}`}
                            aria-label="Elementul de fundamentare din coloana 1" className="camp" />
                        </Camp>
                        <Camp eticheta="Parametrii de fundamentare">
                          <input value={form.parameters} onChange={e => setForm(p => ({ ...p, parameters: e.target.value }))}
                            placeholder="ex. 1x 3.226,67" className="camp" />
                        </Camp>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-[1fr_8rem] gap-3">
                        {/* Randul de bifat de sub tabel. */}
                        <Camp eticheta="Ramane in suma de ___ (randul de sub tabel)">
                          <CampBani valoare={form.remainingAmount} moneda={form.currency}
                            placeholder="Gol, randul ramane cu puncte"
                            eticheta="Suma de pe randul ramane in suma de"
                            onChange={n => setForm(p => ({ ...p, remainingAmount: n }))} />
                        </Camp>
                        <Camp eticheta="Moneda">
                          <select value={form.currency} onChange={e => setForm(p => ({ ...p, currency: e.target.value }))}
                            aria-label="Moneda" className="camp">
                            <option>RON</option><option>EUR</option><option>USD</option>
                          </select>
                        </Camp>
                      </div>
                    </div>
                  ) : (
                    <button type="button" onClick={() => comuta('detaliiValoare')}
                      className="text-[12px] font-bold text-blue-700 hover:text-blue-900 ml-1">
                      + Elementul si parametrii din tabel, suma ramasa, moneda
                    </button>
                  )}
                </Sectiune>

                {/* ── 5. incadrarea bugetara ── */}
                <Sectiune nr={5} titlu="Incadrare bugetara" icoana={<Landmark className="w-4 h-4" />}
                  deschisa={deschise.has('buget')} onComuta={() => comuta('buget')}
                  rezumat={[
                    form.budgetArticle ? `art. ${form.budgetArticle}` : 'fara articol',
                    form.ssiCode && `SSI ${form.ssiCode}`,
                    form.program && `program ${form.program}`,
                  ].filter(Boolean).join(' · ')}>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Camp eticheta="Articol bugetar">
                      <input value={form.budgetArticle} onChange={e => setForm(p => ({ ...p, budgetArticle: e.target.value }))}
                        placeholder="ex. 200109" className="camp" />
                    </Camp>
                    <Camp eticheta="Cod SSI">
                      <input value={form.ssiCode} onChange={e => setForm(p => ({ ...p, ssiCode: e.target.value }))}
                        placeholder="ex. 02F660601200109" className="camp" />
                    </Camp>
                    <Camp eticheta="Program">
                      <input value={form.program} onChange={e => setForm(p => ({ ...p, program: e.target.value }))}
                        placeholder="ex. 0000000000" className="camp" />
                    </Camp>
                  </div>
                  <p className="text-[11px] font-semibold text-slate-400 ml-1">
                    Codul SSI si programul se tin minte de la un document la altul.
                  </p>
                </Sectiune>

                {/* ── 6. legaturile ── */}
                <Sectiune nr={6} titlu="Referatul si aparatele" icoana={<Link2 className="w-4 h-4" />}>
                  {/*
                    Referatul se alege cu cautare, nu dintr-o lista derulanta cu
                    toate referatele spitalului. Si se poate cere completarea din
                    el, nu doar legatura.
                  */}
                  <div className={`flex flex-col sm:flex-row sm:items-center gap-3 p-3.5 rounded-2xl border-2 ${
                    refAles ? 'bg-indigo-50 border-indigo-100' : 'bg-slate-50 border-slate-100'
                  }`}>
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      {refAles ? <Link2 className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" /> : <Unlink className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />}
                      <div className="min-w-0">
                        <p className={`text-[13px] font-black ${refAles ? 'text-indigo-950' : 'text-slate-600'}`}>
                          {refAles ? `Referatul ${refAles.number || 'fara numar'}` : 'Nelegat de niciun referat'}
                        </p>
                        <p className="text-[11px] font-semibold text-slate-500 mt-0.5 truncate">
                          {refAles ? refAles.subject : 'Alocarile lunare pe contract n-au de obicei referat.'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {refAles && (
                        <button type="button" onClick={() => aplicaReferat(refAles)}
                          title="Completeaza campurile goale din referat"
                          className="px-3 py-2 bg-white border border-indigo-200 text-indigo-700 rounded-xl text-[11px] font-bold hover:bg-indigo-100 transition">
                          Completeaza din el
                        </button>
                      )}
                      <button type="button" onClick={() => setAlegReferat('leaga')}
                        className="px-3 py-2 bg-white border border-slate-200 text-slate-700 rounded-xl text-[11px] font-bold hover:border-slate-400 transition">
                        {refAles ? 'Schimba' : 'Alege referatul'}
                      </button>
                    </div>
                  </div>

                  {/*
                    Aparatele la care se refera documentul. Nu toate documentele
                    pornesc de la un referat — alocarile lunare n-au niciunul —
                    si atunci aparatul n-avea cum sa ajunga la hartia lui. Se
                    vad cele alese; lista intreaga se deschide doar la nevoie.
                  */}
                  {devices.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide ml-1 mr-1">
                          Aparate{aparateAlese.length > 0 && <span className="text-blue-600"> · {aparateAlese.length}</span>}
                        </span>
                        {aparateAlese.map(d => (
                          <span key={d.id} className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1 bg-blue-50 border border-blue-100 rounded-lg text-[12px] font-bold text-blue-900 max-w-full">
                            <Box className="w-3 h-3 shrink-0" />
                            <span className="truncate">{d.name}</span>
                            <button type="button" onClick={() => setDispozitive(p => p.filter(x => x !== d.id))}
                              aria-label={`Scoate ${d.name}`} className="p-0.5 rounded hover:bg-blue-100 shrink-0">
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                        <button type="button" onClick={() => comuta('aparate')}
                          className="px-3 py-1 rounded-lg border border-dashed border-slate-300 text-[12px] font-bold text-slate-600 hover:border-blue-400 hover:text-blue-700 transition">
                          {deschise.has('aparate') ? 'Gata' : aparateAlese.length ? '+ Inca un aparat' : '+ Alege aparatele'}
                        </button>
                      </div>
                      {deschise.has('aparate') && (
                        <>
                          <div className="relative">
                            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                            <input value={cautaDispozitiv} onChange={e => setCautaDispozitiv(e.target.value)}
                              placeholder="Cauta dupa nume, serie, numar de inventar sau sectie..."
                              aria-label="Cauta aparate" className="camp" style={{ paddingLeft: '2.75rem' }} autoFocus />
                          </div>
                          <div className="max-h-52 overflow-y-auto custom-scrollbar border-2 border-slate-100 rounded-2xl divide-y divide-slate-50">
                            {dispozitiveFiltrate.length === 0 ? (
                              <p className="px-4 py-3 text-[12px] font-semibold text-slate-500">
                                {cautaDispozitiv ? 'Niciun aparat nu se potriveste.' : 'Nu e niciun aparat in evidenta.'}
                              </p>
                            ) : dispozitiveFiltrate.map(d => {
                              const ales = dispozitive.includes(d.id);
                              return (
                                <button key={d.id} type="button"
                                  onClick={() => setDispozitive(p => ales ? p.filter(x => x !== d.id) : [...p, d.id])}
                                  className={`w-full flex items-center gap-3 px-4 py-3 text-left transition ${ales ? 'bg-blue-50' : 'hover:bg-slate-50'}`}>
                                  <CheckCircle className={`w-4 h-4 shrink-0 ${ales ? 'text-blue-600' : 'text-slate-200'}`} />
                                  <span className="flex-1 min-w-0 truncate text-[13px] font-bold text-slate-800">{d.name}</span>
                                  <span className="text-[11px] font-mono font-bold text-slate-500 shrink-0">
                                    {d.inventoryNumber || d.serialNumber}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </Sectiune>

                {/*
                  Contractele cer cate un document pe luna. Bifat aici, tab-ul
                  stie sa spuna cand a venit luna urmatoare si sa il faca din
                  cel de acum, in loc sa fie tastat de la zero de doisprezece
                  ori pe an.
                */}
                <div className={`p-4 sm:p-5 rounded-2xl border-2 transition ${form.recurring ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-100'}`}>
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input type="checkbox" checked={form.recurring}
                      onChange={e => setForm(p => ({ ...p, recurring: e.target.checked }))}
                      className="mt-0.5 w-5 h-5 accent-amber-600 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[13px] font-black text-slate-900">Se face lunar, pe contract</p>
                      <p className="text-[11px] font-semibold text-slate-500 mt-0.5 leading-relaxed">
                        Aplicatia va cere documentul lunii urmatoare si il va completa din acesta —
                        revizuirea creste, valoarea precedenta devine totalul de acum, iar numele lunii
                        se schimba peste tot unde apare.
                      </p>
                    </div>
                  </label>
                  {form.recurring && (
                    <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <Camp eticheta="Luna acoperita">
                        <input type="month" value={form.periodMonth}
                          onChange={e => setForm(p => ({ ...p, periodMonth: e.target.value }))}
                          aria-label="Luna pe care o acopera documentul" className="camp bg-white" />
                      </Camp>
                      {/* Plafonul din care trag alocarile lunare. */}
                      <Camp eticheta="Valoarea acordului-cadru">
                        <CampBani valoare={form.frameworkTotal} moneda={form.currency} alb
                          placeholder="Gol, nu se urmareste"
                          eticheta="Valoarea totala a acordului-cadru"
                          onChange={n => setForm(p => ({ ...p, frameworkTotal: n }))} />
                      </Camp>
                      <div className="space-y-1.5">
                        <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide ml-1">Seria</label>
                        <div className="px-4 py-3.5 bg-white border-2 border-slate-100 rounded-2xl text-[13px] font-bold text-slate-600 truncate">
                          {form.seriesId
                            ? `Luna ${docs.filter(d => (d.seriesId || d.id) === form.seriesId).length + (idEditat ? 0 : 1)} a acestui contract`
                            : 'Prima luna a unei serii noi'}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <Camp eticheta="Observatii (nu apar pe document)">
                  <textarea value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))}
                    placeholder="ex. a treia oferta din studiul de piata"
                    className="camp min-h-[64px] resize-y" />
                </Camp>

                {/* Documentul atasat. La inceput statea in alegerea drumului; dupa, sta aici. */}
                {!alegePornirea && zonaDocument}
              </div>

              {/*
                Subsolul spune suma, nu doar butoanele: e lucrul care se verifica
                ultimul inainte de salvare, si pana acum trebuia derulat inapoi
                pana la tabel ca sa fie vazut.
              */}
              <div className="px-4 sm:px-7 py-3.5 sm:py-4 border-t border-slate-100 bg-white shrink-0 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex sm:flex-col items-baseline sm:items-start justify-between sm:justify-center gap-x-2 sm:mr-auto min-w-0">
                  <span className="text-[10px] font-black uppercase tracking-wide text-slate-500">
                    Valoare actualizata{!!form.vatRate && <span className="text-emerald-700"> · cu TVA</span>}
                  </span>
                  <span className="text-[16px] font-black text-slate-900 tabular-nums whitespace-nowrap">
                    {fmt(actualizata)} <span className="text-[11px] text-slate-500">{form.currency}</span>
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:flex gap-2">
                  <button type="button" onClick={cereInchidere}
                    className="px-5 py-3.5 text-slate-600 font-bold text-[13px] hover:bg-slate-50 rounded-2xl transition sm:order-1">
                    Anuleaza
                  </button>
                  <button type="submit" data-word="da" disabled={seSalveaza}
                    title="Salveaza si scoate documentul in Word, gata de tiparit"
                    className="px-5 py-3.5 bg-white border-2 border-blue-200 text-blue-700 rounded-2xl font-bold text-[13px] hover:bg-blue-50 transition flex items-center justify-center gap-2 disabled:opacity-60 whitespace-nowrap sm:order-2">
                    <FileDown className="w-4 h-4" /> <span className="sm:hidden">+ Word</span><span className="hidden sm:inline">Salveaza si Word</span>
                  </button>
                  <button type="submit" disabled={seSalveaza}
                    className="col-span-2 sm:col-span-1 px-7 py-3.5 bg-blue-600 text-white rounded-2xl font-bold text-[13px] shadow-xl shadow-blue-600/20 hover:bg-blue-700 transition active:scale-95 flex items-center justify-center gap-2 disabled:opacity-60 whitespace-nowrap sm:order-3">
                    {seSalveaza && <Loader2 className="w-4 h-4 animate-spin" />}
                    {idEditat ? 'Salveaza modificarile' : 'Inregistreaza documentul'}
                  </button>
                </div>
              </div>
            </form>
          </div>

          {alegReferat && (
            <AlegeReferat
              referate={referate}
              valoare={form.referatId}
              titlu={alegReferat === 'porneste' ? 'Din ce referat pornesti?' : 'Leaga de un referat'}
              numeDocument={alegReferat === 'porneste'
                ? 'Obiectul, justificarea, firma si suma se completeaza din el.'
                : [form.number, form.subject].filter(Boolean).join(' · ')}
              faraDezlegare={alegReferat === 'porneste'}
              onAlege={id => {
                const r = referateDupaId.get(id);
                if (alegReferat === 'porneste' && r) {
                  aplicaReferat(r, false);
                  setPornit({ fel: 'referat', eticheta: [r.number, r.subject].filter(Boolean).join(' · ') });
                } else {
                  setForm(p => ({ ...p, referatId: id }));
                }
                setAlegReferat(null);
              }}
              onInchide={() => setAlegReferat(null)}
            />
          )}

          <ConfirmDialog
            open={intrebInchidere}
            tone="neutral"
            title="Renunti la ce ai scris?"
            body="Documentul nu a fost salvat. Daca inchizi acum, ce ai completat se pierde."
            confirmLabel="Renunta la document"
            cancelLabel="Inapoi la formular"
            onCancel={() => setIntrebInchidere(false)}
            onConfirm={() => { setIntrebInchidere(false); setEditez(false); }}
          />
        </Portal>
        );
      })()}

      <ConfirmDialog
        open={!!deSters}
        title="Stergi documentul?"
        icon={<Trash2 className="w-8 h-8 sm:w-10 sm:h-10" />}
        body={<>
          <span className="font-black text-slate-900">
            {deSters ? FOUNDATION_DOC_RO[normaliseFoundationType(deSters.type)] : ''}{deSters?.number ? ` ${deSters.number}` : ''}
          </span>{' '}
          se sterge definitiv, impreuna cu fisierul atasat.
        </>}
        confirmLabel="Sterge documentul"
        onCancel={() => setDeSters(null)}
        onConfirm={() => { if (deSters) onDelete(deSters.id); setDeSters(null); }}
      />

      {leg && (
        <AlegeReferat
          referate={referate}
          valoare={leg.referatId}
          numeDocument={[leg.number, leg.subject].filter(Boolean).join(' · ')}
          onAlege={id => {
            // Se salveaza pe loc: fereastra asta e chiar fapta, nu un pas catre ea.
            onUpsert({ ...leg, referatId: id || undefined, updated_at: new Date().toISOString() });
            notify(id
              ? `Documentul a fost legat de referatul ${referateDupaId.get(id)?.number || id}.`
              : 'Documentul nu mai e legat de niciun referat.', 'success');
            setLeg(null);
          }}
          onInchide={() => setLeg(null)}
        />
      )}

      {vad && (
        <React.Suspense fallback={null}>
          <FileViewer file={vad} onDownload={descarcaFisierul} onClose={() => setVad(null)} />
        </React.Suspense>
      )}

      <style>{`.camp{width:100%;padding:0.85rem 1.1rem;background:#f8fafc;border:2px solid #e2e8f0;border-radius:1rem;font-size:0.9rem;font-weight:600;outline:none}.camp:focus{border-color:#3b82f6}`}</style>
    </div>
  );
};

const Camp = ({ eticheta, obligatoriu, ajutor, children }: {
  eticheta: string; obligatoriu?: boolean; ajutor?: string; children: React.ReactNode;
}) => (
  <div className="space-y-1.5">
    <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide ml-1">
      {eticheta}{obligatoriu && <span className="text-red-500 ml-0.5">*</span>}
    </label>
    {children}
    {ajutor && <p className="text-[11px] font-semibold text-slate-400 ml-1 leading-snug">{ajutor}</p>}
  </div>
);

const CampBani: React.FC<{
  valoare: number;
  onChange: (n: number) => void;
  moneda?: string;
  placeholder?: string;
  eticheta: string;
  mare?: boolean;
  alb?: boolean;
}> = ({ valoare, onChange, moneda = 'RON', placeholder = '0,00', eticheta, mare, alb }) => {
  /* Cat timp se scrie, textul e al omului; la iesire se aseaza frumos. */
  const [text, setText] = useState(valoare ? fmt(valoare) : '');
  const [scriu, setScriu] = useState(false);
  useEffect(() => { if (!scriu) setText(valoare ? fmt(valoare) : ''); }, [valoare, scriu]);

  return (
    <div className="relative">
      <input
        inputMode="decimal"
        value={text}
        aria-label={eticheta}
        placeholder={placeholder}
        onFocus={() => setScriu(true)}
        onChange={e => { setText(e.target.value); onChange(citesteBani(e.target.value)); }}
        onBlur={() => { setScriu(false); setText(valoare ? fmt(valoare) : ''); }}
        className={`camp tabular-nums ${alb ? 'bg-white' : ''} ${mare ? '!text-[17px] !font-black' : ''}`}
        style={{ paddingRight: '3.5rem' }}
      />
      <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[11px] font-black text-slate-400 pointer-events-none">
        {moneda}
      </span>
    </div>
  );
};

/**
 * O parte a formularului, cu numar si titlu.
 *
 * Cele care se completeaza de fiecare data stau deschise. Cele care se tin
 * minte de la un document la altul — codul SSI, programul — sau care se
 * folosesc rar se strang intr-un rand care spune ce scrie in ele: se vede ca
 * sunt completate, fara sa ocupe cat cele care chiar cer atentie.
 */
const Sectiune: React.FC<{
  nr: number;
  titlu: string;
  icoana: React.ReactNode;
  /** Ce scrie in ea, cand e stransa. */
  rezumat?: React.ReactNode;
  /** Fara asta, sectiunea sta mereu deschisa. */
  deschisa?: boolean;
  onComuta?: () => void;
  children: React.ReactNode;
}> = ({ nr, titlu, icoana, rezumat, deschisa = true, onComuta, children }) => (
  <section className="border-2 border-slate-100 rounded-2xl overflow-hidden">
    <button type="button" onClick={onComuta} disabled={!onComuta}
      aria-expanded={onComuta ? deschisa : undefined}
      className={`w-full flex items-center gap-3 px-4 sm:px-5 py-3.5 text-left bg-slate-50/70 ${
        onComuta ? 'hover:bg-slate-100/70 cursor-pointer' : 'cursor-default'
      } ${deschisa ? 'border-b-2 border-slate-100' : ''}`}>
      <span className="w-7 h-7 rounded-lg bg-white border border-slate-200 text-slate-600 flex items-center justify-center shrink-0">
        {icoana}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-black text-slate-900">
          <span className="text-slate-400 mr-1.5">{nr}.</span>{titlu}
        </span>
        {!deschisa && rezumat && (
          <span className="block text-[11px] font-semibold text-slate-500 mt-0.5 truncate">{rezumat}</span>
        )}
      </span>
      {onComuta && (
        <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wide text-slate-500 shrink-0">
          {deschisa ? 'Strange' : 'Schimba'}
          <ChevronDown className={`w-4 h-4 transition-transform ${deschisa ? 'rotate-180' : ''}`} />
        </span>
      )}
    </button>
    {deschisa && <div className="p-4 sm:p-5 space-y-4">{children}</div>}
  </section>
);

export default React.memo(FoundationDocManager);
