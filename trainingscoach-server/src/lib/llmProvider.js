"use strict";

/**
 * llmProvider.js — one place that knows how to talk to a language model.
 *
 * The coach route shouldn't care which provider is configured, so this module
 * hides the differences: Anthropic and Gemini have different endpoints, auth
 * headers, request shapes and response shapes. Everything else in the server
 * just calls `callCoachModel()` and gets text back.
 *
 * Choose a provider with LLM_PROVIDER=anthropic|gemini in .env. If it's not
 * set, we auto-detect based on which API key is present — so dropping in a
 * GEMINI_API_KEY is enough to switch.
 */

/**
 * The JSON shape we want back from a full coach consultation. Gemini can
 * enforce this server-side via responseSchema, which is more reliable than
 * asking nicely in the prompt. Anthropic gets the same contract via the
 * system prompt.
 *
 * Callers that want a different shape pass their own `responseSchema` — the
 * session-feedback and schema-proposal calls both do. Leaving this as the
 * fixed schema for every call meant Gemini was told to answer a one-session
 * review with `cardioVoorstel` and `krachtVoorstel` arrays it had no business
 * filling in.
 */
const COACH_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    analyse: { type: "STRING" },
    tips: { type: "ARRAY", items: { type: "STRING" } },
    waarschuwing: { type: "STRING", nullable: true },
    cardioVoorstel: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          dag: { type: "STRING" },
          type: { type: "STRING" },
          invulling: { type: "STRING" },
          // Welke fiets of ondergrond, en — voor een sessie op de slimme
          // trainer — de blokken waar het trainingsbestand van wordt gemaakt.
          // Zonder deze velden in het schema knipt Gemini ze eruit en krijgt
          // de planner alleen de vrije tekst terug.
          fiets: { type: "STRING", nullable: true },
          ondergrond: { type: "STRING", nullable: true },
          blokken: {
            type: "ARRAY",
            nullable: true,
            items: {
              type: "OBJECT",
              properties: {
                soort: { type: "STRING" },
                minuten: { type: "NUMBER", nullable: true },
                pctFtp: { type: "NUMBER", nullable: true },
                pctFtpTot: { type: "NUMBER", nullable: true },
                herhalingen: { type: "NUMBER", nullable: true },
                aanMinuten: { type: "NUMBER", nullable: true },
                uitMinuten: { type: "NUMBER", nullable: true },
                aanPctFtp: { type: "NUMBER", nullable: true },
                uitPctFtp: { type: "NUMBER", nullable: true },
                tekst: { type: "STRING", nullable: true },
              },
              required: ["soort"],
            },
          },
        },
        required: ["dag", "type", "invulling"],
      },
    },
    krachtVoorstel: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          dag: { type: "STRING" },
          schemaDag: { type: "STRING" },
          // Alleen waar als de client zelf om deze dag vroeg. Dan blijft de
          // datum staan, ook als de schemadag een andere vaste weekdag heeft.
          opVerzoek: { type: "BOOLEAN" },
          invulling: { type: "STRING" },
          // Dezelfde getallen als in de invulling, maar los: daarmee zet het
          // krachtloggen de gewichten klaar in plaats van dat je ze in de
          // sportschool uit een zin moet overtikken.
          oefeningen: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                naam: { type: "STRING" },
                sets: { type: "NUMBER", nullable: true },
                herhalingen: { type: "NUMBER", nullable: true },
                gewichtKg: { type: "NUMBER", nullable: true },
              },
              required: ["naam"],
            },
          },
        },
        required: ["dag", "schemaDag", "opVerzoek", "invulling", "oefeningen"],
      },
    },
    // De lange lijn, per week. Alleen gevuld als de coach het blokplan maakt
    // of bijstelt; anders null en blijft het vorige gelden.
    blokplan: {
      type: "OBJECT",
      nullable: true,
      properties: {
        doel: { type: "STRING", nullable: true },
        weken: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              weekVan: { type: "STRING" },
              fase: { type: "STRING" },
              focus: { type: "STRING" },
              cardioUren: { type: "NUMBER", nullable: true },
              krachtSessies: { type: "NUMBER", nullable: true },
              kernsessies: { type: "ARRAY", items: { type: "STRING" } },
              toelichting: { type: "STRING", nullable: true },
              // De trainingen van die week over de dagen verdeeld, zodat de
              // planning ook verder vooruit per dag laat zien wat er komt.
              dagen: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    dag: { type: "STRING" },
                    discipline: { type: "STRING" },
                    titel: { type: "STRING" },
                    kort: { type: "STRING", nullable: true },
                  },
                  required: ["dag", "discipline", "titel"],
                },
              },
            },
            required: ["weekVan", "fase", "focus", "kernsessies", "dagen"],
          },
        },
      },
      required: ["weken"],
    },
  },
  required: ["analyse", "tips", "cardioVoorstel", "krachtVoorstel"],
};

const STANDAARD_MODEL = { gemini: "gemini-3-flash-preview", anthropic: "claude-sonnet-4-6" };
const SLEUTEL = { gemini: "GEMINI_API_KEY", anthropic: "ANTHROPIC_API_KEY" };

/** De modelnaam zegt al bij wie hij hoort, dus dat hoeft niet apart bewaard. */
function providerVan(model) {
  if (/^claude-[\w.-]+$/.test(model || "")) return "anthropic";
  if (/^gemini-[\w.-]+$/.test(model || "")) return "gemini";
  return null;
}

/** Een coachinstelling uit de app, of null zonder database of kolom. */
function instelling(kolom) {
  try {
    const { db } = require("../db/db");
    return db.prepare("SELECT * FROM coach_automation WHERE id = 1").get()?.[kolom] ?? null;
  } catch {
    return null;
  }
}

/**
 * Het model dat in de app gekozen is. Hoort er geen sleutel meer bij, dan telt
 * de keuze niet: een coach op het standaardmodel is beter dan geen coach.
 */
function gekozenModel() {
  const model = instelling("model");
  const provider = providerVan(model);
  return provider && process.env[SLEUTEL[provider]] ? model : null;
}

function modelUitEnv(provider) {
  return process.env[provider === "gemini" ? "GEMINI_MODEL" : "ANTHROPIC_MODEL"] || STANDAARD_MODEL[provider];
}

function resolveProvider() {
  return providerVan(gekozenModel()) || providerUitEnv();
}

function huidigModel(provider) {
  return gekozenModel() || modelUitEnv(provider);
}

function providerUitEnv() {
  const explicit = (process.env.LLM_PROVIDER || "").trim().toLowerCase();
  if (explicit) {
    if (!["anthropic", "gemini"].includes(explicit)) {
      throw new Error(`Onbekende LLM_PROVIDER "${explicit}" — kies 'anthropic' of 'gemini'.`);
    }
    return explicit;
  }
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  throw new Error(
    "Geen API-sleutel gevonden. Zet GEMINI_API_KEY of ANTHROPIC_API_KEY in .env (zie .env.example)."
  );
}

/** Modellen verdwijnen na een tijd; zeg dan wat je eraan doet. */
function foutmelding(response, data, model, naam) {
  if (response.status === 404) {
    return `Het model ${model} is niet (meer) beschikbaar. Kies een ander bij Instellingen › Model van de coach.`;
  }
  return data?.error?.message || `${naam} API gaf status ${response.status}`;
}

/* ------------------------------- Anthropic ------------------------------ */

/**
 * Gemini's schemadialect omzetten naar het JSON Schema dat Anthropic wil.
 *
 * Beide beschrijven hetzelfde, maar Gemini schrijft types in hoofdletters en
 * markeert optionele velden met `nullable`. Eén contract op twee plekken
 * onderhouden is precies hoe die twee uit elkaar gaan lopen, dus er is er één
 * en deze functie vertaalt hem.
 */
function naarJsonSchema(schema) {
  if (!schema || typeof schema !== "object") return schema;
  const type = String(schema.type || "").toLowerCase();
  const uit = {};

  if (type === "object") {
    uit.type = "object";
    uit.properties = Object.fromEntries(
      Object.entries(schema.properties || {}).map(([k, v]) => [k, naarJsonSchema(v)])
    );
    if (schema.required) uit.required = schema.required;
    // Alles wat niet in het contract staat hoort er niet in te zitten.
    uit.additionalProperties = false;
    if (schema.nullable) uit.type = ["object", "null"];
  } else if (type === "array") {
    uit.type = schema.nullable ? ["array", "null"] : "array";
    uit.items = naarJsonSchema(schema.items);
  } else {
    // Een nullable veld wordt een unie, want JSON Schema kent geen `nullable`.
    uit.type = schema.nullable ? [type, "null"] : type;
  }
  return uit;
}

/**
 * Anthropic, met het antwoord afgedwongen via tool-use.
 *
 * Zonder dit was deze route zwakker dan de Gemini-route: die laat Google het
 * JSON server-side afdwingen, terwijl hier alleen de prompt erom vroeg. Een
 * antwoord dat niet parste viel terug op ruwe tekst, en dan verdwijnen de
 * cardio- en krachtvoorstellen uit de planner zonder dat iemand ziet waarom.
 *
 * Een tool met `tool_choice` erop vastgezet is Anthropics manier om hetzelfde
 * te garanderen: het model mág niets anders dan dat schema invullen. De
 * ingevulde waarden gaan er als JSON-tekst weer uit, zodat de aanroeper geen
 * verschil merkt tussen de twee providers.
 */
/**
 * Het uitvoerbudget per aanroep. Standaard rekenen we het uit (zie hieronder
 * per provider), maar je kunt het zelf vastzetten: in de app bij Instellingen
 * › Automatische planning, of met COACH_MAX_OUTPUT_TOKENS in .env. De app gaat
 * voor, want daar kun je het aanpassen zonder herstart. Een onzinwaarde (tekst,
 * nul, negatief) wordt genegeerd; boven 64000 wordt het afgekapt, want meer
 * kan geen van beide providers in één antwoord teruggeven.
 */
const MAX_INSTELBAAR = 64000;
function geldig(waarde) {
  const n = Math.floor(Number(waarde));
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_INSTELBAAR) : null;
}
function uitvoerBudget(berekend) {
  return geldig(instelling("max_output_tokens")) ?? geldig(process.env.COACH_MAX_OUTPUT_TOKENS) ?? berekend;
}

async function callAnthropic({ systemPrompt, userContent, maxTokens, responseSchema }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY ontbreekt in .env.");
  const model = huidigModel("anthropic");

  // De aanroepers kiezen hun `maxTokens` op het verhaal dat ze terugverwachten
  // — de analyse en de tips. Maar met een afgedwongen schema komt het hele
  // antwoord uit één tokenbudget, en de voorstellen staan achteraan. Een
  // weekplanning die aan de analyse zelf al 700 tokens kwijt is, viel daardoor
  // precies vóór `cardioVoorstel` stil: analyse en tips kwamen netjes binnen,
  // de planner kreeg lege lijsten en niemand zag waaraan dat lag. Gemini had
  // dat probleem niet omdat die hieronder al ruimer werd bemeten.
  //
  // Je betaalt alleen voor wat er daadwerkelijk uitkomt, dus de ruimte kost
  // niets zolang het antwoord kort blijft. 4000 bleek te krap sinds de coach
  // per oefening ook sets en gewichten teruggeeft: een volle week liep ertegen
  // aan. Vandaar 8000 als ondergrens.
  //
  // Modellen na de 4-reeks denken eerst na, en dat gaat van hetzelfde budget af.
  const vastTeZetten = /^claude-[a-z]+-4(-|$)/.test(model);
  const outputBudget = uitvoerBudget(vastTeZetten ? Math.max(maxTokens * 4, 8000) : Math.max(maxTokens * 8, 16000));

  const body = {
    model,
    max_tokens: outputBudget,
    system: systemPrompt,
    messages: [{ role: "user", content: userContent }],
  };

  if (responseSchema) {
    body.tools = [
      {
        name: "antwoord",
        description: "Geef je antwoord volgens dit schema. Gebruik altijd deze tool.",
        input_schema: naarJsonSchema(responseSchema),
      },
    ];
    // Nieuwere modellen weigeren een vastgezette tool met een foutmelding. Daar
    // vragen we het in de opdracht; komt het antwoord toch als tekst, dan leest
    // de aanroeper dezelfde JSON daaruit.
    if (vastTeZetten) {
      body.tool_choice = { type: "tool", name: "antwoord" };
    } else {
      body.tool_choice = { type: "auto" };
      body.system = `${systemPrompt} Lever je antwoord af door de tool "antwoord" precies één keer aan te roepen, zonder tekst eromheen.`;
    }
  }

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });

  const data = await response.json();
  if (!response.ok || !data.content) {
    throw new Error(foutmelding(response, data, model, "Anthropic"));
  }

  if (data.stop_reason === "refusal") {
    throw new Error(`${model} wilde deze vraag niet beantwoorden. Stel hem anders, of kies een ander model bij Instellingen › Model van de coach.`);
  }

  // Een afgekapt antwoord is erger dan geen antwoord: bij tool-use komt het
  // half ingevulde schema gewoon als geldige JSON terug, dus de velden die er
  // niet meer in pasten zien eruit als "het model had niets voor te stellen".
  // Daarom hier hetzelfde als bij Gemini — hard stoppen, met de reden erbij.
  if (data.stop_reason === "max_tokens") {
    throw new Error(
      `Het antwoord werd afgekapt omdat het tokenbudget (${outputBudget}) op was. ` +
        "Wat er binnenkwam is onvolledig en is daarom niet bewaard. Zet bij Instellingen › Automatische planning " +
        "de ruimte voor het antwoord hoger (bijvoorbeeld 16000)."
    );
  }

  // Met een afgedwongen tool komt het antwoord als ingevulde velden terug, niet
  // als tekst. De aanroeper verwacht JSON-tekst, dus dat maken we ervan.
  const toolGebruik = data.content.find((b) => b.type === "tool_use");
  if (toolGebruik) {
    return { rawText: JSON.stringify(toolGebruik.input), provider: "anthropic", model };
  }

  const rawText = data.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

  return { rawText, provider: "anthropic", model };
}

/* -------------------------------- Gemini -------------------------------- */

async function callGemini({ systemPrompt, userContent, maxTokens, responseSchema }) {
  // Gemini 3 models reason before answering, and those thinking tokens count
  // against maxOutputTokens. A budget sized for the visible answer alone gets
  // consumed by thinking and truncates the JSON mid-sentence, so give it room.
  const outputBudget = uitvoerBudget(Math.max(maxTokens * 8, 8000));
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY ontbreekt in .env.");
  const model = huidigModel("gemini");

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // Header auth rather than ?key= in the URL, so the key never ends up
      // in server logs or proxy access logs.
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userContent }] }],
      generationConfig: {
        maxOutputTokens: outputBudget,
        // Ask Gemini to enforce the JSON contract itself instead of relying
        // purely on the prompt — noticeably more reliable.
        responseMimeType: "application/json",
        responseSchema,
      },
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(foutmelding(response, data, model, "Gemini"));
  }

  const candidate = data?.candidates?.[0];
  if (!candidate) {
    // Usually a safety block or an empty completion; surface the reason if given.
    const reason = data?.promptFeedback?.blockReason || "geen antwoord ontvangen";
    throw new Error(`Gemini gaf geen bruikbaar antwoord (${reason}).`);
  }

  const rawText = (candidate.content?.parts || [])
    .map((p) => p.text || "")
    .join("\n")
    .trim();

  if (candidate.finishReason === "MAX_TOKENS") {
    throw new Error(
      `Gemini's antwoord werd afgekapt omdat het tokenbudget (${outputBudget}) op was. Zet ` +
        "bij Instellingen › Automatische planning de ruimte voor het antwoord hoger (bijvoorbeeld 16000), " +
        "of kies een model dat minder 'thinking'-tokens gebruikt."
    );
  }

  if (!rawText) {
    throw new Error(`Gemini gaf een leeg antwoord (finishReason: ${candidate.finishReason || "onbekend"}).`);
  }

  return { rawText, provider: "gemini", model };
}

/* ------------------------------ public API ------------------------------ */

/**
 * Calls whichever provider is configured and returns the raw text response.
 * Parsing/validating that text stays the caller's job.
 *
 * `responseSchema` describes the JSON the caller expects back. It only reaches
 * Gemini, which can enforce it; with Anthropic the system prompt carries the
 * same contract.
 */
async function callCoachModel({
  systemPrompt,
  userContent,
  maxTokens = 1000,
  responseSchema = COACH_RESPONSE_SCHEMA,
  vervolg = false,
}) {
  // Budgeted here rather than in the routes: this is the single point every
  // paid call passes through, so a future caller cannot forget to ask.
  require("./coachBudget").claim(new Date(), { vervolg });

  const provider = resolveProvider();
  if (provider === "gemini") return callGemini({ systemPrompt, userContent, maxTokens, responseSchema });
  return callAnthropic({ systemPrompt, userContent, maxTokens, responseSchema });
}

/** Which provider/model would be used right now — handy for diagnostics. */
function describeProvider() {
  try {
    const provider = resolveProvider();
    const model = huidigModel(provider);
    return { configured: true, provider, model };
  } catch (err) {
    return { configured: false, error: err.message };
  }
}

/* ---------------------------- beschikbare modellen --------------------------- */

// Gemini zet ook modellen voor beeld, spraak en robots in de lijst.
const GEEN_TEKSTMODEL = /image|tts|audio|live|embedding|robotics|computer|veo|imagen/i;

async function haalLijst(url, headers) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message || `status ${response.status}`);
  return data;
}

const LIJSTEN = {
  anthropic: async () => {
    const data = await haalLijst("https://api.anthropic.com/v1/models?limit=100", {
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    });
    return (data.data || []).map((m) => ({ id: m.id, naam: m.display_name || m.id }));
  },
  gemini: async () => {
    const data = await haalLijst("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", {
      "x-goog-api-key": process.env.GEMINI_API_KEY,
    });
    return (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => ({ id: String(m.name).replace(/^models\//, ""), naam: m.displayName || m.name }))
      .filter((m) => !GEEN_TEKSTMODEL.test(m.id));
  },
};

/**
 * Welke modellen de sleutels in .env mogen gebruiken, opgevraagd bij de
 * aanbieder zelf. Een lijst in de code zou bij elk nieuw model verouderen.
 */
async function beschikbareModellen() {
  const modellen = [];
  const fouten = [];
  await Promise.all(
    Object.keys(LIJSTEN).filter((p) => process.env[SLEUTEL[p]]).map(async (provider) => {
      try {
        const lijst = await LIJSTEN[provider]();
        modellen.push(...lijst.filter((m) => providerVan(m.id) === provider).map((m) => ({ ...m, provider })));
      } catch (err) {
        fouten.push(`${provider === "gemini" ? "Google" : "Anthropic"}: ${err.message}`);
      }
    })
  );
  modellen.sort((a, b) => a.provider.localeCompare(b.provider)); // sort is stabiel: volgorde per aanbieder blijft
  let standaard = null;
  try {
    standaard = modelUitEnv(providerUitEnv());
  } catch { /* geen sleutel: dan is er ook geen standaard */ }
  return { modellen, fouten, standaard, gekozen: gekozenModel() };
}

module.exports = { beschikbareModellen, providerVan, callCoachModel, describeProvider, resolveProvider, COACH_RESPONSE_SCHEMA, naarJsonSchema, uitvoerBudget };
