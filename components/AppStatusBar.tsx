import React, { useEffect, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { RefreshCw, WifiOff, X, Database, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import Portal from './Portal';
import { getStorageProblem, onStorageProblem, StorageProblem } from '../services/storageService';
import { getNotice, onNotice, dismissNotice, Notice } from '../services/notices';
import { versiuneaPublicata, reincarcaDeLaZero, VERSIUNEA_RULATA } from '../services/versiune';

/**
 * Two things the app has to be honest about once it works offline.
 *
 * A new version can't take over silently — swapping the bundle in the middle of
 * a scan would lose the pages already captured — so the user picks the moment.
 * And when the phone has no signal the app now keeps working from its local
 * copy, which is only reassuring if it says so; otherwise stale data looks
 * like fresh data.
 */
/** Ce versiune s-a incercat deja in tabul asta, ca sa nu se reporneasca la nesfarsit. */
const CHEIE_INCERCARE = 'meditrack_reincarcat_pentru';

const AppStatusBar: React.FC = () => {
  /* Inregistrarea, ca sa poata fi intrebata din nou daca a aparut ceva nou. */
  const sw = useRef<ServiceWorkerRegistration | undefined>(undefined);
  const ultimaCautare = useRef(0);

  /*
   * Versiunea publicata pe server, cand se stie si e alta decat a noastra.
   *
   * E a doua cale catre aceeasi stire, si exista fiindca prima tace cand nu
   * reuseste: service worker-ul nu spune nimic daca n-a putut intreba, si
   * atunci aplicatia pare la zi desi ruleaza dintr-o copie de acum o luna.
   */
  const [publicata, setPublicata] = useState<string | null>(null);
  const [reincarc, setReincarc] = useState(false);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError: (err) => console.warn('[PWA] inregistrare esuata', err),
    onRegisteredSW: (_url, r) => { sw.current = r; },
  });

  /*
   * Cand se uita aplicatia dupa o versiune noua.
   *
   * Pana acum, o singura data: la incarcarea paginii. Aplicatia insa sta
   * deschisa zile intregi intr-un tab, si atunci o indreptare publicata azi nu
   * ajungea la om pana nu inchidea si deschidea browserul — iar pana atunci
   * vedea mai departe purtarea veche si credea, pe buna dreptate, ca nu s-a
   * schimbat nimic.
   *
   * Acum se intreaba si din cand in cand, si la intoarcerea pe fereastra, cu
   * o pauza intre intrebari ca sa nu batem serverul la fiecare alt-tab.
   *
   * La pornire, insa, nu se mai intreaba omul: se ia singura. Banda de
   * "versiune noua" a fost de doua ori pe ecran si tot a ramas aplicatia pe
   * copia veche — fiindca o banda se poate inchide, se poate rata, si apare
   * tocmai cand omul are altceva de facut.
   *
   * Dar se ia pe calea blanda, si asta e o indreptare a felului in care am
   * facut-o intai. Intai chema reincarcaDeLaZero(): stergea cache-urile,
   * scotea service worker-ul si cerea pagina din nou. Merge — pana cand
   * reteaua se intrerupe exact intre stergere si incarcare. Atunci aplicatia
   * ramane fara nimic: fara service worker, fara invelisul salvat, fara
   * pagina. Adica tocmai pe un telefon din subsolul spitalului, unde
   * aplicatia trebuia sa mearga si fara semnal, ea nu se mai deschide deloc.
   * Am aruncat singura plasa de siguranta ca sa pun alta in locul ei.
   *
   * Acum se cere service worker-ului sa aduca versiunea noua si, cand o are
   * pregatita, se trece pe ea. Pana atunci cea veche ramane intreaga pe
   * dispozitiv: in cel mai rau caz omul lucreaza mai departe pe ce avea, ceea
   * ce e exact ce vrem. Stergerea in lege ramane, dar numai in mana omului —
   * pe banda si pe butonul din Configurare, unde apasa cineva care se uita la
   * ecran si are semnal.
   *
   * Numai la pornire. Dupa aceea ramane banda: un bundle schimbat in mijlocul
   * unei scanari ar pierde paginile deja fotografiate, si asta chiar trebuie
   * sa ramana la mana omului.
   */
  const intreabaServerul = (siSingura = false) => {
    versiuneaPublicata().then(v => {
      if (v.fel !== 'noua') { setPublicata(null); return; }
      setPublicata(v.publicata);
      if (!siSingura) return;

      /*
       * O singura incercare pentru fiecare versiune publicata, tinuta pe tab.
       *
       * Fara ea, o innoire care nu rezolva nimic — un proxy care serveste mai
       * departe un index.html vechi, o stocare blocata — ar reporni pagina la
       * nesfarsit, si aplicatia n-ar mai fi de folosit deloc. Asa, se incearca
       * o data; daca tot nu s-a schimbat nimic, ramane banda, care spune pe
       * fata de la ce versiune la ce versiune.
       */
      let incercata = '';
      try { incercata = sessionStorage.getItem(CHEIE_INCERCARE) || ''; } catch { /* sessionStorage blocat */ }
      if (incercata === v.publicata) return;
      try { sessionStorage.setItem(CHEIE_INCERCARE, v.publicata); } catch { /* atunci nu incercam deloc */ return; }

      /*
       * Se cere versiunea noua, nu se arunca cea veche.
       *
       * update() aduce service worker-ul nou si il lasa sa astepte; cand e
       * gata, useRegisterSW ridica needRefresh, si de acolo il aplicam.
       * Daca nu vine niciunul — fisierul nu se poate aduce, serverul tace —
       * nu se intampla nimic rau: ramane banda si copia de pe dispozitiv.
       */
      /*
       * Prin navigator.serviceWorker.ready, nu prin inregistrarea retinuta:
       * la pornire ea inca nu exista — inregistrarea vine cu cateva sute de
       * milisecunde mai tarziu decat intrebarea asta — si innoirea ceruta pe
       * ea s-ar pierde tocmai la prima deschidere, adica tocmai atunci cand
       * conteaza.
       */
      navigator.serviceWorker?.ready
        .then(r => r.update())
        .catch(() => { /* ramane banda */ });
    });
  };

  /*
   * Versiunea noua, pregatita de service worker, se aplica singura o data.
   *
   * Numai cand innoirea a fost ceruta de aplicatie la pornire — adica s-a pus
   * semnul in sessionStorage. Altfel, o versiune gasita in mijlocul zilei ar
   * schimba bundle-ul sub mana omului, si asta ramane la banda.
   */
  const aplicatSingur = useRef(false);
  useEffect(() => {
    if (!needRefresh || aplicatSingur.current) return;
    let ceruta = '';
    try { ceruta = sessionStorage.getItem(CHEIE_INCERCARE) || ''; } catch { /* blocat */ }
    if (!ceruta) return;
    aplicatSingur.current = true;
    updateServiceWorker(true).catch(() => { /* ramane banda */ });
  }, [needRefresh, updateServiceWorker]);

  useEffect(() => {
    const PAUZA = 5 * 60 * 1000;
    const cauta = () => {
      const acum = Date.now();
      if (!sw.current || !navigator.onLine || acum - ultimaCautare.current < PAUZA) return;
      ultimaCautare.current = acum;
      sw.current.update().catch(() => { /* fara semnal, se incearca data viitoare */ });
      intreabaServerul();
    };
    const laVedere = () => { if (!document.hidden) cauta(); };

    /* La pornire, fara sa asteptam pauza si fara sa intrebam pe nimeni:
       cineva care deschide aplicatia dupa o luna trebuie sa primeasca
       versiunea de azi acum, nu peste jumatate de ora si nu dupa ce apasa
       pe o banda. */
    intreabaServerul(true);

    const ceas = window.setInterval(cauta, 30 * 60 * 1000);
    window.addEventListener('focus', cauta);
    window.addEventListener('online', cauta);
    document.addEventListener('visibilitychange', laVedere);
    return () => {
      window.clearInterval(ceas);
      window.removeEventListener('focus', cauta);
      window.removeEventListener('online', cauta);
      document.removeEventListener('visibilitychange', laVedere);
    };
  }, []);

  // The local database is where everything is read from and written to, so a
  // failure to open it has to be visible: the app would otherwise start empty
  // and swallow every save.
  const [storage, setStorage] = useState<StorageProblem | null>(getStorageProblem);
  useEffect(() => {
    const off = onStorageProblem(setStorage);
    return () => { off(); };
  }, []);

  // Refusals and failures used to be written into the sidebar, which is a
  // closed drawer on a phone. They belong here, where the app already speaks.
  const [notice, setNotice] = useState<Notice | null>(getNotice);
  useEffect(() => onNotice(setNotice), []);

  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine);
  useEffect(() => {
    const online = () => setOffline(false);
    const down = () => setOffline(true);
    window.addEventListener('online', online);
    window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', online); window.removeEventListener('offline', down); };
  }, []);

  const eCevaNou = needRefresh || !!publicata;

  if (!eCevaNou && !offline && !storage && !notice) return null;

  const NOTICE_STYLES: Record<Notice['tone'], { box: string; icon: React.ReactNode }> = {
    error:   { box: 'bg-red-600 text-white',     icon: <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> },
    warning: { box: 'bg-amber-500 text-white',   icon: <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> },
    success: { box: 'bg-emerald-600 text-white', icon: <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> },
    info:    { box: 'bg-slate-900 text-white',   icon: <Info className="w-4 h-4 shrink-0 mt-0.5" /> },
  };

  return (
    <Portal>
      <div className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-4 left-1/2 -translate-x-1/2 z-[800] w-[min(26rem,calc(100vw-2rem))] space-y-2">
        {notice && (
          <div
            data-notice={notice.tone}
            role="status"
            aria-live="polite"
            className={`flex items-start gap-3 px-4 py-3 rounded-2xl shadow-2xl animate-slide-up ${NOTICE_STYLES[notice.tone].box}`}
          >
            {NOTICE_STYLES[notice.tone].icon}
            <p className="flex-1 text-[13px] font-semibold leading-snug">{notice.text}</p>
            <button
              onClick={dismissNotice}
              aria-label="Inchide mesajul"
              className="p-1.5 -m-1 hover:bg-white/15 rounded-lg transition shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {storage && (
          <div className="flex items-start gap-3 px-4 py-3 bg-red-600 text-white rounded-2xl shadow-2xl">
            <Database className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="flex-1 text-[13px] font-semibold leading-snug">{storage.message}</p>
            <button
              onClick={() => window.location.reload()}
              className="px-3 py-2 bg-white text-red-700 rounded-xl text-[12px] font-bold hover:bg-red-50 transition active:scale-95 shrink-0"
            >
              Reincarca
            </button>
          </div>
        )}

        {offline && (
          <div className="flex items-center gap-3 px-4 py-3 bg-slate-900 text-white rounded-2xl shadow-2xl border border-white/10">
            <WifiOff className="w-4 h-4 shrink-0 text-amber-400" />
            <p className="text-[13px] font-semibold leading-snug">
              Fara internet — lucrezi pe datele salvate pe telefon. Se sincronizeaza singur cand revine semnalul.
            </p>
          </div>
        )}

        {eCevaNou && (
          <div className="flex items-start gap-3 px-4 py-3 bg-blue-600 text-white rounded-2xl shadow-2xl">
            <RefreshCw className={`w-4 h-4 shrink-0 mt-0.5 ${reincarc ? 'animate-spin' : ''}`} />
            <div className="flex-1 min-w-0">
              <p className="text-[13px] font-semibold leading-snug">Versiune noua disponibila</p>
              {/* Cele doua versiuni, scrise. Altfel, cand reincarcarea nu
                  prinde, nu se poate spune daca n-a mers sau n-a fost nimic
                  nou — si asta e exact nelamurirea de pana acum. */}
              {publicata && (
                <p className="text-[11px] font-bold text-blue-100 leading-snug mt-0.5 font-mono">
                  {VERSIUNEA_RULATA} → {publicata}
                </p>
              )}
            </div>
            <button
              onClick={async () => {
                setReincarc(true);
                /*
                 * Intai pe calea obisnuita. Daca service worker-ul n-are nicio
                 * versiune noua pregatita — adica stirea a venit de la server,
                 * nu de la el — pagina nu s-ar reincarca niciodata, si omul ar
                 * apasa degeaba. De aceea, dupa o secunda, se curata tot.
                 */
                try { await updateServiceWorker(true); } catch { /* trecem la treapta urmatoare */ }
                setTimeout(() => { reincarcaDeLaZero(); }, 1200);
              }}
              disabled={reincarc}
              className="px-3 py-2 bg-white text-blue-700 rounded-xl text-[12px] font-bold hover:bg-blue-50 transition active:scale-95 shrink-0 disabled:opacity-60"
            >
              {reincarc ? 'Se reincarca...' : 'Reincarca'}
            </button>
            <button
              onClick={() => { setNeedRefresh(false); setPublicata(null); }}
              aria-label="Mai tarziu"
              className="p-2 hover:bg-white/15 rounded-lg transition shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </Portal>
  );
};

export default AppStatusBar;
