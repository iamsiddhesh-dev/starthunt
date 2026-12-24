// Filters for jobs a person cannot take, read from the posting's own words: a
// language they do not speak, an office in another country, a region limit.
// Like the other JD gates they cost no model tokens.
//
// Each rule drops only on a clear statement. A job that says nothing is kept and
// left to the re-rank, because a wrongly dropped job is never seen again.

import { stripHtml } from "./text";

export type WorkMode = "remote" | "hybrid" | "onsite" | "unknown";

interface JobText {
  location: string | null;
  description: string | null;
}

// "hybrid" alone is not enough: postings talk about hybrid cloud and hybrid
// finance. It counts only next to words about where the work happens.
const ONSITE_RX =
  /no remote\b|(?:5|five|4-5)\s*days?\s*(?:a|per|\/)\s*week.{0,20}(?:office|on-?site)|office\s*(?:5|five|4-5)\s*(?:days|x)|in[- ]person\s*5\s*days|in office 4-5 days|on-?site only/i;
const HYBRID_RX =
  /\bhybrid (?:work|role|model|schedule|position|working|arrangement)|(?:flexible|we are a|we're a) hybrid|\(hybrid\b|#li-hybrid|in-office requirement|office policy.{0,20}days|(?:[1-4]|one|two|three|four)(?:\s*-\s*[1-5])?\+?\s*days?\s*(?:a|per|\/|each)\s*week.{0,30}(?:office|on-?site)|(?:office|on-?site).{0,20}(?:[1-4]|three|two)\s*days?\s*(?:a|per|\/|each)\s*week|ハイブリッド/i;
const REMOTE_RX =
  /fully[- ]remote|remote[- ]first|100% remote|all[- ]remote|remote[- ]only|(?:this is|is) a (?:fully )?remote|remote position|#li-remote|workplace type:\s*remote|フルリモート/i;

/** The location field is trusted first: a posting that is "Remote" there often
 *  describes an office option further down. */
export function workModeOf(job: JobText): WorkMode {
  const location = job.location ?? "";
  if (/\bhybrid\b/i.test(location)) return "hybrid";
  if (/remote|anywhere|world ?wide/i.test(location)) return "remote";
  // "three (3) days" reads as "three days".
  const text = stripHtml(job.description ?? "").replace(/\s*\(\d\)/g, "");
  if (ONSITE_RX.test(text)) return "onsite";
  if (HYBRID_RX.test(text)) return "hybrid";
  return REMOTE_RX.test(text) ? "remote" : "unknown";
}

export type WorkLabel = "remote" | "hybrid" | "on-site" | "listed as remote";

/** What to call a job in the prompt and on its card. The job board's remote flag
 *  is shown as such when the posting itself does not say. */
export function workLabel(job: JobText & { isRemote: boolean }): WorkLabel | null {
  const mode = workModeOf(job);
  if (mode === "onsite") return "on-site";
  if (mode !== "unknown") return mode;
  return job.isRemote ? "listed as remote" : null;
}

// ---------------------------------------------------------------------------
// Language
// ---------------------------------------------------------------------------

const LANGUAGES = ["japanese", "german", "french", "spanish", "portuguese", "mandarin", "korean", "dutch", "italian"];

// Share of a text in Japanese kana, above which the posting expects a reader of it.
const KANA_SHARE = 0.15;

/** A language other than English that the posting requires, or null. */
export function requiredLanguage(description: string | null): string | null {
  if (!description) return null;
  const text = stripHtml(description);
  const kana = text.match(/[぀-ヿ]/g)?.length ?? 0;
  if (kana / text.length > KANA_SHARE) return "japanese";
  for (const lang of LANGUAGES) {
    const needed = new RegExp(
      `(?:fluent|fluency|native|business[- ]level|professional proficiency)(?:[- ]level)?(?: in| of)? (?:written and spoken |spoken and written )?(?:english and )?${lang}|${lang}(?: language)?(?: skills)?(?: is| are)? (?:required|mandatory|a must)|${lang} \\(?(?:c1|c2|native|jlpt)`,
      "i",
    );
    const m = needed.exec(text);
    if (!m) continue;
    // "Fluent German is a plus" requires nothing.
    const around = text.slice(Math.max(0, m.index - 60), m.index + m[0].length + 40);
    if (!/(?:a|is a) plus|nice to have|bonus|preferred|advantage/i.test(around)) return lang;
  }
  return null;
}

/** The languages a resume mentions, by name. English is assumed. */
export function languagesIn(resumeText: string | null | undefined): string[] {
  if (!resumeText) return [];
  return LANGUAGES.filter((lang) => new RegExp(`\\b${lang}\\b`, "i").test(resumeText));
}

// ---------------------------------------------------------------------------
// Place
// ---------------------------------------------------------------------------

// "elsewhere" lumps the rest together: enough to tell that a place is not in one
// of the named regions. APAC is left out because it includes India.
type Region = "india" | "us" | "canada" | "europe" | "latam" | "elsewhere";

/**
 * India's states and larger cities, as a pattern without word boundaries: the
 * search adds them in Postgres's spelling, REGION_RX in JavaScript's. One list,
 * so the two cannot disagree about who lives there. Punjab is left out, since
 * Pakistan has one too.
 */
export const INDIA_PLACES = [
  "india",
  "maharashtra|karnataka|tamil nadu|kerala|telangana|andhra pradesh|gujarat|rajasthan|goa|haryana|odisha|bihar",
  "uttar pradesh|madhya pradesh|himachal pradesh|west bengal|jharkhand|chhattisgarh|uttarakhand|assam",
  "bangalore|bengaluru|pune|(?:navi )?mumbai|thane|(?:new )?delhi|delhi ncr|hyderabad|secunderabad|chennai|kolkata",
  "gurgaon|gurugram|(?:greater )?noida|faridabad|ghaziabad|ahmedabad|gandhinagar|vadodara|surat|rajkot|jaipur|jodhpur|udaipur",
  "nashik|nagpur|aurangabad|indore|bhopal|raipur|lucknow|kanpur|varanasi|agra|dehradun|chandigarh|mohali|ludhiana|amritsar",
  "kochi|cochin|trivandrum|thiruvananthapuram|coimbatore|madurai|mysore|mysuru|mangalore|mangaluru|hubli",
  "visakhapatnam|vizag|vijayawada|bhubaneswar|patna|ranchi|guwahati",
].join("|");

const US_STATES =
  "alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|carolina|dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|tennessee|texas|utah|vermont|virginia|washington|wisconsin|wyoming|puerto rico";

// Not "in" (India), "de" (Germany) or "or" ("New York, or remote").
const US_STATE_CODES =
  "al|ak|az|ar|ca|co|ct|dc|fl|ga|hi|ia|id|il|ks|ky|la|ma|md|me|mi|mn|mo|ms|mt|nc|nd|ne|nh|nj|nm|nv|ny|oh|ok|pa|pr|ri|sc|sd|tn|tx|ut|va|vt|wa|wi|wv|wy";

// The places live job posts name most (docs/NUMBERS.md), so not a full list.
const REGION_RX: Record<Region, RegExp> = {
  india: new RegExp(`\\b(?:${INDIA_PLACES})\\b|\\(in\\)`, "i"),
  us: new RegExp(
    `\\busa?\\b|united states|\\bu\\.s\\.|north america|\\bamericas\\b|\\bn?amer\\b|\\bnyc\\b|\\bsf\\b|bay area|, (?:${US_STATE_CODES})\\b|\\b(?:${US_STATES})\\b|houston|boulder|san francisco|austin|boston|seattle|santa clara|los angeles|chicago|denver|atlanta|miami|dallas|detroit|pittsburgh|philadelphia|phoenix|raleigh|san diego|palo alto|el segundo|redwood city|long beach|santa monica`,
    "i",
  ),
  canada: /\bcanada\b|toronto|vancouver|montreal|ontario|ottawa/i,
  europe:
    /europe|\bemea\b|\beu\b|united kingdom|\buk\b|england|london|ireland|germany|berlin|munich|france|paris|spain|barcelona|portugal|lisbon|netherlands|amsterdam|belgium|antwerp|luxembourg|poland|italy|\bmilan\b|romania|bulgaria|hungary|greece|austria|czechia|slovakia|slovenia|latvia|lithuania|estonia|ukraine|kyiv|sweden|stockholm|malmö|norway|denmark|copenhagen|finland|switzerland|zurich|lausanne|dublin|madrid|warsaw|krakow|poznań|bucharest|\biasi\b|belgrade|serbia|bosnia|macedonia|\bmalta\b/i,
  latam:
    /latam|latin america|brazil|s[aã]o paulo|curitiba|argentina|buenos aires|m[eé]xico|colombia|bogot[aá]|chile|\bperu\b|costa rica|guatemala|honduras|jamaica/i,
  elsewhere:
    /singapore|malaysia|philippines|manila|australia|sydney|melbourne|new zealand|japan|tokyo|korea|seoul|china|shenzhen|hong kong|taiwan|taipei|pakistan|bangladesh|sri lanka|vietnam|indonesia|thailand|dubai|abu dhabi|united arab emirates|saudi arabia|qatar|kuwait|lebanon|cairo|egypt|algeria|israel|nigeria|kenya|south africa|shanghai|chengdu|turkey|istanbul|tel aviv/i,
};

const ANYWHERE_RX = /world ?wide|anywhere(?! in the (?:us|united states))|globally/i;

export function regionsOf(location: string | null): Region[] {
  if (!location) return [];
  return (Object.keys(REGION_RX) as Region[]).filter((r) => REGION_RX[r].test(location));
}

const US_ONLY_RX =
  /\b(?:us|u\.s\.|usa)[- ]only\b|must (?:be )?(?:located|based|reside)[^.]{0,20}(?:united states|u\.s\.)|authori[sz]ed to work (?:in|for)[^.]{0,20}(?:united states|u\.s\.|\bus\b)|(?:candidates?|you(?:'re| are)?)[^.]{0,20}based in the (?:u\.s\.|united states)|limited to individuals resid|(?:fully )?remote (?:role )?(?:within|in) the (?:u\.s\.|us\b|united states)/i;

// "San Francisco, or Remote" and "Europe / Remote" offer remote as its own
// choice, with no stated limit. "Remote, US" does not.
// Runs of spaces are collapsed first: a split pattern with optional space on
// both sides takes minutes on a location a job board padded with thousands.
const offersPlainRemote = (location: string) =>
  location
    .replace(/\s+/g, " ")
    .split(/\/|,? or /i)
    .some((part) => part.trim().toLowerCase() === "remote");

/**
 * Where someone lives. Most resumes do not say, and then no rule about place can
 * apply, but an Indian mobile number says it too.
 */
export function homeOf(location: string | null | undefined, phone: string | null | undefined): string | null {
  if (location?.trim()) return location;
  return /^\+?91[6-9]\d{9}$/.test((phone ?? "").replace(/[^\d+]/g, "")) ? "India" : null;
}

export interface Seeker {
  location: string | null;
  languages: string[];
  /** "anywhere" means they will relocate. */
  searchPref: "local" | "remote" | "anywhere";
}

export type Ineligible = "language" | "office" | "region";

/** Why this person cannot take this job, or null when nothing clearly rules it out. */
export function ineligibleReason(job: JobText, who: Seeker): Ineligible | null {
  const lang = requiredLanguage(job.description);
  if (lang && !who.languages.includes(lang)) return "language";

  const mode = workModeOf(job);
  const office = mode === "hybrid" || mode === "onsite";
  if (office && who.searchPref === "remote") return "office";

  // Without knowing where they are, place says nothing.
  const home = regionsOf(who.location)[0];
  if (!home) return null;

  const place = job.location ?? "";
  const there = regionsOf(place);
  const atHome = there.includes(home);

  if (office && !atHome && there.length > 0 && who.searchPref !== "anywhere") return "office";
  if (atHome || ANYWHERE_RX.test(place)) return null;
  // The posting's location names other regions only. For a remote role that is
  // the limit on who may apply. An "anywhere" searcher will move for an office
  // job, so only the remote kind is limited for them.
  const limited = there.length > 0 && !offersPlainRemote(place);
  if (limited && !(who.searchPref === "anywhere" && mode !== "remote")) return "region";
  if (home !== "us" && US_ONLY_RX.test(stripHtml(job.description ?? ""))) return "region";
  return null;
}
