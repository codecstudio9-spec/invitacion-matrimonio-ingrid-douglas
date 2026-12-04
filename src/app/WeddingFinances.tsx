import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  ChevronDown, Check, Wallet, PiggyBank, Gift, HandCoins, Package,
  ReceiptText, BedDouble, PartyPopper, Music, Camera, Scale, UtensilsCrossed,
  Car, Gem, Luggage, Wine, CircleAlert, ShoppingBag, Cloud, Smartphone,
} from "lucide-react";
import { supabase, supabaseReady } from "./supabase";

// ─── Contabilidad real de la boda ─────────────────────────────────────────────
// Transcrita del Excel "Nuestra Boda soñada" (hojas Boda, CUENTAS, Hospedaje e
// Invitados). Todos los totales se CALCULAN aquí a partir de las líneas — si
// cambia un valor, basta con editarlo en una sola línea y todo se recalcula.
// Lo pendiente se puede ir marcando como "entregado" (se guarda en Supabase,
// tabla finance_checks — ver SUPABASE_FINANCE_CHECKS.sql).

const SERIF = "'Playfair Display', serif";
const SANS = "'Raleway', sans-serif";
const GOLD = "#C4A882";
const CREAM = "#FAF6EE";
const BROWN = "#3A302A";
const TAN = "#9C8272";
const GREEN = "#5A9450";
const GREEN_DARK = "#3E6B38";
const RUST = "#B5653F";
const BORDER = "rgba(196,168,130,0.25)";
const SOFT = "#FAF8F3";

const cop = (n: number) =>
  new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(n);
const miles = (n: number) => n.toLocaleString("es-CO");
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

// ── 1. Pagos ya hechos (hoja CUENTAS) ────────────────────────────────────────
// "fuente" sigue la hoja: el Regalo de Mamá se descontó con 6 de estos pagos
// (le faltaron $540.000 que salieron del Préstamo); los otros 4 no se cargaron
// ni al regalo ni al préstamo → ahorros propios.
type Fuente = "regalo" | "ahorro";
const PAGOS: { fecha: string; concepto: string; valor: number; fuente: Fuente; gasto: string }[] = [
  { fecha: "2026-06-30", concepto: "Separación de la boda (María C)", valor: 1_000_000, fuente: "ahorro", gasto: "banquete" },
  { fecha: "2026-09-09", concepto: "Abono sonido (DJ Deiver)",          valor:   500_000, fuente: "regalo", gasto: "dj" },
  { fecha: "2026-09-23", concepto: "2º abono (María C)",                valor: 3_000_000, fuente: "regalo", gasto: "banquete" },
  { fecha: "2026-10-29", concepto: "1er abono fotógrafo",               valor:   740_000, fuente: "regalo", gasto: "foto" },
  { fecha: "2026-11-03", concepto: "Notaría",                           valor: 1_000_000, fuente: "ahorro", gasto: "notaria" },
  { fecha: "2026-11-03", concepto: "Argollas",                          valor:   500_000, fuente: "ahorro", gasto: "argollas" },
  { fecha: "2026-11-10", concepto: "Gastos notariales",                 valor:   214_000, fuente: "ahorro", gasto: "notaria" },
  { fecha: "2026-11-18", concepto: "Maletas",                           valor:   300_000, fuente: "regalo", gasto: "maletas" },
  { fecha: "2026-11-29", concepto: "3er abono (María C)",               valor: 1_000_000, fuente: "regalo", gasto: "banquete" },
  { fecha: "2026-12-03", concepto: "4º abono (María C)",                valor: 5_000_000, fuente: "regalo", gasto: "banquete" },
];

// ── 2. Lo que falta entregar — cada línea se puede marcar ───────────────────
type Pendiente = { id: string; nombre: string; valor: number; como?: string; nota?: string; gasto: string };

// Las "bolsas" de efectivo (hoja Boda, filas 21–25). Manda la hoja Boda.
const BOLSAS: (Pendiente & { n: number })[] = [
  { id: "bolsa-1", n: 1, nombre: "María C · saldo de la recepción", valor: 4_115_000, nota: "Faltan $15.000 por meter en la bolsa", gasto: "banquete" },
  { id: "bolsa-2", n: 2, nombre: "Fotógrafo · saldo",              valor:   740_000, nota: "Sobran $10.000 en la bolsa",          gasto: "foto" },
  { id: "bolsa-3", n: 3, nombre: "DJ Deiver · saldo",              valor: 1_150_000,                                               gasto: "dj" },
  { id: "bolsa-4", n: 4, nombre: "Hospedaje · Awa de Mar",         valor: 3_410_000, nota: "Faltan $10.000 por meter en la bolsa", gasto: "hospedaje" },
  { id: "bolsa-5", n: 5, nombre: "Transporte",                     valor:   750_000,                                               gasto: "transporte" },
];

// Comidas durante la estadía (hoja Boda, filas 30–34)
const COMIDAS: Pendiente[] = [
  { id: "comida-almuerzo-vie", nombre: "Almuerzo viernes", valor: 35_000 * 6, como: "$35.000 × 6", gasto: "comidas" },
  { id: "comida-almuerzo-sab", nombre: "Almuerzo sábado",  valor: 35_000 * 6, como: "$35.000 × 6", gasto: "comidas" },
  { id: "comida-almuerzo-dom", nombre: "Almuerzo domingo", valor: 35_000 * 6, como: "$35.000 × 6", gasto: "comidas" },
  { id: "comida-cena-vie",     nombre: "Cena viernes",     valor: 30_000 * 6, como: "$30.000 × 6", gasto: "comidas" },
  { id: "comida-cena-dom",     nombre: "Cena domingo",     valor: 30_000 * 5, como: "$30.000 × 5", gasto: "comidas" },
];

// "Nosotros llevamos" (hoja Boda, filas 37–41) — comprar en el D1 el viernes 4 de diciembre
const BEBIDAS: Pendiente[] = [
  { id: "bebida-champana",    nombre: "Champaña",            valor: 30_000 * 4, como: "4 botellas × $30.000", gasto: "bebidas" },
  { id: "bebida-agua",        nombre: "Agua",                valor:  1_000 * 60, como: "4 por persona · 60 × $1.000", gasto: "bebidas" },
  { id: "bebida-saborizadas", nombre: "Bebidas saborizadas", valor:  2_800 * 10, como: "5 de cada sabor · 10 × $2.800", gasto: "bebidas" },
  { id: "bebida-vino",        nombre: "Vino",                valor: 21_000 * 4, como: "4 botellas × $21.000", gasto: "bebidas" },
];

const GRUPOS_PENDIENTES = [
  { id: "bolsas",  titulo: "Bolsas de efectivo",        Icon: Package,         items: BOLSAS as Pendiente[], nota: "Cada bolsa se entrega a quien dice." },
  { id: "comidas", titulo: "Comidas durante la estadía", Icon: UtensilsCrossed, items: COMIDAS,  nota: "Se pagan allá, en el momento." },
  { id: "bebidas", titulo: "Lo que llevamos (D1)",       Icon: ShoppingBag,     items: BEBIDAS,  nota: "Comprar en el D1 el viernes 4 de diciembre." },
];
const TODOS_PENDIENTES = GRUPOS_PENDIENTES.flatMap((g) => g.items);

// ── 3. Alimentación del banquete (hoja Boda, filas 5–11, en el mismo orden) ─
// "detalle" es el texto de la columna D del Excel, tal cual.
type Linea = { item: string; valor: number; como?: string; detalle?: string };
const ALIMENTACION_BANQUETE: Linea[] = [
  { item: "Cócteles",             valor: 18_000 * 31, como: "$18.000 × 31" },
  { item: "Pasabocas",            valor: 10_000 * 31, como: "$10.000 × 31", detalle: "Pedido para 34 · Mini pinchos" },
  { item: "Entradas",             valor: 18_000 * 31, como: "$18.000 × 31", detalle: "Pedido para 34 · Mixta" },
  { item: "Plato fuerte",         valor: 75_000 * 31, como: "$75.000 × 31", detalle: "Pollo a la parmigiana + posta cartagenera (tipo filet mignon) + arroz con coco + ensalada de aguacate + puré de papa + limonada de corozo" },
  { item: "Plato del staff",      valor: 45_000 * 4,  como: "$45.000 × 4",  detalle: "Una sola carne" },
  { item: "Menú infantil",        valor: 28_000 * 3,  como: "$28.000 × 3",  detalle: "3 niños" },
  { item: "Fritos de medianoche", valor: 200_000,                           detalle: "Mixtos (si es posible) x 20" },
];
const SERVICIO_BANQUETE: Linea[] = [
  { item: "Meseros (4 pm a 12 am)",  valor: 450_000, como: "3 meseros" },
  { item: "Ayudantes de cocina",     valor: 200_000, como: "2 ayudantes" },
  { item: "Transporte del personal", valor: 250_000 },
];
const DECORACION_BANQUETE: Linea[] = [
  { item: "Decoración",      valor: 6_500_000 },
  { item: "Wedding planner", valor: 2_500_000 },
];

// ── 4. Rubros (en qué se va la plata) ───────────────────────────────────────
type Gasto = { id: string; nombre: string; quien?: string; Icon: typeof Music; secciones: { titulo?: string; lineas: Linea[] }[]; nota?: string };
const aLineas = (ps: Pendiente[]): Linea[] => ps.map((p) => ({ item: p.nombre, valor: p.valor, como: p.como }));

const GASTOS: Gasto[] = [
  {
    id: "banquete", nombre: "Recepción y banquete", quien: "María C", Icon: PartyPopper,
    secciones: [
      { titulo: "Alimentación", lineas: ALIMENTACION_BANQUETE },
      { titulo: "Servicio", lineas: SERVICIO_BANQUETE },
      { titulo: "Decoración y planeación", lineas: DECORACION_BANQUETE },
    ],
  },
  { id: "hospedaje", nombre: "Hospedaje", quien: "Awa de Mar", Icon: BedDouble, secciones: [{ lineas: [{ item: "Saldo por entregar (Bolsa 4)", valor: 3_410_000 }] }], nota: "Ver “Hospedaje en detalle” para cada noche, persona y habitación." },
  { id: "dj", nombre: "DJ y sonido", quien: "Deiver", Icon: Music, secciones: [{ lineas: [{ item: "Servicio completo", valor: 500_000 + 1_150_000, como: "Abono $500.000 + saldo $1.150.000" }] }] },
  { id: "foto", nombre: "Fotógrafo", Icon: Camera, secciones: [{ lineas: [{ item: "Servicio completo", valor: 740_000 * 2, como: "Dos pagos de $740.000" }] }] },
  { id: "notaria", nombre: "Notaría y trámites", Icon: Scale, secciones: [{ lineas: [{ item: "Notaría", valor: 1_000_000 }, { item: "Gastos notariales", valor: 214_000 }] }] },
  { id: "comidas", nombre: "Comidas durante la estadía", Icon: UtensilsCrossed, secciones: [{ lineas: aLineas(COMIDAS) }] },
  { id: "transporte", nombre: "Transporte", Icon: Car, secciones: [{ lineas: [{ item: "Transporte (Bolsa 5)", valor: 750_000 }] }] },
  { id: "argollas", nombre: "Argollas", Icon: Gem, secciones: [{ lineas: [{ item: "Argollas", valor: 500_000 }] }] },
  { id: "maletas", nombre: "Maletas", Icon: Luggage, secciones: [{ lineas: [{ item: "Maletas", valor: 300_000 }] }] },
  { id: "bebidas", nombre: "Bebidas que llevamos", Icon: Wine, secciones: [{ lineas: aLineas(BEBIDAS) }], nota: "Comprar en el D1 el viernes 4 de diciembre." },
];

// ── 5. De dónde sale la plata (hoja CUENTAS) ────────────────────────────────
const REGALO_MAMA = 10_000_000;
const PRESTAMO_MAMA = 12_000_000;

// ── 6. Hospedaje (hoja Hospedaje) ──────────────────────────────────────────
const NOCHES_HOTEL = [
  { noche: "Noche 1", costoHotel: 4_500_000, porPersona: 175_000 },
  { noche: "Noche 2", costoHotel: 4_500_000, porPersona: 175_000 },
  { noche: "Noche 3", costoHotel: 4_000_000, porPersona: 160_000 },
];
// Mismo orden de la tabla "Invitado / Noche 1 / Noche 2 / Noche 3 / Total / Pago"
// del Excel. "3" = las 3 noches, "12" = noches 1 y 2, "3s" = solo la noche 3.
const APORTES_EXCEL: [string, "3" | "12" | "3s"][] = [
  ["Mamá Ingrid", "3"], ["Papá Ingrid", "3"], ["Mamá Duglas", "3"], ["Sebas", "3"], ["Manu", "3"],
  ["Mariana", "3"], ["Hermana Lina", "3"], ["Joseph", "3"], ["Natalia", "3"], ["Sneider", "3"],
  ["Hermana Vivi + Amaia", "3"], ["Mat", "3"], ["Joha W", "3"], ["Brian", "3"], ["Thiago", "3"],
  ["Viviana", "3"], ["David", "3"], ["Angie", "12"], ["Daniel", "12"], ["Juli + Santi", "12"],
  ["Madrina Sonia", "3"], ["Alberto", "3"], ["Paola Andrea", "3"], ["Juan David", "3"], ["Pastor", "12"],
  ["Ingrid", "3"], ["Duglas", "3"], ["Tati + Anto", "3s"], ["Sergio", "3s"],
];
const APORTES = APORTES_EXCEL.map(([nombre, tipo]) => {
  const noches = tipo === "3" ? [true, true, true] : tipo === "12" ? [true, true, false] : [false, false, true];
  const valores = noches.map((on, i) => (on ? NOCHES_HOTEL[i].porPersona : 0));
  return { nombre, noches, valores, total: sum(valores), pagado: true };
});
// Cuadre de cada noche: lo que se recoge de los invitados contra lo que cobra el hotel.
const CUADRE_NOCHES = NOCHES_HOTEL.map((n, i) => {
  const personas = APORTES.filter((a) => a.noches[i]).length;
  const recogido = sum(APORTES.map((a) => a.valores[i]));
  return { ...n, personas, recogido, diferencia: recogido - n.costoHotel };
});

const HABITACIONES: { hab: string; cupo: number; quienes: string[] }[] = [
  { hab: "101", cupo: 4, quienes: ["Madrina Sonia", "Alberto", "Paola Andrea", "Juan David"] },
  { hab: "102", cupo: 4, quienes: ["Sra. Carmen", "Sebas", "Manu", "Pastor"] },
  { hab: "103", cupo: 2, quienes: ["Hermanita Vivi", "Mat + Amaia"] },
  { hab: "104", cupo: 3, quienes: ["Mami Mary", "Papi Jaime", "Mariana"] },
  { hab: "201", cupo: 4, quienes: ["Angie", "Daniel", "Juli + Santi"] },
  { hab: "202", cupo: 4, quienes: ["Natalia", "Sneider", "Lina", "Joseph"] },
  { hab: "203", cupo: 5, quienes: ["Joha W", "Brian", "Thiago", "Viviana", "David"] },
  { hab: "204", cupo: 2, quienes: ["Novios: Douglas & Ingrid"] },
];

// ── Cálculos fijos ──────────────────────────────────────────────────────────
const totalLineas = (ls: Linea[]) => sum(ls.map((l) => l.valor));
const totalDe = (g: Gasto) => sum(g.secciones.map((s) => totalLineas(s.lineas)));

const COSTO_TOTAL = sum(GASTOS.map(totalDe));
const PAGADO_ANTES = sum(PAGOS.map((p) => p.valor));
const PAGADO_CON_REGALO = sum(PAGOS.filter((p) => p.fuente === "regalo").map((p) => p.valor));
const PAGADO_CON_AHORRO = sum(PAGOS.filter((p) => p.fuente === "ahorro").map((p) => p.valor));
const FALTO_DEL_REGALO = Math.max(0, PAGADO_CON_REGALO - REGALO_MAMA); // lo cubrió el préstamo
const SOBRANTE = PRESTAMO_MAMA - FALTO_DEL_REGALO - sum(TODOS_PENDIENTES.map((p) => p.valor));

const HOTEL_TOTAL = sum(NOCHES_HOTEL.map((n) => n.costoHotel));
const APORTES_TOTAL = sum(APORTES.map((a) => a.total));

// ─── Marcas de "entregado" ────────────────────────────────────────────────────
// Se guardan en Supabase (tabla finance_checks) para que se vean en los dos
// celulares, en vivo. Si la tabla todavía no existe, se guardan en este
// dispositivo y se avisa en el panel.
type Marcas = Record<string, string>; // id → fecha ISO en que se marcó
const LOCAL_KEY = "wedding_finance_checks_v1";
const leerLocal = (): Marcas => { try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || "{}"); } catch { return {}; } };

function useMarcas() {
  const [marcas, setMarcas] = useState<Marcas>(leerLocal);
  const [modo, setModo] = useState<"cargando" | "nube" | "local">(supabaseReady ? "cargando" : "local");

  useEffect(() => { localStorage.setItem(LOCAL_KEY, JSON.stringify(marcas)); }, [marcas]);

  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    const db = supabase;
    const cargar = async () => {
      const { data, error } = await db.from("finance_checks").select("id, paid, paid_at");
      if (error) { console.warn("finance_checks no disponible:", error.message); setModo("local"); return; }
      const m: Marcas = {};
      for (const r of data ?? []) if (r.paid) m[r.id] = r.paid_at ?? new Date().toISOString();
      setMarcas(m);
      setModo("nube");
    };
    cargar();
    const canal = db.channel("finance_checks_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "finance_checks" }, cargar)
      .subscribe();
    return () => { db.removeChannel(canal); };
  }, []);

  const alternar = async (id: string) => {
    const ahora = new Date().toISOString();
    const marcar = !marcas[id];
    setMarcas((m) => { const n = { ...m }; if (marcar) n[id] = ahora; else delete n[id]; return n; });
    if (modo === "nube" && supabase) {
      const { error } = await supabase.from("finance_checks").upsert({ id, paid: marcar, paid_at: marcar ? ahora : null, updated_at: ahora });
      if (error) console.error(error);
    }
  };

  return { marcas, modo, alternar };
}

// ─── UI ───────────────────────────────────────────────────────────────────────

const label = { fontFamily: SANS, color: GOLD } as const;

function Card({ title, summary, Icon, children, defaultOpen = false, accent }: {
  title: string; summary: React.ReactNode; Icon: typeof Music; children: React.ReactNode; defaultOpen?: boolean; accent?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="mb-3" style={{ background: CREAM, border: `1px solid ${accent ?? BORDER}`, borderRadius: 4 }}>
      <button onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-3 p-4 text-left" aria-expanded={open}>
        <span className="flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center" style={{ background: "rgba(196,168,130,0.16)" }}>
          <Icon style={{ width: 16, height: 16, color: GOLD }} />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-base" style={{ fontFamily: SERIF, color: BROWN }}>{title}</span>
          <span className="block text-xs mt-0.5" style={{ fontFamily: SANS, color: TAN }}>{summary}</span>
        </span>
        <ChevronDown style={{ width: 18, height: 18, color: TAN, transform: open ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="px-4 pb-4">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Sub-desplegable dentro de una tarjeta. */
function SubGroup({ title, summary, Icon, children, defaultOpen = false, done = false }: {
  title: string; summary: React.ReactNode; Icon: typeof Music; children: React.ReactNode; defaultOpen?: boolean; done?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="mb-2" style={{ background: SOFT, border: `1px solid ${done ? "rgba(90,148,80,0.35)" : BORDER}`, borderRadius: 4 }}>
      <button onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-2.5 px-3 py-3 text-left" aria-expanded={open}>
        {done
          ? <span className="flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center" style={{ background: GREEN }}><Check style={{ width: 13, height: 13, color: "#fff" }} /></span>
          : <Icon style={{ width: 16, height: 16, color: GOLD, flexShrink: 0, margin: "0 4px" }} />}
        <span className="flex-1 min-w-0">
          <span className="block text-sm" style={{ fontFamily: SANS, color: BROWN, fontWeight: 600 }}>{title}</span>
          <span className="block text-[11px] mt-0.5" style={{ fontFamily: SANS, color: done ? GREEN_DARK : TAN }}>{summary}</span>
        </span>
        <ChevronDown style={{ width: 16, height: 16, color: TAN, transform: open ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="px-3 pb-3">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Barra pagado / pendiente: verde = pagado, dorado claro = falta. Siempre con texto al lado. */
function PaidBar({ paid, total, height = 8 }: { paid: number; total: number; height?: number }) {
  const pct = total > 0 ? Math.min(100, (paid / total) * 100) : 0;
  return (
    <div className="flex w-full gap-[2px]" style={{ height }} role="img" aria-label={`Pagado ${cop(paid)} de ${cop(total)}`}>
      {pct > 0 && <div style={{ width: `${pct}%`, background: GREEN, borderRadius: 4 }} />}
      {pct < 100 && <div style={{ flex: 1, background: "rgba(196,168,130,0.35)", borderRadius: 4 }} />}
    </div>
  );
}

function Row({ left, right, sub, strong = false, color = BROWN }: { left: React.ReactNode; right: string; sub?: React.ReactNode; strong?: boolean; color?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2" style={{ borderBottom: "1px solid rgba(196,168,130,0.14)" }}>
      <div className="min-w-0">
        <p className="text-sm" style={{ fontFamily: SANS, color: BROWN, fontWeight: strong ? 600 : 400 }}>{left}</p>
        {sub && <p className="text-[11px] mt-0.5" style={{ fontFamily: SANS, color: TAN }}>{sub}</p>}
      </div>
      <p className="text-sm whitespace-nowrap tabular-nums" style={{ fontFamily: SANS, color, fontWeight: strong ? 700 : 500 }}>{right}</p>
    </div>
  );
}

/** Línea con casilla grande para marcar "entregado". */
function CheckRow({ p, fecha, onToggle, badge }: { p: Pendiente; fecha?: string; onToggle: () => void; badge?: React.ReactNode }) {
  const hecho = !!fecha;
  return (
    <button onClick={onToggle} className="w-full flex items-center gap-3 py-2.5 text-left" aria-pressed={hecho}
      style={{ borderBottom: "1px solid rgba(196,168,130,0.14)" }}>
      <span className="flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center transition-colors"
        style={{ background: hecho ? GREEN : "#fff", border: `2px solid ${hecho ? GREEN : "rgba(196,168,130,0.7)"}` }}>
        {hecho ? <Check style={{ width: 15, height: 15, color: "#fff" }} strokeWidth={3} /> : badge}
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm" style={{ fontFamily: SANS, color: hecho ? TAN : BROWN, textDecoration: hecho ? "line-through" : "none" }}>{p.nombre}</span>
        <span className="block text-[11px] mt-0.5" style={{ fontFamily: SANS, color: hecho ? GREEN_DARK : p.nota?.startsWith("Faltan") ? RUST : TAN }}>
          {hecho ? `Entregado el ${fechaCorta(fecha!.slice(0, 10))}` : [p.como, p.nota].filter(Boolean).join(" · ") || "Por entregar"}
        </span>
      </span>
      <span className="text-sm whitespace-nowrap tabular-nums" style={{ fontFamily: SANS, color: hecho ? GREEN_DARK : BROWN, fontWeight: 600 }}>{cop(p.valor)}</span>
    </button>
  );
}

function LineasTabla({ lineas, conDetalle = false }: { lineas: Linea[]; conDetalle?: boolean }) {
  return (
    <>
      {lineas.map((l) => (
        <Row key={l.item} left={l.item} right={cop(l.valor)}
          sub={[l.como, conDetalle ? l.detalle : undefined].filter(Boolean).join(" · ") || undefined} />
      ))}
    </>
  );
}

const fechaCorta = (iso: string) =>
  new Date(iso + "T12:00:00").toLocaleDateString("es-CO", { day: "numeric", month: "short" });

export function WeddingFinances() {
  const { marcas, modo, alternar } = useMarcas();
  const [gastoAbierto, setGastoAbierto] = useState<string | null>(null);

  const entregado = (p: Pendiente) => !!marcas[p.id];
  const entregados = TODOS_PENDIENTES.filter(entregado);
  const PAGADO = PAGADO_ANTES + sum(entregados.map((p) => p.valor));
  const PENDIENTE = COSTO_TOTAL - PAGADO;
  const pctPagado = Math.round((PAGADO / COSTO_TOTAL) * 100);
  const pagadoDe = (id: string) =>
    sum(PAGOS.filter((p) => p.gasto === id).map((p) => p.valor)) + sum(entregados.filter((p) => p.gasto === id).map((p) => p.valor));
  const maxGasto = Math.max(...GASTOS.map(totalDe));
  const prestamoUsado = FALTO_DEL_REGALO + sum(entregados.map((p) => p.valor));

  const totalAlimBanquete = totalLineas(ALIMENTACION_BANQUETE);
  const totalComidas = sum(COMIDAS.map((c) => c.valor));
  const totalBebidas = sum(BEBIDAS.map((b) => b.valor));

  return (
    <section className="mb-8">
      <p className="text-[10px] tracking-widest uppercase mb-1 flex items-center gap-1.5" style={label}>
        <Wallet style={{ width: 12, height: 12 }} /> Contabilidad real de la boda
      </p>
      <p className="text-xs mb-4" style={{ fontFamily: SANS, color: TAN }}>
        Toda la plata de la boda en un solo lugar. Toca cada sección para abrirla y marca lo que vayan entregando.
      </p>

      {/* ── Resumen ── */}
      <div className="p-5 mb-3" style={{ background: CREAM, border: `1px solid ${BORDER}`, borderRadius: 4 }}>
        <div className="grid grid-cols-3 gap-3 mb-5">
          <div>
            <p className="text-[10px] tracking-widest uppercase mb-1" style={{ fontFamily: SANS, color: TAN }}>Cuesta todo</p>
            <p className="text-lg sm:text-2xl tabular-nums" style={{ fontFamily: SERIF, color: BROWN }}>{cop(COSTO_TOTAL)}</p>
          </div>
          <div>
            <p className="text-[10px] tracking-widest uppercase mb-1 flex items-center gap-1" style={{ fontFamily: SANS, color: GREEN_DARK }}>
              <Check style={{ width: 11, height: 11 }} /> Pagado
            </p>
            <p className="text-lg sm:text-2xl tabular-nums" style={{ fontFamily: SERIF, color: GREEN_DARK }}>{cop(PAGADO)}</p>
          </div>
          <div>
            <p className="text-[10px] tracking-widest uppercase mb-1 flex items-center gap-1" style={{ fontFamily: SANS, color: RUST }}>
              <CircleAlert style={{ width: 11, height: 11 }} /> Falta
            </p>
            <p className="text-lg sm:text-2xl tabular-nums" style={{ fontFamily: SERIF, color: PENDIENTE > 0 ? RUST : GREEN_DARK }}>{cop(PENDIENTE)}</p>
          </div>
        </div>
        <PaidBar paid={PAGADO} total={COSTO_TOTAL} height={14} />
        <div className="flex justify-between mt-2 text-[11px]" style={{ fontFamily: SANS, color: TAN }}>
          <span className="flex items-center gap-1.5"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: GREEN }} /> Pagado {pctPagado}%</span>
          <span className="flex items-center gap-1.5">Falta {100 - pctPagado}% <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: "rgba(196,168,130,0.35)" }} /></span>
        </div>

        <div className="mt-5 p-3 flex items-start gap-2.5" style={{ background: SOBRANTE >= 0 ? "rgba(122,168,116,0.14)" : "rgba(181,101,63,0.12)", borderRadius: 4 }}>
          {SOBRANTE >= 0 ? <Check style={{ width: 16, height: 16, color: GREEN_DARK, flexShrink: 0, marginTop: 2 }} /> : <CircleAlert style={{ width: 16, height: 16, color: RUST, flexShrink: 0, marginTop: 2 }} />}
          <p className="text-sm" style={{ fontFamily: SANS, color: SOBRANTE >= 0 ? GREEN_DARK : RUST }}>
            {SOBRANTE >= 0
              ? <>¿Alcanza la plata? <b>Sí.</b> Con el préstamo se cubre todo lo que falta y sobran <b>{cop(SOBRANTE)}</b>.</>
              : <>¿Alcanza la plata? <b>No todavía.</b> Faltan <b>{cop(-SOBRANTE)}</b> para cubrir todo.</>}
          </p>
        </div>
      </div>

      {/* ── 1. Por entregar: casillas para ir marcando ── */}
      <Card
        title="Por entregar"
        summary={entregados.length === TODOS_PENDIENTES.length
          ? "¡Todo entregado!"
          : `${entregados.length} de ${TODOS_PENDIENTES.length} entregados · faltan ${cop(PENDIENTE)}`}
        Icon={Package}
        defaultOpen
        accent="rgba(196,168,130,0.55)"
      >
        <p className="text-[11px] mb-3 flex items-center gap-1.5" style={{ fontFamily: SANS, color: modo === "local" ? RUST : TAN }}>
          {modo === "nube"
            ? <><Cloud style={{ width: 12, height: 12 }} /> Toca el círculo cuando entreguen el dinero. Se ve igual en los dos celulares.</>
            : modo === "cargando"
              ? <>Cargando marcas…</>
              : <><Smartphone style={{ width: 12, height: 12 }} /> Las marcas se guardan solo en este celular hasta crear la tabla en Supabase (SUPABASE_FINANCE_CHECKS.sql).</>}
        </p>
        {GRUPOS_PENDIENTES.map((g) => {
          const hechos = g.items.filter(entregado);
          const falta = sum(g.items.filter((p) => !entregado(p)).map((p) => p.valor));
          const listo = hechos.length === g.items.length;
          return (
            <SubGroup key={g.id} title={g.titulo} Icon={g.Icon} done={listo} defaultOpen={g.id === "bolsas"}
              summary={listo ? `Todo entregado · ${cop(sum(g.items.map((p) => p.valor)))}` : `${hechos.length} de ${g.items.length} · faltan ${cop(falta)}`}>
              <p className="text-[11px] mb-1" style={{ fontFamily: SANS, color: TAN }}>{g.nota}</p>
              {g.items.map((p) => (
                <CheckRow key={p.id} p={p} fecha={marcas[p.id]} onToggle={() => alternar(p.id)}
                  badge={"n" in p ? <span className="text-[11px]" style={{ fontFamily: SERIF, color: GOLD }}>{(p as Pendiente & { n: number }).n}</span> : undefined} />
              ))}
            </SubGroup>
          );
        })}
      </Card>

      {/* ── 2. Alimentación (como en la hoja Boda del Excel) ── */}
      <Card
        title="Alimentación"
        summary={`Banquete ${cop(totalAlimBanquete)} · estadía ${cop(totalComidas)} · bebidas ${cop(totalBebidas)}`}
        Icon={UtensilsCrossed}
      >
        <SubGroup title="Banquete de la boda · María C" Icon={PartyPopper} defaultOpen
          summary={`${cop(totalAlimBanquete)} · 31 adultos + 3 niños + 4 del staff`}>
          <LineasTabla lineas={ALIMENTACION_BANQUETE} conDetalle />
          <Row left="Total alimentación del banquete" right={cop(totalAlimBanquete)} strong />
          <p className="text-[11px] pt-2" style={{ fontFamily: SANS, color: TAN }}>
            Va dentro del total de María C ({cop(totalDe(GASTOS[0]))}), que se paga con los abonos y la Bolsa 1.
          </p>
        </SubGroup>
        <SubGroup title="Comidas durante la estadía" Icon={UtensilsCrossed} summary={`${cop(totalComidas)} · 5 comidas`}>
          <LineasTabla lineas={aLineas(COMIDAS)} />
          <Row left="Total comidas" right={cop(totalComidas)} strong />
        </SubGroup>
        <SubGroup title="Lo que llevamos (D1)" Icon={Wine} summary={`${cop(totalBebidas)} · comprar el viernes 4 de diciembre`}>
          <LineasTabla lineas={aLineas(BEBIDAS)} />
          <Row left="Total bebidas" right={cop(totalBebidas)} strong />
        </SubGroup>
        <div className="mt-2 p-3 flex items-center justify-between" style={{ background: "rgba(196,168,130,0.12)", borderRadius: 4 }}>
          <p className="text-sm" style={{ fontFamily: SANS, color: BROWN, fontWeight: 600 }}>Total alimentación</p>
          <p className="text-sm tabular-nums" style={{ fontFamily: SANS, color: BROWN, fontWeight: 700 }}>{cop(totalAlimBanquete + totalComidas + totalBebidas)}</p>
        </div>
      </Card>

      {/* ── 3. En qué se va la plata ── */}
      <Card title="¿En qué se va la plata?" summary={`${GASTOS.length} rubros · toca uno para ver el detalle`} Icon={ReceiptText}>
        <div className="flex gap-4 mb-3 text-[11px]" style={{ fontFamily: SANS, color: TAN }}>
          <span className="flex items-center gap-1.5"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: GREEN }} /> Pagado</span>
          <span className="flex items-center gap-1.5"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: "rgba(196,168,130,0.35)" }} /> Falta</span>
        </div>
        {GASTOS.map((g) => {
          const total = totalDe(g);
          const pagado = Math.min(total, pagadoDe(g.id));
          const falta = total - pagado;
          const abierto = gastoAbierto === g.id;
          return (
            <div key={g.id} style={{ borderBottom: "1px solid rgba(196,168,130,0.14)" }}>
              <button className="w-full text-left py-3" onClick={() => setGastoAbierto(abierto ? null : g.id)} aria-expanded={abierto}>
                <div className="flex items-center gap-2 mb-1.5">
                  <g.Icon style={{ width: 14, height: 14, color: GOLD, flexShrink: 0 }} />
                  <span className="flex-1 min-w-0 text-sm truncate" style={{ fontFamily: SANS, color: BROWN }}>
                    {g.nombre}{g.quien && <span style={{ color: TAN }}> · {g.quien}</span>}
                  </span>
                  <span className="text-sm tabular-nums" style={{ fontFamily: SANS, color: BROWN, fontWeight: 600 }}>{cop(total)}</span>
                  <ChevronDown style={{ width: 14, height: 14, color: TAN, transform: abierto ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
                </div>
                <div style={{ width: `${Math.max(6, (total / maxGasto) * 100)}%` }}>
                  <PaidBar paid={pagado} total={total} />
                </div>
                <p className="text-[11px] mt-1" style={{ fontFamily: SANS, color: falta === 0 ? GREEN_DARK : TAN }}>
                  {falta === 0 ? "✓ Pagado completo" : pagado === 0 ? `Falta todo: ${cop(falta)}` : `Pagado ${cop(pagado)} · falta ${cop(falta)}`}
                </p>
              </button>
              <AnimatePresence initial={false}>
                {abierto && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                    <div className="mb-3 px-3 py-1" style={{ background: SOFT, borderRadius: 4 }}>
                      {g.secciones.map((s, i) => (
                        <div key={s.titulo ?? i}>
                          {s.titulo && (
                            <p className="text-[10px] tracking-widest uppercase mt-3 mb-0.5 flex justify-between" style={label}>
                              <span>{s.titulo}</span><span className="tabular-nums">{cop(totalLineas(s.lineas))}</span>
                            </p>
                          )}
                          <LineasTabla lineas={s.lineas} />
                        </div>
                      ))}
                      <Row left="Total" right={cop(total)} strong />
                      {g.nota && <p className="text-[11px] py-2" style={{ fontFamily: SANS, color: TAN }}>{g.nota}</p>}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </Card>

      {/* ── 4. Historial de pagos ── */}
      <Card title="Pagos que ya hicimos" summary={`${PAGOS.length + entregados.length} pagos · ${cop(PAGADO)}`} Icon={Check}>
        <SubGroup title="Antes de la boda" Icon={ReceiptText} summary={`${PAGOS.length} pagos desde junio · ${cop(PAGADO_ANTES)}`} defaultOpen>
          {PAGOS.map((p) => (
            <Row
              key={p.fecha + p.concepto}
              left={<><span className="inline-block w-14 text-[11px]" style={{ color: TAN }}>{fechaCorta(p.fecha)}</span>{p.concepto}</>}
              sub={p.fuente === "regalo" ? "Con el regalo de mamá" : "Con nuestros ahorros"}
              right={cop(p.valor)}
              color={GREEN_DARK}
            />
          ))}
        </SubGroup>
        <SubGroup title="Marcados como entregados" Icon={Package}
          summary={entregados.length ? `${entregados.length} · ${cop(sum(entregados.map((p) => p.valor)))}` : "Todavía ninguno"}>
          {entregados.length === 0
            ? <p className="text-[11px] py-2" style={{ fontFamily: SANS, color: TAN }}>Cuando marquen algo en “Por entregar”, aparece aquí.</p>
            : [...entregados].sort((a, b) => marcas[a.id].localeCompare(marcas[b.id])).map((p) => (
              <Row key={p.id} left={<><span className="inline-block w-14 text-[11px]" style={{ color: TAN }}>{fechaCorta(marcas[p.id].slice(0, 10))}</span>{p.nombre}</>}
                sub="Con el préstamo de mamá" right={cop(p.valor)} color={GREEN_DARK} />
            ))}
        </SubGroup>
        <Row left="Total pagado" right={cop(PAGADO)} strong color={GREEN_DARK} />
      </Card>

      {/* ── 5. De dónde sale la plata + préstamo ── */}
      <Card
        title="¿De dónde sale la plata?"
        summary={`Regalo + préstamo de mamá + ahorros = ${cop(REGALO_MAMA + PRESTAMO_MAMA + PAGADO_CON_AHORRO)}`}
        Icon={HandCoins}
      >
        {[
          { Icon: Gift, nombre: "Regalo de mamá", valor: REGALO_MAMA, uso: `Se usó completo en 6 pagos (${cop(PAGADO_CON_REGALO)}). Le faltaron ${cop(FALTO_DEL_REGALO)} que se tomaron del préstamo.` },
          { Icon: HandCoins, nombre: "Préstamo de mamá", valor: PRESTAMO_MAMA, uso: `Con esto se paga todo lo de “Por entregar”. Usado hasta ahora: ${cop(prestamoUsado)} · queda en mano: ${cop(PRESTAMO_MAMA - prestamoUsado)}.` },
          { Icon: PiggyBank, nombre: "Nuestros ahorros", valor: PAGADO_CON_AHORRO, uso: "Separación de la boda, notaría, gastos notariales y argollas." },
        ].map(({ Icon, nombre, valor, uso }) => (
          <div key={nombre} className="flex items-start gap-3 py-3" style={{ borderBottom: "1px solid rgba(196,168,130,0.14)" }}>
            <Icon style={{ width: 16, height: 16, color: GOLD, flexShrink: 0, marginTop: 3 }} />
            <div className="flex-1 min-w-0">
              <div className="flex justify-between gap-3">
                <p className="text-sm" style={{ fontFamily: SANS, color: BROWN, fontWeight: 600 }}>{nombre}</p>
                <p className="text-sm tabular-nums" style={{ fontFamily: SANS, color: BROWN, fontWeight: 600 }}>{cop(valor)}</p>
              </div>
              <p className="text-[11px] mt-0.5" style={{ fontFamily: SANS, color: TAN }}>{uso}</p>
            </div>
          </div>
        ))}

        <SubGroup title="Cuenta del préstamo, paso a paso" Icon={HandCoins} summary={`Empieza en ${cop(PRESTAMO_MAMA)} y al final sobran ${cop(SOBRANTE)}`}>
          <Row left="Préstamo de mamá" right={cop(PRESTAMO_MAMA)} strong />
          {[
            { id: "regalo", nombre: "Completar lo que no alcanzó el regalo", valor: FALTO_DEL_REGALO, hecho: true },
            ...TODOS_PENDIENTES.map((p) => ({ id: p.id, nombre: p.nombre, valor: p.valor, hecho: entregado(p) })),
          ].reduce<{ rows: React.ReactNode[]; saldo: number }>((acc, p) => {
            const saldo = acc.saldo - p.valor;
            acc.rows.push(
              <Row key={p.id}
                left={<span className="flex items-center gap-1.5">{p.hecho && <Check style={{ width: 12, height: 12, color: GREEN }} />}{p.nombre}</span>}
                sub={`Queda: ${cop(saldo)}`} right={`− ${cop(p.valor)}`} color={p.hecho ? GREEN_DARK : RUST} />,
            );
            return { rows: acc.rows, saldo };
          }, { rows: [], saldo: PRESTAMO_MAMA }).rows}
          <Row left="Sobra al final" right={cop(SOBRANTE)} strong color={SOBRANTE >= 0 ? GREEN_DARK : RUST} />
        </SubGroup>
      </Card>

      {/* ── 6. Hospedaje ── */}
      <Card title="Hospedaje en detalle" summary={`Hotel ${cop(HOTEL_TOTAL)} por 3 noches · ${APORTES.length} aportes, todos pagados`} Icon={BedDouble}>
        <SubGroup title="Precio por noche" Icon={BedDouble} summary={`3 noches · ${cop(HOTEL_TOTAL)}`}>
          {NOCHES_HOTEL.map((n) => (
            <Row key={n.noche} left={n.noche} sub={`${cop(n.porPersona)} por persona`} right={cop(n.costoHotel)} />
          ))}
          <Row left="Costo del hotel (3 noches)" right={cop(HOTEL_TOTAL)} strong />
        </SubGroup>
        <SubGroup title="Aporte de cada persona, noche por noche" Icon={Check} summary={`${APORTES.length} aportes · ${cop(APORTES_TOTAL)} · todos pagados`}>
          <p className="text-[11px] mb-1" style={{ fontFamily: SANS, color: TAN }}>Valores en pesos · N1, N2, N3 = noche 1, 2 y 3 · <Check style={{ width: 10, height: 10, color: GREEN, display: "inline" }} /> = ya pagó</p>
          <div className="overflow-x-auto">
            <table className="w-full text-[10.5px] sm:text-xs tabular-nums" style={{ fontFamily: SANS, color: BROWN, borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ color: TAN, borderBottom: `1px solid ${BORDER}` }}>
                  <th className="text-left font-semibold py-1.5 px-0.5">Invitado</th>
                  {NOCHES_HOTEL.map((n, i) => <th key={n.noche} className="text-right font-semibold py-1.5 px-0.5">N{i + 1}</th>)}
                  <th className="text-right font-semibold py-1.5 px-0.5">Total</th>
                </tr>
              </thead>
              <tbody>
                {APORTES.map((a) => (
                  <tr key={a.nombre} style={{ borderBottom: `1px solid ${BORDER}` }}>
                    <td className="py-1.5 px-0.5">
                      <span className="inline-flex items-start gap-1">
                        {a.pagado && <Check aria-label="Pagó" style={{ width: 11, height: 11, color: GREEN, flexShrink: 0, marginTop: 2 }} />}
                        {a.nombre}
                      </span>
                    </td>
                    {a.valores.map((v, i) => (
                      <td key={i} className="text-right py-1.5 px-0.5" style={{ color: v ? BROWN : "rgba(156,130,114,0.45)" }}>{v ? miles(v) : "—"}</td>
                    ))}
                    <td className="text-right py-1.5 px-0.5 font-semibold">{miles(a.total)}</td>
                  </tr>
                ))}
                <tr style={{ color: GREEN_DARK, fontWeight: 700 }}>
                  <td className="py-2 px-0.5">Total</td>
                  {CUADRE_NOCHES.map((c) => <td key={c.noche} className="text-right py-2 px-0.5">{miles(c.recogido)}</td>)}
                  <td className="text-right py-2 px-0.5">{miles(APORTES_TOTAL)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </SubGroup>
        <SubGroup title="Cuadre por noche" Icon={BedDouble} summary={`Recogido ${cop(APORTES_TOTAL)} · hotel ${cop(HOTEL_TOTAL)} · sobran ${cop(APORTES_TOTAL - HOTEL_TOTAL)}`}>
          {CUADRE_NOCHES.map((c) => (
            <Row
              key={c.noche}
              left={c.noche}
              sub={`${c.personas} aportes × ${cop(c.porPersona)} = ${cop(c.recogido)} · hotel ${cop(c.costoHotel)}`}
              right={c.diferencia === 0 ? "Cuadra exacto" : `${c.diferencia > 0 ? "Sobran" : "Faltan"} ${cop(Math.abs(c.diferencia))}`}
              color={c.diferencia >= 0 ? GREEN_DARK : RUST}
            />
          ))}
          <Row left="Sobrante total del hospedaje" right={cop(APORTES_TOTAL - HOTEL_TOTAL)} strong color={GREEN_DARK} />
        </SubGroup>
        <SubGroup title="Habitaciones" Icon={BedDouble} summary={`${HABITACIONES.length} habitaciones`}>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {HABITACIONES.map((h) => (
              <div key={h.hab} className="p-3" style={{ background: "#fff", border: `1px solid ${BORDER}`, borderRadius: 4 }}>
                <p className="text-sm mb-1" style={{ fontFamily: SERIF, color: BROWN }}>Hab. {h.hab} <span className="text-[11px]" style={{ fontFamily: SANS, color: TAN }}>· {h.cupo} cupos</span></p>
                {h.quienes.map((q) => <p key={q} className="text-[11px]" style={{ fontFamily: SANS, color: TAN }}>{q}</p>)}
              </div>
            ))}
          </div>
        </SubGroup>
        <div className="mt-2 p-3 flex items-center justify-between gap-3" style={{ background: "rgba(181,101,63,0.08)", borderRadius: 4 }}>
          <p className="text-sm" style={{ fontFamily: SANS, color: BROWN }}>Lo que nos toca pagar de hospedaje <span className="text-[11px]" style={{ color: TAN }}>(Bolsa 4)</span></p>
          <p className="text-sm tabular-nums" style={{ fontFamily: SANS, color: marcas["bolsa-4"] ? GREEN_DARK : RUST, fontWeight: 700 }}>
            {marcas["bolsa-4"] ? "✓ " : ""}{cop(BOLSAS.find((b) => b.n === 4)!.valor)}
          </p>
        </div>
      </Card>
    </section>
  );
}
