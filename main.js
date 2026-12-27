// Historia Clínica — adaptación privada de HealthDeck (fjordor-dev), licencia MIT. Ver LICENSE.
const { Plugin, PluginSettingTab, ItemView, Modal, Setting, Notice, TFolder, TFile, normalizePath, setIcon, Platform, parseYaml, MarkdownRenderer, Component, requestUrl } = require("obsidian");

const VIEW_TYPE_HISTORIA_CLINICA = "historia-clinica-view";

const DEFAULT_SETTINGS = {
  conditionTracksCollapsed: false,
  baseFolder: "Health",
  attachmentsFolder: "Health/Attachments",
  defaultCondition: "general",
  conditionTracks: ["Crohn's Disease", "Pancreatitis", "General"],
  summaryDefaultDays: 90,
  mirrorToDailyNote: false,
  dailyNotesFolder: "Daily Notes",
  dailyNoteHeading: "## Health Log"
};

const BIOMARKER_PRESETS = [
  { id: "", label: "Biomarcador personalizado...", unit: "", min: "", max: "", cond: "" },
  { id: "F-Calprotectin", label: "Calprotectina fecal (inflamación por EII)", unit: "mg/kg", min: 0, max: 50, cond: "crohns" },
  { id: "CRP", label: "PCR (inflamación sistémica)", unit: "mg/L", min: 0, max: 5, cond: "general" },
  { id: "P-Amylase", label: "Amilasa plasmática (páncreas)", unit: "ukat/L", min: 0.15, max: 1.1, cond: "pancreatitis" },
  { id: "P-Lipase", label: "Lipasa plasmática (páncreas)", unit: "ukat/L", min: 0.2, max: 1.0, cond: "pancreatitis" },
  { id: "F-Elastase-1", label: "Elastasa fecal 1 (páncreas exocrino)", unit: "ug/g", min: 200, max: 500, cond: "pancreatitis" },
  { id: "Hb", label: "Hb / Hemoglobina", unit: "g/L", min: 134, max: 170, cond: "general" },
  { id: "Ferritin", label: "Ferritina (reservas de hierro)", unit: "ug/L", min: 30, max: 400, cond: "crohns" },
  { id: "Vitamin B12", label: "Vitamina B12", unit: "pmol/L", min: 150, max: 650, cond: "crohns" },
  { id: "Albumin", label: "Albúmina", unit: "g/L", min: 36, max: 48, cond: "crohns" },
  { id: "ALAT", label: "ALAT (hígado)", unit: "ukat/L", min: 0.15, max: 1.1, cond: "general" },
  { id: "Bilirubin", label: "Bilirrubina (vías biliares / hígado)", unit: "umol/L", min: 5, max: 25, cond: "pancreatitis" },
  { id: "HbA1c", label: "HbA1c (páncreas endocrino)", unit: "mmol/mol", min: 27, max: 42, cond: "pancreatitis" },
  { id: "Drug Trough", label: "Nivel valle del fármaco biológico", unit: "mg/L", min: 5, max: 15, cond: "crohns" }
];

function slugifyTrack(str) {
  return String(str || "")
    .trim()
    .toLowerCase()
    .replace(/['\u2019]/g, "")
    .replace(/[^a-z0-9\u00e5\u00e4\u00f6_-]+/g, "_")
    .replace(/^_+|_+$/g, "") || "general";
}

function getConfiguredTracks(settings) {
  const raw = Array.isArray(settings && settings.conditionTracks) && settings.conditionTracks.length > 0
    ? settings.conditionTracks
    : ["Crohn's Disease", "Pancreatitis", "General"];
  const list = [];
  const seen = new Set();
  for (const label of raw) {
    const clean = String(label || "").trim();
    if (!clean) continue;
    const id = clean.toLowerCase() === "crohn's disease" ? "crohns" : slugifyTrack(clean);
    if (seen.has(id)) continue;
    seen.add(id);
    list.push({ id, label: clean });
  }
  if (!seen.has("general")) list.push({ id: "general", label: "General" });
  return list;
}

function normalizeConditionList(cond, settings = null) {
  const out = [];
  const addId = (rawVal) => {
    const clean = String(rawVal || "").trim();
    if (!clean) return;
    const low = clean.toLowerCase();
    if (low === "both") {
      if (!out.includes("crohns")) out.push("crohns");
      if (!out.includes("pancreatitis")) out.push("pancreatitis");
      return;
    }
    if (settings) {
      const match = getConfiguredTracks(settings).find(
        (t) => t.id === low || t.label.toLowerCase() === low
      );
      if (match) {
        if (!out.includes(match.id)) out.push(match.id);
        return;
      }
    }
    const id = low === "crohn's disease" ? "crohns" : slugifyTrack(clean);
    if (!out.includes(id)) out.push(id);
  };

  if (Array.isArray(cond)) {
    for (const item of cond) addId(item);
  } else if (typeof cond === "string" && cond.trim()) {
    if (cond.includes(",") && !cond.startsWith("[[")) {
      for (const part of cond.split(",")) addId(part);
    } else {
      addId(cond);
    }
  }
  if (out.length === 0 && !Array.isArray(cond)) out.push("general");
  return out;
}

// Traducciones de presentación; los valores persistidos permanecen intactos.
function displayLabel(value, labels) {
  const key = String(value ?? "");
  return Object.prototype.hasOwnProperty.call(labels, key) ? labels[key] : key;
}

function displayTrackLabel(value) {
  return displayLabel(value, {"Crohn's Disease": "Enfermedad de Crohn", "Migraine": "Migraña"});
}

function displayDoseLabel(value) {
  return displayLabel(value, {Morning: "Mañana", Lunch: "Almuerzo", Evening: "Noche", Bedtime: "Antes de dormir", Dose: "Dosis"});
}

function displayRecordType(value) {
  return displayLabel(value, {medication: "Medicación", lab: "Laboratorio", visit: "Consulta", flare: "Crisis"});
}

function displayVisitCategory(value) {
  return displayLabel(value, {visit: "Consulta", epicrisis: "Epicrisis", referral: "Derivación", exam: "Estudio"});
}

function displayStatus(value) {
  return displayLabel(value, {active: "Activa", paused: "En pausa", stopped: "Suspendida", completed: "Completada", sent: "Enviada", booked: "Con turno", cancelled: "Cancelada", pending: "Pendiente"});
}

function formatConditionLabel(cond, settings = null) {
  const ids = normalizeConditionList(cond, settings);
  const tracks = settings ? getConfiguredTracks(settings) : [];
  return ids.map((id) => {
    const found = tracks.find((t) => t.id === id);
    if (found) return displayTrackLabel(found.label);
    if (id === "crohns") return "Enfermedad de Crohn";
    if (id === "pancreatitis") return "Pancreatitis";
    if (id === "general") return "General";
    return id;
  }).join(", ");
}

function renderTrackMultiPicker(parent, settings, initialList, onChange) {
  const wrap = parent.createDiv({ cls: "hd-pills" });
  const selected = new Set(normalizeConditionList(initialList, settings));
  const tracks = getConfiguredTracks(settings);

  const redraw = () => {
    wrap.empty();
    for (const t of tracks) {
      const active = selected.has(t.id);
      const pill = wrap.createEl("button", {
        type: "button",
        text: (active ? "\u2713 " : "") + displayTrackLabel(t.label),
        cls: `hd-pill ${active ? "is-active" : ""}`,
        attr: { "aria-pressed": String(active) }
      });
      pill.addEventListener("click", async () => {
        if (selected.has(t.id)) {
          selected.delete(t.id);
        } else {
          selected.add(t.id);
        }
        redraw();
        await onChange(Array.from(selected));
      });
    }
  };

  redraw();
  return wrap;
}

function formatScheduleSummary(schedule) {
  if (!Array.isArray(schedule) || schedule.length === 0) return "";
  return schedule.map((s) => `${s.dose || ""} ${displayDoseLabel(s.label || "")}`.trim()).filter(Boolean).join(", ");
}

function nowHHMM() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function escapeRegExp(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildDoseCheckRegex(dateISO, slot) {
  const label = escapeRegExp((slot.label || "Dose").trim());
  const dosePart = slot.dose ? `\\s*\\(${escapeRegExp(String(slot.dose).trim())}\\)` : "(?:\\s*\\([^)]*\\))?";
  return new RegExp(`^-\\s*\\[([xX])\\]\\s*${escapeRegExp(dateISO)}(?:\\s+(\\d{2}:\\d{2}))?\\s*\\|\\s*${label}${dosePart}\\s*$`, "m");
}

function renderScheduleEditor(container, scheduleList, defaultDose, onChange) {
  const wrap = container.createDiv({ cls: "hd-sched-editor" });
  const presetsRow = wrap.createDiv({ cls: "hd-pills", attr: { style: "margin-bottom: 8px;" } });
  const slotsWrap = wrap.createDiv({ cls: "hd-sched-slots" });

  const redraw = () => {
    slotsWrap.empty();
    scheduleList.forEach((slot, idx) => {
      const row = slotsWrap.createDiv({ cls: "hd-sched-slot-row" });
      const lblInp = row.createEl("input", {
        cls: "hd-input",
        attr: { type: "text", placeholder: "Mañana", value: slot.label || "" }
      });
      lblInp.value = slot.label || "";
      lblInp.addEventListener("change", async () => {
        scheduleList[idx].label = lblInp.value.trim();
        await onChange(scheduleList);
      });

      const timeInp = row.createEl("input", {
        cls: "hd-input hd-sched-time",
        attr: { type: "text", placeholder: "08:00", value: slot.time || "" }
      });
      timeInp.value = slot.time || "";
      timeInp.addEventListener("change", async () => {
        scheduleList[idx].time = timeInp.value.trim();
        await onChange(scheduleList);
      });

      const doseInp = row.createEl("input", {
        cls: "hd-input",
        attr: { type: "text", placeholder: "25 mg", value: slot.dose || "" }
      });
      doseInp.value = slot.dose || "";
      doseInp.addEventListener("change", async () => {
        scheduleList[idx].dose = doseInp.value.trim();
        await onChange(scheduleList);
      });

      const delBtn = row.createEl("button", {
        type: "button",
        text: "\u00d7",
        cls: "hd-btn-icon",
        attr: { title: "Quitar horario" }
      });
      delBtn.addEventListener("click", async () => {
        scheduleList.splice(idx, 1);
        redraw();
        await onChange(scheduleList);
      });
    });
  };

  for (const [lbl, tm] of [["Morning", "08:00"], ["Lunch", "12:00"], ["Evening", "20:00"], ["Bedtime", "22:00"]]) {
    const b = presetsRow.createEl("button", {
      type: "button",
      text: `+ ${displayDoseLabel(lbl)}`,
      cls: "hd-pill"
    });
    b.addEventListener("click", async () => {
      scheduleList.push({ label: lbl, time: tm, dose: defaultDose || "" });
      redraw();
      await onChange(scheduleList);
    });
  }

  redraw();
  return wrap;
}

function addDaysISO(baseISO, days) {
  const clean = String(baseISO || "").trim() || todayISO();
  const parts = clean.split("-").map(Number);
  const dt = parts.length === 3
    ? new Date(parts[0], parts[1] - 1, parts[2])
    : new Date();
  dt.setDate(dt.getDate() + Number(days || 0));
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function inferFrequencyDays(freqStr) {
  const f = String(freqStr || "").toLowerCase().trim();
  if (!f) return null;
  if (/\b(biweekly|every\s*2\s*weeks?|varannan)\b/.test(f)) return 14;
  if (/\b(weekly|every\s*week|1x\/week|once\s*a\s*week|varje\s*vecka)\b/.test(f)) return 7;
  if (/\b(monthly|every\s*month|varje\s*m\u00e5nad)\b/.test(f)) return 30;
  const weekMatch = f.match(/(?:every|var)\s*(\d+)(?::e|:a)?\s*(?:weeks?|veck\w*)/);
  if (weekMatch) return Number(weekMatch[1]) * 7;
  const dayMatch = f.match(/(?:every|var)\s*(\d+)(?::e|:a)?\s*(?:days?|dag\w*)/);
  if (dayMatch) return Number(dayMatch[1]);
  const monthMatch = f.match(/(?:every|var)\s*(\d+)(?::e|:a)?\s*(?:months?|m\u00e5nad\w*)/);
  if (monthMatch) return Number(monthMatch[1]) * 30;
  return null;
}

function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function daysAgoISO(days) {
  if (!days || days <= 0) return "";
  const d = new Date();
  d.setDate(d.getDate() - Number(days));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function sanitizeFilename(name) {
  return String(name || "Record")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim() || "Record";
}

function computeHBI(data) {
  const wb = Number(data.wellbeing ?? 0);
  const pain = Number(data.pain_score ?? 0);
  const stools = Number(data.stools_per_day ?? 0);
  const mass = Number(data.abdominal_mass ?? 0);
  const comp = Number(data.complications ?? 0);
  if ([wb, pain, stools].every((n) => isNaN(n))) return null;
  return (isNaN(wb) ? 0 : wb) + (isNaN(pain) ? 0 : pain) + (isNaN(stools) ? 0 : stools) + (isNaN(mass) ? 0 : mass) + (isNaN(comp) ? 0 : comp);
}

function evaluateHBIStatus(hbi) {
  if (hbi === null || isNaN(hbi)) return { label: "Registrado", cls: "hd-badge-neutral" };
  if (hbi < 5) return { label: `HBI ${hbi} (Remisión)`, cls: "hd-badge-ok" };
  if (hbi <= 7) return { label: `HBI ${hbi} (Leve)`, cls: "hd-badge-warn" };
  if (hbi <= 16) return { label: `HBI ${hbi} (Moderado)`, cls: "hd-badge-high" };
  return { label: `HBI ${hbi} (Grave)`, cls: "hd-badge-high" };
}

function extractAttachments(fm) {
  const out = [];
  if (Array.isArray(fm.attachments)) {
    for (const a of fm.attachments) {
      if (a) out.push(String(a).trim());
    }
  } else if (typeof fm.attachments === "string" && fm.attachments.trim()) {
    out.push(fm.attachments.trim());
  }
  if (fm.attachment) {
    const single = String(fm.attachment).trim();
    if (single && !out.includes(single)) out.unshift(single);
  }
  return out;
}

function buildNoteMarkdown(fmObj, bodyText = "") {
  const lines = ["---"];
  for (const [k, v] of Object.entries(fmObj)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) {
      if (["cie10", "cie10_descripcion", "cie10_estado", "cie10_fuente"].includes(k)) {
        if (!v.length) lines.push(k + ": []");
        else { lines.push(k + ":"); for (const item of v) lines.push("  - " + JSON.stringify(String(item))); }
        continue;
      }
      if (v.length === 0) continue;
      lines.push(`${k}:`);
      for (const item of v) {
        lines.push(`  - "${String(item).replace(/"/g, '\\"')}"`);
      }
    } else if (typeof v === "string" && (v.includes(":") || v.includes("#") || v.startsWith("[["))) {
      lines.push(`${k}: "${v.replace(/"/g, '\\"')}"`);
    } else {
      lines.push(`${k}: ${v}`);
    }
  }
  lines.push("---", "");
  const cleanBody = String(bodyText || "").trim();
  if (cleanBody) {
    lines.push(cleanBody, "");
  }
  return lines.join("\n");
}

// CIE-10: índice local de propiedades YAML; no consulta servicios externos.
function cie10TextList(value) {
  if (Array.isArray(value)) return value.map((entry) => entry == null ? "" : String(entry).trim());
  return value == null || value === "" ? [] : [String(value).trim()];
}

function cie10At(value, index) {
  if (Array.isArray(value)) return cie10TextList(value)[index] || "";
  return cie10TextList(value)[0] || "";
}

function cie10Normalize(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function cie10Entries(fm) {
  if (!fm) return [];
  return cie10TextList(fm.cie10).map((code, i) => ({
    code: code.toUpperCase(),
    label: cie10At(fm.cie10_descripcion, i),
    status: cie10At(fm.cie10_estado, i),
    source: cie10At(fm.cie10_fuente, i)
  })).filter((entry) => entry.code && cie10Normalize(entry.status) !== "no aplicable");
}

function cie10Match(entry, query) {
  const q = cie10Normalize(query);
  if (!q) return true;
  const haystack = cie10Normalize(entry.code + " " + entry.label);
  const compactCode = cie10Normalize(entry.code).replace(/[^a-z0-9]/g, "");
  return q.split(/\s+/).every((token) => {
    if (haystack.includes(token)) return true;
    const compact = token.replace(/[^a-z0-9]/g, "");
    return !!compact && /\d/.test(compact) && compactCode.includes(compact);
  });
}

// Catálogo de referencia local, independiente de las notas clínicas.
const CIE10_ALIASES = {
  R51: ["dolor de cabeza", "dolores de cabeza"],
  I10: ["hipertensión arterial", "presión alta", "tensión alta"],
  E11: ["diabetes tipo 2", "diabetes mellitus tipo 2", "diabetes mellitus no insulinodependiente"],
  G43: ["jaqueca", "migraña"],
  R42: ["mareos", "mareo"]
};

function cie10CompactCode(value) {
  return cie10Normalize(value).replace(/[^a-z0-9]/g, "");
}

function cie10IndexCatalog(data) {
  if (!data || data.schema !== 1 || !Array.isArray(data.entries) || !data.entries.length) {
    throw new Error("Formato de catálogo CIE-10 inválido");
  }
  return data.entries.map(([code, label]) => {
    if (!/^[A-Z]\d{2}(?:\.[0-9A-Z])?$/.test(code) || typeof label !== "string" || !label.trim()) {
      throw new Error("Entrada CIE-10 inválida");
    }
    const aliases = (CIE10_ALIASES[code] || []).map(cie10Normalize);
    const title = cie10Normalize(label);
    return { code, label, aliases, title, compact: cie10CompactCode(code), search: [title, ...aliases].join(" ") };
  });
}

function cie10SearchCatalog(index, query) {
  const q = cie10Normalize(query).replace(/\s+/g, " ");
  if (!q) return [];
  const compact = cie10CompactCode(q);
  const looksLikeCode = /^[a-z]\d{0,2}(?:[.\s]?[0-9a-z])?$/.test(q) && /\d/.test(q);
  const tokens = q.split(" ").filter(Boolean);
  const matches = [];
  for (const entry of index) {
    let rank = -1;
    if (looksLikeCode && entry.compact === compact) rank = 0;
    else if (entry.title === q || entry.aliases.includes(q)) rank = 1;
    else if (looksLikeCode && entry.compact.startsWith(compact)) rank = 2;
    else if (entry.title.startsWith(q) || entry.aliases.some(a => a.startsWith(q))) rank = 3;
    else if (entry.search.includes(q)) rank = 4;
    else if (tokens.every(t => entry.search.includes(t))) rank = 5;
    if (rank >= 0) matches.push({ entry, rank });
  }
  return matches.sort((a,b) => a.rank - b.rank || a.entry.code.localeCompare(b.entry.code)).map(m => m.entry);
}

const CIE10_WHO_URL = "https://icd.who.int/browse10/2019/en/";
const CIE10_DOWNLOAD_URL = "https://icdcdn.who.int/icd10/index.html";
const CIE10_ZIP_URL = "https://icdcdn.who.int/icd10/claml/icd102019en.xml.zip";
async function cie10ExtractZIP(buffer) {
  const view=new DataView(buffer), bytes=new Uint8Array(buffer);
  const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
  if(bytes.length<22||bytes.length>50*1024*1024)throw new Error("ZIP inválido o demasiado grande.");
  let e=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){if(u32(i)===0x06054b50&&i+22+u16(i+20)===bytes.length){e=i;break;}}
  if(e<0||u16(e+4)!==0||u16(e+6)!==0)throw new Error("ZIP no compatible.");
  let pos=u32(e+16);const count=u16(e+10),candidates=[];
  for(let i=0;i<count;i++){
    if(pos+46>bytes.length||u32(pos)!==0x02014b50)throw new Error("Directorio ZIP inválido.");
    const n=u16(pos+28),extra=u16(pos+30),comment=u16(pos+32),next=pos+46+n+extra+comment;
    if(next>bytes.length)throw new Error("Entrada ZIP truncada.");
    const name=new TextDecoder().decode(bytes.slice(pos+46,pos+46+n));
    if(/\.xml$/i.test(name)&&!name.startsWith("__MACOSX/"))candidates.push({name,flags:u16(pos+8),method:u16(pos+10),compressed:u32(pos+20),size:u32(pos+24),offset:u32(pos+42)});
    pos=next;
  }
  if(candidates.length!==1)throw new Error("El ZIP debe contener un único XML. Extraelo manualmente.");
  const c=candidates[0],o=c.offset;
  if(c.flags&1||c.size>100*1024*1024||o+30>bytes.length||u32(o)!==0x04034b50)throw new Error("Entrada ZIP no compatible.");
  const start=o+30+u16(o+26)+u16(o+28);
  if(start+c.compressed>bytes.length)throw new Error("XML truncado.");
  const compressed=bytes.slice(start,start+c.compressed);
  let output;
  if(c.method===0)output=compressed;
  else if(c.method===8&&typeof DecompressionStream!=="undefined"){
    const reader=new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const chunks=[];let total=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>c.size||total>100*1024*1024)throw new Error("Tamaño XML inesperado.");chunks.push(value);}}
    finally{await reader.cancel().catch(()=>{});}
    output=new Uint8Array(total);let at=0;for(const chunk of chunks){output.set(chunk,at);at+=chunk.length;}
  }else throw new Error("Este dispositivo no admite la descompresión. Importá el XML extraído.");
  if(output.length!==c.size)throw new Error("Tamaño XML incorrecto.");
  return new TextDecoder("utf-8",{fatal:true}).decode(output);
}
async function cie10InstallOfficial(plugin,raw){
  const index=cie10ParseOfficial(raw),path=cie10OfficialPath(plugin),adapter=plugin.app.vault.adapter;
  const json=JSON.stringify({schema:1,system:"http://id.who.int/icd/release/10/2019",edition:"2019",language:"en",source:CIE10_ZIP_URL,kind:"local-search-index",entries:index.map(e=>[e.code,e.label])});
  if(await adapter.exists(path)){if(await adapter.read(path)!==json)throw new Error("Ya existe un catálogo JSON diferente. No se sobrescribió.");}
  else await adapter.write(path,json);
  if(await adapter.read(path)!==json)throw new Error("No se pudo verificar el JSON.");
  plugin.cie10CatalogPromise=null;return index.length;
}
async function cie10InstallJSON(plugin,raw){
  const data=JSON.parse(raw);
  const index=cie10ValidateJSON(data),path=cie10OfficialPath(plugin),adapter=plugin.app.vault.adapter;
  if(await adapter.exists(path)){if(await adapter.read(path)!==raw)throw new Error("Ya existe otro catálogo OMS. No se sobrescribió.");}
  else await adapter.write(path,raw);
  if(await adapter.read(path)!==raw)throw new Error("No se pudo verificar el archivo.");
  plugin.cie10CatalogPromise=null;return index.length;
}
function cie10OfficialPath(plugin) {
  const dir=plugin.manifest.dir || (plugin.app.vault.configDir+"/plugins/"+plugin.manifest.id);
  return normalizePath(dir+"/cie10-oms-2019.json");
}
function cie10ParseOfficial(raw) {
  const doc=new DOMParser().parseFromString(raw,"application/xml");
  if(doc.querySelector("parsererror") || doc.documentElement.localName!=="ClaML")throw new Error("Archivo ClaML inválido.");
  const title=doc.querySelector("Title");
  const version=title?.getAttribute("version")||"";
  if(!/\b2019\b/.test(version))throw new Error("Se requiere un ClaML cuya versión indique 2019.");
  const entries=[],seen=new Set();
  for(const c of doc.getElementsByTagName("Class")){
    const code=c.getAttribute("code")||"";
    if(!/^[A-Z]\d{2}(?:\.[0-9A-Z])?$/.test(code))continue;
    const rubric=Array.from(c.children).find(x=>x.localName==="Rubric"&&x.getAttribute("kind")==="preferred");
    const label=rubric&&Array.from(rubric.children).find(x=>x.localName==="Label");
    const text=label?.textContent?.trim();
    if(!text||seen.has(code))continue;
    seen.add(code);entries.push([code,text]);
  }
  if(entries.length<10000)throw new Error("El catálogo parece incompleto.");
  return cie10IndexCatalog({schema:1,entries});
}
function cie10ValidateJSON(data){
  if(data.system!=="http://id.who.int/icd/release/10/2019"||data.edition!=="2019"||!["en","es"].includes(data.language)||typeof data.source!=="string"||!data.source.trim())throw new Error("Identidad o procedencia del catálogo inválida.");
  const index=cie10IndexCatalog(data);
  if(index.length<10000||new Set(index.map(e=>e.code)).size!==index.length)throw new Error("Catálogo incompleto o con códigos duplicados.");
  for(const e of index)e.catalogSource="CIE-10 OMS 2019; idioma "+data.language+"; procedencia declarada "+data.source;
  return index;
}
async function cie10LoadCatalog(plugin) {
  if(!plugin.cie10CatalogPromise){
    const pending=plugin.app.vault.adapter.read(cie10OfficialPath(plugin)).then(raw=>cie10ValidateJSON(JSON.parse(raw)));
    plugin.cie10CatalogPromise=pending;
    pending.catch(()=>{if(plugin.cie10CatalogPromise===pending)plugin.cie10CatalogPromise=null;});
  }
  return plugin.cie10CatalogPromise;
}
function cie10OfficialLinks(parent){
  const row=parent.createDiv({cls:"hd-cie10-help"});
  row.createEl("a",{text:"Consultar OMS 2019",href:CIE10_WHO_URL,attr:{target:"_blank",rel:"noopener noreferrer"}});
  row.createSpan({text:" · "});
  row.createEl("a",{text:"Descargar catálogo oficial",href:CIE10_DOWNLOAD_URL,attr:{target:"_blank",rel:"noopener noreferrer"}});
}

const CIE10_FIELDS = ["cie10", "cie10_descripcion", "cie10_estado", "cie10_fuente"];

function cie10Snapshot(fm) {
  return JSON.stringify(CIE10_FIELDS.map(k => fm[k] === undefined ? null : fm[k]));
}

function cie10EditableRows(fm) {
  const lists = CIE10_FIELDS.map(k => {
    const v = fm[k];
    if (v == null || v === "") return [];
    if (Array.isArray(v) && v.every(x => typeof x === "string")) return v.slice();
    if (typeof v === "string") return [v];
    throw new Error("Propiedad CIE-10 no textual: " + k);
  });
  const n = lists[0].length;
  if (lists.some(a => a.length && a.length !== n) || lists[0].some(x => !x.trim())) {
    throw new Error("Las listas CIE-10 no están alineadas. Revisá el YAML original.");
  }
  return lists[0].map((c,i) => ({code:c, label:lists[1][i] || "", status:lists[2][i] || "", source:lists[3][i] || ""}));
}

function cie10FieldsForRows(rows) {
  return Object.fromEntries(CIE10_FIELDS.map((key,i) =>
    [key, rows.map(r => String(r[["code","label","status","source"][i]] || ""))]));
}

function renderCie10Summary(parent, fm, compact = false) {
  const rows = cie10Entries(fm);
  if (compact && !rows.length) return;
  const box = parent.createDiv({cls: compact ? "hd-cie10-inline" : "hd-cie10-assigned"});
  if (!rows.length) {
    box.createDiv({text:"Sin clasificación CIE-10", cls:"hd-cie10-help"});
    return;
  }
  for (const entry of rows) {
    const line = box.createDiv({cls:"hd-cie10-code-row"});
    line.createSpan({text:entry.code, cls:"hd-cie10-code"});
    line.createSpan({text:entry.label || "Descripción no registrada", cls:"hd-cie10-label"});
    line.createSpan({text:(entry.status || "Sin verificar"), cls:"hd-cie10-provenance"});
  }
}

function renderCie10Field(parent, app, plugin, fm, onSave) {
  const group = parent.createDiv({cls:"hd-field-group hd-cie10-field"});
  group.createEl("label", {text:"Clasificación CIE-10", cls:"hd-label"});
  const summary = group.createDiv();
  const redraw = () => {summary.empty(); renderCie10Summary(summary,fm);};
  redraw();
  const button = group.createEl("button",{text:"Buscar / editar códigos CIE-10",cls:"hd-btn-secondary",attr:{type:"button"}});
  button.addEventListener("click", () => {
    const expected=cie10Snapshot(fm);
    new Cie10AssignmentModal(app,plugin,fm,async rows => {
      await onSave(rows,expected);
      Object.assign(fm,cie10FieldsForRows(rows));
      redraw();
    }).open();
  });
}

class Cie10AssignmentModal extends Modal {
  constructor(app, plugin, fm, onSave) {
    super(app);
    this.plugin=plugin;
    this.onSave=onSave;
    this.original=fm;
    this.rows=[];
    this.invalid="";
    try {this.rows=cie10EditableRows(fm);} catch(e){this.invalid=e.message;}
    this.editIndex=-1;
    this.closed=false;
  }
  onOpen() {
    this.closed=false;
    const root=this.contentEl;
    root.empty();
    root.addClass("hd-cie10-assignment");
    root.createEl("h2",{text:"Clasificación CIE-10"});
    if(this.invalid){
      root.createDiv({text:this.invalid+" No se modificó la nota.",cls:"hd-empty"});
      return;
    }
    root.createDiv({text:"Elegí códigos correspondientes a lo documentado. Los nuevos se marcan como propuestos. El catálogo es de referencia y no confirma diagnósticos.",cls:"hd-cie10-help"});
    this.list=root.createDiv({cls:"hd-cie10-results"});
    const controls=root.createDiv({cls:"hd-actions hd-cie10-picker-controls"});
    this.input=controls.createEl("textarea",{cls:"hd-cie10-picker-input",attr:{rows:"1",wrap:"off",dir:"ltr",placeholder:"Código o descripción…","aria-label":"Buscar CIE-10",autocomplete:"off",autocapitalize:"off",spellcheck:"false",enterkeyhint:"search"}});
    const search=controls.createEl("button",{text:"Buscar",cls:"hd-btn-primary",attr:{type:"button"}});
    this.mode=root.createDiv({cls:"hd-cie10-help"});
    this.results=root.createDiv({cls:"hd-cie10-results"});
    let composing=false;
    this.input.addEventListener("compositionstart",()=>{composing=true;});
    this.input.addEventListener("compositionend",()=>{composing=false;});
    this.input.addEventListener("keydown",e=>{
      e.stopPropagation();
      if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&!composing&&e.keyCode!==229){e.preventDefault();void this.search();}
    });
    this.input.addEventListener("input",e=>e.stopPropagation());
    search.addEventListener("click",()=>{if(!composing)void this.search();});
    const footer=root.createDiv({cls:"hd-modal-footer"});
    const cancel=footer.createEl("button",{text:"Cancelar",cls:"hd-btn-secondary",attr:{type:"button"}});
    cancel.addEventListener("click",()=>this.close());
    const save=footer.createEl("button",{text:"Guardar clasificación",cls:"hd-btn-primary",attr:{type:"button"}});
    save.addEventListener("click",async()=>{
      if(this.saving)return;
      if(this.rows.some(r=>cie10Normalize(r.status)==="confirmado"&&r.requiresEvidence&&!r.source.trim())){
        new Notice("Indicá la fuente documental del código confirmado.");return;
      }
      if(this.rows.some(r=>cie10Normalize(r.status)==="confirmado"&&r.requiresEvidence&&r.source.trim()===r.catalogSource)){
        new Notice("La referencia al catálogo no confirma el diagnóstico. Agregá evidencia documental.");return;
      }
      this.saving=true;save.disabled=true;cancel.disabled=true;
      try {
        await this.onSave(this.rows.map(({code,label,status,source})=>({code,label,status,source})));
        this.close();
      } catch(e){new Notice("No se pudo guardar CIE-10: "+(e.message||e));}
      finally{this.saving=false;save.disabled=false;cancel.disabled=false;}
    });
    this.drawRows();
  }
  onClose(){this.closed=true;this.contentEl.empty();}
  drawRows(){
    this.list.empty();
    if(!this.rows.length)this.list.createDiv({text:"Sin clasificación CIE-10",cls:"hd-empty"});
    this.rows.forEach((row,i)=>{
      const box=this.list.createDiv({cls:"hd-card hd-cie10-edit-row"});
      box.createDiv({text:row.code+" — "+(row.label||"Descripción no registrada"),cls:"hd-card-title"});
      const status=box.createEl("select",{cls:"hd-select",attr:{"aria-label":"Estado de "+row.code}});
      const values=[["","Sin verificar"],["propuesto","Propuesto"],["confirmado","Confirmado (documentado)"]];
      if(row.status&&!values.some(v=>v[0]===row.status))values.push([row.status,row.status]);
      for(const [value,text] of values)status.createEl("option",{value,text});
      status.value=row.status;
      status.addEventListener("change",()=>{
        row.status=status.value;
        if(cie10Normalize(row.status)==="confirmado"){row.requiresEvidence=true;row.catalogSource=row.catalogSource||row.source;}
      });
      box.createEl("label",{text:"Fuente / evidencia documental",cls:"hd-label"});
      const source=box.createEl("textarea",{cls:"hd-cie10-source",attr:{rows:"2","aria-label":"Fuente de "+row.code,placeholder:"Fuente clínica, edición y fecha de consulta"}});
      source.value=row.source;
      source.addEventListener("input",()=>{row.source=source.value;});
      const actions=box.createDiv({cls:"hd-actions"});
      const edit=actions.createEl("button",{text:"Cambiar código",cls:"hd-btn-secondary",attr:{type:"button"}});
      edit.addEventListener("click",()=>{
        this.editIndex=i;
        this.input.value=row.code;
        this.mode.setText("Reemplazar "+row.code+": buscá y elegí otro resultado.");
        this.results.empty();
      });
      const remove=actions.createEl("button",{text:"Quitar",cls:"hd-btn-secondary",attr:{type:"button"}});
      remove.addEventListener("click",()=>{
        this.rows.splice(i,1);this.editIndex=-1;this.results.empty();this.drawRows();
      });
    });
    this.mode.setText(this.editIndex<0?"Buscá para agregar otro código.":"Buscá el código de reemplazo.");
  }
  async search(){
    const query=this.input.value.trim();
    this.input.blur();
    const id=(this.searchId||0)+1;this.searchId=id;
    this.results.empty();
    if(!query){this.results.createDiv({text:"Escribí un código o descripción.",cls:"hd-empty"});return;}
    this.results.createDiv({text:"Cargando catálogo local…",cls:"hd-cie10-help"});
    try{
      const index=await cie10LoadCatalog(this.plugin);
      if(this.closed||id!==this.searchId)return;
      const matches=cie10SearchCatalog(index,query);
      this.results.empty();
      this.results.createDiv({text:matches.length+" coincidencia(s). Se muestran hasta 50.",cls:"hd-cie10-summary"});
      for(const entry of matches.slice(0,50)){
        const btn=this.results.createEl("button",{text:entry.code+" — "+entry.label,cls:"hd-card hd-cie10-record",attr:{type:"button"}});
        btn.addEventListener("click",()=>this.choose(entry));
      }
    }catch(e){
      if(this.closed||id!==this.searchId)return;
      this.results.empty();this.results.createDiv({text:"Instalá el catálogo JSON OMS 2019 desde Configuración. No se utiliza el catálogo colombiano.",cls:"hd-empty"});cie10OfficialLinks(this.results);
    }
  }
  choose(entry){
    if(this.rows.some((r,i)=>i!==this.editIndex&&cie10CompactCode(r.code)===cie10CompactCode(entry.code))){
      new Notice("Ese código ya está asignado.");return;
    }
    const catalogSource=(entry.catalogSource||"OMS CIE-10 2019, índice JSON local")+"; propuesta pendiente de cotejo con navegador oficial; consulta "+todayISO();
    const row={code:entry.code,label:entry.label,status:"propuesto",source:catalogSource,catalogSource};
    if(this.editIndex>=0){
      const prev=this.rows[this.editIndex];
      if(cie10CompactCode(prev.code)!==cie10CompactCode(entry.code))this.rows[this.editIndex]=row;
    }else this.rows.push(row);
    this.editIndex=-1;this.results.empty();this.input.value="";this.drawRows();
  }
}

async function saveCie10Assignment(app,file,expected,rows) {
  const next=cie10FieldsForRows(rows);
  await app.fileManager.processFrontMatter(file,fm=>{
    if(cie10Snapshot(fm)!==expected)throw new Error("La clasificación cambió desde que abriste la ficha. Reabrila antes de editar.");
    Object.assign(fm,next);
  });
  const raw=await app.vault.read(file);
  const match=raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if(!match||cie10Snapshot(parseYaml(match[1])||{})!==cie10Snapshot(next))throw new Error("No se pudo verificar la escritura; revisá la nota antes de reintentar.");
  return next;
}

class HistoriaClinicaView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.activeTab = "overview";
    this.headerCollapsed = false;
    this.conditionFilter = "all";
    this.searchQuery = "";
    this.cie10Query = "";
    this.cie10AppliedQuery = "";
    this.cie10Input = null;
    this.subFilter = "all";
    this.selectedPath = null;
    this.items = [];
  }

  getViewType() {
    return VIEW_TYPE_HISTORIA_CLINICA;
  }

  getDisplayText() {
    return "Historia Clínica";
  }

  getIcon() {
    return "heart-pulse";
  }

  async onOpen() {
    await this.loadData();
    this.render();
  }

  async loadData() {
    this.items = [];
    const base = normalizePath(this.plugin.settings.baseFolder || "Health");
    const root = this.app.vault.getAbstractFileByPath(base);
    if (!(root instanceof TFolder)) return;

    const files = [];
    const walk = (folder) => {
      for (const child of folder.children) {
        if (child instanceof TFolder) walk(child);
        else if (child instanceof TFile && child.extension === "md") files.push(child);
      }
    };
    walk(root);

    for (const file of files) {
      const cache = this.app.metadataCache.getFileCache(file);
      const fm = cache && cache.frontmatter ? { ...cache.frontmatter } : null;
      if (!fm || !fm.type || fm.type === "medical_summary") continue;
      const raw = await this.app.vault.cachedRead(file);
      const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
      this.items.push({
        file,
        path: file.path,
        name: file.basename,
        data: fm,
        attachments: extractAttachments(fm),
        body
      });
    }
  }

  matchesCondition(item) {
    if (this.conditionFilter === "all") return true;
    const list = normalizeConditionList(item.data.condition, this.plugin.settings);
    return list.includes(this.conditionFilter);
  }

  getFilteredItems(typeFilter = null) {
    const q = this.searchQuery.toLowerCase().trim();
    return this.items.filter((item) => {
      if (typeFilter && item.data.type !== typeFilter) return false;
      if (!this.matchesCondition(item)) return false;
      if (q) {
        const hay = `${item.name} ${Object.values(item.data).join(" ")} ${item.body}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  evaluateLabStatus(data) {
    const val = Number(data.value);
    const min = data.ref_min !== undefined && data.ref_min !== "" ? Number(data.ref_min) : null;
    const max = data.ref_max !== undefined && data.ref_max !== "" ? Number(data.ref_max) : null;
    if (isNaN(val)) return { label: "Registrado", cls: "hd-badge-neutral" };
    if (max !== null && val > max) return { label: "Alto", cls: "hd-badge-high" };
    if (min !== null && val < min) return { label: "Bajo", cls: "hd-badge-low" };
    if (min !== null || max !== null) return { label: "Normal", cls: "hd-badge-ok" };
    return { label: "Registrado", cls: "hd-badge-neutral" };
  }

  render() {
    // Never replace an active native CIE-10 editor during a background refresh.
    if (this.cie10EditorFocused()) return;
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("hd-root");
    container.toggleClass("is-cie10-screen", this.activeTab === "cie10");
    container.toggleClass("is-header-collapsed", this.headerCollapsed);

    const tabDefs = [
      { id: "overview", label: "Resumen", icon: "layout-dashboard" },
      { id: "medications", label: "Medicación", icon: "pill" },
      { id: "labs", label: "Resultados de laboratorio", icon: "flask-conical" },
      { id: "visits", label: "Consultas y derivaciones", icon: "clipboard-list" },
      { id: "flares", label: "Crisis y síntomas", icon: "activity" },
      { id: "cie10", label: "CIE-10", icon: "book-open" }
    ];
    const sectionLabel = this.activeTab === "labs" ? "Laboratorio" : (tabDefs.find(t => t.id === this.activeTab)?.label || "Resumen");
    const mobileBar = container.createDiv({ cls: "hd-mobile-bar" });
    const mobileHeading = mobileBar.createDiv({ cls: "hd-heading" });
    const mobileTitleLine = mobileHeading.createDiv({ cls: "hd-heading-line" });
    mobileTitleLine.createEl("span", { text: "Historia Clínica", cls: "hd-mobile-title" });
    mobileTitleLine.createEl("span", { text: `v${this.plugin.manifest.version}`, cls: "hd-version" });
    mobileHeading.createEl("span", { text: sectionLabel, cls: "hd-section-subtitle" });
    const mobileActions = mobileBar.createDiv({ cls: "hd-mobile-bar-actions" });

    const mobAddBtn = mobileActions.createEl("button", { cls: "hd-add-icon", attr: { "aria-label": "Agregar registro", title: "Agregar registro" } });
    setIcon(mobAddBtn, "plus");
    mobAddBtn.addEventListener("click", () => {
      const defaultTab = this.activeTab === "flares" ? "flare" : "lab";
      new AddHealthEntryModal(this.app, this.plugin, defaultTab, async (createdPath) => {
        await this.loadData();
        if (createdPath) this.selectedPath = createdPath;
        this.render();
      }).open();
    });

    const toggleHeaderBtn = mobileActions.createEl("button", {
      text: this.headerCollapsed ? "Mostrar menú" : "Ocultar menú",
      cls: "hd-btn-secondary"
    });
    toggleHeaderBtn.addEventListener("click", () => {
      this.headerCollapsed = !this.headerCollapsed;
      container.toggleClass("is-header-collapsed", this.headerCollapsed);
      toggleHeaderBtn.setText(this.headerCollapsed ? "Mostrar menú" : "Ocultar menú");
    });

    const topbar = container.createDiv({ cls: "hd-topbar" });
    const titleWrap = topbar.createDiv({ cls: "hd-title-wrap" });
    const desktopHeading = titleWrap.createDiv({ cls: "hd-heading" });
    const desktopTitleLine = desktopHeading.createDiv({ cls: "hd-heading-line" });
    desktopTitleLine.createEl("span", { text: "Historia Clínica", cls: "hd-title" });
    desktopTitleLine.createEl("span", { text: `v${this.plugin.manifest.version}`, cls: "hd-version" });
    desktopHeading.createEl("span", { text: sectionLabel, cls: "hd-section-subtitle" });

    const desktopAddBtn = titleWrap.createEl("button", { cls: "hd-add-icon", attr: { "aria-label": "Agregar registro", title: "Agregar registro" } });
    setIcon(desktopAddBtn, "plus");
    desktopAddBtn.addEventListener("click", () => mobAddBtn.click());

    const tabs = topbar.createDiv({ cls: "hd-tabs" });
    for (const t of tabDefs) {
      const btn = tabs.createEl("button", {
        cls: `hd-tab ${this.activeTab === t.id ? "is-active" : ""}`,
        attr: { "aria-label": t.label, "title": t.label, "aria-pressed": String(this.activeTab === t.id) }
      });
      setIcon(btn, t.icon);
      btn.addEventListener("click", () => {
        this.activeTab = t.id;
        this.subFilter = "all";
        if (t.id === "cie10") this.selectedPath = null;
        this.render();
      });
    }

    const actions = topbar.createDiv({ cls: "hd-actions" });
    const searchInput = actions.createEl("input", {
      type: "search",
      placeholder: "Buscar registros...",
      cls: "hd-search",
      value: this.searchQuery
    });
    searchInput.addEventListener("input", (e) => {
      this.searchQuery = e.target.value;
      if (this.activeTab !== "cie10") this.renderBody(mainWrap);
    });
    searchInput.hidden = this.activeTab === "cie10";

    const exportBtn = actions.createEl("button", { text: "Resumen médico", cls: "hd-btn-secondary" });
    exportBtn.addEventListener("click", () => {
      new DoctorSummaryModal(this.app, this.plugin, this.items).open();
    });

    const settingsBtn = actions.createEl("button", { text: "Configuración", cls: "hd-btn-secondary" });
    settingsBtn.addEventListener("click", () => {
      if (this.app.setting && typeof this.app.setting.open === "function") {
        this.app.setting.open();
        this.app.setting.openTabById(this.plugin.manifest.id);
      }
    });

    const condBar = container.createDiv({ cls: "hd-cond-bar" });
    const tracksCollapsed = this.plugin.settings.conditionTracksCollapsed === true;
    const trackToggleLabel = tracksCollapsed ? "Mostrar condiciones" : "Ocultar condiciones";
    const trackToggle = condBar.createEl("button", {
      cls: "hd-pill hd-track-toggle hd-track-icon-toggle",
      attr: { "aria-expanded": String(!tracksCollapsed), "aria-label": trackToggleLabel, title: trackToggleLabel }
    });
    setIcon(trackToggle.createSpan({ cls: "hd-track-filter-icon" }), "list-filter");
    setIcon(trackToggle.createSpan({ cls: "hd-track-chevron" }), tracksCollapsed ? "chevron-down" : "chevron-up");
    trackToggle.addEventListener("click", async () => {
      this.plugin.settings.conditionTracksCollapsed = !tracksCollapsed;
      this.render();
      await this.plugin.saveSettings();
    });
    if (!tracksCollapsed) {
    const dynamicTracks = getConfiguredTracks(this.plugin.settings);
    const condDefs = [["all", "Todas"], ...dynamicTracks.map((t) => [t.id, displayTrackLabel(t.label)])];
    for (const [cid, clabel] of condDefs) {
      const pill = condBar.createEl("button", {
        text: clabel,
        cls: `hd-pill ${this.conditionFilter === cid ? "is-active" : ""}`,
        attr: { "aria-pressed": String(this.conditionFilter === cid), title: cid === "all" ? "Todas las condiciones" : clabel }
      });
      pill.addEventListener("click", () => {
        this.conditionFilter = cid;
        this.render();
      });
    }
    const editTracksBtn = condBar.createEl("button", {
      cls: "hd-pill hd-track-edit",
      attr: { title: "Personalizar condiciones en Configuración", "aria-label": "Personalizar condiciones" }
    });
    setIcon(editTracksBtn, "plus");
    editTracksBtn.addEventListener("click", () => {
      if (this.app.setting && typeof this.app.setting.open === "function") {
        this.app.setting.open();
        this.app.setting.openTabById(this.plugin.manifest.id);
      }
    });

    }

    // Navegación independiente del menú plegable, incluso con un detalle abierto.
    if (this.activeTab !== "overview") {
      const sectionNav = container.createDiv({ cls: "hd-section-nav", attr: { role: "navigation", "aria-label": "Navegación de la sección" } });
      const backBtn = sectionNav.createEl("button", {
        cls: "hd-btn-secondary hd-back-summary",
        attr: { type: "button", title: "Volver al resumen", "aria-label": "Volver al resumen" }
      });
      setIcon(backBtn.createSpan({ cls: "hd-back-icon", attr: { "aria-hidden": "true" } }), "arrow-left");
      backBtn.createSpan({ text: "Resumen" });
      backBtn.addEventListener("click", () => this.openSummarySection("overview"));
      const current = tabDefs.find((tab) => tab.id === this.activeTab);
      if (current) sectionNav.createSpan({ text: current.label, cls: "hd-current-section", attr: { "aria-current": "page" } });
    }

    const mainWrap = container.createDiv({ cls: "hd-main" });
    this.renderBody(mainWrap);
  }

  cie10EditorFocused() {
    const input = this.cie10Input;
    return this.activeTab === "cie10" && !!input && input.isConnected && input.ownerDocument.activeElement === input;
  }

  renderBody(mainWrap) {
    if (this.cie10EditorFocused()) return;
    mainWrap.empty();
    const contentCol = mainWrap.createDiv({ cls: "hd-content" });

    if (this.activeTab === "overview") this.renderOverview(contentCol);
    else if (this.activeTab === "medications") this.renderMedications(contentCol);
    else if (this.activeTab === "labs") this.renderLabs(contentCol);
    else if (this.activeTab === "visits") this.renderVisits(contentCol);
    else if (this.activeTab === "flares") this.renderFlares(contentCol);
    else if (this.activeTab === "cie10") this.renderCie10(contentCol);

    const selectedItem = this.items.find((i) => i.path === this.selectedPath);
    if (selectedItem && this.activeTab !== "cie10") {
      this.renderDetailPanel(mainWrap, selectedItem);
    }
  }

  collectCie10Records() {
    const base = normalizePath(this.plugin.settings.baseFolder || "Health");
    const root = this.app.vault.getAbstractFileByPath(base);
    if (!(root instanceof TFolder)) return [];
    const records = [];
    const walk = (folder) => {
      for (const child of folder.children) {
        if (child instanceof TFolder) {
          walk(child);
        } else if (child instanceof TFile && child.extension === "md") {
          const cache = this.app.metadataCache.getFileCache(child);
          const fm = cache && cache.frontmatter;
          const entries = cie10Entries(fm);
          if (entries.length) {
            records.push({
              file: child,
              title: String(fm.title || fm.biomarker || child.basename),
              date: String(fm.fecha_clinica || fm.date || fm.start_date || ""),
              entries
            });
          }
        }
      }
    };
    walk(root);
    return records.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
  }

  renderCie10(parent) {
    const mobile = !!(Platform && Platform.isMobile) ||
      (typeof window !== "undefined" && typeof window.matchMedia === "function" &&
        window.matchMedia("(max-width: 768px), (hover: none) and (pointer: coarse)").matches);
    const controls = parent.createDiv({ cls: "hd-actions hd-cie10-controls" });
    // Native textarea avoids the mobile WebView search-input editing path.
    const input = controls.createEl("textarea", {
      cls: "hd-search hd-cie10-input",
      attr: { rows: "1", wrap: "off", placeholder: "Código o descripción…", "aria-label": "Código o descripción CIE-10", dir: "ltr", inputmode: "text", enterkeyhint: "search", autocomplete: "off", autocapitalize: "off", spellcheck: "false" }
    });
    input.value = this.cie10Query || "";
    this.cie10Input = input;
    const search = controls.createEl("button", {
      text: "Buscar",
      cls: "hd-btn-primary",
      attr: { type: "button", title: "Buscar en el catálogo CIE-10" }
    });
    const scroll = parent.createDiv({ cls: "hd-cie10-scroll" });
    scroll.createEl("h3", { text: "Catálogo CIE-10", cls: "hd-section-title" });
    scroll.createDiv({ text: mobile ? "Escribí el término y tocá Buscar. El catálogo no se redibuja mientras escribís." : "Buscá por código, descripción o sinónimo.", cls: "hd-cie10-help" });
    scroll.createDiv({ text: "CIE-10 internacional OMS 2019. Títulos del archivo oficial en su idioma original; algunos sinónimos de búsqueda en español. Verificá inclusiones y exclusiones en el navegador oficial.", cls: "hd-cie10-help" });
    cie10OfficialLinks(scroll);
    const refresh = scroll.createEl("button", {
      text: "Actualizar catálogo",
      cls: "hd-btn-secondary",
      attr: { type: "button", title: "Recargar catálogo e índice local de notas" }
    });
    const summary = scroll.createDiv({ cls: "hd-cie10-summary", attr: { role: "status", "aria-live": "polite" } });
    const catalogResults = scroll.createDiv({ cls: "hd-cie10-results" });
    scroll.createEl("h4", { text: "Códigos en mi historia clínica", cls: "hd-section-title" });
    const recordSummary = scroll.createDiv({ cls: "hd-cie10-summary" });
    const results = scroll.createDiv({ cls: "hd-cie10-results" });
    let records = this.collectCie10Records();
    let index = null, loadError = false, loadVersion = 0, composing = false, pendingSubmit = false;
    let appliedQuery = this.cie10AppliedQuery || "";
    let limit = 50;
    const drawCatalog = () => {
      catalogResults.empty();
      if (loadError) {
        summary.setText("Catálogo OMS 2019 no instalado o inválido. Instalá el JSON desde Configuración o importá el XML oficial para convertirlo localmente. Los registros existentes siguen disponibles.");
        return;
      }
      if (!index) { summary.setText("Cargando catálogo local…"); return; }
      if (!cie10Normalize(appliedQuery)) {
        summary.setText(index.length + " códigos disponibles. Escribí un código o una descripción para buscar.");
        return;
      }
      const matches = cie10SearchCatalog(index, appliedQuery);
      summary.setText(matches.length + " coincidencia(s) en el catálogo · mostrando " + Math.min(matches.length, limit));
      if (!matches.length) {
        catalogResults.createDiv({ text: "Sin coincidencias. Probá con otro término o código.", cls: "hd-empty" });
        return;
      }
      for (const entry of matches.slice(0, limit)) {
        const row = catalogResults.createEl("button", { cls: "hd-card hd-cie10-record", attr: { type: "button", title: "Copiar código y descripción" } });
        const detail = row.createSpan({ cls: "hd-cie10-code-row" });
        detail.createSpan({ text: entry.code, cls: "hd-cie10-code" });
        detail.createSpan({ text: entry.label, cls: "hd-cie10-label" });
        detail.createSpan({ text: "Tocar para copiar código y descripción", cls: "hd-cie10-provenance" });
        row.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(entry.code + " — " + entry.label);
            new Notice("Código y descripción copiados");
          } catch (_) {
            new Notice("No se pudo acceder al portapapeles");
          }
        });
      }
      if (matches.length > limit) {
        const more = catalogResults.createEl("button", { text: "Mostrar más resultados", cls: "hd-btn-secondary", attr: { type: "button" } });
        more.addEventListener("click", () => { limit += 50; drawCatalog(); });
      }
    };
    const drawRecords = () => {
      results.empty();
      const matches = records.map(record => ({
        ...record,
        entries: record.entries.filter(entry => cie10Match(entry, appliedQuery))
      })).filter(record => record.entries.length);
      const codes = matches.reduce((total, record) => total + record.entries.length, 0);
      recordSummary.setText(matches.length + " registro(s), " + codes + " asignación(es) CIE-10");
      if (!matches.length) {
        results.createDiv({ text: records.length ? "No hay coincidencias en tus notas." : "Todavía no hay registros con códigos CIE-10 en la carpeta de salud.", cls: "hd-empty" });
        return;
      }
      for (const record of matches) {
        const row = results.createEl("button", { cls: "hd-card hd-cie10-record", attr: { type: "button", title: "Abrir nota" } });
        row.createSpan({ text: record.title, cls: "hd-card-title" });
        row.createSpan({ text: record.date || "Sin fecha", cls: "hd-card-meta" });
        for (const entry of record.entries) {
          const detail = row.createSpan({ cls: "hd-cie10-code-row" });
          detail.createSpan({ text: entry.code, cls: "hd-cie10-code" });
          if (entry.label) detail.createSpan({ text: entry.label, cls: "hd-cie10-label" });
          const provenance = [entry.status || "Sin verificar", entry.source].filter(Boolean).join(" · ");
          detail.createSpan({ text: provenance, cls: "hd-cie10-provenance" });
        }
        row.addEventListener("click", async () => {
          await this.app.workspace.getLeaf("tab").openFile(record.file);
        });
      }
    };
    const draw = () => { drawCatalog(); drawRecords(); };
    const submit = (dismissKeyboard = false) => {
      if (composing) {
        pendingSubmit = true;
        if (dismissKeyboard) input.blur();
        return;
      }
      this.cie10Query = input.value;
      appliedQuery = input.value.replace(/\s+/g, " ").trim();
      this.cie10AppliedQuery = appliedQuery;
      limit = 50;
      if (dismissKeyboard) input.blur();
      draw();
    };
    input.addEventListener("compositionstart", () => { composing = true; });
    input.addEventListener("compositionend", () => {
      composing = false;
      this.cie10Query = input.value;
      if (pendingSubmit) {
        pendingSubmit = false;
        submit(mobile);
      } else if (!mobile) submit(false);
    });
    input.addEventListener("input", event => {
      event.stopPropagation();
      this.cie10Query = input.value;
      // On mobile do not touch any DOM or selection while typing.
      if (!mobile && !composing && !event.isComposing) submit(false);
    });
    input.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key === "Enter" && !event.shiftKey && !composing && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        submit(mobile);
      }
    });
    search.addEventListener("click", () => submit(mobile));
    const load = async () => {
      const version = ++loadVersion;
      loadError = false;
      index = null;
      drawCatalog();
      try {
        const loaded = await cie10LoadCatalog(this.plugin);
        if (version !== loadVersion) return;
        index = loaded;
      } catch (_) {
        if (version !== loadVersion) return;
        loadError = true;
      }
      drawCatalog();
    };
    refresh.addEventListener("click", () => {
      records = this.collectCie10Records();
      this.plugin.cie10CatalogPromise = null;
      drawRecords();
      void load();
    });
    drawRecords();
    void load();
  }

  async renderOverview(parent) {
    const meds = this.getFilteredItems("medication").filter((m) => (m.data.status || "active") === "active");
    const labs = this.getFilteredItems("lab").sort((a, b) => String(b.data.date || "").localeCompare(String(a.data.date || "")));
    const visits = this.getFilteredItems("visit").sort((a, b) => String(b.data.date || "").localeCompare(String(a.data.date || "")));
    const flares = this.getFilteredItems("flare").sort((a, b) => String(b.data.date || "").localeCompare(String(a.data.date || "")));
    const openReferrals = visits.filter((v) => v.data.category === "referral" && v.data.status !== "completed");

    const stats = parent.createDiv({ cls: "hd-stats-row" });
    // Las listas ya están ordenadas por fecha descendente.
    const latestDate = (items) => {
      const item = items.find((entry) => entry.data.date);
      if (!item) return "—";
      const date = String(item.data.date);
      const parts = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return parts ? `${parts[3]}/${parts[2]}/${parts[1]}` : date;
    };
    this.createStatCard(stats, "Medicación activa", String(meds.length), "", "pill", "medication", "medications", "active");
    this.createStatCard(stats, "Laboratorio", String(labs.length), `Último: ${latestDate(labs)}`, "flask-conical", "lab", "labs");
    this.createStatCard(stats, "Derivaciones pendientes", String(openReferrals.length), `Última: ${latestDate(openReferrals)}`, "clipboard-list", "referral", "visits", "referral-pending");
    this.createStatCard(stats, "Crisis y síntomas", String(flares.length), `Última: ${latestDate(flares)}`, "activity", "flare", "flares");

    const visitStatsCard = stats.createDiv({ cls: "hd-stat-card hd-visit-stats-card" });
    visitStatsCard.createDiv({ text: "Consultas y estudios", cls: "hd-stat-label hd-visit-stats-title" });
    const visitStatsGrid = visitStatsCard.createDiv({ cls: "hd-visit-stats-grid" });
    for (const [category, label, icon] of [
      ["visit", "Consultas", "stethoscope"],
      ["epicrisis", "Altas", "file-check"],
      ["referral", "Derivaciones", "clipboard-list"],
      ["exam", "Imágenes", "scan-line"]
    ]) {
      const count = visits.filter((item) => (item.data.category || "visit") === category).length;
      const metric = visitStatsGrid.createEl("button", {
        cls: "hd-visit-stat hd-stat-action",
        attr: { type: "button", title: `Abrir ${label.toLowerCase()}` }
      });
      const heading = metric.createSpan({ cls: "hd-stat-compact-heading" });
      setIcon(heading.createSpan({ cls: `hd-stat-icon hd-stat-icon-${category}`, attr: { "aria-hidden": "true" } }), icon);
      heading.createSpan({ text: String(count), cls: "hd-stat-val" });
      metric.createSpan({ text: label, cls: "hd-stat-label" });
      metric.addEventListener("click", () => this.openSummarySection("visits", category));
    }

    const cie10Button = parent.createEl("button", {
      text: "Buscar por CIE-10",
      cls: "hd-btn-secondary hd-cie10-launch",
      attr: { type: "button", title: "Buscar códigos y descripciones en los registros de salud" }
    });
    cie10Button.addEventListener("click", () => this.openSummarySection("cie10"));

    await this.renderDailyMedChecklist(parent, meds);

    parent.createEl("h3", { text: "Medicación activa", cls: "hd-section-title" });
    if (meds.length === 0) {
      parent.createDiv({ text: "No hay medicación activa para esta condición.", cls: "hd-empty" });
    } else {
      const grid = parent.createDiv({ cls: "hd-card-grid" });
      for (const item of meds) this.renderMedCard(grid, item);
    }

    parent.createEl("h3", { text: "Historial reciente", cls: "hd-section-title" });
    const allSorted = this.getFilteredItems().sort((a, b) => {
      const da = String(a.data.date || a.data.start_date || "");
      const db = String(b.data.date || b.data.start_date || "");
      return db.localeCompare(da);
    });

    if (allSorted.length === 0) {
      parent.createDiv({ text: "No se encontraron registros. Tocá + Agregar registro para crear tu primera nota.", cls: "hd-empty" });
      return;
    }

    const timeline = parent.createDiv({ cls: "hd-timeline" });
    for (const item of allSorted.slice(0, 18)) {
      const row = timeline.createDiv({ cls: `hd-timeline-row ${this.selectedPath === item.path ? "is-selected" : ""}` });
      const dateStr = item.data.date || item.data.start_date || "Sin fecha";
      row.createDiv({ text: dateStr, cls: "hd-tl-date" });
      const badge = row.createDiv({ cls: `hd-type-pill hd-type-${item.data.type}` });
      badge.setText(displayRecordType(item.data.type).toUpperCase());
      const info = row.createDiv({ cls: "hd-tl-info" });
      const attMark = item.attachments.length > 0 ? ` [${item.attachments.length} archivo(s)]` : "";
      const cList = normalizeConditionList(item.data.condition, this.plugin.settings);
      const condTag = !(cList.length === 1 && cList[0] === "general") ? ` (${formatConditionLabel(cList, this.plugin.settings)})` : "";
      info.createDiv({ text: `${item.data.title || item.data.biomarker || item.name}${condTag}${attMark}`, cls: "hd-tl-title" });
      info.createDiv({ text: this.getSubtitle(item), cls: "hd-tl-sub" });
      row.addEventListener("click", () => this.toggleSelect(item));
    }
  }

  renderMedications(parent) {
    const pills = parent.createDiv({ cls: "hd-pills" });
    for (const f of ["all", "active", "stopped"]) {
      const p = pills.createEl("button", {
        text: f === "all" ? "Todos" : f === "active" ? "Activa" : "Historial / suspendida",
        cls: `hd-pill ${this.subFilter === f ? "is-active" : ""}`
      });
      p.addEventListener("click", () => {
        this.subFilter = f;
        this.renderBody(this.containerEl.querySelector(".hd-main"));
      });
    }

    let meds = this.getFilteredItems("medication");
    if (this.subFilter !== "all") {
      meds = meds.filter((m) => (m.data.status || "active") === this.subFilter);
    }

    if (meds.length === 0) {
      parent.createDiv({ text: "No hay medicación que coincida con el filtro actual.", cls: "hd-empty" });
      return;
    }

    const grid = parent.createDiv({ cls: "hd-card-grid" });
    for (const item of meds) this.renderMedCard(grid, item);
  }

  renderMedCard(grid, item) {
    const d = item.data;
    const isSelected = this.selectedPath === item.path;
    const card = grid.createDiv({ cls: `hd-card ${isSelected ? "is-selected" : ""}` });
    const head = card.createDiv({ cls: "hd-card-head" });
    head.createDiv({ text: d.title || item.name, cls: "hd-card-title" });
    const isActive = (d.status || "active") === "active";
    head.createSpan({
      text: isActive ? "Activa" : "Suspendida",
      cls: `hd-badge ${isActive ? "hd-badge-ok" : "hd-badge-neutral"}`
    });
    const schedSummary = formatScheduleSummary(d.schedule);
    const medMeta = [schedSummary || d.dose, d.frequency].filter(Boolean).join(" \u00b7 ");
    card.createDiv({ text: medMeta, cls: "hd-card-meta" });
    if (d.indication) card.createDiv({ text: `Indicación: ${d.indication}`, cls: "hd-card-sub" });
    renderCie10Summary(card,d,true);
    if (d.next_dose_date) card.createDiv({ text: `Próxima dosis: ${d.next_dose_date}`, cls: "hd-card-sub" });
    const foot = card.createDiv({ cls: "hd-card-foot" });
    foot.createSpan({ text: d.start_date ? `Inicio: ${d.start_date}` : "" });
    if (isActive && (d.next_dose_date || inferFrequencyDays(d.frequency) !== null)) {
      const quickDoseBtn = foot.createEl("button", {
        text: "✓ Registrar dosis",
        cls: "hd-pill hd-quick-dose-btn",
        attr: { title: "Registrar la dosis de hoy y actualizar la fecha de la próxima" }
      });
      quickDoseBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await this.logMedicationDose(item, todayISO());
        const mainWrap = this.containerEl.querySelector(".hd-main");
        if (mainWrap) await this.refreshSelection(mainWrap, item.path);
      });
    } else {
      foot.createSpan({ text: formatConditionLabel(d.condition, this.plugin.settings) });
    }
    card.addEventListener("click", () => this.toggleSelect(item));
  }

  renderLabs(parent) {
    const labs = this.getFilteredItems("lab").sort((a, b) => String(b.data.date || "").localeCompare(String(a.data.date || "")));
    if (labs.length === 0) {
      parent.createDiv({ text: "Todavía no hay resultados de laboratorio para esta condición.", cls: "hd-empty" });
      return;
    }

    const groups = new Map();
    for (const item of labs) {
      const marker = item.data.biomarker || item.data.title || item.name;
      if (!groups.has(marker)) groups.set(marker, []);
      groups.get(marker).push(item);
    }

    parent.createEl("h3", { text: "Resumen de biomarcadores", cls: "hd-section-title" });
    const grid = parent.createDiv({ cls: "hd-card-grid" });
    for (const [marker, entries] of groups.entries()) {
      const latest = entries[0];
      const d = latest.data;
      const status = this.evaluateLabStatus(d);
      const isSelected = this.selectedPath === latest.path;
      const card = grid.createDiv({ cls: `hd-card ${isSelected ? "is-selected" : ""}` });
      const head = card.createDiv({ cls: "hd-card-head" });
      head.createDiv({ text: marker, cls: "hd-card-title" });
      head.createSpan({ text: status.label, cls: `hd-badge ${status.cls}` });

      card.createDiv({ text: `${d.value ?? "-"} ${d.unit || ""}`.trim(), cls: "hd-lab-bigval" });
      const refStr = (d.ref_min !== undefined || d.ref_max !== undefined)
        ? `Ref.: ${d.ref_min ?? ""}\u2013${d.ref_max ?? ""} ${d.unit || ""}`.trim()
        : "Sin intervalo de referencia";
      card.createDiv({ text: refStr, cls: "hd-card-sub" });
      card.createDiv({ text: `Fecha: ${d.date || "-"} \u00b7 ${entries.length} análisis`, cls: "hd-card-foot" });
      renderCie10Summary(card,d,true);
      card.addEventListener("click", () => this.toggleSelect(latest));
    }

    parent.createEl("h3", { text: "Todos los registros de laboratorio", cls: "hd-section-title" });
    const table = parent.createEl("table", { cls: "hd-table" });
    const thead = table.createEl("thead").createEl("tr");
    for (const h of ["Fecha", "Biomarcador", "Valor", "Referencia", "Condiciones", "Estado"]) {
      thead.createEl("th", { text: h });
    }
    const tbody = table.createEl("tbody");
    for (const item of labs) {
      const d = item.data;
      const status = this.evaluateLabStatus(d);
      const tr = tbody.createEl("tr", { cls: this.selectedPath === item.path ? "is-selected" : "" });
      tr.createEl("td", { text: d.date || "-" });
      tr.createEl("td", { text: d.biomarker || d.title || item.name });
      tr.createEl("td", { text: `${d.value ?? "-"} ${d.unit || ""}`.trim() });
      tr.createEl("td", { text: (d.ref_min !== undefined || d.ref_max !== undefined) ? `${d.ref_min ?? ""}\u2013${d.ref_max ?? ""}` : "-" });
      tr.createEl("td", { text: formatConditionLabel(d.condition, this.plugin.settings) });
      tr.createEl("td").createSpan({ text: status.label, cls: `hd-badge ${status.cls}` });
      tr.addEventListener("click", () => this.toggleSelect(item));
    }
  }

  renderVisits(parent) {
    const pills = parent.createDiv({ cls: "hd-pills" });
    const cats = [
      { id: "all", label: "Todos" },
      { id: "visit", label: "Consultas médicas" },
      { id: "epicrisis", label: "Alta / epicrisis" },
      { id: "referral", label: "Derivaciones" },
      { id: "referral-pending", label: "Derivaciones pendientes" },
      { id: "exam", label: "Imágenes y endoscopías" }
    ];
    for (const c of cats) {
      const p = pills.createEl("button", {
        text: c.label,
        cls: `hd-pill ${this.subFilter === c.id ? "is-active" : ""}`
      });
      p.addEventListener("click", () => {
        this.subFilter = c.id;
        this.renderBody(this.containerEl.querySelector(".hd-main"));
      });
    }

    let visits = this.getFilteredItems("visit").sort((a, b) => String(b.data.date || "").localeCompare(String(a.data.date || "")));
    if (this.subFilter === "referral-pending") {
      visits = visits.filter((v) => v.data.category === "referral" && v.data.status !== "completed");
    } else if (this.subFilter !== "all") {
      visits = visits.filter((v) => (v.data.category || "visit") === this.subFilter);
    }

    if (visits.length === 0) {
      parent.createDiv({ text: "No se encontraron consultas, epicrisis ni derivaciones.", cls: "hd-empty" });
      return;
    }

    const list = parent.createDiv({ cls: "hd-visit-list" });
    for (const item of visits) {
      const d = item.data;
      const isSelected = this.selectedPath === item.path;
      const card = list.createDiv({ cls: `hd-card ${isSelected ? "is-selected" : ""}` });
      const head = card.createDiv({ cls: "hd-card-head" });
      head.createDiv({ text: d.title || item.name, cls: "hd-card-title" });
      head.createSpan({ text: displayVisitCategory(d.category || "visit").toUpperCase(), cls: "hd-badge hd-badge-neutral" });

      card.createDiv({ text: `${d.date || "-"} \u00b7 ${d.clinic || "Centro de salud sin especificar"} ${d.doctor ? `(${d.doctor})` : ""}`, cls: "hd-card-meta" });
      if (d.summary) card.createDiv({ text: d.summary, cls: "hd-card-sub" });
      renderCie10Summary(card,d,true);
      const foot = card.createDiv({ cls: "hd-card-foot" });
      foot.createSpan({ text: d.status ? `Estado: ${displayStatus(d.status)}` : "" });
      foot.createSpan({ text: formatConditionLabel(d.condition, this.plugin.settings) });
      card.addEventListener("click", () => this.toggleSelect(item));
    }
  }

  renderFlares(parent) {
    const flares = this.getFilteredItems("flare").sort((a, b) => String(b.data.date || "").localeCompare(String(a.data.date || "")));

    const headerRow = parent.createDiv({ cls: "hd-pills" });
    const logBtn = headerRow.createEl("button", { text: "+ Registrar crisis o síntomas del día", cls: "hd-btn-primary" });
    logBtn.addEventListener("click", () => {
      new AddHealthEntryModal(this.app, this.plugin, "flare", async (createdPath) => {
        await this.loadData();
        if (createdPath) this.selectedPath = createdPath;
        this.render();
      }).open();
    });

    if (flares.length === 0) {
      parent.createDiv({
        text: "Todavía no hay registros de crisis o síntomas. Tocá '+ Registrar crisis o síntomas del día' para registrar la escala de Bristol, el dolor, el índice HBI o el uso de enzimas Creon.",
        cls: "hd-empty"
      });
      return;
    }

    const list = parent.createDiv({ cls: "hd-visit-list" });
    for (const item of flares) {
      const d = item.data;
      const isSelected = this.selectedPath === item.path;
      const card = list.createDiv({ cls: `hd-card ${isSelected ? "is-selected" : ""}` });
      const head = card.createDiv({ cls: "hd-card-head" });
      head.createDiv({ text: `${d.date || "-"} \u00b7 ${d.title || "Control de síntomas y crisis"}`, cls: "hd-card-title" });

      const hbi = computeHBI(d);
      const cList = normalizeConditionList(d.condition, this.plugin.settings);
      if (hbi !== null && (cList.includes("crohns") || d.stools_per_day !== undefined)) {
        const st = evaluateHBIStatus(hbi);
        head.createSpan({ text: st.label, cls: `hd-badge ${st.cls}` });
      } else {
        head.createSpan({ text: formatConditionLabel(d.condition, this.plugin.settings), cls: "hd-badge hd-badge-neutral" });
      }

      const metrics = [];
      if (d.stools_per_day !== undefined && d.stools_per_day !== "") metrics.push(`Deposiciones: ${d.stools_per_day}/día`);
      if (d.bristol_scale !== undefined && d.bristol_scale !== "") metrics.push(`Bristol: ${d.bristol_scale}`);
      if (d.pain_score !== undefined && d.pain_score !== "") metrics.push(`Dolor: ${d.pain_score}/3`);
      if (d.creon_units !== undefined && d.creon_units !== "") metrics.push(`Creon: ${d.creon_units}`);
      if (d.nocturnal_stools) metrics.push("Despertares nocturnos");
      if (d.blood_present) metrics.push("Sangre");

      card.createDiv({ text: metrics.join(" \u00b7 ") || "Registro de síntomas", cls: "hd-card-meta" });
      if (d.triggers) card.createDiv({ text: `Desencadenantes: ${d.triggers}`, cls: "hd-card-sub" });
      renderCie10Summary(card,d,true);
      const foot = card.createDiv({ cls: "hd-card-foot" });
      foot.createSpan({ text: formatConditionLabel(d.condition, this.plugin.settings) });
      if (item.attachments.length > 0) foot.createSpan({ text: `${item.attachments.length} archivo(s) adjunto(s)` });
      card.addEventListener("click", () => this.toggleSelect(item));
    }
  }

  async renderDetailPanel(mainWrap, item) {
    const panel = mainWrap.createDiv({ cls: "hd-detail" });
    const head = panel.createDiv({ cls: "hd-detail-head" });
    head.createDiv({ text: item.data.title || item.data.biomarker || item.name, cls: "hd-detail-title" });
    const closeBtn = head.createEl("button", { text: "\u2715", cls: "hd-close-btn" });
    closeBtn.addEventListener("click", () => {
      this.selectedPath = null;
      this.renderBody(mainWrap);
    });

    const d = item.data;
    const addCie10 = () => {
      renderCie10Field(panel,this.app,this.plugin,d,async (rows,expected)=>{
        const next=await saveCie10Assignment(this.app,item.file,expected,rows);
        Object.assign(d,next);
        new Notice("Clasificación CIE-10 guardada y verificada.");
      });
    };
    if (d.type !== "visit") addCie10();

    const trackGrp = panel.createDiv({ cls: "hd-field-group" });
    trackGrp.createEl("label", { text: "Condiciones (seleccioná una o más)", cls: "hd-label" });
    renderTrackMultiPicker(trackGrp, this.plugin.settings, d.condition, async (selectedList) => {
      await this.updateFrontmatterField(item, "condition", selectedList);
    });

    if (d.type === "medication") {
      if ((d.status || "active") === "active") {
        const doseBox = panel.createDiv({ cls: "hd-field-group" });
        const stepDays = inferFrequencyDays(d.frequency);
        doseBox.createEl("label", {
          text: stepDays ? `Registro rápido de dosis (avanza +${stepDays} días)` : "Registro rápido de dosis",
          cls: "hd-label"
        });
        const doseRow = doseBox.createDiv({ cls: "hd-field-row-2 hd-dose-register-row" });
        const doseDateInp = doseRow.createEl("input", { cls: "hd-input", attr: { type: "date" } });
        doseDateInp.value = todayISO();
        const logDoseBtn = doseRow.createEl("button", {
          text: "✓ Registrar dosis y actualizar fecha",
          cls: "hd-btn-primary"
        });
        logDoseBtn.addEventListener("click", async () => {
          await this.logMedicationDose(item, doseDateInp.value || todayISO());
          await this.refreshSelection(mainWrap, item.path);
        });
      }

      this.addInlineInput(panel, "Nombre del medicamento", d.title || item.name, async (v) => {
        await this.updateFrontmatterField(item, "title", v);
      });
      const row2 = panel.createDiv({ cls: "hd-field-row-2" });
      this.addInlineInput(row2, "Dosis", d.dose || "", async (v) => {
        await this.updateFrontmatterField(item, "dose", v);
      });
      this.addInlineInput(row2, "Frecuencia", d.frequency || "", async (v) => {
        await this.updateFrontmatterField(item, "frequency", v);
      });
      const rowDates = panel.createDiv({ cls: "hd-field-row-2" });
      this.addInlineSelect(rowDates, "Estado", d.status || "active", [
        ["active", "Activa"],
        ["paused", "En pausa"],
        ["stopped", "Suspendida"]
      ], async (v) => {
        await this.app.fileManager.processFrontMatter(item.file, (fm) => {
          fm.status = v;
          if (v === "stopped" && !fm.end_date) fm.end_date = todayISO();
        });
        await this.refreshSelection(mainWrap, item.path);
      });
      this.addInlineInput(rowDates, "Fecha de inicio", d.start_date || "", async (v) => {
        await this.updateFrontmatterField(item, "start_date", v);
      }, "date");
      const rowExtra = panel.createDiv({ cls: "hd-field-row-2" });
      this.addInlineInput(rowExtra, "Próxima dosis / infusión", d.next_dose_date || "", async (v) => {
        await this.updateFrontmatterField(item, "next_dose_date", v);
      }, "date");
      this.addInlineInput(rowExtra, "Motivo de suspensión (si corresponde)", d.stop_reason || "", async (v) => {
        await this.updateFrontmatterField(item, "stop_reason", v);
      });
      this.addInlineInput(panel, "Indicación", d.indication || "", async (v) => {
        await this.updateFrontmatterField(item, "indication", v);
      });

      const schedGrp = panel.createDiv({ cls: "hd-field-group" });
      schedGrp.createEl("label", {
        text: "Horarios de dosis diarias (p. ej., 25 mg a la mañana, 75 mg a la noche)",
        cls: "hd-label"
      });
      const currentSched = Array.isArray(d.schedule) ? d.schedule.map((s) => ({ ...s })) : [];
      renderScheduleEditor(schedGrp, currentSched, d.dose || "", async (updatedList) => {
        const clean = updatedList.filter((s) => (s.label || "").trim() || (s.dose || "").trim());
        await this.updateFrontmatterField(item, "schedule", clean);
        const mainWrapEl = this.containerEl.querySelector(".hd-main");
        if (mainWrapEl) await this.refreshSelection(mainWrapEl, item.path);
      });
    } else if (d.type === "lab") {
      const row1 = panel.createDiv({ cls: "hd-field-row-2" });
      this.addInlineInput(row1, "Biomarcador", d.biomarker || "", async (v) => {
        await this.updateFrontmatterField(item, "biomarker", v);
      });
      this.addInlineInput(row1, "Fecha", d.date || "", async (v) => {
        await this.updateFrontmatterField(item, "date", v);
      }, "date");
      const row2 = panel.createDiv({ cls: "hd-field-row-2" });
      this.addInlineInput(row2, "Valor", d.value ?? "", async (v) => {
        await this.updateFrontmatterField(item, "value", v === "" ? "" : Number(v));
      }, "number");
      this.addInlineInput(row2, "Unidad", d.unit || "", async (v) => {
        await this.updateFrontmatterField(item, "unit", v);
      });
      const row3 = panel.createDiv({ cls: "hd-field-row-2" });
      this.addInlineInput(row3, "Referencia mínima", d.ref_min ?? "", async (v) => {
        await this.updateFrontmatterField(item, "ref_min", v === "" ? "" : Number(v));
      }, "number");
      this.addInlineInput(row3, "Referencia máxima", d.ref_max ?? "", async (v) => {
        await this.updateFrontmatterField(item, "ref_max", v === "" ? "" : Number(v));
      }, "number");

      if (d.biomarker) {
        const series = this.items
          .filter((i) => i.data.type === "lab" && i.data.biomarker === d.biomarker && !isNaN(Number(i.data.value)))
          .sort((a, b) => String(a.data.date || "").localeCompare(String(b.data.date || "")));
        if (series.length >= 2) {
          panel.createEl("div", { text: `Evolución: ${d.biomarker}`, cls: "hd-detail-subhead" });
          this.renderSparkline(panel, series);
        }
      }
    } else if (d.type === "visit") {
      this.addInlineInput(panel, "Título", d.title || item.name, async (v) => {
        await this.updateFrontmatterField(item, "title", v);
      });
      addCie10();
      const row1 = panel.createDiv({ cls: "hd-field-row-2" });
      this.addInlineSelect(row1, "Categoría", d.category || "visit", [
        ["visit", "Consulta médica"],
        ["epicrisis", "Alta / epicrisis"],
        ["referral", "Derivación"],
        ["exam", "Imágenes / endoscopía"]
      ], async (v) => {
        await this.updateFrontmatterField(item, "category", v);
      });
      this.addInlineSelect(row1, "Estado", d.status || "completed", [
        ["completed", "Completada"],
        ["sent", "Enviada"],
        ["booked", "Con turno"],
        ["cancelled", "Cancelada"]
      ], async (v) => {
        await this.updateFrontmatterField(item, "status", v);
      });
      const row2 = panel.createDiv({ cls: "hd-field-row-2" });
      this.addInlineInput(row2, "Fecha", d.date || "", async (v) => {
        await this.updateFrontmatterField(item, "date", v);
      }, "date");
      this.addInlineInput(row2, "Centro de salud", d.clinic || "", async (v) => {
        await this.updateFrontmatterField(item, "clinic", v);
      });
      this.addInlineInput(panel, "Profesional médico", d.doctor || "", async (v) => {
        await this.updateFrontmatterField(item, "doctor", v);
      });
      this.addInlineInput(panel, "Resumen", d.summary || "", async (v) => {
        await this.updateFrontmatterField(item, "summary", v);
      });
    } else if (d.type === "flare") {
      const row1 = panel.createDiv({ cls: "hd-field-row-2" });
      this.addInlineInput(row1, "Fecha", d.date || "", async (v) => {
        await this.updateFrontmatterField(item, "date", v);
      }, "date");
      this.addInlineInput(row1, "Deposiciones por día", d.stools_per_day ?? "", async (v) => {
        await this.updateFrontmatterField(item, "stools_per_day", v === "" ? "" : Number(v));
      }, "number");
      const row2 = panel.createDiv({ cls: "hd-field-row-2" });
      this.addInlineSelect(row2, "Escala de Bristol (1-7)", String(d.bristol_scale ?? "4"), [
        ["1", "1 - Bolitas duras separadas"],
        ["2", "2 - Forma alargada con grumos"],
        ["3", "3 - Forma alargada con grietas"],
        ["4", "4 - Lisa y de consistencia normal"],
        ["5", "5 - Trozos blandos"],
        ["6", "6 - Pastosa / líquida"],
        ["7", "7 - Diarrea acuosa"]
      ], async (v) => {
        await this.updateFrontmatterField(item, "bristol_scale", Number(v));
      });
      this.addInlineSelect(row2, "Dolor abdominal (0-3)", String(d.pain_score ?? "0"), [
        ["0", "0 - Ninguno"],
        ["1", "1 - Leve"],
        ["2", "2 - Moderado"],
        ["3", "3 - Intenso"]
      ], async (v) => {
        await this.updateFrontmatterField(item, "pain_score", Number(v));
      });
      const row3 = panel.createDiv({ cls: "hd-field-row-2" });
      this.addInlineSelect(row3, "Bienestar general (0-4)", String(d.wellbeing ?? "0"), [
        ["0", "0 - Muy bien"],
        ["1", "1 - Regular"],
        ["2", "2 - Mal"],
        ["3", "3 - Muy mal"],
        ["4", "4 - Pésimo"]
      ], async (v) => {
        await this.updateFrontmatterField(item, "wellbeing", Number(v));
      });
      this.addInlineInput(row3, "Creon / enzimas", d.creon_units || "", async (v) => {
        await this.updateFrontmatterField(item, "creon_units", v);
      });
      this.addInlineInput(panel, "Desencadenantes / notas de comidas", d.triggers || "", async (v) => {
        await this.updateFrontmatterField(item, "triggers", v);
      });
    }

    panel.createEl("div", { text: "Archivos adjuntos (PDF / documentos)", cls: "hd-detail-subhead" });
    const attList = panel.createDiv({ cls: "hd-att-list" });
    item.attachments.forEach((linkStr, idx) => {
      const cleanName = linkStr.replace(/^\[\[|\]\]$/g, "").split("|")[0].trim();
      const row = attList.createDiv({ cls: "hd-att-row" });
      const linkEl = row.createSpan({ text: cleanName, cls: "hd-att-link" });
      linkEl.addEventListener("click", () => {
        const dest = this.app.metadataCache.getFirstLinkpathDest(cleanName, item.path);
        if (dest instanceof TFile) {
          this.app.workspace.getLeaf("tab").openFile(dest);
        } else {
          new Notice(`No se encontró el archivo adjunto: ${cleanName}`);
        }
      });
      const rmBtn = row.createEl("button", { text: "\u2715", cls: "hd-att-del" });
      rmBtn.addEventListener("click", async () => {
        await this.app.fileManager.processFrontMatter(item.file, (fm) => {
          const updated = item.attachments.filter((_, i) => i !== idx);
          fm.attachments = updated;
          if (fm.attachment !== undefined) delete fm.attachment;
        });
        await this.refreshSelection(mainWrap, item.path);
        new Notice("Se desvinculó el archivo adjunto");
      });
    });

    const hiddenUpload = panel.createEl("input", {
      cls: "hd-hidden",
      attr: { type: "file", accept: ".pdf,image/*,.doc,.docx,.txt", multiple: "multiple" }
    });
    const attachBtn = panel.createEl("button", { text: "+ Adjuntar PDF / archivo", cls: "hd-btn-secondary" });
    attachBtn.addEventListener("click", () => hiddenUpload.click());
    hiddenUpload.addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length === 0) return;
      const newLinks = [];
      for (const f of files) {
        const saved = await this.plugin.saveAttachmentFile(f, item.data.title || item.name);
        if (saved) newLinks.push(saved);
      }
      if (newLinks.length > 0) {
        await this.app.fileManager.processFrontMatter(item.file, (fm) => {
          const existing = extractAttachments(fm);
          fm.attachments = [...existing, ...newLinks];
        });
        await this.refreshSelection(mainWrap, item.path);
        new Notice(`Se adjuntaron ${newLinks.length} archivo(s)`);
      }
    });

    panel.createEl("div", { text: "Registro clínico", cls: "hd-detail-subhead" });
    const logInputRow = panel.createDiv({ cls: "hd-field-row-2" });
    const logInput = logInputRow.createEl("input", {
      cls: "hd-input",
      attr: { type: "text", placeholder: "Escribí una nota de seguimiento..." }
    });
    const logAddBtn = logInputRow.createEl("button", { text: "+ Registrar nota", cls: "hd-btn-secondary" });
    logAddBtn.addEventListener("click", async () => {
      const txt = logInput.value.trim();
      if (!txt) return;
      const line = `- **${todayISO()}**: ${txt}`;
      await this.appendClinicalLog(item.file, line);
      if (this.plugin.settings.mirrorToDailyNote) {
        await this.plugin.mirrorToDailyNote(`[[${item.name}]] \u2014 ${txt}`);
      }
      logInput.value = "";
      await this.refreshSelection(mainWrap, item.path);
      new Notice("Registro agregado a la nota clínica");
    });

    const logs = await this.readClinicalLogs(item.file);
    if (logs.length > 0) {
      const logList = panel.createDiv({ cls: "hd-log-list" });
      for (const l of logs) {
        logList.createDiv({ cls: "hd-log-item", text: l });
      }
    }

    if (item.body) {
      panel.createEl("div", { text: "Contenido de la nota", cls: "hd-detail-subhead" });
      panel.createDiv({ text: item.body, cls: "hd-detail-body" });
    }

    const btnRow = panel.createDiv({ cls: "hd-detail-actions" });
    const openNoteBtn = btnRow.createEl("button", { text: "Abrir nota Markdown", cls: "hd-btn-secondary" });
    openNoteBtn.addEventListener("click", () => {
      this.app.workspace.getLeaf(false).openFile(item.file);
    });
  }

  addInlineInput(parent, label, value, onSave, inputType = "text") {
    const fg = parent.createDiv({ cls: "hd-field-group" });
    fg.createEl("label", { text: label, cls: "hd-label" });
    const inp = fg.createEl("input", { cls: "hd-input", attr: { type: inputType, step: "any" } });
    inp.value = value !== undefined && value !== null ? String(value) : "";
    inp.addEventListener("change", async (e) => {
      await onSave(e.target.value);
    });
  }

  addInlineSelect(parent, label, currentVal, options, onSave) {
    const fg = parent.createDiv({ cls: "hd-field-group" });
    fg.createEl("label", { text: label, cls: "hd-label" });
    const sel = fg.createEl("select", { cls: "hd-select" });
    for (const [val, text] of options) {
      const opt = sel.createEl("option", { value: val, text });
      if (String(currentVal) === val) opt.selected = true;
    }
    sel.addEventListener("change", async (e) => {
      await onSave(e.target.value);
    });
  }

  async updateFrontmatterField(item, key, value) {
    await this.app.fileManager.processFrontMatter(item.file, (fm) => {
      if (value === "" || value === null || value === undefined) delete fm[key];
      else fm[key] = value;
    });
    const mainWrap = this.containerEl.querySelector(".hd-main");
    if (mainWrap) await this.refreshSelection(mainWrap, item.path);
  }

  async refreshSelection(mainWrap, path) {
    await this.loadData();
    this.selectedPath = path;
    this.renderBody(mainWrap);
  }

  async readClinicalLogs(file) {
    const text = await this.app.vault.read(file);
    const lines = text.split(/\r?\n/);
    const idx = lines.findIndex((l) => /^##\s+Clinical Log/i.test(l.trim()));
    if (idx === -1) return [];
    const logs = [];
    for (let i = idx + 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.startsWith("## ")) break;
      if (line.startsWith("- ")) logs.push(line.slice(2));
    }
    return logs;
  }

  async renderDailyMedChecklist(parent, activeMeds) {
    const today = todayISO();
    const rows = [];

    for (const med of activeMeds) {
      const sched = Array.isArray(med.data.schedule) ? med.data.schedule : [];
      if (sched.length === 0) continue;
      let content = "";
      try {
        content = await this.app.vault.read(med.file);
      } catch (e) {}

      sched.forEach((slot, idx) => {
        const rx = buildDoseCheckRegex(today, slot);
        const match = content.match(rx);
        rows.push({
          med,
          slot,
          idx,
          checked: Boolean(match),
          checkedTime: match && match[2] ? match[2] : ""
        });
      });
    }

    if (rows.length === 0) return;

    rows.sort((a, b) => String(a.slot.time || "99:99").localeCompare(String(b.slot.time || "99:99")));
    const doneCount = rows.filter((r) => r.checked).length;

    const headRow = parent.createDiv({ cls: "hd-checklist-head" });
    headRow.createEl("h3", { text: "Medicación de hoy", cls: "hd-section-title" });
    const counterBadge = headRow.createSpan({
      text: `${doneCount} / ${rows.length} dosis tomadas`,
      cls: `hd-badge ${doneCount === rows.length ? "hd-badge-ok" : "hd-badge-neutral"}`
    });

    const listEl = parent.createDiv({ cls: "hd-checklist" });
    for (const row of rows) {
      const itemEl = listEl.createDiv({ cls: `hd-check-item ${row.checked ? "is-checked" : ""}` });
      const cb = itemEl.createEl("input", { type: "checkbox", cls: "hd-check-box" });
      cb.checked = row.checked;
      cb.style.pointerEvents = "none";

      const info = itemEl.createDiv({ cls: "hd-check-info" });
      const titleTxt = `${row.med.data.title || row.med.name}${row.slot.dose ? ` \u00b7 ${row.slot.dose}` : ""}`;
      info.createDiv({ text: titleTxt, cls: "hd-check-title" });

      const subParts = [
        displayDoseLabel(row.slot.label || "Dose"),
        row.slot.time ? `(${row.slot.time})` : "",
        row.checked ? `\u00b7 Tomada ${row.checkedTime || "hoy"}` : ""
      ].filter(Boolean);
      const subEl = info.createDiv({ text: subParts.join(" "), cls: "hd-check-sub" });

      let busy = false;
            itemEl.addEventListener("click", async (e) => {
        e.stopPropagation();
              
        if (busy) return;
        busy = true;

        const nextChecked = !row.checked;
        row.checked = nextChecked;
        cb.checked = nextChecked;
        itemEl.toggleClass("is-checked", nextChecked);
        const nowStr = nowHHMM();
        const optimisticSub = [
          displayDoseLabel(row.slot.label || "Dose"),
          row.slot.time ? `(${row.slot.time})` : "",
          nextChecked ? `\u00b7 Tomada ${nowStr}` : ""
        ].filter(Boolean);
        subEl.setText(optimisticSub.join(" "));

        const curDone = rows.filter((r) => r.checked).length;
        counterBadge.setText(`${curDone} / ${rows.length} dosis tomadas`);
        counterBadge.className = `hd-badge ${curDone === rows.length ? "hd-badge-ok" : "hd-badge-neutral"}`;

        try {
          await this.toggleScheduledDoseCheck(row.med, row.idx, nextChecked);
        } finally {
          busy = false;
        }
      });
    }
  }

  async toggleScheduledDoseCheck(item, targetSlotIdx, markChecked) {
    const today = todayISO();
    const nowStr = nowHHMM();
    const sched = Array.isArray(item.data.schedule) ? item.data.schedule : [];

    await this.app.vault.process(item.file, (content) => {
      const checkedTimes = new Map();
      sched.forEach((slot, idx) => {
        const rx = buildDoseCheckRegex(today, slot);
        const m = content.match(rx);
        if (m) checkedTimes.set(idx, m[2] || nowStr);
      });

      if (markChecked) {
        checkedTimes.set(targetSlotIdx, nowStr);
      } else {
        checkedTimes.delete(targetSlotIdx);
      }

      const lines = sched.map((slot, idx) => {
        const lbl = (slot.label || "Dose").trim();
        const dosePart = slot.dose ? ` (${String(slot.dose).trim()})` : "";
        if (checkedTimes.has(idx)) {
          return `- [x] ${today} ${checkedTimes.get(idx)} | ${lbl}${dosePart}`;
        }
        return `- [ ] ${today} | ${lbl}${dosePart}`;
      });

      const sectionBlock = `## Daily Schedule\n${lines.join("\n")}`;

      let cleaned = content.replace(/\n*##\s+Daily Schedule[\s\S]*?(?=\n##\s+|$)/g, "");
      cleaned = cleaned.replace(/##\s+Dose Log[^\n]*\n?/g, (hdr) => `${hdr.trim()}\n`);
      cleaned = cleaned
        .split("\n")
        .filter((l) => !/^-\s*\[[xX ]\]\s*\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?\s*\|/.test(l.trim()))
        .join("\n")
        .trimEnd();

      return `${cleaned}\n\n${sectionBlock}\n`;
    });

    const slotObj = sched[targetSlotIdx];
    if (markChecked && slotObj) {
      new Notice(`Dosis marcada: ${item.data.title || item.name} (${displayDoseLabel((slotObj.label || "Dose").trim())})`);
    }
  }

  async logMedicationDose(item, doseDateISO = null) {
    const takenDate = String(doseDateISO || "").trim() || todayISO();
    const d = item.data || {};
    const stepDays = inferFrequencyDays(d.frequency);
    let nextDate = "";

    await this.app.fileManager.processFrontMatter(item.file, (fm) => {
      fm.last_dose_date = takenDate;
      if (stepDays !== null) {
        nextDate = addDaysISO(takenDate, stepDays);
        fm.next_dose_date = nextDate;
      }
    });

    const dosePart = d.dose ? ` (${d.dose})` : "";
    const nextPart = nextDate ? ` → Next: ${nextDate}` : "";
    await this.appendClinicalLog(item.file, `- **${takenDate}**: Dose taken${dosePart}${nextPart}`);

    if (this.plugin.settings.mirrorToDailyNote) {
      await this.plugin.mirrorToDailyNote(`[[${item.name}]] — Dose taken${dosePart}`);
    }

    new Notice(
      nextDate
        ? `Se registró ${d.title || item.name} (${takenDate}) — Próxima: ${nextDate}`
        : `Se registró ${d.title || item.name} (${takenDate})`
    );
  }

  async appendClinicalLog(file, entryLine) {
    const text = await this.app.vault.read(file);
    const lines = text.split(/\r?\n/);
    const idx = lines.findIndex((l) => /^##\s+Clinical Log/i.test(l.trim()));
    if (idx === -1) {
      const sep = text.endsWith("\n") ? "" : "\n";
      await this.app.vault.modify(file, `${text}${sep}\n## Clinical Log\n${entryLine}\n`);
    } else {
      lines.splice(idx + 1, 0, entryLine);
      await this.app.vault.modify(file, lines.join("\n"));
    }
  }

  renderSparkline(parent, series) {
    const vals = series.map((s) => Number(s.data.value));
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || 1;
    const w = 260;
    const h = 70;
    const pad = 10;

    const pts = vals.map((v, idx) => {
      const x = pad + (idx / (vals.length - 1)) * (w - pad * 2);
      const y = h - pad - ((v - min) / span) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");

    const wrap = parent.createDiv({ cls: "hd-spark-wrap" });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.classList.add("hd-spark-svg");

    const poly = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    poly.setAttribute("fill", "none");
    poly.setAttribute("stroke", "currentColor");
    poly.setAttribute("stroke-width", "2");
    poly.setAttribute("points", pts);
    svg.appendChild(poly);

    wrap.appendChild(svg);
    wrap.createDiv({
      text: `${series[0].data.date}: ${vals[0]} \u2192 ${series[series.length - 1].data.date}: ${vals[vals.length - 1]} ${series[0].data.unit || ""}`,
      cls: "hd-spark-caption"
    });
  }

  toggleSelect(item) {
    if (this.selectedPath === item.path) this.selectedPath = null;
    else this.selectedPath = item.path;
    this.renderBody(this.containerEl.querySelector(".hd-main"));
  }

  getSubtitle(item) {
    const d = item.data;
    if (d.type === "medication") return `${d.dose || ""} \u00b7 ${d.frequency || ""} (${displayStatus(d.status || "active")})`;
    if (d.type === "lab") return `${d.biomarker || ""}: ${d.value ?? "-"} ${d.unit || ""}`;
    if (d.type === "visit") return `${displayVisitCategory(d.category || "visit")} \u00b7 ${d.clinic || ""}`;
    if (d.type === "flare") {
      const hbi = computeHBI(d);
      const parts = [];
      if (hbi !== null) parts.push(`HBI ${hbi}`);
      if (d.stools_per_day !== undefined && d.stools_per_day !== "") parts.push(`${d.stools_per_day} deposiciones`);
      if (d.bristol_scale) parts.push(`Bristol ${d.bristol_scale}`);
      if (d.creon_units) parts.push(`Creon ${d.creon_units}`);
      return parts.join(" \u00b7 ") || "Registro de síntomas";
    }
    return "";
  }

  openSummarySection(tab, subFilter = "all") {
    this.activeTab = tab;
    this.subFilter = subFilter;
    this.selectedPath = null;
    this.render();
  }

  createStatCard(parent, label, value, sub, icon, category, tab, subFilter = "all") {
    const box = parent.createEl("button", {
      cls: "hd-stat-card hd-stat-compact hd-stat-action",
      attr: { type: "button", title: `Abrir ${label.toLowerCase()}` }
    });
    const heading = box.createSpan({ cls: "hd-stat-compact-heading" });
    const iconEl = heading.createSpan({ cls: `hd-stat-icon hd-stat-icon-${category}`, attr: { "aria-hidden": "true" } });
    setIcon(iconEl, icon);
    heading.createSpan({ text: value, cls: "hd-stat-val" });
    box.createSpan({ text: label, cls: "hd-stat-label" });
    if (sub) box.createSpan({ text: sub, cls: "hd-stat-sub hd-stat-date" });
    box.addEventListener("click", () => this.openSummarySection(tab, subFilter));
  }
}


function renderSummaryChart(source, el) {
  let data;
  try { data = JSON.parse(source); } catch (_) { el.setText("Gráfico no disponible: datos inválidos."); return; }
  const points = Array.isArray(data.points) ? data.points.filter(p => typeof p.value === "number" && Number.isFinite(p.value) && /^\d{4}-\d{2}-\d{2}$/.test(p.date) && Number.isFinite(Date.parse(p.date))).sort((a,b)=>Date.parse(a.date)-Date.parse(b.date)) : [];
  if (points.length < 2) { el.setText("Datos insuficientes para graficar."); return; }
  const wrap = el.createDiv({cls:"hd-summary-chart"});
  const svg = el.ownerDocument.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 640 300");
  svg.setAttribute("role","img");
  svg.setAttribute("aria-label","Evolución de "+String(data.name || "")+" ("+String(data.unit || "")+")");
  wrap.appendChild(svg);
  const add = (tag,attrs,label) => { const n=el.ownerDocument.createElementNS("http://www.w3.org/2000/svg",tag); for(const [k,v] of Object.entries(attrs)) n.setAttribute(k,String(v)); if(label!==undefined)n.textContent=label; svg.appendChild(n); return n; };
  const bounds=points.flatMap(p=>[p.value,p.min,p.max].filter(Number.isFinite));
  let lo=Math.min(...bounds),hi=Math.max(...bounds); const pad=(hi-lo||Math.max(Math.abs(hi),1))*0.08;lo-=pad;hi+=pad;
  const t0=Date.parse(points[0].date),t1=Date.parse(points[points.length-1].date);
  const x=p=>64+(t1===t0?0.5:(Date.parse(p.date)-t0)/(t1-t0))*552;
  const y=v=>244-(v-lo)/(hi-lo)*206;
  const fmt=v=>Number(v.toPrecision(5)).toString();
  const fixed=points.every(p=>Number.isFinite(p.min)&&Number.isFinite(p.max)&&p.min<=p.max&&p.min===points[0].min&&p.max===points[0].max);
  if(fixed)add("rect",{x:64,y:y(points[0].max),width:552,height:y(points[0].min)-y(points[0].max),fill:"#22c55e","fill-opacity":0.14});
  for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4;add("line",{x1:64,y1:y(v),x2:616,y2:y(v),stroke:"currentColor","stroke-opacity":0.16});add("text",{x:58,y:y(v)+4,"text-anchor":"end","font-size":12,fill:"currentColor"},fmt(v));}
  add("text",{x:64,y:18,"font-size":13,fill:"currentColor"},String(data.unit||""));
  add("line",{x1:64,y1:244,x2:616,y2:244,stroke:"currentColor","stroke-opacity":0.6});
  for(const frac of (t0===t1?[0.5]:[0,0.5,1])){const t=t0+(t1-t0)*frac;add("text",{x:64+552*frac,y:266,"text-anchor":frac===0?"start":frac===1?"end":"middle","font-size":12,fill:"currentColor"},new Date(t).toISOString().slice(0,10));}
  if(t0!==t1)add("polyline",{points:points.map(p=>x(p)+","+y(p.value)).join(" "),fill:"none",stroke:"#2685d9","stroke-width":2.5});
  for(const p of points){
    if(!fixed){for(const v of [p.min,p.max])if(Number.isFinite(v))add("line",{x1:x(p)-5,x2:x(p)+5,y1:y(v),y2:y(v),stroke:"#22a060","stroke-width":2});}
    const dot=add("circle",{cx:x(p),cy:y(p.value),r:3.5,fill:"#2685d9"});const title=el.ownerDocument.createElementNS("http://www.w3.org/2000/svg","title");title.textContent=p.date+" · "+p.value+" "+String(data.unit||"");dot.appendChild(title);
  }
  wrap.createDiv({cls:"hd-summary-chart-caption",text:fixed?"Verde: intervalo de referencia común documentado.":"Marcas verdes: límites documentados de cada medición, cuando existen."});
  wrap.createDiv({cls:"hd-summary-chart-caption",text:"Azul: resultados numéricos. "+points.length+" mediciones; consultar la tabla para los valores exactos."});
}

class DoctorSummaryModal extends Modal {
  constructor(app, plugin, items) {
    super(app);
    this.plugin = plugin;
    this.items = items;
    const defaultDays = Number(this.plugin.settings.summaryDefaultDays ?? 90);
    this.rangePreset = defaultDays > 0 ? String(defaultDays) : "all";
    this.fromDate = defaultDays > 0 ? daysAgoISO(defaultDays) : "";
    this.toDate = todayISO();
    this.conditionScope = "all";
    this.includeActiveMeds = true;
    this.includeStoppedMeds = true;
    this.includeLabs = true;
    this.includeReferrals = true;
    this.includeVisits = true;
    this.includeFlares = true;
    this.includeQuestions = true;
    this.reportMode = "consultation";
    this.includeBackground = true;
    this.includeCharts = true;
  }

  onOpen() {
    this.renderForm();
  }

  renderForm() {
    const { contentEl } = this;
    contentEl.empty();

    contentEl.addClass("hd-summary-modal");
    contentEl.createEl("h2", { text: "Exportar resumen médico" });
    new Setting(contentEl).setName("Modalidad").addDropdown(d => {
      d.addOption("consultation","Consulta médica").addOption("emergency","Emergencia").addOption("complete","Historia integral").addOption("labs","Laboratorio").setValue(this.reportMode).onChange(v => {
        this.reportMode=v;
        this.includeBackground=v!=="labs";
        this.includeActiveMeds=v!=="labs";
        this.includeStoppedMeds=v==="complete"||v==="consultation";
        this.includeLabs=v!=="emergency";
        this.includeCharts=v!=="emergency";
        this.includeReferrals=v==="complete"||v==="consultation";
        this.includeVisits=this.includeReferrals;
        this.includeFlares=this.includeReferrals;
        this.includeQuestions=v==="consultation";
        if(v==="complete"||v==="emergency"){this.rangePreset="all";this.fromDate="";}
        this.renderForm();
      });
    });
    new Setting(contentEl).setName("Incluir antecedentes y CIE-10").addToggle(t=>t.setValue(this.includeBackground).onChange(v=>this.includeBackground=v));
    new Setting(contentEl).setName("Incluir gráficos de laboratorio").addToggle(t=>t.setValue(this.includeCharts).onChange(v=>this.includeCharts=v));

    const pills = contentEl.createDiv({ cls: "hd-pills" });
    const presets = [
      ["30", "Últimos 30 días"],
      ["90", "Últimos 3 meses"],
      ["180", "Últimos 6 meses"],
      ["365", "Últimos 12 meses"],
      ["all", "Todo el historial"]
    ];
    for (const [val, label] of presets) {
      const btn = pills.createEl("button", {
        text: label,
        cls: `hd-pill ${this.rangePreset === val ? "is-active" : ""}`
      });
      btn.addEventListener("click", () => {
        this.rangePreset = val;
        this.fromDate = val === "all" ? "" : daysAgoISO(Number(val));
        this.toDate = todayISO();
        this.renderForm();
      });
    }

    new Setting(contentEl)
      .setName("Desde")
      .setDesc("Dejá en blanco para no limitar la fecha de inicio")
      .addText((t) => {
        t.inputEl.type = "date";
        t.setValue(this.fromDate);
        t.onChange((v) => {
          this.fromDate = v;
          this.rangePreset = "custom";
        });
      });

    new Setting(contentEl)
      .setName("Hasta")
      .addText((t) => {
        t.inputEl.type = "date";
        t.setValue(this.toDate);
        t.onChange((v) => {
          this.toDate = v;
          this.rangePreset = "custom";
        });
      });

    new Setting(contentEl)
      .setName("Filtro de condiciones")
      .addDropdown((d) => {
        d.addOption("all", "Todas las condiciones");
        for (const t of getConfiguredTracks(this.plugin.settings)) d.addOption(t.id, displayTrackLabel(t.label));
        d.setValue(this.conditionScope)
          .onChange((v) => (this.conditionScope = v));
      });

    new Setting(contentEl)
      .setName("Incluir medicación activa")
      .addToggle((tg) => tg.setValue(this.includeActiveMeds).onChange((v) => (this.includeActiveMeds = v)));

    new Setting(contentEl)
      .setName("Incluir medicación suspendida (en el período)")
      .addToggle((tg) => tg.setValue(this.includeStoppedMeds).onChange((v) => (this.includeStoppedMeds = v)));

    new Setting(contentEl)
      .setName("Incluir resultados de laboratorio (en el período)")
      .addToggle((tg) => tg.setValue(this.includeLabs).onChange((v) => (this.includeLabs = v)));

    new Setting(contentEl)
      .setName("Incluir derivaciones pendientes")
      .addToggle((tg) => tg.setValue(this.includeReferrals).onChange((v) => (this.includeReferrals = v)));

    new Setting(contentEl)
      .setName("Incluir consultas y epicrisis (en el período)")
      .addToggle((tg) => tg.setValue(this.includeVisits).onChange((v) => (this.includeVisits = v)));

    new Setting(contentEl)
      .setName("Incluir crisis y síntomas (en el período)")
      .addToggle((tg) => tg.setValue(this.includeFlares).onChange((v) => (this.includeFlares = v)));

    new Setting(contentEl)
      .setName("Agregar sección 'Preguntas para el médico'")
      .addToggle((tg) => tg.setValue(this.includeQuestions).onChange((v) => (this.includeQuestions = v)));

    const footer = contentEl.createDiv({ cls: "hd-modal-footer" });
    const cancelBtn = footer.createEl("button", { text: "Cancelar", cls: "hd-btn-secondary" });
    cancelBtn.addEventListener("click", () => this.close());

    const options = () => ({
      fromDate:this.fromDate,toDate:this.toDate,conditionScope:this.conditionScope,reportMode:this.reportMode,
      includeBackground:this.includeBackground,includeCharts:this.includeCharts,includeActiveMeds:this.includeActiveMeds,
      includeStoppedMeds:this.includeStoppedMeds,includeLabs:this.includeLabs,includeReferrals:this.includeReferrals,
      includeVisits:this.includeVisits,includeFlares:this.includeFlares,includeQuestions:this.includeQuestions
    });
    const previewBtn = footer.createEl("button",{text:"Vista previa",cls:"hd-btn-primary"});
    previewBtn.addEventListener("click",async()=>{
      previewBtn.disabled=true;
      try {
        if(this.fromDate&&this.toDate&&this.fromDate>this.toDate) throw new Error("El período seleccionado no es válido.");
        const report=await this.plugin.generateDoctorSummary(this.items,{...options(),previewOnly:true});
        new DoctorSummaryPreviewModal(this.app,this.plugin,report).open();
      } catch(e){new Notice(String(e.message||e));} finally {previewBtn.disabled=false;}
    });
  }
}

class DoctorSummaryPreviewModal extends Modal {
  constructor(app,plugin,report){super(app);this.plugin=plugin;this.report=report;this.renderComponent=new Component();}
  async onOpen(){
    this.contentEl.addClass("hd-summary-modal");
    this.contentEl.createEl("h2",{text:"Vista previa del resumen"});
    const buttons=this.contentEl.createDiv({cls:"hd-modal-footer"});
    const save=buttons.createEl("button",{text:"Guardar nota Markdown",cls:Platform.isMobile?"hd-btn-secondary":"hd-btn-primary"});
    save.disabled=true;
    save.addEventListener("click",async()=>{save.disabled=true;try{await this.plugin.saveDoctorSummary(this.report);this.close();}catch(e){new Notice(String(e.message||e));save.disabled=false;}});
    const html=buttons.createEl("button",{text:"Guardar HTML único",cls:Platform.isMobile?"hd-btn-primary":"hd-btn-secondary"});
    const share=buttons.createEl("button",{text:"Compartir HTML",cls:"hd-btn-secondary"});
    const pdf=Platform.isDesktopApp?buttons.createEl("button",{text:"Exportar PDF (Obsidian)",cls:"hd-btn-secondary"}):null;
    html.disabled=true;share.disabled=true;if(pdf)pdf.disabled=true;
    const status=this.contentEl.createDiv({cls:"hd-summary-export-status",attr:{role:"status"}});
    status.setText("HTML: archivo independiente, sin conexión. Compartí solo con destinatarios de confianza.");
        buttons.createEl("button",{text:"Volver",cls:"hd-btn-secondary"}).addEventListener("click",()=>this.close());
    const body=this.contentEl.createDiv({cls:"markdown-rendered hd-summary-preview"});
    this.renderComponent.load();
    try {
      await MarkdownRenderer.render(this.app,this.report.markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, ""),body,this.report.outPath,this.renderComponent);
      save.disabled=false;html.disabled=false;share.disabled=false;if(pdf)pdf.disabled=false;
      const htmlContent=this.plugin.summaryStandaloneHTML(body);
      html.addEventListener("click",async()=>{html.disabled=true;try{const path=await this.plugin.exportSummaryHTML(this.report,body,htmlContent);status.setText("HTML guardado en la bóveda: "+path);new Notice("Informe HTML guardado localmente.");}catch(e){new Notice(String(e.message||e));}finally{html.disabled=false;}});
      share.addEventListener("click",async()=>{
        share.disabled=true;
        try {
          const name=this.report.outPath.split("/").pop().replace(/\.md$/i,".html");
          const file=new File([htmlContent],name,{type:"text/html"});
          const nav=body.ownerDocument.defaultView.navigator;
          if(typeof nav.share==="function" && typeof nav.canShare==="function" && nav.canShare({files:[file]})){
            await nav.share({files:[file],title:"Resumen médico"});
            status.setText("Se abrió el flujo de compartir del dispositivo.");
          }else{
            const path=await this.plugin.exportSummaryHTML(this.report,body,htmlContent);
            status.setText("El dispositivo no permite compartir directamente desde Obsidian. Archivo guardado en "+path+". Usá el administrador de archivos para enviarlo.");
          }
        }catch(e){if(e.name!=="AbortError")new Notice(String(e.message||e));}finally{share.disabled=false;}
      });
      if(pdf)pdf.addEventListener("click",async()=>{pdf.disabled=true;try{await this.plugin.exportSummaryPDF(this.report,body);}catch(e){new Notice(String(e.message||e));}finally{pdf.disabled=false;}});
    }catch(e){body.setText("No se pudo renderizar la vista previa. "+String(e.message||e));save.disabled=true;}
  }
  onClose(){this.renderComponent.unload();this.contentEl.empty();}
}

class AddHealthEntryModal extends Modal {
  constructor(app, plugin, initialType, onCreated) {
    super(app);
    this.plugin = plugin;
    this.onCreated = onCreated;
    this.entryType = initialType || "lab";
    this.selectedFiles = [];
    this.previewEl = null;
    this.state = {
      date: todayISO(),
      condition: [this.plugin.settings.defaultCondition || "general"],
      notes: ""
    };
  }

  onOpen() {
    this.renderForm();
  }

  renderForm() {
    const { contentEl } = this;
    contentEl.empty();

    contentEl.createEl("h2", { text: "Agregar registro de salud" });

    const switchRow = contentEl.createDiv({ cls: "hd-pills" });
    const types = [
      ["lab", "Resultado de laboratorio"],
      ["medication", "Medicamento"],
      ["visit", "Consulta / epicrisis / derivación"],
      ["flare", "Registro de crisis y síntomas"]
    ];
    for (const [id, label] of types) {
      const b = switchRow.createEl("button", {
        text: label,
        cls: `hd-pill ${this.entryType === id ? "is-active" : ""}`
      });
      b.addEventListener("click", () => {
        this.entryType = id;
        this.selectedFiles = [];
        this.state = {
          date: todayISO(),
          condition: [id === "flare" ? "crohns" : (this.plugin.settings.defaultCondition || "general")],
          notes: ""
        };
        this.renderForm();
      });
    }

    const s = this.state;

    if (this.entryType === "lab") {
      new Setting(contentEl)
        .setName("Biomarcador predefinido")
        .setDesc("Completa automáticamente la unidad y el intervalo clínico de referencia")
        .addDropdown((d) => {
          for (const p of BIOMARKER_PRESETS) d.addOption(p.id, p.label);
          d.setValue(s.biomarker || "");
          d.onChange((val) => {
            const preset = BIOMARKER_PRESETS.find((x) => x.id === val);
            if (preset && preset.id) {
              s.biomarker = preset.id;
              s.unit = preset.unit;
              s.ref_min = preset.min;
              s.ref_max = preset.max;
              if (preset.cond) s.condition = [preset.cond];
              this.renderForm();
            }
          });
        });

      new Setting(contentEl).setName("Biomarcador").addText((t) => t.setValue(s.biomarker || "").setPlaceholder("P. ej., F-Calprotectin, CRP, P-Amylase").onChange((v) => { s.biomarker = v; this.updatePreview(); }));
      new Setting(contentEl).setName("Fecha").addText((t) => { t.inputEl.type = "date"; t.setValue(s.date).onChange((v) => { s.date = v; this.updatePreview(); }); });
      new Setting(contentEl).setName("Valor").addText((t) => { t.inputEl.type = "number"; t.inputEl.step = "any"; t.setValue(s.value !== undefined ? String(s.value) : ""); t.onChange((v) => { s.value = v; this.updatePreview(); }); });
      new Setting(contentEl).setName("Unidad").addText((t) => t.setValue(s.unit || "").setPlaceholder("P. ej., mg/kg, mg/L, ukat/L").onChange((v) => { s.unit = v; this.updatePreview(); }));
      new Setting(contentEl).setName("Referencia mínima").addText((t) => { t.inputEl.type = "number"; t.inputEl.step = "any"; t.setValue(s.ref_min !== undefined ? String(s.ref_min) : ""); t.onChange((v) => { s.ref_min = v; this.updatePreview(); }); });
      new Setting(contentEl).setName("Referencia máxima").addText((t) => { t.inputEl.type = "number"; t.inputEl.step = "any"; t.setValue(s.ref_max !== undefined ? String(s.ref_max) : ""); t.onChange((v) => { s.ref_max = v; this.updatePreview(); }); });
    } else if (this.entryType === "medication") {
      s.status = s.status || "active";
      new Setting(contentEl).setName("Nombre del medicamento").addText((t) => t.setPlaceholder("P. ej., adalimumab, Creon 25000, prednisolona").onChange((v) => { s.title = v; this.updatePreview(); }));
      new Setting(contentEl).setName("Dosis").addText((t) => t.setPlaceholder("P. ej., 40 mg o 2 cápsulas por comida").onChange((v) => { s.dose = v; this.updatePreview(); }));
      new Setting(contentEl).setName("Frecuencia").addText((t) => t.setPlaceholder("P. ej., con las comidas; para cálculo automático: Every 2 weeks").onChange((v) => { s.frequency = v; this.updatePreview(); }));
      new Setting(contentEl).setName("Fecha de inicio").addText((t) => { t.inputEl.type = "date"; t.setValue(s.date).onChange((v) => { s.start_date = v; this.updatePreview(); }); });
      new Setting(contentEl).setName("Fecha de próxima dosis / infusión").addText((t) => { t.inputEl.type = "date"; t.onChange((v) => { s.next_dose_date = v; this.updatePreview(); }); });
      new Setting(contentEl).setName("Indicación").addText((t) => t.setPlaceholder("Motivo de la indicación").onChange((v) => { s.indication = v; this.updatePreview(); }));
      s.schedule = Array.isArray(s.schedule) ? s.schedule : [];
      const schedSetting = new Setting(contentEl)
        .setName("Horarios de dosis diarias (opcional)")
        .setDesc("Dividí las dosis, p. ej., 25 mg a la mañana y 75 mg a la noche, para la lista de medicación de hoy");
      renderScheduleEditor(schedSetting.controlEl, s.schedule, s.dose || "", () => {
        this.updatePreview();
      });
    } else if (this.entryType === "visit") {
      s.category = s.category || "visit";
      s.status = s.status || "completed";
      new Setting(contentEl).setName("Título").addText((t) => t.setPlaceholder("P. ej., control de gastroenterología").onChange((v) => { s.title = v; this.updatePreview(); }));
      new Setting(contentEl).setName("Categoría").addDropdown((d) =>
        d.addOption("visit", "Consulta médica")
          .addOption("epicrisis", "Epicrisis de alta")
          .addOption("referral", "Derivación")
          .addOption("exam", "Imágenes / endoscopía")
          .setValue("visit")
          .onChange((v) => { s.category = v; this.updatePreview(); })
      );
      new Setting(contentEl).setName("Fecha").addText((t) => { t.inputEl.type = "date"; t.setValue(s.date).onChange((v) => { s.date = v; this.updatePreview(); }); });
      new Setting(contentEl).setName("Clínica / hospital").addText((t) => t.setPlaceholder("P. ej., servicio de gastroenterología").onChange((v) => { s.clinic = v; this.updatePreview(); }));
      new Setting(contentEl).setName("Profesional médico").addText((t) => t.setPlaceholder("Opcional").onChange((v) => { s.doctor = v; this.updatePreview(); }));
      new Setting(contentEl).setName("Estado").addDropdown((d) =>
        d.addOption("completed", "Completada")
          .addOption("sent", "Enviada (derivación)")
          .addOption("booked", "Con turno")
          .setValue("completed")
          .onChange((v) => { s.status = v; this.updatePreview(); })
      );
      new Setting(contentEl).setName("Resumen breve").addText((t) => t.setPlaceholder("Información principal").onChange((v) => { s.summary = v; this.updatePreview(); }));
    } else if (this.entryType === "flare") {
      s.wellbeing = 0;
      s.pain_score = 0;
      s.bristol_scale = 4;
      s.stools_per_day = 2;
      new Setting(contentEl).setName("Fecha").addText((t) => { t.inputEl.type = "date"; t.setValue(s.date).onChange((v) => { s.date = v; this.updatePreview(); }); });
      new Setting(contentEl).setName("Etiqueta / título").addText((t) => t.setPlaceholder("P. ej., control matutino o dolor después de comer").onChange((v) => { s.title = v; this.updatePreview(); }));
      new Setting(contentEl).setName("Deposiciones en 24 h").addText((t) => { t.inputEl.type = "number"; t.setValue("2").onChange((v) => { s.stools_per_day = v; this.updatePreview(); }); });
      new Setting(contentEl).setName("Escala de heces de Bristol (1-7)").addDropdown((d) =>
        d.addOption("1", "1 - Bolitas duras separadas")
          .addOption("2", "2 - Forma alargada con grumos")
          .addOption("3", "3 - Forma alargada con grietas")
          .addOption("4", "4 - Lisa y de consistencia normal")
          .addOption("5", "5 - Trozos blandos")
          .addOption("6", "6 - Pastosa / líquida")
          .addOption("7", "7 - Diarrea acuosa")
          .setValue("4")
          .onChange((v) => { s.bristol_scale = Number(v); this.updatePreview(); })
      );
      new Setting(contentEl).setName("Dolor abdominal (HBI 0-3)").addDropdown((d) =>
        d.addOption("0", "0 - Ninguno")
          .addOption("1", "1 - Leve")
          .addOption("2", "2 - Moderado")
          .addOption("3", "3 - Intenso")
          .setValue("0")
          .onChange((v) => { s.pain_score = Number(v); this.updatePreview(); })
      );
      new Setting(contentEl).setName("Bienestar general (HBI 0-4)").addDropdown((d) =>
        d.addOption("0", "0 - Muy bien")
          .addOption("1", "1 - Regular")
          .addOption("2", "2 - Mal")
          .addOption("3", "3 - Muy mal")
          .addOption("4", "4 - Pésimo")
          .setValue("0")
          .onChange((v) => { s.wellbeing = Number(v); this.updatePreview(); })
      );
      new Setting(contentEl).setName("Despertares nocturnos / sangre").addToggle((tg) => tg.setValue(false).onChange((v) => { s.nocturnal_stools = v; this.updatePreview(); }));
      new Setting(contentEl).setName("Creon / unidades de enzimas").addText((t) => t.setPlaceholder("P. ej., 2 x 25000 UI con el almuerzo").onChange((v) => { s.creon_units = v; this.updatePreview(); }));
      new Setting(contentEl).setName("Posibles desencadenantes / comidas").addText((t) => t.setPlaceholder("P. ej., comida rica en grasas, estrés, fibra").onChange((v) => { s.triggers = v; this.updatePreview(); }));
    }

    renderCie10Field(contentEl,this.app,this.plugin,s,async rows=>{
      Object.assign(s,cie10FieldsForRows(rows));
      this.updatePreview();
    });

    const attSetting = new Setting(contentEl)
      .setName("Archivos adjuntos (PDF / imagen)")
      .setDesc(`Se guarda localmente en ${this.plugin.settings.attachmentsFolder || "Health/Attachments"}`);
    const fileInput = attSetting.controlEl.createEl("input", {
      attr: { type: "file", accept: ".pdf,image/*,.doc,.docx,.txt", multiple: "multiple" }
    });
    fileInput.addEventListener("change", (e) => {
      this.selectedFiles = Array.from(e.target.files || []);
      this.updatePreview();
    });

    const condSetting = new Setting(contentEl)
      .setName("Condiciones")
      .setDesc("Tocá para asignar una o más condiciones");
    renderTrackMultiPicker(condSetting.controlEl, this.plugin.settings, s.condition, (selectedList) => {
      s.condition = selectedList;
      this.updatePreview();
    });

    new Setting(contentEl).setName("Notas").addTextArea((t) => t.setPlaceholder("Detalles adicionales...").onChange((v) => { s.notes = v; this.updatePreview(); }));

    const previewDetails = contentEl.createEl("details");
    previewDetails.createEl("summary", { text: "Vista previa de YAML y Markdown" });
    this.previewEl = previewDetails.createDiv({ cls: "hd-preview-box" });
    this.updatePreview();

    const footer = contentEl.createDiv({ cls: "hd-modal-footer" });
    const saveBtn = footer.createEl("button", { text: "Crear nota", cls: "hd-btn-primary" });
    saveBtn.addEventListener("click", async () => {
      const createdPath = await this.createNote();
      this.close();
      if (this.onCreated) await this.onCreated(createdPath);
    });
  }

  buildFrontmatterObj(attachmentLinks) {
    const fm=this.buildBaseFrontmatterObj(attachmentLinks);
    return Object.assign(fm,cie10FieldsForRows(cie10EditableRows(this.state)));
  }

  buildBaseFrontmatterObj(attachmentLinks) {
    const s = this.state;
    const condList = normalizeConditionList(s.condition, this.plugin.settings);
    if (this.entryType === "lab") {
      return {
        type: "lab",
        biomarker: s.biomarker || "Lab",
        date: s.date,
        value: s.value !== undefined && s.value !== "" ? Number(s.value) : "",
        unit: s.unit || "",
        ref_min: s.ref_min !== undefined && s.ref_min !== "" ? Number(s.ref_min) : "",
        ref_max: s.ref_max !== undefined && s.ref_max !== "" ? Number(s.ref_max) : "",
        condition: condList,
        attachments: attachmentLinks
      };
    }
    if (this.entryType === "medication") {
      return {
        type: "medication",
        title: s.title || "Medication",
        dose: s.dose || "",
        frequency: s.frequency || "",
        status: s.status || "active",
        start_date: s.start_date || s.date,
        next_dose_date: s.next_dose_date || "",
        indication: s.indication || "",
        schedule: Array.isArray(s.schedule) ? s.schedule.filter((x) => (x.label || "").trim() || (x.dose || "").trim()) : [],
        condition: condList,
        attachments: attachmentLinks
      };
    }
    if (this.entryType === "flare") {
      const fm = {
        type: "flare",
        title: s.title || "Symptom & Flare Check",
        date: s.date,
        condition: condList,
        stools_per_day: s.stools_per_day !== undefined && s.stools_per_day !== "" ? Number(s.stools_per_day) : "",
        bristol_scale: s.bristol_scale !== undefined ? Number(s.bristol_scale) : "",
        pain_score: s.pain_score !== undefined ? Number(s.pain_score) : "",
        wellbeing: s.wellbeing !== undefined ? Number(s.wellbeing) : "",
        nocturnal_stools: Boolean(s.nocturnal_stools),
        creon_units: s.creon_units || "",
        triggers: s.triggers || "",
        attachments: attachmentLinks
      };
      const hbi = computeHBI(fm);
      if (hbi !== null) fm.hbi_score = hbi;
      return fm;
    }
    return {
      type: "visit",
      category: s.category || "visit",
      title: s.title || "Clinical Note",
      date: s.date,
      clinic: s.clinic || "",
      doctor: s.doctor || "",
      status: s.status || "completed",
      summary: s.summary || "",
      condition: condList,
      attachments: attachmentLinks
    };
  }

  updatePreview() {
    if (!this.previewEl) return;
    const fakeLinks = this.selectedFiles.map((f) => `[[${f.name}]]`);
    const fm = this.buildFrontmatterObj(fakeLinks);
    this.previewEl.setText(buildNoteMarkdown(fm, this.state.notes));
  }

  async createNote() {
    const base = normalizePath(this.plugin.settings.baseFolder || "Health");
    const s = this.state;
    let subFolder = "Visits";
    let baseTitle = "Clinical Note";
    let fileName = "";

    if (this.entryType === "lab") {
      subFolder = "Labs";
      baseTitle = s.biomarker || "Lab";
      fileName = `${s.date} - ${sanitizeFilename(baseTitle)}.md`;
    } else if (this.entryType === "medication") {
      subFolder = "Medications";
      baseTitle = s.title || "Medication";
      fileName = `${sanitizeFilename(baseTitle)}.md`;
    } else if (this.entryType === "flare") {
      subFolder = "Flares";
      baseTitle = s.title || "Symptom Check";
      fileName = `${s.date} - ${sanitizeFilename(baseTitle)}.md`;
    } else {
      subFolder = "Visits";
      baseTitle = s.title || "Clinical Note";
      fileName = `${s.date} - ${sanitizeFilename(baseTitle)}.md`;
    }

    const attachmentLinks = [];
    for (const f of this.selectedFiles) {
      const saved = await this.plugin.saveAttachmentFile(f, baseTitle);
      if (saved) attachmentLinks.push(saved);
    }

    const folderPath = normalizePath(`${base}/${subFolder}`);
    await this.plugin.ensureFolder(folderPath);

    let fullPath = normalizePath(`${folderPath}/${fileName}`);
    let counter = 2;
    while (this.app.vault.getAbstractFileByPath(fullPath)) {
      const stem = fileName.replace(/\.md$/, "");
      fullPath = normalizePath(`${folderPath}/${stem} ${counter}.md`);
      counter++;
    }

    const fm = this.buildFrontmatterObj(attachmentLinks);
    const content = buildNoteMarkdown(fm, s.notes);
    await this.app.vault.create(fullPath, content);

    if (this.plugin.settings.mirrorToDailyNote) {
      const noteName = fullPath.split("/").pop().replace(/\.md$/, "");
      await this.plugin.mirrorToDailyNote(`[[${noteName}]] (${this.entryType})`);
    }

    new Notice(`Se creó ${fileName}`);
    return fullPath;
  }
}

class HistoriaClinicaSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName("Clasificación internacional CIE-10").setHeading();
    cie10OfficialLinks(containerEl);
    new Setting(containerEl).setName("Descargar e instalar CIE-10 OMS").setDesc("Descarga únicamente el ZIP público oficial; no transmite datos clínicos. Convierte los códigos y títulos a un índice JSON local, sin alterar sus denominaciones.").addButton(b=>b.setButtonText("Instalar").onClick(async()=>{
      b.setDisabled(true);
      try{
        const response=await requestUrl({url:CIE10_ZIP_URL,method:"GET"});
        const raw=await cie10ExtractZIP(response.arrayBuffer);
        const count=await cie10InstallOfficial(this.plugin,raw);
        new Notice("Catálogo OMS instalado: "+count+" códigos.");
      }catch(e){new Notice("No se pudo instalar automáticamente: "+String(e.message||e)+". Usá la importación XML.");}
      finally{b.setDisabled(false);}
    }));
    const catalogSetting=new Setting(containerEl).setName("Importar JSON o ClaML OMS 2019").setDesc("Seleccioná un JSON compatible o un XML oficial. El complemento utiliza exclusivamente el índice JSON local para buscar. No se modifica el catálogo anterior.");
    const catalogInput=catalogSetting.controlEl.createEl("input",{attr:{type:"file",accept:".json,.xml,.claml"}});
    catalogInput.addEventListener("change",async()=>{
      const file=catalogInput.files?.[0];if(!file)return;
      catalogInput.disabled=true;
      try{
        const raw=await file.text();
        const count=/\.json$/i.test(file.name)?await cie10InstallJSON(this.plugin,raw):await cie10InstallOfficial(this.plugin,raw);
        new Notice("Catálogo JSON local instalado: "+count+" códigos. Procedencia declarada por el usuario.");
      }catch(e){new Notice(String(e.message||e));}finally{catalogInput.disabled=false;catalogInput.value="";}
    });
    new Setting(containerEl).setName("Otras clasificaciones oficiales").setHeading();
    const terminologyLinks=containerEl.createDiv({cls:"hd-cie10-help"});
    terminologyLinks.createEl("a",{text:"CIE-11 OMS — navegador en español (2026-01)",href:"https://icd.who.int/browse/2026-01/mms/es",attr:{target:"_blank",rel:"noopener noreferrer"}});
    terminologyLinks.createEl("p",{text:"Consulta externa; aún no se almacenan códigos CIE-11 desde este navegador."});
    terminologyLinks.createEl("a",{text:"SNOMED CT Argentina — navegador y acceso",href:"https://www.argentina.gob.ar/salud/terminologia/navegador-snomed-ct",attr:{target:"_blank",rel:"noopener noreferrer"}});
    terminologyLinks.createEl("p",{text:"Consulta externa. La incorporación local requiere la edición licenciada; no se realizan equivalencias automáticas."});
    new Setting(containerEl).setName("Almacenamiento y carpetas").setHeading();

    new Setting(containerEl)
      .setName("Carpeta del registro de salud")
      .setDesc("Carpeta raíz que contiene las subcarpetas Medications, Labs, Visits y Flares")
      .addText((t) => {
        t.setPlaceholder("Health");
        t.setValue(this.plugin.settings.baseFolder);
        t.onChange(async (v) => {
          this.plugin.settings.baseFolder = v.trim() || "Health";
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Carpeta de archivos adjuntos")
      .setDesc("Carpeta para los PDF, epicrisis y documentos de laboratorio adjuntos")
      .addText((t) => {
        t.setPlaceholder("Health/Attachments");
        t.setValue(this.plugin.settings.attachmentsFolder);
        t.onChange(async (v) => {
          this.plugin.settings.attachmentsFolder = v.trim() || "Health/Attachments";
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Condiciones (separadas por comas)")
      .setDesc("Personalizá los filtros de la parte superior de Historia Clínica. Conservá los nombres existentes para no cambiar sus identificadores (por ejemplo, Crohn's Disease, Pancreatitis, General).")
      .addText((t) => {
        t.setPlaceholder("Crohn's Disease, Pancreatitis, General");
        t.setValue(getConfiguredTracks(this.plugin.settings).map((x) => x.label).join(", "));
        t.onChange(async (v) => {
          const parsed = v.split(",").map((s) => s.trim()).filter(Boolean);
          this.plugin.settings.conditionTracks = parsed.length ? parsed : ["Crohn's Disease", "Pancreatitis", "General"];
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Condición predeterminada")
      .setDesc("Condición seleccionada por defecto al crear registros")
      .addDropdown((d) => {
        for (const t of getConfiguredTracks(this.plugin.settings)) d.addOption(t.id, displayTrackLabel(t.label));
        d.setValue(this.plugin.settings.defaultCondition || "general");
        d.onChange(async (v) => {
          this.plugin.settings.defaultCondition = v;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl).setName("Exportación del resumen médico").setHeading();

    new Setting(containerEl)
      .setName("Período predeterminado del resumen")
      .setDesc("Intervalo de fechas preseleccionado al abrir la exportación del resumen médico")
      .addDropdown((d) => {
        d.addOption("30", "Últimos 30 días")
          .addOption("90", "Últimos 3 meses (90 días)")
          .addOption("180", "Últimos 6 meses (180 días)")
          .addOption("365", "Últimos 12 meses")
          .addOption("0", "Todo el historial")
          .setValue(String(this.plugin.settings.summaryDefaultDays ?? 90))
          .onChange(async (v) => {
            this.plugin.settings.summaryDefaultDays = Number(v);
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl).setName("Integración con notas diarias").setHeading();

    new Setting(containerEl)
      .setName("Copiar enlaces de registros y notas clínicas a la nota diaria")
      .setDesc("Agrega un enlace a la nota diaria de hoy al crear registros o anotar seguimientos")
      .addToggle((tg) => {
        tg.setValue(Boolean(this.plugin.settings.mirrorToDailyNote));
        tg.onChange(async (v) => {
          this.plugin.settings.mirrorToDailyNote = v;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Carpeta de notas diarias")
      .setDesc("Admite carpetas simples o subcarpetas anidadas con formato AAAA/MM")
      .addText((t) => {
        t.setPlaceholder("Daily Notes");
        t.setValue(this.plugin.settings.dailyNotesFolder);
        t.onChange(async (v) => {
          this.plugin.settings.dailyNotesFolder = v.trim() || "Daily Notes";
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Encabezado de la nota diaria")
      .addText((t) => {
        t.setPlaceholder("## Health Log");
        t.setValue(this.plugin.settings.dailyNoteHeading);
        t.onChange(async (v) => {
          this.plugin.settings.dailyNoteHeading = v.trim() || "## Health Log";
          await this.plugin.saveSettings();
        });
      });
  }
}

module.exports = class HistoriaClinicaPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());

    this.registerMarkdownCodeBlockProcessor("hc-summary-chart", (source, el) => renderSummaryChart(source,el));
    this.addSettingTab(new HistoriaClinicaSettingTab(this.app, this));
    this.registerView(VIEW_TYPE_HISTORIA_CLINICA, (leaf) => new HistoriaClinicaView(leaf, this));

    this.addRibbonIcon("heart-pulse", "Abrir Historia Clínica", () => {
      this.activateView();
    });

    this.addCommand({
      id: "open-health-journal",
      name: "Abrir Historia Clínica",
      callback: () => this.activateView()
    });

    this.addCommand({
      id: "add-health-entry",
      name: "Agregar registro de salud",
      callback: () => {
        new AddHealthEntryModal(this.app, this, "lab", () => this.refreshViews()).open();
      }
    });
  }

  async saveSettings() {
    await this.saveData(this.settings);
    this.refreshViews();
  }

  async refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_HISTORIA_CLINICA)) {
      if (leaf.view instanceof HistoriaClinicaView) {
        await leaf.view.loadData();
        leaf.view.render();
      }
    }
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_HISTORIA_CLINICA)[0];
    if (!leaf) {
      leaf = workspace.getLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE_HISTORIA_CLINICA, active: true });
    }
    workspace.revealLeaf(leaf);
  }

  async ensureFolder(folderPath) {
    const clean = normalizePath(String(folderPath || "").trim());
    if (!clean || clean === "." || clean === "/") return;
    const parts = clean.split("/");
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current);
      }
    }
  }

  async saveAttachmentFile(browserFile, labelPrefix) {
    try {
      const folder = normalizePath(this.settings.attachmentsFolder || "Health/Attachments");
      await this.ensureFolder(folder);
      const buf = await browserFile.arrayBuffer();
      const orig = sanitizeFilename(browserFile.name || "attachment");
      const targetName = `${todayISO()} - ${sanitizeFilename(labelPrefix)} - ${orig}`;
      const targetPath = normalizePath(`${folder}/${targetName}`);
      if (!this.app.vault.getAbstractFileByPath(targetPath)) {
        await this.app.vault.createBinary(targetPath, buf);
      }
      return `[[${targetName}]]`;
    } catch (err) {
      console.error("Historia Clínica attachment error:", err);
      new Notice("No se pudo guardar el archivo adjunto.");
      return null;
    }
  }

  findTodayDailyNote() {
    const base = normalizePath(this.settings.dailyNotesFolder || "Daily Notes");
    const iso = todayISO();
    const root = this.app.vault.getAbstractFileByPath(base);
    if (!(root instanceof TFolder)) return null;

    const search = (folder) => {
      for (const child of folder.children) {
        if (child instanceof TFile && child.extension === "md" && child.basename === iso) {
          return child;
        }
        if (child instanceof TFolder) {
          const found = search(child);
          if (found) return found;
        }
      }
      return null;
    };
    return search(root);
  }

  async mirrorToDailyNote(entryText) {
    const file = this.findTodayDailyNote();
    if (!file) return;
    const heading = (this.settings.dailyNoteHeading || "## Health Log").trim();
    const text = await this.app.vault.read(file);
    const lines = text.split(/\r?\n/);
    const idx = lines.findIndex((l) => l.trim().toLowerCase() === heading.toLowerCase());
    const bullet = `- ${entryText}`;
    if (idx === -1) {
      const sep = text.endsWith("\n") ? "" : "\n";
      await this.app.vault.modify(file, `${text}${sep}\n${heading}\n${bullet}\n`);
    } else {
      lines.splice(idx + 1, 0, bullet);
      await this.app.vault.modify(file, lines.join("\n"));
    }
  }

  async generateDoctorSummary(items, opts = {}) {
    const base = normalizePath(this.settings.baseFolder || "Health");
    const iso = todayISO();
    const reportFolder = normalizePath(`${base}/00_resumen`);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const outPath = normalizePath(`${reportFolder}/${iso} - Resumen medico - ${stamp}.md`);

    const fromDate = opts.fromDate || "";
    const toDate = opts.toDate || "";
    const scope = opts.conditionScope || "all";

    const inRange = (dateStr) => {
      const d = String(dateStr || "");
      if (!d) return !fromDate;
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      return true;
    };

    const inScope = (item) => {
      if (scope === "all") return true;
      const list = normalizeConditionList(item.data.condition, this.settings);
      return list.includes(scope);
    };

    const scoped = items.filter(i => i.data.type !== "medical_summary").filter(inScope);
    // Read explicitly categorized clinical notes, including those without plugin type.
    const extraNotes = [];
    const folders = ["04_internaciones", "05_cirugias", "06_diagnosticos", "09_vacunas"];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const relative = file.path.startsWith(base + "/") ? file.path.slice(base.length + 1) : "";
      if (!relative || !folders.includes(relative.split("/")[0]) || /(?:^|\/)README\.md$/i.test(relative)) continue;
      if (items.some(i => i.path === file.path)) continue;
      const data = { ...(this.app.metadataCache.getFileCache(file)?.frontmatter || {}) };
      if (data.type === "medical_summary") continue;
      const body = (await this.app.vault.cachedRead(file)).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
      const item = { file, path: file.path, name: file.basename, data, body };
      if (scope === "all" || (data.condition && inScope(item))) extraNotes.push(item);
    }
    const allClinical = [...scoped, ...extraNotes];
    const dateOf = i => i.data.fecha_clinica || i.data.date || "";
    const cell = v => String(v ?? "—").replace(/\|/g, "&#124;").replace(/\r?\n/g, " ").trim() || "—";
    const table = (headers, rows) => ["| " + headers.join(" | ") + " |", "| " + headers.map(() => "---").join(" | ") + " |", ...rows.map(row => "| " + row.map(cell).join(" | ") + " |"), ""];
    const numeric = v => typeof v === "number" ? (Number.isFinite(v) ? v : null) : typeof v === "string" && /^[+-]?\d+(?:\.\d+)?$/.test(v.trim()) ? Number(v) : null;
    const spark = values => { const min = Math.min(...values), max = Math.max(...values); return values.map(v => "▁▂▃▄▅▆▇█"[max === min ? 3 : Math.round(7 * (v-min)/(max-min))]).join(""); };
    const sourceLink = i => `[[${i.path}|Registro original]]`;
    const clinicalBody = i => String(i.body || "").trim();
    const detail = i => [sourceLink(i), clinicalBody(i)].filter(Boolean).join("\n\n");
    const activeMeds = scoped.filter((i) => i.data.type === "medication" && i.data.status === "active");
    const unknownMeds = scoped.filter(i => i.data.type === "medication" && !i.data.status);
    const stoppedMeds = scoped.filter((i) => i.data.type === "medication" && i.data.status === "stopped" && inRange(i.data.end_date || i.data.start_date));
    const labs = scoped
      .filter((i) => i.data.type === "lab" && inRange(i.data.date))
      .sort((a, b) => String(b.data.date || "").localeCompare(String(a.data.date || "")));
    const openRefs = scoped.filter((i) => i.data.type === "visit" && i.data.category === "referral" && i.data.status !== "completed");
    const visits = scoped
      .filter((i) => i.data.type === "visit" && inRange(i.data.date))
      .sort((a, b) => String(b.data.date || "").localeCompare(String(a.data.date || "")));
    const flares = scoped
      .filter((i) => i.data.type === "flare" && inRange(i.data.date))
      .sort((a, b) => String(b.data.date || "").localeCompare(String(a.data.date || "")));

    const periodLabel = fromDate ? `${fromDate} a ${toDate || iso}` : `Todo el historial hasta ${toDate || iso}`;
    const lines = [
      "---",
      "type: medical_summary",
      `modalidad: ${JSON.stringify(opts.reportMode || "consultation")}`,
      `fecha_generacion: ${iso}`,
      `periodo_desde: ${JSON.stringify(fromDate)}`,
      `periodo_hasta: ${JSON.stringify(toDate)}`,
      `alcance: ${JSON.stringify(scope)}`,
      `version_plugin: ${JSON.stringify(this.manifest.version)}`,
      "---",
      "",
      `# Resumen médico (${iso})`,
      `**Período:** ${periodLabel} | **Condición:** ${scope === "all" ? "Todas" : formatConditionLabel(scope, this.settings)}`,
      ""
    ];

    if(opts.includeBackground !== false) {
    lines.push("## Clasificaciones CIE-10 documentadas", "Los códigos pueden corresponder a síntomas, hallazgos o diagnósticos. Una asignación propuesta no confirma un diagnóstico.", "");
    const codes = allClinical.flatMap(i => cie10Entries(i.data).map(c => [c.code, c.label, c.status || "Sin verificar", dateOf(i) || "Sin fecha", sourceLink(i)]));
    if (codes.length) lines.push(...table(["Código", "Descripción", "Estado", "Fecha", "Fuente"], codes));
    else lines.push("No se encontraron clasificaciones en los registros incluidos.", "");
    lines.push("## Antecedentes y documentación clínica", "Transcripción de notas categorizadas; no implica confirmación ni vigencia de todos los antecedentes.", "");
    for (const [folder, label] of [["06_diagnosticos","Diagnósticos y antecedentes"],["05_cirugias","Cirugías"],["04_internaciones","Internaciones"],["09_vacunas","Vacunación"]]) {
      const records = allClinical.filter(i => i.path.startsWith(base + "/" + folder + "/"));
      lines.push("### " + label, "");
      if (!records.length) lines.push("Sin registros localizados en este alcance.", "");
      for (const i of records) lines.push("#### " + (i.data.title || i.name), dateOf(i) || "Fecha no documentada", "", detail(i), "");
    }
    lines.push("### Alergias", "");
    const allergies = allClinical.filter(i => /^(allergy|alergia)$/i.test(String(i.data.type || i.data.tipo || "")) || /(?:^|[-_ ])alergias?(?:[-_ .]|$)/i.test(i.name) || i.data.allergies || i.data.alergias);
    if (allergies.length) for (const i of allergies) lines.push("- " + (i.data.title || i.name) + " — " + sourceLink(i), String(i.data.allergies || i.data.alergias || ""), clinicalBody(i), "");
    else lines.push("Sin información identificada por este generador. No equivale a ausencia de alergias.", "");
    }
    if (opts.includeActiveMeds !== false) {
      lines.push(
        "## Medicación activa",
        ...(activeMeds.length
          ? activeMeds.map((m) => `- **${m.data.title || m.name}** \u2014 ${formatScheduleSummary(m.data.schedule) || m.data.dose || ""} (${m.data.frequency || ""}) | Desde: ${m.data.start_date || "-"} | Indicación: ${m.data.indication || "-"}`)
          : ["- Ninguna registrada"]),
        ""
      );
    }

    if (opts.includeActiveMeds !== false && unknownMeds.length) {
      lines.push("## Medicación sin estado documentado (verificar)", ...unknownMeds.map(m => `- ${m.data.title || m.name} — ${sourceLink(m)}`), "");
    }

    if (opts.includeStoppedMeds) {
      lines.push(
        "## Medicación suspendida (en el período)",
        ...(stoppedMeds.length
          ? stoppedMeds.map((m) => `- **${m.data.title || m.name}** \u2014 ${m.data.dose || ""} | ${m.data.start_date || "?"} a ${m.data.end_date || "?"}${m.data.stop_reason ? ` | Motivo: ${m.data.stop_reason}` : ""}`)
          : ["- Ningún registro en el período seleccionado"]),
        ""
      );
    }

    if (opts.includeLabs !== false) {
      lines.push("## Resultados de laboratorio", "");
      const groups = new Map();
      for (const l of labs) {
        const key = JSON.stringify([l.data.biomarker || l.name, l.data.unit || "", l.data.method || l.data.metodo || ""]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(l);
      }
      if (!groups.size) lines.push("Sin registros en el período seleccionado.", "");
      for (const [key, records] of [...groups].sort((a,b) => a[0].localeCompare(b[0], "es"))) {
        const [name, unit, method] = JSON.parse(key);
        lines.push("### " + name + (unit ? " (" + unit + ")" : "") + (method ? " — " + method : ""), "");
        const points = records.map(l => ({ date: dateOf(l), value: numeric(l.data.value), min:numeric(l.data.ref_min), max:numeric(l.data.ref_max) })).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.date) && x.value !== null).sort((a,b)=>a.date.localeCompare(b.date));
        if (opts.includeCharts !== false && points.length >= 2 && unit) {
          lines.push("~~~hc-summary-chart", JSON.stringify({name,unit,points}).replace(/~/g,"\\u007e"), "~~~", "");
        }
        lines.push(...table(["Fecha","Resultado","Unidad","Referencia mínima","Referencia máxima","Fuente"], records.map(l => [dateOf(l),l.data.value,l.data.unit,l.data.ref_min,l.data.ref_max,sourceLink(l)])));
      }
    }

    if (opts.includeReferrals !== false) {
      lines.push(
        "## Derivaciones pendientes",
        ...(openRefs.length
          ? openRefs.map((r) => `- **${r.data.date || "-"}** | ${r.data.title || r.name} (${r.data.clinic || "-"}) \u2014 Estado: *${displayStatus(r.data.status || "sent")}*`)
          : ["- Ninguna"]),
        ""
      );
    }

    if (opts.includeVisits !== false) {
      lines.push(
        "## Consultas y epicrisis",
        ...(visits.length
          ? visits.map((v) => `### ${v.data.date || "Sin fecha"} — ${v.data.title || v.name}\n\nCategoría: ${v.data.category || "Sin especificar"}\n\n${v.data.summary || ""}\n\n${detail(v)}`)
          : ["- Ningún registro en el período seleccionado"]),
        ""
      );
    }

    if (opts.includeFlares) {
      lines.push(
        "## Crisis y síntomas",
        ...(flares.length
          ? flares.map((f) => {
              const hbi = computeHBI(f.data);
              const extras = [
                hbi !== null ? `HBI: ${hbi}` : "",
                f.data.stools_per_day !== undefined && f.data.stools_per_day !== "" ? `Deposiciones/día: ${f.data.stools_per_day}` : "",
                f.data.bristol_scale ? `Bristol: ${f.data.bristol_scale}` : "",
                f.data.creon_units ? `Creon: ${f.data.creon_units}` : "",
                f.data.triggers ? `Desencadenantes: ${f.data.triggers}` : ""
              ].filter(Boolean).join(" | ");
              return `- **${f.data.date || "-"}** | ${f.data.title || "Control de síntomas"} \u2014 ${extras}`;
            })
          : ["- Ningún registro en el período seleccionado"]),
        ""
      );
    }

    if (opts.includeQuestions !== false) {
      lines.push(
        "## Preguntas para el médico",
        "- ",
        ""
      );
    }

    const report={outPath,reportFolder,markdown:lines.join("\n")};
    if(opts.previewOnly)return report;
    return this.saveDoctorSummary(report);
  }


  summaryStandaloneHTML(body) {
    const copy=body.cloneNode(true);
    // Export only inert rendered content: no external requests, scripts or active links.
    for(const n of copy.querySelectorAll("script,iframe,object,embed,link,style,img,video,audio,source,form,input,button,textarea,select,foreignObject,use"))n.remove();
    for(const n of [copy,...copy.querySelectorAll("*")]){
      for(const a of Array.from(n.attributes)){
        if(/^on/i.test(a.name)||/^(href|xlink:href|src|srcset|style|data|action|formaction|poster)$/i.test(a.name))n.removeAttribute(a.name);
      }
    }
    return '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\';"><title>Resumen médico</title><style>@page{size:A4;margin:16mm}*{box-sizing:border-box}body{font:11pt/1.45 system-ui,sans-serif;color:#17232d;background:white;max-width:190mm;margin:0 auto;padding:12px}h1{font-size:23pt;color:#176b60;border-bottom:2px solid #176b60;padding-bottom:10px}h2{font-size:15pt;color:#176b60;margin-top:1.5em}h3{font-size:12pt}h1,h2,h3,h4{break-after:avoid}p,li,td,th{overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;font-size:9pt;margin:10px 0;table-layout:auto}th,td{border:1px solid #d7dfe2;padding:5px;text-align:left}th{background:#edf4f3}thead{display:table-header-group}tr{break-inside:avoid}svg{display:block;width:100%;height:auto;max-width:100%}.hd-summary-chart{break-inside:avoid;margin:12px 0}.hd-summary-chart-caption{font-size:9pt;color:#52616b}a{color:inherit}pre{white-space:pre-wrap;overflow-wrap:anywhere}@media print{body{padding:0;max-width:none}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body>'+copy.innerHTML+'</body></html>';
  }

  async exportSummaryHTML(report,body,htmlContent=this.summaryStandaloneHTML(body)) {
    await this.ensureFolder(report.reportFolder);
    const path=report.outPath.replace(/\.md$/i,".html");
    if(await this.app.vault.adapter.exists(path)){
      if(await this.app.vault.adapter.read(path)===htmlContent)return path;
      throw new Error("Existe un HTML diferente con ese nombre. Generá una nueva vista previa.");
    }
    await this.app.vault.adapter.write(path,htmlContent);
    if(await this.app.vault.adapter.read(path)!==htmlContent)throw new Error("No se pudo verificar el HTML guardado.");
    return path;
  }

  async exportSummaryPDF(report,body) {
    // Android WebView does not expose Electron printing. Provide an offline HTML fallback.
    if(!Platform.isDesktopApp){
      const path=await this.exportSummaryHTML(report,body);
      new Notice("HTML guardado: "+path+". Abrilo en un navegador y elegí Imprimir / Guardar como PDF.");
      return;
    }
    // Use Obsidian's existing PDF export rather than unsupported Electron remote APIs.
    await this.ensureFolder(report.reportFolder);
    const note=await this.app.vault.create(
      report.outPath,
      report.markdown
    ).catch(async err=>{
      const existing=this.app.vault.getAbstractFileByPath(report.outPath);
      if(existing instanceof TFile && await this.app.vault.read(existing)===report.markdown)return existing;
      throw err;
    });
    await this.app.workspace.getLeaf("tab").openFile(note);
    new Notice("Informe Markdown abierto. Usá el menú de la nota → Exportar a PDF. El HTML independiente también está disponible.");
  }

  async saveDoctorSummary(report) {
    await this.ensureFolder(report.reportFolder);
    const existing=this.app.vault.getAbstractFileByPath(report.outPath);
    if(existing && (!(existing instanceof TFile)||await this.app.vault.read(existing)!==report.markdown))throw new Error("Existe un informe diferente con ese nombre.");
    const created=existing||await this.app.vault.create(report.outPath,report.markdown);
    await this.app.workspace.getLeaf("tab").openFile(created);
    new Notice("Se generó el resumen médico sin sobrescribir informes anteriores.");
  }
};

/* nosourcemap */