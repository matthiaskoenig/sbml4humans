export interface SimulationSeries {
  key: string;
  label: string;
  values: ArrayLike<number>;
  times?: ArrayLike<number>;
  unit?: string | null;
}

export interface SimulationResult {
  times: ArrayLike<number>;
  series: readonly SimulationSeries[];
  elapsedMs: number;
  compileMs?: number;
  simulationMs?: number;
  timeUnit?: string | null;
  simulatedStart?: number;
  simulatedEnd?: number;
}

export type SimulationStatus = "idle" | "preparing" | "running" | "complete" | "error" | "canceled";
export type Scale = "linear" | "log";
export type Domain = readonly [number, number];
export type TraceStyle = { color: string; dash: number[] };

const numericLabel = new Intl.NumberFormat(undefined, {
  maximumSignificantDigits: 7,
  useGrouping: false,
});
const exponentialLabel = new Intl.NumberFormat(undefined, {
  maximumSignificantDigits: 7,
  notation: "scientific",
});

export function numberLabel(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "n/a";
  const exponent = Math.abs(value);
  return exponent >= 1e6 || (exponent > 0 && exponent < 1e-4)
    ? exponentialLabel.format(value)
    : numericLabel.format(value === 0 ? 0 : value);
}

export function sampleLabel(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "n/a";
  const magnitude = Math.abs(value);
  return magnitude >= 1e5 || (magnitude > 0 && magnitude < 0.005)
    ? value.toExponential(2)
    : value.toFixed(2);
}

type IndexedSeries = { series: SimulationSeries; index: number };

export interface PlotBounds {
  y: Domain;
  finite: number;
  nonPositive: number;
  missing: number;
}

interface Statistics {
  min: number;
  max: number;
  positiveMin: number;
  positiveMax: number;
  finite: number;
  nonPositive: number;
}

const statisticsCache = new WeakMap<ArrayLike<number>, Statistics>();

function statistics(values: ArrayLike<number>): Statistics {
  const cached = statisticsCache.get(values);
  if (cached) return cached;
  const result = {
    min: Infinity,
    max: -Infinity,
    positiveMin: Infinity,
    positiveMax: -Infinity,
    finite: 0,
    nonPositive: 0,
  };
  for (let index = 0; index < values.length; index++) {
    const value = values[index]!;
    if (!Number.isFinite(value)) continue;
    result.finite++;
    result.min = Math.min(result.min, value);
    result.max = Math.max(result.max, value);
    if (value > 0) {
      result.positiveMin = Math.min(result.positiveMin, value);
      result.positiveMax = Math.max(result.positiveMax, value);
    } else result.nonPositive++;
  }
  statisticsCache.set(values, result);
  return result;
}

export function plotBounds(series: readonly IndexedSeries[], scale: Scale): PlotBounds {
  let min = Infinity;
  let max = -Infinity;
  let finite = 0;
  let nonPositive = 0;
  let missing = 0;
  for (const {
    series: { values },
  } of series) {
    const domain = statistics(values);
    min = Math.min(min, scale === "log" ? domain.positiveMin : domain.min);
    max = Math.max(max, scale === "log" ? domain.positiveMax : domain.max);
    finite += domain.finite;
    nonPositive += domain.nonPositive;
    missing += values.length - domain.finite;
  }

  if (scale === "log" && finite > nonPositive) {
    min = Math.log10(min);
    max = Math.log10(max);
  }
  const span = max - min;
  let y: Domain = [0, 1];
  if (Number.isFinite(min) && Number.isFinite(max)) {
    const padding =
      span === 0
        ? scale === "log"
          ? 0.5
          : min === 0
            ? 0.5
            : Math.max(Number.MIN_VALUE, Math.abs(min) * 0.05)
        : span * 0.04;
    y = Number.isFinite(padding)
      ? [Math.max(-Number.MAX_VALUE, min - padding), Math.min(Number.MAX_VALUE, max + padding)]
      : [min, max];
  }
  return { y, finite, nonPositive, missing };
}

/** Normalize without overflowing when a finite linear interval spans both numerical extremes. */
export function fraction(value: number, [start, end]: Domain): number {
  if (start === end) return 0;
  return Number.isFinite(end - start)
    ? (value - start) / (end - start)
    : (value / 2 - start / 2) / (end / 2 - start / 2);
}

export function interpolate([start, end]: Domain, fraction: number): number {
  return (1 - fraction) * start + fraction * end;
}

export function linearTicks(domain: Domain, target: number): number[] {
  const [min, max] = domain;
  if (min === max) return [min];
  const roughStep = (max - min) / Math.max(1, target - 1);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const size = roughStep / magnitude;
  const step = (size <= 1 ? 1 : size <= 2 ? 2 : size <= 5 ? 5 : 10) * magnitude;
  const start = Math.ceil(min / step);
  const end = Math.floor(max / step);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end - start < 1)
    return Array.from(new Set([min, interpolate(domain, 0.5), max]));

  const ticks: number[] = [];
  for (let index = start; index <= end; index++) {
    const value = index * step;
    if (value >= min && value <= max) ticks.push(value);
  }
  return ticks;
}

export function logTicks(domain: Domain, target: number): number[] {
  const [min, max] = domain;
  if (max - min < 1) return linearTicks(domain, target);
  const step = Math.max(1, Math.ceil((max - min) / Math.max(1, target - 1)));
  const ticks: number[] = [];
  for (let exponent = Math.ceil(min / step) * step; exponent <= max; exponent += step) {
    ticks.push(exponent);
  }
  return ticks.length > 1 ? ticks : linearTicks(domain, target);
}

export function tickLabels(ticks: readonly number[], scale: Scale): string[] {
  if (scale === "log")
    return ticks.map((value) => {
      const exponent = Math.floor(value);
      if (value === exponent) return `1e${value}`;
      if (exponent < -323 || exponent >= 308)
        return `${numberLabel(10 ** (value - exponent))}e${exponent}`;
      return numberLabel(10 ** value);
    });

  const labels = ticks.map(numberLabel);
  return new Set(labels).size === labels.length ? labels : ticks.map((value) => value.toString());
}

/** Preserve extrema within each bucket and break connections at invalid samples. */
export function visitTraceSamples(
  values: ArrayLike<number>,
  length: number,
  budget: number,
  scale: Scale,
  visit: (index: number, start: boolean) => void,
): void {
  const bucketSize = length <= budget ? 1 : Math.ceil(length / Math.max(1, Math.floor(budget / 4)));
  let start = true;
  for (let bucket = 0; bucket < length; bucket += bucketSize) {
    const end = Math.min(length, bucket + bucketSize);
    let first = -1;
    let last = -1;
    let min = -1;
    let max = -1;
    let gap = false;
    for (let index = bucket; index < end; index++) {
      const value = values[index]!;
      if (!Number.isFinite(value) || (scale === "log" && value <= 0)) {
        gap = true;
        continue;
      }
      if (first === -1) first = index;
      last = index;
      if (min === -1 || value < values[min]!) min = index;
      if (max === -1 || value > values[max]!) max = index;
    }
    if (first === -1) {
      start = true;
      continue;
    }
    visit(first, start || gap);
    if (last !== first) {
      const lower = Math.min(min, max);
      const upper = Math.max(min, max);
      if (lower !== first && lower !== last) visit(lower, gap);
      if (upper !== lower && upper !== first && upper !== last) visit(upper, gap);
      visit(last, gap);
    }
    start = gap;
  }
}

export function nearestSample(times: ArrayLike<number>, time: number): number {
  let lower = 0;
  let upper = times.length;
  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2);
    if (times[middle]! <= time) lower = middle + 1;
    else upper = middle;
  }
  if (lower === 0) return 0;
  if (lower === times.length) return lower - 1;
  const previous = lower - 1;
  return time - times[previous]! <= times[lower]! - time ? previous : lower;
}

const darkColors = [
  "#68c5fc",
  "#f7b76b",
  "#7eddb1",
  "#eaa0ce",
  "#c5b6ff",
  "#ffe185",
  "#71e1db",
  "#ffa5a1",
  "#a9db81",
  "#a1bafc",
  "#e2b389",
  "#e2a8ff",
];
const lightColors = [
  "#0067a7",
  "#a34c02",
  "#087957",
  "#a02c6d",
  "#6749af",
  "#866200",
  "#087d80",
  "#b63638",
  "#537719",
  "#435fae",
  "#8d5a30",
  "#8538a4",
];

const patterns = [[], [6, 3], [2, 2], [6, 2, 2, 2]];

export function traceStyle(index: number, dark: boolean): TraceStyle {
  const colors = dark ? darkColors : lightColors;
  return {
    color: colors[index % colors.length]!,
    dash: patterns[Math.floor(index / colors.length) % patterns.length]!,
  };
}
