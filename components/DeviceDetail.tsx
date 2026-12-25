import { checks } from '../services/compliance';

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { MedicalDevice, DeviceStatus, TaskPriority, TaskStatus, MedicalTask, HOSPITAL_DEPARTMENTS, DEVICE_CATEGORIES, DeviceFile, DeviceComponent, Referat, FoundationDoc, REFERAT_STATUS_RO, FOUNDATION_DOC_RO, normaliseFoundationType, getUniqueDepartments, calculateNextMaintenanceDate, MaintenanceRecord, MaintenanceType, Invoice, Contract, AuditEntry, DEVICE_STATUS_RO, TASK_STATUS_RO, MAINTENANCE_TYPE_RO } from '../types';
import { valabilitatePropusa, areDovadaVerificarii, ziuaCererii, LUNI_INAINTE_DE_CERERE } from '../services/termene';
import { valabilitatea, hartiaInVigoare, zi } from '../services/valabilitate';
import CampData from './CampData';
import { dosarulAparatului, stadiulReferatului, baniiAparatului, BaniiAparatului, DosarulAparatului, contracteleAparatului } from '../services/dosarAparat';
import { AlegeHartiile } from './LegaturaReferat';
import Portal from './Portal';
import useEscape from './useEscape';
import { ElementeEditor, ElementeLista } from './ElementeComponente';
import { saveFileAs } from '../services/fileService';
import { fisaAparatuluiDocx, numeleFisei } from '../services/fisaAparat';
import { antetInstitutiei } from '../services/antet';
import { notify } from '../services/notices';
import { buildPath, uploadDataUrl, uploadFile, removeFile, resolveSource } from '../services/fileStorage';
import { undeMaiEste, maiEFolosit, leagaFisierul } from '../services/fisierePartajate';
import { getAppBaseUrl, getDeviceUrl } from '../services/appUrl';
import { LogoTile } from './Logo';
import DepartmentPicker from './DepartmentPicker';
import ConfirmDialog from './ConfirmDialog';
import MutaAparatul from './MutaAparatul';
import { mutaAparatul, istoriculLocurilor } from '../services/mutari';
import Poza, { pozaAparatului, SursaPozei } from './Poza';
import { ConsumabileEditor, ConsumabileLista } from './Consumabile';
import { micsoreaza, punePoza, stergePoza } from '../services/poze';
import {
  Activity, Box, QrCode, Trash2, X, Edit2, Plus, BookOpen,
  Info, CheckSquare, Loader2, Check, ChevronDown, Clock,
  ShieldAlert, Cpu, Wrench, Gavel, CheckCircle2, Fingerprint, Save, ArrowLeft, Camera, RotateCcw, FileText, Upload, DownloadCloud, Eye, Building2, Tag, Layers, Download, Calendar, Printer, Wallet, ShieldCheck, Receipt, FileSignature, FolderOpen, Link2, ArrowRightLeft
} from 'lucide-react';
const LazyQRCode = React.lazy(() => import('qrcode.react').then(m => ({ default: m.QRCodeCanvas })));
const CameraDocCapture = React.lazy(() => import('./CameraDocCapture'));
const FileViewer = React.lazy(() => import('./FileViewer'));

interface DeviceDetailProps {
  device: MedicalDevice;
  tasks: MedicalTask[];
  allDevices?: MedicalDevice[]; // To get fleet-wide depts
  onUpdate: (updatedDevice: MedicalDevice | MedicalDevice[]) => void;
  onDelete: (id: string) => void;
  onBack: () => void;
  onAddTask: (task: MedicalTask) => void;
  isStandalone?: boolean;
  invoices?: Invoice[];
  auditEntries?: AuditEntry[];
  /** Referatele si documentele intregii evidente — din ele se scoate dosarul
   *  aparatului, in tabul de istoric. */
  referate?: Referat[];
  foundationDocs?: FoundationDoc[];
  /** Salveaza un referat sau un document — pentru legarea lor de aparat. */
  onUpsertReferat?: (r: Referat) => void;
  onUpsertFoundationDoc?: (d: FoundationDoc) => void;
  onUpsertInvoice?: (f: Invoice) => void;
  /** Registrul de contracte: un contract poate acoperi aparatul si de acolo. */
  contracte?: Contract[];
  canDelete?: boolean;
}

/**
 * Buletinul incarcat muta si termenul aparatului.
 *
 * Data asta era ceruta in doua locuri: o data pe fisa, la "Termene si
 * conformitate", si o data — acum — pe hartia din care vine. Scrise de mana in
 * amandoua, se despart: pe Panou apare un termen, in dosar altul, si cel de pe
 * Panou e cel dupa care suna cineva. Asa ca buletinul o duce cu el.
 *
 * Numai buletinele. Un contract sau un aviz au si ele termen, dar n-au ce cauta
 * in randul metrologiei.
 */
const dinBuletin = (f: { type: DeviceFile['type']; validUntil?: string }) =>
  f.type === 'metrologie' && f.validUntil
    ? { metrologyRequired: true, metrologyExpiry: f.validUntil }
    : {};

const DeviceDetail: React.FC<DeviceDetailProps> = ({ device, tasks, allDevices = [], onUpdate, onDelete, onBack, onAddTask, isStandalone = false, invoices = [], auditEntries = [], referate = [], foundationDocs = [], onUpsertReferat, onUpsertFoundationDoc, onUpsertInvoice, contracte = [], canDelete = true }) => {
  const [fileSearch, setFileSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'overview' | 'maintenance' | 'docs' | 'tasks' | 'qr' | 'audit'>('overview');
  const [tagInput, setTagInput] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [isPurging, setIsPurging] = useState(false);
  const [showPurgeConfirm, setShowPurgeConfirm] = useState(false);
  const [pendingFileDelete, setPendingFileDelete] = useState<DeviceFile | null>(null);
  const [isRemovingFile, setIsRemovingFile] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);
  const [scrieFisa, setScrieFisa] = useState(false);
  /*
   * Schimbarea pozei aparatului, tinuta separat de restul formularului.
   *
   * null inseamna "nu s-a umblat la poza", sirul gol inseamna "s-a scos", iar
   * un data: inseamna "asta e poza noua, inca neurcata". Fara cele trei stari
   * nu se poate deosebi o fisa salvata fara sa fie atinsa poza de una la care
   * poza a fost stearsa anume — si una din doua ar sterge poze din greseala.
   */
  const [pozaSchimbata, setPozaSchimbata] = useState<string | null>(null);
  const [lucrezLaPoza, setLucrezLaPoza] = useState(false);
  const pozaInput = useRef<HTMLInputElement>(null);

  const [aratMutarea, setAratMutarea] = useState(false);
  const [muta, setMuta] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadType, setUploadType] = useState<DeviceFile['type']>('report');
  /*
   * Termenul hartiei care urmeaza sa fie incarcata. Se scrie inainte, langa
   * tipul documentului, fiindca atunci il are omul sub ochi: se uita pe buletin
   * si il scrie. Cerut dupa incarcare, s-ar amana si nu s-ar mai scrie.
   */
  const [uploadValid, setUploadValid] = useState('');
  const [showDocCapture, setShowDocCapture] = useState(false);
  const [viewingFile, setViewingFile] = useState<DeviceFile | null>(null);
  /** Fisierul pentru care se aleg celelalte aparate, si alegerea de acum. */
  const [deLegat, setDeLegat] = useState<DeviceFile | null>(null);
  const [aleseIds, setAleseIds] = useState<string[]>([]);
  const [cautaAparat, setCautaAparat] = useState('');
  const [seLeaga, setSeLeaga] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const [editForm, setEditForm] = useState({
    name: device.name,
    category: device.category,
    manufacturer: device.manufacturer,
    model: device.model,
    serialNumber: device.serialNumber,
    inventoryNumber: device.inventoryNumber || '',
    smisCode: device.smisCode || '',
    department: device.department,
    status: device.status,
    serviceTender: !!device.serviceTender,
    isCNCAN: !!device.isCNCAN,
    cncanExpiry: device.cncanExpiry || '',
    warrantyExpiration: device.warrantyExpiration || '',
    commissioningDate: device.commissioningDate || '',
    metrologyRequired: !!device.metrologyRequired,
    metrologyCertificate: device.metrologyCertificate || '',
    metrologyDate: device.metrologyDate || '',
    metrologyExpiry: device.metrologyExpiry || '',
    metrologyLab: device.metrologyLab || '',
    notes: device.notes || '',
    image: device.image || '',
    files: device.files || [],
    purchaseDate: device.purchaseDate,
    nextMaintenanceDate: device.nextMaintenanceDate,
    components: device.components || [],
    consumables: device.consumables || [],
    tags: device.tags || []
  });

  // Sync editForm with device prop when it changes (e.g. from background sync)
  // but only if not currently editing to avoid overwriting user's unsaved changes
  useEffect(() => {
    if (!isEditing) {
      setEditForm({
        name: device.name,
        category: device.category,
        manufacturer: device.manufacturer,
        model: device.model,
        serialNumber: device.serialNumber,
    inventoryNumber: device.inventoryNumber || '',
        smisCode: device.smisCode || '',
        department: device.department,
        status: device.status,
        serviceTender: !!device.serviceTender,
        isCNCAN: !!device.isCNCAN,
        cncanExpiry: device.cncanExpiry || '',
        warrantyExpiration: device.warrantyExpiration || '',
        commissioningDate: device.commissioningDate || '',
        metrologyRequired: !!device.metrologyRequired,
        metrologyCertificate: device.metrologyCertificate || '',
        metrologyDate: device.metrologyDate || '',
        metrologyExpiry: device.metrologyExpiry || '',
        metrologyLab: device.metrologyLab || '',
        notes: device.notes || '',
        image: device.image || '',
        files: device.files || [],
        purchaseDate: device.purchaseDate,
        nextMaintenanceDate: device.nextMaintenanceDate,
        components: device.components || [],
        consumables: device.consumables || [],
        tags: device.tags || []
      });
    }
  }, [device, isEditing]);

  /** Fereastra de ales hartiile aparatului. */
  const [legHartii, setLegHartii] = useState(false);

  /** Ce s-a schimbat la aparatul asta, cel mai nou primul. */
  const modificari = useMemo(
    () => auditEntries.filter(e => e.entity === 'device' && e.entityId === device.id),
    [auditEntries, device.id]);

  /** Hartia aparatului: referatele care il numesc si documentele care le sustin. */
  const dosar = useMemo(
    () => dosarulAparatului(device.id, referate, foundationDocs, invoices),
    [device.id, referate, foundationDocs, invoices]);

  /** Cat spun hartiile ca a costat aparatul. */
  const bani = useMemo(
    () => baniiAparatului(device.id, dosar, referate),
    [device.id, dosar, referate]);

  /*
   * Documentele legate de-a dreptul de aparat, nu prin vreun referat al lui.
   *
   * Dosarul le arata pe celelalte grupate sub referatul pe care il sustin —
   * ceea ce inseamna ca unul legat de-a dreptul nu avea sub ce sa apara si
   * ramanea nevazut, desi era in dosar.
   */
  const deADreptul = useMemo(() => {
    const ale = new Set(dosar.referate.map(r => r.id));
    return dosar.fundamentari.filter(d => !d.referatId || !ale.has(d.referatId));
  }, [dosar]);

  const allAvailableDepartments = useMemo(() => {
    return getUniqueDepartments(allDevices);
  }, [allDevices]);

  /* Sirul locurilor prin care a trecut aparatul, cel mai nou primul. */
  const istoricLocuri = useMemo(() => istoriculLocurilor(device), [device]);

  const deviceCountByDepartment = useMemo(() => {
    const counts: Record<string, number> = {};
    (allDevices || []).forEach(d => {
      const key = (d.department || '').trim();
      if (key) counts[key] = (counts[key] || 0) + 1;
    });
    return counts;
  }, [allDevices]);

  const handleFinalPurge = useCallback(async () => {
    setIsPurging(true);
    try {
      await onDelete(device.id);
    } catch (err) {
      console.error("Purge failure", err);
      setIsPurging(false);
      setShowPurgeConfirm(false);
    }
  }, [device.id, onDelete]);

  const handleSaveEdit = useCallback(async () => {
    /*
     * Schimbarea sectiei din editarea fisei e tot o mutare, si lasa acelasi
     * rand in istoric ca butonul de mutare. Altfel ar fi doua feluri de a muta
     * un aparat, din care numai unul s-ar vedea in registrul de evidenta.
     */
    const mutat = mutaAparatul(device, editForm.department, undefined, 'Schimbata din editarea fisei');
    const updatedDevice = {
      ...device, ...editForm,
      department: editForm.department.trim(),
      locationHistory: mutat.locationHistory,
    };
    if (updatedDevice.purchaseDate !== device.purchaseDate || updatedDevice.category !== device.category) {
      updatedDevice.nextMaintenanceDate = calculateNextMaintenanceDate(updatedDevice.purchaseDate, updatedDevice.category);
    }

    /*
     * Pozele se urca abia acum, la salvare, nu cand sunt alese.
     *
     * Urcate la alegere, fiecare poza incercata si apoi inlocuita ar ramane
     * pentru totdeauna in stocare, iar o editare anulata ar lasa in urma tot
     * ce s-a fotografiat in ea. Asa, in stocare ajunge numai ce s-a salvat.
     */
    if (pozaSchimbata !== null) {
      await stergePoza({ photoPath: device.imagePath });
      if (!pozaSchimbata) {
        updatedDevice.image = '';
        updatedDevice.imagePath = '';
      } else {
        const pusa = await punePoza('aparate', device.id, device.id, pozaSchimbata);
        updatedDevice.imagePath = pusa.photoPath || '';
        /* Fara semnal, poza ramane in rand: un rand gras e mult mai bun decat
           o poza pierduta si decat un om care crede ca a salvat ceva. */
        updatedDevice.image = pusa.photoUrl || '';
      }
    }

    /* Consumabilele scoase in editarea asta isi iau pozele cu ele. */
    const raman = new Set((editForm.consumables || []).map(c => c.id));
    for (const vechi of device.consumables || []) {
      if (!raman.has(vechi.id)) await stergePoza({ photoPath: vechi.photoPath });
    }

    updatedDevice.consumables = [];
    for (const c of editForm.consumables || []) {
      if (c.photoUrl?.startsWith('data:')) {
        await stergePoza({ photoPath: c.photoPath });
        const pusa = await punePoza('consumabile', device.id, c.id, c.photoUrl);
        updatedDevice.consumables.push({
          ...c, photoPath: pusa.photoPath || '', photoUrl: pusa.photoUrl || '',
        });
      } else if (!c.photoPath && !c.photoUrl) {
        /* Poza scoasa din editor: se scoate si din stocare. */
        const vechi = (device.consumables || []).find(x => x.id === c.id);
        if (vechi?.photoPath) await stergePoza({ photoPath: vechi.photoPath });
        updatedDevice.consumables.push(c);
      } else {
        updatedDevice.consumables.push(c);
      }
    }

    await onUpdate(updatedDevice);
    setPozaSchimbata(null);
    setIsEditing(false);
  }, [device, editForm, onUpdate, pozaSchimbata]);

  /** Poza aleasa acum: se micsoreaza pe loc, se urca abia la salvare. */
  const alegePoza = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setLucrezLaPoza(true);
    try {
      setPozaSchimbata(await micsoreaza(f));
    } catch (err: any) {
      notify(err?.message || 'Poza nu a putut fi prelucrata.', 'error');
    } finally {
      setLucrezLaPoza(false);
    }
  }, []);

  /** Ce poza se arata acum: cea schimbata in editare, altfel cea salvata. */
  const sursaPozei: SursaPozei = pozaSchimbata === null
    ? pozaAparatului(device)
    : pozaSchimbata ? { url: pozaSchimbata } : {};
  const arePoza = !!(sursaPozei.path || sursaPozei.url);

  /**
   * Deschide alegerea aparatelor pentru un document.
   *
   * Un fisier care sta doar in randul aparatului (fara cale in stocare) se urca
   * intai o data — altfel legarea l-ar copia in fiecare rand, adica exact
   * risipa pe care o evitam.
   */
  const deschideLegarea = useCallback(async (fisier: DeviceFile) => {
    let f = fisier;
    if (!f.path && f.url?.startsWith('data:')) {
      setSeLeaga(true);
      const urcat = await uploadDataUrl(buildPath('devices', device.id, f.id, f.name), f.url);
      setSeLeaga(false);
      if (!urcat.path) {
        setUploadError('Documentul trebuie urcat in cloud inainte de a fi pus si pe alte aparate. Incearca din nou cand ai semnal.');
        return;
      }
      f = { ...f, path: urcat.path, url: undefined };
      const files = (editForm.files || []).map(x => x.id === f.id ? f : x);
      setEditForm(prev => ({ ...prev, files }));
      await onUpdate({ ...device, ...editForm, files });
    }
    setDeLegat(f);
    setAleseIds(undeMaiEste(f, allDevices, device.id).map(d => d.id));
    setCautaAparat('');
  }, [device, editForm, onUpdate, allDevices]);

  const salveazaLegarea = useCallback(async () => {
    if (!deLegat) return;
    setSeLeaga(true);
    const schimbate = leagaFisierul(deLegat, allDevices, device.id, aleseIds);
    if (schimbate.length) await onUpdate(schimbate);
    setSeLeaga(false);
    setDeLegat(null);
    setSaveNotice(schimbate.length
      ? `Documentul se vede acum pe ${aleseIds.length + 1} aparate`
      : 'Nimic de schimbat');
    setTimeout(() => setSaveNotice(null), 4000);
  }, [deLegat, allDevices, device.id, aleseIds, onUpdate]);

  const handleEditChange = useCallback((e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value, type } = e.target as any;
    const val = type === 'checkbox' ? (e.target as HTMLInputElement).checked : value;
    setEditForm(prev => ({ ...prev, [name]: val }));
  }, []);

  // Save a camera-scanned multi-page PDF into this device's files
  const handleScannedDoc = useCallback(async (pdfDataUrl: string, pageCount: number) => {
    const id = `FILE-${Date.now()}`;
    const name = `Scan_${device.serialNumber || device.id}_${new Date().toISOString().split('T')[0]}${pageCount > 1 ? `_${pageCount}pag` : ''}.pdf`;

    setIsUploading(true);
    const { path, error } = await uploadDataUrl(buildPath('devices', device.id, id, name), pdfDataUrl);
    setIsUploading(false);

    // Falling back to the inline copy keeps a scan that would otherwise be lost
    // when the phone drops signal mid-upload. Settings can move it later.
    if (error) setUploadError(`Documentul a ramas doar pe telefon: ${error}`);

    const newFile: DeviceFile = {
      id,
      name,
      type: uploadType,
      ...(path ? { path } : { url: pdfDataUrl }),
      // Marimea se retinea doar la incarcarea din fisier, nu si la scanare —
      // adica tocmai la documentele mari. Fara ea, socoteala spatiului le sare.
      size: Math.round((pdfDataUrl.length - (pdfDataUrl.indexOf(',') + 1)) * 0.75),
      dateAdded: new Date().toISOString().split('T')[0],
      ...(uploadValid ? { validUntil: uploadValid } : {}),
    };
    const updatedFiles = [...(editForm.files || []), newFile];
    const dinEl = dinBuletin(newFile);
    setEditForm(prev => ({ ...prev, files: updatedFiles, ...dinEl }));
    await onUpdate({ ...device, ...editForm, files: updatedFiles, ...dinEl });
    setLastSyncTime(new Date().toLocaleTimeString());
    setUploadValid('');
  }, [device, editForm, onUpdate, uploadType, uploadValid]);

  const handleFileUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadError(null);

    // The old 5MB cap existed because the file was base64-encoded into the
    // device row. It now goes to Storage, so only Storage's own limit applies.
    if (file.size > 50 * 1024 * 1024) {
      setUploadError("Fisier prea mare (max 50MB)");
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setIsUploading(true);
    try {
      const id = `FILE-${Date.now()}`;
      const { path, error } = await uploadFile(buildPath('devices', device.id, id, file.name), file);
      if (error) {
        setUploadError(`Incarcarea in cloud a esuat: ${error}`);
        return;
      }

      const newFile: DeviceFile = {
        id,
        name: file.name,
        type: uploadType,
        path,
        size: file.size,
        dateAdded: new Date().toISOString().split('T')[0],
        ...(uploadValid ? { validUntil: uploadValid } : {}),
      };

      const updatedFiles = [...(editForm.files || []), newFile];
      const dinEl = dinBuletin(newFile);
      setEditForm(prev => ({ ...prev, files: updatedFiles, ...dinEl }));
      await onUpdate({ ...device, ...editForm, files: updatedFiles, ...dinEl });
      setLastSyncTime(new Date().toLocaleTimeString());
      setUploadValid('');
    } catch (err) {
      console.error("File upload failed", err);
      setUploadError("Incarcarea a esuat");
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }, [device, editForm, onUpdate, uploadType, uploadValid]);

  // Removing a document deletes it from cloud storage too — there is no copy
  // left to restore from, so this one has to be asked before, not regretted
  // after. A scanned service report is often the only record of the visit.
  const handleRemoveFile = useCallback(async (fileId: string) => {
    const target = editForm.files.find(f => f.id === fileId);
    setIsRemovingFile(true);
    try {
      // Acelasi raport poate fi legat de mai multe aparate. Sters din stocare
      // cat timp altcineva il mai arata, celelalte ar ramane cu o trimitere
      // spre un fisier care nu mai exista — si s-ar afla abia la deschidere.
      if (target?.path && !maiEFolosit(target, allDevices, device.id, fileId)) {
        await removeFile(target.path);
      }
      const updatedFiles = editForm.files.filter(f => f.id !== fileId);
      setEditForm(prev => ({ ...prev, files: updatedFiles }));
      // Always save changes immediately
      await onUpdate({ ...device, ...editForm, files: updatedFiles });
    } finally {
      setIsRemovingFile(false);
      setPendingFileDelete(null);
    }
  }, [device, editForm, onUpdate]);

  /**
   * Termenul pus pe o hartie deja incarcata.
   *
   * Fara asta, buletinele urcate pana acum n-ar fi avut cum sa capete termen
   * decat urcate inca o data — iar tocmai ele sunt cele care expira primele.
   * Gol il si scoate, pentru documentul pus din greseala pe termen.
   */
  const puneValabilitatea = useCallback(async (fileId: string, pana: string) => {
    const updatedFiles = editForm.files.map(f =>
      f.id === fileId ? { ...f, validUntil: pana || undefined } : f);
    const dinEl = dinBuletin(updatedFiles.find(f => f.id === fileId)!);
    setEditForm(prev => ({ ...prev, files: updatedFiles, ...dinEl }));
    await onUpdate({ ...device, ...editForm, files: updatedFiles, ...dinEl });
    setLastSyncTime(new Date().toLocaleTimeString());
  }, [device, editForm, onUpdate]);

  /**
   * Muta o hartie dintr-o gramada in alta.
   *
   * Felul documentului se alegea o singura data, la incarcare, si ramanea asa
   * pentru totdeauna. Dar el se afla de multe ori dupa aceea: buletinele de
   * verificare au stat la rapoarte de service pana cand au capatat gramada lor,
   * iar un document urcat in graba nimereste oricum unde nu trebuie. Singura
   * indreptare era sa fie sters si urcat din nou — adica sa se piarda data si
   * termenul scrise pe el.
   *
   * Mutarea nu atinge fisierul din stocare: se schimba numai in ce gramada e
   * numarat. Iar daca ajunge la buletine si are termen, termenul trece si pe
   * fisa aparatului, la fel ca la o incarcare noua.
   */
  const mutaFisierul = useCallback(async (fileId: string, tip: DeviceFile['type']) => {
    const acum = editForm.files.find(f => f.id === fileId);
    if (!acum || acum.type === tip) return;
    const updatedFiles = editForm.files.map(f => (f.id === fileId ? { ...f, type: tip } : f));
    const dinEl = dinBuletin({ ...acum, type: tip });
    setEditForm(prev => ({ ...prev, files: updatedFiles, ...dinEl }));
    await onUpdate({ ...device, ...editForm, files: updatedFiles, ...dinEl });
    setLastSyncTime(new Date().toLocaleTimeString());
  }, [device, editForm, onUpdate]);

  // Opens the built-in viewer instead of a new browser tab, so the user can
  // close it and land straight back in the app (and popup blockers can't interfere).
  const viewFile = useCallback((file: DeviceFile) => {
    setViewingFile(file);
  }, []);

  const downloadFile = useCallback(async (file: DeviceFile) => {
    setSaveNotice(null);
    const source = await resolveSource(file);
    if (source.error) { setUploadError(source.error); return; }
    const outcome = await saveFileAs(file.name, source.blob || source.dataUrl!);
    if (outcome === 'failed') {
      setUploadError('Descarcarea a esuat');
    } else if (outcome !== 'cancelled') {
      setSaveNotice(outcome === 'saved' ? `"${file.name}" a fost salvat.` : `"${file.name}" a fost descarcat.`);
      setTimeout(() => setSaveNotice(null), 4000);
    }
  }, []);

  /**
   * Fisa aparatului, scoasa ca document.
   *
   * Tot ce se vede pe ecranul asta — identificarea, termenele, mentenanta,
   * tichetele, documentele, hartiile de achizitie — intr-un Word care se pune
   * in dosar si se semneaza. Ecranul nu se poate semna, si pana acum cine
   * trebuia sa predea fisa o copia de mana, uitandu-se la el.
   *
   * Se ia din ce e in aplicatie in clipa asta, nu dintr-o copie salvata: o
   * fisa de aparat se cere cand se cere, si trebuie sa spuna ce se stie
   * atunci.
   */
  const descarcaFisa = useCallback(async () => {
    setScrieFisa(true);
    try {
      const blob = await fisaAparatuluiDocx(device, {
        tasks, referate, fundamentari: foundationDocs, facturi: invoices,
        contracte, antet: antetInstitutiei(),
      });
      const outcome = await saveFileAs(numeleFisei(device), blob);
      if (outcome === 'failed') notify('Generarea fisei a esuat', 'error');
    } catch (err: any) {
      notify(`Generarea fisei a esuat${err?.message ? `: ${err.message}` : ''}`, 'error');
    } finally {
      setScrieFisa(false);
    }
  }, [device, tasks, referate, foundationDocs, invoices, contracte]);

  /**
   * Mutarea aparatului, scrisa in istoric.
   *
   * Nu trece prin formularul de editare: cine muta un aparat n-are ce cauta
   * intr-un ecran in care se pot schimba si seria, si numarul de inventar.
   */
  const faMutarea = useCallback(async (catre: string, cand: string, nota: string) => {
    setMuta(true);
    try {
      const mutat = mutaAparatul(device, catre, cand, nota);
      if (mutat === device) { setAratMutarea(false); return; }
      await onUpdate(mutat);
      setAratMutarea(false);
      notify(`Aparatul a fost mutat la ${mutat.department}.`, 'success');
    } catch (err: any) {
      notify(`Mutarea nu s-a salvat${err?.message ? `: ${err.message}` : ''}`, 'error');
    } finally {
      setMuta(false);
    }
  }, [device, onUpdate]);

  const controlDates = checks([device]);
  const openCount = tasks.filter(t => t.status !== TaskStatus.COMPLETED).length;
  const lastService = (device.maintenanceHistory || []).filter(r=>r.completed && r.date)
    .sort((a,b)=>b.date.localeCompare(a.date))[0];
  const [actionsOpen, setActionsOpen] = useState(false);

  return (
    <div className="device-profile bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden flex flex-col relative animate-fade-in">
      <MutaAparatul
        open={aratMutarea}
        device={device}
        sectii={allAvailableDepartments}
        cateAparate={deviceCountByDepartment}
        busy={muta}
        onMuta={faMutarea}
        onCancel={() => setAratMutarea(false)}
      />
      <ConfirmDialog
        open={showPurgeConfirm}
        busy={isPurging}
        title="Confirmare stergere"
        icon={<Trash2 className="w-8 h-8 sm:w-10 sm:h-10" />}
        body={<>
          Se sterge definitiv <span className="font-black text-slate-900">{device.name}</span> si
          tot istoricul de service asociat.
        </>}
        onCancel={() => setShowPurgeConfirm(false)}
        onConfirm={handleFinalPurge}
      />

      <ConfirmDialog
        open={!!pendingFileDelete}
        busy={isRemovingFile}
        title="Stergi documentul?"
        icon={<Trash2 className="w-8 h-8 sm:w-10 sm:h-10" />}
        body={<>
          <span className="font-black text-slate-900">{pendingFileDelete?.name}</span>
          {pendingFileDelete && undeMaiEste(pendingFileDelete, allDevices, device.id).length > 0
            ? <> se scoate doar de pe acest aparat. Ramane pe celelalte{' '}
                {undeMaiEste(pendingFileDelete, allDevices, device.id).length}, si nu se sterge din cloud.</>
            : <> se sterge si din cloud. Nu mai exista nicio copie de unde sa fie recuperat.</>}
        </>}
        confirmLabel="Sterge documentul"
        onCancel={() => setPendingFileDelete(null)}
        onConfirm={() => { if (pendingFileDelete) handleRemoveFile(pendingFileDelete.id); }}
      />

      {/*
        Un raport de service acopera de multe ori mai multe aparate deodata.
        Aici se aleg, si documentul se leaga de fiecare — tinut o singura data
        in stocare, nu copiat de cinci ori.
      */}
      {deLegat && (
        <div className="fixed inset-0 z-[640] scrim flex items-center justify-center p-0 sm:p-6">
          <div className="bg-white w-full max-w-xl h-[100dvh] sm:h-auto sm:max-h-[88dvh] flex flex-col rounded-none sm:rounded-[2rem] shadow-2xl overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-100 shrink-0">
              <h3 className="text-lg font-black text-slate-900 tracking-tight">Si pe alte aparate</h3>
              <p className="text-[12px] font-semibold text-slate-500 mt-1 leading-relaxed">
                <span className="font-black text-slate-700">{deLegat.name}</span> se va vedea pe fiecare
                aparat bifat. Documentul se tine o singura data — bifarea nu ocupa loc in plus.
              </p>
            </div>
            <div className="px-6 py-3 shrink-0">
              <input value={cautaAparat} onChange={e => setCautaAparat(e.target.value)}
                placeholder="Cauta dupa denumire, serie sau sectie..."
                aria-label="Cauta aparatul"
                className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-200 focus:border-blue-500 rounded-xl text-sm font-semibold outline-none" />
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-6 pb-4 space-y-2">
              {allDevices
                .filter(d => d.id !== device.id)
                .filter(d => {
                  const q = cautaAparat.toLowerCase().trim();
                  return !q || `${d.name} ${d.serialNumber} ${d.inventoryNumber || ''} ${d.department} ${d.model}`.toLowerCase().includes(q);
                })
                .slice(0, 200)
                .map(d => {
                  const bifat = aleseIds.includes(d.id);
                  return (
                    <button key={d.id} type="button"
                      onClick={() => setAleseIds(prev => bifat ? prev.filter(x => x !== d.id) : [...prev, d.id])}
                      className={`w-full text-left px-4 py-3 rounded-2xl border-2 transition flex items-center gap-3 ${
 bifat ? 'bg-indigo-50 border-indigo-200' : 'bg-slate-50 border-slate-100 hover:border-slate-200'
                      }`}>
                      <span className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 ${
 bifat ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-300 bg-white'
                      }`}>{bifat && <Check className="w-3.5 h-3.5" />}</span>
                      <span className="min-w-0">
                        <span className="block text-[14px] font-bold text-slate-900 truncate">{d.name}</span>
                        <span className="block text-[11px] font-bold text-slate-500 truncate">
                          {[d.serialNumber, d.department].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    </button>
                  );
                })}
            </div>
            <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <span className="text-[11px] font-black text-slate-500 uppercase tracking-wide">
                {aleseIds.length} bifate
              </span>
              <div className="flex gap-2">
                <button onClick={() => setDeLegat(null)}
                  className="px-5 py-3 text-slate-500 font-black text-[11px] uppercase tracking-wide">Renunta</button>
                <button onClick={salveazaLegarea} disabled={seLeaga}
                  className="px-6 py-3 bg-indigo-600 text-white rounded-xl font-black text-[11px] uppercase tracking-wide hover:bg-indigo-700 transition disabled:opacity-50 flex items-center gap-2">
                  {seLeaga && <Loader2 className="w-4 h-4 animate-spin" />}
                  Salveaza
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="p-4 sm:p-6 border-b border-blue-100 flex flex-col xl:flex-row justify-between items-stretch xl:items-center gap-3 bg-gradient-to-r from-blue-50 to-white relative">
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-blue-600 via-blue-400 to-blue-600 opacity-20" />
        <div className="flex items-start gap-4 sm:gap-6 min-w-0">
          <div className="hidden md:flex flex-col items-center gap-2">
            <div className={`w-3 h-3 rounded-full shadow-[0_0_10px_rgba(37,99,235,0.5)] ${device.status === DeviceStatus.ACTIVE ? 'bg-emerald-500 shadow-emerald-500/50' : 'bg-amber-500 shadow-amber-500/50'} animate-pulse`} />
            <div className="w-px h-12 bg-slate-100" />
          </div>
          <div className="min-w-0 flex-1">
            {!isStandalone && (
              <button
                onClick={onBack}
                className="mb-2.5 inline-flex items-center gap-1.5 -ml-1 pl-2 pr-3 py-2 text-slate-500 rounded-lg font-semibold text-[13px] transition active:scale-95 hover:bg-slate-100 hover:text-slate-900 group"
              >
                <ArrowLeft className="w-4 h-4 shrink-0 transition-transform group-hover:-translate-x-0.5" />
                Înapoi
              </button>
            )}
            {/*
              Numele aparatului, scris ca un nume.
              Era cu majuscule si de patru ori mai mare decat textul din jur:
              "ECOGRAF GENERAL ELECTRIC VERSANA ACTIVE" umplea doua randuri si
              se citea literă cu literă. Sub el, seria statea intr-o pastila
              neagra, iar modelul si categoria in "MOD:" si "CAT:" — prescurtari
              care nu se folosesc nicaieri in spital.
            */}
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
               <h1 className="text-lg sm:text-2xl font-black text-slate-900 tracking-tight leading-tight break-words min-w-0">{device.name}</h1>
               {/* On phones the status lives here, since the dot column is hidden */}
               <span className={`px-2 py-1 rounded-lg text-[11px] font-bold border ${
 device.status === DeviceStatus.ACTIVE ? 'bg-emerald-50 border-emerald-100 text-emerald-700' : 'bg-amber-50 border-amber-100 text-amber-700'
               }`}>{DEVICE_STATUS_RO[device.status] || device.status}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
              <strong className="text-blue-800 break-words max-w-full">{device.department || 'Secție neprecizată'}</strong>
              <span className="font-semibold text-slate-700 break-all">Inventar · {device.inventoryNumber || '—'}</span>
              <span className="flex items-center gap-1.5 font-mono font-semibold text-slate-700 min-w-0">
                <Cpu className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                <span className="truncate">{device.serialNumber}</span>
              </span>
              {device.model && <span className="w-1 h-1 bg-slate-300 rounded-full" />}
              {device.model && <span className="font-medium text-slate-600 truncate">{device.model}</span>}
              {device.category && <span className="w-1 h-1 bg-slate-300 rounded-full" />}
              {device.category && <span className="font-medium text-slate-500 truncate">{device.category}</span>}
            </div>
          </div>
        </div>
        <div className="flex flex-col items-stretch lg:items-end gap-3 w-full lg:w-auto z-[100]">
           <div className="flex items-center gap-2 sm:gap-3 w-full lg:w-auto">
             {!isStandalone && (
               isEditing ? (
                 <>
                   <button onClick={handleSaveEdit} className="flex-1 lg:flex-none min-w-0 flex items-center justify-center gap-2 px-4 sm:px-6 py-3 bg-blue-600 text-white rounded-xl shadow-sm shadow-blue-600/20 font-bold text-[13px] active:scale-95 transition hover:bg-blue-700"><Save className="w-4 h-4 shrink-0" /> Salveaza</button>
                   <button onClick={() => { setPozaSchimbata(null); setIsEditing(false); }} className="flex-1 lg:flex-none min-w-0 flex items-center justify-center gap-2 px-4 sm:px-6 py-3 bg-slate-100 text-slate-600 rounded-xl font-bold text-[13px] active:scale-95 transition hover:bg-slate-200">Anuleaza</button>
                 </>
               ) : (
                 /* "Editeaza" era negru si plin, "Sterge" rosu si plin, la fel
                    de mari — actiunea de zi cu zi si cea fara intoarcere aratau
                    la fel de important. Acum una e drumul obisnuit, cealalta e
                    la indemana dar linistita. */
                 <>
                   <button onClick={() => setIsEditing(true)} className="flex-1 lg:flex-none min-w-0 flex items-center justify-center gap-2 px-4 sm:px-6 py-3 bg-blue-600 text-white rounded-xl shadow-sm shadow-blue-600/20 font-bold text-[13px] active:scale-95 transition hover:bg-blue-700"><Edit2 className="w-4 h-4 shrink-0" /> Editeaza</button>
                   {canDelete && (
                     <button onClick={() => setShowPurgeConfirm(true)} className="shrink-0 flex items-center justify-center gap-2 px-4 py-3 text-slate-500 rounded-xl font-semibold text-[13px] hover:bg-red-50 hover:text-red-600 transition active:scale-95"><Trash2 className="w-4 h-4 shrink-0" /> Sterge</button>
                   )}
                 </>
               )
             )}
           </div>
           {lastSyncTime && <span className="tech-label text-[10px] text-emerald-500">Ultima sincronizare: {lastSyncTime}</span>}
        </div>
      </div>

      {/*
        Ce ai de facut cu aparatul, la vedere.
        Fiecare actiune statea inauntrul unei sectiuni: interventia in Istoric
        service, documentul in Arhiva, sarcina in Operatiuni, eticheta in
        Identitate. Ca sa faci ceva trebuia intai sa ghicesti sub ce sectiune se
        ascunde — si jumatate din sectiuni nici nu se vedeau. Stau acum toate
        aici, si duc singure la locul lor.
      */}
      {!isStandalone && !isEditing && (
        <div className="px-3 sm:px-6 py-2 bg-slate-50 border-b border-slate-100">
          <button className="sm:hidden w-full py-2 font-semibold text-blue-700 text-sm" aria-expanded={actionsOpen}
            onClick={()=>setActionsOpen(v=>!v)}>{actionsOpen?'Ascunde acțiunile':'Acțiuni rapide · service, documente și QR'}</button>
          <div className={`${actionsOpen?'flex':'hidden'} sm:flex flex-wrap gap-2`}>
          <ActiuneFisa
            icon={<Wrench className="w-4 h-4 shrink-0" />}
            text="Adauga interventie"
            scurt="Interventie"
            onClick={() => setActiveTab('maintenance')}
          />
          <ActiuneFisa
            icon={<CheckSquare className="w-4 h-4 shrink-0" />}
            text="Adauga sarcina"
            scurt="Sarcina"
            onClick={() => setActiveTab('tasks')}
          />
          <ActiuneFisa
            icon={<Upload className="w-4 h-4 shrink-0" />}
            text="Incarca document"
            scurt="Incarca"
            onClick={() => { setActiveTab('docs'); setTimeout(() => fileInputRef.current?.click(), 60); }}
          />
          <ActiuneFisa
            icon={<Camera className="w-4 h-4 shrink-0" />}
            text="Scaneaza document"
            scurt="Scaneaza"
            onClick={() => setShowDocCapture(true)}
          />
          {/*
            Mutarea sta intre actiunile aparatului, nu in formularul de
            editare: e ceva ce se intampla aparatului, ca o interventie, nu o
            corectie a datelor lui.
          */}
          <ActiuneFisa
            icon={<ArrowRightLeft className="w-4 h-4 shrink-0" />}
            text="Muta in alta sectie"
            scurt="Muta"
            onClick={() => setAratMutarea(true)}
          />
          <ActiuneFisa
            icon={<QrCode className="w-4 h-4 shrink-0" />}
            text="Eticheta QR"
            scurt="Eticheta"
            onClick={() => setActiveTab('qr')}
          />
          {/*
            Fisa intreaga ca document. Sta langa eticheta fiindca amandoua
            scot aparatul din ecran pe hartie — una ca sa fie lipita pe el,
            cealalta ca sa intre in dosar.
          */}
          <ActiuneFisa
            icon={<FileText className="w-4 h-4 shrink-0" />}
            text="Fisa in Word"
            scurt="Fisa"
            onClick={descarcaFisa}
            busy={scrieFisa}
          />
          </div>
        </div>
      )}

      {/*
        Sectiunile fisei, toate la vedere.
        Pe telefon stau intr-o retea de 3x2. Pe ecran lat erau pe un rand care se
        derula pe orizontala, cu bara de derulare ascunsa: "Identitate" iesea
        taiat la marginea din dreapta si "Istoric" nu se vedea deloc — adica trei
        din sase sectiuni ale unui aparat nu existau pentru cine se uita la ecran.
        Acum se infasoara pe randul urmator daca nu incap, si nu se mai ascunde
        nimic.
      */}
      <div className="grid grid-cols-3 lg:grid-cols-6 gap-1 p-2 bg-white border-b border-slate-100">
        <TabButton active={activeTab === 'overview'} onClick={() => setActiveTab('overview')} icon={<Activity className="w-4 h-4" />} label="Detalii" shortLabel="Detalii" />
        <TabButton active={activeTab === 'maintenance'} onClick={() => setActiveTab('maintenance')} icon={<Wrench className="w-4 h-4" />} label="Service" shortLabel="Service" />
        <TabButton active={activeTab === 'docs'} onClick={() => setActiveTab('docs')} icon={<FileText className="w-4 h-4" />} label="Documente" shortLabel="Documente" />
        <TabButton active={activeTab === 'tasks'} onClick={() => setActiveTab('tasks')} icon={<CheckSquare className="w-4 h-4" />} label={`Tichete (${openCount})`} shortLabel={`Tichete (${openCount})`} />
        <TabButton active={activeTab === 'qr'} onClick={() => setActiveTab('qr')} icon={<QrCode className="w-4 h-4" />} label="Cod QR" shortLabel="Cod QR" />
        <TabButton active={activeTab === 'audit'} onClick={() => setActiveTab('audit')} icon={<Clock className="w-4 h-4" />} label="Istoric" shortLabel="Istoric" />
      </div>

      <div className="p-3 sm:p-5 bg-slate-50">
        {activeTab === 'overview' && !isEditing && <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-4">
          {([
            ['Ultimul service',lastService?.date || 'Fără istoric','maintenance'],
            ['Mentenanță',device.nextMaintenanceDate || 'Neprogramată','maintenance'],
            ['Documente',String((device.files||[]).length),'docs'],
            ['Tichete deschise',String(openCount),'tasks']
          ] as const).map(([label,value,target])=><button key={label} onClick={()=>setActiveTab(target)}
            className="text-left rounded-2xl bg-white border border-slate-200 p-3 hover:border-blue-400">
            <span className="block text-xs text-slate-500">{label}</span>
            <strong className="block mt-1 text-sm sm:text-base text-slate-900">{value}</strong>
          </button>)}
          {!!controlDates.length && <div className="col-span-full flex flex-wrap gap-2">
            {controlDates.map(c=><span key={c.type} className={'text-xs font-semibold rounded-lg px-3 py-2 '+
              (c.days==null||c.days<0?'bg-red-50 text-red-700':c.state==='În termen'?'bg-emerald-50 text-emerald-700':'bg-amber-50 text-amber-800')}>
              {c.type} · {c.state} {c.date && ' · '+c.date}
            </span>)}
          </div>}
        </div>}
        {activeTab === 'overview' && (
           <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-8 max-w-7xl mx-auto">
              <div className="xl:col-span-8 space-y-5 sm:space-y-8 animate-slide-up">
                <div className="hardware-card p-4 sm:p-7 rounded-3xl space-y-5 sm:space-y-6">
                   {/* Titlul acestei cartele era "Fisa dispozitivului" — exact
                       ce scria si in antetul paginii, cu doua randuri mai sus.
                       Al doilea nu spunea nimic in plus. */}
                   <div className="flex items-center gap-2.5">
                      <Info className="w-4 h-4 text-blue-600 shrink-0" />
                      <h3 className="text-[13px] font-bold uppercase tracking-wide text-slate-500">Date tehnice</h3>
                   </div>

                   {isEditing ? (
                     <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6">
                        <div className="space-y-1">
                           <label className="tech-label ml-1">Denumire dispozitiv</label>
                           <input name="name" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors" value={editForm.name} onChange={handleEditChange} />
                        </div>
                        <div className="space-y-1">
                           <label className="tech-label ml-1">Numar serie</label>
                           <input name="serialNumber" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors" value={editForm.serialNumber} onChange={handleEditChange} />
                        </div>
                        <div className="space-y-1">
                           <label className="tech-label ml-1">Numar de inventar</label>
                           <input name="inventoryNumber" placeholder="cel din registrul de mijloace fixe"
                             className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors"
                             value={editForm.inventoryNumber || ''} onChange={handleEditChange} />
                        </div>
                        {/*
                          Codul SMIS, langa numarul de inventar: amandoua sunt
                          coduri dupa care aparatul e cautat in alta evidenta.
                          "SMIS" e scris de aplicatie, in caseta din stanga; in
                          camp se tin doar cifrele, ca sa iasa la fel peste tot
                          si sa se poata cauta dupa ele.
                        */}
                        <div className="space-y-1">
                           <label className="tech-label ml-1">Cod SMIS</label>
                           <div className="flex items-stretch gap-2">
                             <span className="shrink-0 px-3.5 flex items-center bg-slate-100 border border-slate-200 rounded-xl text-[11px] font-black uppercase tracking-wide text-slate-500">
                               SMIS
                             </span>
                             {/* Fara maxLength pe camp: browserul taie textul
                                 inainte sa apuce sa iasa literele din el, si un
                                 "SMIS 145321" lipit dintr-un document ramanea
                                 "1" — primele sase caractere sunt "SMIS 1", din
                                 care o singura cifra. Cele sase cifre se taie
                                 mai jos, dupa ce s-au scos literele. */}
                             <input name="smisCode" inputMode="numeric"
                               placeholder="sase cifre, daca aparatul e dintr-un proiect"
                               aria-label="Codul SMIS al proiectului"
                               className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors"
                               value={editForm.smisCode}
                               onChange={e => setEditForm(p => ({ ...p, smisCode: e.target.value.replace(/\D/g, '').slice(0, 6) }))} />
                           </div>
                           {/* Se spune, nu se opreste: un cod scurt se poate sa
                               fie chiar asa, si o salvare refuzata pentru atat
                               ar fi mai rea decat o cifra lipsa. */}
                           {editForm.smisCode.length > 0 && editForm.smisCode.length < 6 && (
                             <p className="text-[11px] font-bold text-amber-700 ml-1 mt-1">
                               Codul SMIS are de obicei sase cifre; asta are {editForm.smisCode.length}.
                             </p>
                           )}
                        </div>
                        <div className="space-y-1">
                           <label className="tech-label ml-1">Categorie</label>
                           <div className="relative">
                              <select name="category" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none appearance-none focus:border-blue-500 transition-colors" value={editForm.category} onChange={handleEditChange}>
                                {DEVICE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                              </select>
                              <Layers className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
                           </div>
                        </div>
                        <div className="space-y-1">
                           <label className="tech-label ml-1">Producator</label>
                           <input name="manufacturer" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors" value={editForm.manufacturer} onChange={handleEditChange} />
                        </div>
                        <div className="space-y-1">
                           <label className="tech-label ml-1">Model</label>
                           <input name="model" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors" value={editForm.model} onChange={handleEditChange} />
                        </div>
                        <DepartmentPicker
                           value={editForm.department}
                           onChange={(v) => setEditForm(prev => ({ ...prev, department: v }))}
                           options={allAvailableDepartments}
                           counts={deviceCountByDepartment}
                           label="Departament"
                        />
                        <div className="space-y-1 md:col-span-2">
                           <label className="tech-label ml-1">Status</label>
                           <select name="status" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors" value={editForm.status} onChange={handleEditChange}>
                              {Object.values(DeviceStatus).map(s => <option key={s} value={s}>{DEVICE_STATUS_RO[s]}</option>)}
                           </select>
                        </div>
                        <div className="space-y-1 md:col-span-2">
                           <label className="tech-label ml-1">Etichete (Tags)</label>
                           <div className="flex flex-wrap gap-2 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                              {editForm.tags.map(tag => (
                                <span key={tag} className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white rounded-lg text-[10px] font-black uppercase tracking-wide">
                                  {tag}
                                  <button type="button" onClick={() => setEditForm(p => ({ ...p, tags: p.tags.filter(t => t !== tag) }))} className="hover:text-red-200 transition"><X className="w-3 h-3" /></button>
                                </span>
                              ))}
                              <input
                                value={tagInput}
                                onChange={e => setTagInput(e.target.value)}
                                onKeyDown={e => {
                                  if ((e.key === 'Enter' || e.key === ',') && tagInput.trim()) {
                                    e.preventDefault();
                                    const t = tagInput.trim().toLowerCase();
                                    if (!editForm.tags.includes(t)) setEditForm(p => ({ ...p, tags: [...p.tags, t] }));
                                    setTagInput('');
                                  }
                                }}
                                placeholder={editForm.tags.length === 0 ? 'ex. critic, garantie, backup... (Enter pentru adaugare)' : '+ adauga'}
                                className="flex-1 min-w-[140px] bg-transparent text-xs font-bold outline-none placeholder:text-slate-500"
                              />
                           </div>
                        </div>
                     </div>
                   ) : (
                     <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 xl:gap-x-12">
                        <InfoRow label="Numar serie" value={device.serialNumber} badge />
                        <InfoRow label="Numar de inventar" value={device.inventoryNumber || '—'} badge={!!device.inventoryNumber} />
                        {/* Numai la aparatele venite pe proiect. Pe restul, un
                            rand gol pe fiecare fisa n-ar spune nimic. */}
                        {device.smisCode && <InfoRow label="Cod SMIS" value={`SMIS ${device.smisCode}`} badge />}
                        <InfoRow label="Model" value={device.model} />
                        <InfoRow label="Departament" value={device.department} />
                        <InfoRow label="Categorie" value={device.category} />
                        <InfoRow label="Producator" value={device.manufacturer} />
                        <InfoRow label="Status" value={DEVICE_STATUS_RO[device.status] || device.status} />
                        <InfoRow label="Urmatoarea mentenanta" value={device.nextMaintenanceDate || 'Neprogramata'} badge />
                        {(device.tags || []).length > 0 && (
                          <div className="md:col-span-2 space-y-2">
                            <span className="tech-label">Etichete</span>
                            <div className="flex flex-wrap gap-2">
                              {(device.tags || []).map(tag => (
                                <span key={tag} className="px-3 py-1.5 bg-blue-50 text-blue-600 border border-blue-100 rounded-lg text-[10px] font-black uppercase tracking-wide flex items-center gap-1.5">
                                  <Tag className="w-3 h-3" />{tag}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                     </div>
                   )}

                   {/*
                     Unde a stat aparatul.

                     Registrul de evidenta cere locul de utilizare al fiecarui
                     dispozitiv, si locul de utilizare nu e un camp, e un sir:
                     de cand pana cand a stat unde. Se arata numai cand aparatul
                     chiar a umblat — pe unul care n-a plecat niciodata din
                     sectia lui, sirul ar fi un rand care repeta campul de
                     deasupra. Primul rand spune si de unde a venit, deci
                     punctul de plecare nu se pierde.
                   */}
                   {!isEditing && (device.locationHistory || []).length > 0 && (
                     <div className="mt-8 pt-6 border-t border-slate-100">
                       <div className="flex items-center gap-2 mb-4">
                         <ArrowRightLeft className="w-4 h-4 text-indigo-600 shrink-0" />
                         <h4 className="text-[13px] font-black text-slate-800 uppercase tracking-wide">Locul de utilizare</h4>
                         <span className="text-[11px] font-bold text-slate-400">{istoricLocuri.length} {istoricLocuri.length === 1 ? 'inregistrare' : 'inregistrari'}</span>
                       </div>
                       <ol className="space-y-2">
                         {istoricLocuri.map((l, i) => (
                           <li key={`${l.date}-${l.department}-${i}`}
                             className={`flex flex-wrap items-baseline gap-x-2 gap-y-1 px-4 py-3 rounded-2xl border ${
                               i === 0 ? 'bg-indigo-50/60 border-indigo-200' : 'bg-slate-50 border-slate-200'
                             }`}>
                             <span className="text-[11px] font-black text-slate-500 tabular-nums w-[5.5rem] shrink-0">
                               {l.date ? zi(l.date) : 'Data necunoscuta'}
                             </span>
                             <span className="text-[13px] font-bold text-slate-800">{l.department || '—'}</span>
                             {l.from && (
                               <span className="text-[11px] font-semibold text-slate-500">de la {l.from}</span>
                             )}
                             {i === 0 && (
                               <span className="px-2 py-0.5 rounded-lg bg-indigo-600 text-white text-[10px] font-black uppercase tracking-wide">Acum</span>
                             )}
                             {l.note && (
                               <span className="w-full text-[11px] font-semibold text-slate-500">{l.note}</span>
                             )}
                           </li>
                         ))}
                       </ol>
                     </div>
                   )}

                   {/*
                     Elementele din care e facut aparatul.

                     Sunt aparate care in registrul de mijloace fixe au un
                     singur numar, dar pe teren sunt doua obiecte: un aparat de
                     radiologie cu generatorul si masa lui, un turn de
                     endoscopie, un sterilizator cu generatorul de abur. Pana
                     acum trebuia ales intre a le trece ca doua aparate — adica
                     doua numere de inventar, ceea ce nu e adevarat si strica
                     numaratoarea — si a scrie a doua serie intr-o nota, de unde
                     n-o gaseste nimeni cand suna service-ul.
                   */}
                   <div className="pt-6 sm:pt-8 border-t border-slate-100">
                      {isEditing ? (
                        <ElementeEditor
                          valoare={editForm.components}
                          onChange={c => setEditForm(p => ({ ...p, components: c }))}
                        />
                      ) : (
                        <div className="space-y-4">
                          <label className="tech-label block">Elemente componente</label>
                          <ElementeLista elemente={device.components || []} />
                        </div>
                      )}
                   </div>

                   {/*
                     Ce consuma aparatul.

                     Sta langa elementele din care e facut fiindca raspunde la
                     cealalta jumatate a aceleiasi intrebari: din ce e si cu ce
                     merge. Pana acum nu statea nicaieri — era in capul omului
                     care lucreaza de zece ani pe sectie, pe o eticheta lipita
                     pe carcasa, sau in manualul din sertar.
                   */}
                   <div className="pt-6 sm:pt-8 border-t border-slate-100">
                      {isEditing ? (
                        <ConsumabileEditor
                          valoare={editForm.consumables}
                          onChange={c => setEditForm(p => ({ ...p, consumables: c }))}
                        />
                      ) : (
                        <div className="space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <label className="tech-label block">
                              Consumabile{(device.consumables || []).length > 0 &&
                                <span className="text-blue-600"> · {(device.consumables || []).length}</span>}
                            </label>
                          </div>
                          <ConsumabileLista consumabile={device.consumables || []} />
                        </div>
                      )}
                   </div>

                   {/*
                     Termenele care nu se negociaza. Buletinul metrologic expirat
                     scoate aparatul din uz oricat de bine ar functiona, iar
                     garantia expirata inseamna o reparatie platita degeaba.
                     Stateau pana acum nicaieri, sau intr-o nota scrisa de mana.
                   */}
                   <div className="pt-6 sm:pt-8 border-t border-slate-100 space-y-4">
                      <label className="tech-label block">Termene si conformitate</label>
                      {isEditing ? (
                        <div className="space-y-5">
                          <div className="p-4 sm:p-5 bg-slate-50 border border-slate-200 rounded-2xl space-y-4">
                            <label className="flex items-start gap-3 cursor-pointer">
                              <input type="checkbox" name="metrologyRequired" checked={editForm.metrologyRequired}
                                onChange={handleEditChange} className="mt-0.5 w-5 h-5 accent-blue-600 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-[13px] font-black text-slate-900">Supus controlului metrologic legal</p>
                                <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                                  Aparatul masoara, deci are buletin de verificare periodica.
                                </p>
                              </div>
                            </label>
                            {editForm.metrologyRequired && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div className="space-y-1.5">
                                  <label className="tech-label ml-1">Nr. buletin</label>
                                  <input name="metrologyCertificate" value={editForm.metrologyCertificate}
                                    onChange={handleEditChange} placeholder="ex. 1234/2026"
                                    aria-label="Numarul buletinului metrologic" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors" />
                                </div>
                                <div className="space-y-1.5">
                                  <label className="tech-label ml-1">Laborator</label>
                                  <input name="metrologyLab" value={editForm.metrologyLab}
                                    onChange={handleEditChange} placeholder="ex. BRML Brasov"
                                    aria-label="Laboratorul de metrologie" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors" />
                                </div>
                                <div className="space-y-1.5">
                                  <label className="tech-label ml-1">Data verificarii</label>
                                  <CampData value={editForm.metrologyDate}
                                    onChange={d => {
                                      // Valabilitatea se propune la un an, cat e de obicei;
                                      // ramane de schimbat cand laboratorul scrie altceva.
                                      setEditForm(p => ({ ...p, metrologyDate: d,
                                        metrologyExpiry: p.metrologyExpiry || valabilitatePropusa(d) }));
                                    }}
                                    eticheta="Data verificarii metrologice" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors" />
                                </div>
                                <div className="space-y-1.5">
                                  <label className="tech-label ml-1">Valabil pana la</label>
                                  <CampData value={editForm.metrologyExpiry}
                                    onChange={d => setEditForm(p => ({ ...p, metrologyExpiry: d }))}
                                    eticheta="Buletinul metrologic e valabil pana la" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors" />
                                </div>
                              </div>
                            )}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                              <label className="tech-label ml-1">Garantia expira</label>
                              <CampData value={editForm.warrantyExpiration}
                                onChange={d => setEditForm(p => ({ ...p, warrantyExpiration: d }))}
                                eticheta="Data expirarii garantiei" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors" />
                            </div>
                            <div className="space-y-1.5">
                              <label className="tech-label ml-1">Autorizatia CNCAN expira</label>
                              {editForm.isCNCAN ? (
                                <CampData value={editForm.cncanExpiry}
                                  onChange={d => setEditForm(p => ({ ...p, cncanExpiry: d }))}
                                  eticheta="Data expirarii autorizatiei CNCAN"
                                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors" />
                              ) : (
                                <input value="" readOnly disabled
                                  title="Se completeaza doar la aparatele sub incidenta CNCAN"
                                  aria-label="Data expirarii autorizatiei CNCAN"
                                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors opacity-40" />
                              )}
                            </div>
                            {/* Al treilea in grila de doua coloane, deci chiar
                                sub garantie — de unde si curge garantia. */}
                            <div className="space-y-1.5">
                              <label className="tech-label ml-1">Pus in functiune</label>
                              <CampData value={editForm.commissioningDate}
                                onChange={d => setEditForm(p => ({ ...p, commissioningDate: d }))}
                                eticheta="Data punerii in functiune"
                                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-blue-500 transition-colors" />
                            </div>
                          </div>
                          {/*
                            Lista pentru caietul de sarcini se facea din memorie
                            si dintr-un tabel tinut separat, care se pierdea pana
                            la procedura urmatoare. Insemnat aici, semnul sta pe
                            aparat si iese in export odata cu el.
                          */}
                          <label className={`flex items-start gap-3 p-4 sm:p-5 rounded-2xl border cursor-pointer transition ${
                            editForm.serviceTender ? 'bg-indigo-50 border-indigo-200' : 'bg-slate-50 border-slate-200'
                          }`}>
                            <input type="checkbox" name="serviceTender" checked={editForm.serviceTender}
                              onChange={handleEditChange} className="mt-0.5 w-5 h-5 accent-indigo-600 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-[13px] font-black text-slate-900">De introdus in licitatia de service</p>
                              <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                                Aparatul intra in caietul de sarcini al urmatoarei proceduri de service.
                              </p>
                            </div>
                          </label>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <TermenRow eticheta="Buletin metrologic"
                            data={device.metrologyRequired ? device.metrologyExpiry : undefined}
                            gol={device.metrologyRequired ? 'Netrecut — aparatul e supus controlului metrologic' : 'Nu e supus controlului metrologic'}
                            greuCandLipseste={!!device.metrologyRequired}
                            detaliu={[device.metrologyCertificate, device.metrologyLab].filter(Boolean).join(' · ')} />
                          {/*
                            Termenul care se rateaza: cererea se depune cu luni
                            inainte de expirare, nu in ziua ei. Sta langa buletin
                            fiindca din el se socoteste.
                          */}
                          {device.metrologyRequired && device.metrologyExpiry && (
                            <TermenRow eticheta={`Cerere de depus (cu ${LUNI_INAINTE_DE_CERERE} luni inainte)`}
                              data={ziuaCererii(device.metrologyExpiry)}
                              gol="Se socoteste din data buletinului"
                              greuCandLipseste={false}
                              detaliu={`Buletinul expira ${device.metrologyExpiry}`} />
                          )}
                          {/* Cele doua stau impreuna, intr-o singura casuta a
                              grilei: garantia curge de la punerea in functiune,
                              si asezate una sub alta se citesc ca o pereche. */}
                          <div className="space-y-3 self-start">
                            <TermenRow eticheta="Garantie" data={device.warrantyExpiration} gol="Netrecuta" />
                            <TermenRow eticheta="Pus in functiune" data={device.commissioningDate}
                              gol="Netrecuta" trecut />
                          </div>
                          {device.isCNCAN && (
                            <TermenRow eticheta="Autorizatie CNCAN" data={device.cncanExpiry} gol="Netrecuta" greuCandLipseste />
                          )}
                          {/*
                            Data urmatoarei mentenante se numara doar cand
                            exista hartia care spune ca aparatul chiar a trecut
                            pe la cineva. Fara ea ramane la vedere, dar fara
                            socoteala zilelor si fara rosu: cele mai multe date
                            de acest fel vin dintr-un import vechi, iar o mie de
                            alarme false invata omul sa nu se mai uite la rosu.
                          */}
                          <TermenRow
                            eticheta="Urmatoarea mentenanta"
                            data={device.nextMaintenanceDate}
                            gol="Neprogramata"
                            neconfirmat={!areDovadaVerificarii(device)}
                            notaNeconfirmat="Neconfirmata — incarca raportul de service sau fisa de interventie, in Documente, si termenul incepe sa se numere."
                          />
                          {device.serviceTender && (
                            <div className="md:col-span-2 flex items-center gap-2 px-4 py-3 bg-indigo-50 border border-indigo-200 rounded-2xl">
                              <Gavel className="w-4 h-4 text-indigo-700 shrink-0" />
                              <p className="text-[12px] font-black text-indigo-800 uppercase tracking-wide">
                                De introdus in licitatia de service
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                   </div>

                   <div className="pt-6 sm:pt-8 border-t border-slate-100">
                      <label className="tech-label block mb-3">Note tehnice</label>
                      {isEditing ? (
                        <textarea name="notes" className="w-full bg-slate-50 border border-slate-200 rounded-xl p-4 text-sm font-medium min-h-[100px] outline-none focus:border-blue-500 transition-colors" value={editForm.notes} onChange={handleEditChange} />
                      ) : (
                        <p className="text-sm text-slate-600 font-medium leading-relaxed bg-slate-50/50 p-4 sm:p-6 rounded-2xl border border-slate-100 italic">
                          {device.notes || 'Nicio observatie inregistrata.'}
                        </p>
                      )}
                   </div>
                </div>
              </div>

              <div className="xl:col-span-4 space-y-5 sm:space-y-8">
                {/*
                  Poza aparatului, cand exista.
                  Cand nu exista — si la aproape toate nu exista — statea in
                  locul ei un patrat gol cu un cub gri desenat inauntru, cat un
                  sfert de ecran pe laptop si un ecran intreg pe telefon. Un
                  chenar gol nu spune "nu are poza", doar ia locul costurilor si
                  al termenelor, care chiar au ce spune.
                */}
                <input ref={pozaInput} type="file" accept="image/*" className="hidden"
                  onChange={alegePoza} aria-label="Poza aparatului" />

                {arePoza ? (
                  <div className="hardware-card p-3 sm:p-4 rounded-3xl overflow-hidden group">
                     <div className="h-44 sm:h-auto sm:aspect-square bg-white rounded-2xl border border-slate-100 flex items-center justify-center overflow-hidden relative">
                        <Poza sursa={sursaPozei} alt={device.name}
                          className="w-full h-full object-cover transition-transform group-hover:scale-105" />
                        {lucrezLaPoza && (
                          <div className="absolute inset-0 bg-white/70 flex items-center justify-center">
                            <Loader2 className="w-6 h-6 text-slate-500 animate-spin" />
                          </div>
                        )}
                     </div>
                     {isEditing && (
                       <div className="flex gap-2 mt-3">
                         <button type="button" onClick={() => pozaInput.current?.click()} disabled={lucrezLaPoza}
                           className="flex-1 py-2.5 bg-slate-100 text-slate-700 rounded-xl text-[10px] font-black uppercase tracking-wide hover:bg-slate-200 transition flex items-center justify-center gap-1.5 disabled:opacity-50">
                           <Camera className="w-3.5 h-3.5" /> Schimba poza
                         </button>
                         <button type="button" onClick={() => setPozaSchimbata('')} disabled={lucrezLaPoza}
                           title="Scoate poza" aria-label="Scoate poza aparatului"
                           className="px-3 py-2.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-xl transition disabled:opacity-50">
                           <Trash2 className="w-4 h-4" />
                         </button>
                       </div>
                     )}
                  </div>
                ) : isEditing ? (
                  /* In editare, locul pozei e deschis: aici vine cineva ca s-o
                     puna, si un buton subtire ar fi greu de nimerit. */
                  <button type="button" onClick={() => pozaInput.current?.click()} disabled={lucrezLaPoza}
                    className="w-full hardware-card p-3 sm:p-4 rounded-3xl group">
                    <span className="h-44 sm:h-auto sm:aspect-square bg-white rounded-2xl border-2 border-dashed border-slate-300 flex flex-col items-center justify-center gap-2 text-slate-400 group-hover:border-blue-400 group-hover:text-blue-500 transition">
                      {lucrezLaPoza ? <Loader2 className="w-7 h-7 animate-spin" /> : <Camera className="w-8 h-8" />}
                      <span className="text-[11px] font-black uppercase tracking-wide">Pune poza aparatului</span>
                    </span>
                  </button>
                ) : (
                  /*
                    Fara poza si fara editare, nu se lasa un patrat gol cat un
                    sfert de ecran: un chenar gol nu spune "nu are poza", doar ia
                    locul costurilor si al termenelor, care chiar au ce spune.
                    Ramane o dunga, cat sa se stie ca se poate pune una.
                  */
                  !isStandalone && (
                    <button type="button" onClick={() => { setIsEditing(true); setTimeout(() => pozaInput.current?.click(), 80); }}
                      className="w-full px-4 py-3 rounded-2xl border border-dashed border-slate-300 text-slate-500 text-[11px] font-black uppercase tracking-wide hover:border-blue-400 hover:text-blue-600 transition flex items-center justify-center gap-2">
                      <Camera className="w-4 h-4" /> Pune poza aparatului
                    </button>
                  )
                )}

                {/* Cost of ownership */}
                <DeviceCostCard device={device} invoices={invoices} bani={bani} dosar={dosar} contracte={contracte} />

                {/*
                  Istoricul, pe scurt, chiar pe pagina pe care se intra.
                  Aparatul se deschide pe datele tehnice, iar hartia lui si ce
                  s-a schimbat la el stateau sub un tab pe care trebuia apasat —
                  deci nu se vedeau cand deschideai aparatul, adica tocmai cand
                  intrebi "ce e cu asta?". Aici e raspunsul scurt; cel intreg e
                  la o apasare.
                */}
                <div className="hardware-card p-4 sm:p-6 rounded-3xl space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Clock className="w-4 h-4 text-blue-600 shrink-0" />
                      <h3 className="text-[13px] font-bold uppercase tracking-wide text-slate-500">Istoric</h3>
                    </div>
                    <button onClick={() => setActiveTab('audit')}
                      className="px-3 py-1.5 bg-slate-50 text-slate-600 rounded-lg text-[10px] font-black uppercase tracking-wide hover:bg-slate-100 hover:text-slate-900 transition shrink-0">
                      Vezi tot
                    </button>
                  </div>

                  {/* Hartia: de obicei un referat, doua — incape intreaga. */}
                  <div className="space-y-2">
                    <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Dosarul achizitiei</p>
                    {dosar.referate.length === 0 && dosar.fundamentari.length === 0 && dosar.facturi.length === 0 ? (
                      <div className="space-y-2">
                        <p className="text-[12px] font-semibold text-slate-500">Nicio hartie legata de aparat.</p>
                        {(onUpsertReferat || onUpsertFoundationDoc || onUpsertInvoice) && (
                          <button onClick={() => setLegHartii(true)}
                            className="px-3.5 py-2 bg-slate-100 text-slate-700 rounded-lg text-[10px] font-black uppercase tracking-wide hover:bg-slate-200 transition flex items-center gap-1.5">
                            <Link2 className="w-3 h-3" /> Leaga hartii
                          </button>
                        )}
                      </div>
                    ) : dosar.referate.slice(0, 3).map(r => {
                      const cate = dosar.fundamentari.filter(d => d.referatId === r.id).length;
                      return (
                        <button key={r.id} onClick={() => setActiveTab('audit')}
                          className="w-full text-left p-3 bg-slate-50 border border-slate-100 rounded-xl hover:bg-white hover:shadow-sm transition">
                          <div className="flex items-center gap-2 flex-wrap">
                            <FileSignature className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                            <span className="text-[12px] font-black text-slate-900">{r.number || 'fara numar'}</span>
                            <span className="text-[10px] font-bold text-slate-500">{r.date}</span>
                          </div>
                          <p className="text-[12px] font-bold text-slate-700 mt-0.5 line-clamp-2 break-words">{r.subject || '—'}</p>
                          <p className={`text-[10px] font-bold mt-0.5 ${cate ? 'text-slate-500' : 'text-amber-700'}`}>
                            {cate ? `${cate} ${cate === 1 ? 'document' : 'documente'}` : 'fara document de fundamentare'}
                          </p>
                        </button>
                      );
                    })}
                    {dosar.referate.length > 3 && (
                      <p className="text-[11px] font-bold text-slate-500">si inca {dosar.referate.length - 3}</p>
                    )}
                    {deADreptul.length > 0 && (
                      <button onClick={() => setActiveTab('audit')}
                        className="w-full text-left p-3 bg-slate-50 border border-slate-100 rounded-xl hover:bg-white hover:shadow-sm transition">
                        <div className="flex items-center gap-2">
                          <FolderOpen className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span className="text-[12px] font-bold text-slate-700">
                            {deADreptul.length} {deADreptul.length === 1 ? 'document legat' : 'documente legate'} de-a dreptul
                          </span>
                        </div>
                        <p className="text-[11px] font-semibold text-slate-500 mt-0.5 truncate">
                          {deADreptul.map(d => d.number).filter(Boolean).join(', ')}
                        </p>
                      </button>
                    )}
                  </div>

                  {/* Ultimele trei modificari; restul, sub tabul de istoric. */}
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Ultimele modificari</p>
                    {modificari.length === 0 ? (
                      <p className="text-[12px] font-semibold text-slate-500">Nicio modificare inregistrata.</p>
                    ) : modificari.slice(0, 3).map(e => (
                      <div key={e.id} className="flex items-start gap-2.5">
                        <div className={`w-1.5 h-1.5 rounded-full shrink-0 mt-1.5 ${
 e.action === 'delete' ? 'bg-red-500' : e.action === 'create' ? 'bg-emerald-500' : 'bg-blue-500'
                        }`} />
                        <div className="min-w-0 flex-1">
                          <p className="text-[12px] font-bold text-slate-700 leading-snug">
                            {e.action === 'create' ? 'Creat' : e.action === 'delete' ? 'Sters' : 'Modificat'} de {e.userName}
                          </p>
                          <p className="text-[10px] font-mono font-bold text-slate-400">
                            {new Date(e.timestamp).toLocaleString('ro-RO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
           </div>
        )}

        {activeTab === 'docs' && (
          <div className="max-w-6xl mx-auto py-2 sm:py-6 space-y-5 sm:space-y-8 animate-slide-up">
             <div className="hardware-card p-4 sm:p-10 rounded-3xl flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-5 sm:gap-8 relative overflow-hidden">
                <div className="absolute top-0 left-0 w-full h-1 bg-blue-600/20" />
                <div className="flex items-center gap-4 sm:gap-6 shrink-0">
                   <div className="w-12 h-12 sm:w-16 sm:h-16 shrink-0 bg-slate-900 text-white rounded-2xl flex items-center justify-center shadow-xl">
                      <BookOpen className="w-6 h-6 sm:w-8 sm:h-8" />
                   </div>
                   <div>
                      <h3 className="text-lg sm:text-2xl font-black text-slate-900 tracking-tight">Arhiva Tehnica</h3>
                      <p className="tech-label mt-1">Documentatie si manuale centralizate</p>
                   </div>
                </div>
                <div className="flex flex-col sm:flex-row sm:flex-wrap lg:justify-end items-stretch sm:items-center gap-3 sm:gap-4 w-full lg:w-auto">
                   <div className="flex flex-col gap-1 w-full sm:w-auto">
                      <label className="tech-label ml-1 mb-1">Tip Document</label>
                      <select 
                         className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 tech-label outline-none cursor-pointer focus:border-blue-500 transition-all shadow-sm sm:w-[170px]"
                         value={uploadType}
                         onChange={(e) => setUploadType(e.target.value as any)}
                      >
                         {/* Aceeasi insiruire ca gramezile de dedesubt, ca sa nu se
                             desparta; raportul de service ramane cel ales din capul locului. */}
                         {GRAMEZI.map(g => (
                           <option key={g.tip} value={g.tip}>{g.laIncarcare || g.titlu}</option>
                         ))}
                      </select>
                   </div>
                   {/*
                     Termenul hartiei. Gol pentru un manual, scris pentru un
                     buletin de verificare — si atunci se vede pe fisier si in
                     capul gramezii, fara sa mai fie deschis documentul.
                   */}
                   <div className="flex flex-col gap-1 w-full sm:w-auto">
                      <label className="tech-label ml-1 mb-1" htmlFor="valabil-pana">Valabil pana la</label>
                      <CampData
                         id="valabil-pana"
                         value={uploadValid}
                         onChange={setUploadValid}
                         eticheta="Valabil pana la"
                         className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 tech-label outline-none focus:border-blue-500 transition-all shadow-sm sm:w-[150px]"
                      />
                   </div>
                   <div className="flex flex-col gap-1 w-full sm:w-auto">
                      <label className="tech-label ml-1 mb-1 opacity-0">Actiune</label>
                      <div className="grid grid-cols-2 sm:flex sm:flex-row gap-2">
                        <button
                           onClick={() => fileInputRef.current?.click()}
                           disabled={isUploading}
                           className="w-full sm:w-auto px-4 sm:px-8 py-3.5 bg-blue-600 text-white rounded-xl font-black text-[10px] sm:text-[11px] uppercase tracking-wide sm:tracking-[0.2em] flex items-center justify-center gap-2 sm:gap-3 hover:bg-blue-700 transition shadow-xl shadow-blue-600/20 active:scale-95 disabled:opacity-50 whitespace-nowrap"
                        >
                           {isUploading ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : <Upload className="w-4 h-4 shrink-0" />}
                           <span className="truncate">{isUploading ? "Se proceseaza" : "Incarca"}</span>
                           <span className="hidden sm:inline">{isUploading ? "..." : "Document"}</span>
                        </button>
                        <button
                           onClick={() => setShowDocCapture(true)}
                           disabled={isUploading}
                           className="w-full sm:w-auto px-4 sm:px-8 py-3.5 bg-slate-900 text-white rounded-xl font-black text-[10px] sm:text-[11px] uppercase tracking-wide sm:tracking-[0.2em] flex items-center justify-center gap-2 sm:gap-3 hover:bg-emerald-600 transition shadow-xl active:scale-95 disabled:opacity-50 whitespace-nowrap"
                           title="Scaneaza documentul cu camera — paginile se combina intr-un PDF"
                        >
                           <Camera className="w-4 h-4 shrink-0" />
                           Scaneaza
                        </button>
                      </div>
                   </div>
                   <input type="file" ref={fileInputRef} onChange={handleFileUpload} className="hidden" />
                </div>
             </div>

             <input type="search" aria-label="Caută în arhiva tehnică" placeholder="Caută după numele documentului sau extensie"
               className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800"
               value={fileSearch} onChange={e => setFileSearch(e.target.value)} />
             {uploadError && (
               <div className="bg-red-50 border border-red-100 p-4 rounded-2xl flex items-center gap-3 animate-shake">
                 <ShieldAlert className="w-5 h-5 text-red-600" />
                 <span className="text-xs font-bold text-red-600 uppercase tracking-wider">{uploadError}</span>
               </div>
             )}

             {saveNotice && (
               <div className="bg-emerald-50 border border-emerald-100 p-4 rounded-2xl flex items-center gap-3 animate-fade-in">
                 <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                 <span className="text-xs font-bold text-emerald-700 uppercase tracking-wider">{saveNotice}</span>
               </div>
             )}

             <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-12">
                {/*
                  Sase gramezi, una scrisa. Hartia se muta dintr-una in alta
                  tragand-o cu mouse-ul, sau apasand pe insigna ei de fel.
                */}
                {GRAMEZI.map(fel => (
                  <Gramada
                    key={fel.tip}
                    fel={fel}
                    fisiere={(editForm.files || []).filter(f => f.name.toLowerCase().includes(fileSearch.trim().toLowerCase()))}
                    onMuta={mutaFisierul}
                    iconGol={ICOANE_GRAMEZI[fel.tip]}
                    copil={file => (
                      <FileCard key={file.id} file={file} color={fel.culoare}
                        onView={() => viewFile(file)}
                        onDownload={() => downloadFile(file)}
                        onDelete={() => setPendingFileDelete(file)}
                        onLink={() => deschideLegarea(file)}
                        onValabilitate={(pana: string) => puneValabilitatea(file.id, pana)}
                        onMuta={(tip: DeviceFile['type']) => mutaFisierul(file.id, tip)}
                        alteAparate={undeMaiEste(file, allDevices, device.id)} />
                    )}
                  />
                ))}
             </div>
          </div>
        )}

        {activeTab === 'tasks' && (
          <div className="max-w-5xl mx-auto py-2 sm:py-6 space-y-5 sm:space-y-8 animate-fade-in">
             <div className="hardware-card p-4 sm:p-10 rounded-3xl flex flex-col md:flex-row justify-between items-stretch md:items-center gap-5 sm:gap-8">
                <div className="flex items-center gap-4 sm:gap-6">
                   <div className="w-12 h-12 sm:w-16 sm:h-16 shrink-0 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center shadow-sm">
                      <CheckSquare className="w-6 h-6 sm:w-8 sm:h-8" />
                   </div>
                   <div className="min-w-0">
                      <h3 className="text-lg sm:text-2xl font-black text-slate-900 tracking-tight">Urmarire Operatiuni</h3>
                      <p className="tech-label mt-1">Sarcini active de mentenanta si operare</p>
                   </div>
                </div>
                <button 
                   onClick={() => {
                     const newTask: MedicalTask = {
                       id: `TASK-${Date.now()}`,
                       title: `Mentenanta pentru ${device.name}`,
                       description: '',
                       deviceId: device.id,
                       deviceName: device.name,
                       department: device.department,
                       priority: TaskPriority.MEDIUM,
                       status: TaskStatus.PENDING,
                       createdAt: new Date().toISOString().split('T')[0],
                     };
                     onAddTask(newTask);
                   }}
                   className="w-full md:w-auto shrink-0 px-6 sm:px-8 py-4 bg-slate-900 text-white rounded-2xl font-bold text-[13px] tracking-normal flex items-center justify-center gap-3 hover:bg-blue-600 transition shadow-xl active:scale-95"
                >
                   <Plus className="w-5 h-5" /> Adauga Sarcina
                </button>
             </div>

             <div className="grid grid-cols-1 gap-4">
                {tasks.length > 0 ? tasks.map(task => (
                  <div key={task.id} className="hardware-card p-4 sm:p-6 rounded-3xl sm:rounded-[2rem] flex flex-col md:flex-row items-start md:items-center gap-4 sm:gap-6 hover:shadow-xl transition-all group">
                     <div className={`w-11 h-11 sm:w-12 sm:h-12 shrink-0 rounded-xl flex items-center justify-center shadow-sm ${
 task.status === TaskStatus.COMPLETED ? 'bg-emerald-50 text-emerald-600' : 
                        task.status === TaskStatus.IN_PROGRESS ? 'bg-blue-50 text-blue-600' : 'bg-slate-100 text-slate-500'
                     }`}>
                        {task.status === TaskStatus.COMPLETED ? <CheckCircle2 className="w-6 h-6" /> : <Clock className="w-6 h-6" />}
                     </div>
                     <div className="flex-1 min-w-0 text-left">
                        <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-1">
                           <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wide border ${
 task.status === TaskStatus.COMPLETED ? 'bg-emerald-50 border-emerald-100 text-emerald-700' : 
                              task.status === TaskStatus.IN_PROGRESS ? 'bg-blue-50 border-blue-100 text-blue-700' : 'bg-slate-50 border-slate-200 text-slate-500'
                           }`}>
                              {TASK_STATUS_RO[task.status] || task.status}
                           </span>
                           <span className="text-[10px] font-mono font-bold text-slate-500">ID: {task.id.slice(0,8)}</span>
                           <span className="text-[10px] font-mono font-bold text-slate-500">Termen: {task.createdAt}</span>
                        </div>
                        <h4 className="text-base font-black text-slate-900 group-hover:text-blue-600 transition-colors">{task.title}</h4>
                        <p className="text-sm text-slate-500 mt-1 line-clamp-1 font-medium">{task.description || 'Fara descriere.'}</p>
                     </div>
                      <div className="hidden md:flex items-center gap-4">
                        <span className={`px-4 py-2 rounded-xl font-black text-[10px] uppercase tracking-wide border ${
 task.status === TaskStatus.PENDING ? 'border-slate-200 text-slate-500 bg-white' : 
                          task.status === TaskStatus.IN_PROGRESS ? 'border-blue-200 text-blue-600 bg-blue-50/50' : 
                          'border-green-200 text-green-600 bg-green-50/50'
                        }`}>
                          {TASK_STATUS_RO[task.status] || task.status}
                        </span>
                      </div>
                  </div>
                )) : (
                  <div className="py-12 sm:py-20 text-center bg-slate-50/50 rounded-3xl sm:rounded-[3rem] border-2 border-dashed border-slate-100 flex flex-col items-center">
                     <CheckSquare className="w-12 h-12 sm:w-16 sm:h-16 text-slate-100 mb-4" />
                     <p className="tech-label">Nicio operatiune activa</p>
                  </div>
                )}
             </div>
          </div>
        )}

        {activeTab === 'maintenance' && (
          <div className="max-w-5xl mx-auto py-2 sm:py-6 space-y-5 sm:space-y-8 animate-slide-up">
             <div className="hardware-card p-4 sm:p-10 rounded-3xl flex flex-col md:flex-row justify-between items-stretch md:items-center gap-5 sm:gap-8">
                <div className="flex items-center gap-4 sm:gap-6">
                   <div className="w-12 h-12 sm:w-16 sm:h-16 shrink-0 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center shadow-sm">
                      <Wrench className="w-6 h-6 sm:w-8 sm:h-8" />
                   </div>
                   <div className="min-w-0">
                      <h3 className="text-lg sm:text-2xl font-black text-slate-900 tracking-tight">Istoric Service</h3>
                      <p className="tech-label mt-1">Jurnal interventii tehnice</p>
                   </div>
                </div>
                <button 
                   onClick={() => {
                     const newRecord: MaintenanceRecord = {
                       id: `MT-${Math.floor(Math.random() * 90000)}`,
                       date: new Date().toISOString().split('T')[0],
                       type: MaintenanceType.PREVENTIVE,
                       technician: 'Tehnician desemnat',
                       description: 'Mentenanta preventiva standard si verificare calibrare.',
                       completed: true
                     };
                     const updatedDevice = {
                       ...device,
                       maintenanceHistory: [newRecord, ...(device.maintenanceHistory || [])],
                       nextMaintenanceDate: calculateNextMaintenanceDate(newRecord.date, device.category)
                     };
                     onUpdate(updatedDevice);
                   }}
                   className="w-full md:w-auto shrink-0 px-6 sm:px-8 py-4 bg-slate-900 text-white rounded-2xl font-bold text-[13px] tracking-normal flex items-center justify-center gap-3 hover:bg-blue-600 transition shadow-xl active:scale-95"
                >
                   <Plus className="w-5 h-5" /> Adauga Interventie
                </button>
             </div>

             <div className="space-y-4 border-l-2 border-blue-200 pl-4 sm:pl-6">
                {tasks.length || device.maintenanceHistory?.length ? [
                  ...(device.maintenanceHistory || []).map(record => ({date: record.date, record})),
                  ...tasks.map(task => ({date: task.createdAt, task}))
                ].sort((a,b) => (b.date || '').localeCompare(a.date || '')).map(event => {
                  if ('task' in event) {
                    const {task} = event;
                    return <button key={'task-' + task.id} onClick={() => setActiveTab('tasks')}
                      className="relative w-full rounded-2xl bg-blue-50 text-blue-900 p-4 text-left text-sm">
                      <span className="absolute top-6 -left-[23px] sm:-left-[31px] h-3 w-3 rounded-full bg-blue-500" />
                      <span className="block text-xs mb-1">Tichet deschis · {event.date?.slice(0,10)} · {TASK_STATUS_RO[task.status]}</span>
                      <b>{task.title}</b>
                    </button>;
                  }
                  const {record} = event;
                  return <div key={record.id} className="relative hardware-card p-4 sm:p-6 rounded-2xl space-y-4">
                     <span className="absolute top-6 -left-[23px] sm:-left-[31px] h-3 w-3 rounded-full bg-slate-500" />
                     <div className="flex flex-row justify-between items-start sm:items-center gap-3 sm:gap-4">
                        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                           <div className="p-2.5 sm:p-3 shrink-0 bg-slate-50 text-slate-600 rounded-xl group-hover:bg-blue-50 group-hover:text-blue-600 transition-colors">
                              <Calendar className="w-5 h-5" />
                           </div>
                           <div className="min-w-0">
                              <h4 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">{MAINTENANCE_TYPE_RO[record.type] || record.type}</h4>
                              <p className="text-[10px] font-mono font-bold text-slate-500 uppercase tracking-wide">{record.completed ? 'Efectuată' : 'Planificată'} · {record.date} DE {record.technician}</p>
                           </div>
                        </div>
                        <div className="flex items-center gap-2">
                           {record.completed && (
                             <div className="bg-emerald-50 text-emerald-600 p-2 rounded-lg">
                                <CheckCircle2 className="w-5 h-5" />
                             </div>
                           )}
                        </div>
                     </div>
                     <div className="bg-slate-50/50 p-4 sm:p-6 rounded-2xl border border-slate-100">
                        <p className="text-sm text-slate-600 font-medium leading-relaxed italic">"{record.description}"</p>
                     </div>
                  </div>;
                }) : (
                  <div className="py-12 sm:py-20 text-center bg-slate-50/50 rounded-3xl sm:rounded-[3rem] border-2 border-dashed border-slate-100 flex flex-col items-center">
                     <Wrench className="w-12 h-12 sm:w-16 sm:h-16 text-slate-100 mb-4" />
                     <p className="tech-label">Niciun istoric de service inregistrat</p>
                  </div>
                )}
             </div>
          </div>
        )}

        {activeTab === 'qr' && (
          <div className="max-w-xl mx-auto py-2 sm:py-12 animate-slide-up">
             <div className="hardware-card p-4 sm:p-12 rounded-3xl sm:rounded-[3rem] text-center space-y-6 sm:space-y-10">
                <div className="space-y-2">
                   <h3 className="text-lg sm:text-2xl font-black text-slate-900 tracking-tight">Identitate Dispozitiv</h3>
                   <p className="tech-label">Identificare unica QR</p>
                </div>
                
                <div className="bg-white p-3 sm:p-10 rounded-3xl shadow-inner border border-slate-100 inline-block mx-auto relative group max-w-full [&_canvas]:max-w-full [&_canvas]:h-auto">
                   <div className="absolute inset-0 bg-blue-600/5 opacity-0 group-hover:opacity-100 transition-opacity rounded-3xl" />
                   <React.Suspense fallback={<div className="w-60 h-60 max-w-full animate-pulse bg-slate-100 rounded-2xl" />}>
                     <LazyQRCode
                        id="device-qr-code"
                        value={getDeviceUrl(device.id)}
                        size={240}
                        level="H"
                        includeMargin={true}
                        imageSettings={{ src: "https://picsum.photos/seed/med/64/64", x: undefined, y: undefined, height: 40, width: 40, excavate: true }}
                     />
                   </React.Suspense>
                </div>

                <div className="space-y-5 sm:space-y-6">
                   <div className="flex flex-col items-center gap-2">
                      <span className="tech-label">Identificator dispozitiv</span>
                      <code className="px-4 sm:px-6 py-2 bg-slate-900 text-white rounded-xl font-mono text-xs sm:text-sm shadow-lg max-w-full break-all">{device.id}</code>
                   </div>
                   
                   <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 pt-2 sm:pt-4">
                      <button 
                        onClick={() => {
                          const canvas = document.getElementById('device-qr-code') as HTMLCanvasElement;
                          if (canvas) {
                            const url = canvas.toDataURL('image/png');
                            const link = document.createElement('a');
                            link.download = `QR-${device.serialNumber || device.id}.png`;
                            link.href = url;
                            link.click();
                          }
                        }}
                        className="flex-1 py-4 sm:py-5 bg-slate-900 text-white rounded-2xl font-bold text-[13px] tracking-normal flex items-center justify-center gap-3 hover:bg-blue-600 transition shadow-xl active:scale-95"
                      >
                        <Download className="w-5 h-5" /> Descarca QR
                      </button>
                      <button 
                        onClick={() => window.print()}
                        className="flex-1 py-4 sm:py-5 bg-slate-100 text-slate-600 rounded-2xl font-bold text-[13px] tracking-normal flex items-center justify-center gap-3 hover:bg-slate-200 transition active:scale-95"
                      >
                        <Printer className="w-5 h-5" /> Printeaza Eticheta
                      </button>
                   </div>
                </div>

                <div className="pt-6 sm:pt-8 border-t border-slate-100">
                   <p className="text-[10px] font-mono font-bold text-slate-500 leading-relaxed uppercase">
                      Scanarea acestui cod ofera acces instant la documentatia tehnica, istoricul de service si statusul operational.
                   </p>
                </div>
             </div>
          </div>
        )}

        {activeTab === 'audit' && (
          <div className="max-w-4xl mx-auto py-2 sm:py-6 space-y-5 sm:space-y-8 animate-slide-up">
            {/*
              Hartia aparatului, inaintea istoricului de modificari.
              Referatul stie pentru ce aparate a fost scris, iar documentul de
              fundamentare stie referatul pe care il sustine — deci drumul de la
              aparat la hartia lui trece prin referat, si tocmai de asta nu se
              vedea nicaieri. Pana acum, ca sa afli pe ce referat a intrat un
              aparat, trebuia cautat de mana in Financiar, numar cu numar.
            */}
            <div className="hardware-card p-4 sm:p-10 rounded-3xl">
              <div className="flex items-center gap-3 sm:gap-4 mb-6 sm:mb-8">
                <div className="p-2.5 sm:p-3 shrink-0 bg-indigo-50 text-indigo-600 rounded-xl sm:rounded-2xl shadow-sm">
                  <FileSignature className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-base sm:text-xl font-black tracking-tight text-slate-900">Dosarul achizitiei</h3>
                  <p className="tech-label mt-1">Referatele care au cerut aparatul si documentele care le sustin</p>
                </div>
                {/*
                  Legatura se putea pune numai dinspre hartie — pe referat se
                  bifau aparatele — desi intrebarea vine de cele mai multe ori
                  invers: uite aparatul, unde e hartia lui?
                */}
                {(onUpsertReferat || onUpsertFoundationDoc || onUpsertInvoice) && (
                  <button onClick={() => setLegHartii(true)}
                    className="shrink-0 px-4 py-2.5 bg-slate-100 text-slate-700 rounded-xl text-[11px] font-black uppercase tracking-wide hover:bg-slate-200 transition flex items-center gap-2">
                    <Link2 className="w-3.5 h-3.5" /> Leaga hartii
                  </button>
                )}
              </div>

              {dosar.referate.length === 0 && deADreptul.length === 0 && dosar.facturi.length === 0 ? (
                <p className="py-10 text-center text-[13px] font-bold text-slate-500 tracking-normal">
                  Aparatul nu e trecut pe niciun referat si n-are niciun document.
                  <span className="block text-[11px] font-semibold text-slate-400 mt-1">
                    Se leaga de aici, cu butonul de sus.
                  </span>
                </p>
              ) : (
                <div className="space-y-4">
                  {dosar.referate.map(r => {
                    const ale = dosar.fundamentari.filter(d => d.referatId === r.id);
                    return (
                      <div key={r.id} className="p-4 sm:p-5 bg-slate-50 border border-slate-100 rounded-2xl">
                        <div className="flex flex-wrap items-center gap-2">
                          <FileSignature className="w-4 h-4 text-indigo-600 shrink-0" />
                          <span className="text-[13px] font-black text-slate-900">{r.number || 'fara numar'}</span>
                          <span className="text-[11px] font-bold text-slate-500">{r.date}</span>
                          <span className={`px-2.5 py-0.5 rounded-lg border text-[10px] font-black uppercase tracking-wide ${
 stadiulReferatului(r) === 'gata' ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
 : stadiulReferatului(r) === 'oprit' ? 'bg-red-50 text-red-700 border-red-200'
 : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}>
                            {REFERAT_STATUS_RO[r.status] || r.status}
                          </span>
                        </div>
                        <p className="text-[14px] font-bold text-slate-800 mt-1.5 break-words">{r.subject || '—'}</p>
                        <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                          {[r.issuedBy, r.department, r.budgetArticle && `art. ${r.budgetArticle}`].filter(Boolean).join(' · ')}
                        </p>

                        {/* Documentele care sustin referatul, sub el: asa se vede
                            dintr-o privire care referat are hartia completa. */}
                        <div className="mt-3 pt-3 border-t border-slate-200 space-y-2">
                          {ale.length === 0 ? (
                            <p className="text-[11px] font-bold text-amber-700">
                              Niciun document de fundamentare pe acest referat.
                            </p>
                          ) : ale.map(d => (
                            <div key={d.id} className="flex flex-wrap items-center gap-2">
                              <FolderOpen className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              <span className="text-[12px] font-black text-slate-800">{d.number || 'fara numar'}</span>
                              <span className="text-[11px] font-bold text-slate-500">
                                {FOUNDATION_DOC_RO[normaliseFoundationType(d.type)]} · {d.date}
                              </span>
                              <span className="text-[12px] font-semibold text-slate-600 break-words min-w-0">
                                {d.subject || d.element || ''}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}

                  {/* Facturile, la capatul drumului: referatul cere, documentul
                      angajeaza, factura plateste. */}
                  {dosar.facturi.length > 0 && (
                    <div className="p-4 sm:p-5 bg-slate-50 border border-slate-100 rounded-2xl">
                      <p className="text-[11px] font-black uppercase tracking-wide text-slate-500">
                        Facturi
                      </p>
                      <div className="mt-2.5 space-y-2">
                        {dosar.facturi.map(f => (
                          <div key={f.id} className="flex flex-wrap items-center gap-2">
                            <Receipt className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <span className="text-[12px] font-black text-slate-800">{f.invoiceNumber || 'fara numar'}</span>
                            <span className="text-[11px] font-bold text-slate-500">{f.issueDate}</span>
                            <span className="text-[12px] font-semibold text-slate-600 break-words min-w-0">
                              {f.supplier || ''}
                            </span>
                            <span className="text-[12px] font-black text-slate-900 ml-auto whitespace-nowrap">
                              {(f.amount || 0).toLocaleString('ro-RO', { maximumFractionDigits: 2 })} {f.currency || 'RON'}
                              {(f.deviceIds || []).length > 1 && (
                                <span className="text-[10px] font-bold text-slate-500">
                                  {' '}· pe {(f.deviceIds || []).length} aparate
                                </span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Documentele legate de-a dreptul: cele care nu pornesc de la
                      niciun referat, cum sunt alocarile lunare pe un contract. */}
                  {deADreptul.length > 0 && (
                    <div className="p-4 sm:p-5 bg-slate-50 border border-slate-100 rounded-2xl">
                      <p className="text-[11px] font-black uppercase tracking-wide text-slate-500">
                        Legate de-a dreptul de aparat
                      </p>
                      <div className="mt-2.5 space-y-2">
                        {deADreptul.map(d => (
                          <div key={d.id} className="flex flex-wrap items-center gap-2">
                            <FolderOpen className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <span className="text-[12px] font-black text-slate-800">{d.number || 'fara numar'}</span>
                            <span className="text-[11px] font-bold text-slate-500">
                              {FOUNDATION_DOC_RO[normaliseFoundationType(d.type)]} · {d.date}
                            </span>
                            <span className="text-[12px] font-semibold text-slate-600 break-words min-w-0">
                              {d.subject || d.element || ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="hardware-card p-4 sm:p-10 rounded-3xl">
              <div className="flex items-center gap-3 sm:gap-4 mb-6 sm:mb-8">
                <div className="p-2.5 sm:p-3 shrink-0 bg-blue-50 text-blue-600 rounded-xl sm:rounded-2xl shadow-sm"><Clock className="w-5 h-5 sm:w-6 sm:h-6" /></div>
                <div className="min-w-0">
                  <h3 className="text-base sm:text-xl font-black tracking-tight text-slate-900">Istoric Modificari</h3>
                  <p className="tech-label mt-1">Cine a modificat acest dispozitiv si cand</p>
                </div>
              </div>
              {(() => {
                const deviceAudit = modificari;
                if (deviceAudit.length === 0) {
                  return <p className="py-12 text-center text-[13px] font-bold text-slate-500 tracking-normal">Nicio modificare inregistrata pentru acest dispozitiv</p>;
                }
                return (
                  <div className="space-y-3">
                    {deviceAudit.slice(0, 50).map(e => (
                      <div key={e.id} className="flex items-start gap-3 sm:gap-4 p-3 sm:p-4 bg-slate-50/70 rounded-2xl border border-slate-100">
                        <div className={`p-2 rounded-xl shrink-0 mt-0.5 ${e.action === 'delete' ? 'bg-red-50 text-red-500' : e.action === 'create' ? 'bg-emerald-50 text-emerald-600' : 'bg-blue-50 text-blue-600'}`}>
                          {e.action === 'delete' ? <Trash2 className="w-4 h-4" /> : e.action === 'create' ? <Plus className="w-4 h-4" /> : <Edit2 className="w-4 h-4" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-slate-900">
                            {e.action === 'create' ? 'Creat' : e.action === 'delete' ? 'Sters' : 'Modificat'} de <span className="text-blue-600">{e.userName}</span>
                          </p>
                          {e.details && <p className="text-[11px] font-medium text-slate-500 mt-0.5 break-words">{e.details}</p>}
                          {/* On phones the timestamp sits under the text instead of squeezing it */}
                          <p className="sm:hidden text-[10px] font-mono font-bold text-slate-500 mt-1">
                            {new Date(e.timestamp).toLocaleString('ro-RO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                          </p>
                        </div>
                        <p className="hidden sm:block text-[10px] font-mono font-bold text-slate-500 shrink-0">
                          {new Date(e.timestamp).toLocaleString('ro-RO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </div>

      {legHartii && (
        <AlegeHartiile
          device={device}
          referate={referate}
          docs={foundationDocs}
          facturi={invoices}
          onSchimbaReferat={(r, legat) => {
            // Se salveaza pe loc, si fereastra ramane deschisa: de obicei se
            // bifeaza mai multe hartii odata.
            const ids = new Set(r.deviceIds || []);
            if (legat) ids.add(device.id); else ids.delete(device.id);
            onUpsertReferat?.({ ...r, deviceIds: [...ids], updated_at: new Date().toISOString() });
          }}
          onSchimbaDocument={(d, legat) => {
            const ids = new Set(d.deviceIds || []);
            if (legat) ids.add(device.id); else ids.delete(device.id);
            onUpsertFoundationDoc?.({ ...d, deviceIds: ids.size ? [...ids] : undefined,
                                      updated_at: new Date().toISOString() });
          }}
          onSchimbaFactura={onUpsertInvoice ? (f, legat) => {
            const ids = new Set(f.deviceIds || []);
            if (legat) ids.add(device.id); else ids.delete(device.id);
            onUpsertInvoice({ ...f, deviceIds: [...ids], updated_at: new Date().toISOString() });
          } : undefined}
          onInchide={() => setLegHartii(false)}
        />
      )}

      {showDocCapture && (
        <React.Suspense fallback={null}>
          <CameraDocCapture
            title={`Scaneaza — ${device.name}`}
            onCapture={handleScannedDoc}
            onClose={() => setShowDocCapture(false)}
          />
        </React.Suspense>
      )}

      {viewingFile && (
        <React.Suspense fallback={null}>
          <FileViewer
            file={viewingFile}
            onDownload={downloadFile}
            onClose={() => setViewingFile(null)}
          />
        </React.Suspense>
      )}

      {isStandalone && (
        <div className="p-6 sm:p-8 bg-slate-900 text-white flex flex-col items-center gap-4 text-center">
           <div className="flex items-center gap-3">
              <LogoTile className="p-2 rounded-lg" markClassName="w-5 h-5" />
              <h1 className="text-lg font-black tracking-tight text-white">Biomedic</h1>
           </div>
           <p className="text-xs text-slate-500 font-medium max-w-xs">
              Aceasta este o vizualizare individuala a dispozitivului. Pentru administrarea intregului parc de echipamente, accesati aplicatia principala.
           </p>
           <a 
              href={getAppBaseUrl()}
              className="mt-2 px-6 py-3 bg-white/10 hover:bg-white/20 text-white rounded-xl font-black text-[10px] uppercase tracking-wide transition-all border border-white/10"
           >
              Deschide Aplicatia Completa
           </a>
        </div>
      )}
    </div>
  );
};

/**
 * Un termen, cu cate zile mai are.
 *
 * Data singura nu spune nimic: "12.03.2026" cere socoteala in cap de fiecare
 * data. Aici scrie si daca a trecut, si peste cat timp vine.
 */
const TermenRow = ({ eticheta, data, gol, detaliu, greuCandLipseste, neconfirmat, notaNeconfirmat, trecut }: {
  eticheta: string; data?: string; gol: string; detaliu?: string; greuCandLipseste?: boolean;
  /* Data exista, dar nimic n-o sustine — se arata, nu se numara. */
  neconfirmat?: boolean; notaNeconfirmat?: string;
  /**
   * O data care e trecuta prin firea ei, nu un termen.
   *
   * Punerea in functiune e intotdeauna in urma. Numarata ca termen, ar iesi
   * rosie si ar scrie "expirat de patru sute de zile" pe un aparat perfect
   * sanatos. Ce spune ea de fapt e de cat timp e aparatul in exploatare — si
   * asta se citeste in ani, nu in zile.
   */
  trecut?: boolean;
}) => {
  const zile = data && !Number.isNaN(Date.parse(data))
    ? Math.ceil((new Date(`${data}T00:00:00`).getTime()
      - new Date(new Date().toISOString().split('T')[0] + 'T00:00:00').getTime()) / 86400000)
    : null;
  const numara = zile !== null && !neconfirmat && !trecut;
  /** De cat timp, in cuvinte, pentru o data din urma. */
  const vechime = (z: number) => {
    const luni = Math.max(0, Math.round(z / 30.44));
    if (luni < 1) return 'de zilele astea';
    if (luni < 12) return `de ${luni} ${luni === 1 ? 'luna' : 'luni'}`;
    const ani = Math.floor(luni / 12), rest = luni % 12;
    return `de ${ani} ${ani === 1 ? 'an' : 'ani'}${rest ? ` si ${rest} ${rest === 1 ? 'luna' : 'luni'}` : ''}`;
  };
  const ton = !numara
    ? (greuCandLipseste && zile === null ? 'bg-amber-50 border-amber-200 text-amber-800'
       : 'bg-slate-50 border-slate-200 text-slate-500')
    : zile! < 0 ? 'bg-red-50 border-red-200 text-red-800'
    : zile! <= 45 ? 'bg-amber-50 border-amber-200 text-amber-800'
    : 'bg-emerald-50 border-emerald-200 text-emerald-800';
  return (
    <div className={`px-4 py-3 rounded-2xl border ${ton}`}>
      <p className="text-[10px] font-black uppercase tracking-wide opacity-70">{eticheta}</p>
      <p className="text-[14px] font-black mt-0.5">
        {data || gol}
        {numara && (
          <span className="text-[11px] font-bold ml-2 opacity-80">
            {zile! < 0 ? `expirat de ${-zile!} zile` : zile === 0 ? 'expira azi' : `peste ${zile} zile`}
          </span>
        )}
        {trecut && zile !== null && zile <= 0 && (
          <span className="text-[11px] font-bold ml-2 opacity-80">in functiune {vechime(-zile)}</span>
        )}
      </p>
      {neconfirmat && notaNeconfirmat && (
        <p className="text-[11px] font-semibold opacity-80 mt-1 leading-snug">{notaNeconfirmat}</p>
      )}
      {detaliu && <p className="text-[11px] font-bold opacity-70 mt-0.5 truncate">{detaliu}</p>}
    </div>
  );
};

/**
 * Gramezile arhivei, in ordinea in care stau pe ecran.
 *
 * Aceeasi lista sta si in spatele alegerii de la incarcare, si in spatele
 * mutarii unei hartii dintr-o gramada in alta: altfel s-ar fi despartit incet,
 * iar un fel nou de document ar fi aparut la incarcare si nu si la mutare.
 */
const GRAMEZI: {
  tip: DeviceFile['type'];
  /** Ce tine gramada. "Alte documente" tine doua feluri deodata. */
  tipuri: DeviceFile['type'][];
  titlu: string;
  /** Cum se cheama la incarcare, unde se alege dintr-o lista. */
  laIncarcare?: string;
  dunga: string;
  culoare?: string;
  gol: string;
  /** Se arata numai cand are ceva in ea. */
  doarCuFisiere?: boolean;
  lat?: boolean;
}[] = [
  { tip: 'manual', tipuri: ['manual'], titlu: 'Manuale Tehnice', laIncarcare: 'Manual Tehnic',
    dunga: 'bg-blue-600', gol: 'Niciun manual' },
  { tip: 'report', tipuri: ['report'], titlu: 'Rapoarte Service', laIncarcare: 'Raport Service',
    dunga: 'bg-emerald-500', culoare: 'emerald', gol: 'Niciun raport' },
  { tip: 'metrologie', tipuri: ['metrologie'], titlu: 'Buletine de verificare', laIncarcare: 'Buletin de verificare',
    dunga: 'bg-indigo-500', culoare: 'indigo', gol: 'Niciun buletin' },
  { tip: 'service', tipuri: ['service'], titlu: 'Documente Service', laIncarcare: 'Document Service',
    dunga: 'bg-amber-500', gol: 'Niciun document de service' },
  { tip: 'achizitie', tipuri: ['achizitie'], titlu: 'Documente Achizitie', laIncarcare: 'Document Achizitie',
    dunga: 'bg-indigo-500', gol: 'Niciun document de achizitie' },
  { tip: 'other', tipuri: ['other', 'image'], titlu: 'Alte Documente', laIncarcare: 'Alt Document',
    dunga: 'bg-slate-400', gol: 'Niciun alt document', doarCuFisiere: true, lat: true },
];

/** Ce se vede intr-o gramada goala. */
const ICOANE_GRAMEZI: Record<string, React.ReactNode> = {
  manual: <BookOpen className="w-10 h-10 text-slate-500 mb-3" />,
  report: <FileText className="w-10 h-10 text-slate-500 mb-3" />,
  metrologie: <ShieldCheck className="w-10 h-10 text-slate-500 mb-3" />,
  service: <Wrench className="w-10 h-10 text-slate-500 mb-3" />,
  achizitie: <Box className="w-10 h-10 text-slate-500 mb-3" />,
  other: <FileText className="w-10 h-10 text-slate-500 mb-3" />,
};

/** Ce se pune in dataTransfer cand o hartie e trasa dintr-o gramada in alta. */
const FEL_TRAS = 'application/x-biomedic-fisier';

// Display labels for internal file type values — the stored values stay unchanged
const FILE_TYPE_LABELS: Record<DeviceFile['type'], string> = {
  manual: 'Manual',
  report: 'Raport',
  service: 'Service',
  achizitie: 'Achizitie',
  metrologie: 'Metrologie',
  image: 'Imagine',
  other: 'Altele',
};

/**
 * Termenul gramezii: ce spune hartia in vigoare din ea.
 *
 * Statea numai pe hartia scanata. Ca sa afli pana cand tine buletinul, trebuia
 * deschis documentul — si se deschidea cand se gandea cineva sa se uite.
 *
 * Teancul de buletine vechi ramane in gramada, fiecare cu termenul lui scris pe
 * cartonas: istoricul verificarilor se citeste asa, dintr-o data. Sus se scrie
 * numai cel care tine acum.
 */
const TermenulGramezii = React.memo(({ fisiere }: { fisiere: DeviceFile[] }) => {
  const ultim = hartiaInVigoare(fisiere);
  const termen = valabilitatea(ultim?.validUntil);
  if (!ultim || !termen) return null;
  return (
    <div aria-label="Termenul hartiilor din gramada"
      className={`mx-2 px-3 py-2 rounded-xl border flex items-center gap-2 ${CULORI_VALABILITATE[termen.stare]}`}>
      <ShieldCheck className="w-4 h-4 shrink-0" />
      <p className="text-[11px] font-black uppercase tracking-wide">{termen.text}</p>
      <p className="text-[10px] font-bold opacity-70 truncate ml-auto" title={ultim.name}>
        dupa {ultim.name}
      </p>
    </div>
  );
});

/**
 * O gramada din arhiva: capul ei, termenul din ea si hartiile.
 *
 * Cele sase gramezi erau scrise de sase ori, cu aceleasi douazeci de randuri
 * schimbate din loc in loc. Scrise o data, mutarea unei hartii dintr-una in
 * alta se face si ea o data, si nu ramane o gramada in urma.
 *
 * Aici cade hartia trasa cu mouse-ul. Se primeste numai ce vine dinauntru —
 * fisierele trase de pe calculator au drumul lor, prin butonul de incarcare —
 * si se vede unde cade: gramada se aprinde cat timb hartia pluteste peste ea.
 */
const Gramada: React.FC<{
  fel: typeof GRAMEZI[number];
  fisiere: DeviceFile[];
  onMuta: (fileId: string, tip: DeviceFile['type']) => void;
  copil: (f: DeviceFile) => React.ReactNode;
  iconGol: React.ReactNode;
}> = ({ fel, fisiere, onMuta, copil, iconGol }) => {
  const [deasupra, setDeasupra] = useState(false);
  const aleMele = fisiere.filter(f => fel.tipuri.includes(f.type));
  if (fel.doarCuFisiere && aleMele.length === 0) return null;

  const aleNoastre = (e: React.DragEvent) => e.dataTransfer.types.includes(FEL_TRAS);

  return (
    <div
      className={`space-y-4 sm:space-y-6 rounded-3xl transition ${fel.lat ? 'lg:col-span-2' : ''} ${
        deasupra ? 'ring-2 ring-blue-500 ring-offset-4 ring-offset-white' : ''
      }`}
      onDragOver={e => { if (aleNoastre(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDeasupra(true); } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDeasupra(false); }}
      onDrop={e => {
        if (!aleNoastre(e)) return;
        e.preventDefault();
        setDeasupra(false);
        const id = e.dataTransfer.getData(FEL_TRAS);
        if (id) onMuta(id, fel.tip);
      }}
    >
      <div className="flex items-center justify-between px-2">
        <div className="flex items-center gap-3">
          <div className={`w-2 h-6 rounded-full ${fel.dunga}`} />
          <h4 className="tech-label text-slate-900">{fel.titlu}</h4>
        </div>
        <span className="tech-label text-slate-500">{aleMele.length} fisiere</span>
      </div>
      <TermenulGramezii fisiere={aleMele} />
      <div className={fel.lat ? 'grid grid-cols-1 lg:grid-cols-2 gap-4' : 'space-y-3 sm:space-y-4'}>
        {aleMele.length > 0 ? aleMele.map(copil) : (
          <div className={`py-8 sm:py-12 hardware-card rounded-3xl sm:rounded-[2rem] border-dashed flex flex-col items-center justify-center transition ${
            deasupra ? 'border-blue-400 opacity-100' : 'border-slate-200 opacity-50'
          }`}>
            {iconGol}
            <p className="tech-label">{deasupra ? 'Lasa hartia aici' : fel.gol}</p>
          </div>
        )}
      </div>
    </div>
  );
};

/** Cum arata un termen: verde cat mai e timp, chihlimbar cand se apropie, rosu dupa. */
const CULORI_VALABILITATE: Record<string, string> = {
  valabil: 'bg-emerald-50 border-emerald-200 text-emerald-700',
  aproape: 'bg-amber-50 border-amber-200 text-amber-800',
  expirat: 'bg-red-50 border-red-200 text-red-700',
};

const FileCard = React.memo(({ file, color = 'blue', onView, onDownload, onDelete, onLink, onValabilitate, onMuta, alteAparate = [] }: any) => {
  /* Termenul se scrie si dupa ce hartia a fost incarcata: cele vechi n-ar fi
     avut altfel de unde sa-l capete. */
  const [scriuTermenul, setScriuTermenul] = React.useState(false);
  /* Mutarea, pentru cine n-are mouse: pe telefon nu se trage nimic nicaieri. */
  const [aleg, setAleg] = React.useState(false);
  useEscape(() => setAleg(false), aleg);
  const termen = valabilitatea(file.validUntil);

  return (
  <>
  <div
    draggable={!!onMuta}
    onDragStart={e => {
      if (!onMuta) return;
      e.dataTransfer.setData(FEL_TRAS, file.id);
      e.dataTransfer.effectAllowed = 'move';
    }}
    className={`hardware-card p-5 rounded-[1.5rem] hover:shadow-xl hover:shadow-slate-200/50 transition-all group relative overflow-hidden ${
      onMuta ? 'cursor-grab active:cursor-grabbing' : ''
    }`}>
    <div className={`absolute top-0 left-0 w-1 h-full bg-${color}-600`} />
    <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
       <div className="flex items-center gap-3 sm:gap-4 min-w-0">
         <div className={`p-3 rounded-xl bg-${color}-50 text-${color}-600 shadow-sm shrink-0`}>
            {file.type === 'manual' ? <BookOpen className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
         </div>
         <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1 min-w-0">
               {/*
                 Insigna felului e si drumul catre alta gramada. Tragerea cu
                 mouse-ul e mai scurta, dar nu exista pe telefon — iar hartiile
                 se pun in aplicatie tocmai de pe telefon, in sectie.
               */}
               <button type="button" disabled={!onMuta} onClick={() => setAleg(true)}
                 title={onMuta ? 'Muta in alta gramada' : undefined}
                 aria-label={onMuta ? `Muta ${file.name} in alta gramada` : undefined}
                 className={`px-2 py-0.5 rounded-[4px] text-[10px] font-black uppercase tracking-wide border shrink-0 bg-${color}-50 border-${color}-100 text-${color}-700 ${
                   onMuta ? 'hover:brightness-95 cursor-pointer' : ''
                 }`}>
                 {FILE_TYPE_LABELS[file.type as DeviceFile['type']] || file.type}
               </button>
               <span className="text-[10px] font-mono font-bold text-slate-500 truncate">{file.dateAdded}</span>
            </div>
            <h4 className="text-xs font-black text-slate-900 truncate pr-2 group-hover:text-blue-600 transition-colors uppercase tracking-tight">{file.name}</h4>
            {alteAparate.length > 0 && (
              <p className="text-[10px] font-bold text-indigo-600 truncate mt-0.5"
                 title={alteAparate.map((d: any) => `${d.name}${d.serialNumber ? ` (${d.serialNumber})` : ''}`).join('\n')}>
                <Layers className="w-3 h-3 inline -mt-0.5 mr-1" />
                si pe {alteAparate.length} {alteAparate.length === 1 ? 'alt aparat' : 'alte aparate'}
              </p>
            )}
            {onValabilitate && (scriuTermenul ? (
              <div className="mt-1 w-[150px]">
                <CampData
                  autoFocus
                  value={file.validUntil || ''}
                  onChange={(iso: string) => onValabilitate(iso)}
                  onIesire={() => setScriuTermenul(false)}
                  eticheta={`Valabil pana la, pentru ${file.name}`}
                  className="w-full px-2 py-1 bg-white border-2 border-blue-400 rounded-lg text-[11px] font-bold outline-none"
                />
              </div>
            ) : termen ? (
              <button type="button" onClick={() => setScriuTermenul(true)}
                title="Apasa ca sa schimbi termenul"
                className={`mt-1 px-2 py-0.5 rounded-[4px] border text-[10px] font-black uppercase tracking-wide ${CULORI_VALABILITATE[termen.stare]}`}>
                {termen.text}
              </button>
            ) : (
              <button type="button" onClick={() => setScriuTermenul(true)}
                className="mt-1 px-2 py-0.5 rounded-[4px] border border-dashed border-slate-300 text-[10px] font-bold uppercase tracking-wide text-slate-400 hover:text-slate-700 hover:border-slate-400 transition">
                + termen
              </button>
            ))}
         </div>
       </div>
       {/* Actions drop to their own full-width row on phones so the file name keeps its space */}
       <div className={`grid ${onLink ? 'grid-cols-4' : 'grid-cols-3'} sm:flex sm:items-center gap-2 sm:gap-1.5 sm:shrink-0`}>
          {onLink && (
            <button onClick={onLink}
              className="flex items-center justify-center py-3 sm:p-3 bg-slate-50 border border-slate-200 text-slate-500 hover:text-white hover:bg-indigo-600 hover:border-indigo-600 rounded-xl transition active:scale-90"
              title="Pune acelasi document si pe alte aparate — se tine o singura data"
              aria-label="Pune documentul si pe alte aparate"><Layers className="w-5 h-5" /></button>
          )}
          <button onClick={onView} className="flex items-center justify-center py-3 sm:p-3 bg-slate-50 border border-slate-200 text-slate-500 hover:text-white hover:bg-blue-600 hover:border-blue-600 rounded-xl transition active:scale-90" title="Vizualizeaza" aria-label="Vizualizeaza"><Eye className="w-5 h-5" /></button>
          <button onClick={onDownload} className="flex items-center justify-center py-3 sm:p-3 bg-slate-50 border border-slate-200 text-slate-500 hover:text-white hover:bg-emerald-600 hover:border-emerald-600 rounded-xl transition active:scale-90" title="Descarca" aria-label="Descarca"><Download className="w-5 h-5" /></button>
          <button onClick={onDelete} className="flex items-center justify-center py-3 sm:p-3 bg-slate-50 border border-slate-200 text-slate-500 hover:text-white hover:bg-red-600 hover:border-red-600 rounded-xl transition active:scale-90" title="Sterge" aria-label="Sterge"><Trash2 className="w-5 h-5" /></button>
       </div>
    </div>
  </div>
  {/*
    Alegerea gramezii sta intr-o fereastra, nu intr-o lista agatata de insigna:
    cartonasul e scund si isi taie ce iese din el, iar pe telefon o lista de
    doisprezece pixeli inaltime nu se nimereste cu degetul.
  */}
  {aleg && onMuta && (
    <Portal>
      <div className="fixed inset-0 z-[620] scrim flex items-end sm:items-center justify-center p-0 sm:p-4"
        onMouseDown={e => { if (e.target === e.currentTarget) setAleg(false); }}>
        <div role="dialog" aria-modal="true" aria-label="Muta documentul"
          className="hardware-card w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl p-5 sm:p-6 animate-slide-up">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div className="min-w-0">
              <h3 className="text-lg font-black text-slate-900 tracking-tight">Muta documentul</h3>
              <p className="text-[12px] font-semibold text-slate-500 mt-0.5 truncate">{file.name}</p>
            </div>
            <button onClick={() => setAleg(false)} aria-label="Inchide"
              className="p-2.5 bg-slate-50 text-slate-500 hover:text-slate-900 rounded-xl transition shrink-0">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="space-y-2">
            {GRAMEZI.filter(g => !g.tipuri.includes(file.type)).map(g => (
              <button key={g.tip} type="button"
                onClick={() => { setAleg(false); onMuta(g.tip); }}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl border-2 border-slate-200 bg-slate-50 hover:border-slate-300 text-left transition">
                <span className={`w-1.5 h-5 rounded-full shrink-0 ${g.dunga}`} />
                <span className="text-[13px] font-bold text-slate-800">{g.titlu}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </Portal>
  )}
  </>
  );
});

/**
 * Un buton din randul de actiuni al fisei.
 *
 * Pe telefon poarta forma scurta: cu "Adauga interventie" scris intreg, cele
 * cinci actiuni cadeau pe patru randuri si impingeau fisa aparatului sub
 * marginea ecranului.
 */
const ActiuneFisa = React.memo(({ icon, text, scurt, onClick, busy }: {
  icon: React.ReactNode; text: string; scurt: string; onClick: () => void; busy?: boolean;
}) => (
  <button
    onClick={onClick}
    disabled={busy}
    aria-label={text}
    className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl text-[13px] font-semibold hover:border-blue-300 hover:text-blue-700 transition active:scale-95 disabled:opacity-50"
  >
    {busy ? <Loader2 className="w-4 h-4 shrink-0 animate-spin" /> : icon}
    <span className="sm:hidden">{scurt}</span>
    <span className="hidden sm:inline">{text}</span>
  </button>
));

const TabButton = React.memo(({ active, onClick, icon, label, shortLabel }: any) => (
  <button
    onClick={onClick}
    aria-pressed={active}
    className={`flex items-center justify-center flex-col sm:flex-row gap-1 sm:gap-2 rounded-xl py-3 min-w-0 text-[11px] sm:text-[13px] font-semibold transition-colors ${active ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-blue-50'}`}
  >
    {icon}
    <span className="sm:hidden truncate max-w-full">{shortLabel || label}</span>
    <span className="hidden sm:inline">{label}</span>

  </button>
));

/*
 * Un camp din fisa aparatului.
 *
 * Fiecare valoare statea intr-o caseta plina — seria si numarul de inventar
 * chiar in casete negre — asa ca o fisa care doar se citeste arata ca un
 * formular gata de completat, si zece campuri faceau zece dreptunghiuri. Acum
 * eticheta sta deasupra, valoarea sub ea, si intre campuri e o linie subtire:
 * se citeste ca o fisa, nu ca un formular.
 */
const InfoRow = React.memo(({ label, value, badge }: any) => (
  <div className="py-2.5 border-b border-slate-100 last:border-b-0">
    <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">{label}</span>
    <p className={`mt-0.5 text-[15px] text-slate-900 break-words ${badge ? 'font-mono font-bold' : 'font-semibold'}`}>
      {value}
    </p>
  </div>
));

const DeviceCostCard = React.memo(({ device, invoices, bani, dosar, contracte = [] }: {
  device: MedicalDevice; invoices: Invoice[]; bani?: BaniiAparatului;
  dosar?: DosarulAparatului; contracte?: Contract[];
}) => {
  const deviceInvoices = invoices.filter(inv => (inv.deviceIds || []).includes(device.id));
  const contracts = contracteleAparatului(device, contracte);
  /*
   * Ce rand e desfacut.
   *
   * Randurile aratau numai cate hartii sunt si cat fac la un loc — "Facturi (3)"
   * si o suma. Dar intrebarea care urmeaza e intotdeauna "care trei?", si
   * raspunsul statea sub alt tab. Acum randul se apasa si se desface sub el,
   * fara sa se piarda locul din pagina.
   */
  const [desfacut, setDesfacut] = useState<'facturi' | 'referate' | 'documente' | 'contracte' | null>(null);
  const comuta = (care: 'facturi' | 'referate' | 'documente' | 'contracte') =>
    setDesfacut(p => (p === care ? null : care));

  // Sum invoice costs grouped by currency; each invoice's cost is split across its devices
  const byCurrency = new Map<string, number>();
  deviceInvoices.forEach(inv => {
    const share = inv.deviceIds.length > 0 ? inv.amount / inv.deviceIds.length : inv.amount;
    byCurrency.set(inv.currency, (byCurrency.get(inv.currency) || 0) + share);
  });
  const contractsAnnual = contracts.reduce((s, c) => s + (c.annualCost || 0), 0);
  const fmt = (n: number) => n.toLocaleString('ro-RO', { maximumFractionDigits: 2 });

  return (
    <div className="hardware-card p-5 sm:p-8 rounded-3xl">
      <div className="flex items-center gap-3 mb-6">
        <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl"><Wallet className="w-5 h-5" /></div>
        <h3 className="text-sm font-black tracking-tight text-slate-900">Costuri Asociate</h3>
      </div>
      <div className="space-y-3">
        <div>
          <button type="button" onClick={() => comuta('facturi')} disabled={deviceInvoices.length === 0}
            aria-expanded={desfacut === 'facturi'}
            className={`w-full flex items-center justify-between p-4 rounded-2xl transition ${
 deviceInvoices.length === 0 ? 'bg-slate-50 cursor-default'
 : desfacut === 'facturi' ? 'bg-slate-100' : 'bg-slate-50 hover:bg-slate-100'
            }`}>
            <div className="flex items-center gap-3">
              <Receipt className="w-4 h-4 text-slate-500" />
              <span className="text-[10px] font-black text-slate-500 uppercase tracking-wide">Facturi ({deviceInvoices.length})</span>
              {deviceInvoices.length > 0 && (
                <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${desfacut === 'facturi' ? 'rotate-180' : ''}`} />
              )}
            </div>
            <div className="text-right">
              {byCurrency.size === 0 ? (
                <span className="text-sm font-black text-slate-500">—</span>
              ) : (
                Array.from(byCurrency.entries()).map(([cur, total]) => (
                  <p key={cur} className="text-sm font-black text-slate-900">{fmt(total)} <span className="text-[10px] text-slate-500">{cur}</span></p>
                ))
              )}
            </div>
          </button>
          {desfacut === 'facturi' && (
            <div className="mt-2 space-y-1.5 px-1">
              {/* Numarul si suma pe un rand, furnizorul si data pe al doilea:
                  coloana e ingusta, si pe un singur rand furnizorul iesea taiat
                  dupa patru litere. */}
              {deviceInvoices.map(f => (
                <div key={f.id} className="py-1.5 border-b border-slate-100 last:border-b-0">
                  <div className="flex items-baseline gap-2">
                    <span className="text-[12px] font-black text-slate-800 shrink-0">{f.invoiceNumber || 'fara numar'}</span>
                    <span className="text-[12px] font-black text-slate-900 ml-auto shrink-0">
                      {fmt(f.amount || 0)} {f.currency || 'RON'}
                    </span>
                  </div>
                  <p className="text-[11px] font-semibold text-slate-500 break-words">
                    {[f.supplier, f.issueDate].filter(Boolean).join(' · ')}
                  </p>
                  {/* Cat ii revine aparatului din ea, cand factura e pe mai
                      multe: altfel cifra de sus n-ar da suma randurilor. */}
                  {(f.deviceIds || []).length > 1 && (
                    <p className="text-[10px] font-bold text-slate-500">
                      {fmt((f.amount || 0) / (f.deviceIds || []).length)} {f.currency || 'RON'} pe aparatul asta
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
        <div>
          <button type="button" onClick={() => comuta('contracte')} disabled={contracts.length === 0}
            aria-expanded={desfacut === 'contracte'}
            className={`w-full flex items-center justify-between p-4 rounded-2xl transition ${
 contracts.length === 0 ? 'bg-slate-50 cursor-default'
 : desfacut === 'contracte' ? 'bg-slate-100' : 'bg-slate-50 hover:bg-slate-100'
            }`}>
            <div className="flex items-center gap-3">
              <ShieldCheck className="w-4 h-4 text-slate-500" />
              <span className="text-[10px] font-black text-slate-500 uppercase tracking-wide">Contracte / an ({contracts.length})</span>
              {contracts.length > 0 && (
                <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${desfacut === 'contracte' ? 'rotate-180' : ''}`} />
              )}
            </div>
            <span className="text-sm font-black text-slate-900">{contractsAnnual > 0 ? fmt(contractsAnnual) : '—'}</span>
          </button>
          {desfacut === 'contracte' && (
            <div className="mt-2 space-y-1.5 px-1">
              {contracts.map(c => {
                const zile = c.endDate && !Number.isNaN(Date.parse(c.endDate))
                  ? Math.ceil((new Date(`${c.endDate}T00:00:00`).getTime() - Date.now()) / 86400000)
                  : null;
                return (
                  <div key={c.id || c.contractNumber} className="py-1.5 border-b border-slate-100 last:border-b-0">
                    {/* Numarul scris ca atare, nu doar pus acolo: pe hartie se
                        cheama "Nr. ctr.", si dupa el se cauta contractul. */}
                    <div className="flex items-baseline gap-2">
                      <span className="text-[12px] font-black text-slate-800 shrink-0">
                        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">Nr. ctr. </span>
                        {c.contractNumber || 'fara numar'}
                      </span>
                      <span className="text-[12px] font-black text-slate-900 ml-auto shrink-0">
                        {c.annualCost ? `${fmt(c.annualCost)} / an` : '—'}
                      </span>
                    </div>
                    {/* Perioada intreaga, nu doar capatul ei: un contract inceput
                        anul trecut si unul inceput luna trecuta se termina la fel
                        de departe, dar nu inseamna acelasi lucru. */}
                    {(c.startDate || c.endDate) && (
                      <p className="text-[11px] font-bold text-slate-600">
                        Valabil {[c.startDate, c.endDate].filter(Boolean).join(' — ')}
                      </p>
                    )}
                    {c.provider && (
                      <p className="text-[11px] font-semibold text-slate-500 break-words">{c.provider}</p>
                    )}
                    {/* Contractul expirat nu se ascunde, se spune: un aparat pe
                        care crezi ca-l acopera un contract mort e mai rau decat
                        unul despre care stii ca nu e acoperit. */}
                    {zile !== null && zile < 0 && (
                      <p className="text-[10px] font-black uppercase tracking-wide text-red-600">
                        expirat de {-zile} zile
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/*
          Banii din hartii, pe doua randuri.
          Referatul spune cat s-a estimat, documentul de fundamentare cat s-a
          angajat: sunt aceiasi bani vazuti in doua momente ale aceleiasi
          achizitii, si adunati ar iesi de doua ori cat trebuie.
        */}
        {bani && (bani.cateReferate > 0 || bani.cateDocumente > 0) && (
          <>
            <div>
              <button type="button" onClick={() => comuta('referate')} disabled={bani.cateReferate === 0}
                aria-expanded={desfacut === 'referate'}
                className={`w-full flex items-center justify-between p-4 rounded-2xl transition ${
 bani.cateReferate === 0 ? 'bg-slate-50 cursor-default'
 : desfacut === 'referate' ? 'bg-slate-100' : 'bg-slate-50 hover:bg-slate-100'
                }`}>
                <div className="flex items-center gap-3">
                  <FileSignature className="w-4 h-4 text-slate-500" />
                  <span className="text-[10px] font-black text-slate-500 uppercase tracking-wide">
                    Estimat, referate ({bani.cateReferate})
                  </span>
                  {bani.cateReferate > 0 && (
                    <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${desfacut === 'referate' ? 'rotate-180' : ''}`} />
                  )}
                </div>
                <div className="text-right">
                  {bani.estimat.size === 0 ? <span className="text-sm font-black text-slate-500">—</span>
                    : [...bani.estimat.entries()].map(([cur, t]) => (
                      <p key={cur} className="text-sm font-black text-slate-900">
                        {fmt(t)} <span className="text-[10px] text-slate-500">{cur}</span>
                      </p>
                    ))}
                </div>
              </button>
              {desfacut === 'referate' && dosar && (
                <div className="mt-2 space-y-1.5 px-1">
                  {dosar.referate.map(r => (
                    <div key={r.id} className="py-1.5 border-b border-slate-100 last:border-b-0">
                      <span className="text-[12px] font-black text-slate-800">{r.number || 'fara numar'}</span>
                      <p className="text-[11px] font-semibold text-slate-500 break-words">
                        {[r.subject, r.date].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <button type="button" onClick={() => comuta('documente')} disabled={bani.cateDocumente === 0}
                aria-expanded={desfacut === 'documente'}
                className={`w-full flex items-center justify-between p-4 rounded-2xl transition ${
 bani.cateDocumente === 0 ? 'bg-slate-50 cursor-default'
 : desfacut === 'documente' ? 'bg-slate-100' : 'bg-slate-50 hover:bg-slate-100'
                }`}>
                <div className="flex items-center gap-3">
                  <FolderOpen className="w-4 h-4 text-slate-500" />
                  <span className="text-[10px] font-black text-slate-500 uppercase tracking-wide">
                    Angajat, fundamentari ({bani.cateDocumente})
                  </span>
                  {bani.cateDocumente > 0 && (
                    <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${desfacut === 'documente' ? 'rotate-180' : ''}`} />
                  )}
                </div>
                <div className="text-right">
                  {bani.angajat.size === 0 ? <span className="text-sm font-black text-slate-500">—</span>
                    : [...bani.angajat.entries()].map(([cur, t]) => (
                      <p key={cur} className={`text-sm font-black ${t < 0 ? 'text-red-600' : 'text-slate-900'}`}>
                        {fmt(t)} <span className="text-[10px] text-slate-500">{cur}</span>
                      </p>
                    ))}
                </div>
              </button>
              {desfacut === 'documente' && dosar && (
                <div className="mt-2 space-y-1.5 px-1">
                  {dosar.fundamentari.map(d => (
                    <div key={d.id} className="py-1.5 border-b border-slate-100 last:border-b-0">
                      <div className="flex items-baseline gap-2">
                        <span className="text-[12px] font-black text-slate-800 shrink-0">{d.number || 'fara numar'}</span>
                        <span className={`text-[12px] font-black ml-auto shrink-0 ${(d.amount || 0) < 0 ? 'text-red-600' : 'text-slate-900'}`}>
                          {fmt(d.amount || 0)}
                        </span>
                      </div>
                      <p className="text-[11px] font-semibold text-slate-500 break-words">
                        {[d.subject || d.element, d.date].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {/* Cand hartia priveste mai multe aparate, suma se imparte egal
                intre ele — se spune, ca sa nu para o cifra mai exacta decat e. */}
            <p className="text-[10px] font-semibold text-slate-400 leading-relaxed px-1">
              Cand o hartie priveste mai multe aparate, suma ei se imparte in parti egale intre ele.
            </p>
          </>
        )}
      </div>
    </div>
  );
});

export default DeviceDetail;
