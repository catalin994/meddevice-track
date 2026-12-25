import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { DeviceStatus, MedicalDevice, DEVICE_STATUS_RO } from '../types';
import { Check, checks } from './compliance';
import { saveFileAs } from './fileService';
import { valabilitatea } from './valabilitate';

export async function managementPdf(devices: MedicalDevice[], scope: string, selection?: Check[]) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [regular, bold] = await Promise.all(['Regular', 'Bold'].map(async weight => {
    const res = await fetch(import.meta.env.BASE_URL + 'fonts/OpenSans-' + weight + '.ttf');
    if (!res.ok) throw new Error('font');
    return pdf.embedFont(await res.arrayBuffer());
  }));
  const title = selection ? 'Verificări metrologice și CNCAN' : 'Situația echipamentelor medicale';
  pdf.setTitle(title);
  const date = new Date().toLocaleDateString('ro-RO');
  const controls = selection ?? checks(devices);
  const navy = rgb(.07,.15,.28), blue = rgb(.1,.32,.72), pale = rgb(.94,.96,.99), white = rgb(1,1,1);
  let page = pdf.addPage([595,842]);
  function text(value: string, x: number, y: number, width: number, size = 10, strong = false, color = navy) {
    const font = strong ? bold : regular;
    let str = String(value || '—').replace(/\s+/g,' ').slice(0,200);
    if (font.widthOfTextAtSize(str,size) > width) {
      while (str && font.widthOfTextAtSize(str+'…',size) > width) str = str.slice(0,-1);
      str += '…';
    }
    page.drawText(str, {x, y:842-y, font, size, color});
  }
  function box(x:number,y:number,width:number,height:number,color = pale) {
    page.drawRectangle({x,y:842-y-height,width,height,color});
  }
  function header() {
    box(0,0,595,102,navy);
    text('BIOMEDIC    /    RAPORT PENTRU CONDUCERE',34,32,390,10,true,white);
    text(date,477,32,90,10,true,white);
    text(title,34,72,525,23,true,white);
    text(scope,34,128,525,11,true,blue);
  }
  header();
  const expired = controls.filter(r => r.state === 'Expirat').length;
  const missing = controls.filter(r => r.days == null).length;
  const active = devices.filter(d => d.status !== DeviceStatus.RETIRED);
  const metrics = selection
    ? [['Verificări',controls.length],['Expirate',expired],['Fără dată validă',missing]]
    : [['În selecție',devices.length],['Aparate defecte',devices.filter(d => d.status === DeviceStatus.BROKEN).length],
       ['Mentenanțe restante',active.filter(d => (valabilitatea(d.nextMaintenanceDate?.slice(0,10))?.zile ?? 0)<0).length]];
  metrics.forEach(([label,n],i) => {
    const x = 34+i*178;
    box(x,148,170,72);
    text(String(n),x+12,181,144,21,true,blue);
    text(String(label),x+12,204,150,10,true);
  });
  text(selection ? 'Praguri de avertizare · metrologie 45 de zile · CNCAN 60 de zile'
    : 'Verificări obligatorii · '+expired+' expirate · '+missing+' fără dată validă',34,247,525,11,true);
  text('Aparatele casate sunt excluse din calculul termenelor. Datele reflectă registrul la export.',34,266,530,9);
  const rows = selection ? controls.map(r => [r.device.name, r.device.inventoryNumber || r.device.serialNumber, r.type, r.date, r.state])
    : devices.map(d => [d.name, d.inventoryNumber || d.serialNumber, d.department, d.nextMaintenanceDate, DEVICE_STATUS_RO[d.status]]);
  const columns = selection ? ['Aparat','Inventar / serie','Verificare','Expirare','Situație']
    : ['Aparat','Inventar / serie','Secție','Mentenanță','Stare'];
  const xs = [34,184,282,381,462,561];
  let y = 287;
  function line(values: (string|undefined)[], heading = false) {
    box(34,y,527,24,heading ? blue : pale);
    values.forEach((v,i) => text(v || '—',xs[i]+5,y+16,xs[i+1]-xs[i]-9,8.5,heading,heading ? white : navy));
    y += 26;
  }
  line(columns,true);
  for (const row of rows) {
    if (y+24>786) { page=pdf.addPage([595,842]); header(); y=148; line(columns,true); }
    line(row);
  }
  const pages = pdf.getPages();
  pages.forEach((p,i) => {
    page=p;
    text('Biomedic   /   '+title,34,815,455,9,true);
    text((i+1)+' / '+pages.length,496,815,65,9,true);
  });
  const result = await saveFileAs((selection ? 'Verificari-' : 'Raport-')+date+'.pdf',
    new Blob([new Uint8Array(await pdf.save())],{type:'application/pdf'}));
  if (result === 'failed') throw new Error('download');
}
