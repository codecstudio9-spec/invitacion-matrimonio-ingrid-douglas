import { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  ChevronDown, Check, Wallet, PiggyBank, Gift, HandCoins, Package,
  ReceiptText, BedDouble, PartyPopper, Music, Camera, Scale, UtensilsCrossed,
  Car, Gem, Luggage, Wine, CircleAlert,
} from "lucide-react";

// ─── Contabilidad real de la boda ─────────────────────────────────────────────
// Transcrita del Excel "Nuestra Boda soñada" (hojas Boda, CUENTAS, Hospedaje e
// Invitados). Todos los totales se CALCULAN aquí a partir de las líneas — si
// cambia un valor, basta con editarlo en una sola línea y todo se recalcula.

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

const cop = (n: number) =>
  new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(n);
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

// ── 2. Lo que falta pagar: las "bolsas" de efectivo (hoja Boda) ─────────────
// La hoja Boda es la fuente oficial de lo pendiente: si otra hoja muestra un
// valor distinto (p. ej. un -720.000 suelto en CUENTAS), manda la hoja Boda.
const BOLSAS: { n: number; para: string; valor: number; nota?: string; gasto: string }[] = [
  { n: 1, para: "María C (saldo recepción)", valor: 4_115_000, nota: "Faltan $15.000 por meter", gasto: "banquete" },
  { n: 2, para: "Fotógrafo (saldo)",         valor:   740_000, nota: "Sobran $10.000",           gasto: "foto" },
  { n: 3, para: "DJ Deiver (saldo)",         valor: 1_150_000,                                    gasto: "dj" },
  { n: 4, para: "Hospedaje",                 valor: 3_410_000, nota: "Faltan $10.000 por meter", gasto: "hospedaje" },
  { n: 5, para: "Transporte",                valor:   750_000,                                    gasto: "transporte" },
];

// Otros gastos previstos que aún no están en bolsa
const POR_COMPRAR: { para: string; valor: number; nota?: string; gasto: string }[] = [
  { para: "Comidas durante la estadía", valor: 210_000 * 3 + 180_000 + 150_000, gasto: "comidas" },
  { para: "Bebidas que llevamos",       valor: 120_000 + 60_000 + 28_000 + 84_000, nota: "Comprar en el D1 el viernes 4 de diciembre", gasto: "bebidas" },
];

// ── 3. Detalle de cada gasto ────────────────────────────────────────────────
type Linea = { item: string; valor: number; como?: string };
type Gasto = { id: string; nombre: string; quien?: string; Icon: typeof Music; lineas: Linea[]; nota?: string };

const GASTOS: Gasto[] = [
  {
    id: "banquete", nombre: "Recepción y banquete", quien: "María C", Icon: PartyPopper,
    nota: "Calculado para 31 adultos + 3 niños (34 personas), más 4 platos del personal.",
    lineas: [
      { item: "Decoración", valor: 6_500_000 },
      { item: "Wedding planner", valor: 2_500_000 },
      { item: "Plato fuerte", valor: 75_000 * 31, como: "$75.000 × 31 · pollo a la parmigiana + posta cartagenera, arroz con coco, ensalada de aguacate, puré y limonada de corozo" },
      { item: "Cócteles", valor: 18_000 * 31, como: "$18.000 × 31" },
      { item: "Entradas", valor: 18_000 * 31, como: "$18.000 × 31 · mixta" },
      { item: "Meseros (4 pm a 12 am)", valor: 450_000, como: "3 meseros" },
      { item: "Pasabocas", valor: 10_000 * 31, como: "$10.000 × 31 · mini pinchos" },
      { item: "Transporte del personal", valor: 250_000 },
      { item: "Fritos de medianoche", valor: 200_000, como: "Mixtos × 20" },
      { item: "Ayudantes de cocina", valor: 200_000, como: "2 ayudantes" },
      { item: "Plato del staff", valor: 45_000 * 4, como: "$45.000 × 4 · una sola carne" },
      { item: "Menú infantil", valor: 28_000 * 3, como: "$28.000 × 3 niños" },
    ],
  },
  { id: "hospedaje", nombre: "Hospedaje", quien: "Awa de Mar", Icon: BedDouble, lineas: [{ item: "Saldo por entregar (Bolsa 4)", valor: 3_410_000 }], nota: "Ver abajo el detalle por noche, por persona y por habitación." },
  { id: "dj", nombre: "DJ y sonido", quien: "Deiver", Icon: Music, lineas: [{ item: "Servicio completo", valor: 500_000 + 1_150_000, como: "Abono $500.000 + saldo $1.150.000" }] },
  { id: "foto", nombre: "Fotógrafo", Icon: Camera, lineas: [{ item: "Servicio completo", valor: 740_000 * 2, como: "Dos pagos de $740.000" }] },
  { id: "notaria", nombre: "Notaría y trámites", Icon: Scale, lineas: [{ item: "Notaría", valor: 1_000_000 }, { item: "Gastos notariales", valor: 214_000 }] },
  {
    id: "comidas", nombre: "Comidas durante la estadía", Icon: UtensilsCrossed,
    lineas: [
      { item: "Almuerzo viernes", valor: 35_000 * 6, como: "$35.000 × 6" },
      { item: "Almuerzo sábado", valor: 35_000 * 6, como: "$35.000 × 6" },
      { item: "Almuerzo domingo", valor: 35_000 * 6, como: "$35.000 × 6" },
      { item: "Cena viernes", valor: 30_000 * 6, como: "$30.000 × 6" },
      { item: "Cena domingo", valor: 30_000 * 5, como: "$30.000 × 5" },
    ],
  },
  { id: "transporte", nombre: "Transporte", Icon: Car, lineas: [{ item: "Transporte (Bolsa 5)", valor: 750_000 }] },
  { id: "argollas", nombre: "Argollas", Icon: Gem, lineas: [{ item: "Argollas", valor: 500_000 }] },
  { id: "maletas", nombre: "Maletas", Icon: Luggage, lineas: [{ item: "Maletas", valor: 300_000 }] },
  {
    id: "bebidas", nombre: "Bebidas que llevamos", Icon: Wine, nota: "Comprar en el D1 el viernes 4 de diciembre.",
    lineas: [
      { item: "Champaña", valor: 30_000 * 4, como: "4 botellas × $30.000" },
      { item: "Vino", valor: 21_000 * 4, como: "4 botellas × $21.000" },
      { item: "Agua", valor: 1_000 * 60, como: "60 unidades (4 por persona) × $1.000" },
      { item: "Bebidas saborizadas", valor: 2_800 * 10, como: "5 de cada sabor × $2.800" },
    ],
  },
];

// ── 4. De dónde sale la plata (hoja CUENTAS) ────────────────────────────────
const REGALO_MAMA = 10_000_000;
const PRESTAMO_MAMA = 12_000_000;

// ── 5. Hospedaje (hoja Hospedaje) ──────────────────────────────────────────
const NOCHES_HOTEL = [
  { noche: "Noche 1", costoHotel: 4_500_000, porPersona: 175_000 },
  { noche: "Noche 2", costoHotel: 4_500_000, porPersona: 175_000 },
  { noche: "Noche 3", costoHotel: 4_000_000, porPersona: 160_000 },
];
const TRES_NOCHES = [
  "Mamá Ingrid", "Papá Ingrid", "Mamá Duglas", "Sebas", "Manu", "Mariana", "Hermana Lina", "Joseph", "Natalia",
  "Sneider", "Hermana Vivi + Amaia", "Mat", "Joha W", "Brian", "Thiago", "Viviana", "David", "Madrina Sonia",
  "Alberto", "Paola Andrea", "Juan David", "Ingrid", "Duglas",
];
const DOS_NOCHES = ["Angie", "Daniel", "Juli + Santi", "Pastor"]; // noches 1 y 2
const SOLO_NOCHE_3 = ["Tati + Anto", "Sergio"];
const APORTES = [
  ...TRES_NOCHES.map((nombre) => ({ nombre, noches: [true, true, true] })),
  ...DOS_NOCHES.map((nombre) => ({ nombre, noches: [true, true, false] })),
  ...SOLO_NOCHE_3.map((nombre) => ({ nombre, noches: [false, false, true] })),
].map((p) => ({ ...p, total: sum(p.noches.map((on, i) => (on ? NOCHES_HOTEL[i].porPersona : 0))), pago: true }));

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

// ── Cálculos ────────────────────────────────────────────────────────────────
const totalDe = (g: Gasto) => sum(g.lineas.map((l) => l.valor));
const pagadoDe = (id: string) => sum(PAGOS.filter((p) => p.gasto === id).map((p) => p.valor));

const COSTO_TOTAL = sum(GASTOS.map(totalDe));
const PAGADO = sum(PAGOS.map((p) => p.valor));
const PENDIENTE_BOLSAS = sum(BOLSAS.map((b) => b.valor));
const PENDIENTE_COMPRAS = sum(POR_COMPRAR.map((c) => c.valor));
const PENDIENTE = PENDIENTE_BOLSAS + PENDIENTE_COMPRAS;

const PAGADO_CON_REGALO = sum(PAGOS.filter((p) => p.fuente === "regalo").map((p) => p.valor));
const PAGADO_CON_AHORRO = sum(PAGOS.filter((p) => p.fuente === "ahorro").map((p) => p.valor));
const FALTO_DEL_REGALO = Math.max(0, PAGADO_CON_REGALO - REGALO_MAMA); // lo cubrió el préstamo

// Paso a paso del préstamo: cada pago pendiente sale de aquí
const PASOS_PRESTAMO = [
  { concepto: "Completar lo que no alcanzó el regalo", valor: FALTO_DEL_REGALO },
  ...BOLSAS.map((b) => ({ concepto: `Bolsa ${b.n} · ${b.para}`, valor: b.valor })),
  ...POR_COMPRAR.map((c) => ({ concepto: c.para, valor: c.valor })),
];
const SOBRANTE = PRESTAMO_MAMA - sum(PASOS_PRESTAMO.map((p) => p.valor));

const HOTEL_TOTAL = sum(NOCHES_HOTEL.map((n) => n.costoHotel));
const APORTES_TOTAL = sum(APORTES.map((a) => a.total));

// ─── UI ───────────────────────────────────────────────────────────────────────

const label = { fontFamily: SANS, color: GOLD } as const;

function Card({ title, summary, Icon, children, defaultOpen = false }: {
  title: string; summary: string; Icon: typeof Music; children: React.ReactNode; defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="mb-3" style={{ background: CREAM, border: `1px solid ${BORDER}`, borderRadius: 4 }}>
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

function Row({ left, right, sub, strong = false, color = BROWN }: { left: React.ReactNode; right: string; sub?: string; strong?: boolean; color?: string }) {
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

const fechaCorta = (iso: string) =>
  new Date(iso + "T12:00:00").toLocaleDateString("es-CO", { day: "numeric", month: "short" });

export function WeddingFinances() {
  const pctPagado = Math.round((PAGADO / COSTO_TOTAL) * 100);
  const maxGasto = Math.max(...GASTOS.map(totalDe));
  const [gastoAbierto, setGastoAbierto] = useState<string | null>(null);

  return (
    <section className="mb-8">
      <p className="text-[10px] tracking-widest uppercase mb-1 flex items-center gap-1.5" style={label}>
        <Wallet style={{ width: 12, height: 12 }} /> Contabilidad real de la boda
      </p>
      <p className="text-xs mb-4" style={{ fontFamily: SANS, color: TAN }}>
        Toda la plata de la boda en un solo lugar: cuánto cuesta, cuánto ya pagamos y cuánto falta.
      </p>

      {/* ── Resumen en 10 segundos ── */}
      <div className="p-5 mb-3" style={{ background: CREAM, border: `1px solid ${BORDER}`, borderRadius: 4 }}>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
          <div>
            <p className="text-[10px] tracking-widest uppercase mb-1" style={{ fontFamily: SANS, color: TAN }}>Cuesta todo</p>
            <p className="text-2xl tabular-nums" style={{ fontFamily: SERIF, color: BROWN }}>{cop(COSTO_TOTAL)}</p>
          </div>
          <div>
            <p className="text-[10px] tracking-widest uppercase mb-1 flex items-center gap-1" style={{ fontFamily: SANS, color: GREEN_DARK }}>
              <Check style={{ width: 11, height: 11 }} /> Ya pagado
            </p>
            <p className="text-2xl tabular-nums" style={{ fontFamily: SERIF, color: GREEN_DARK }}>{cop(PAGADO)}</p>
          </div>
          <div>
            <p className="text-[10px] tracking-widest uppercase mb-1 flex items-center gap-1" style={{ fontFamily: SANS, color: RUST }}>
              <CircleAlert style={{ width: 11, height: 11 }} /> Falta pagar
            </p>
            <p className="text-2xl tabular-nums" style={{ fontFamily: SERIF, color: RUST }}>{cop(PENDIENTE)}</p>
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

      {/* ── De dónde sale la plata ── */}
      <Card
        title="¿De dónde sale la plata?"
        summary={`Regalo de mamá + préstamo de mamá + ahorros = ${cop(REGALO_MAMA + PRESTAMO_MAMA + PAGADO_CON_AHORRO)}`}
        Icon={HandCoins}
      >
        {[
          { Icon: Gift, nombre: "Regalo de mamá", valor: REGALO_MAMA, uso: `Se usó completo en 6 pagos (${cop(PAGADO_CON_REGALO)}). Le faltaron ${cop(FALTO_DEL_REGALO)} que se tomaron del préstamo.` },
          { Icon: HandCoins, nombre: "Préstamo de mamá", valor: PRESTAMO_MAMA, uso: "Con esto se paga todo lo que falta (ver “Las bolsas” y “Cuenta del préstamo”)." },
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
      </Card>

      {/* ── Las bolsas: lo que falta pagar ── */}
      <Card
        title="Lo que falta pagar: las bolsas"
        summary={`5 bolsas de efectivo (${cop(PENDIENTE_BOLSAS)}) + 2 compras (${cop(PENDIENTE_COMPRAS)})`}
        Icon={Package}
        defaultOpen
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {BOLSAS.map((b) => (
            <div key={b.n} className="p-3 flex items-center gap-3" style={{ background: "#FAF8F3", border: `1px solid ${BORDER}`, borderRadius: 4 }}>
              <span className="flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-sm" style={{ fontFamily: SERIF, background: `linear-gradient(135deg, ${GOLD}, #A8886A)`, color: CREAM }}>{b.n}</span>
              <div className="flex-1 min-w-0">
                <p className="text-sm truncate" style={{ fontFamily: SANS, color: BROWN }}>{b.para}</p>
                <p className="text-base tabular-nums" style={{ fontFamily: SERIF, color: BROWN }}>{cop(b.valor)}</p>
                {b.nota && <p className="text-[11px]" style={{ fontFamily: SANS, color: b.nota.startsWith("Faltan") ? RUST : GREEN_DARK }}>{b.nota}</p>}
              </div>
            </div>
          ))}
          {POR_COMPRAR.map((c) => (
            <div key={c.para} className="p-3 flex items-center gap-3" style={{ background: "#FAF8F3", border: `1px dashed ${GOLD}`, borderRadius: 4 }}>
              <span className="flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center" style={{ background: "rgba(196,168,130,0.16)" }}>
                <ReceiptText style={{ width: 15, height: 15, color: GOLD }} />
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-sm truncate" style={{ fontFamily: SANS, color: BROWN }}>{c.para}</p>
                <p className="text-base tabular-nums" style={{ fontFamily: SERIF, color: BROWN }}>{cop(c.valor)}</p>
                <p className="text-[11px]" style={{ fontFamily: SANS, color: TAN }}>{c.nota ?? "Se paga allá, en el momento"}</p>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* ── En qué se va la plata ── */}
      <Card title="¿En qué se va la plata?" summary={`${GASTOS.length} rubros · toca uno para ver el detalle`} Icon={ReceiptText} defaultOpen>
        <div className="flex gap-4 mb-3 text-[11px]" style={{ fontFamily: SANS, color: TAN }}>
          <span className="flex items-center gap-1.5"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: GREEN }} /> Pagado</span>
          <span className="flex items-center gap-1.5"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: "rgba(196,168,130,0.35)" }} /> Falta</span>
        </div>
        {GASTOS.map((g) => {
          const total = totalDe(g);
          const pagado = pagadoDe(g.id);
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
                    <div className="mb-3 px-3 py-1" style={{ background: "#FAF8F3", borderRadius: 4 }}>
                      {g.lineas.map((l) => <Row key={l.item} left={l.item} sub={l.como} right={cop(l.valor)} />)}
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

      {/* ── Historial de pagos ── */}
      <Card title="Pagos que ya hicimos" summary={`${PAGOS.length} pagos · ${cop(PAGADO)} desde junio`} Icon={Check}>
        {PAGOS.map((p) => (
          <Row
            key={p.fecha + p.concepto}
            left={<><span className="inline-block w-14 text-[11px]" style={{ color: TAN }}>{fechaCorta(p.fecha)}</span>{p.concepto}</>}
            sub={p.fuente === "regalo" ? "Con el regalo de mamá" : "Con nuestros ahorros"}
            right={cop(p.valor)}
            color={GREEN_DARK}
          />
        ))}
        <Row left="Total pagado" right={cop(PAGADO)} strong color={GREEN_DARK} />
      </Card>

      {/* ── Cuenta del préstamo ── */}
      <Card title="Cuenta del préstamo, paso a paso" summary={`Empieza en ${cop(PRESTAMO_MAMA)} y quedan ${cop(SOBRANTE)}`} Icon={HandCoins}>
        <Row left="Préstamo de mamá" right={cop(PRESTAMO_MAMA)} strong />
        {PASOS_PRESTAMO.reduce<{ rows: React.ReactNode[]; saldo: number }>((acc, p) => {
          const saldo = acc.saldo - p.valor;
          acc.rows.push(<Row key={p.concepto} left={p.concepto} sub={`Queda: ${cop(saldo)}`} right={`− ${cop(p.valor)}`} color={RUST} />);
          return { rows: acc.rows, saldo };
        }, { rows: [], saldo: PRESTAMO_MAMA }).rows}
        <Row left="Sobra al final" right={cop(SOBRANTE)} strong color={SOBRANTE >= 0 ? GREEN_DARK : RUST} />
      </Card>

      {/* ── Hospedaje ── */}
      <Card title="Hospedaje en detalle" summary={`Hotel ${cop(HOTEL_TOTAL)} por 3 noches · ${APORTES.length} aportes, todos pagados`} Icon={BedDouble}>
        <p className="text-[10px] tracking-widest uppercase mt-1 mb-1" style={label}>Precio por noche</p>
        {NOCHES_HOTEL.map((n) => (
          <Row key={n.noche} left={n.noche} sub={`${cop(n.porPersona)} por persona`} right={cop(n.costoHotel)} />
        ))}
        <Row left="Costo del hotel (3 noches)" right={cop(HOTEL_TOTAL)} strong />

        <p className="text-[10px] tracking-widest uppercase mt-5 mb-1" style={label}>Aporte de cada persona</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
          {APORTES.map((a) => (
            <Row
              key={a.nombre}
              left={<span className="flex items-center gap-1.5"><Check style={{ width: 12, height: 12, color: GREEN }} />{a.nombre}</span>}
              sub={a.noches.every(Boolean) ? "3 noches" : a.noches[2] ? "Solo noche 3" : "Noches 1 y 2"}
              right={cop(a.total)}
            />
          ))}
        </div>
        <Row left="Total de aportes (incluye a los novios)" right={cop(APORTES_TOTAL)} strong color={GREEN_DARK} />
        <div className="mt-3 p-3 flex items-center justify-between gap-3" style={{ background: "rgba(181,101,63,0.08)", borderRadius: 4 }}>
          <p className="text-sm" style={{ fontFamily: SANS, color: BROWN }}>Lo que nos toca pagar de hospedaje <span className="text-[11px]" style={{ color: TAN }}>(Bolsa 4)</span></p>
          <p className="text-sm tabular-nums" style={{ fontFamily: SANS, color: RUST, fontWeight: 700 }}>{cop(BOLSAS.find((b) => b.n === 4)!.valor)}</p>
        </div>

        <p className="text-[10px] tracking-widest uppercase mt-5 mb-2" style={label}>Habitaciones</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {HABITACIONES.map((h) => (
            <div key={h.hab} className="p-3" style={{ background: "#FAF8F3", border: `1px solid ${BORDER}`, borderRadius: 4 }}>
              <p className="text-sm mb-1" style={{ fontFamily: SERIF, color: BROWN }}>Hab. {h.hab} <span className="text-[11px]" style={{ fontFamily: SANS, color: TAN }}>· {h.cupo} cupos</span></p>
              {h.quienes.map((q) => <p key={q} className="text-[11px]" style={{ fontFamily: SANS, color: TAN }}>{q}</p>)}
            </div>
          ))}
        </div>
      </Card>
    </section>
  );
}
