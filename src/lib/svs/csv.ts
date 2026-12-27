import Papa from "papaparse";
import type { Player, Submission } from "./types";

export type ParseWarning = { row: number; message: string };

export type ParsedImport = {
  players: Player[];
  submissions: Submission[];
  warnings: ParseWarning[];
  rowsRead: number;
  duplicatesDropped: number;
  counts: { monday: number; tuesday: number; thursday: number };
};

const yes = (v: string) => /^(y|yes|true|1)/i.test((v ?? "").trim());

// Parse European date format (DD.MM.YYYY HH:MM:SS) and other common formats
function parseTimestamp(ts: string): number {
  // Parse European dates first: Date.parse may silently treat DD.MM as MM.DD.
  const euroMatch = ts.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (euroMatch) {
    const [, day, month, year, hour = 0, minute = 0, second = 0] = euroMatch;
    const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
    if (date.getFullYear() !== Number(year) || date.getMonth() !== Number(month) - 1 ||
        date.getDate() !== Number(day) || date.getHours() !== Number(hour) ||
        date.getMinutes() !== Number(minute) || date.getSeconds() !== Number(second)) return NaN;
    return date.getTime();
  }

  return Date.parse(ts);
}

/**
 * Reads a number in either English or European notation. A separator followed by exactly three
 * digits groups thousands ("2.000", "2,000", "1.234.567"); otherwise it is a decimal ("1.5", "2,5").
 */
export function parseNumber(v: string): number {
  const cleaned = (v ?? "").replace(/[^0-9.,-]/g, "");
  const token = cleaned.match(/^-?\d*(?:[.,]\d+)*/)?.[0] ?? "";
  let normalized: string;
  if (/^-?[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(token)) {
    normalized = token.replace(/\./g, "").replace(",", ".");
  } else if (/^-?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(token)) {
    normalized = token.replace(/,/g, "");
  } else {
    normalized = token.replace(",", ".");
  }
  const n = Number.parseFloat(normalized);
  return Number.isFinite(n) ? n : 0;
}

/** Matches a half-hour time such as "14:30" (or "11.30", a typo present in some form options). */
const HALF_HOUR = /(?:^|[,;/|])\s*\d{1,2}[:.]30/;

/**
 * Parses a list of times into "HH:MM" half-hour slots. With `wholeHours` (forms that only
 * offer full hours), "14:00" means the entire hour and yields both 14:00 and 14:30.
 */
export function parseTimes(v: string, wholeHours = false): string[] {
  const out = new Set<string>();
  for (const part of (v ?? "").split(/[,;/|]+/)) {
    const m = part.trim().match(/^(\d{1,2})(?:[:.](\d{2}))?/);
    if (!m) continue;
    const h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    if (h > 23 || min > 59) continue;
    const hh = String(h).padStart(2, "0");
    if (wholeHours || m[2] === undefined) {
      out.add(`${hh}:00`);
      out.add(`${hh}:30`);
    } else {
      out.add(`${hh}:${min < 30 ? "00" : "30"}`);
    }
  }
  return [...out];
}

/** Splits raw CSV text into rows/columns for display (e.g. a preview table), no domain parsing. */
export function parseCsvRows(text: string): string[][] {
  const parsed = Papa.parse<string[]>(text.trim(), { skipEmptyLines: true });
  return (parsed.data ?? []).filter((r): r is string[] => Array.isArray(r));
}

/**
 * Columns that may hold each activity's times: the original position first, then any other
 * column whose header asks for them. Google Forms appends a re-created question at the end of the
 * sheet and leaves the old column behind, empty.
 */
function timeColumns(header: string[]) {
  const find = (original: number, activity: RegExp) => [
    original,
    ...header.flatMap((h, i) =>
      i !== original && /\btimes\b/i.test(h) && activity.test(h) ? [i] : [],
    ),
  ];
  return {
    construction: find(8, /construction/i),
    research: find(12, /research/i),
    training: find(15, /troop|training|thursday/i),
  };
}

/** Google Forms export: fixed column order (see spec), except times, which are also found by header. */
export function parseCsv(text: string, mondayActivity: 'construction' | 'research' = 'construction'): ParsedImport {
  const parsed = Papa.parse<string[]>(text.trim(), { skipEmptyLines: true });
  const rows = (parsed.data ?? []).filter((r) => Array.isArray(r) && r.length > 1);
  const warnings: ParseWarning[] = [];

  // Drop header row if it looks like a header: either the timestamp column says so (English or
  // German Google Forms exports), or the player ID column isn't a plain number like real IDs are.
  const first = rows[0] ?? [];
  const hasHeader =
    /timestamp|zeitstempel/i.test(String(first[0] ?? "")) ||
    !/^\d+$/.test(String(first[2] ?? "").trim());
  const body = hasHeader ? rows.slice(1) : rows;

  // Forms without any :30 option use "14:00" for the whole hour; decide once for the whole file.
  const columns = timeColumns(hasHeader ? first.map((h) => String(h ?? "")) : []);
  const allTimeColumns = Object.values(columns).flat();
  const wholeHours = !body.some((r) => allTimeColumns.some((n) => HALF_HOUR.test(String(r[n] ?? ""))));

  const latest = new Map<string, { player: Player; submission: Submission }>();
  let duplicatesDropped = 0;

  body.forEach((r, i) => {
    const rowNo = i + (hasHeader ? 2 : 1);
    const c = (n: number) => String(r[n] ?? "").trim();
    const times = (cols: number[]) => parseTimes(cols.map(c).find(Boolean) ?? "", wholeHours);
    const playerId = c(2);
    const name = c(1);
    if (!playerId) {
      warnings.push({ row: rowNo, message: "Missing player ID — row skipped" });
      return;
    }
    if (!name) warnings.push({ row: rowNo, message: "Missing player name" });

    const ts = c(0);
    const parsedTs = parseTimestamp(ts);
    if (!Number.isFinite(parsedTs)) {
      warnings.push({ row: rowNo, message: `Unreadable timestamp "${ts}" — treated as oldest` });
    }
    const submittedAt = Number.isFinite(parsedTs)
      ? new Date(parsedTs).toISOString()
      : new Date(0).toISOString();

    const submission: Submission = {
      player_id: playerId,
      submitted_at: submittedAt,
      requests_monday: yes(c(4)),
      mon_normal_fc: parseNumber(c(5)),
      mon_refined_fc: parseNumber(c(6)),
      mon_speedup_days: parseNumber(c(7)),
      mon_hours: times(columns.construction),
      requests_tuesday: yes(c(9)),
      tue_speedup_days: parseNumber(c(10)),
      tue_shards: parseNumber(c(11)),
      tue_hours: times(columns.research),
      requests_thursday: yes(c(13)),
      thu_speedup_days: parseNumber(c(14)),
      thu_hours: times(columns.training),
      comment: c(16),
    };

    if (submission.requests_monday && submission.mon_hours.length === 0)
      warnings.push({ row: rowNo, message: `${name || playerId}: wants ${mondayActivity === 'research' ? 'Tuesday' : 'Monday'} construction but gave no times` });
    if (submission.requests_tuesday && submission.tue_hours.length === 0)
      warnings.push({ row: rowNo, message: `${name || playerId}: wants ${mondayActivity === 'research' ? 'Monday' : 'Tuesday'} research but gave no times` });
    if (submission.requests_thursday && submission.thu_hours.length === 0)
      warnings.push({ row: rowNo, message: `${name || playerId}: wants Thursday but gave no times` });

    const player: Player = { player_id: playerId, name: name || playerId, alliance: c(3) };
    const existing = latest.get(playerId);
    if (existing) {
      duplicatesDropped += 1;
      if (Date.parse(existing.submission.submitted_at) > Date.parse(submittedAt)) return;
    }
    latest.set(playerId, { player, submission });
  });

  const entries = [...latest.values()];
  return {
    players: entries.map((e) => e.player),
    submissions: entries.map((e) => e.submission),
    warnings,
    rowsRead: body.length,
    duplicatesDropped,
    counts: {
      monday: entries.filter((e) => e.submission.requests_monday).length,
      tuesday: entries.filter((e) => e.submission.requests_tuesday).length,
      thursday: entries.filter((e) => e.submission.requests_thursday).length,
    },
  };
}

export function toCsv(rows: (string | number)[][]): string {
  return rows
    .map((r) =>
      r
        .map((cell) => {
          const s = String(cell ?? "");
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(","),
    )
    .join("\n");
}

export function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
