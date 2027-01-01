import type { GradingSheet, GradingSheetService } from '@spotlight/api-client';

/*
  The "You keep" table: what a grade sells for, minus fees, next to selling the card today.
  Every shown number is rounded to the dollar BEFORE subtracting, so each row adds up by eye.
*/

/** Cards in the package; 0 = the person left shipping out. */
export const PACKAGE_SIZES = [1, 5, 10, 20, 0] as const;
const MAX_SERVICES = 4;
/** A grade "pays off" from this much more than selling today (the server's MIN_PROFIT_USD rule). */
export const MIN_GAIN_USD = 10;

export function dollars(value: number): string {
  const rounded = Math.round(value);
  return `${rounded < 0 ? '−' : ''}$${Math.abs(rounded).toLocaleString('en-US')}`;
}

/** The ungraded price keeps its cents under $10, where a dollar is a lot of it. */
export function rawDollars(value: number): string {
  return value > 0 && value < 10 ? `$${value.toFixed(2)}` : dollars(value);
}

/** The cheapest services that take this card, at most four. */
export function sheetServices(sheet: GradingSheet, rawPriceUsd: number): GradingSheetService[] {
  const fits = sheet.services.filter((item) => item.valueCapUsd == null || item.valueCapUsd >= rawPriceUsd);
  return (fits.length > 0 ? fits : sheet.services.slice(-1)).slice(0, MAX_SERVICES);
}

/** PSA moves a card worth more than the chosen service allows up to the next one that fits. */
export function serviceFor(sheet: GradingSheet, chosen: GradingSheetService, valueUsd: number): GradingSheetService {
  if (chosen.valueCapUsd == null || chosen.valueCapUsd >= valueUsd) {
    return chosen;
  }
  return sheet.services.find((item) => item.feeUsd >= chosen.feeUsd && (item.valueCapUsd == null || item.valueCapUsd >= valueUsd))
    ?? sheet.services[sheet.services.length - 1];
}

/** One card's share of a package of `count` cards worth about the same. */
export function shippingEach(sheet: GradingSheet, count: number, valueUsd: number): number {
  if (count <= 0) {
    return 0;
  }
  const { inboundUsd, returnFees } = sheet.shipping;
  const row = returnFees.find((item) => item.valueCapUsd == null || item.valueCapUsd >= valueUsd * count)
    ?? returnFees[returnFees.length - 1];
  const back = !row ? 0
    : count <= 4 ? row.upTo4Usd ?? 0
      : count <= 9 ? row.upTo9Usd ?? row.upTo4Usd ?? 0
        : (row.upTo19Usd ?? row.upTo4Usd ?? 0) + Math.max(0, count - 19) * (row.extraCardUsd ?? 0);
  return (inboundUsd + back) / count;
}

export function packageLabel(sheet: GradingSheet, count: number, rawPriceUsd: number): string {
  if (count === 0) {
    return 'Leave shipping out';
  }
  const each = dollars(shippingEach(sheet, count, rawPriceUsd));
  return count === 1 ? `1 card, ${each} shipping` : `${count} cards, ${each} each`;
}

export type SheetRow = {
  grade: string;
  price: number | null;
  fees: number;
  keep: number | null;
  /** More than selling it today. */
  better: boolean;
  /** Enough more to be worth the wait. */
  pays: boolean;
  fewSales: boolean;
  /** "Sell it today" is drawn above this row. */
  todayAbove: boolean;
  service: GradingSheetService;
};

export type SheetResult = {
  rows: SheetRow[];
  /** No row is at or under today's price: the line goes last. */
  todayLast: boolean;
  /** The lowest grade that still beats selling it today; null = none does. */
  paysAt: string | null;
  /** Nothing with enough sales behind it. */
  unsure: boolean;
  headline: string;
  tone: 'good' | 'caution' | 'neutral';
  sub: string;
};

export function sheetResult(
  sheet: GradingSheet,
  rawPriceUsd: number,
  service: GradingSheetService,
  count: number,
): SheetResult {
  const raw = rawPriceUsd < 10 ? rawPriceUsd : Math.round(rawPriceUsd);
  let placed = false;
  const rows = sheet.grades.map((item): SheetRow => {
    const price = item.priceUsd == null ? null : Math.round(item.priceUsd);
    const used = item.priceUsd == null ? service : serviceFor(sheet, service, item.priceUsd);
    const fees = Math.round(used.feeUsd + shippingEach(sheet, count, item.priceUsd ?? 0));
    const keep = price == null ? null : price - fees;
    const better = keep != null && keep > raw;
    const pays = keep != null && keep - raw >= MIN_GAIN_USD;
    const todayAbove = !placed && !better;
    placed = placed || todayAbove;
    return { grade: item.grade, price, fees, keep, better, pays, fewSales: item.fewSales, todayAbove, service: used };
  });
  // Walk down from the top: a stray high price further down never lowers the bar.
  const solid = rows.filter((row) => row.keep != null && !row.fewSales);
  let paysAt: string | null = null;
  for (const row of solid) {
    if (!row.pays) {
      break;
    }
    paysAt = row.grade;
  }
  const unsure = sheet.unsure || solid.length === 0;
  const today = `Selling it today gets you ${rawDollars(rawPriceUsd)}.`;
  const at = (grade: string | undefined) => solid.find((row) => row.grade === grade);
  // The grade worth a sentence: the lowest that pays, else the first one that doesn't.
  const shown = paysAt === '10' ? solid[1] ?? solid[0] : paysAt ? at(paysAt) : solid[0];
  const keeps = shown?.keep == null ? ''
    : shown.keep >= 0 ? `A ${sheet.grader} ${shown.grade} leaves you with ${dollars(shown.keep)}. `
      : `A ${sheet.grader} ${shown.grade} sells for less than the fees. `;
  // Ahead, but by too little: without this the green number and the headline disagree.
  const close = shown?.better && !shown.pays ? ` That's less than ${dollars(MIN_GAIN_USD)} more for a long wait.` : '';
  return {
    rows,
    todayLast: !placed,
    paysAt: unsure ? null : paysAt,
    unsure,
    headline: unsure ? 'Not enough sales to be sure'
      : paysAt == null ? 'Not worth grading'
        : paysAt === '10' ? `Only pays off at ${sheet.grader} 10` : `Pays off at ${sheet.grader} ${paysAt} or better`,
    tone: unsure || paysAt == null ? 'neutral' : paysAt === '10' ? 'caution' : 'good',
    sub: unsure ? `Treat these as a rough guide. ${today}` : `${keeps}${today}${close}`,
  };
}

/** "PSA moves cards worth over $500 to Standard, so a PSA 10 costs more." null when no row moved. */
export function movedServiceNote(sheet: GradingSheet, rows: SheetRow[], chosen: GradingSheetService): string | null {
  const moved = rows.filter((row) => row.price != null && row.service.id !== chosen.id);
  if (moved.length === 0 || chosen.valueCapUsd == null) {
    return null;
  }
  return `${sheet.grader} ${chosen.name} is for cards worth up to ${dollars(chosen.valueCapUsd)}. Grades worth more use ${moved[moved.length - 1].service.name} or higher.`;
}

/** "For cards worth up to $500. About 90–100 business days." */
export function serviceDetail(service: GradingSheetService): string {
  return [
    service.valueCapUsd == null ? 'For cards of any value.' : `For cards worth up to ${dollars(service.valueCapUsd)}.`,
    /\d/.test(service.waitText) ? `About ${service.waitText.replace(/^~/, '')}.` : null,
  ].filter(Boolean).join(' ');
}

/** "~90–100 business days" → "Value takes PSA about 90–100 business days." */
export function waitLine(sheet: GradingSheet, service: GradingSheetService): string | null {
  return /\d/.test(service.waitText)
    ? `${service.name} takes ${sheet.grader} about ${service.waitText.replace(/^~/, '')}.`
    : null;
}
