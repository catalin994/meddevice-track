/**
 * O suma scrisa cum se scrie la noi.
 *
 * Campurile de bani erau `type="number"`: in multe browsere virgula nu trece,
 * deci "3226,67" iesea zero — iar pe ecran se vedea "3226.67", nu "3.226,67"
 * ca pe hartie. Aici se primeste orice forma: "3.226,67", "3226,67",
 * "3226.67", "3 226,67". Punctul singur urmat de exact trei cifre e despartitor
 * de mii ("3.226" = trei mii), altfel e zecimala ("3.5" = trei si jumatate).
 */
export const citesteBani = (t: string): number => {
  let s = String(t || '').replace(/\s|lei|ron/gi, '').trim();
  if (!s || s === '-') return 0;
  const negativ = s.startsWith('-');
  s = s.replace(/^[-+]/, '');
  const virgula = s.lastIndexOf(','), punct = s.lastIndexOf('.');
  if (virgula >= 0 && punct >= 0) {
    // Amandoua: ultimul e zecimala, celalalt desparte miile.
    const zec = virgula > punct ? ',' : '.';
    const mii = zec === ',' ? '.' : ',';
    s = s.split(mii).join('').replace(zec, '.');
  } else if (virgula >= 0) {
    s = s.split('.').join('').replace(/,(?=.*,)/g, '').replace(',', '.');
  } else if (punct >= 0) {
    const bucati = s.split('.');
    // "3.226" sau "1.234.567": miile. "3.5" sau "3.25": zecimala.
    if (bucati.length > 2 || (bucati.length === 2 && bucati[1].length === 3)) s = bucati.join('');
  }
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return 0;
  return Math.round((negativ ? -n : n) * 100) / 100;
};
