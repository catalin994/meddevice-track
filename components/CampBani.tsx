import React, { useEffect, useState } from 'react';
import { citesteBani } from '../services/bani';

/**
 * O suma de bani, scrisa si aratata cum se scrie la noi: 3.226,67.
 *
 * Campurile de bani din aplicatie erau `type="number"`. In multe browsere
 * virgula nu trece acolo, deci "3226,67" iesea zero, iar pe ecran se vedea
 * "3226.67" — nu ca pe factura. Aici se primeste orice forma, iar cat timp
 * cineva scrie, textul ramane al lui; abia la iesirea din camp se aseaza.
 *
 * `className` e a campului; cine il foloseste ii da forma care se potriveste
 * cu restul ecranului lui.
 */

const fmt = (n: number) => n.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const CampBani: React.FC<{
  valoare: number;
  onChange: (n: number) => void;
  eticheta: string;
  moneda?: string;
  placeholder?: string;
  className?: string;
}> = ({ valoare, onChange, eticheta, moneda = 'RON', placeholder = '0,00', className = '' }) => {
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
        className={`tabular-nums ${className}`}
        style={{ paddingRight: moneda ? '3.25rem' : undefined }}
      />
      {moneda && (
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-black text-slate-400 pointer-events-none">
          {moneda}
        </span>
      )}
    </div>
  );
};

export default CampBani;
