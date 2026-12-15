/**
 * Dev-only fake backend so the UI can be previewed in a plain browser
 * (`npm run dev` without Tauri), e.g. to check layouts at different sizes.
 * Loaded from `main.ts` only in dev builds when the Tauri IPC is absent; add
 * `?mobile` to the URL to preview the phone/tablet UI. Nothing is persisted.
 */
import { mockIPC } from "@tauri-apps/api/mocks";
import type { NoteSummaryDto } from "../lib/ipc/types";

const GUIDE = `# Guía Visual y Ejemplos de Notium

Esta nota sirve como **catálogo visual** de las funciones de *Live Preview*.

Etiquetas de prueba: #guia #markdown #notium

## Listas y tareas

- Elemento con \`código\` y un [[Proyecto Alfa]]
- [x] Tarea completada
- [ ] Tarea pendiente

> La simplicidad es la máxima sofisticación.

> [!tip] Consejo
> Los callouts usan el color de su tipo.

| Columna | Valor |
| --- | --- |
| Ancho | 700px |

| Mes | Ventas | Gastos | Neto |
| --- | --- | --- | --- |
| Enero | 1.200 | 800 | =B2-C2 |
| Febrero | 1.500,50 | 900 | =B3-C3 |
| Marzo | 980 | 1.100 | =B4-C4 |
| Total | =SUM(B2:B4) | =SUMA(C2:C4) | =SUM(D2:D4) |
| Media | =PROMEDIO(B2:B4) | =MAX(C2:C4) | =D5/0 |

\`\`\`python
print("hello world")
\`\`\`
`;

const titles = [
  "Guía Visual y Ejemplos de Notium",
  "Proyecto Alfa",
  "Reunión semanal con un título bastante largo para probar el recorte",
  "Ideas",
];
const notes: NoteSummaryDto[] = titles.map((title, i) => ({
  note_id: `n${i}`,
  title,
  format: "markdown",
  path: i === 1 ? `Proyectos/${title}.md` : `${title}.md`,
  updated_at: null,
  tags: i === 0 ? ["guia", "markdown", "notium"] : [],
}));
// Tasks with dates around today, to preview the Tasks view and the date chips.
const day = (offset: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const ALFA = `# Proyecto Alfa

- [ ] Enviar presupuesto al cliente 📅 ${day(-1)}
- [ ] Revisar contrato 📅 ${day(0)} 17:00 ⏰ ${day(0)} 16:00
- [ ] Preparar demo 📅 ${day(3)}
- [ ] Informe semanal 🔁 every week 📅 ${day(-2)} 10:00 ⏰ ${day(-3)} 20:00
- [ ] Ir al barbero 🔁 every 4 weeks when done 📅 ${day(-5)}
- [x] Reunión de arranque con el cliente para repasar el alcance completo del proyecto y los plazos
`;
const IDEAS = `# Ideas

- [ ] Probar el modo oscuro en el móvil
- [ ] Escribir artículo sobre notas locales ⏰ ${day(1)} 09:00

| Concepto | Cálculo | Importe |
| --- | --- | --- |
| Dinerarios | Sueldo bruto | 38.000 € |
| Especie: plan de pensiones | Aportación de la empresa | 3.800 € |
| Especie: Vivienda | 10% (por valor catastral no revisado) x 40.000 € | =40000*10% |

| Mes | Ene | Feb | Mar | Abr | May | Jun | Jul | Ago | Sep | Oct | Nov | Dic | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ingresos | 1.200,00 | 1.350,50 | 980,00 | 1.100,00 | 1.420,00 | 1.300,00 | 1.250,00 | 900,00 | 1.500,00 | 1.380,00 | 1.290,00 | 1.600,00 | =SUM(B2:M2) |
| Gastos | 800 | 900 | 1.100 | 950 | 870 | 920 | 1.000 | 1.050 | 980 | 940 | 990 | 1.200 | =SUM(B3:M3) |

| Cliente | Estado | Importe | Vence |
| --- | --- | ---: | --- |
| Acme | pagado | 1.250,00 € | 01/12/2026 |
| Globex | pendiente | 830,50 € | 20/12/2026 |
| Initech | pendiente | 2.100,00 € | 15/01/2027 |
| Total | =CONTAR.SI(B:B;"pendiente") | =SUMA() | =SI(D4<HOY();"vencida";D4-HOY()&" días") |

^facturas

| Resumen | Valor |
| --- | --- |
| Pendiente de cobro | =SUMAR.SI(facturas!B:B;"pendiente";facturas!C:C) |
| Con IVA | =B2*(1+21%) |

Pendiente con IVA en LaTeX: $\\text{facturas!C5}\\cdot 1{,}21=$
`;
const contents = new Map(
  notes.map((n) => [
    n.note_id,
    n.note_id === "n0"
      ? GUIDE
      : n.note_id === "n1"
        ? ALFA
        : n.note_id === "n3"
          ? IDEAS
          : `# ${n.title}\n`,
  ]),
);

const syncStatus = {
  enabled: false,
  server_url: "",
  device_id: "dev",
  vault_id: "default",
  state: "offline",
  last_synced_at: null,
  pending_ops: 0,
  last_error: null,
};

/**
 * A made-up vault for previewing the graph view: the demo notes plus topic clusters and a few
 * orphans. `?graph=2000` instead builds a random vault of that size, to check performance.
 */
function mockGraph() {
  const big = Number(new URLSearchParams(location.search).get("graph"));
  const nodes = notes.map((n) => ({ id: n.note_id, title: n.title, path: n.path }));
  const edges: [string, string][] = [
    ["n0", "n1"],
    ["n3", "n1"],
    ["n3", "n0"],
  ];
  const add = (id: string, title: string) => (nodes.push({ id, title, path: `${title}.md` }), id);
  if (big > 0) {
    for (let i = 0; i < big; i++) {
      add(`r${i}`, `Nota ${i + 1}`);
      if (i > 0 && Math.random() < 0.85) edges.push([`r${i}`, `r${Math.floor(Math.random() * i)}`]);
      if (i > 5 && Math.random() < 0.3) edges.push([`r${i}`, `r${Math.floor(Math.random() * 6)}`]);
    }
    return { nodes, edges };
  }
  const topics: Record<string, string[]> = {
    Contabilidad: ["Asientos", "Balance", "IVA trimestral", "Amortizaciones", "Nóminas"],
    Recetas: ["Pad thai", "Curry verde", "Arroz frito", "Salsa de cacahuete"],
    Viajes: ["Lisboa", "Oporto", "Lista de equipaje", "Presupuesto viaje"],
    Lecturas: ["Hábitos atómicos", "El arte de pensar", "Notas de lectura"],
    "Proyecto Alfa": ["Reunión 3 dic", "Presupuesto", "Contrato", "Demo"],
  };
  for (const [hub, leaves] of Object.entries(topics)) {
    const h = nodes.find((n) => n.title === hub)?.id ?? add(`h-${hub}`, hub);
    leaves.forEach((leaf, i) => {
      const id = add(`l-${hub}-${i}`, leaf);
      edges.push([id, h]);
      if (i > 0 && i % 2 === 0) edges.push([id, `l-${hub}-${i - 1}`]);
    });
  }
  edges.push(["h-Contabilidad", "n1"], ["l-Viajes-3", "l-Contabilidad-1"], ["n3", "h-Lecturas"]);
  edges.push(["h-Recetas", "n3"], ["l-Lecturas-2", "n0"]);
  ["Borrador sin título", "Lista de la compra", "Idea suelta"].forEach((t, i) => add(`o${i}`, t));
  return { nodes, edges };
}

/** Writing profile of the proofreader, kept in memory (no merge: one device). */
const writingProfile: Record<
  string,
  Record<string, { at: { ms: number; dev: string }; del?: boolean; to?: string }>
> = {
  words: {},
  muted: {},
  shortcuts: { q: { at: { ms: 1, dev: "mock" }, to: "que" } },
};

export function installMockBackend(): void {
  mockIPC(
    (cmd, payload) => {
      const args = (payload ?? {}) as Record<string, unknown>;
      switch (cmd) {
        case "vault_init":
          return {
            root: "/mock",
            name: "Demo",
            notes: notes.length,
            attachments: 0,
            folders: 1,
            opened: true,
            // `?firstrun` previews the welcome flow.
            is_first_run: location.search.includes("firstrun"),
          };
        case "vault_rename_current":
          return {
            root: `/mock/${String(args.name ?? "Demo")}`,
            name: String(args.name ?? "Demo"),
            notes: notes.length,
            attachments: 0,
            folders: 1,
            opened: true,
          };
        case "vault_get_settings":
          return { source_mode: false, theme: "dark", font_size: 15, image_quality: "1080p" };
        case "vault_list_folders":
          return [{ path: "Proyectos" }];
        case "vault_list_profiles":
          return [{ name: "Demo", path: "/mock", active: true }];
        case "note_list":
          return notes;
        case "note_read": {
          const note = notes.find((n) => n.note_id === args.noteId) ?? notes[0];
          return { note, content: contents.get(note.note_id) ?? "", rev: 1 };
        }
        case "note_save": {
          const note = notes.find((n) => n.note_id === args.noteId) ?? notes[0];
          contents.set(note.note_id, String(args.content ?? ""));
          return { rev: Number(args.baseRev ?? 1) + 1, note };
        }
        case "note_set_kind": {
          const note = notes.find((n) => n.note_id === args.noteId) ?? notes[0];
          note.kind = String(args.kind);
          return { rev: Number(args.baseRev ?? 1) + 1, note };
        }
        case "note_get_backlinks":
          return args.noteId === "n1"
            ? [
                {
                  source_id: "n0",
                  source_title: titles[0],
                  link_text: "Proyecto Alfa",
                  kind: "wiki",
                  snippet: "Elemento con código y un [[Proyecto Alfa]]",
                },
              ]
            : [];
        case "graph_get":
          return mockGraph();
        case "proofread_profile_get":
          return structuredClone(writingProfile);
        case "proofread_profile_change": {
          const changes = (args.changes ?? []) as {
            list: string;
            key: string;
            to?: string;
            present: boolean;
          }[];
          for (const c of changes) {
            const key = c.list === "words" ? c.key.trim().toLowerCase() : c.key.trim();
            writingProfile[c.list][key] = {
              at: { ms: Date.now(), dev: "mock" },
              ...(c.present ? { to: c.to ?? "" } : { del: true }),
            };
          }
          return structuredClone(writingProfile);
        }
        case "vault_pick_folder":
          return "C:\\Users\\Usuario\\OneDrive\\Notas";
        case "vault_cloud_provider":
          return String(args.path ?? "").includes("OneDrive") ? "OneDrive" : null;
        case "get_sync_status":
        case "sync_now":
        case "pause_sync":
        case "resume_sync":
          return syncStatus;
        default:
          // List-style commands get an empty list; everything else resolves to null.
          return /_list|search|backlinks|outlinks|mentions|suggest|references/.test(cmd)
            ? []
            : null;
      }
    },
    { shouldMockEvents: true },
  );
}
