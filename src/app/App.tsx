import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "motion/react";
import {
  MapPin, Clock, Calendar, VolumeX, Volume2, Minus, Plus,
  ChevronDown, X, Send, Navigation, Video, Upload, FolderPlus,
  ExternalLink, Heart, Star, Lock, Search, MessageCircle,
  Check, Users, PenLine, ChevronLeft, ChevronRight,
  Shirt, BookOpen, Images, Gift, Banknote, Music, Eye, EyeOff,
  Home, DollarSign, MessageSquare, Plane, Hotel, Download, Car, Camera,
} from "lucide-react";
import { supabase, supabaseReady, GUEST_MEDIA_BUCKET, VIDEO_GREETINGS_BUCKET } from "./supabase";
import { WeddingFinances } from "./WeddingFinances";

// ─── Types ────────────────────────────────────────────────────────────────────

interface RSVPEntry {
  id: string;
  guestId: string | null;
  name: string;
  attending: boolean;
  dietary: string;
  loveNote: string;
  phone: string;
  videoUrl: string | null;
  attendeeCount: number | null;
  songRequest: string | null;
  wantsLodging: boolean;
  lodgingSlots: number;
  timestamp: string;
}

interface WeddingConfig {
  pricePerPerson: number;
  lodgingPricePerNight: number;
  lodgingTotalSlots: number;
}

// La fila única de configuración ya existía en Supabase con este id de texto
// (no "1" como número) y columnas en español — el código habla ese esquema
// real en vez de forzar uno nuevo.
const WEDDING_CONFIG_ID = "main_config";

// ─── "Es mío" (estilo red social) ──────────────────────────────────────────
// Sin login real, la única forma honesta de saber "esto lo subí yo" es
// recordar en este mismo dispositivo qué subió — así que solo quien creó
// una foto/video/nota ve el botón de eliminar sobre ella.
const MY_MEDIA_KEY = "my_guest_media_ids";
const MY_NOTES_KEY = "my_love_notes_ids";

function rememberMine(storageKey: string, id: string) {
  try {
    const set = new Set<string>(JSON.parse(localStorage.getItem(storageKey) || "[]"));
    set.add(id);
    localStorage.setItem(storageKey, JSON.stringify(Array.from(set)));
  } catch { /* localStorage no disponible — simplemente no verá el botón de borrar */ }
}

function forgetMine(storageKey: string, id: string) {
  try {
    const set = new Set<string>(JSON.parse(localStorage.getItem(storageKey) || "[]"));
    set.delete(id);
    localStorage.setItem(storageKey, JSON.stringify(Array.from(set)));
  } catch { /* localStorage no disponible */ }
}

function readMine(storageKey: string): Set<string> {
  try {
    return new Set<string>(JSON.parse(localStorage.getItem(storageKey) || "[]"));
  } catch {
    return new Set();
  }
}

// El URL público de Supabase Storage trae el bucket y la ruta incrustados:
// .../storage/v1/object/public/<bucket>/<ruta-del-archivo>
async function deleteStorageObject(bucket: string, publicUrl: string) {
  if (!supabase) return;
  const marker = `/object/public/${bucket}/`;
  const idx = publicUrl.indexOf(marker);
  if (idx === -1) return;
  const path = decodeURIComponent(publicUrl.slice(idx + marker.length));
  const { error } = await supabase.storage.from(bucket).remove([path]);
  if (error) console.error("No se pudo borrar el archivo físico:", error);
}

// El panel admin y el muro de fotos (GuestMediaContent/GalleryContent) están
// montados al mismo tiempo en la misma pestaña cuando el admin está abierto
// encima de la invitación — cada uno tiene su propia copia del estado, así
// que esperar solo al round-trip de Realtime para que se vean sincronizados
// es más lento de lo necesario. Este evento de window avisa a todos los que
// estén escuchando, en la misma pestaña, al instante.
const GUEST_MEDIA_CHANGED_EVENT = "guest-media-changed";
function broadcastGuestMediaChanged() {
  window.dispatchEvent(new Event(GUEST_MEDIA_CHANGED_EVENT));
}

// Vibración breve en dispositivos compatibles (Android sobre todo — iOS
// Safari no expone la API, así que ahí simplemente no hace nada).
function hapticTap() {
  try { navigator.vibrate?.(12); } catch { /* no soportado, no pasa nada */ }
}

// Si un archivo ya no existe en Storage (por ejemplo, se borró el archivo
// físico pero la fila sobrevivió por una política de RLS faltante), la
// tarjeta queda apuntando a un recuadro roto/fantasma. En cuanto CUALQUIER
// dispositivo detecta que la imagen/video no carga, la escondemos de su
// propia pantalla al instante y de paso intentamos borrar la fila huérfana
// de una vez — así se autolimpia sola en cuanto los permisos de borrado
// estén al día, sin dejar nunca un recuadro vacío a la vista.
function healBrokenMediaRow(id: string) {
  if (!supabase) return;
  supabase.from("guest_media").delete().eq("id", id).then(({ error }) => {
    if (error) console.error("No se pudo autolimpiar la fila huérfana:", error);
    else broadcastGuestMediaChanged();
  });
}

interface GuestMediaItem {
  id: string;
  guestId: string | null;
  name: string;
  folder: string;
  url: string;
  type: "photo" | "video";
  likes: number;
  timestamp: string;
}

interface GalleryComment {
  id: string;
  photoSrc: string;
  name: string;
  message: string;
  timestamp: string;
}

interface GuestRecord {
  id: string;
  slug: string;
  displayName: string;
  side: "ingrid" | "douglas";
  passes: number;
}

interface GuestMediaComment {
  id: string;
  mediaId: string;
  name: string;
  message: string;
  timestamp: string;
}

interface LoveNote {
  id: string;
  guestId: string | null;
  name: string;
  note: string;
  timestamp: string;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const WEDDING_DATE = new Date("2026-12-05T16:30:00-05:00");
const WEDDING_LOCATION = "Playa Francés, Tolú, Sucre, Colombia";

// ─── Calendario ────────────────────────────────────────────────────────────
// Helpers para "agendar" eventos en el calendario del invitado sin depender
// de ninguna librería — un .ics genérico funciona en Apple Calendar y casi
// cualquier otra app, y Google/Outlook además tienen su propio link directo.

interface CalendarEvent {
  title: string;
  description: string;
  location?: string;
  start: Date;
  end: Date;
}

const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";

function buildICS(ev: CalendarEvent): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Ingrid & Douglas//Boda 2026//ES",
    "BEGIN:VEVENT",
    `UID:${crypto.randomUUID()}@ingrid-douglas.boda`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(ev.start)}`,
    `DTEND:${icsDate(ev.end)}`,
    `SUMMARY:${ev.title}`,
    `DESCRIPTION:${ev.description.replace(/\n/g, "\\n")}`,
    ev.location ? `LOCATION:${ev.location}` : "",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
}

function downloadICS(filename: string, ev: CalendarEvent) {
  const blob = new Blob([buildICS(ev)], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function googleCalendarUrl(ev: CalendarEvent): string {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: ev.title,
    dates: `${icsDate(ev.start)}/${icsDate(ev.end)}`,
    details: ev.description,
    location: ev.location || "",
  });
  return `https://www.google.com/calendar/render?${params.toString()}`;
}

function outlookCalendarUrl(ev: CalendarEvent): string {
  const params = new URLSearchParams({
    path: "/calendar/action/compose",
    rru: "addevent",
    subject: ev.title,
    startdt: ev.start.toISOString(),
    enddt: ev.end.toISOString(),
    body: ev.description,
    location: ev.location || "",
  });
  return `https://outlook.live.com/calendar/0/deeplink/compose?${params.toString()}`;
}

const IMG = {
  beach:   "/hero.jpeg",
  hero:    "/hero.jpeg",
  hero2:   "/hero2.jpeg",
  couple1: "/inv1.jpeg",
  couple2: "/inv2.jpeg",
  couple3: "/inv3.jpeg",
  couple4: "/1765143382246.jpg",
  couple5: "/primera cita.jpg",
  // Imágenes para "Nuestra Historia"
  historiaEncuentro: "/primer encuentro.jpg",
  historiaIglesia: "/predicando juntos.jpg",
  historiaCita: "/primera cita.jpg",
  historiaNovios: "/primera cena.jpg",
  historiaCompromiso: "/propuesta.jpg",
  historiaBoda: "/hero.jpeg",
};

const AUDIO_FILE = "/pacto.mp3";
const VIDEO_FILE = "/video.mp4";
const MUSIC_START_VOLUME = 0.2; // 20%

// Debe coincidir EXACTO con el límite de tamaño de archivo configurado en el
// bucket "guest-content" de Supabase — el plan Free de Supabase tope fijo en
// 50MB por archivo (no se puede subir sin pasarse a Pro), así que un video
// que lo supere queda rechazado sin importar lo que diga este código.
const MAX_UPLOAD_MB = 50;
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const oversizeMessage = (file: File) =>
  file.type.startsWith("video")
    ? `El video excede el límite de ${MAX_UPLOAD_MB}MB. Por favor, graba un video más corto o reduce su resolución antes de subirlo.`
    : `"${file.name}" pesa ${(file.size / (1024 * 1024)).toFixed(0)}MB — el máximo permitido es ${MAX_UPLOAD_MB}MB.`;

const SERIF  = "'Playfair Display', serif";
const SANS   = "'Raleway', sans-serif";
const SCRIPT = "'Great Vibes', cursive";

const GOLD      = "#C4A882";
const GOLD_DARK = "#A8886A";
const CREAM     = "#FAF6EE";
const BROWN     = "#3A302A";
const TAN       = "#9C8272";
const ENVELOPE_BEIGE = "#E6DAC0"; // single flat color for the whole envelope — depth comes only from shadow/sheen overlays

// ─── Hooks ────────────────────────────────────────────────────────────────────

function useCountdown(target: Date) {
  const calc = () => {
    const diff = target.getTime() - Date.now();
    if (diff <= 0) return { months: 0, days: 0, hours: 0, minutes: 0, seconds: 0 };
    const s = Math.floor(diff / 1000);
    const months = Math.floor(s / (30 * 24 * 3600));
    const rem = s % (30 * 24 * 3600);
    return {
      months,
      days: Math.floor(rem / (24 * 3600)),
      hours: Math.floor((rem % (24 * 3600)) / 3600),
      minutes: Math.floor((rem % 3600) / 60),
      seconds: rem % 60,
    };
  };
  const [t, setT] = useState(calc);
  useEffect(() => {
    const id = setInterval(() => setT(calc()), 1000);
    return () => clearInterval(id);
  }, []);
  return t;
}

function useReveal(threshold = 0.15) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const obs = new IntersectionObserver(([e]) => { if (e.isIntersecting) setVisible(true); }, { threshold });
    if (ref.current) obs.observe(ref.current);
    return () => obs.disconnect();
  }, []);
  return { ref, visible };
}

/** Prevents the page behind a fullscreen modal/lightbox from scrolling while it's open. */
function useBodyScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [active]);
}

/** Owns the single background-music <audio> element for the whole page.
 *  Playback only ever starts from the envelope tap (a real user gesture);
 *  mute and volume controls act on that same element from anywhere. */
function useBackgroundMusic(startVolume = MUSIC_START_VOLUME) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const fadeId = useRef<number | null>(null);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(startVolume);

  useEffect(() => () => { if (fadeId.current !== null) clearInterval(fadeId.current); }, []);

  const start = () => {
    const audio = audioRef.current;
    if (!audio || !audio.paused) return; // never re-trigger if it's already playing
    audio.muted = false;
    audio.volume = 0;
    audio.play().catch(() => {});

    if (fadeId.current !== null) clearInterval(fadeId.current);
    let v = 0;
    fadeId.current = window.setInterval(() => {
      v = Math.min(v + startVolume / 8, startVolume);
      if (audioRef.current) audioRef.current.volume = v;
      if (v >= startVolume) {
        clearInterval(fadeId.current!);
        fadeId.current = null;
      }
    }, 80);
  };

  const toggleMute = () => {
    setMuted((m) => {
      const next = !m;
      if (audioRef.current) audioRef.current.muted = next;
      return next;
    });
  };

  const adjustVolume = (delta: number) => {
    const next = Math.round(Math.min(1, Math.max(0, volume + delta)) * 100) / 100;
    setVolume(next);
    if (audioRef.current) audioRef.current.volume = next;
  };

  return { audioRef, muted, volume, start, toggleMute, adjustVolume };
}

// ─── Shared Components ────────────────────────────────────────────────────────

function Reveal({ children, delay = 0, y = 28, x = 0 }: {
  children: React.ReactNode; delay?: number; y?: number; x?: number;
}) {
  const { ref, visible } = useReveal();
  return (
    <div ref={ref} style={{
      opacity: visible ? 1 : 0,
      transform: visible ? "none" : `translateY(${y}px) translateX(${x}px)`,
      transition: `opacity 1s ease ${delay}s, transform 1s ease ${delay}s`,
    }}>
      {children}
    </div>
  );
}

function Ornament() {
  return (
    <div className="flex items-center justify-center gap-3 my-6 select-none">
      <div className="h-px flex-1 max-w-[55px]" style={{ background: `linear-gradient(to right, transparent, ${GOLD})` }} />
      <svg width="18" height="18" viewBox="0 0 24 24" fill={GOLD}>
        <path d="M12 2L13.5 8.5L20 7L15.5 12L20 17L13.5 15.5L12 22L10.5 15.5L4 17L8.5 12L4 7L10.5 8.5Z" />
      </svg>
      <div className="h-px flex-1 max-w-[55px]" style={{ background: `linear-gradient(to left, transparent, ${GOLD})` }} />
    </div>
  );
}

function CrossOrnament() {
  return (
    <div className="flex flex-col items-center gap-1 my-8 select-none">
      <svg width="28" height="36" viewBox="0 0 28 40" fill="none">
        <rect x="12" y="0" width="4" height="40" rx="2" fill={GOLD} opacity="0.7" />
        <rect x="0" y="12" width="28" height="4" rx="2" fill={GOLD} opacity="0.7" />
      </svg>
      <div className="flex items-center gap-3 mt-2">
        <div className="h-px w-12" style={{ background: `linear-gradient(to right, transparent, ${GOLD})` }} />
        <span className="text-[10px] tracking-[0.4em] uppercase" style={{ fontFamily: SANS, color: GOLD }}>Dios es amor</span>
        <div className="h-px w-12" style={{ background: `linear-gradient(to left, transparent, ${GOLD})` }} />
      </div>
    </div>
  );
}

/** The couple's own mark — a small flat medallion echoing the envelope's wax
 *  seal, reused across the page as a signature rather than a generic divider. */
/** Monograma I & D: iniciales en Playfair itálica, un "&" caligráfico entre
 *  ellas y un pequeño filete con rombo debajo. Es SVG, así que se ve nítido a
 *  cualquier tamaño (sello de cera, sellos pequeños, pie de página). */
function Monogram({ color, accent = color, size = "100%" }: { color: string; accent?: string; size?: number | string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-label="Ingrid & Douglas" role="img" style={{ display: "block", overflow: "visible" }}>
      <text x="26" y="63" textAnchor="middle" fill={color}
        style={{ fontFamily: SERIF, fontStyle: "italic", fontWeight: 500, fontSize: 50 }}>I</text>
      <text x="74" y="63" textAnchor="middle" fill={color}
        style={{ fontFamily: SERIF, fontStyle: "italic", fontWeight: 500, fontSize: 50 }}>D</text>
      <text x="50" y="59" textAnchor="middle" fill={accent}
        style={{ fontFamily: SCRIPT, fontSize: 28 }}>&amp;</text>
      <g stroke={accent} strokeWidth="1.4" strokeLinecap="round" fill="none" opacity="0.85">
        <line x1="27" y1="75" x2="44" y2="75" />
        <line x1="56" y1="75" x2="73" y2="75" />
      </g>
      <rect x="47" y="72" width="6" height="6" transform="rotate(45 50 75)" fill={accent} opacity="0.9" />
    </svg>
  );
}

function CoupleSeal({ size = 44 }: { size?: number }) {
  return (
    <div
      className="mx-auto flex items-center justify-center select-none relative"
      style={{
        width: size, height: size, borderRadius: "50%",
        background: `radial-gradient(circle at 36% 30%, #F3E9D3 0%, #E1D1AD 30%, #C7B48A 62%, #A6916C 100%)`,
        border: `1px solid rgba(235,222,195,0.6)`,
        boxShadow: "0 3px 10px rgba(60,45,20,0.25), inset 0 1px 2px rgba(255,255,255,0.5), inset 0 -1px 3px rgba(0,0,0,0.25)",
      }}
    >
      {/* Filete interior, como el borde grabado de un sello */}
      <span className="absolute rounded-full pointer-events-none" style={{ inset: size * 0.07, border: "1px solid rgba(92,74,50,0.28)" }} />
      <span style={{ width: size * 0.78, height: size * 0.78, filter: "drop-shadow(0 1px 0 rgba(255,250,238,0.55))" }}>
        <Monogram color="#4E3E2A" accent="#8A6A3A" />
      </span>
    </div>
  );
}

/** Pantalla mínima y elegante mientras se resuelve la personalización del
 *  link (?g=slug) contra Supabase — evita cualquier parpadeo de pantalla en
 *  blanco o de texto genérico antes de mostrar el nombre real del invitado. */
function PreparingInvitationScreen() {
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center"
      style={{ background: "linear-gradient(135deg, #F5EBD9 0%, #FAF6EE 35%, #FFF9F0 65%, #F2EBE0 100%)" }}
    >
      <motion.div
        animate={{ scale: [1, 1.06, 1], opacity: [0.9, 1, 0.9] }}
        transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
      >
        <CoupleSeal size={52} />
      </motion.div>
      <motion.p
        initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3, duration: 0.8 }}
        className="mt-6 text-[11px] tracking-[0.4em] uppercase"
        style={{ fontFamily: SANS, color: "rgba(140,110,70,0.75)" }}
      >
        Preparando tu invitación…
      </motion.p>
    </div>
  );
}

/** Se muestra en vez de toda la invitación cuando el invitado ya avisó que no
 *  puede asistir — no tiene sentido seguir mostrándole la cuenta regresiva,
 *  la galería o el RSVP de un evento al que ya dijo que no va. */
function DeclinedScreen({ name }: { name: string }) {
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center px-8 text-center"
      style={{ background: "linear-gradient(135deg, #F5EBD9 0%, #FAF6EE 35%, #FFF9F0 65%, #F2EBE0 100%)" }}
    >
      <motion.div initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: "spring", damping: 16, stiffness: 200 }}>
        <CoupleSeal size={56} />
      </motion.div>
      <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25, duration: 0.7 }}>
        <h1 className="mt-8 text-3xl" style={{ fontFamily: SERIF, color: "#3A302A", fontStyle: "italic" }}>
          Gracias, {name}
        </h1>
        <Ornament />
        <p className="max-w-xs mx-auto text-sm leading-loose" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
          Lamentamos mucho que no puedas acompañarnos, pero agradecemos de corazón que te tomaras el tiempo de avisarnos con cariño. Te vamos a extrañar ese día.
        </p>
        <p className="mt-8 text-2xl" style={{ fontFamily: SCRIPT, color: "#8A6A3A" }}>
          Ingrid &amp; Douglas
        </p>
      </motion.div>
    </div>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <p className="tracking-[0.5em] text-[10px] uppercase mb-3" style={{ fontFamily: SANS, color: GOLD, fontWeight: 500 }}>
      {children}
    </p>
  );
}

function SectionTitle({ children, italic = true }: { children: React.ReactNode; italic?: boolean }) {
  return (
    <h2 className="text-[#3A302A] text-4xl sm:text-5xl" style={{ fontFamily: SERIF, fontStyle: italic ? "italic" : "normal" }}>
      {children}
    </h2>
  );
}

/** All the "extra" sections collapsed behind circular buttons, 2 per row, so the
 *  page stays short — tapping a circle expands just that section beneath the grid. */
function MoreDetailsHub({ rsvpResult, onRsvpSuccess, guestName, guest }: { rsvpResult: RsvpResult | null; onRsvpSuccess: (result: RsvpResult) => void; guestName: string; guest: GuestRecord | null }) {
  // Nota: cada `content` es un elemento ya construido (no una referencia a
  // función). Esto es importante para RSVPHubContent — si en cambio se
  // envolviera en una función flecha nueva en cada render (como antes), React
  // vería un "componente distinto" cada vez que rsvpName cambia y desmontaría
  // RSVPHubContent justo cuando necesitábamos que abriera el modal de video,
  // perdiendo su estado. Con un elemento JSX, el `type` (RSVPHubContent) sigue
  // siendo la misma función de siempre, así que React preserva su estado.
  const items = [
    { key: "itinerario", icon: Clock,    label: "Itinerario",           title: "Itinerario del día",  content: <TimelineContent />,  featured: false },
    { key: "vestuario",  icon: Shirt,    label: "Código de Vestuario",  title: "Nuestro Estilo",       content: <DressCodeContent />, featured: false },
    { key: "historia",   icon: BookOpen, label: "Nuestra Historia",     title: "Nuestra Historia",     content: <OurStoryContent />,  featured: false },
    { key: "notas",      icon: PenLine,  label: "Nota de Amor",         title: "Déjanos tu nota",      content: <LoveNotesContent guest={guest} />, featured: false },
    { key: "calendario", icon: Calendar, label: "Calendario",           title: "Calendario Inteligente", content: <SmartCalendarContent />, featured: false },
    { key: "hospedaje",  icon: Hotel,    label: "Hospedaje",            title: "Hospedaje",            content: <LodgingInfoContent />, featured: false },
    { key: "regalos",    icon: Gift,     label: "Mesa de Regalos",      title: "Mesa de Regalos",      content: <GiftsContent />,     featured: false },
    { key: "rsvp",       icon: Check,    label: "Confirmar Asistencia", title: rsvpResult ? "¡Gracias!" : "Confirmar Asistencia",
      content: <RSVPHubContent rsvpResult={rsvpResult} onSuccess={onRsvpSuccess} guestName={guestName} guest={guest} />, featured: true },
  ] as const;

  const [open, setOpen] = useState<string | null>(null);
  const active = items.find((i) => i.key === open);
  useBodyScrollLock(!!active);

  return (
    <section className="py-20 px-6" style={{ background: "linear-gradient(160deg, #FAF8F3 0%, #F2EDE3 100%)" }}>
      <div className="max-w-xs mx-auto">
        <Reveal>
          <div className="grid grid-cols-2 gap-x-6 gap-y-10">
            {items.map((item) => (
              <motion.button
                key={item.key}
                onClick={() => { hapticTap(); setOpen(item.key); }}
                whileTap={{ scale: 0.93 }}
                transition={{ duration: 0.15 }}
                className="flex flex-col items-center gap-3 group"
              >
                <div className="relative flex items-center justify-center" style={{ height: 64 }}>
                  {item.featured && (
                    <>
                      <motion.div
                        className="absolute rounded-full"
                        style={{ width: 76, height: 76, background: `radial-gradient(circle, rgba(196,168,130,0.4), transparent 70%)` }}
                        animate={{ scale: [1, 1.3, 1], opacity: [0.65, 0.1, 0.65] }}
                        transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
                      />
                      {/* Anillo estilo "botón de WhatsApp" — dos ondas de borde que se expanden y desvanecen */}
                      {[0, 0.9].map((delay) => (
                        <motion.div
                          key={delay}
                          className="absolute rounded-full"
                          style={{ width: 64, height: 64, border: `2px solid ${GOLD}` }}
                          animate={{ scale: [1, 1.7], opacity: [0.55, 0] }}
                          transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut", delay }}
                        />
                      ))}
                    </>
                  )}
                  <motion.div
                    className="relative w-16 h-16 rounded-full flex items-center justify-center group-hover:scale-105"
                    style={{ background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})`, boxShadow: "0 6px 20px rgba(196,168,130,0.4)" }}
                    animate={item.featured ? { y: [0, -8, 0], rotate: [0, -6, 6, 0] } : undefined}
                    transition={item.featured ? { duration: 1.8, repeat: Infinity, ease: "easeInOut" } : undefined}
                  >
                    <item.icon style={{ width: 22, height: 22, color: CREAM }} />
                  </motion.div>
                </div>
                <p className="text-[10.5px] tracking-[0.18em] uppercase text-center leading-tight"
                  style={{ fontFamily: SANS, color: GOLD, fontWeight: 500 }}>
                  {item.label}
                </p>
              </motion.button>
            ))}
          </div>
        </Reveal>
      </div>

      {/* Modal popup — each circle opens its section as a proper dialog instead of pushing the page down */}
      <AnimatePresence>
        {active && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-center justify-center p-4"
            style={{ background: "rgba(20,14,6,0.82)" }}
            onClick={() => setOpen(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-lg"
              style={{ background: "#FFFBF2", boxShadow: "0 30px 80px rgba(0,0,0,0.4)" }}
            >
              <button
                onClick={() => setOpen(null)}
                aria-label="Cerrar"
                className="absolute top-4 right-4 z-10 w-9 h-9 rounded-full flex items-center justify-center transition-opacity hover:opacity-70"
                style={{ background: "rgba(58,48,42,0.08)" }}
              >
                <X style={{ width: 17, height: 17, color: BROWN }} />
              </button>

              <div className="pt-10 pb-12 px-6 sm:px-10 text-center">
                <div className="w-12 h-12 rounded-full flex items-center justify-center mx-auto mb-4"
                  style={{ background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})` }}>
                  <active.icon style={{ width: 18, height: 18, color: CREAM }} />
                </div>
                <h2 className="text-3xl mb-8" style={{ fontFamily: SCRIPT, color: "#5C4A32" }}>{active.title}</h2>
                {active.content}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function GoldButton({ children, onClick, type = "button", disabled = false, className = "" }: {
  children: React.ReactNode; onClick?: () => void;
  type?: "button" | "submit"; disabled?: boolean; className?: string;
}) {
  return (
    <motion.button
      type={type}
      onClick={disabled ? undefined : () => { hapticTap(); onClick?.(); }}
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.96 }}
      transition={{ duration: 0.15 }}
      className={`flex items-center justify-center gap-2 px-6 py-3 text-xs tracking-[0.3em] uppercase transition-opacity duration-300 disabled:opacity-50 hover:opacity-90 ${className}`}
      style={{ background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})`, color: CREAM, fontFamily: SANS, borderRadius: 2, fontWeight: 500 }}
    >
      {children}
    </motion.button>
  );
}

/** Popup que confirma (o avisa) el resultado de una subida — se cierra solo. */
function UploadFeedbackPopup({ kind, onClose }: { kind: "success" | "error"; onClose: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onClose, 4000);
    return () => window.clearTimeout(t);
  }, [onClose]);

  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-[90] flex items-center justify-center p-4"
        style={{ background: "rgba(20,14,6,0.7)" }}
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.85, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9 }}
          transition={{ type: "spring", damping: 18, stiffness: 220 }}
          onClick={(e) => e.stopPropagation()}
          className="relative max-w-xs w-full text-center p-8"
          style={{ background: "#FFFBF2", borderRadius: 4, boxShadow: "0 20px 60px rgba(0,0,0,0.3)" }}
        >
          <motion.div
            initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.1, type: "spring", damping: 14, stiffness: 220 }}
            className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-5"
            style={{ background: kind === "success" ? `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})` : "rgba(196,96,74,0.15)" }}
          >
            {kind === "success"
              ? <Heart style={{ width: 26, height: 26, fill: CREAM, color: CREAM }} />
              : <X style={{ width: 26, height: 26, color: "#C4604A" }} />}
          </motion.div>
          {kind === "success" ? (
            <>
              <h3 className="text-xl mb-2" style={{ fontFamily: SERIF, color: BROWN, fontStyle: "italic" }}>¡Subido con éxito!</h3>
              <p className="text-sm" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
                Gracias por hacer parte de este sueño 🤍
              </p>
            </>
          ) : (
            <>
              <h3 className="text-xl mb-2" style={{ fontFamily: SERIF, color: BROWN, fontStyle: "italic" }}>No se pudo subir</h3>
              <p className="text-sm" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
                Intenta de nuevo en un momento — revisa tu conexión.
              </p>
            </>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
}

// ─── Ultra-Realistic 3D Envelope ──────────────────────────────────────────────

// Stable random values — computed once, not on every render
const MOTES = Array.from({ length: 30 }, (_, i) => ({
  w:    1 + ((i * 7.31) % 2.4),
  left: (i * 37.13) % 100,
  top:  (i * 53.71) % 100,
  op:   0.12 + ((i * 11.37) % 0.42),
  dur:  4.5 + ((i * 3.13) % 5.5),
  del:  (i * 1.73) % 5,
}));

/** Layered wax seal with embossed cross, rim ring, and specular highlight */
function WaxSeal({ cracked }: { cracked: boolean }) {
  return (
    <div style={{ position: "relative", width: 76, height: 76 }}>
      {/* Destello dorado al quebrarse — un solo pulso breve, no un brillo permanente */}
      <motion.div
        initial={false}
        animate={cracked ? { opacity: [0, 0.9, 0], scale: [0.6, 1.9, 2.4] } : { opacity: 0, scale: 0.6 }}
        transition={{ duration: 0.7, ease: "easeOut" }}
        style={{
          position: "absolute", inset: -20, borderRadius: "50%",
          background: "radial-gradient(circle, rgba(255,248,225,0.9) 0%, rgba(235,210,150,0.5) 40%, transparent 72%)",
          pointerEvents: "none",
        }}
      />
      {/* Outer drip halo */}
      <div style={{
        position: "absolute", inset: -6, borderRadius: "50%",
        background: "radial-gradient(circle at 40% 35%, rgba(180,162,128,0.32), transparent 65%)",
        filter: "blur(4px)",
      }} />
      {/* Drip bleed — irregular wax overflow */}
      <div style={{
        position: "absolute", top: -3, left: -2, width: 80, height: 80,
        borderRadius: "50% 48% 52% 50% / 50% 52% 48% 50%",
        background: "radial-gradient(circle at 42% 38%, #D9C9A8, #B4A17A, #8C7A56)",
        boxShadow: "0 7px 22px rgba(0,0,0,0.55), 0 2px 6px rgba(0,0,0,0.4), inset 0 4px 8px rgba(250,242,222,0.3), inset 0 -4px 8px rgba(0,0,0,0.35)",
      }}>
        {/* Main disc gradient */}
        <div style={{
          position: "absolute", inset: 3, borderRadius: "50%",
          background: "radial-gradient(circle at 36% 30%, #F3E9D3 0%, #E1D1AD 22%, #C7B48A 48%, #A6916C 72%, #86754F 100%)",
          boxShadow: "inset 0 3px 7px rgba(250,242,222,0.4), inset 0 -3px 7px rgba(0,0,0,0.4)",
        }}>
          {/* Fine wax grain */}
          <div style={{
            position: "absolute", inset: 0, borderRadius: "50%", mixBlendMode: "overlay", opacity: 0.25,
            backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)'/%3E%3C/svg%3E")`,
          }} />
          {/* Rim ring — embossed */}
          <div style={{
            position: "absolute", inset: 6, borderRadius: "50%",
            border: "1.5px solid rgba(235,222,195,0.4)",
            boxShadow: "inset 0 1px 4px rgba(0,0,0,0.4), 0 0 0 1px rgba(0,0,0,0.16)",
          }} />
          {/* Inner recessed disc */}
          <div style={{
            position: "absolute", inset: 11, borderRadius: "50%",
            background: "radial-gradient(circle at 38% 32%, #C2AF88, #9C8A64, #7C6C4E)",
            boxShadow: "inset 0 2px 5px rgba(0,0,0,0.45), inset 0 -1px 3px rgba(250,242,222,0.15)",
          }}>
            {/* Embossed I&D monogram */}
            <div style={{
              position: "absolute", inset: 2,
              filter: "drop-shadow(0 1.5px 1px rgba(0,0,0,0.5)) drop-shadow(0 -0.5px 0.5px rgba(255,248,230,0.3))",
            }}>
              <Monogram color="rgba(255,250,238,0.95)" accent="rgba(255,240,210,0.85)" />
            </div>
          </div>

          {/* Specular hot-spot */}
          <div style={{
            position: "absolute", top: 9, left: 13, width: 18, height: 11,
            borderRadius: "50%",
            background: "radial-gradient(ellipse, rgba(255,251,242,0.55) 0%, transparent 100%)",
            transform: "rotate(-25deg)",
          }} />
        </div>

        {/* Crack lines */}
        <svg
          style={{
            position: "absolute", top: -3, left: -2, width: 80, height: 80,
            opacity: cracked ? 1 : 0,
            transition: "opacity 0.2s ease",
            animation: cracked ? "wcrack 0.45s ease forwards" : "none",
          }}
          viewBox="0 0 80 80"
        >
          <line x1="40" y1="6"  x2="45" y2="40" stroke="rgba(255,251,242,0.7)" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="74" y1="40" x2="41" y2="43" stroke="rgba(255,251,242,0.7)" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="40" y1="74" x2="36" y2="42" stroke="rgba(255,251,242,0.7)" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="6"  y1="40" x2="38" y2="39" stroke="rgba(255,251,242,0.7)" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="16" y1="16" x2="37" y2="37" stroke="rgba(255,251,242,0.45)"  strokeWidth="1.2" strokeLinecap="round" />
          <line x1="64" y1="16" x2="43" y2="37" stroke="rgba(255,251,242,0.45)"  strokeWidth="1.2" strokeLinecap="round" />
          <line x1="64" y1="64" x2="43" y2="43" stroke="rgba(255,251,242,0.32)" strokeWidth="1"   strokeLinecap="round" />
          <line x1="16" y1="64" x2="37" y2="43" stroke="rgba(255,251,242,0.32)" strokeWidth="1"   strokeLinecap="round" />
        </svg>
      </div>
    </div>
  );
}

/** Animated beach video, tinted beige to stay minimalist — sits behind the envelope */
function BeachVideoBackdrop() {
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none">
      <video
        autoPlay muted loop playsInline
        preload="auto"
        poster={IMG.hero}
        disablePictureInPicture
        disableRemotePlayback
        style={{
          position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover",
          transform: "translateZ(0)", willChange: "transform", backfaceVisibility: "hidden",
        }}
      >
        <source src={VIDEO_FILE} type="video/mp4" />
      </video>
      {/* Beige tint — keeps el video sutil detrás del sobre */}
      <div style={{
        position: "absolute", inset: 0,
        background: "linear-gradient(135deg, rgba(245,235,217,0.82) 0%, rgba(250,246,238,0.78) 35%, rgba(255,249,240,0.75) 65%, rgba(242,235,224,0.84) 100%)",
      }} />
    </div>
  );
}

function EnvelopeScreen({ onOpen, startMusic, guestName }: { onOpen: () => void; startMusic: () => void; guestName: string }) {
  const [phase, setPhase] = useState<"idle" | "seal-break" | "flap-open" | "card-rise" | "done">("idle");

  const handleTap = () => {
    if (phase !== "idle") return;

    // Direct result of the user's click — browsers allow audio.play() here.
    startMusic();

    // Secuencia más lenta y pausada — cada fase tiene tiempo de respirar antes
    // de que empiece la siguiente, para que se sienta más ceremonioso.
    setPhase("seal-break");
    setTimeout(() => setPhase("flap-open"), 900);
    setTimeout(() => setPhase("card-rise"), 2350);
    setTimeout(() => { setPhase("done"); onOpen(); }, 4500);
  };

  const flapOpen = ["flap-open", "card-rise", "done"].includes(phase);
  const cardUp   = ["card-rise", "done"].includes(phase);
  const exiting  = phase === "done";

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden cursor-pointer select-none"
      style={{
        // PRIORIDAD 3: Diseño minimalista beige elegante
        background: "linear-gradient(135deg, #F5EBD9 0%, #FAF6EE 35%, #FFF9F0 65%, #F2EBE0 100%)",
      }}
      onClick={handleTap}
    >
      <BeachVideoBackdrop />

      {/* Ambient overlay beige */}
      <div className="absolute inset-0 pointer-events-none" style={{
        background: "radial-gradient(ellipse 65% 52% at 50% 54%, rgba(196,168,130,0.08) 0%, transparent 100%)",
      }} />

      {/* Floating motes */}
      {MOTES.map((m, i) => (
        <div key={i} className="absolute rounded-full pointer-events-none" style={{
          width: m.w + "px", height: m.w + "px",
          background: `rgba(196,168,130,${m.op * 0.5})`,
          left: m.left + "%", top: m.top + "%",
          animation: `wfloat ${m.dur}s ease-in-out ${m.del}s infinite`,
        }} />
      ))}

      {/* Top label */}
      <motion.div
        initial={{ opacity: 0, y: -22 }}
        animate={{ opacity: exiting ? 0 : 1, y: 0 }}
        transition={{ duration: 1.5, delay: 0.7, ease: "easeOut" }}
        className="relative z-10 text-center mb-10 sm:mb-14"
      >
        <p className="tracking-[0.55em] uppercase mb-2" style={{ fontFamily: SANS, color: "rgba(156,130,100,0.8)", fontSize: 9.9 }}>
          Una invitación especial
        </p>
        <p className="leading-tight max-w-[300px] mx-auto px-4" style={{ fontFamily: SCRIPT, color: "#8A7654", fontSize: guestName ? 31 : 33 }}>
          {guestName ? `para: ${guestName}` : "para ti"}
        </p>
      </motion.div>

      {/* ══ Envelope group — floats gently at idle ══
          Nota de rendimiento: el bamboleo en reposo antes solo animaba "y"
          Y "rotateX" a la vez — animar rotateX dentro de un contexto con
          perspective obliga al navegador a recalcular una matriz 3D completa
          en cada frame, compitiendo por GPU con la decodificación del video
          de fondo (la causa más probable de que se sintiera menos fluido en
          Android). Ahora en reposo solo se mueve en "y" (2D, mucho más
          barato) — el giro 3D se reserva para cuando el sobre realmente se
          abre. */}
      <motion.div
        className="relative z-10"
        animate={
          exiting
            ? { y: -180, opacity: 0, scale: 0.72, rotateX: 12 }
            : { y: [0, -7, 0] }
        }
        transition={
          exiting
            ? { duration: 1.3, ease: [0.4, 0, 1, 1] }
            : { y: { duration: 4.5, repeat: Infinity, ease: "easeInOut" } }
        }
        style={{ perspective: 900, perspectiveOrigin: "50% 85%", willChange: "transform" }}
      >
        <div style={{ width: "min(370px, 90vw)", position: "relative" }}>

          {/* ── Multi-layer cast shadow — spreads and softens as the card lifts, grounding the paper ── */}
          <motion.div
            animate={{
              width: cardUp ? "96%" : "88%",
              opacity: cardUp ? 0.5 : 0.35,
            }}
            transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
            style={{
              position: "absolute", bottom: -32, left: "50%",
              transform: "translateX(-50%)",
              height: 32,
              background: "radial-gradient(ellipse, rgba(150,130,100,0.35) 0%, rgba(150,130,100,0.15) 55%, transparent 100%)",
              filter: "blur(18px)",
              borderRadius: "50%",
            }}
          />
          <motion.div
            animate={{ width: cardUp ? "72%" : "60%", opacity: cardUp ? 0.32 : 0.25 }}
            transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
            style={{
              position: "absolute", bottom: -16, left: "50%",
              transform: "translateX(-50%)",
              height: 16,
              background: "rgba(150,130,100,0.25)",
              filter: "blur(9px)",
              borderRadius: "50%",
            }}
          />

          {/* ── 3D scene ── */}
          <div style={{ aspectRatio: "1.65 / 1", position: "relative", transformStyle: "preserve-3d" }}>

            {/* ══ ENVELOPE BODY ══ */}
            <div style={{
              position: "absolute", inset: 0,
              borderRadius: 5,
              background: ENVELOPE_BEIGE,
              boxShadow: `
                0 40px 100px rgba(0,0,0,0.22),
                0 14px 35px rgba(0,0,0,0.16),
                0 5px 12px rgba(0,0,0,0.1),
                inset 0 1.5px 0 rgba(255,255,255,0.55),
                inset 0 -2px 0 rgba(0,0,0,0.1)
              `,
              overflow: "hidden",
            }}>

              {/* Paper fibre noise */}
              <div style={{
                position: "absolute", inset: 0, mixBlendMode: "overlay", opacity: 0.35,
                backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='280' height='280'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.78' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='280' height='280' filter='url(%23n)' opacity='1'/%3E%3C/svg%3E")`,
              }} />

              {/* Top-left specular sheen */}
              <div style={{
                position: "absolute", inset: 0,
                background: "linear-gradient(138deg, rgba(255,255,255,0.32) 0%, transparent 42%)",
                borderRadius: 5,
              }} />

              {/* Centre spine */}
              <div style={{
                position: "absolute", top: 0, left: "50%", bottom: 0, width: 1,
                background: "linear-gradient(to bottom, transparent, rgba(0,0,0,0.16) 20%, rgba(0,0,0,0.16) 80%, transparent)",
                transform: "translateX(-0.5px)",
              }} />
              <div style={{
                position: "absolute", top: 0, left: "50%", bottom: 0, width: 2,
                background: "linear-gradient(to bottom, transparent, rgba(255,255,255,0.25) 20%, rgba(255,255,255,0.25) 80%, transparent)",
                transform: "translateX(0.5px)",
              }} />

              {/* Side triangle folds (bottom) — same beige, just shaded darker via a black overlay */}
              <div style={{
                position: "absolute", bottom: 0, left: 0, width: 0, height: 0,
                borderStyle: "solid", borderWidth: "0 0 105px 186px",
                borderColor: "transparent transparent rgba(0,0,0,0.13) transparent",
              }} />
              <div style={{
                position: "absolute", bottom: 0, right: 0, width: 0, height: 0,
                borderStyle: "solid", borderWidth: "0 186px 105px 0",
                borderColor: "transparent rgba(0,0,0,0.13) transparent transparent",
              }} />

              {/* ── FLAP ── */}
              <div
                style={{
                  position: "absolute", top: 0, left: 0, right: 0,
                  height: "62%",
                  transformOrigin: "50% 0%",
                  transform: flapOpen ? "rotateX(-178deg)" : "rotateX(0deg)",
                  // Antes tenía un "overshoot" (rebote) que se sentía menos
                  // pulido — esta curva (expo-out, la misma que ya usan la
                  // carta y otros elementos) desacelera suave y sin rebote.
                  transition: flapOpen ? "transform 1.7s cubic-bezier(0.16, 1, 0.3, 1)" : "none",
                  transformStyle: "preserve-3d",
                  willChange: "transform",
                  zIndex: flapOpen ? 1 : 6,
                }}
              >
                {/* Front face of flap — same flat beige as the body, shaded only by an overlay */}
                <div style={{
                  position: "absolute", inset: 0,
                  clipPath: "polygon(0 0, 100% 0, 50% 100%)",
                  background: ENVELOPE_BEIGE,
                  borderRadius: "5px 5px 0 0",
                  backfaceVisibility: "hidden",
                }}>
                  <div style={{
                    position: "absolute", inset: 0,
                    background: "linear-gradient(168deg, rgba(255,255,255,0.35) 0%, transparent 45%, rgba(0,0,0,0.1) 100%)",
                  }} />
                </div>

                {/* Wax seal — sits at bottom-centre of flap; se presiona y se parte al tocar */}
                <div style={{
                  position: "absolute", bottom: "2%", left: "50%",
                  transform: "translateX(-50%)",
                  zIndex: 10,
                }}>
                  <motion.div
                    animate={
                      phase === "idle"
                        ? { scale: 1, rotate: 0, opacity: 1 }
                        : phase === "seal-break"
                          ? { scale: [1, 0.86, 1.12, 0.9], rotate: [0, -3, 4, -8], opacity: 1 }
                          : { scale: 0.5, rotate: 24, opacity: 0 }
                    }
                    transition={
                      phase === "seal-break"
                        ? { duration: 0.8, times: [0, 0.35, 0.65, 1], ease: "easeInOut" }
                        : { duration: 0.7, ease: "easeIn" }
                    }
                  >
                    <WaxSeal cracked={phase !== "idle"} />
                  </motion.div>
                </div>
              </div>

              {/* Shadow cast inside envelope when flap opens */}
              <div style={{
                position: "absolute", top: 0, left: 0, right: 0, height: "62%",
                background: "linear-gradient(to bottom, rgba(0,0,0,0.15) 0%, transparent 65%)",
                clipPath: "polygon(0 0, 100% 0, 50% 100%)",
                opacity: flapOpen ? 1 : 0,
                transition: "opacity 0.7s ease 0.35s",
                pointerEvents: "none", zIndex: 2,
              }} />

              {/* Resplandor cálido que se asoma justo antes de que la carta suba — da la
                  sensación de que hay luz saliendo del sobre, no solo una tarjeta */}
              <motion.div
                initial={false}
                animate={{ opacity: flapOpen ? [0, 0.8, 0.4] : 0, scale: flapOpen ? [0.6, 1.3] : 0.6 }}
                transition={{ duration: 1.5, ease: "easeOut", delay: 0.2 }}
                style={{
                  position: "absolute", left: "50%", bottom: 18, width: 140, height: 140,
                  transform: "translateX(-50%)",
                  background: "radial-gradient(circle, rgba(255,246,214,0.9) 0%, transparent 70%)",
                  pointerEvents: "none", zIndex: 2,
                }}
              />

              {/* ── INNER CARD ── */}
              <motion.div
                animate={
                  exiting
                    ? { y: -260, opacity: 0, scale: 1.35, rotateX: -10 }
                    : cardUp
                      ? { y: -122, opacity: 1, scale: 1.04, rotateX: -4 }
                      : { y: 0, opacity: flapOpen ? 1 : 0, scale: 0.97, rotateX: 0 }
                }
                transition={
                  exiting
                    ? { duration: 1.3, ease: [0.4, 0, 1, 1] }
                    : cardUp
                      // Spring en vez de una curva fija — se comporta como algo con
                      // peso real (una leve inercia natural al frenar), en vez de
                      // desacelerar de forma perfectamente matemática.
                      ? { type: "spring", damping: 15, stiffness: 70, mass: 1.1, delay: 0.1 }
                      : { duration: 1.4, ease: [0.16, 1, 0.3, 1], delay: 0.3 }
                }
                style={{
                  position: "absolute",
                  left: 20, right: 20, bottom: 18,
                  height: "83%",
                  borderRadius: 3, zIndex: 3, overflow: "hidden",
                  background: "linear-gradient(158deg, #FFFBF2 0%, #FBF5E2 38%, #F6EECF 100%)",
                  boxShadow: `
                    0 -8px 28px rgba(0,0,0,0.15),
                    0  3px 10px rgba(0,0,0,0.08),
                    inset 0 1px 0 rgba(255,255,255,0.85)
                  `,
                }}
              >
                {/* Card paper texture */}
                <div style={{
                  position: "absolute", inset: 0, mixBlendMode: "overlay", opacity: 0.3,
                  backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.88' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='200' height='200' filter='url(%23n)' opacity='1'/%3E%3C/svg%3E")`,
                }} />

                {/* Content */}
                <div style={{
                  position: "absolute", inset: 0,
                  display: "flex", flexDirection: "column",
                  alignItems: "center", justifyContent: "center", gap: 5,
                }}>
                  <svg width="13" height="18" viewBox="0 0 13 18" fill="none" style={{ opacity: 0.6 }}>
                    <rect x="5.5" y="0" width="2" height="18" rx="1" fill={GOLD} />
                    <rect x="0"   y="5.5" width="13" height="2" rx="1" fill={GOLD} />
                  </svg>
                  <span style={{ fontFamily: SANS, color: "rgba(158,122,65,0.88)", fontSize: 8.25, letterSpacing: "0.52em", textTransform: "uppercase" }}>
                    Invitación
                  </span>
                  <span style={{ fontFamily: SCRIPT, color: "#3E2C18", fontSize: 25.3, lineHeight: 1.1 }}>
                    Ingrid & Douglas
                  </span>
                  <span style={{ fontFamily: SANS, color: "rgba(135,100,50,0.82)", fontSize: 9.35, letterSpacing: "0.3em" }}>
                    5 · XII · 2026
                  </span>
                </div>
              </motion.div>

            </div>{/* /body */}
          </div>{/* /3D scene */}
        </div>{/* /width */}
      </motion.div>

      {/* Tap hint */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: phase === "idle" ? 1 : 0 }}
        transition={{ delay: 2.4, duration: 1.1 }}
        className="absolute bottom-12 flex flex-col items-center gap-3 z-10"
      >
        <p className="tracking-[0.5em] uppercase" style={{ fontFamily: SANS, color: "rgba(156,120,80,0.68)", fontSize: 9.9 }}>
          Toca para abrir
        </p>
        <motion.div animate={{ y: [0, 8, 0] }} transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}>
          <ChevronDown style={{ color: "rgba(156,120,80,0.65)", width: 15, height: 15 }} />
        </motion.div>
      </motion.div>
    </div>
  );
}

// ─── Hero ─────────────────────────────────────────────────────────────────────

function HeroSection() {
  const [scroll, setScroll] = useState(0);
  useEffect(() => {
    const h = () => setScroll(window.scrollY);
    window.addEventListener("scroll", h, { passive: true });
    return () => window.removeEventListener("scroll", h);
  }, []);

  return (
    <section className="relative overflow-hidden" style={{ height: "100svh" }}>
      <div className="absolute inset-0 bg-cover bg-center" style={{
        backgroundImage: `url(${IMG.hero})`,
        transform: `translateY(${scroll * 0.45}px)`,
        height: "130%", top: "-15%",
      }} />
      <div className="absolute inset-0" style={{
        background: "linear-gradient(to bottom, rgba(15,10,5,0.4) 0%, rgba(15,10,5,0.2) 40%, rgba(15,10,5,0.6) 100%)",
      }} />

      <div className="relative h-full flex flex-col items-center justify-center text-center px-6 z-10">
        <motion.div initial={{ opacity: 0, y: -15 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1.2, delay: 0.3 }} className="mb-5">
          <CoupleSeal size={48} />
        </motion.div>

        <div style={{ transform: "translateY(30px)" }}>
          <motion.h1
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 1.6, delay: 0.6 }}
            style={{ fontFamily: SCRIPT, color: CREAM, lineHeight: 1.15 }}
            className="text-6xl sm:text-7xl md:text-8xl mb-4"
          >
            Ingrid y Douglas
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 1.2, delay: 1.2 }}
            className="text-[17px] tracking-[0.32em] uppercase"
            style={{ fontFamily: SANS, color: "#E8DECE", fontWeight: 300 }}
          >
            Nos casamos
          </motion.p>
        </div>

        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.4 }} className="my-6">
          <Ornament />
        </motion.div>

        <motion.p
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 1.2, delay: 1.6 }}
          className="text-[18px] max-w-sm leading-relaxed"
          style={{ fontFamily: SANS, color: "rgba(235,222,205,0.85)", fontWeight: 300 }}
        >
          Con la bendición de Dios, la compañía de nuestras familias y la presencia de aquellos que más amamos,
          celebramos el comienzo de esta hermosa historia de amor.
        </motion.p>

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1.2, delay: 1.9 }}
          className="text-[18px] mt-4 italic"
          style={{ fontFamily: SCRIPT, color: "rgba(230,215,195,0.75)" }}
        >
          "Por tanto, lo que Dios juntó, no lo separe el hombre" — Marcos 10:9
        </motion.p>

        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 2.5 }} className="absolute bottom-10">
          <motion.div animate={{ y: [0, 8, 0] }} transition={{ duration: 2.2, repeat: Infinity }}>
            <ChevronDown style={{ color: GOLD, width: 20, height: 20 }} />
          </motion.div>
        </motion.div>
      </div>
    </section>
  );
}

// ─── Details ──────────────────────────────────────────────────────────────────

function DetailsSection() {
  const gcalUrl = "https://calendar.google.com/calendar/render?action=TEMPLATE&text=Boda+Ingrid+%26+Douglas&dates=20261205T163000Z/20261206T040000Z&details=Ceremonia+de+boda+en+Playa+Franc%C3%A9s%2C+Tulu+Cove%C3%B1as%2C+Sucre%2C+Colombia&location=Playa+Franc%C3%A9s%2C+Cove%C3%B1as%2C+Colombia";

  // Apple/Outlook don't have a shareable web link like Google Calendar — a
  // downloadable .ics file is the standard way to add the event on those apps.
  const icsContent = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:boda-ingrid-douglas-20261205@invitacion",
    "DTSTAMP:20260101T000000Z",
    "DTSTART:20261205T163000Z",
    "DTEND:20261206T040000Z",
    "SUMMARY:Boda Ingrid & Douglas",
    "DESCRIPTION:Ceremonia de boda en Playa Francés\\, Tulú Coveñas\\, Sucre\\, Colombia",
    "LOCATION:Playa Francés\\, Coveñas\\, Colombia",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const icsUrl = `data:text/calendar;charset=utf-8,${encodeURIComponent(icsContent)}`;

  return (
    <section className="py-28 px-6" style={{ background: "linear-gradient(160deg, #FAF8F3 0%, #F2EDE3 100%)" }}>
      <div className="max-w-2xl mx-auto">
        {/* Main heading */}
        <Reveal>
          <div className="text-center mb-16">
            <h2 className="text-5xl sm:text-6xl mb-3" style={{ fontFamily: SCRIPT, color: "#5C4A32" }}>
              Ingrid y Douglas
            </h2>
            <Ornament />
            <p className="text-base leading-loose mt-6 max-w-lg mx-auto" style={{ fontFamily: SANS, color: TAN, fontWeight: 300, fontStyle: "italic" }}>
              "Mi amado habló, y me dijo: Levántate, oh amiga mía, hermosa mía, y ven. Porque he aquí ha pasado el invierno, se ha mudado, la lluvia se fue; se han mostrado las flores en la tierra, el tiempo de la canción ha venido, y en nuestro país se ha oído la voz de la tórtola."
            </p>
            <p className="text-[10px] tracking-[0.35em] uppercase mt-3" style={{ fontFamily: SANS, color: GOLD }}>
              Cantares 2:10-12 (RVR1960)
            </p>
          </div>
        </Reveal>

        {/* Event details */}
        <div className="space-y-4 mb-12">
          {[
            { Icon: Calendar, label: "Fecha", value: "5 de diciembre, 2026" },
            { Icon: Clock, label: "Hora", value: "4:30 PM" },
            { Icon: MapPin, label: "Lugar", value: "Playa Francés\nTolu Coveñas, Sucre\nColombia" },
          ].map(({ Icon, label, value }, i) => (
            <Reveal key={label} delay={i * 0.1}>
              <div className="p-5 flex items-start gap-4" style={{
                background: "rgba(242,237,227,0.7)",
                border: `1px solid rgba(196,168,130,0.2)`,
                borderRadius: 4,
              }}>
                <Icon style={{ color: GOLD, width: 18, height: 18, flexShrink: 0, marginTop: 2 }} />
                <div className="text-left flex-1">
                  <p className="text-[10px] tracking-[0.35em] uppercase mb-2" style={{ fontFamily: SANS, color: GOLD }}>
                    {label}
                  </p>
                  <p className="text-base whitespace-pre-line leading-relaxed" style={{ fontFamily: SERIF, color: BROWN }}>
                    {value}
                  </p>
                </div>
              </div>
            </Reveal>
          ))}
        </div>

        {/* Gratitude message */}
        <Reveal delay={0.5}>
          <div className="mb-12 text-center">
            <h3 className="text-2xl mb-4" style={{ fontFamily: SCRIPT, color: "#5C4A32" }}>
              Nuestro Agradecimiento
            </h3>
            <p className="text-base leading-relaxed" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
              No hay palabras suficientes para expresar nuestra gratitud en que ustedes sean parte de este hermoso sueño.
              Su presencia y amor significan el mundo para nosotros. Gracias por acompañarnos en este viaje extraordinario 
              y por celebrar con nosotros uno de los momentos más importantes de nuestras vidas.
            </p>
          </div>
        </Reveal>

        {/* Calendar buttons */}
        <Reveal delay={0.6}>
          <div className="flex flex-wrap gap-2 justify-center">
            {[
              { label: "Google Calendar", url: gcalUrl, download: undefined },
              { label: "Apple / Outlook", url: icsUrl, download: "boda-ingrid-douglas.ics" },
            ].map(({ label, url, download }) => (
              <a key={label} href={url} target="_blank" rel="noopener noreferrer" download={download}
                className="px-4 py-2 text-[10px] tracking-widest uppercase transition-all duration-300"
                style={{ fontFamily: SANS, color: TAN, border: `1px solid rgba(196,168,130,0.35)`, borderRadius: 4 }}
              >
                + {label}
              </a>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}

// ─── Bible Verse Banner ───────────────────────────────────────────────────────

function VerseBanner() {
  return (
    <section className="py-20 px-8 relative overflow-hidden" style={{
      backgroundImage: `url(${IMG.beach})`,
      backgroundSize: "cover", backgroundPosition: "center", backgroundAttachment: "fixed",
    }}>
      <div className="absolute inset-0" style={{ background: "rgba(12,8,3,0.8)" }} />
      <div className="relative z-10 max-w-md mx-auto text-center">
        <Reveal>
          <svg width="28" height="36" viewBox="0 0 28 40" fill="none" className="mx-auto mb-6">
            <rect x="12" y="0" width="4" height="40" rx="2" fill={GOLD} opacity="0.75" />
            <rect x="0" y="12" width="28" height="4" rx="2" fill={GOLD} opacity="0.75" />
          </svg>
          <p className="text-[25px] sm:text-[29px] leading-relaxed mb-4" style={{ fontFamily: SCRIPT, color: "#EDE4D0" }}>
            "El amor es sufrido, es benigno; el amor no tiene envidia, el amor no es jactancioso, no se envanece;<br />
            no hace nada indebido, no busca lo suyo, no se irrita, no guarda rencor;<br />
            no se goza de la injusticia, mas se goza de la verdad.<br />
            Todo lo sufre, todo lo cree, todo lo espera, todo lo soporta."
          </p>
          <p className="text-[11px] tracking-[0.4em] uppercase mt-4" style={{ fontFamily: SANS, color: GOLD }}>
            1 Corintios 13:4-7 
          </p>
        </Reveal>
      </div>
    </section>
  );
}

// ─── Countdown ────────────────────────────────────────────────────────────────

/** Un dígito de un reloj tipo "split-flap" (aeropuerto viejo) — voltea en 3D
 *  cada vez que el valor cambia, en vez de solo aparecer el número nuevo. */
function FlipUnit({ label, val }: { label: string; val: number }) {
  const display = String(val).padStart(2, "0");
  return (
    <div className="flex flex-col items-center gap-2">
      <div
        className="relative flex items-center justify-center overflow-hidden w-16 h-16 sm:w-20 sm:h-20"
        style={{
          background: "rgba(196,168,130,0.1)",
          border: `1px solid rgba(196,168,130,0.4)`,
          borderRadius: 2,
          perspective: 240,
        }}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={display}
            initial={{ rotateX: 90, opacity: 0 }}
            animate={{ rotateX: 0, opacity: 1 }}
            exit={{ rotateX: -90, opacity: 0 }}
            transition={{ duration: 0.45, ease: "easeInOut" }}
            className="absolute text-2xl sm:text-3xl tabular-nums"
            style={{ fontFamily: SERIF, color: BROWN, fontWeight: 400 }}
          >
            {display}
          </motion.span>
        </AnimatePresence>
        {/* Costura central — el detalle que lo hace leer como un reloj de volteo */}
        <div style={{ position: "absolute", left: 0, right: 0, top: "50%", height: 1, background: "rgba(90,70,45,0.18)", zIndex: 1 }} />
      </div>
      <span className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: GOLD }}>
        {label}
      </span>
    </div>
  );
}

function CountdownSection() {
  const { months, days, hours, minutes, seconds } = useCountdown(WEDDING_DATE);
  const units = [
    { label: "Meses", val: months },
    { label: "Días",  val: days },
    { label: "Horas", val: hours },
    { label: "Min",   val: minutes },
    { label: "Seg",   val: seconds },
  ];

  return (
    <section className="py-28 px-6" style={{ background: "linear-gradient(160deg, #FAF8F3 0%, #F2EDE3 100%)" }}>
      <div className="max-w-2xl mx-auto text-center">
        <Reveal>
          <SectionLabel>Cuenta regresiva</SectionLabel>
          <p className="text-3xl mt-1 mb-2" style={{ fontFamily: SCRIPT, color: "#5C4A32" }}>Faltan…</p>
          <Ornament />
        </Reveal>

        <div className="flex flex-wrap justify-center gap-3 sm:gap-5 mt-4">
          {units.map(({ label, val }, i) => (
            <Reveal key={label} delay={i * 0.09}>
              <FlipUnit label={label} val={val} />
            </Reveal>
          ))}
        </div>

        <Reveal delay={0.5}>
          <p className="mt-8 text-sm" style={{ fontFamily: SERIF, color: TAN, fontStyle: "italic" }}>
            5 de diciembre · 4:30 PM · Playa Francés, Tolú, Sucre, Colombia
          </p>
        </Reveal>
      </div>
    </section>
  );
}

// ─── Video Background Section ─────────────────────────────────────────────

function VideoSection() {
  const videoRef = useRef<HTMLVideoElement>(null);

  // En Android decodificar un video full-bleed mientras está fuera de vista
  // (por ejemplo antes de llegar a esta sección scrolleando) es una causa
  // común de que se sienta menos fluido que en iPhone — lo pausamos cuando
  // no está a la vista y lo retomamos justo al entrar en pantalla.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) el.play().catch(() => {});
        else el.pause();
      },
      { threshold: 0.15 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section className="relative overflow-hidden" style={{ height: "100svh" }}>
      {/* Video background — always muted; pacto.mp3 is the only audio source on the page */}
      <video
        ref={videoRef}
        muted
        loop
        playsInline
        preload="auto"
        poster={IMG.hero}
        disablePictureInPicture
        disableRemotePlayback
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          transform: "translateZ(0)",
          willChange: "transform",
          backfaceVisibility: "hidden",
        }}
      >
        <source src={VIDEO_FILE} type="video/mp4" />
      </video>

      {/* Dark overlay */}
      <div
        className="absolute inset-0"
        style={{
          background: "radial-gradient(circle at center, rgba(0,0,0,0.35) 0%, rgba(0,0,0,0.65) 100%)",
        }}
      />

      {/* Content overlay */}
      <div className="relative h-full flex flex-col items-center justify-center text-center px-6 z-10">
        <Reveal>
          <h2 className="text-4xl sm:text-5xl md:text-6xl mb-6" style={{ fontFamily: SCRIPT, color: CREAM }}>
            Cordón de tres dobleces
          </h2>
          <Ornament />
          <p className="text-base leading-relaxed max-w-md mx-auto mt-6 italic" style={{ fontFamily: SANS, color: "#E8DECE", fontWeight: 300 }}>
            "Y si alguno prevaleciere contra uno, dos le resistirán; y cordón de tres dobleces no se rompe pronto."
          </p>
          <p className="text-xs tracking-[0.4em] uppercase mt-4" style={{ fontFamily: SANS, color: GOLD }}>
            Eclesiastés 4:12 
          </p>
        </Reveal>
      </div>
    </section>
  );
}

// ─── Timeline Section ─────────────────────────────────────────────────────────

function TimelineContent() {
  const schedule = [
    { time: "4:30 PM", event: "Ceremonia", desc: "Frente al mar" },
    { time: "5:30 PM", event: "Sesión de fotos", desc: "Momentos para el recuerdo" },
    { time: "6:30 PM", event: "Entrada y baile de novios", desc: "Primer baile" },
    { time: "7:00 PM", event: "Brindis y bienvenida", desc: "Con familiares y amigos" },
    { time: "7:30 PM", event: "Cena", desc: "Deliciosa cena servida" },
    { time: "9:00 PM", event: "Celebración", desc: "A celebrar" },
    { time: "Hasta el amanecer", event: "Sorpresa", desc: "Momentos inolvidables" },
  ];

  return (
    <div className="max-w-2xl mx-auto">
      <Ornament />
      <div className="space-y-6 mt-6">
        {schedule.map((item, idx) => (
          <Reveal key={idx} delay={idx * 0.06}>
            <div className="flex gap-6 items-start">
              {/* Timeline circle and line */}
              <div className="flex flex-col items-center">
                <div
                  className="w-4 h-4 rounded-full z-10 ring-4"
                  style={{
                    background: GOLD,
                    ringColor: "rgba(196,168,130,0.2)",
                  }}
                />
                {idx !== schedule.length - 1 && (
                  <div
                    className="w-1 flex-1"
                    style={{
                      height: "60px",
                      background: `linear-gradient(to bottom, ${GOLD}, transparent)`,
                    }}
                  />
                )}
              </div>

              {/* Content */}
              <div className="pt-1 pb-4 flex-1">
                <p className="text-[10px] tracking-[0.35em] uppercase mb-2" style={{ fontFamily: SANS, color: GOLD, fontWeight: 600 }}>
                  {item.time}
                </p>
                <h3 className="text-lg mb-1" style={{ fontFamily: SERIF, color: BROWN }}>
                  {item.event}
                </h3>
                <p className="text-sm" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
                  {item.desc}
                </p>
              </div>
            </div>
          </Reveal>
        ))}
      </div>
    </div>
  );
}

// ─── Calendario Inteligente ────────────────────────────────────────────────

const PRE_WEDDING_TASKS = [
  { key: "tiquetes",  label: "Comprar tiquetes",        icon: Plane, daysBefore: 90 },
  { key: "hospedaje", label: "Reservar hospedaje",       icon: Hotel, daysBefore: 75 },
  { key: "outfit",    label: "Comprar vestido o traje",  icon: Shirt, daysBefore: 45 },
  { key: "permiso",   label: "Solicitar permiso laboral",icon: Check, daysBefore: 30 },
  { key: "viaje",     label: "Organizar viaje",          icon: Navigation, daysBefore: 21 },
  { key: "regalo",    label: "Preparar regalo",          icon: Gift, daysBefore: 14 },
];

function SmartCalendarContent() {
  const weddingEnd = new Date(WEDDING_DATE.getTime() + 4 * 60 * 60 * 1000);
  const weddingEvent: CalendarEvent = {
    title: "Boda de Ingrid & Douglas",
    description: "¡Nos casamos! Te esperamos para celebrar juntos este día tan especial.",
    location: WEDDING_LOCATION,
    start: WEDDING_DATE,
    end: weddingEnd,
  };

  return (
    <div className="max-w-lg mx-auto">
      <Ornament />
      <p className="text-sm leading-relaxed max-w-sm mx-auto mt-2 mb-8 text-center" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
        Agenda nuestra boda y prepárate con tiempo — te dejamos recordatorios listos para descargar.
      </p>

      <Reveal>
        <p className="text-[10px] tracking-[0.35em] uppercase mb-4 text-center" style={{ fontFamily: SANS, color: GOLD }}>
          Agendar la boda · 5 Dic 2026 · 4:30 PM
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center mb-10">
          <a
            href={googleCalendarUrl(weddingEvent)} target="_blank" rel="noopener noreferrer"
            onClick={hapticTap}
            className="flex items-center justify-center gap-2 px-5 py-3 text-xs tracking-widest uppercase transition-transform active:scale-95"
            style={{ fontFamily: SANS, background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})`, color: CREAM, borderRadius: 2 }}
          >
            <Calendar style={{ width: 14, height: 14 }} /> Google Calendar
          </a>
          <a
            href={outlookCalendarUrl(weddingEvent)} target="_blank" rel="noopener noreferrer"
            onClick={hapticTap}
            className="flex items-center justify-center gap-2 px-5 py-3 text-xs tracking-widest uppercase transition-transform active:scale-95"
            style={{ fontFamily: SANS, color: BROWN, border: `1px solid rgba(196,168,130,0.4)`, borderRadius: 2 }}
          >
            <Calendar style={{ width: 14, height: 14 }} /> Outlook
          </a>
          <button
            onClick={() => { hapticTap(); downloadICS("boda-ingrid-douglas.ics", weddingEvent); }}
            className="flex items-center justify-center gap-2 px-5 py-3 text-xs tracking-widest uppercase transition-transform active:scale-95"
            style={{ fontFamily: SANS, color: BROWN, border: `1px solid rgba(196,168,130,0.4)`, borderRadius: 2 }}
          >
            <Download style={{ width: 14, height: 14 }} /> Apple / .ics
          </button>
        </div>
      </Reveal>

      <Reveal delay={0.1}>
        <p className="text-[10px] tracking-[0.35em] uppercase mb-4 text-center" style={{ fontFamily: SANS, color: GOLD }}>
          Eventos previos — recordatorios sugeridos
        </p>
        <div className="space-y-2">
          {PRE_WEDDING_TASKS.map((task) => {
            const suggested = new Date(WEDDING_DATE.getTime() - task.daysBefore * 24 * 60 * 60 * 1000);
            const dayAfter = new Date(suggested.getTime() + 24 * 60 * 60 * 1000);
            return (
              <div key={task.key} className="flex items-center justify-between gap-3 px-4 py-3" style={{ border: `1px solid rgba(196,168,130,0.2)`, borderRadius: 4 }}>
                <div className="flex items-center gap-3 min-w-0">
                  <task.icon style={{ width: 16, height: 16, color: GOLD, flexShrink: 0 }} />
                  <div className="min-w-0">
                    <p className="text-sm truncate" style={{ fontFamily: SANS, color: BROWN }}>{task.label}</p>
                    <p className="text-[10px]" style={{ fontFamily: SANS, color: TAN }}>
                      Sugerido: {suggested.toLocaleDateString("es-CO", { day: "numeric", month: "long" })}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    hapticTap();
                    downloadICS(`${task.key}.ics`, {
                      title: task.label,
                      description: `Recordatorio para la boda de Ingrid & Douglas (5 Dic 2026).`,
                      start: suggested,
                      end: dayAfter,
                    });
                  }}
                  className="flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center transition-transform active:scale-90"
                  style={{ border: `1px solid rgba(196,168,130,0.4)`, color: GOLD }}
                  aria-label={`Descargar recordatorio: ${task.label}`}
                >
                  <Download style={{ width: 14, height: 14 }} />
                </button>
              </div>
            );
          })}
        </div>
      </Reveal>
    </div>
  );
}

// ─── Hospedaje (información) ────────────────────────────────────────────────

const RECOMMENDED_HOTEL = { name: "Hotel Sueños Dorados", note: "Tel: 310 606 1317" };

const TRAVEL_STEPS = [
  { icon: Plane, title: "Vuelo directo a Tolú", note: "Bogotá → Tolú con Satena, aterriza directo en el pueblo." },
  { icon: Plane, title: "Vía Montería o Cartagena", note: "Bogotá → Montería o Bogotá → Cartagena. Compra tus tiquetes con tiempo para mejores precios." },
  { icon: Car,   title: "Transporte terrestre hasta Tolú", note: "Club Náutico Mar — recomendado por la wedding planner. Desde Montería o Cartagena hacia Tolú. Contacto: 312 607 3492." },
];

const FINAL_DESTINATION = { name: "Awa de Mar", place: "Playa Francés, Tolú, Sucre" };

function LodgingInfoContent() {
  return (
    <div className="max-w-lg mx-auto text-center">
      <Ornament />
      <p className="text-sm leading-relaxed max-w-sm mx-auto mt-2 mb-8" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
        Tenemos 10 cupos exclusivos de hospedaje en el mismo lugar de la boda, a $350.000 por persona, e incluye las dos noches (entrada y salida). Niños menores de 6 años no pagan.
      </p>
      <div className="p-6 mb-8" style={{ background: "rgba(196,168,130,0.08)", border: `1px solid rgba(196,168,130,0.25)`, borderRadius: 4 }}>
        <Hotel style={{ width: 22, height: 22, color: GOLD, margin: "0 auto 10px" }} />
        <p className="text-sm" style={{ fontFamily: SERIF, color: BROWN, fontStyle: "italic" }}>
          Puedes reservar tu cupo directamente al confirmar tu asistencia — el formulario te muestra en vivo cuántos cupos quedan disponibles.
        </p>
      </div>

      <p className="text-[10px] tracking-[0.35em] uppercase mb-4" style={{ fontFamily: SANS, color: GOLD }}>
        Hotel recomendado
      </p>
      <div className="flex items-start gap-3 px-4 py-3 mb-10 text-left max-w-sm mx-auto" style={{ border: `1px solid rgba(196,168,130,0.2)`, borderRadius: 4 }}>
        <Hotel style={{ width: 15, height: 15, color: GOLD, flexShrink: 0, marginTop: 2 }} />
        <div>
          <p className="text-sm" style={{ fontFamily: SANS, color: BROWN, fontWeight: 500 }}>{RECOMMENDED_HOTEL.name}</p>
          <p className="text-xs" style={{ fontFamily: SANS, color: TAN }}>{RECOMMENDED_HOTEL.note}</p>
        </div>
      </div>

      <p className="text-[10px] tracking-[0.35em] uppercase mb-4" style={{ fontFamily: SANS, color: GOLD }}>
        Cómo llegar a Tolú desde Bogotá
      </p>
      <div className="space-y-3 text-left max-w-sm mx-auto">
        {TRAVEL_STEPS.map((s, i) => (
          <div key={s.title} className="flex items-start gap-3 px-4 py-3" style={{ border: `1px solid rgba(196,168,130,0.2)`, borderRadius: 4 }}>
            <span className="flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs"
              style={{ border: `1px solid ${GOLD}`, color: GOLD, fontFamily: SANS }}>
              {i + 1}
            </span>
            <s.icon style={{ width: 15, height: 15, color: GOLD, flexShrink: 0, marginTop: 2 }} />
            <div>
              <p className="text-sm" style={{ fontFamily: SANS, color: BROWN, fontWeight: 500 }}>{s.title}</p>
              <p className="text-xs" style={{ fontFamily: SANS, color: TAN }}>{s.note}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-8 max-w-sm mx-auto py-8 px-6 text-center"
        style={{ background: "rgba(196,168,130,0.14)", border: `2px solid ${GOLD}`, borderRadius: 6 }}>
        <p className="text-[10px] tracking-[0.35em] uppercase mb-3" style={{ fontFamily: SANS, color: GOLD, fontWeight: 600 }}>
          Destino final
        </p>
        <MapPin style={{ width: 34, height: 34, color: GOLD, margin: "0 auto 12px" }} />
        <p className="text-2xl" style={{ fontFamily: SERIF, color: BROWN, fontWeight: 600 }}>
          {FINAL_DESTINATION.name}
        </p>
        <p className="text-sm mt-1" style={{ fontFamily: SANS, color: TAN }}>
          {FINAL_DESTINATION.place}
        </p>
      </div>
    </div>
  );
}

// ─── Dress Code Section ───────────────────────────────────────────────────────

function DressCodeContent() {
  const colors = [
    { name: "Blanco", hex: "#FFFBF5", note: "Reservado para los novios" },
    { name: "Arena claro", hex: "#F5EBD9", note: "Reservado para los novios" },
    { name: "Beige claro", hex: "#ECDCC0" },
    { name: "Beige oscuro", hex: "#D4C4A8" },
    { name: "Crema", hex: "#FAF6EE" },
    { name: "Rosa pastel", hex: "#F3D9D5" },
    { name: "Azul pastel", hex: "#D6E4E5" },
    { name: "Verde salvia", hex: "#D9DFC9" },
  ];

  return (
    <div className="max-w-2xl mx-auto">
      <Ornament />
      <p className="text-lg leading-relaxed max-w-sm mx-auto mt-6 text-center" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
        Acompáñanos usando prendas con tonos claros inspirados en la playa. Una paleta elegante y fresca para este hermoso día.
      </p>

      {/* Color palette */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-5 mb-12 mt-9">
        {colors.map((color, idx) => (
          <Reveal key={idx} delay={idx * 0.05}>
            <div className="flex flex-col items-center gap-3">
              <div
                className="w-24 h-24 rounded-lg shadow-md"
                style={{
                  background: color.hex,
                  border: `2px solid ${GOLD}`,
                }}
              />
              <p className="text-base" style={{ fontFamily: SANS, color: BROWN, fontWeight: 500 }}>
                {color.name}
              </p>
              {color.note && (
                <p className="text-xs italic -mt-1.5" style={{ fontFamily: SANS, color: GOLD }}>
                  {color.note}
                </p>
              )}
            </div>
          </Reveal>
        ))}
      </div>

      {/* Guidelines */}
      <Reveal delay={0.3}>
        <div
          className="p-8 rounded-lg"
          style={{
            background: "rgba(196,168,130,0.08)",
            border: `1px solid rgba(196,168,130,0.2)`,
          }}
        >
          <h3 className="text-lg mb-4" style={{ fontFamily: SERIF, color: BROWN }}>
            Recomendaciones
          </h3>
          <ul className="space-y-4 text-base" style={{ fontFamily: SANS, color: TAN }}>
            <li className="flex gap-3">
              <span style={{ color: GOLD }}>✓</span>
              <span>Colores pasteles y tonos beige son bienvenidos</span>
            </li>
            <li className="flex gap-3">
              <span style={{ color: GOLD }}>✓</span>
              <span>Comodidad es importante (playa y arena)</span>
            </li>
            <li className="flex gap-3">
              <span style={{ color: GOLD }}>✓</span>
              <span>Accesorios dorados complementan perfecto</span>
            </li>
            <li className="flex gap-3">
              <span style={{ color: GOLD }}>✗</span>
              <span>El blanco y el arena claro están reservados para los novios</span>
            </li>
            <li className="flex gap-3">
              <span style={{ color: GOLD }}>✗</span>
              <span>Evitar colores oscuros o fuertes</span>
            </li>
          </ul>
        </div>
      </Reveal>
    </div>
  );
}

// ─── Gallery with Comments Section ────────────────────────────────────────────

const GALLERY_UPLOAD_FOLDER = "Nosotros";

type GalleryItem =
  | { kind: "static"; key: string; src: string }
  | { kind: "community"; key: string; media: GuestMediaItem };

function GalleryContent({ guest }: { guest: GuestRecord | null }) {
  const staticImages = [
    IMG.couple1,
    IMG.couple2,
    IMG.couple3,
    IMG.couple4,
    IMG.couple5,
    IMG.hero2,
    "/1777245374090.jpg",
    "/1777858783730 (1).jpg",
    "/primer aniversario.jpg",
    "/1780201087881.jpg",
    "/1780201308415.jpg",
    "/IMG-20250828-WA0013 (1).jpg",
    "/501329850_1868882853952502_5367565030893768263_n (1).jpg",
    "/Screenshot_20251214_230500_WhatsApp.jpg",
  ];

  // Reacciones/comentarios de las fotos curadas — en Supabase, para que se
  // vean iguales en todos los dispositivos (antes vivían solo en localStorage).
  const [reactions, setReactions] = useState<WeddingReaction[]>([]);
  const [staticComments, setStaticComments] = useState<GalleryComment[]>([]);
  // Fotos/videos que cualquiera agrega desde el botón "+" de esta galería —
  // se guardan como guest_media en la carpeta "Nosotros" y se mezclan aquí.
  const [communityItems, setCommunityItems] = useState<GuestMediaItem[]>([]);
  const [communityComments, setCommunityComments] = useState<GuestMediaComment[]>([]);

  const [activeItem, setActiveItem] = useState<GalleryItem | null>(null);
  useBodyScrollLock(!!activeItem);
  const [commentForm, setCommentForm] = useState({ name: guest?.displayName ?? "", message: "" });

  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState(guest?.displayName ?? "");
  const [addFile, setAddFile] = useState<File | null>(null);
  const [addPreviewUrl, setAddPreviewUrl] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addSizeError, setAddSizeError] = useState<string | null>(null);

  // Vista previa del archivo elegido — antes solo se veía el nombre del
  // archivo, sin confirmación visual de qué foto/video se iba a subir.
  useEffect(() => {
    if (!addFile) { setAddPreviewUrl(null); return; }
    const url = URL.createObjectURL(addFile);
    setAddPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [addFile]);
  const [uploadFeedback, setUploadFeedback] = useState<"success" | "error" | null>(null);
  const [myMediaIds, setMyMediaIds] = useState<Set<string>>(() => readMine(MY_MEDIA_KEY));
  const [deleting, setDeleting] = useState(false);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const interactingRef = useRef(false);
  const activeItemRef = useRef<GalleryItem | null>(null);
  const resumeTimeoutRef = useRef<number | undefined>(undefined);

  useEffect(() => { activeItemRef.current = activeItem; }, [activeItem]);

  const fetchReactions = async () => {
    if (!supabase) return;
    const { data, error } = await supabase.from("wedding_reactions").select("id,emoji,media_id,count,created_at");
    if (error) { console.error(error); return; }
    setReactions((data ?? []).map((row) => ({
      id: row.id, emoji: row.emoji, mediaId: row.media_id, count: row.count ?? 1, timestamp: row.created_at,
    })));
  };

  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    fetchReactions();
    const channel = supabase
      .channel("gallery_reactions_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "wedding_reactions" }, fetchReactions)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  const fetchStaticComments = async () => {
    if (!supabase) return;
    const { data, error } = await supabase.from("gallery_comments").select("*").order("created_at", { ascending: true });
    if (error) { console.error(error); return; }
    setStaticComments((data ?? []).map((row) => ({
      id: row.id, photoSrc: row.photo_src, name: row.name, message: row.message, timestamp: row.created_at,
    })));
  };

  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    fetchStaticComments();
    const channel = supabase
      .channel("gallery_comments_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "gallery_comments" }, fetchStaticComments)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  const fetchCommunity = async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from("guest_media")
      .select("*")
      .eq("folder", GALLERY_UPLOAD_FOLDER)
      .order("created_at", { ascending: false });
    if (error) { console.error(error); return; }
    setCommunityItems((data ?? []).map((row) => ({
      id: row.id, guestId: row.guest_id ?? null, name: row.name, folder: row.folder,
      url: row.url, type: row.type, likes: row.likes ?? 0, timestamp: row.created_at,
    })));
  };

  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    fetchCommunity();
    const channel = supabase
      .channel("gallery_community_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "guest_media" }, fetchCommunity)
      .subscribe();
    window.addEventListener(GUEST_MEDIA_CHANGED_EVENT, fetchCommunity);
    // En iPhone, Safari suele cortar el websocket de Realtime cuando la
    // pestaña pasa a segundo plano (se bloquea el teléfono, se cambia de
    // app) y no siempre lo reconecta solo — así, una foto borrada en otro
    // dispositivo mientras tanto puede seguir viéndose acá hasta refrescar
    // a mano. Forzamos una relectura real cada vez que se vuelve a esta
    // pestaña, para que el borrado se refleje siempre, no solo por suerte.
    const onVisible = () => { if (document.visibilityState === "visible") fetchCommunity(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);
    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener(GUEST_MEDIA_CHANGED_EVENT, fetchCommunity);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
    };
  }, []);

  const fetchGalleryComments = async () => {
    if (!supabase) return;
    const { data, error } = await supabase.from("guest_media_comments").select("*").order("created_at", { ascending: true });
    if (error) { console.error(error); return; }
    setCommunityComments((data ?? []).map((row) => ({
      id: row.id, mediaId: row.media_id, name: row.name, message: row.message, timestamp: row.created_at,
    })));
  };

  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    fetchGalleryComments();
    const channel = supabase
      .channel("gallery_community_comments_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "guest_media_comments" }, fetchGalleryComments)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  const items: GalleryItem[] = [
    ...staticImages.map((src): GalleryItem => ({ kind: "static", key: `s:${src}`, src })),
    ...communityItems.map((media): GalleryItem => ({ kind: "community", key: `c:${media.id}`, media })),
  ];

  // Slow, seamless, self-scrolling filmstrip — pauses while the guest interacts or a photo is open
  useEffect(() => {
    let raf: number;
    const step = () => {
      const el = scrollerRef.current;
      if (el && !interactingRef.current && !activeItemRef.current) {
        el.scrollLeft += 0.5;
        const half = el.scrollWidth / 2;
        if (half > 0 && el.scrollLeft >= half) el.scrollLeft -= half;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);

  const pauseAutoScroll = () => {
    interactingRef.current = true;
    window.clearTimeout(resumeTimeoutRef.current);
  };
  const scheduleResume = () => {
    window.clearTimeout(resumeTimeoutRef.current);
    resumeTimeoutRef.current = window.setTimeout(() => { interactingRef.current = false; }, 2200);
  };

  const itemSrc = (item: GalleryItem) => (item.kind === "static" ? item.src : item.media.url);
  const itemType = (item: GalleryItem): "photo" | "video" => (item.kind === "static" ? "photo" : item.media.type);
  // Las fotos fijas de /public no son filas de guest_media, así que no
  // tienen media_id — solo lo que suben los invitados puede recibir
  // reacciones (coincide con lo que Douglas pidió: reaccionar a "lo que se
  // suba", no a las fotos precargadas).
  const itemReactions = (item: GalleryItem) =>
    item.kind === "static" ? [] : reactions.filter((r) => r.mediaId === item.media.id);
  const itemComments = (item: GalleryItem) =>
    item.kind === "static"
      ? staticComments.filter((c) => c.photoSrc === item.src)
      : communityComments.filter((c) => c.mediaId === item.media.id);

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !activeItem || !commentForm.name.trim() || !commentForm.message.trim()) return;
    if (activeItem.kind === "static") {
      const { error } = await supabase.from("gallery_comments").insert({
        photo_src: activeItem.src, name: commentForm.name.trim(), message: commentForm.message.trim(),
      });
      if (error) { console.error(error); return; }
      await fetchStaticComments();
    } else {
      const { error } = await supabase.from("guest_media_comments").insert({
        media_id: activeItem.media.id, name: commentForm.name.trim(), message: commentForm.message.trim(),
      });
      if (error) { console.error(error); return; }
      await fetchGalleryComments();
    }
    setCommentForm((f) => ({ ...f, message: "" }));
  };

  const [zoomed, setZoomed] = useState(false);
  useEffect(() => { setZoomed(false); }, [activeItem?.key]);

  const goTo = (dir: 1 | -1) => {
    const idx = activeItem ? items.findIndex((i) => i.key === activeItem.key) : -1;
    if (idx < 0) return;
    setActiveItem(items[(idx + dir + items.length) % items.length]);
  };

  const handleDeleteMine = async (media: GuestMediaItem) => {
    if (!supabase) return;
    setDeleting(true);
    try {
      await deleteStorageObject(GUEST_MEDIA_BUCKET, media.url);
      const { error } = await supabase.from("guest_media").delete().eq("id", media.id);
      if (error) throw error;
      forgetMine(MY_MEDIA_KEY, media.id);
      setMyMediaIds(readMine(MY_MEDIA_KEY));
      setCommunityItems((prev) => prev.filter((m) => m.id !== media.id));
      setActiveItem(null);
      broadcastGuestMediaChanged();
      await fetchCommunity();
    } catch (err) {
      console.error(err);
    } finally {
      setDeleting(false);
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addFile || !supabase) return;
    setAdding(true);
    try {
      const type: "photo" | "video" = addFile.type.startsWith("video") ? "video" : "photo";
      const path = `${GALLERY_UPLOAD_FOLDER}/${crypto.randomUUID()}-${addFile.name}`;
      const { error: uploadError } = await supabase.storage.from(GUEST_MEDIA_BUCKET).upload(path, addFile);
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from(GUEST_MEDIA_BUCKET).getPublicUrl(path);
      const { data: inserted, error: insertError } = await supabase.from("guest_media").insert({
        name: addName.trim() || "Invitado",
        folder: GALLERY_UPLOAD_FOLDER,
        url: urlData.publicUrl,
        type,
        likes: 0,
        guest_id: guest?.id ?? null,
      }).select().single();
      if (insertError) throw insertError;
      if (inserted) {
        rememberMine(MY_MEDIA_KEY, inserted.id);
        setMyMediaIds(readMine(MY_MEDIA_KEY));
      }
      setAddFile(null);
      setAddOpen(false);
      await fetchCommunity();
      setUploadFeedback("success");
      broadcastGuestMediaChanged();
    } catch (err) {
      console.error(err);
      setUploadFeedback("error");
    } finally {
      setAdding(false);
    }
  };

  return (
    <>
      <div className="max-w-5xl mx-auto">
          <p className="text-sm mt-2 mb-8 text-center" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
            Detente sobre una foto para verla mejor, dale like y déjanos tu comentario
          </p>

          <Reveal delay={0.1}>
          <div
            ref={scrollerRef}
            className="gallery-scroller flex gap-4 overflow-x-auto pb-2"
            style={{ scrollbarWidth: "none" }}
            onMouseEnter={pauseAutoScroll}
            onMouseLeave={scheduleResume}
            onTouchStart={pauseAutoScroll}
            onTouchEnd={scheduleResume}
          >
            {/* "+" — siempre visible primero; el resto de la tira se duplica para el loop infinito, así que si quedara al final quedaría prácticamente inalcanzable */}
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="relative flex-shrink-0 rounded-lg flex flex-col items-center justify-center gap-2 transition-colors"
              style={{
                width: 168, height: 210,
                border: `1px dashed rgba(196,168,130,0.55)`,
                background: "rgba(196,168,130,0.06)",
              }}
            >
              <Plus style={{ width: 26, height: 26, color: GOLD }} />
              <span className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: TAN }}>
                Agregar foto
              </span>
            </button>

            {[...items, ...items].map((item, i) => {
              const src = itemSrc(item);
              const type = itemType(item);
              return (
                <motion.button
                  key={`${item.key}-${i}`}
                  type="button"
                  onClick={() => setActiveItem(item)}
                  whileHover={{ scale: 1.06, y: -4 }}
                  whileTap={{ scale: 0.97 }}
                  transition={{ duration: 0.25 }}
                  className="relative flex-shrink-0 rounded-lg overflow-hidden"
                  style={{ width: 168, height: 210, boxShadow: "0 4px 14px rgba(60,45,20,0.16)" }}
                >
                  {type === "photo"
                    ? <img
                        src={src} alt="" className="w-full h-full object-cover" draggable={false}
                        onError={() => {
                          if (item.kind !== "community") return;
                          const id = item.media.id;
                          setCommunityItems((prev) => prev.filter((m) => m.id !== id));
                          healBrokenMediaRow(id);
                        }}
                      />
                    : <video
                        src={src} className="w-full h-full object-cover" muted playsInline
                        onError={() => {
                          if (item.kind !== "community") return;
                          const id = item.media.id;
                          setCommunityItems((prev) => prev.filter((m) => m.id !== id));
                          healBrokenMediaRow(id);
                        }}
                      />}
                  {type === "video" && (
                    <div className="absolute inset-0 flex items-center justify-center" style={{ background: "rgba(0,0,0,0.15)" }}>
                      <div className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: "rgba(0,0,0,0.45)" }}>
                        <Video style={{ width: 15, height: 15, color: CREAM }} />
                      </div>
                    </div>
                  )}
                  <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(0,0,0,0.5) 0%, transparent 45%)" }} />
                  <div className="absolute bottom-2 left-2 flex items-center gap-2 text-[10px]" style={{ fontFamily: SANS, color: CREAM }}>
                    {(() => {
                      const total = itemReactions(item).reduce((sum, r) => sum + r.count, 0);
                      return total > 0 && (
                        <span className="flex items-center gap-1">
                          <Heart style={{ width: 11, height: 11 }} fill={GOLD} stroke={CREAM} />
                          {total}
                        </span>
                      );
                    })()}
                    <span className="flex items-center gap-1">
                      <MessageCircle style={{ width: 11, height: 11 }} stroke={CREAM} />
                      {itemComments(item).length}
                    </span>
                  </div>
                </motion.button>
              );
            })}

          </div>
        </Reveal>
      </div>

      {/* Modal para agregar una foto/video al muro */}
      <AnimatePresence>
        {addOpen && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex items-center justify-center p-4"
            style={{ background: "rgba(20,14,6,0.82)" }}
            onClick={() => !adding && setAddOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.3 }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-sm rounded-lg p-6"
              style={{ background: "#FFFBF2" }}
            >
              <button
                onClick={() => !adding && setAddOpen(false)}
                aria-label="Cerrar"
                className="absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center"
                style={{ background: "rgba(0,0,0,0.08)" }}
              >
                <X style={{ width: 16, height: 16, color: BROWN }} />
              </button>
              <h3 className="text-lg mb-1" style={{ fontFamily: SERIF, color: BROWN }}>Suma tu foto o video</h3>
              <p className="text-xs mb-4" style={{ fontFamily: SANS, color: TAN }}>Videos de hasta 30 segundos, por favor 🙏</p>
              <form onSubmit={handleAddSubmit} className="space-y-4">
                <input
                  type="text" placeholder="Tu nombre"
                  className="w-full px-0 py-2 bg-transparent border-b text-sm outline-none"
                  style={{ fontFamily: SANS, color: BROWN, borderBottomColor: "rgba(196,168,130,0.4)", borderBottomStyle: "solid", borderBottomWidth: 1 }}
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                />
                {addPreviewUrl && (
                  <div className="relative rounded-lg overflow-hidden" style={{ aspectRatio: "4/3", background: "#1a1208" }}>
                    {addFile?.type.startsWith("video") ? (
                      <video src={addPreviewUrl} muted playsInline controls className="w-full h-full object-cover" />
                    ) : (
                      <img src={addPreviewUrl} alt="Vista previa" className="w-full h-full object-cover" />
                    )}
                  </div>
                )}
                <label className="flex items-center gap-3 px-4 py-3 cursor-pointer" style={{ border: `1px dashed rgba(196,168,130,0.45)`, borderRadius: 4 }}>
                  <Upload style={{ width: 16, height: 16, color: GOLD, flexShrink: 0 }} />
                  <span className="text-xs truncate" style={{ fontFamily: SANS, color: addFile ? BROWN : TAN }}>
                    {addFile ? addFile.name : "Selecciona una foto o video"}
                  </span>
                  <input type="file" accept="image/*,video/*" className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      if (f && f.size > MAX_UPLOAD_BYTES) {
                        setAddSizeError(oversizeMessage(f));
                        setAddFile(null);
                        e.target.value = "";
                        return;
                      }
                      setAddSizeError(null);
                      setAddFile(f);
                    }} />
                </label>
                {addSizeError && (
                  <p className="text-xs" style={{ fontFamily: SANS, color: "#C4604A" }}>{addSizeError}</p>
                )}
                <GoldButton type="submit" disabled={!addFile || adding} className="w-full py-3">
                  {adding
                    ? <div className="w-4 h-4 border-2 border-white/25 border-t-white rounded-full animate-spin" />
                    : <><Upload style={{ width: 14, height: 14 }} /> Subir al muro</>}
                </GoldButton>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Lightbox — like Facebook: view large, like, and comment on this one photo */}
      <AnimatePresence>
        {activeItem && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex items-center justify-center p-4"
            style={{ background: "rgba(20,14,6,0.82)" }}
            onClick={() => setActiveItem(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.3 }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-md max-h-[90vh] overflow-y-auto rounded-lg"
              style={{ background: "#FFFBF2" }}
            >
              <button
                onClick={() => setActiveItem(null)}
                aria-label="Cerrar"
                className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full flex items-center justify-center"
                style={{ background: "rgba(0,0,0,0.45)" }}
              >
                <X style={{ width: 16, height: 16, color: CREAM }} />
              </button>

              <motion.div
                className="relative overflow-hidden" style={{ aspectRatio: "4/5", touchAction: "pan-y" }}
                drag={zoomed ? false : "x"}
                dragConstraints={{ left: 0, right: 0 }}
                dragElastic={0.6}
                onDragEnd={(_e, info) => {
                  if (info.offset.x < -70) goTo(1);
                  else if (info.offset.x > 70) goTo(-1);
                }}
              >
                {itemType(activeItem) === "photo"
                  ? <motion.img
                      src={itemSrc(activeItem)} alt="" className="w-full h-full object-cover"
                      animate={{ scale: zoomed ? 2.2 : 1 }}
                      transition={{ duration: 0.25 }}
                      onDoubleClick={() => setZoomed((z) => !z)}
                      style={{ cursor: zoomed ? "zoom-out" : "zoom-in" }}
                      onError={() => {
                        if (activeItem.kind !== "community") return;
                        const id = activeItem.media.id;
                        setCommunityItems((prev) => prev.filter((m) => m.id !== id));
                        setActiveItem(null);
                        healBrokenMediaRow(id);
                      }}
                    />
                  : <video
                      src={itemSrc(activeItem)} controls playsInline className="w-full h-full object-cover"
                      onError={() => {
                        if (activeItem.kind !== "community") return;
                        const id = activeItem.media.id;
                        setCommunityItems((prev) => prev.filter((m) => m.id !== id));
                        setActiveItem(null);
                        healBrokenMediaRow(id);
                      }}
                    />}
                <button
                  onClick={() => goTo(-1)}
                  aria-label="Anterior"
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center"
                  style={{ background: "rgba(0,0,0,0.4)" }}
                >
                  <ChevronLeft style={{ width: 20, height: 20, color: CREAM }} />
                </button>
                <button
                  onClick={() => goTo(1)}
                  aria-label="Siguiente"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center"
                  style={{ background: "rgba(0,0,0,0.4)" }}
                >
                  <ChevronRight style={{ width: 20, height: 20, color: CREAM }} />
                </button>
              </motion.div>

              <div className="p-5">
                <div className="flex items-center justify-between gap-2 mb-5 flex-wrap">
                  {activeItem.kind === "community" ? (
                    <ItemReactions
                      targetKey={activeItem.key}
                      mediaId={activeItem.media.id}
                      reactions={itemReactions(activeItem)}
                      onChanged={fetchReactions}
                    />
                  ) : <span />}
                  {activeItem.kind === "community" && myMediaIds.has(activeItem.media.id) && (
                    <button
                      onClick={() => handleDeleteMine(activeItem.media)}
                      disabled={deleting}
                      className="text-[10px] tracking-widest uppercase flex-shrink-0 disabled:opacity-50"
                      style={{ fontFamily: SANS, color: "#C4604A" }}
                    >
                      {deleting ? "Eliminando…" : "Eliminar"}
                    </button>
                  )}
                </div>

                {itemComments(activeItem).length > 0 && (
                  <div className="space-y-3 mb-5">
                    {itemComments(activeItem).map((c) => (
                      <div key={c.id} className="p-3 rounded" style={{ background: "rgba(196,168,130,0.08)" }}>
                        <p className="text-sm mb-1" style={{ fontFamily: SANS, color: BROWN }}>{c.message}</p>
                        <p className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: GOLD }}>— {c.name}</p>
                      </div>
                    ))}
                  </div>
                )}

                <form onSubmit={handleAddComment} className="space-y-3">
                  <input
                    type="text" placeholder="Tu nombre" required
                    className="w-full px-0 py-2 bg-transparent border-b text-sm outline-none"
                    style={{ fontFamily: SANS, color: BROWN, borderBottomColor: "rgba(196,168,130,0.4)", borderBottomStyle: "solid", borderBottomWidth: 1 }}
                    value={commentForm.name}
                    onChange={(e) => setCommentForm((f) => ({ ...f, name: e.target.value }))}
                  />
                  <textarea
                    placeholder="Deja tu comentario..." rows={2} required
                    className="w-full px-0 py-2 bg-transparent border-b text-sm outline-none resize-none"
                    style={{ fontFamily: SANS, color: BROWN, borderBottomColor: "rgba(196,168,130,0.4)", borderBottomStyle: "solid", borderBottomWidth: 1 }}
                    value={commentForm.message}
                    onChange={(e) => setCommentForm((f) => ({ ...f, message: e.target.value }))}
                  />
                  <GoldButton type="submit" className="w-full py-2.5">
                    <Send style={{ width: 13, height: 13 }} /> Comentar
                  </GoldButton>
                </form>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {uploadFeedback && <UploadFeedbackPopup kind={uploadFeedback} onClose={() => setUploadFeedback(null)} />}
    </>
  );
}

const GUEST_MEDIA_DEFAULT_FOLDERS = ["Ceremonia", "Recepción", "Fiesta", "Otros"];

/** Guest-uploaded photos & videos, organized into folders, shared live via Firebase
 *  so the couple and every guest see the same album regardless of device. */
function GuestMediaContent({ guest }: { guest: GuestRecord | null }) {
  const [items, setItems] = useState<GuestMediaItem[]>([]);
  const [activeFolder, setActiveFolder] = useState("Todas");
  const [name, setName] = useState(guest?.displayName ?? "");
  const [folder, setFolder] = useState(GUEST_MEDIA_DEFAULT_FOLDERS[0]);
  const [newFolder, setNewFolder] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [reactions, setReactions] = useState<WeddingReaction[]>([]);
  const [activeItem, setActiveItem] = useState<GuestMediaItem | null>(null);

  // Vista previa del archivo elegido — antes solo se veía el nombre del
  // archivo, sin confirmación visual de qué foto/video se iba a subir.
  useEffect(() => {
    if (!file) { setPreviewUrl(null); return; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const [comments, setComments] = useState<GuestMediaComment[]>([]);
  const [commentForm, setCommentForm] = useState({ name: guest?.displayName ?? "", message: "" });
  const [uploadFeedback, setUploadFeedback] = useState<"success" | "error" | null>(null);
  const [myMediaIds, setMyMediaIds] = useState<Set<string>>(() => readMine(MY_MEDIA_KEY));
  const [deleting, setDeleting] = useState(false);
  useBodyScrollLock(!!activeItem);

  const fetchItems = async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from("guest_media")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) { console.error(error); return; }
    setItems((data ?? []).map((row) => ({
      id: row.id,
      guestId: row.guest_id ?? null,
      name: row.name,
      folder: row.folder,
      url: row.url,
      type: row.type,
      likes: row.likes ?? 0,
      timestamp: row.created_at,
    })));
  };

  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    fetchItems();

    const channel = supabase
      .channel("guest_media_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "guest_media" }, fetchItems)
      .subscribe();

    window.addEventListener(GUEST_MEDIA_CHANGED_EVENT, fetchItems);
    // Ver GalleryContent — Safari en iPhone corta el websocket de Realtime en
    // segundo plano, así que forzamos una relectura real al volver a la pestaña.
    const onVisible = () => { if (document.visibilityState === "visible") fetchItems(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);
    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener(GUEST_MEDIA_CHANGED_EVENT, fetchItems);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
    };
  }, []);

  const fetchReactions = async () => {
    if (!supabase) return;
    const { data, error } = await supabase.from("wedding_reactions").select("id,emoji,media_id,count,created_at");
    if (error) { console.error(error); return; }
    setReactions((data ?? []).map((row) => ({
      id: row.id, emoji: row.emoji, mediaId: row.media_id, count: row.count ?? 1, timestamp: row.created_at,
    })));
  };

  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    fetchReactions();
    const channel = supabase
      .channel("guest_media_reactions_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "wedding_reactions" }, fetchReactions)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  const fetchComments = async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from("guest_media_comments")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) { console.error(error); return; }
    setComments((data ?? []).map((row) => ({
      id: row.id, mediaId: row.media_id, name: row.name, message: row.message, timestamp: row.created_at,
    })));
  };

  // All comments, kept live — filtered per photo/video when the lightbox is open
  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    fetchComments();

    const channel = supabase
      .channel("guest_media_comments_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "guest_media_comments" }, fetchComments)
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, []);

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !activeItem || !commentForm.name.trim() || !commentForm.message.trim()) return;
    const { error } = await supabase.from("guest_media_comments").insert({
      media_id: activeItem.id,
      name: commentForm.name.trim(),
      message: commentForm.message.trim(),
    });
    if (error) { console.error(error); return; }
    setCommentForm((f) => ({ ...f, message: "" }));
    fetchComments();
  };

  const folders = Array.from(new Set([...GUEST_MEDIA_DEFAULT_FOLDERS, ...items.map((i) => i.folder)]));

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !supabase) return;
    const targetFolder = newFolder.trim() || folder;
    const type: "photo" | "video" = file.type.startsWith("video") ? "video" : "photo";
    const path = `${targetFolder}/${crypto.randomUUID()}-${file.name}`;

    setUploading(true);
    try {
      const { error: uploadError } = await supabase.storage.from(GUEST_MEDIA_BUCKET).upload(path, file);
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from(GUEST_MEDIA_BUCKET).getPublicUrl(path);
      const { data: inserted, error: insertError } = await supabase.from("guest_media").insert({
        name: name.trim() || "Invitado",
        folder: targetFolder,
        url: urlData.publicUrl,
        type,
        likes: 0,
        guest_id: guest?.id ?? null,
      }).select().single();
      if (insertError) throw insertError;
      if (inserted) {
        rememberMine(MY_MEDIA_KEY, inserted.id);
        setMyMediaIds(readMine(MY_MEDIA_KEY));
      }
      setFile(null);
      setNewFolder("");
      setActiveFolder(targetFolder);
      await fetchItems();
      setUploadFeedback("success");
      broadcastGuestMediaChanged();
    } catch (err) {
      console.error(err);
      setUploadFeedback("error");
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteMine = async (item: GuestMediaItem) => {
    if (!supabase) return;
    setDeleting(true);
    try {
      await deleteStorageObject(GUEST_MEDIA_BUCKET, item.url);
      const { error } = await supabase.from("guest_media").delete().eq("id", item.id);
      if (error) throw error;
      forgetMine(MY_MEDIA_KEY, item.id);
      setMyMediaIds(readMine(MY_MEDIA_KEY));
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      setActiveItem(null);
      broadcastGuestMediaChanged();
      await fetchItems();
    } catch (err) {
      console.error(err);
    } finally {
      setDeleting(false);
    }
  };

  const visible = activeFolder === "Todas" ? items : items.filter((i) => i.folder === activeFolder);

  const [zoomed, setZoomed] = useState(false);
  useEffect(() => { setZoomed(false); }, [activeItem?.id]);

  const goToItem = (dir: 1 | -1) => {
    const idx = activeItem ? visible.findIndex((i) => i.id === activeItem.id) : -1;
    if (idx < 0 || visible.length === 0) return;
    setActiveItem(visible[(idx + dir + visible.length) % visible.length]);
  };

  return (
    <>
    <div className="max-w-4xl mx-auto">
          <Ornament />
          <p className="text-sm mt-2 mb-1 max-w-md mx-auto text-center" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
            Sube las fotos y videos que tomes el día de la boda — quedan aquí para que todos, incluidos nosotros, las veamos juntos.
          </p>
          <p className="text-xs mb-8 max-w-md mx-auto text-center" style={{ fontFamily: SANS, color: TAN }}>
            Videos de hasta 30 segundos y máximo {MAX_UPLOAD_MB}MB, por favor 🙏
          </p>

        {!supabaseReady ? (
          <Reveal delay={0.1}>
            <div className="text-center py-12 px-6" style={{ background: "rgba(196,168,130,0.08)", border: `1px dashed rgba(196,168,130,0.35)`, borderRadius: 4 }}>
              <Upload style={{ width: 22, height: 22, color: GOLD, margin: "0 auto 10px" }} />
              <p className="text-sm" style={{ fontFamily: SERIF, color: BROWN, fontStyle: "italic" }}>
                Este álbum compartido se activará muy pronto — estamos preparando el espacio para que todos puedan subir y ver fotos y videos juntos.
              </p>
            </div>
          </Reveal>
        ) : (
          <>
            <Reveal delay={0.1}>
              <form onSubmit={handleUpload} className="mb-10 p-6 space-y-4" style={{ background: CREAM, border: `1px solid rgba(196,168,130,0.25)`, borderRadius: 6 }}>
                <div className="grid sm:grid-cols-2 gap-4">
                  <input
                    type="text" placeholder="Tu nombre"
                    className="w-full px-0 py-2 bg-transparent border-b text-sm outline-none"
                    style={{ fontFamily: SANS, color: BROWN, borderBottomColor: "rgba(196,168,130,0.4)", borderBottomStyle: "solid", borderBottomWidth: 1 }}
                    value={name} onChange={(e) => setName(e.target.value)}
                  />
                  <select
                    className="w-full px-0 py-2 bg-transparent border-b text-sm outline-none"
                    style={{ fontFamily: SANS, color: BROWN, borderBottomColor: "rgba(196,168,130,0.4)", borderBottomStyle: "solid", borderBottomWidth: 1 }}
                    value={folder} onChange={(e) => setFolder(e.target.value)}
                  >
                    {folders.map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <FolderPlus style={{ width: 14, height: 14, color: GOLD, flexShrink: 0 }} />
                  <input
                    type="text" placeholder="O crea una carpeta nueva (ej. Luna de miel)"
                    className="w-full px-0 py-2 bg-transparent border-b text-sm outline-none"
                    style={{ fontFamily: SANS, color: BROWN, borderBottomColor: "rgba(196,168,130,0.4)", borderBottomStyle: "solid", borderBottomWidth: 1 }}
                    value={newFolder} onChange={(e) => setNewFolder(e.target.value)}
                  />
                </div>

                {previewUrl && (
                  <div className="relative rounded-lg overflow-hidden" style={{ aspectRatio: "4/3", background: "#1a1208" }}>
                    {file?.type.startsWith("video") ? (
                      <video src={previewUrl} muted playsInline controls className="w-full h-full object-cover" />
                    ) : (
                      <img src={previewUrl} alt="Vista previa" className="w-full h-full object-cover" />
                    )}
                  </div>
                )}
                <label className="flex items-center gap-3 px-4 py-3 cursor-pointer" style={{ border: `1px dashed rgba(196,168,130,0.45)`, borderRadius: 4 }}>
                  <Upload style={{ width: 16, height: 16, color: GOLD, flexShrink: 0 }} />
                  <span className="text-xs truncate" style={{ fontFamily: SANS, color: file ? BROWN : TAN }}>
                    {file ? file.name : "Selecciona una foto o video"}
                  </span>
                  <input type="file" accept="image/*,video/*" className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      if (f && f.size > MAX_UPLOAD_BYTES) {
                        setSizeError(oversizeMessage(f));
                        setFile(null);
                        e.target.value = "";
                        return;
                      }
                      setSizeError(null);
                      setFile(f);
                    }} />
                </label>
                {sizeError && (
                  <p className="text-xs" style={{ fontFamily: SANS, color: "#C4604A" }}>{sizeError}</p>
                )}

                <GoldButton type="submit" disabled={!file || uploading} className="w-full py-3">
                  {uploading
                    ? <div className="w-4 h-4 border-2 border-white/25 border-t-white rounded-full animate-spin" />
                    : <><Upload style={{ width: 14, height: 14 }} /> Subir</>}
                </GoldButton>
              </form>
            </Reveal>

            <Reveal delay={0.15}>
              <div className="flex flex-wrap gap-2 mb-8 justify-center">
                {["Todas", ...folders].map((f) => (
                  <button key={f} onClick={() => setActiveFolder(f)}
                    className="px-4 py-2 text-[10px] tracking-widest uppercase transition-all"
                    style={{
                      fontFamily: SANS,
                      background: activeFolder === f ? `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})` : "transparent",
                      color: activeFolder === f ? CREAM : TAN,
                      border: activeFolder === f ? "none" : `1px solid rgba(196,168,130,0.35)`,
                      borderRadius: 999,
                    }}>
                    {f}
                  </button>
                ))}
              </div>
            </Reveal>

            {visible.length === 0 ? (
              <p className="text-center text-sm py-10" style={{ fontFamily: SERIF, color: TAN, fontStyle: "italic" }}>
              ¡Sé el primero en compartir!
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {visible.map((item, i) => {
                  const itemReactionCount = reactions.filter((r) => r.mediaId === item.id).reduce((sum, r) => sum + r.count, 0);
                  const commentCount = comments.filter((c) => c.mediaId === item.id).length;
                  return (
                    <Reveal key={item.id} delay={Math.min(i * 0.03, 0.3)}>
                      <motion.button
                        type="button"
                        onClick={() => setActiveItem(item)}
                        whileHover={{ scale: 1.03 }}
                        whileTap={{ scale: 0.97 }}
                        className="relative w-full rounded-lg overflow-hidden"
                        style={{ aspectRatio: "4/5" }}
                      >
                        {item.type === "photo" ? (
                          <img
                            src={item.url} alt="" className="w-full h-full object-cover"
                            onError={() => { setItems((prev) => prev.filter((i) => i.id !== item.id)); healBrokenMediaRow(item.id); }}
                          />
                        ) : (
                          <video
                            src={item.url} className="w-full h-full object-cover" muted playsInline
                            onError={() => { setItems((prev) => prev.filter((i) => i.id !== item.id)); healBrokenMediaRow(item.id); }}
                          />
                        )}
                        {item.type === "video" && (
                          <div className="absolute inset-0 flex items-center justify-center" style={{ background: "rgba(0,0,0,0.15)" }}>
                            <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{ background: "rgba(0,0,0,0.45)" }}>
                              <Video style={{ width: 16, height: 16, color: CREAM }} />
                            </div>
                          </div>
                        )}
                        <div className="absolute bottom-0 inset-x-0 px-2 py-1.5 flex items-center justify-between"
                          style={{ background: "linear-gradient(to top, rgba(0,0,0,0.6), transparent)" }}>
                          <span className="text-[9px] tracking-widest uppercase truncate" style={{ fontFamily: SANS, color: CREAM }}>{item.name}</span>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            {itemReactionCount > 0 && (
                              <span className="flex items-center gap-1">
                                <Heart style={{ width: 12, height: 12 }} fill={GOLD} stroke={CREAM} />
                                <span className="text-[10px]" style={{ fontFamily: SANS, color: CREAM }}>{itemReactionCount}</span>
                              </span>
                            )}
                            {commentCount > 0 && (
                              <span className="flex items-center gap-1">
                                <MessageCircle style={{ width: 12, height: 12 }} stroke={CREAM} />
                                <span className="text-[10px]" style={{ fontFamily: SANS, color: CREAM }}>{commentCount}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </motion.button>
                    </Reveal>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* Lightbox — foto/video grande, like, y comentarios en tiempo real para todos */}
        <AnimatePresence>
          {activeItem && (
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-[80] flex items-center justify-center p-4"
              style={{ background: "rgba(20,14,6,0.85)" }}
              onClick={() => setActiveItem(null)}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.25 }}
                onClick={(e) => e.stopPropagation()}
                className="relative w-full max-w-md max-h-[90vh] overflow-y-auto rounded-lg"
                style={{ background: "#FFFBF2" }}
              >
                <button
                  onClick={() => setActiveItem(null)}
                  aria-label="Cerrar"
                  className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full flex items-center justify-center"
                  style={{ background: "rgba(0,0,0,0.45)" }}
                >
                  <X style={{ width: 16, height: 16, color: CREAM }} />
                </button>

                <motion.div
                  className="relative overflow-hidden" style={{ aspectRatio: "4/5", touchAction: "pan-y" }}
                  drag={zoomed ? false : "x"}
                  dragConstraints={{ left: 0, right: 0 }}
                  dragElastic={0.6}
                  onDragEnd={(_e, info) => {
                    if (info.offset.x < -70) goToItem(1);
                    else if (info.offset.x > 70) goToItem(-1);
                  }}
                >
                  {activeItem.type === "photo" ? (
                    <motion.img
                      src={activeItem.url} alt="" className="w-full h-full object-cover"
                      animate={{ scale: zoomed ? 2.2 : 1 }}
                      transition={{ duration: 0.25 }}
                      onDoubleClick={() => setZoomed((z) => !z)}
                      style={{ cursor: zoomed ? "zoom-out" : "zoom-in" }}
                      onError={() => { const id = activeItem.id; setItems((prev) => prev.filter((i) => i.id !== id)); setActiveItem(null); healBrokenMediaRow(id); }}
                    />
                  ) : (
                    <video
                      src={activeItem.url} className="w-full h-full object-cover" controls autoPlay playsInline
                      onError={() => { const id = activeItem.id; setItems((prev) => prev.filter((i) => i.id !== id)); setActiveItem(null); healBrokenMediaRow(id); }}
                    />
                  )}
                  {visible.length > 1 && (
                    <>
                      <button
                        onClick={() => goToItem(-1)}
                        aria-label="Anterior"
                        className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center"
                        style={{ background: "rgba(0,0,0,0.4)" }}
                      >
                        <ChevronLeft style={{ width: 20, height: 20, color: CREAM }} />
                      </button>
                      <button
                        onClick={() => goToItem(1)}
                        aria-label="Siguiente"
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center"
                        style={{ background: "rgba(0,0,0,0.4)" }}
                      >
                        <ChevronRight style={{ width: 20, height: 20, color: CREAM }} />
                      </button>
                    </>
                  )}
                </motion.div>

                <div className="p-5">
                  <div className="mb-4">
                    <ItemReactions
                      targetKey={`c:${activeItem.id}`}
                      mediaId={activeItem.id}
                      reactions={reactions.filter((r) => r.mediaId === activeItem.id)}
                      onChanged={fetchReactions}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 mb-5">
                    <p className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: GOLD }}>
                      Subido por {activeItem.name}
                    </p>
                    {myMediaIds.has(activeItem.id) && (
                      <button
                        onClick={() => handleDeleteMine(activeItem)}
                        disabled={deleting}
                        className="text-[10px] tracking-widest uppercase flex-shrink-0 disabled:opacity-50"
                        style={{ fontFamily: SANS, color: "#C4604A" }}
                      >
                        {deleting ? "Eliminando…" : "Eliminar"}
                      </button>
                    )}
                  </div>

                  {comments.filter((c) => c.mediaId === activeItem.id).length > 0 && (
                    <div className="space-y-3 mb-5">
                      {comments.filter((c) => c.mediaId === activeItem.id).map((c) => (
                        <div key={c.id} className="p-3 rounded" style={{ background: "rgba(196,168,130,0.08)" }}>
                          <p className="text-sm mb-1" style={{ fontFamily: SANS, color: BROWN }}>{c.message}</p>
                          <p className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: GOLD }}>— {c.name}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  <form onSubmit={handleAddComment} className="space-y-3">
                    <input
                      type="text" placeholder="Tu nombre" required
                      className="w-full px-0 py-2 bg-transparent border-b text-sm outline-none"
                      style={{ fontFamily: SANS, color: BROWN, borderBottomColor: "rgba(196,168,130,0.4)" }}
                      value={commentForm.name}
                      onChange={(e) => setCommentForm((f) => ({ ...f, name: e.target.value }))}
                    />
                    <textarea
                      placeholder="Deja tu comentario..." rows={2} required
                      className="w-full px-0 py-2 bg-transparent border-b text-sm outline-none resize-none"
                      style={{ fontFamily: SANS, color: BROWN, borderBottomColor: "rgba(196,168,130,0.4)" }}
                      value={commentForm.message}
                      onChange={(e) => setCommentForm((f) => ({ ...f, message: e.target.value }))}
                    />
                    <GoldButton type="submit" className="w-full py-2.5">
                      <Send style={{ width: 13, height: 13 }} /> Comentar
                    </GoldButton>
                  </form>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
    </div>
    {uploadFeedback && <UploadFeedbackPopup kind={uploadFeedback} onClose={() => setUploadFeedback(null)} />}
    </>
  );
}

/** A lightweight, optional way for any guest to leave a short video greeting —
 *  decoupled from the formal RSVP, stored in its own collection. */
/** Se abre automáticamente justo después de confirmar asistencia. Graba en vivo
 *  con la cámara del invitado (getUserMedia + MediaRecorder) y el video queda
 *  guardado como un video más de la galería, en la carpeta "Invitados". */
function VideoGreetingModal({ open, onClose, guestName, guest }: { open: boolean; onClose: () => void; guestName: string; guest: GuestRecord | null }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const [name, setName] = useState(guestName);
  const [phase, setPhase] = useState<"idle" | "requesting" | "recording" | "preview" | "uploading" | "done" | "error">("idle");
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => { setName(guestName); }, [guestName]);
  useBodyScrollLock(open);

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  // Reset to a clean, camera-off state every time the modal (re)opens — no
  // permission is requested here. Nada pasa hasta que el invitado decida.
  useEffect(() => {
    if (!open) { stopStream(); return; }
    setPhase("idle");
    setRecordedBlob(null);
    setRecordedUrl(null);
    setErrorMsg("");
    return () => stopStream();
  }, [open]);

  // Se llama SIEMPRE directo desde el clic de "Grabar" — nunca desde un
  // useEffect — para que el navegador (Safari en particular) reconozca el
  // pedido de cámara/micrófono como una acción real del invitado y no lo
  // bloquee silenciosamente.
  const handleRecordTap = async () => {
    setPhase("requesting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: true });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }

      chunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
        ? "video/webm;codecs=vp9,opus"
        : MediaRecorder.isTypeSupported("video/webm")
        ? "video/webm"
        : "video/mp4";
      const recorder = new MediaRecorder(stream, { mimeType });
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType });
        setRecordedBlob(blob);
        setRecordedUrl(URL.createObjectURL(blob));
        setPhase("preview");
      };
      recorder.start();
      recorderRef.current = recorder;
      setPhase("recording");
    } catch (err) {
      console.error(err);
      setErrorMsg("No pudimos acceder a tu cámara. Revisa los permisos del navegador, o simplemente omite este paso — tu confirmación ya quedó guardada.");
      setPhase("error");
    }
  };

  const stopRecording = () => recorderRef.current?.stop();

  const retake = () => {
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    setRecordedBlob(null);
    setRecordedUrl(null);
    stopStream();
    setPhase("idle");
  };

  const handleUpload = async () => {
    if (!recordedBlob || !supabase) return;
    setPhase("uploading");
    try {
      const ext = recordedBlob.type.includes("mp4") ? "mp4" : "webm";
      const path = `Invitados/${crypto.randomUUID()}.${ext}`;
      const { error: uploadError } = await supabase.storage
        .from(GUEST_MEDIA_BUCKET)
        .upload(path, recordedBlob, { contentType: recordedBlob.type });
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from(GUEST_MEDIA_BUCKET).getPublicUrl(path);
      const { error: insertError } = await supabase.from("guest_media").insert({
        name: name.trim() || "Invitado",
        folder: "Invitados",
        url: urlData.publicUrl,
        type: "video",
        likes: 0,
        guest_id: guest?.id ?? null,
      });
      if (insertError) throw insertError;
      stopStream();
      setPhase("done");
    } catch (err) {
      console.error(err);
      setErrorMsg("No pudimos subir tu video. Intenta de nuevo.");
      setPhase("error");
    }
  };

  if (!open) return null;

  // Portal: este modal debe cubrir toda la pantalla sin importar dónde viva en
  // el árbol de React. Si se renderizara anidado dentro del modal del Hub
  // (que anima con Framer Motion vía `scale`/`y`, es decir con un `transform`
  // CSS activo), ese ancestro se convertiría en el "contenedor" de cualquier
  // `position: fixed` interno — el modal de video quedaría atrapado y
  // recortado ahí adentro en vez de cubrir el viewport real. El portal lo
  // saca directo a document.body, evitando ese problema por completo.
  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-[90] flex items-center justify-center p-4"
        style={{ background: "rgba(20,14,6,0.88)" }}
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }}
          transition={{ duration: 0.3 }}
          onClick={(e) => e.stopPropagation()}
          className="relative w-full max-w-sm max-h-[92vh] overflow-y-auto rounded-lg"
          style={{ background: "#FFFBF2" }}
        >
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full flex items-center justify-center"
            style={{ background: "rgba(0,0,0,0.45)" }}
          >
            <X style={{ width: 16, height: 16, color: CREAM }} />
          </button>

          <div className="p-6 text-center">
            <p className="text-[10px] tracking-[0.35em] uppercase mb-1" style={{ fontFamily: SANS, color: GOLD }}>
              ¡Gracias por confirmar!
            </p>
            <h3 className="text-2xl mb-4" style={{ fontFamily: SCRIPT, color: "#5C4A32" }}>
              Déjanos un recuerdo en video
            </h3>

            {phase !== "done" ? (
              <>
                <div className="relative rounded-lg overflow-hidden mb-4" style={{ aspectRatio: "3/4", background: "#1a1208" }}>
                  {phase === "preview" && recordedUrl ? (
                    <video src={recordedUrl} controls autoPlay playsInline className="w-full h-full object-cover" />
                  ) : (
                    <video ref={videoRef} muted autoPlay playsInline className="w-full h-full object-cover" style={{ transform: "scaleX(-1)" }} />
                  )}
                  {(phase === "idle" || phase === "requesting" || phase === "error") && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 pointer-events-none">
                      <Video style={{ width: 28, height: 28, color: "rgba(255,255,255,0.35)" }} />
                      {phase === "requesting" && (
                        <span className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: "rgba(255,255,255,0.6)" }}>
                          Solicitando permiso…
                        </span>
                      )}
                    </div>
                  )}
                  {phase === "recording" && (
                    <div className="absolute top-3 left-3 flex items-center gap-2 px-2 py-1 rounded-full" style={{ background: "rgba(0,0,0,0.5)" }}>
                      <motion.div className="w-2 h-2 rounded-full" style={{ background: "#e05252" }}
                        animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1, repeat: Infinity }} />
                      <span className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: CREAM }}>Grabando</span>
                    </div>
                  )}
                </div>

                {phase !== "error" && (
                  <input
                    type="text" placeholder="Tu nombre"
                    className="w-full px-0 py-2 mb-4 bg-transparent border-b text-sm outline-none text-center"
                    style={{ fontFamily: SANS, color: BROWN, borderBottomColor: "rgba(196,168,130,0.4)" }}
                    value={name} onChange={(e) => setName(e.target.value)}
                  />
                )}

                {phase === "error" && (
                  <p className="text-xs mb-4" style={{ fontFamily: SANS, color: "#9C5A3A" }}>{errorMsg}</p>
                )}

                {(phase === "idle" || phase === "error") && (
                  <GoldButton onClick={handleRecordTap} className="w-full py-3">
                    <Video style={{ width: 14, height: 14 }} /> Grabar
                  </GoldButton>
                )}
                {phase === "requesting" && (
                  <GoldButton disabled className="w-full py-3">
                    <div className="w-4 h-4 border-2 border-white/25 border-t-white rounded-full animate-spin" />
                  </GoldButton>
                )}
                {phase === "recording" && (
                  <GoldButton onClick={stopRecording} className="w-full py-3">
                    Detener grabación
                  </GoldButton>
                )}
                {phase === "preview" && (
                  <div className="flex gap-3">
                    <button type="button" onClick={retake}
                      className="flex-1 py-3 text-xs tracking-widest uppercase"
                      style={{ fontFamily: SANS, color: TAN, border: `1px solid rgba(196,168,130,0.35)`, borderRadius: 2 }}>
                      Regrabar
                    </button>
                    <GoldButton onClick={handleUpload} className="flex-1 py-3">
                      <Send style={{ width: 13, height: 13 }} /> Enviar video
                    </GoldButton>
                  </div>
                )}
                {phase === "uploading" && (
                  <GoldButton disabled className="w-full py-3">
                    <div className="w-4 h-4 border-2 border-white/25 border-t-white rounded-full animate-spin" />
                  </GoldButton>
                )}

                <button onClick={onClose} className="w-full text-center text-xs mt-4" style={{ fontFamily: SANS, color: "rgba(156,130,114,0.7)" }}>
                  {phase === "idle" || phase === "error" ? "Omitir — mi asistencia ya quedó confirmada" : "Omitir por ahora"}
                </button>
              </>
            ) : (
              <div className="py-6">
                <Heart style={{ width: 32, height: 32, fill: GOLD, color: GOLD, margin: "0 auto 14px" }} />
                <p className="text-sm mb-6" style={{ fontFamily: SANS, color: TAN }}>
                  ¡Gracias por tu recuerdo! Ya está en nuestra galería. 🤍
                </p>
                <GoldButton onClick={onClose} className="w-full py-3">Cerrar</GoldButton>
              </div>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
}

/** "Nosotros" — the curated gallery and guest uploads, always visible (not behind a circle). */
function NosotrosSection({ guest }: { guest: GuestRecord | null }) {
  return (
    <section className="py-20 px-6" style={{ background: "linear-gradient(160deg, #FAF8F3 0%, #F2EDE3 100%)" }}>
      <Reveal>
        <div className="text-center mb-4">
          <SectionTitle>Nosotros</SectionTitle>
          <Ornament />
        </div>
      </Reveal>

      <GalleryContent guest={guest} />

      <Reveal delay={0.1}>
        <div className="text-center mt-16 mb-2">
          <p className="text-[10px] tracking-[0.35em] uppercase mb-2" style={{ fontFamily: SANS, color: GOLD }}>
            Comparte con nosotros
          </p>
          <h3 className="text-2xl" style={{ fontFamily: SCRIPT, color: "#5C4A32" }}>
            Sube tus fotos, videos y recuerdos
          </h3>
        </div>
      </Reveal>
      <GuestMediaContent guest={guest} />
    </section>
  );
}

// ─── Reacciones (integradas en cada foto/video de la galería) ──────────────

const REACTIONS = [
  { emoji: "❤️", label: "Me encantó" },
  { emoji: "😍", label: "Hermosa" },
  { emoji: "🎉", label: "Emocionado" },
  { emoji: "🥰", label: "Feliz" },
] as const;

interface WeddingReaction {
  id: string;
  emoji: string;
  mediaId: string;
  count: number;
  timestamp: string;
}

// wedding_reactions no tiene guest_id ni una fila por persona — es una fila
// por (media_id, emoji) con un contador compartido. La única forma honesta
// de saber "ya reaccioné con esto" sin cuenta real es recordarlo en este
// mismo dispositivo.
const MY_REACTIONS_KEY = "my_wedding_reactions";

function hasMyReaction(targetKey: string, emoji: string): boolean {
  try {
    const set: string[] = JSON.parse(localStorage.getItem(MY_REACTIONS_KEY) || "[]");
    return set.includes(`${targetKey}:${emoji}`);
  } catch {
    return false;
  }
}

function setMyReaction(targetKey: string, emoji: string, mine: boolean) {
  try {
    const set = new Set<string>(JSON.parse(localStorage.getItem(MY_REACTIONS_KEY) || "[]"));
    const key = `${targetKey}:${emoji}`;
    if (mine) set.add(key); else set.delete(key);
    localStorage.setItem(MY_REACTIONS_KEY, JSON.stringify(Array.from(set)));
  } catch { /* localStorage no disponible */ }
}

/** Barra de reacciones para UNA foto/video de guest_media — reemplaza el
 *  botón de "me gusta" único por 4 emojis, cada uno con su propio conteo en
 *  vivo. Cada emoji es una sola fila compartida en wedding_reactions con un
 *  contador (no una fila por persona), así que sumamos/restamos ese contador
 *  en vez de insertar/borrar una fila propia. */
function ItemReactions({ targetKey, mediaId, reactions, onChanged }: {
  targetKey: string;
  mediaId: string;
  reactions: WeddingReaction[];
  onChanged: () => void;
}) {
  const [flying, setFlying] = useState<{ id: string; emoji: string; x: number }[]>([]);

  const rowFor = (emoji: string) => reactions.find((r) => r.emoji === emoji);
  const countFor = (emoji: string) => rowFor(emoji)?.count ?? 0;

  const toggle = async (emoji: string) => {
    if (!supabase) return;
    const mine = hasMyReaction(targetKey, emoji);
    const existing = rowFor(emoji);

    if (mine) {
      if (existing && existing.count > 1) {
        await supabase.from("wedding_reactions").update({ count: existing.count - 1 }).eq("id", existing.id);
      } else if (existing) {
        await supabase.from("wedding_reactions").delete().eq("id", existing.id);
      }
      setMyReaction(targetKey, emoji, false);
      onChanged();
      return;
    }

    hapticTap();
    const flyId = crypto.randomUUID();
    setFlying((prev) => [...prev, { id: flyId, emoji, x: (Math.random() - 0.5) * 30 }]);
    window.setTimeout(() => setFlying((prev) => prev.filter((f) => f.id !== flyId)), 1200);

    if (existing) {
      await supabase.from("wedding_reactions").update({ count: existing.count + 1 }).eq("id", existing.id);
    } else {
      await supabase.from("wedding_reactions").insert({ media_id: mediaId, emoji, count: 1 });
    }
    setMyReaction(targetKey, emoji, true);
    onChanged();
  };

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {REACTIONS.map((r) => {
        const mine = hasMyReaction(targetKey, r.emoji);
        const count = countFor(r.emoji);
        return (
          <div key={r.emoji} className="relative">
            <AnimatePresence>
              {flying.filter((f) => f.emoji === r.emoji).map((f) => (
                <motion.span
                  key={f.id}
                  initial={{ opacity: 1, y: 0, x: 0, scale: 0.6 }}
                  animate={{ opacity: 0, y: -46, x: f.x, scale: 1.25 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 1, ease: "easeOut" }}
                  className="absolute -top-1 left-1/2 -translate-x-1/2 text-lg pointer-events-none select-none"
                >
                  {r.emoji}
                </motion.span>
              ))}
            </AnimatePresence>
            <motion.button
              onClick={() => toggle(r.emoji)}
              whileTap={{ scale: 0.85 }}
              className="flex items-center gap-1 px-2.5 py-1.5 text-sm"
              style={{
                background: mine ? "rgba(196,168,130,0.18)" : "rgba(196,168,130,0.06)",
                border: `1px solid ${mine ? GOLD : "rgba(196,168,130,0.25)"}`,
                borderRadius: 999,
              }}
            >
              <span>{r.emoji}</span>
              {count > 0 && <span className="text-xs" style={{ fontFamily: SANS, color: mine ? GOLD : TAN }}>{count}</span>}
            </motion.button>
          </div>
        );
      })}
    </div>
  );
}

function OurStoryContent() {
  const milestones = [
    { date: "Febrero 2025",   title: "El primer encuentro",     desc: "Nos conocimos en el gimnasio. Yo vendía champús y no pude evitar fijarme en lo hermoso de su cabello — fue la excusa perfecta para acercarme a ella.", img: IMG.historiaEncuentro },
    { date: "Febrero 2025",   title: "La invitación a la iglesia", desc: "Poco después la invité a la iglesia. Nos gustó tanto ir juntos que fue el primer paso de algo que Dios ya había preparado para nosotros.", img: IMG.historiaIglesia },
    { date: "Abril 2025",     title: "Nuestra primera cita",    desc: "En abril tuvimos nuestra primera cita, entre risas y buena mesa — y supimos que queríamos muchos más momentos así.", img: IMG.historiaCita },
    { date: "31 Mayo 2025",   title: "Novios",                  desc: "El 31 de mayo formalizamos nuestro amor y comenzamos esta historia juntos, de la mano.", img: IMG.historiaNovios },
    { date: "25 Feb 2026",    title: "El compromiso",           desc: "En casa, rodeados de quienes más amamos, el día de su cumpleaños, le pedí matrimonio a Ingrid — y ella dijo que sí.", img: IMG.historiaCompromiso },
    { date: "5 Dic 2026",     title: "Para siempre",            desc: "El capítulo más bello de nuestra historia comienza aquí, con Él como fundamento.", img: IMG.historiaBoda },
  ];

  return (
    <div className="max-w-lg mx-auto">
      <Ornament />
      <div className="space-y-14 mt-8">
        {milestones.map((m, i) => (
          <Reveal key={i} delay={i * 0.08} x={i % 2 === 0 ? -25 : 25} y={0}>
            <div className={`flex gap-5 ${i % 2 === 0 ? "" : "flex-row-reverse"}`}>
              <div className="flex-shrink-0 rounded-sm overflow-hidden" style={{
                width: 80, minHeight: 100,
                backgroundImage: `url(${m.img})`,
                backgroundSize: "cover", backgroundPosition: "center",
              }} />
              <div className={`flex flex-col justify-center ${i % 2 !== 0 ? "items-end text-right" : ""}`}>
                <span className="text-[10px] tracking-[0.35em] uppercase mb-1" style={{ fontFamily: SANS, color: GOLD }}>
                  {m.date}
                </span>
                <h3 className="text-xl mb-2" style={{ fontFamily: SERIF, color: BROWN }}>{m.title}</h3>
                <p className="text-sm leading-relaxed" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
                  {m.desc}
                </p>
              </div>
            </div>
          </Reveal>
        ))}
      </div>
    </div>
  );
}

// ─── Map ──────────────────────────────────────────────────────────────────────

function MapSection() {
  return (
    <section className="py-28 px-6" style={{ background: "#FAF8F3" }}>
      <div className="max-w-2xl mx-auto">
        <Reveal>
          <div className="text-center mb-12">
            <SectionLabel>Ubicación</SectionLabel>
            <SectionTitle>Cómo llegar</SectionTitle>
            <Ornament />
          </div>
        </Reveal>

        <Reveal delay={0.1}>
          <div className="overflow-hidden mb-6" style={{ border: `1px solid rgba(196,168,130,0.28)`, borderRadius: 2 }}>
            <iframe
              src="https://www.google.com/maps?q=Awa+de+Mar+Playa+Frances+Tolu+Sucre+Colombia&output=embed"
              width="100%" height="280" style={{ border: 0 }}
              allowFullScreen loading="lazy" referrerPolicy="no-referrer-when-downgrade"
              title="Awa de Mar, Playa Francés, Tolú"
            />
          </div>
        </Reveal>

        <Reveal delay={0.2}>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <GoldButton onClick={() => window.open("https://www.google.com/maps/dir/?api=1&destination=Awa+de+Mar+Playa+Frances+Tolu+Sucre+Colombia", "_blank")}>
              <Navigation style={{ width: 15, height: 15 }} /> Cómo llegar
            </GoldButton>
            <a href="https://maps.google.com/?q=Awa+de+Mar+Playa+Frances+Tolu+Sucre+Colombia"
              target="_blank" rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 px-6 py-3 text-xs tracking-[0.3em] uppercase transition-all duration-300"
              style={{ fontFamily: SANS, color: TAN, border: `1px solid rgba(196,168,130,0.4)`, borderRadius: 2, fontWeight: 500 }}>
              <ExternalLink style={{ width: 15, height: 15 }} /> Abrir en Google Maps
            </a>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

// ─── Gifts ────────────────────────────────────────────────────────────────────

function GiftsContent() {
  const [showDigital, setShowDigital] = useState(false);

  return (
    <div className="max-w-md mx-auto">
      <Ornament />

      {/* What matters most — their company, not the gift */}
      <Reveal delay={0.1}>
        <div className="mb-10 mt-6 p-8" style={{ background: "rgba(196,168,130,0.1)", border: `1px solid rgba(196,168,130,0.28)`, borderRadius: 6 }}>
          <Heart style={{ width: 22, height: 22, color: GOLD, margin: "0 auto 12px" }} fill={GOLD} />
          <p className="text-lg leading-relaxed" style={{ fontFamily: SCRIPT, color: "#5C4A32" }}>
            Lo más importante para nosotros es que nos acompañen ese día.
          </p>
          <p className="text-xs mt-3" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
            Su presencia ya es el regalo más grande — nada de esto es obligatorio.
          </p>
        </div>
      </Reveal>

      {/* Optional gift options */}
      <Reveal delay={0.25}>
        <p className="text-[10px] tracking-[0.35em] uppercase mb-6" style={{ fontFamily: SANS, color: GOLD }}>
          Si deseas tener un detalle (opcional)
        </p>
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <div className="flex-1 flex flex-col items-center gap-2 px-6 py-6" style={{ border: `1px solid rgba(196,168,130,0.42)`, borderRadius: 4, background: "rgba(250,246,238,0.7)" }}>
            <Gift style={{ width: 20, height: 20, color: GOLD }} />
            <p className="text-sm tracking-widest uppercase" style={{ fontFamily: SANS, color: "#5C4A32" }}>Lluvia de sobres</p>
            <p className="text-xs leading-relaxed" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
              Habrá un buzón especial el día de la boda
            </p>
          </div>
          <button
            onClick={() => setShowDigital(true)}
            className="flex-1 flex flex-col items-center gap-2 px-6 py-6 transition-transform active:scale-95"
            style={{ border: `1px solid rgba(196,168,130,0.42)`, borderRadius: 4, background: "rgba(250,246,238,0.7)" }}
          >
            <Banknote style={{ width: 20, height: 20, color: GOLD }} />
            <p className="text-sm tracking-widest uppercase" style={{ fontFamily: SANS, color: "#5C4A32" }}>Digital</p>
            <p className="text-xs" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>Toca para ver</p>
          </button>
        </div>
      </Reveal>

      {/* Digital gift popup */}
      <AnimatePresence>
        {showDigital && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] flex items-center justify-center p-4"
            style={{ background: "rgba(20,14,6,0.85)" }}
            onClick={() => setShowDigital(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.92 }}
              transition={{ duration: 0.25 }}
              onClick={(e) => e.stopPropagation()}
              className="max-w-xs w-full p-8 text-center rounded-lg relative"
              style={{ background: "#FFFBF2", boxShadow: "0 30px 80px rgba(0,0,0,0.4)" }}
            >
              <button
                onClick={() => setShowDigital(false)}
                aria-label="Cerrar"
                className="absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center"
                style={{ background: "rgba(58,48,42,0.08)" }}
              >
                <X style={{ width: 15, height: 15, color: BROWN }} />
              </button>
              <Banknote style={{ width: 26, height: 26, color: GOLD, margin: "0 auto 14px" }} />
              <p className="text-xs tracking-widest uppercase mb-1" style={{ fontFamily: SANS, color: GOLD }}>Nequi o Llave</p>
              <p className="text-2xl mb-4 tracking-wide" style={{ fontFamily: SERIF, color: BROWN }}>311 272 6359</p>
              <p style={{ fontFamily: SCRIPT, color: "#8A6A3A", fontSize: 20 }}>
                Dios te bendiga por tu corazón 🤍
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ─── Love Notes ───────────────────────────────────────────────────────────────

function LoveNotesContent({ guest, formFirst = false }: { guest: GuestRecord | null; formFirst?: boolean }) {
  const [notes, setNotes] = useState<LoveNote[]>([]);
  const [form, setForm] = useState({ name: guest?.displayName ?? "", note: "" });
  const [loading, setLoading] = useState(false);
  const [justSent, setJustSent] = useState(false);
  const [myNoteIds, setMyNoteIds] = useState<Set<string>>(() => readMine(MY_NOTES_KEY));
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null);

  // Muro en vivo: cualquiera con la invitación abierta ve aparecer notas
  // nuevas al instante, sin recargar.
  const fetchNotes = async () => {
    if (!supabase) return;
    const { data, error } = await supabase.from("love_notes").select("*").order("created_at", { ascending: true });
    if (error) { console.error(error); return; }
    setNotes((data ?? []).map((row) => ({
      id: row.id, guestId: row.guest_id, name: row.name, note: row.note, timestamp: row.created_at,
    })));
  };

  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    fetchNotes();
    const channel = supabase
      .channel("love_notes_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "love_notes" }, fetchNotes)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  // Auto-scroll horizontal — mismo patrón que el carrusel de fotos: se
  // desliza sola despacio y se pausa mientras el invitado interactúa.
  const scrollerRef = useRef<HTMLDivElement>(null);
  const interactingRef = useRef(false);
  const resumeTimeoutRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    let raf: number;
    const step = () => {
      const el = scrollerRef.current;
      if (el && !interactingRef.current && el.scrollWidth > el.clientWidth + 4) {
        el.scrollLeft += 0.4;
        const max = el.scrollWidth - el.clientWidth;
        if (el.scrollLeft >= max) el.scrollLeft = 0;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);

  const pauseAutoScroll = () => {
    interactingRef.current = true;
    window.clearTimeout(resumeTimeoutRef.current);
  };
  const scheduleResume = () => {
    window.clearTimeout(resumeTimeoutRef.current);
    resumeTimeoutRef.current = window.setTimeout(() => { interactingRef.current = false; }, 2200);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.note.trim()) return;
    setLoading(true);
    try {
      if (supabaseReady && supabase) {
        const { data: inserted, error } = await supabase.from("love_notes").insert({
          guest_id: guest?.id ?? null,
          name: form.name.trim(),
          note: form.note.trim(),
        }).select().single();
        if (error) throw error;
        if (inserted) {
          rememberMine(MY_NOTES_KEY, inserted.id);
          setMyNoteIds(readMine(MY_NOTES_KEY));
        }
        await fetchNotes();
      }
      setForm({ name: "", note: "" });
      setJustSent(true);
      setTimeout(() => setJustSent(false), 4000);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteNote = async (id: string) => {
    if (!supabase) return;
    setDeletingNoteId(id);
    try {
      const { error } = await supabase.from("love_notes").delete().eq("id", id);
      if (error) throw error;
      await fetchNotes();
    } catch (err) {
      console.error(err);
    } finally {
      setDeletingNoteId(null);
    }
  };

  const cardBg = (i: number) => (i % 3 === 0 ? "#FAF6EE" : i % 3 === 1 ? "#F5EFE2" : "#F0EBD8");

  return (
    // formFirst (acceso directo del botón "+"): el formulario va primero y el
    // muro de notas debajo, para escribir sin tener que desplazarse.
    <div className={formFirst ? "max-w-2xl mx-auto flex flex-col" : "max-w-2xl mx-auto"}>
      <Ornament />
      <p className="text-base leading-relaxed max-w-sm mx-auto mt-6 mb-10 text-center" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
        Déjanos una nota de tu corazón. La leeremos en nuestro matrimonio y guardaremos para siempre.
      </p>

      {/* Muro de notas — de izquierda a derecha; si no caben, se desliza sola */}
      {notes.length > 0 && (
        <div
          ref={scrollerRef}
          className={formFirst ? "gallery-scroller flex gap-4 overflow-x-auto pb-2 mt-12" : "gallery-scroller flex gap-4 overflow-x-auto pb-2 mb-10"}
          style={{ scrollbarWidth: "none", order: formFirst ? 1 : undefined }}
          onMouseEnter={pauseAutoScroll}
          onMouseLeave={scheduleResume}
          onTouchStart={pauseAutoScroll}
          onTouchEnd={scheduleResume}
        >
          {notes.map((n, i) => (
            <div key={n.id} className="flex-shrink-0 p-5 relative" style={{
              width: 220,
              background: cardBg(i),
              border: `1px solid rgba(196,168,130,0.22)`,
              borderRadius: 2,
              boxShadow: "0 2px 12px rgba(0,0,0,0.04)",
            }}>
              <PenLine style={{ width: 14, height: 14, color: GOLD, position: "absolute", top: 14, right: 14 }} />
              <p className="text-sm leading-relaxed mb-3" style={{ fontFamily: SERIF, color: BROWN, fontStyle: "italic" }}>
                "{n.note}"
              </p>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: GOLD }}>
                  — {n.name}
                </p>
                {myNoteIds.has(n.id) && (
                  <button
                    onClick={() => handleDeleteNote(n.id)}
                    disabled={deletingNoteId === n.id}
                    className="text-[9px] tracking-widest uppercase flex-shrink-0 disabled:opacity-50"
                    style={{ fontFamily: SANS, color: "#C4604A" }}
                  >
                    {deletingNoteId === n.id ? "…" : "Eliminar"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Form — siempre disponible, el muro se actualiza solo al enviar */}
      <Reveal delay={0.15}>
        <form onSubmit={handleSubmit} className="max-w-md mx-auto space-y-5">
          <input
            type="text" placeholder="Tu nombre" required
            className="w-full px-0 py-3 bg-transparent border-b text-sm outline-none"
            style={{ fontFamily: SANS, color: BROWN, borderBottomColor: "rgba(196,168,130,0.4)", borderBottomStyle: "solid", borderBottomWidth: 1 }}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
          <textarea
            placeholder="Escribe tu nota de amor o deseo para los novios…"
            rows={4} required
            className="w-full px-0 py-3 bg-transparent border-b text-sm outline-none resize-none"
            style={{ fontFamily: SANS, color: BROWN, borderBottomColor: "rgba(196,168,130,0.4)", borderBottomStyle: "solid", borderBottomWidth: 1 }}
            value={form.note}
            onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
          />
          <GoldButton type="submit" disabled={loading} className="w-full py-4">
            {loading
              ? <div className="w-4 h-4 border-2 border-white/25 border-t-white rounded-full animate-spin" />
              : <><Heart style={{ width: 14, height: 14 }} /> Enviar mi nota</>
            }
          </GoldButton>
          {justSent && (
            <p className="text-center text-xs" style={{ fontFamily: SANS, color: "#8A6A3A" }}>
              ¡Gracias por tu nota! Ya está en el muro. 🤍
            </p>
          )}
        </form>
      </Reveal>
    </div>
  );
}

// ─── RSVP ─────────────────────────────────────────────────────────────────────

const formatCOP = (n: number) =>
  new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(n);

function RSVPContent({ onSuccess, initialName = "", guest }: {
  onSuccess: (result: { name: string; attending: boolean; attendeeCount: number; wantsLodging: boolean }) => void;
  initialName?: string;
  guest: GuestRecord | null;
}) {
  const [form, setForm] = useState({
    name: initialName, phone: "", attending: "yes", dietary: "", message: "",
    attendeeCount: guest?.passes ?? 1, songRequest: "", wantsLodging: false,
  });
  const [loading, setLoading] = useState(false);

  const [lodgingConfig, setLodgingConfig] = useState<{ pricePerNight: number; totalSlots: number } | null>(null);
  const [lodgingUsed, setLodgingUsed] = useState(0);
  const lodgingSlotsLeft = lodgingConfig ? Math.max(0, lodgingConfig.totalSlots - lodgingUsed) : 0;

  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    const fetchConfig = async () => {
      const { data, error } = await supabase.from("wedding_config").select("*").eq("id", WEDDING_CONFIG_ID).single();
      if (error) { console.error(error); return; }
      setLodgingConfig({ pricePerNight: data.costo_noche_hospedaje, totalSlots: data.cupos_hospedaje_totales });
    };
    fetchConfig();
    const channel = supabase
      .channel("rsvp_wedding_config_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "wedding_config" }, fetchConfig)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    const fetchLodgingUsed = async () => {
      const { data, error } = await supabase
        .from("rsvps")
        .select("lodging_slots")
        .eq("wants_lodging", true);
      if (error) { console.error(error); return; }
      setLodgingUsed((data ?? []).reduce((sum, row) => sum + (row.lodging_slots ?? 1), 0));
    };
    fetchLodgingUsed();
    const channel = supabase
      .channel("rsvp_lodging_count_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "rsvps" }, fetchLodgingUsed)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  // El objetivo de la invitación es que la persona quede confirmada — punto.
  // Intentamos guardar en Supabase primero (para que ustedes lo vean en el
  // panel y en tiempo real), pero si eso falla por cualquier motivo (columna
  // faltante, red, lo que sea), guardamos internamente en este mismo
  // dispositivo como respaldo silencioso y dejamos pasar al invitado de
  // todas formas. Nunca debe quedarse colgado en el formulario.
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    const attendeeCount = form.attending === "yes" ? form.attendeeCount : 0;
    const wantsLodging = form.attending === "yes" && form.wantsLodging && lodgingSlotsLeft > 0;
    let savedRemotely = false;

    if (supabaseReady && supabase) {
      try {
        const { error } = await supabase.from("rsvps").insert({
          name: form.name,
          attending: form.attending === "yes",
          dietary: form.dietary,
          love_note: form.message,
          phone: form.phone,
          video_url: null,
          guest_id: guest?.id ?? null,
          attendee_count: attendeeCount,
          song_request: form.songRequest || null,
          wants_lodging: wantsLodging,
          lodging_slots: wantsLodging ? 1 : 0,
        });
        if (error) throw error;
        savedRemotely = true;
      } catch (err) {
        console.error("No se pudo guardar en Supabase, se guarda internamente como respaldo:", err);
      }
    }

    if (!savedRemotely) {
      try {
        const entry: RSVPEntry = {
          id: crypto.randomUUID(),
          guestId: guest?.id ?? null,
          name: form.name,
          attending: form.attending === "yes",
          dietary: form.dietary,
          loveNote: form.message,
          phone: form.phone,
          videoUrl: null,
          attendeeCount,
          songRequest: form.songRequest || null,
          wantsLodging,
          lodgingSlots: wantsLodging ? 1 : 0,
          timestamp: new Date().toISOString(),
        };
        const prev: RSVPEntry[] = JSON.parse(localStorage.getItem("rsvp_entries") || "[]");
        localStorage.setItem("rsvp_entries", JSON.stringify([...prev, entry]));
      } catch (err) {
        console.error("Tampoco se pudo guardar localmente:", err);
      }
    }

    setLoading(false);
    onSuccess({ name: form.name, attending: form.attending === "yes", attendeeCount, wantsLodging });
  };

  const lineStyle = {
    fontFamily: SANS, color: BROWN,
    borderBottomColor: "rgba(196,168,130,0.38)",
    borderBottomStyle: "solid" as const,
    borderBottomWidth: 1,
  };

  return (
    <div className="max-w-md mx-auto">
      <Ornament />

      {guest && (
        <p className="text-center text-sm mb-6 -mt-2" style={{ fontFamily: SANS, color: TAN }}>
          Tienen <strong style={{ color: BROWN }}>{guest.passes}</strong> {guest.passes === 1 ? "pase disponible" : "pases disponibles"}
        </p>
      )}

      <form onSubmit={handleSubmit} className="space-y-6 mt-2 text-left">
        <Reveal>
          <input required type="text" placeholder="Nombre completo *"
            className="w-full px-0 py-3 bg-transparent border-b outline-none text-sm placeholder:text-[#C4A882]/50"
            style={lineStyle} value={form.name} onChange={set("name")} />
        </Reveal>

        <Reveal delay={0.05}>
          <input type="tel" placeholder="Número de celular"
            className="w-full px-0 py-3 bg-transparent border-b outline-none text-sm placeholder:text-[#C4A882]/50"
            style={lineStyle} value={form.phone} onChange={set("phone")} />
        </Reveal>

        <Reveal delay={0.1}>
          <div>
            <p className="text-[10px] tracking-[0.35em] uppercase mb-3" style={{ fontFamily: SANS, color: GOLD }}>¿Asistirá?</p>
            <div className="flex gap-8">
              {[{ val: "yes", label: "Sí, con gusto" }, { val: "no", label: "No podré asistir" }].map((opt) => (
                <label key={opt.val} className="flex items-center gap-2.5 cursor-pointer"
                  onClick={() => setForm((f) => ({ ...f, attending: opt.val }))}>
                  <div className="w-4 h-4 rounded-full flex items-center justify-center transition-all"
                    style={{ border: `2px solid ${form.attending === opt.val ? GOLD : "rgba(196,168,130,0.45)"}` }}>
                    {form.attending === opt.val && <div className="w-2 h-2 rounded-full" style={{ background: GOLD }} />}
                  </div>
                  <span className="text-sm" style={{ fontFamily: SANS, color: TAN }}>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>
        </Reveal>

        {guest && form.attending === "yes" && (
          <Reveal delay={0.12}>
            <div>
              <p className="text-[10px] tracking-[0.35em] uppercase mb-3" style={{ fontFamily: SANS, color: GOLD }}>
                ¿Cuántos de ustedes asistirán?
              </p>
              <div className="flex items-center gap-5">
                <button type="button"
                  onClick={() => setForm((f) => ({ ...f, attendeeCount: Math.max(1, f.attendeeCount - 1) }))}
                  className="w-9 h-9 rounded-full flex items-center justify-center"
                  style={{ border: `1px solid rgba(196,168,130,0.4)`, color: GOLD }}>
                  <Minus style={{ width: 14, height: 14 }} />
                </button>
                <span className="text-xl" style={{ fontFamily: SERIF, color: BROWN }}>{form.attendeeCount}</span>
                <button type="button"
                  onClick={() => setForm((f) => ({ ...f, attendeeCount: Math.min(guest.passes, f.attendeeCount + 1) }))}
                  className="w-9 h-9 rounded-full flex items-center justify-center"
                  style={{ border: `1px solid rgba(196,168,130,0.4)`, color: GOLD }}>
                  <Plus style={{ width: 14, height: 14 }} />
                </button>
                <span className="text-xs" style={{ fontFamily: SANS, color: TAN }}>de {guest.passes} pases</span>
              </div>
            </div>
          </Reveal>
        )}

        {form.attending === "yes" && lodgingConfig && (
          <Reveal delay={0.14}>
            <div className="p-4" style={{ border: `1px dashed rgba(196,168,130,0.45)`, borderRadius: 4 }}>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.wantsLodging}
                  disabled={lodgingSlotsLeft <= 0}
                  onChange={(e) => setForm((f) => ({ ...f, wantsLodging: e.target.checked }))}
                  className="mt-1"
                  style={{ accentColor: GOLD }}
                />
                <span className="flex items-start gap-2">
                  <Home style={{ width: 15, height: 15, color: GOLD, flexShrink: 0, marginTop: 2 }} />
                  <span className="text-sm" style={{ fontFamily: SANS, color: BROWN }}>
                    ¿Deseas hospedarte en el lugar del evento?
                  </span>
                </span>
              </label>
              <p className="text-xs mt-2 ml-7" style={{ fontFamily: SANS, color: TAN }}>
                {formatCOP(lodgingConfig.pricePerNight)} por persona, para las 2 noches.{" "}
                {lodgingSlotsLeft > 0
                  ? <>Solo quedan <strong style={{ color: GOLD }}>{lodgingSlotsLeft}</strong> {lodgingSlotsLeft === 1 ? "cupo disponible" : "cupos disponibles"}.</>
                  : <strong style={{ color: "#C4604A" }}>Ya no quedan cupos de hospedaje disponibles.</strong>}
              </p>
            </div>
          </Reveal>
        )}

        <Reveal delay={0.15}>
          <input type="text" placeholder="Restricciones alimenticias"
            className="w-full px-0 py-3 bg-transparent border-b outline-none text-sm placeholder:text-[#C4A882]/50"
            style={lineStyle} value={form.dietary} onChange={set("dietary")} />
        </Reveal>

        <Reveal delay={0.18}>
          <label className="flex items-center gap-3 px-4 py-3 cursor-text" style={{ border: `1px dashed rgba(196,168,130,0.45)`, borderRadius: 4 }}>
            <Music style={{ width: 16, height: 16, color: GOLD, flexShrink: 0 }} />
            <input type="text" placeholder="Una canción que no puede faltar (opcional)"
              className="w-full bg-transparent outline-none text-sm"
              style={{ fontFamily: SANS, color: BROWN }}
              value={form.songRequest} onChange={set("songRequest")} />
          </label>
        </Reveal>

        <Reveal delay={0.2}>
          <textarea placeholder="Un mensaje para los novios (opcional)" rows={3}
            className="w-full px-0 py-3 bg-transparent border-b outline-none text-sm resize-none placeholder:text-[#C4A882]/50"
            style={lineStyle} value={form.message}
            onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))} />
        </Reveal>

        <Reveal delay={0.25}>
          <GoldButton type="submit" disabled={loading} className="w-full py-4">
            {loading
              ? <div className="w-4 h-4 border-2 border-white/25 border-t-white rounded-full animate-spin" />
              : <><Send style={{ width: 15, height: 15 }} /> Confirmar asistencia</>
            }
          </GoldButton>
        </Reveal>
      </form>
    </div>
  );
}

// ─── Thank You ────────────────────────────────────────────────────────────────

const WHATSAPP_NUMBER = "573112726359";

interface RsvpResult {
  name: string;
  attending: boolean;
  attendeeCount: number;
  wantsLodging: boolean;
}

const CONFETTI_COLORS = [GOLD, GOLD_DARK, "#EDE4D0", "#D9C79E"];

/** Confeti discreto y elegante — unas cuantas partículas doradas cayendo, no
 *  la lluvia de colores típica. Se desmonta sola a los pocos segundos. */
const CONFETTI_PIECES = Array.from({ length: 28 }, (_, i) => ({
  id: i,
  left: 4 + ((i * 37) % 92),
  delay: (i * 0.07) % 1.2,
  duration: 2.6 + ((i * 13) % 10) / 10,
  rotate: (i * 47) % 360,
  color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
  size: 5 + (i % 3) * 2,
}));

function ConfettiBurst() {
  const pieces = CONFETTI_PIECES;

  return (
    <div className="fixed inset-0 z-[95] pointer-events-none overflow-hidden">
      {pieces.map((p) => (
        <motion.span
          key={p.id}
          initial={{ y: "-10vh", x: 0, opacity: 1, rotate: 0 }}
          animate={{ y: "110vh", x: [0, 15, -15, 0], opacity: [1, 1, 0], rotate: p.rotate }}
          transition={{ duration: p.duration, delay: p.delay, ease: "easeIn" }}
          style={{
            position: "absolute", top: 0, left: `${p.left}%`,
            width: p.size, height: p.size * 1.6,
            background: p.color, borderRadius: 1,
          }}
        />
      ))}
    </div>
  );
}

function ThankYouContent({ result }: { result: RsvpResult }) {
  const { name, attending, wantsLodging } = result;
  const [showConfetti, setShowConfetti] = useState(attending);

  useEffect(() => {
    if (!attending) return;
    const t = window.setTimeout(() => setShowConfetti(false), 3200);
    return () => window.clearTimeout(t);
  }, [attending]);

  const whatsappHref = (() => {
    const msg = attending
      ? `Hola chicos! Soy ${name}. ¡Claro que confirmo mi asistencia! Ya mismo voy a cuadrar todo para que nos veamos allá. ¡Qué emoción tan grande ser parte de este sueño! 🎉${wantsLodging ? " También reservé mi cupo de hospedaje." : ""} Les cuento los detalles de mis tiquetes:`
      : `Hola chicos! Soy ${name}, les escribo sobre la boda.`;
    return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(msg)}`;
  })();

  return (
    <div className="max-w-md mx-auto text-center">
      {showConfetti && <ConfettiBurst />}
      <motion.div
        initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", damping: 20, stiffness: 200 }}
        className="w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-8"
        style={{ background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})` }}
      >
        <Heart style={{ width: 32, height: 32, fill: CREAM, color: CREAM }} />
      </motion.div>

      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35 }}>
        <h2 className="text-4xl" style={{ fontFamily: SERIF, color: "#3A302A", fontStyle: "italic" }}>¡Gracias, {name}!</h2>
      </motion.div>

      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.7 }}>
        <Ornament />
        {attending ? (
          <p className="text-sm leading-loose" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
            ¡Gracias por confirmar! Hemos reservado tu lugar con mucho amor (y gastos preparados). Como los cupos son muy exclusivos, contamos con tu valiosa asistencia. ¡No nos vayas a faltar! ❤️
            <br /><br />
            Si viajas en avión, te aconsejamos comprar tus tiquetes aéreos con tiempo para asegurar los mejores precios.
          </p>
        ) : (
          <p className="text-sm leading-loose" style={{ fontFamily: SANS, color: TAN, fontWeight: 300 }}>
            Gracias por avisarnos. Te vamos a extrañar ese día, pero lo entendemos con todo el cariño.
          </p>
        )}

        {attending && (
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 mt-6 px-6 py-3 text-[11px] tracking-widest uppercase transition-transform active:scale-95"
            style={{ fontFamily: SANS, background: "#25D366", color: "#FFFFFF", borderRadius: 999 }}
          >
            <MessageSquare style={{ width: 15, height: 15 }} /> Escribirnos por WhatsApp
          </a>
        )}

        <div className="mt-10 py-6 px-8 text-center" style={{
          background: "rgba(242,237,227,0.6)",
          border: `1px solid rgba(196,168,130,0.22)`, borderRadius: 2,
        }}>
          <svg width="16" height="22" viewBox="0 0 16 22" fill="none" className="mx-auto mb-3">
            <rect x="7" y="0" width="2" height="22" rx="1" fill={GOLD} opacity="0.7" />
            <rect x="0" y="7" width="16" height="2" rx="1" fill={GOLD} opacity="0.7" />
          </svg>
          <p className="text-xl mb-1" style={{ fontFamily: SCRIPT, color: "#8A6A3A" }}>Ingrid & Douglas</p>
          <p className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: GOLD }}>
            5 · XII · 2026
          </p>
        </div>
      </motion.div>
    </div>
  );
}

/** Whichever the guest hasn't done yet: the RSVP form, or (once submitted) the thank-you screen. */
function RSVPHubContent({ rsvpResult, onSuccess, guestName, guest }: {
  rsvpResult: RsvpResult | null;
  onSuccess: (result: RsvpResult) => void;
  guestName: string;
  guest: GuestRecord | null;
}) {
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [confirmedName, setConfirmedName] = useState("");

  const handleSuccess = (result: RsvpResult) => {
    onSuccess(result);
    if (result.attending) {
      setConfirmedName(result.name);
      setVideoModalOpen(true);
    }
  };

  return (
    <>
      {rsvpResult ? <ThankYouContent result={rsvpResult} /> : <RSVPContent onSuccess={handleSuccess} initialName={guestName} guest={guest} />}
      <VideoGreetingModal open={videoModalOpen} onClose={() => setVideoModalOpen(false)} guestName={confirmedName} guest={guest} />
    </>
  );
}

// ─── Admin Dashboard ──────────────────────────────────────────────────────────

interface AdminDetailField {
  label: string;
  value: string;
}

/** Generic "tap a card, see everything" modal for the admin panel: shows every
 *  field, an optional photo/video preview, a button to copy all the info as
 *  plain text, a real download (fetches the file so cross-origin Supabase
 *  storage links actually save instead of just navigating), and an optional
 *  delete action. */
function AdminDetailModal({ title, subtitle, fields, mediaUrl, mediaType, onClose, onDelete }: {
  title: string;
  subtitle?: string;
  fields: AdminDetailField[];
  mediaUrl?: string | null;
  mediaType?: "photo" | "video" | null;
  onClose: () => void;
  onDelete?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  useBodyScrollLock(true);

  const handleCopy = () => {
    const text = [title, ...fields.map((f) => `${f.label}: ${f.value}`)].join("\n");
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleDownload = async () => {
    if (!mediaUrl) return;
    setDownloading(true);
    try {
      const res = await fetch(mediaUrl);
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = decodeURIComponent(mediaUrl.split("/").pop() || "descarga");
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      console.error(err);
      window.open(mediaUrl, "_blank");
    } finally {
      setDownloading(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-[80] flex items-center justify-center p-4"
        style={{ background: "rgba(20,14,6,0.82)" }}
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }}
          transition={{ duration: 0.25 }}
          onClick={(e) => e.stopPropagation()}
          className="relative w-full max-w-md max-h-[90vh] overflow-y-auto rounded-lg"
          style={{ background: "#FFFBF2" }}
        >
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full flex items-center justify-center"
            style={{ background: "rgba(0,0,0,0.45)" }}
          >
            <X style={{ width: 16, height: 16, color: CREAM }} />
          </button>

          {mediaUrl && (
            <div className="relative" style={{ aspectRatio: mediaType === "video" ? "9/16" : "4/5", maxHeight: 360 }}>
              {mediaType === "video"
                ? <video src={mediaUrl} controls playsInline className="w-full h-full object-cover" />
                : <img src={mediaUrl} alt="" className="w-full h-full object-cover" />}
            </div>
          )}

          <div className="p-6">
            <h3 className="text-lg mb-1" style={{ fontFamily: SERIF, color: BROWN }}>{title}</h3>
            {subtitle && (
              <p className="text-[10px] tracking-widest uppercase mb-4" style={{ fontFamily: SANS, color: GOLD }}>{subtitle}</p>
            )}

            <div className="space-y-3 mb-6" style={{ marginTop: subtitle ? 0 : 12 }}>
              {fields.map((f) => (
                <div key={f.label}>
                  <p className="text-[10px] tracking-widest uppercase mb-1" style={{ fontFamily: SANS, color: GOLD }}>{f.label}</p>
                  <p className="text-sm" style={{ fontFamily: SANS, color: BROWN }}>{f.value || "—"}</p>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={handleCopy}
                className="flex-1 min-w-[120px] px-4 py-2.5 text-[10px] tracking-widest uppercase transition-all flex items-center justify-center gap-1.5"
                style={{ fontFamily: SANS, background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})`, color: CREAM, borderRadius: 2 }}
              >
                {copied ? "¡Copiado!" : "Copiar info"}
              </button>
              {mediaUrl && (
                <button
                  onClick={handleDownload}
                  disabled={downloading}
                  className="flex-1 min-w-[120px] px-4 py-2.5 text-[10px] tracking-widest uppercase transition-all disabled:opacity-60"
                  style={{ fontFamily: SANS, background: "transparent", color: BROWN, border: `1px solid rgba(196,168,130,0.4)`, borderRadius: 2 }}
                >
                  {downloading ? "Descargando…" : "Descargar"}
                </button>
              )}
              {onDelete && (
                confirmingDelete ? (
                  <button
                    onClick={onDelete}
                    className="flex-1 min-w-[120px] px-4 py-2.5 text-[10px] tracking-widest uppercase transition-all"
                    style={{ fontFamily: SANS, background: "#C4604A", color: CREAM, borderRadius: 2 }}
                  >
                    Confirmar borrado
                  </button>
                ) : (
                  <button
                    onClick={() => setConfirmingDelete(true)}
                    className="flex-1 min-w-[120px] px-4 py-2.5 text-[10px] tracking-widest uppercase transition-all"
                    style={{ fontFamily: SANS, background: "transparent", color: "#C4604A", border: `1px solid rgba(196,96,74,0.4)`, borderRadius: 2 }}
                  >
                    Eliminar
                  </button>
                )
              )}
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
}

interface StatListColumn {
  key: string;
  label: string;
}

/** Al tocar una tarjeta de estadística, esto muestra el detalle completo en
 *  una tabla con un botón para descargarlo como CSV (para pasárselo a la
 *  banquetera o los proveedores). */
function StatListModal({ title, columns, rows, onClose }: {
  title: string;
  columns: StatListColumn[];
  rows: Record<string, string>[];
  onClose: () => void;
}) {
  useBodyScrollLock(true);

  const downloadCSV = () => {
    const escape = (v: string) => `"${(v ?? "").replace(/"/g, '""')}"`;
    const header = columns.map((c) => escape(c.label)).join(",");
    const body = rows.map((r) => columns.map((c) => escape(r[c.key] ?? "")).join(",")).join("\n");
    const blob = new Blob([`${header}\n${body}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "_")}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-[80] flex items-center justify-center p-4"
        style={{ background: "rgba(20,14,6,0.82)" }}
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }}
          transition={{ duration: 0.25 }}
          onClick={(e) => e.stopPropagation()}
          className="relative w-full max-w-2xl max-h-[85vh] flex flex-col rounded-lg"
          style={{ background: "#FFFBF2" }}
        >
          <div className="flex items-center justify-between gap-3 p-5" style={{ borderBottom: `1px solid rgba(196,168,130,0.2)` }}>
            <h3 className="text-lg" style={{ fontFamily: SERIF, color: BROWN }}>{title} ({rows.length})</h3>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                onClick={downloadCSV}
                disabled={rows.length === 0}
                className="px-3 py-2 text-[10px] tracking-widest uppercase transition-all disabled:opacity-40"
                style={{ fontFamily: SANS, background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})`, color: CREAM, borderRadius: 2 }}
              >
                Descargar CSV
              </button>
              <button onClick={onClose} aria-label="Cerrar" className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: "rgba(0,0,0,0.06)" }}>
                <X style={{ width: 15, height: 15, color: BROWN }} />
              </button>
            </div>
          </div>

          <div className="overflow-auto p-5">
            {rows.length === 0 ? (
              <p className="text-sm italic text-center py-8" style={{ fontFamily: SERIF, color: TAN }}>No hay datos todavía.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ borderBottom: `1px solid rgba(196,168,130,0.25)` }}>
                    {columns.map((c) => (
                      <th key={c.key} className="px-3 py-2 text-left text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: GOLD }}>{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} style={{ borderBottom: `1px solid rgba(196,168,130,0.1)`, background: i % 2 === 0 ? "#FAF8F3" : "transparent" }}>
                      {columns.map((c) => (
                        <td key={c.key} className="px-3 py-2" style={{ fontFamily: SANS, color: BROWN }}>{r[c.key] || "—"}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
}

function AdminDashboard({ onClose }: { onClose: () => void }) {
  const [authed, setAuthed] = useState(false);
  const [pwd, setPwd] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [err, setErr] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "yes" | "no">("all");
  const [linkName, setLinkName] = useState("");
  const [linkCopied, setLinkCopied] = useState(false);
  useBodyScrollLock(true);

  // Shared across every guest's device once Supabase is configured; otherwise
  // falls back to whatever this browser alone has stored.
  const [entries, setEntries] = useState<RSVPEntry[]>(() =>
    supabaseReady ? [] : JSON.parse(localStorage.getItem("rsvp_entries") || "[]")
  );
  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    const fetchEntries = async () => {
      const { data, error } = await supabase.from("rsvps").select("*").order("created_at", { ascending: false });
      if (error) { console.error(error); return; }
      setEntries((data ?? []).map((row) => ({
        id: row.id,
        guestId: row.guest_id ?? null,
        name: row.name,
        attending: row.attending,
        dietary: row.dietary,
        loveNote: row.love_note,
        phone: row.phone,
        videoUrl: row.video_url ?? null,
        attendeeCount: row.attendee_count ?? null,
        songRequest: row.song_request ?? null,
        wantsLodging: row.wants_lodging ?? false,
        lodgingSlots: row.lodging_slots ?? (row.wants_lodging ? 1 : 0),
        timestamp: row.created_at,
      })));
    };
    fetchEntries();
    const channel = supabase
      .channel("rsvps_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "rsvps" }, fetchEntries)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  // Notas de amor — en tiempo real desde Supabase (antes vivían solo en
  // localStorage, por eso nunca se veían entre dispositivos).
  const [notes, setNotes] = useState<LoveNote[]>([]);
  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    const fetchNotes = async () => {
      const { data, error } = await supabase.from("love_notes").select("*").order("created_at", { ascending: false });
      if (error) { console.error(error); return; }
      setNotes((data ?? []).map((row) => ({
        id: row.id, guestId: row.guest_id, name: row.name, note: row.note, timestamp: row.created_at,
      })));
    };
    fetchNotes();
    const channel = supabase
      .channel("admin_love_notes_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "love_notes" }, fetchNotes)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  // Fotos/videos de invitados — para poder mostrar "los suyos" en su detalle
  const [guestMediaItems, setGuestMediaItems] = useState<GuestMediaItem[]>([]);
  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    const fetchMedia = async () => {
      const { data, error } = await supabase.from("guest_media").select("*").order("created_at", { ascending: false });
      if (error) { console.error(error); return; }
      setGuestMediaItems((data ?? []).map((row) => ({
        id: row.id, guestId: row.guest_id ?? null, name: row.name, folder: row.folder,
        url: row.url, type: row.type, likes: row.likes ?? 0, timestamp: row.created_at,
      })));
    };
    fetchMedia();
    const channel = supabase
      .channel("admin_guest_media_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "guest_media" }, fetchMedia)
      .subscribe();
    window.addEventListener(GUEST_MEDIA_CHANGED_EVENT, fetchMedia);
    const onVisible = () => { if (document.visibilityState === "visible") fetchMedia(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);
    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener(GUEST_MEDIA_CHANGED_EVENT, fetchMedia);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
    };
  }, []);

  const [guests, setGuests] = useState<GuestRecord[]>([]);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  // Configuración financiera de la boda — editable aquí mismo, se ve en vivo
  // en todos los dispositivos (incluido el contador de cupos en el RSVP).
  const [config, setConfig] = useState<WeddingConfig | null>(null);
  const [configDraft, setConfigDraft] = useState({ pricePerPerson: "", lodgingPricePerNight: "", lodgingTotalSlots: "" });
  const [savingConfig, setSavingConfig] = useState(false);
  const [configSaved, setConfigSaved] = useState(false);

  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    const fetchConfig = async () => {
      const { data, error } = await supabase.from("wedding_config").select("*").eq("id", WEDDING_CONFIG_ID).single();
      if (error) { console.error(error); return; }
      const next: WeddingConfig = {
        pricePerPerson: data.costo_por_persona ?? 0,
        lodgingPricePerNight: data.costo_noche_hospedaje ?? 0,
        lodgingTotalSlots: data.cupos_hospedaje_totales ?? 0,
      };
      setConfig(next);
      setConfigDraft({
        pricePerPerson: String(next.pricePerPerson),
        lodgingPricePerNight: String(next.lodgingPricePerNight),
        lodgingTotalSlots: String(next.lodgingTotalSlots),
      });
    };
    fetchConfig();
    const channel = supabase
      .channel("admin_wedding_config_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "wedding_config" }, fetchConfig)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  const saveConfig = async () => {
    if (!supabase) return;
    setSavingConfig(true);
    try {
      const { error } = await supabase.from("wedding_config").update({
        costo_por_persona: Number(configDraft.pricePerPerson) || 0,
        costo_noche_hospedaje: Number(configDraft.lodgingPricePerNight) || 0,
        cupos_hospedaje_totales: Number(configDraft.lodgingTotalSlots) || 0,
      }).eq("id", WEDDING_CONFIG_ID);
      if (error) throw error;
      setConfigSaved(true);
      setTimeout(() => setConfigSaved(false), 2000);
    } catch (err) {
      console.error(err);
    } finally {
      setSavingConfig(false);
    }
  };

  type DetailModalState = {
    title: string;
    subtitle?: string;
    fields: AdminDetailField[];
    mediaUrl?: string | null;
    mediaType?: "photo" | "video" | null;
    onDelete?: () => void;
  };
  const [detail, setDetail] = useState<DetailModalState | null>(null);
  const [listModal, setListModal] = useState<{ title: string; columns: StatListColumn[]; rows: Record<string, string>[] } | null>(null);

  const deleteRow = async (table: string, id: string, mediaUrl?: string | null) => {
    if (!supabase) return;
    if (mediaUrl && table === "guest_media") await deleteStorageObject(GUEST_MEDIA_BUCKET, mediaUrl);
    if (mediaUrl && table === "video_greetings") await deleteStorageObject(VIDEO_GREETINGS_BUCKET, mediaUrl);
    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) { console.error(error); return; }
    // No dependemos solo del canal realtime — quitamos el item de esta
    // pantalla al instante, sin esperar a que llegue el evento por websocket.
    if (table === "rsvps") setEntries((prev) => prev.filter((e) => e.id !== id));
    if (table === "love_notes") setNotes((prev) => prev.filter((n) => n.id !== id));
    if (table === "guest_media") { setGuestMediaItems((prev) => prev.filter((m) => m.id !== id)); broadcastGuestMediaChanged(); }
    if (table === "video_greetings") setVideoGreetings((prev) => prev.filter((v) => v.id !== id));
    setDetail(null);
  };

  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    supabase.from("invitados").select("*").order("grupo").order("nombre").then(({ data, error }) => {
      if (error) { console.error(error); return; }
      setGuests((data ?? []).map((row) => ({
        id: row.id, slug: row.slug, displayName: row.nombre, side: row.grupo, passes: row.pases,
      })));
    });
  }, []);

  const copyGuestLink = (slug: string) => {
    const url = `${window.location.origin}${window.location.pathname}?g=${slug}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopiedSlug(slug);
      setTimeout(() => setCopiedSlug(null), 2000);
    });
  };

  const rsvpFor = (guestId: string) => entries.find((e) => e.guestId === guestId);

  const [videoGreetings, setVideoGreetings] = useState<{ id: string; name: string; videoUrl: string }[]>([]);
  useEffect(() => {
    if (!supabaseReady || !supabase) return;
    const fetchGreetings = async () => {
      const { data, error } = await supabase.from("video_greetings").select("*").order("created_at", { ascending: false });
      if (error) { console.error(error); return; }
      setVideoGreetings((data ?? []).map((row) => ({ id: row.id, name: row.name, videoUrl: row.video_url })));
    };
    fetchGreetings();
    const channel = supabase
      .channel("video_greetings_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "video_greetings" }, fetchGreetings)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  const login = (e: React.FormEvent) => {
    e.preventDefault();
    if (pwd === "admin2026") { setAuthed(true); setErr(false); } else setErr(true);
  };

  const visible = entries.filter((e) => {
    const ms = e.name.toLowerCase().includes(search.toLowerCase());
    const mf = filter === "all" || (filter === "yes" && e.attending) || (filter === "no" && !e.attending);
    return ms && mf;
  });

  const guestSideById = new Map(guests.map((g) => [g.id, g.side] as const));

  // "Invitados totales" son personas (sillas/platos potenciales), no filas de
  // la tabla — 22 tarjetas de invitación suman 43 pases reales.
  const totalPasesInvitados = guests.reduce((sum, g) => sum + g.passes, 0);

  // Confirmados por lado: personas reales que dijeron que sí (attendee_count),
  // no cantidad de formularios enviados.
  const confirmedIngrid = entries
    .filter((e) => e.attending && e.guestId && guestSideById.get(e.guestId) === "ingrid")
    .reduce((sum, e) => sum + (e.attendeeCount ?? 1), 0);
  const confirmedDouglas = entries
    .filter((e) => e.attending && e.guestId && guestSideById.get(e.guestId) === "douglas")
    .reduce((sum, e) => sum + (e.attendeeCount ?? 1), 0);

  const lodgingUsed = entries.filter((e) => e.wantsLodging).reduce((sum, e) => sum + (e.lodgingSlots || 1), 0);
  const lodgingRemaining = config ? Math.max(0, config.lodgingTotalSlots - lodgingUsed) : null;

  // Presupuesto del banquete — regla de las 7 personas fijas (Ingrid, Douglas,
  // Mariana, Sebastian, Emanuel, Pastor y Pastora). Sebastian, Emanuel y
  // Pastor/Pastora YA tienen su propia tarjeta con pase en el grupo Douglas,
  // así que si llegan a confirmar por el formulario normal, se excluyen de la
  // suma de externos para no contar su plato dos veces — el fijo de 7 ya los
  // cubre a todos, hayan confirmado o no.
  const FIXED_GUEST_COUNT = 7;
  const FIXED_EXCLUDE_SLUGS = new Set(["sebas", "manu", "pastor-y-pastora"]);
  const excludedGuestIds = new Set(guests.filter((g) => FIXED_EXCLUDE_SLUGS.has(g.slug)).map((g) => g.id));
  const confirmedExternalTotal = entries
    .filter((e) => e.attending && !(e.guestId && excludedGuestIds.has(e.guestId)))
    .reduce((sum, e) => sum + (e.attendeeCount ?? 1), 0);
  const totalBanquetePersonas = confirmedExternalTotal + FIXED_GUEST_COUNT;

  const budgetFromGuests = config ? totalBanquetePersonas * config.pricePerPerson : 0;
  const budgetFromLodging = config ? lodgingUsed * config.lodgingPricePerNight : 0;
  const budgetTotal = budgetFromGuests + budgetFromLodging;

  // Lista final de la boda: 29 invitados (familia incluida, y los niños
  // dentro de esos 29) + Ingrid y Douglas = 31 personas. Es un número fijo y
  // no la suma de pases de Supabase (43), porque las tarjetas se enviaron con
  // más pases de los que finalmente asisten.
  const FINAL_GUESTS = 29;
  const FINAL_TOTAL = FINAL_GUESTS + 2;

  const stats = {
    total:     FINAL_TOTAL,
    confirmed: entries.filter((e) => e.attending).length,
    declined:  entries.filter((e) => !e.attending).length,
    notes:     notes.length,
    videos:    videoGreetings.length,
  };

  const openGuestsListModal = () => {
    setListModal({
      title: `Invitaciones enviadas — ${guests.length} tarjetas, ${totalPasesInvitados} pases`,
      columns: [
        { key: "nombre", label: "Invitación" },
        { key: "lado", label: "Lado" },
        { key: "pases", label: "Pases" },
        { key: "slug", label: "Slug" },
      ],
      rows: guests.map((g) => ({
        nombre: g.displayName, lado: g.side === "ingrid" ? "Ingrid" : "Douglas", pases: String(g.passes), slug: g.slug,
      })),
    });
  };

  const openConfirmedListModal = (side: "ingrid" | "douglas") => {
    const rows = entries
      .filter((e) => e.attending && e.guestId && guestSideById.get(e.guestId) === side)
      .map((e) => ({
        nombre: e.name,
        asistentes: String(e.attendeeCount ?? 1),
        cancion: e.songRequest || "",
        hospedaje: e.wantsLodging ? "Sí" : "No",
        telefono: e.phone || "",
      }));
    setListModal({
      title: `Confirmados ${side === "ingrid" ? "Ingrid" : "Douglas"}`,
      columns: [
        { key: "nombre", label: "Nombre" },
        { key: "asistentes", label: "Asistentes" },
        { key: "cancion", label: "Canción" },
        { key: "hospedaje", label: "Hospedaje" },
        { key: "telefono", label: "Teléfono" },
      ],
      rows,
    });
  };

  const openLodgingListModal = () => {
    const rows = entries.filter((e) => e.wantsLodging).map((e) => ({
      nombre: e.name, cupos: String(e.lodgingSlots || 1), telefono: e.phone || "",
    }));
    setListModal({
      title: "Hospedajes reservados",
      columns: [
        { key: "nombre", label: "Nombre" },
        { key: "cupos", label: "Cupos" },
        { key: "telefono", label: "Teléfono" },
      ],
      rows,
    });
  };

  const openDeclinedListModal = () => {
    const rows = entries.filter((e) => !e.attending).map((e) => ({ nombre: e.name, telefono: e.phone || "" }));
    setListModal({
      title: "Inasistencias",
      columns: [{ key: "nombre", label: "Nombre" }, { key: "telefono", label: "Teléfono" }],
      rows,
    });
  };

  if (!authed) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(12,8,3,0.96)" }}>
        <motion.div
          initial={{ scale: 0.88, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
          className="w-full max-w-sm p-8"
          style={{ background: CREAM, border: `1px solid rgba(196,168,130,0.28)`, borderRadius: 2 }}
        >
          <div className="text-center mb-8">
            <Lock style={{ width: 26, height: 26, color: GOLD, display: "block", margin: "0 auto 10px" }} />
            <h2 className="text-2xl" style={{ fontFamily: SERIF, color: BROWN }}>Panel Admin</h2>
            <p className="text-xs mt-1 tracking-widest uppercase" style={{ fontFamily: SANS, color: TAN }}>Ingrid & Douglas · 2026</p>
          </div>
          <form onSubmit={login} className="space-y-5">
            <div className="relative">
              <input type={showPwd ? "text" : "password"} placeholder="Contraseña"
                className="w-full px-0 py-3 pr-8 bg-transparent border-b outline-none text-sm"
                style={{ fontFamily: SANS, color: BROWN, borderBottomColor: "rgba(196,168,130,0.4)", borderBottomStyle: "solid", borderBottomWidth: 1 }}
                value={pwd} onChange={(e) => setPwd(e.target.value)} />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                aria-label={showPwd ? "Ocultar contraseña" : "Mostrar contraseña"}
                className="absolute right-0 top-1/2 -translate-y-1/2"
                style={{ color: TAN }}
              >
                {showPwd ? <EyeOff style={{ width: 16, height: 16 }} /> : <Eye style={{ width: 16, height: 16 }} />}
              </button>
            </div>
            {err && <p className="text-xs" style={{ fontFamily: SANS, color: "#C47050" }}>Contraseña incorrecta</p>}
            <GoldButton type="submit" className="w-full py-3">Acceder</GoldButton>
          </form>
          <button className="mt-5 w-full text-center text-xs transition-colors"
            style={{ fontFamily: SANS, color: "rgba(156,130,114,0.55)" }}
            onClick={onClose}>
            Volver a la invitación
          </button>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 overflow-auto" style={{ background: "#FAF8F3" }}>
      <div className="max-w-4xl mx-auto p-5 sm:p-8">
        <div className="flex items-start justify-between mb-8">
          <div>
            <h1 className="text-2xl" style={{ fontFamily: SERIF, color: BROWN }}>Panel administrativo</h1>
            <p className="text-[10px] tracking-widest uppercase mt-1" style={{ fontFamily: SANS, color: GOLD }}>
              Ingrid & Douglas · 5 Dic 2026
            </p>
          </div>
          <button onClick={onClose} style={{ color: TAN }}><X style={{ width: 20, height: 20 }} /></button>
        </div>

        {/* Personalized link generator */}
        <div className="mb-8 p-5" style={{ background: CREAM, border: `1px solid rgba(196,168,130,0.25)`, borderRadius: 4 }}>
          <p className="text-[10px] tracking-widest uppercase mb-3" style={{ fontFamily: SANS, color: GOLD }}>
            Generar enlace personalizado
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text" placeholder="Nombre del invitado"
              className="flex-1 px-3 py-2 text-sm outline-none"
              style={{ fontFamily: SANS, color: BROWN, background: "#FAF8F3", border: `1px solid rgba(196,168,130,0.3)`, borderRadius: 2 }}
              value={linkName}
              onChange={(e) => { setLinkName(e.target.value); setLinkCopied(false); }}
            />
            <button
              onClick={() => {
                if (!linkName.trim()) return;
                const url = `${window.location.origin}${window.location.pathname}?to=${encodeURIComponent(linkName.trim())}`;
                navigator.clipboard.writeText(url).then(() => {
                  setLinkCopied(true);
                  setTimeout(() => setLinkCopied(false), 2000);
                });
              }}
              disabled={!linkName.trim()}
              className="px-4 py-2 text-[10px] tracking-widest uppercase transition-all disabled:opacity-40"
              style={{ fontFamily: SANS, background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})`, color: CREAM, borderRadius: 2 }}
            >
              {linkCopied ? "¡Copiado!" : "Copiar enlace"}
            </button>
          </div>
          {linkName.trim() && (
            <p className="text-xs mt-2 truncate" style={{ fontFamily: SANS, color: TAN }}>
              {window.location.origin}{window.location.pathname}?to={encodeURIComponent(linkName.trim())}
            </p>
          )}
        </div>

        {/* Real guest list with pass counts — verde = ya confirmó; clic para ver su detalle */}
        {supabaseReady && guests.length > 0 && (
          <div className="mb-8 p-5" style={{ background: CREAM, border: `1px solid rgba(196,168,130,0.25)`, borderRadius: 4 }}>
            <p className="text-[10px] tracking-widest uppercase mb-4" style={{ fontFamily: SANS, color: GOLD }}>
              Enlaces de invitados ({guests.length})
            </p>
            {(["ingrid", "douglas"] as const).map((side) => (
              <div key={side} className="mb-5 last:mb-0">
                <p className="text-xs mb-2 tracking-widest uppercase" style={{ fontFamily: SANS, color: TAN }}>
                  {side === "ingrid" ? "Invitados de Ingrid" : "Invitados de Douglas"}
                </p>
                <div className="space-y-1.5">
                  {guests.filter((g) => g.side === side).map((g) => {
                    const rsvp = rsvpFor(g.id);
                    const confirmed = Boolean(rsvp);
                    const theirMedia = guestMediaItems.filter((m) => m.guestId === g.id);
                    const theirNotes = notes.filter((n) => n.guestId === g.id);
                    const openGuestDetail = () => {
                      const fields: AdminDetailField[] = [
                        { label: "Invitación", value: `${g.displayName} · ${g.passes} ${g.passes === 1 ? "pase" : "pases"}` },
                        { label: "Enlace", value: `${window.location.origin}${window.location.pathname}?g=${g.slug}` },
                      ];
                      if (confirmed) {
                        fields.push(
                          { label: "Confirmó", value: `${rsvp!.name}${rsvp!.phone ? " · " + rsvp!.phone : ""}` },
                          { label: "Asistentes", value: `${rsvp!.attendeeCount ?? "—"} de ${g.passes} pases` },
                          { label: "Alimentación", value: rsvp!.dietary || "—" },
                          { label: "Canción", value: rsvp!.songRequest || "—" },
                          { label: "Hospedaje", value: rsvp!.wantsLodging ? "Sí, reservó cupo" : "No" },
                          { label: "Mensaje", value: rsvp!.loveNote || "—" },
                          { label: "Video de RSVP", value: rsvp!.videoUrl || "—" },
                        );
                      } else {
                        fields.push({ label: "Estado", value: "Aún no ha confirmado asistencia" });
                      }
                      if (theirNotes.length > 0) {
                        fields.push({ label: `Sus notas (${theirNotes.length})`, value: theirNotes.map((n) => `"${n.note}"`).join("\n") });
                      }
                      if (theirMedia.length > 0) {
                        fields.push({ label: `Sus fotos/videos (${theirMedia.length})`, value: theirMedia.map((m) => m.url).join("\n") });
                      }
                      setDetail({
                        title: g.displayName,
                        subtitle: confirmed ? "Confirmado" : "Sin confirmar",
                        fields,
                      });
                    };
                    return (
                      <div key={g.id} className="overflow-hidden" style={{ borderRadius: 2 }}>
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={openGuestDetail}
                          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") openGuestDetail(); }}
                          className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left transition-colors cursor-pointer"
                          style={{
                            background: confirmed ? "rgba(122,168,116,0.16)" : "#FAF8F3",
                            border: `1px solid ${confirmed ? "rgba(96,148,90,0.4)" : "rgba(196,168,130,0.18)"}`,
                          }}
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            {confirmed && <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: "#5A9450" }} />}
                            <div className="min-w-0">
                              <p className="text-sm truncate" style={{ fontFamily: SANS, color: confirmed ? "#3E6B38" : BROWN }}>{g.displayName}</p>
                              <p className="text-[10px]" style={{ fontFamily: SANS, color: confirmed ? "#5A9450" : TAN }}>
                                {confirmed
                                  ? `Confirmado — ${rsvp!.attendeeCount ?? "?"} de ${g.passes} pases`
                                  : `${g.passes} ${g.passes === 1 ? "pase" : "pases"} · sin confirmar`}
                              </p>
                            </div>
                          </div>
                          <button
                            onClick={(e) => { e.stopPropagation(); copyGuestLink(g.slug); }}
                            className="flex-shrink-0 px-3 py-1.5 text-[10px] tracking-widest uppercase transition-all"
                            style={{
                              fontFamily: SANS,
                              background: copiedSlug === g.slug ? "rgba(196,168,130,0.25)" : `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})`,
                              color: copiedSlug === g.slug ? BROWN : CREAM,
                              borderRadius: 2,
                            }}
                          >
                            {copiedSlug === g.slug ? "¡Copiado!" : "Copiar"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Stats — clic en cada tarjeta abre el detalle con exportar CSV */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-3">
          {[
            { label: "Invitados totales",  value: stats.total,       Icon: Users, onClick: openGuestsListModal, sub: `${FINAL_GUESTS} invitados + Ingrid y Douglas` },
            { label: "Confirmados Ingrid", value: confirmedIngrid,   Icon: Check, onClick: () => openConfirmedListModal("ingrid") },
            { label: "Confirmados Douglas",value: confirmedDouglas,  Icon: Check, onClick: () => openConfirmedListModal("douglas") },
            { label: "Inasistencias",      value: stats.declined,    Icon: X, onClick: openDeclinedListModal },
            { label: "Cupos hospedaje",    value: lodgingRemaining ?? "—", Icon: Home, onClick: openLodgingListModal },
          ].map(({ label, value, Icon, onClick, sub }: { label: string; value: number | string; Icon: typeof Users; onClick: () => void; sub?: string }) => (
            <button
              key={label}
              onClick={onClick}
              className="text-left p-4 transition-transform active:scale-[0.97]"
              style={{ background: CREAM, border: `1px solid rgba(196,168,130,0.22)`, borderRadius: 2 }}
            >
              <Icon style={{ width: 15, height: 15, color: GOLD, marginBottom: 8 }} />
              <div className="text-3xl mb-0.5" style={{ fontFamily: SERIF, color: BROWN }}>{value}</div>
              <div className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: TAN }}>{label}</div>
              {sub && <div className="text-[10px] mt-1 leading-snug" style={{ fontFamily: SANS, color: GOLD_DARK }}>{sub}</div>}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-8">
          {[
            { label: "Notas amor",  value: stats.notes,     Icon: Heart, onClick: undefined },
            { label: "Videos",      value: stats.videos,    Icon: Video, onClick: undefined },
            { label: "Hospedajes reservados", value: lodgingUsed, Icon: Home, onClick: openLodgingListModal },
          ].map(({ label, value, Icon, onClick }) => (
            <button
              key={label}
              onClick={onClick}
              disabled={!onClick}
              className="text-left p-4 transition-transform active:scale-[0.97] disabled:cursor-default"
              style={{ background: CREAM, border: `1px solid rgba(196,168,130,0.22)`, borderRadius: 2 }}
            >
              <Icon style={{ width: 15, height: 15, color: GOLD, marginBottom: 8 }} />
              <div className="text-3xl mb-0.5" style={{ fontFamily: SERIF, color: BROWN }}>{value}</div>
              <div className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: TAN }}>{label}</div>
            </button>
          ))}
        </div>

        {/* Contabilidad real de la boda (del Excel "Nuestra Boda soñada") */}
        <WeddingFinances />

        {/* Costos e Ingresos — editable, con cálculo automático en vivo */}
        <div className="mb-8 p-5" style={{ background: CREAM, border: `1px solid rgba(196,168,130,0.25)`, borderRadius: 4 }}>
          <p className="text-[10px] tracking-widest uppercase mb-4 flex items-center gap-1.5" style={{ fontFamily: SANS, color: GOLD }}>
            <DollarSign style={{ width: 12, height: 12 }} /> Costos e ingresos del matrimonio
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
            <div>
              <label className="text-[10px] tracking-widest uppercase mb-1 block" style={{ fontFamily: SANS, color: TAN }}>Precio base por persona</label>
              <input
                type="number" min="0"
                className="w-full px-3 py-2 text-sm outline-none"
                style={{ fontFamily: SANS, color: BROWN, background: "#FAF8F3", border: `1px solid rgba(196,168,130,0.3)`, borderRadius: 2 }}
                value={configDraft.pricePerPerson}
                onChange={(e) => setConfigDraft((d) => ({ ...d, pricePerPerson: e.target.value }))}
              />
            </div>
            <div>
              <label className="text-[10px] tracking-widest uppercase mb-1 block" style={{ fontFamily: SANS, color: TAN }}>Costo hospedaje / noche</label>
              <input
                type="number" min="0"
                className="w-full px-3 py-2 text-sm outline-none"
                style={{ fontFamily: SANS, color: BROWN, background: "#FAF8F3", border: `1px solid rgba(196,168,130,0.3)`, borderRadius: 2 }}
                value={configDraft.lodgingPricePerNight}
                onChange={(e) => setConfigDraft((d) => ({ ...d, lodgingPricePerNight: e.target.value }))}
              />
            </div>
            <div>
              <label className="text-[10px] tracking-widest uppercase mb-1 block" style={{ fontFamily: SANS, color: TAN }}>Cupos totales de hospedaje</label>
              <input
                type="number" min="0"
                className="w-full px-3 py-2 text-sm outline-none"
                style={{ fontFamily: SANS, color: BROWN, background: "#FAF8F3", border: `1px solid rgba(196,168,130,0.3)`, borderRadius: 2 }}
                value={configDraft.lodgingTotalSlots}
                onChange={(e) => setConfigDraft((d) => ({ ...d, lodgingTotalSlots: e.target.value }))}
              />
            </div>
          </div>
          <button
            onClick={saveConfig}
            disabled={savingConfig}
            className="px-4 py-2 text-[10px] tracking-widest uppercase transition-all disabled:opacity-50 mb-5"
            style={{ fontFamily: SANS, background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})`, color: CREAM, borderRadius: 2 }}
          >
            {configSaved ? "¡Guardado!" : savingConfig ? "Guardando…" : "Guardar cambios"}
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4" style={{ borderTop: `1px solid rgba(196,168,130,0.2)` }}>
            <div>
              <p className="text-[10px] tracking-widest uppercase mb-1" style={{ fontFamily: SANS, color: GOLD }}>
                Banquete (externos + 7 fijos) × precio
              </p>
              <p className="text-lg" style={{ fontFamily: SERIF, color: BROWN }}>{formatCOP(budgetFromGuests)}</p>
              <p className="text-[10px]" style={{ fontFamily: SANS, color: TAN }}>
                {confirmedExternalTotal} externos + {FIXED_GUEST_COUNT} fijos = {totalBanquetePersonas} personas
              </p>
            </div>
            <div>
              <p className="text-[10px] tracking-widest uppercase mb-1" style={{ fontFamily: SANS, color: GOLD }}>
                Hospedajes reservados
              </p>
              <p className="text-lg" style={{ fontFamily: SERIF, color: BROWN }}>{formatCOP(budgetFromLodging)}</p>
              <p className="text-[10px]" style={{ fontFamily: SANS, color: TAN }}>{lodgingUsed} {lodgingUsed === 1 ? "cupo" : "cupos"}</p>
            </div>
            <div>
              <p className="text-[10px] tracking-widest uppercase mb-1" style={{ fontFamily: SANS, color: GOLD }}>
                Total acumulado
              </p>
              <p className="text-2xl" style={{ fontFamily: SERIF, color: "#3E6B38" }}>{formatCOP(budgetTotal)}</p>
            </div>
          </div>
        </div>

        {/* Search + Filter */}
        <div className="flex flex-col sm:flex-row gap-3 mb-5">
          <div className="relative flex-1">
            <Search style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", width: 14, height: 14, color: GOLD }} />
            <input type="text" placeholder="Buscar invitado…"
              className="w-full pl-9 pr-4 py-3 text-sm outline-none"
              style={{ fontFamily: SANS, color: BROWN, background: CREAM, border: `1px solid rgba(196,168,130,0.3)`, borderRadius: 2 }}
              value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="flex gap-2">
            {(["all", "yes", "no"] as const).map((f) => (
              <button key={f} onClick={() => setFilter(f)}
                className="px-4 py-2 text-[10px] tracking-widest uppercase transition-all"
                style={{
                  fontFamily: SANS,
                  background: filter === f ? `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})` : "transparent",
                  color: filter === f ? CREAM : TAN,
                  border: filter === f ? "none" : `1px solid rgba(196,168,130,0.35)`,
                  borderRadius: 2,
                }}>
                {f === "all" ? "Todos" : f === "yes" ? "Asisten" : "No asisten"}
              </button>
            ))}
          </div>
        </div>

        {/* RSVP Table */}
        {visible.length === 0 ? (
          <div className="text-center py-16" style={{ fontFamily: SERIF, color: TAN, fontStyle: "italic" }}>
            No hay confirmaciones aún
          </div>
        ) : (
          <div className="overflow-x-auto mb-10" style={{ border: `1px solid rgba(196,168,130,0.2)`, borderRadius: 2 }}>
            <table className="w-full text-sm">
              <thead>
                <tr style={{ background: CREAM, borderBottom: `1px solid rgba(196,168,130,0.2)` }}>
                  {["Nombre", "Estado", "Pases", "Teléfono", "Alimentación", "Canción", "Mensaje", "Video"].map((h) => (
                    <th key={h} className="px-4 py-3 text-left text-[10px] tracking-widest uppercase"
                      style={{ fontFamily: SANS, color: GOLD }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((e, i) => (
                  <tr
                    key={e.id}
                    onClick={() => setDetail({
                      title: e.name,
                      subtitle: e.attending ? "Asiste" : "No asiste",
                      fields: [
                        { label: "Teléfono", value: e.phone || "—" },
                        { label: "Asistentes", value: e.attendeeCount != null ? String(e.attendeeCount) : "—" },
                        { label: "Alimentación", value: e.dietary || "—" },
                        { label: "Canción", value: e.songRequest || "—" },
                        { label: "Hospedaje", value: e.wantsLodging ? "Sí, reservó cupo" : "No" },
                        { label: "Mensaje", value: e.loveNote || "—" },
                        { label: "Video de RSVP", value: e.videoUrl || "—" },
                        { label: "Fecha", value: new Date(e.timestamp).toLocaleString("es-CO") },
                      ],
                      mediaUrl: e.videoUrl,
                      mediaType: e.videoUrl ? "video" : null,
                      onDelete: () => deleteRow("rsvps", e.id),
                    })}
                    style={{ borderBottom: `1px solid rgba(196,168,130,0.1)`, background: i % 2 === 0 ? "#FAF8F3" : CREAM, cursor: "pointer" }}
                  >
                    <td className="px-4 py-3" style={{ fontFamily: SANS, color: BROWN }}>{e.name}</td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-1 rounded-full text-[10px] tracking-wide uppercase"
                        style={{
                          background: e.attending ? "rgba(196,168,130,0.18)" : "rgba(180,130,110,0.15)",
                          color: e.attending ? "#8A6A3A" : "#9C5A3A",
                          fontFamily: SANS,
                        }}>
                        {e.attending ? "Asiste" : "No asiste"}
                      </span>
                    </td>
                    <td className="px-4 py-3" style={{ fontFamily: SANS, color: TAN }}>{e.attendeeCount ?? "—"}</td>
                    <td className="px-4 py-3" style={{ fontFamily: SANS, color: TAN }}>{e.phone || "—"}</td>
                    <td className="px-4 py-3" style={{ fontFamily: SANS, color: TAN }}>{e.dietary || "—"}</td>
                    <td className="px-4 py-3 max-w-[140px]" style={{ fontFamily: SANS, color: TAN }}>
                      <span className="block truncate">{e.songRequest || "—"}</span>
                    </td>
                    <td className="px-4 py-3 max-w-xs" style={{ fontFamily: SANS, color: TAN }}>
                      <span className="block truncate">{e.loveNote || "—"}</span>
                    </td>
                    <td className="px-4 py-3">
                      {e.videoUrl ? (
                        <span className="flex items-center gap-1 text-[10px] tracking-widest uppercase"
                          style={{ fontFamily: SANS, color: GOLD }}>
                          <Video style={{ width: 12, height: 12 }} /> Ver
                        </span>
                      ) : (
                        <span style={{ fontFamily: SANS, color: TAN }}>—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Fotos y videos de invitados */}
        {guestMediaItems.length > 0 && (
          <div className="mb-10">
            <h3 className="text-lg mb-4" style={{ fontFamily: SERIF, color: BROWN }}>Fotos y videos de invitados ({guestMediaItems.length})</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {guestMediaItems.map((m) => (
                <div
                  key={m.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setDetail({
                    title: m.name,
                    subtitle: `${m.folder} · ${m.type === "video" ? "Video" : "Foto"}`,
                    fields: [
                      { label: "Subido por", value: m.name },
                      { label: "Carpeta", value: m.folder },
                      { label: "Likes", value: String(m.likes) },
                      { label: "Fecha", value: new Date(m.timestamp).toLocaleString("es-CO") },
                    ],
                    mediaUrl: m.url,
                    mediaType: m.type,
                    onDelete: () => deleteRow("guest_media", m.id, m.url),
                  })}
                  className="relative rounded-lg overflow-hidden cursor-pointer transition-transform active:scale-[0.97]"
                  style={{ aspectRatio: "4/5" }}
                >
                  {m.type === "photo"
                    ? <img
                        src={m.url} alt="" className="w-full h-full object-cover"
                        onError={() => { setGuestMediaItems((prev) => prev.filter((x) => x.id !== m.id)); healBrokenMediaRow(m.id); }}
                      />
                    : <video
                        src={m.url} className="w-full h-full object-cover" muted playsInline
                        onError={() => { setGuestMediaItems((prev) => prev.filter((x) => x.id !== m.id)); healBrokenMediaRow(m.id); }}
                      />}
                  {m.type === "video" && (
                    <div className="absolute inset-0 flex items-center justify-center" style={{ background: "rgba(0,0,0,0.15)" }}>
                      <div className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: "rgba(0,0,0,0.45)" }}>
                        <Video style={{ width: 15, height: 15, color: CREAM }} />
                      </div>
                    </div>
                  )}
                  <div className="absolute bottom-0 inset-x-0 px-2 py-1.5" style={{ background: "linear-gradient(to top, rgba(0,0,0,0.6), transparent)" }}>
                    <span className="text-[9px] tracking-widest uppercase truncate block" style={{ fontFamily: SANS, color: CREAM }}>{m.name}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Love Notes */}
        {notes.length > 0 && (
          <div>
            <h3 className="text-lg mb-4" style={{ fontFamily: SERIF, color: BROWN }}>Notas de amor recibidas</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {notes.map((n) => (
                <div
                  key={n.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setDetail({
                    title: n.name,
                    subtitle: "Nota de amor",
                    fields: [
                      { label: "Nota", value: n.note },
                      { label: "Fecha", value: new Date(n.timestamp).toLocaleString("es-CO") },
                    ],
                    onDelete: () => deleteRow("love_notes", n.id),
                  })}
                  className="p-4 cursor-pointer transition-transform active:scale-[0.98]"
                  style={{
                    background: CREAM, border: `1px solid rgba(196,168,130,0.22)`, borderRadius: 2,
                  }}>
                  <p className="text-sm mb-2" style={{ fontFamily: SERIF, color: BROWN, fontStyle: "italic" }}>"{n.note}"</p>
                  <p className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: GOLD }}>— {n.name}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Video Greetings */}
        {videoGreetings.length > 0 && (
          <div className="mt-8">
            <h3 className="text-lg mb-4" style={{ fontFamily: SERIF, color: BROWN }}>Videos de invitados</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {videoGreetings.map((v) => (
                <div key={v.id} className="p-3" style={{
                  background: CREAM, border: `1px solid rgba(196,168,130,0.22)`, borderRadius: 2,
                }}>
                  <video src={v.videoUrl} controls playsInline className="w-full rounded mb-2" style={{ aspectRatio: "9/16", objectFit: "cover" }} />
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] tracking-widest uppercase" style={{ fontFamily: SANS, color: GOLD }}>— {v.name}</p>
                    <button
                      onClick={() => setDetail({
                        title: v.name,
                        subtitle: "Video de invitado",
                        fields: [{ label: "Nombre", value: v.name }],
                        mediaUrl: v.videoUrl,
                        mediaType: "video",
                        onDelete: () => deleteRow("video_greetings", v.id, v.videoUrl),
                      })}
                      className="text-[10px] tracking-widest uppercase flex-shrink-0"
                      style={{ fontFamily: SANS, color: TAN }}
                    >
                      Ver más
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {detail && (
        <AdminDetailModal
          title={detail.title}
          subtitle={detail.subtitle}
          fields={detail.fields}
          mediaUrl={detail.mediaUrl}
          mediaType={detail.mediaType}
          onDelete={detail.onDelete}
          onClose={() => setDetail(null)}
        />
      )}

      {listModal && (
        <StatListModal
          title={listModal.title}
          columns={listModal.columns}
          rows={listModal.rows}
          onClose={() => setListModal(null)}
        />
      )}
    </div>
  );
}

// ─── Music Player ─────────────────────────────────────────────────────────────

function MusicPlayer({ muted, volume, onToggleMute, onVolumeChange }: {
  muted: boolean; volume: number;
  onToggleMute: () => void; onVolumeChange: (delta: number) => void;
}) {
  const pct = Math.round(volume * 100);

  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5, duration: 0.8 }}
      className="fixed z-40 flex items-center gap-0.5 pl-1 pr-3 py-1"
      style={{
        bottom: "calc(1.25rem + env(safe-area-inset-bottom))",
        right: "calc(1.25rem + env(safe-area-inset-right))",
        background: "rgba(250,246,238,0.92)",
        border: `1px solid rgba(196,168,130,0.35)`,
        borderRadius: 999,
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
        boxShadow: "0 6px 24px rgba(60,45,20,0.16)",
      }}
    >
      <button
        onClick={() => onVolumeChange(-0.1)}
        aria-label="Bajar volumen"
        className="w-8 h-8 rounded-full flex items-center justify-center transition-opacity hover:opacity-60"
        style={{ color: GOLD_DARK }}
      >
        <Minus style={{ width: 14, height: 14 }} />
      </button>

      <motion.button
        whileTap={{ scale: 0.91 }}
        onClick={onToggleMute}
        aria-label={muted ? "Activar sonido" : "Silenciar"}
        className="w-11 h-11 rounded-full flex items-center justify-center mx-0.5"
        style={{ background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})`, boxShadow: `0 4px 16px rgba(196,168,130,0.5)` }}
      >
        {muted
          ? <VolumeX style={{ width: 17, height: 17, color: CREAM }} />
          : <Volume2 style={{ width: 17, height: 17, color: CREAM }} />}
      </motion.button>

      <button
        onClick={() => onVolumeChange(0.1)}
        aria-label="Subir volumen"
        className="w-8 h-8 rounded-full flex items-center justify-center transition-opacity hover:opacity-60"
        style={{ color: GOLD_DARK }}
      >
        <Plus style={{ width: 14, height: 14 }} />
      </button>

      <span className="text-[9px] tabular-nums" style={{ fontFamily: SANS, color: "#8A7654", minWidth: 20, textAlign: "center" }}>
        {muted ? "—" : `${pct}%`}
      </span>
    </motion.div>
  );
}

// ─── Footer ───────────────────────────────────────────────────────────────────

function Footer({ onAdminClick }: { onAdminClick: () => void }) {
  return (
    <footer className="py-20 px-6 text-center" style={{ background: "linear-gradient(170deg, #2d1f10 0%, #1a1208 100%)" }}>
      <div className="mb-5">
        <CoupleSeal size={40} />
      </div>
      <p className="text-4xl mb-2" style={{ fontFamily: SCRIPT, color: "#EDE4D0" }}>
        Ingrid & Douglas
      </p>
      <p className="text-[10px] tracking-[0.45em] uppercase mb-8" style={{ fontFamily: SANS, color: "#8A7A64" }}>
        5 · XII · 2026 · Playa Francés · Tolú, Sucre, Colombia
      </p>
      <Ornament />
      <p className="text-xs mt-6" style={{ fontFamily: SANS, color: "#6A5A48", fontWeight: 300 }}>
        A Dios sea la gloria. Con amor, los esperamos.
      </p>

      {/* Entrada al panel de admin: discreta pero fácil de encontrar y tocar */}
      <button
        onClick={onAdminClick}
        className="mt-12 mx-auto inline-flex items-center gap-1.5 px-4 py-2 text-[10px] tracking-[0.35em] uppercase transition-colors duration-300 hover:text-[#C4A882]"
        style={{ fontFamily: SANS, color: "#8A7A64", border: "1px solid rgba(138,122,100,0.35)", borderRadius: 999 }}
        aria-label="Acceder al panel de administración"
      >
        <Lock style={{ width: 11, height: 11 }} />
        Acceder
      </button>
    </footer>
  );
}

// ─── Global Styles ────────────────────────────────────────────────────────────

const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Great+Vibes&family=Playfair+Display:ital@0;1&family=Raleway:wght@300;400;500;600&display=swap');

  @keyframes wfloat {
    0%, 100% { transform: translateY(0) scale(1); opacity: 0.2; }
    50%       { transform: translateY(-20px) scale(1.35); opacity: 0.6; }
  }
  @keyframes wcrack {
    0%   { opacity: 0; }
    35%  { opacity: 1; }
    100% { opacity: 0.7; }
  }

  html { 
    scroll-behavior: smooth;
    scroll-padding-top: 80px;
  }
  
  body {
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
  }
  
  ::-webkit-scrollbar {
    width: 8px;
  }

  .gallery-scroller::-webkit-scrollbar {
    display: none;
  }

  ::-webkit-scrollbar-track {
    background: rgba(196,168,130,0.08);
  }
  
  ::-webkit-scrollbar-thumb {
    background: rgba(196,168,130,0.4);
    border-radius: 4px;
  }
  
  ::-webkit-scrollbar-thumb:hover {
    background: rgba(196,168,130,0.6);
  }
  
  ::selection { 
    background: rgba(196,168,130,0.22);
    color: #3A302A;
  }
  
  * { 
    -webkit-tap-highlight-color: transparent;
    box-sizing: border-box;
  }
  
  input, textarea, select {
    font-family: inherit;
  }
  
  img {
    max-width: 100%;
    height: auto;
    display: block;
  }
  
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
  }
`;


// ─── App ──────────────────────────────────────────────────────────────────────

// ─── Botón "+" flotante para subir fotos/videos ──────────────────────────────
// Siempre visible (abajo a la izquierda; la música está a la derecha). Fotos:
// se suben directo al álbum compartido, varias a la vez, sin formularios.
// Videos: van a la carpeta de Google Drive (sin límite de 50MB de Supabase).
const VIDEOS_DRIVE_URL = "https://drive.google.com/drive/folders/1Ta0AZLwDVL2FrKrW6bEfqMsrH210KG8y?usp=sharing";
const QUICK_UPLOAD_FOLDER = "Otros";

function QuickUploadFab({ guest, guestName }: { guest: GuestRecord | null; guestName: string }) {
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [feedback, setFeedback] = useState<"success" | "error" | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useBodyScrollLock(notesOpen);

  const uploadPhotos = async (files: File[]) => {
    if (!supabase || files.length === 0) return;
    const tooBig = files.filter((f) => f.size > MAX_UPLOAD_BYTES);
    const ok = files.filter((f) => f.size <= MAX_UPLOAD_BYTES);
    setWarning(tooBig.length ? tooBig.map(oversizeMessage).join("\n") : null);
    if (ok.length === 0) return;
    setOpen(false);
    setProgress({ done: 0, total: ok.length });
    let failed = false;
    for (const [i, file] of ok.entries()) {
      try {
        const path = `${QUICK_UPLOAD_FOLDER}/${crypto.randomUUID()}-${file.name}`;
        const { error: upErr } = await supabase.storage.from(GUEST_MEDIA_BUCKET).upload(path, file);
        if (upErr) throw upErr;
        const { data: urlData } = supabase.storage.from(GUEST_MEDIA_BUCKET).getPublicUrl(path);
        const { data: inserted, error: insErr } = await supabase.from("guest_media").insert({
          name: guest?.displayName || guestName.trim() || "Invitado",
          folder: QUICK_UPLOAD_FOLDER,
          url: urlData.publicUrl,
          type: "photo",
          likes: 0,
          guest_id: guest?.id ?? null,
        }).select().single();
        if (insErr) throw insErr;
        if (inserted) rememberMine(MY_MEDIA_KEY, inserted.id);
      } catch (err) {
        console.error(err);
        failed = true;
      }
      setProgress({ done: i + 1, total: ok.length });
    }
    setProgress(null);
    broadcastGuestMediaChanged();
    setFeedback(failed ? "error" : "success");
  };

  return (
    <>
      <input
        ref={inputRef} type="file" accept="image/*" multiple className="hidden"
        onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ""; uploadPhotos(fs); }}
      />

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70]" style={{ background: "rgba(20,14,6,0.35)" }}
            onClick={() => setOpen(false)}
          />
        )}
      </AnimatePresence>

      <div className="fixed z-[71] flex flex-col items-start gap-2"
        style={{ bottom: "calc(1.25rem + env(safe-area-inset-bottom))", left: "calc(1.25rem + env(safe-area-inset-left))" }}>
        <AnimatePresence>
          {open && supabaseReady && (
            <motion.button key="fotos"
              initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}
              onClick={() => { hapticTap(); inputRef.current?.click(); }}
              className="flex items-center gap-2.5 pl-3 pr-4 py-2.5 rounded-full"
              style={{ background: CREAM, boxShadow: "0 6px 20px rgba(0,0,0,0.18)" }}>
              <Images style={{ width: 17, height: 17, color: GOLD }} />
              <span className="text-left">
                <span className="block text-sm" style={{ fontFamily: SANS, color: BROWN, fontWeight: 600 }}>Subir fotos</span>
                <span className="block text-[10px]" style={{ fontFamily: SANS, color: TAN }}>Puedes elegir varias a la vez</span>
              </span>
            </motion.button>
          )}
          {open && (
            <motion.a key="videos"
              href={VIDEOS_DRIVE_URL} target="_blank" rel="noopener noreferrer"
              initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}
              transition={{ delay: 0.04 }}
              onClick={() => { hapticTap(); setOpen(false); }}
              className="flex items-center gap-2.5 pl-3 pr-4 py-2.5 rounded-full"
              style={{ background: CREAM, boxShadow: "0 6px 20px rgba(0,0,0,0.18)" }}>
              <Video style={{ width: 17, height: 17, color: GOLD }} />
              <span className="text-left">
                <span className="block text-sm" style={{ fontFamily: SANS, color: BROWN, fontWeight: 600 }}>Subir videos</span>
                <span className="block text-[10px]" style={{ fontFamily: SANS, color: TAN }}>Se abre Google Drive → “Nuevo” → “Subir archivo”</span>
              </span>
            </motion.a>
          )}
          {open && supabaseReady && (
            <motion.button key="mensaje"
              initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}
              transition={{ delay: 0.08 }}
              onClick={() => { hapticTap(); setOpen(false); setNotesOpen(true); }}
              className="flex items-center gap-2.5 pl-3 pr-4 py-2.5 rounded-full"
              style={{ background: CREAM, boxShadow: "0 6px 20px rgba(0,0,0,0.18)" }}>
              <PenLine style={{ width: 17, height: 17, color: GOLD }} />
              <span className="text-left">
                <span className="block text-sm" style={{ fontFamily: SANS, color: BROWN, fontWeight: 600 }}>Déjanos un mensaje</span>
                <span className="block text-[10px]" style={{ fontFamily: SANS, color: TAN }}>Unas palabras de tu corazón para nosotros</span>
              </span>
            </motion.button>
          )}
        </AnimatePresence>

        {!open && !progress && (
          <button onClick={() => { hapticTap(); setOpen(true); }}
            className="flex items-center gap-2 pl-1 pr-3.5 py-1 rounded-full whitespace-nowrap"
            style={{
              background: "rgba(250,246,238,0.96)", border: `1px solid rgba(196,168,130,0.55)`,
              boxShadow: "0 4px 14px rgba(60,45,20,0.18)", backdropFilter: "blur(6px)",
            }}>
            <span className="w-6 h-6 rounded-full flex items-center justify-center"
              style={{ background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})` }}>
              <Camera style={{ width: 13, height: 13, color: CREAM }} strokeWidth={1.8} />
            </span>
            <span className="text-[10px] uppercase" style={{ fontFamily: SANS, color: BROWN, fontWeight: 600, letterSpacing: "0.14em" }}>
              Fotos, videos <span style={{ fontFamily: SERIF, fontStyle: "italic", textTransform: "none", letterSpacing: 0, color: GOLD_DARK, fontWeight: 400, fontSize: 12 }}>&amp;</span> mensajes
            </span>
          </button>
        )}
        <div className="relative">
        {!open && !progress && [0, 1.1].map((delay) => (
          <motion.span key={delay} className="absolute left-0 top-0 w-14 h-14 rounded-full pointer-events-none"
            style={{ border: `2px solid ${GOLD}` }}
            animate={{ scale: [1, 1.6], opacity: [0.6, 0] }}
            transition={{ duration: 2.2, repeat: Infinity, ease: "easeOut", delay }} />
        ))}
        <motion.button
          onClick={() => { hapticTap(); setWarning(null); if (!progress) setOpen((v) => !v); }}
          whileTap={{ scale: 0.92 }}
          aria-label={open ? "Cerrar" : "Subir fotos o videos"}
          className="w-14 h-14 rounded-full flex items-center justify-center"
          style={{ background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})`, boxShadow: "0 8px 24px rgba(168,136,106,0.5)" }}
        >
          {progress ? (
            <span className="text-[11px] tabular-nums" style={{ fontFamily: SANS, color: CREAM, fontWeight: 600 }}>{progress.done}/{progress.total}</span>
          ) : (
            <motion.span animate={{ rotate: open ? 45 : 0 }} className="flex">
              <Plus style={{ width: 26, height: 26, color: CREAM }} />
            </motion.span>
          )}
        </motion.button>
        </div>

        {progress && (
          <p className="text-[11px] px-3 py-1 rounded-full" style={{ fontFamily: SANS, background: CREAM, color: BROWN, boxShadow: "0 4px 14px rgba(0,0,0,0.15)" }}>
            Subiendo {progress.done + 1 > progress.total ? progress.total : progress.done + 1} de {progress.total}…
          </p>
        )}
        {warning && !progress && (
          <p className="text-[11px] px-3 py-2 max-w-[260px] whitespace-pre-line" style={{ fontFamily: SANS, background: CREAM, color: "#C47050", borderRadius: 8, boxShadow: "0 4px 14px rgba(0,0,0,0.15)" }}
            onClick={() => setWarning(null)}>
            {warning}
          </p>
        )}
      </div>

      {feedback && <UploadFeedbackPopup kind={feedback} onClose={() => setFeedback(null)} />}

      {/* Mensajes: el mismo muro de "Nota de Amor" de la invitación, en su propia ventana */}
      <AnimatePresence>
        {notesOpen && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] flex items-center justify-center p-4"
            style={{ background: "rgba(20,14,6,0.82)" }}
            onClick={() => setNotesOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 16 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-lg"
              style={{ background: "#FFFBF2", boxShadow: "0 30px 80px rgba(0,0,0,0.4)" }}
            >
              <button onClick={() => setNotesOpen(false)} aria-label="Cerrar"
                className="absolute top-4 right-4 z-10 w-9 h-9 rounded-full flex items-center justify-center"
                style={{ background: "rgba(58,48,42,0.08)" }}>
                <X style={{ width: 17, height: 17, color: BROWN }} />
              </button>
              <div className="pt-10 pb-12 px-6 sm:px-10 text-center">
                <div className="w-12 h-12 rounded-full flex items-center justify-center mx-auto mb-4"
                  style={{ background: `linear-gradient(135deg, ${GOLD}, ${GOLD_DARK})` }}>
                  <PenLine style={{ width: 20, height: 20, color: CREAM }} />
                </div>
                <h3 className="text-3xl mb-2" style={{ fontFamily: SERIF, color: BROWN, fontWeight: 400 }}>Déjanos tu mensaje</h3>
                <LoveNotesContent guest={guest} formFirst />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

export default function App() {
  const [opened, setOpened]     = useState(false);
  const [admin, setAdmin]       = useState(false);
  const [rsvpResult, setRsvpResult] = useState<RsvpResult | null>(null);
  const [guestName, setGuestName] = useState<string>("");
  const [guest, setGuest] = useState<GuestRecord | null>(null);
  const [declined, setDeclined] = useState(false);

  const handleRsvpSuccess = (result: RsvpResult) => {
    setRsvpResult(result);
    if (!result.attending) setDeclined(true);
  };
  // Solo mostramos el loader de personalización si el link trae ?g=... — un
  // link plano (o ?to=Nombre) entra directo, sin espera de red de por medio.
  const [guestLoading, setGuestLoading] = useState<boolean>(
    () => new URLSearchParams(window.location.search).get("g") !== null
  );
  const music = useBackgroundMusic();

  // Personaliza la invitación desde un link como tusitio.com/?g=natalia-sneider
  // (grupo real con pases, tomado de Supabase) o, si no hay grupo, el legado
  // tusitio.com/?to=Maria (solo un nombre en texto, sin pases).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // Normalizamos el slug (espacios y mayúsculas) para que un link nunca
    // falle por una diferencia invisible entre la URL y lo guardado en Supabase.
    const groupSlug = params.get("g")?.trim().toLowerCase() || null;
    const toParam = params.get("to");

    if (toParam) setGuestName(decodeURIComponent(toParam));

    if (!groupSlug) return;

    if (!supabaseReady || !supabase) {
      // Sin backend configurado — no hay nada que esperar, seguimos con la
      // invitación genérica en vez de dejar al invitado colgado.
      setGuestLoading(false);
      return;
    }

    // Resiliencia: si Supabase no responde en 4s (red lenta/caída), no dejamos
    // al invitado mirando un loader para siempre — pasamos a la invitación
    // genérica de todas formas.
    const safetyTimeout = window.setTimeout(() => setGuestLoading(false), 4000);

    supabase
      .from("invitados")
      .select("*")
      .ilike("slug", groupSlug) // sin comodines: comparación exacta pero insensible a mayúsculas
      .single()
      .then(({ data, error }) => {
        if (error || !data) {
          // Slug inexistente o error de red: cae con elegancia a la invitación
          // general, sin romper nada.
          console.error(error);
          return;
        }
        setGuest({
          id: data.id,
          slug: data.slug,
          displayName: data.nombre,
          side: data.grupo,
          passes: data.pases,
        });
        setGuestName(data.nombre);

        // Si este invitado ya había avisado antes que no asistirá (desde
        // cualquier dispositivo), no le mostramos la invitación completa de
        // nuevo — directo a la pantalla de agradecimiento.
        supabase
          .from("rsvps")
          .select("id")
          .eq("guest_id", data.id)
          .eq("attending", false)
          .limit(1)
          .then(({ data: declinedRows }) => {
            if (declinedRows && declinedRows.length > 0) setDeclined(true);
          });
      })
      .finally(() => {
        window.clearTimeout(safetyTimeout);
        setGuestLoading(false);
      });
  }, []);

  if (guestLoading) return <PreparingInvitationScreen />;
  if (declined) return <DeclinedScreen name={rsvpResult?.name || guestName || guest?.displayName || "de todas formas"} />;

  return (
    <>
      <style>{CSS}</style>

      {/* Single persistent audio element — survives the envelope unmounting so playback never stops */}
      <audio ref={music.audioRef} src={AUDIO_FILE} loop preload="auto" />

      <AnimatePresence>
        {!opened && (
          <motion.div exit={{ opacity: 0 }} transition={{ duration: 0.9 }}>
            <EnvelopeScreen onOpen={() => setOpened(true)} startMusic={music.start} guestName={guestName} />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {opened && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1.4 }}>
            <HeroSection />
            <DetailsSection />
            <VerseBanner />
            <CountdownSection />
            <VideoSection />
            <MoreDetailsHub rsvpResult={rsvpResult} onRsvpSuccess={handleRsvpSuccess} guestName={guestName} guest={guest} />
            <NosotrosSection guest={guest} />
            <MapSection />
            <Footer onAdminClick={() => setAdmin(true)} />
            <MusicPlayer
              muted={music.muted}
              volume={music.volume}
              onToggleMute={music.toggleMute}
              onVolumeChange={music.adjustVolume}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Botón "+" flotante: por encima de TODA la invitación, incluidas las ventanas de cada sección */}
      {opened && !admin && <QuickUploadFab guest={guest} guestName={guestName} />}

      <AnimatePresence>
        {admin && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <AdminDashboard onClose={() => setAdmin(false)} />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
