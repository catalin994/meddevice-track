/**
 * Un singur fir de lucru pentru pdf.js, pe toata aplicatia.
 *
 * pdf.js isi citeste documentele intr-un Web Worker. Daca nu i se da unul,
 * isi face singur — cate unul nou pentru fiecare document deschis — si il
 * opreste doar cand documentul e inchis cu destroy(). Aplicatia nu inchidea
 * niciodata nimic. Un folder cu 300 de facturi pornea deci 300 de fire de
 * executie, fiecare cu factura lui intreaga in memorie, toate vii pana la
 * inchiderea paginii: s-a masurat, 60 de facturi → 60 de fire, toate vii dupa
 * citire. La sute de facturi reale, cu fonturi si imagini in ele, fila se
 * taraste si apoi cade.
 *
 * Aici e un singur fir, facut la prima nevoie si pastrat. Toate documentele
 * trec prin el, si fiecare se inchide dupa ce s-a terminat cu el — cine
 * foloseste deschidePdf() trebuie sa cheme inchidePdf() pe ce primeste.
 */

let pregatit: Promise<{ pdfjs: typeof import('pdfjs-dist'); worker: any }> | null = null;

const pregateste = () => {
  if (!pregatit) {
    pregatit = (async () => {
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc =
        new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).href;
      const worker = new pdfjs.PDFWorker();
      return { pdfjs, worker };
    })().catch(err => {
      // O incercare cazuta nu se pastreaza: urmatoarea mai incearca o data.
      pregatit = null;
      throw err;
    });
  }
  return pregatit;
};

/**
 * Deschide un PDF pe firul comun.
 *
 * pdf.js ia in stapanire bufferul primit si il goleste; cine mai are nevoie de
 * el dupa — de pilda ca sa-l afiseze — trebuie sa dea o copie.
 */
export const deschidePdf = async (data: ArrayBuffer | Uint8Array) => {
  const { pdfjs, worker } = await pregateste();
  return pdfjs.getDocument({ data, worker }).promise;
};

/**
 * Inchide documentul si elibereaza ce tine el pe firul comun.
 *
 * In pdf.js 6 se inchide prin sarcina de incarcare. Firul nu se opreste odata
 * cu el: e al nostru, nu al documentului, iar pdf.js opreste numai firele pe
 * care si le-a facut singur.
 */
export const inchidePdf = async (pdf: { loadingTask: { destroy(): Promise<void> } }) => {
  await pdf.loadingTask.destroy().catch(() => { /* deja inchis */ });
};

/** Textul tuturor paginilor, cu documentul inchis la sfarsit orice s-ar intampla. */
export const textulPaginilor = async (
  data: ArrayBuffer | Uint8Array,
  pagina: (items: any[]) => string,
): Promise<string[]> => {
  const pdf = await deschidePdf(data);
  try {
    const pagini: string[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const pg = await pdf.getPage(p);
      const content = await pg.getTextContent();
      pagini.push(pagina(content.items as any[]));
      pg.cleanup();
    }
    return pagini;
  } finally {
    await inchidePdf(pdf);
  }
};
