import { FiChevronRight, FiInfo, FiPlus } from "react-icons/fi";
import { Link } from "react-router";
import {
  type BodyMeasureDto,
  estimatesOf,
  fieldOf,
  latestMeasures,
  measureReference,
  MEASURE_KEYS,
  type MeasureKey,
  TAPE_KEYS,
} from "../../shared/bodyMeasures.ts";
import { bodyFatOf } from "../../shared/composition.ts";
import { CM_PER_IN, type MeasurementDto, type ProfileDto } from "../../shared/schemas.ts";
import { useBodyMeasures } from "../api.ts";
import { type Row, type Series, TrendChart } from "../charts.tsx";
import { type MessageKey, useI18n } from "../i18n.tsx";
import { Callout, Card, DeltaPill, IconLink, SectionHeader, signed, useFormat } from "../ui.tsx";
import { BodyTop, isFull, useWhen } from "./Body.tsx";

/*
 * Measures taken by hand with a tape and a caliper: a card on Body with the newest of each and the
 * body fat three ways, and the Measures tab with their charts and every record.
 */

/** Measures that are better when they go down; the rest (chest, arm, thigh) can go either way. */
const DOWN_IS_GOOD = new Set<MeasureKey>(["waist", "neck", "hip", "suprailiac"]);

/** How a measure is shown: in the profile's length unit, or mm for the skinfold. */
export function useMeasureText(profile: ProfileDto) {
  const f = useFormat();
  const unit = profile.unit === "lb" ? "in" : "cm";
  return {
    unit: (key: MeasureKey) => (key === "suprailiac" ? "mm" : unit),
    /** The stored value (cm or mm) in the unit shown. */
    value: (key: MeasureKey, stored: number) => (key === "suprailiac" || unit === "cm" ? stored : stored / CM_PER_IN),
    // "94 cm", "94.5 cm", "37.0 in": whole centimeters without a decimal.
    text: (key: MeasureKey, stored: number) =>
      key === "suprailiac" ? f.number(stored, 0) : unit === "in" ? f.number(stored / CM_PER_IN) : f.number(stored, stored % 1 ? 1 : 0),
  };
}

/** The newest body fat from each record that gives it. */
function newestEstimate(profile: ProfileDto, list: BodyMeasureDto[], which: "navy" | "caliper") {
  for (const m of list) {
    const v = estimatesOf(profile, m)[which];
    if (v !== null) return { pct: v, measuredAt: m.measuredAt };
  }
  return null;
}

/** Scale, US Navy and caliper body fat side by side, each with how far it is from the scale. */
function FatThreeWays({ profile, measurements, list }: { profile: ProfileDto; measurements: MeasurementDto[]; list: BodyMeasureDto[] }) {
  const { t, tf } = useI18n();
  const f = useFormat();
  const full = measurements.find(isFull);
  const scaleFat = full ? bodyFatOf(profile, full) : null;
  const scale = scaleFat && full ? { pct: scaleFat.value, measuredAt: full.measuredAt } : null;
  const navy = newestEstimate(profile, list, "navy");
  const caliper = newestEstimate(profile, list, "caliper");
  const cells = [
    { key: "scale", label: t("measures.fatScale"), value: scale, needs: t("measures.fatScaleNeeds") },
    { key: "navy", label: t("measures.fatNavy"), value: navy, needs: t(profile.sex === "female" ? "measures.fatNavyNeedsHip" : "measures.fatNavyNeeds") },
    { key: "caliper", label: t("measures.fatCaliper"), value: caliper, needs: t("measures.fatCaliperNeeds") },
  ];
  return (
    <div id="measures-fat" className="flex flex-col gap-3">
      <p className="text-[15px] font-bold text-ink-2">{t("measures.fatTitle")}</p>
      <div className="grid grid-cols-3 gap-2">
        {cells.map((c) => (
          <div key={c.key} className="flex flex-col gap-0.5 rounded-2xl bg-surface-2 px-3 py-2.5">
            <span className="text-xs font-bold text-ink-2">{c.label}</span>
            {c.value ? (
              <>
                <span className="text-xl font-extrabold">
                  {f.number(c.value.pct)}
                  <span className="text-xs font-bold text-muted"> %</span>
                </span>
                <span className="text-[11px] font-semibold text-muted">{f.date(c.value.measuredAt)}</span>
                {c.key !== "scale" && scale && (
                  <span className="text-[11px] font-bold text-ink-2">
                    {tf("measures.fatVsScale", { diff: signed(c.value.pct - scale.pct, (n) => f.number(n)) })}
                  </span>
                )}
              </>
            ) : (
              <span className="text-[11px] leading-3.5 font-semibold text-muted">{c.needs}</span>
            )}
          </div>
        ))}
      </div>
      <Callout icon={FiInfo}>{t("measures.fatAbout")}</Callout>
    </div>
  );
}

/** Body's card: the newest of each measure with its change, and body fat three ways. */
export function MeasuresCard({ profile, measurements }: { profile: ProfileDto; measurements: MeasurementDto[] }) {
  const { t, tf } = useI18n();
  const f = useFormat();
  const when = useWhen();
  const show = useMeasureText(profile);
  const list = useBodyMeasures().data;
  if (!list) return null;
  if (list.length === 0) {
    return (
      <Link id="measures" to="/agregar?tipo=medidas" className="flex items-center gap-3 rounded-3xl border border-line bg-surface p-4 text-ink shadow-card">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[15px] font-extrabold">{t("measures.noneTitle")}</span>
          <span className="text-[13px] font-semibold text-muted">{t("measures.none")}</span>
        </span>
        <span className="inline-flex h-8.5 shrink-0 items-center rounded-full bg-brand px-3.5 text-[13px] font-extrabold text-brand-ink">{t("measures.measure")}</span>
      </Link>
    );
  }
  const latest = latestMeasures(list);
  return (
    <>
      <SectionHeader id="measures" title={t("measures.cardTitle")} aside={tf("measures.lastOn", { when: when(list[0]!.measuredAt) })} />
      <Card padded={false}>
        {latest.map((l) => {
          const delta = l.previous ? l.value - l.previous.value : null;
          const deltaText = delta === null ? null : `${signed(show.value(l.key, delta), (n) => f.number(n, l.key === "suprailiac" ? 0 : 1))} ${show.unit(l.key)}`;
          return (
            <Link key={l.key} id={`measure-tape-${l.key}`} to="/cuerpo/medidas" className="flex items-center gap-2.5 border-t border-line px-4 py-3.5 text-ink first:border-t-0">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[15px] font-bold">{t(`measure.${l.key}` as MessageKey)}</span>
                {l.previous && (
                  <span className="text-xs font-semibold text-muted">
                    {tf("measures.before", { value: `${show.text(l.key, l.previous.value)} ${show.unit(l.key)}`, date: f.date(l.previous.measuredAt) })}
                  </span>
                )}
              </span>
              <span className="text-base font-extrabold whitespace-nowrap">
                {show.text(l.key, l.value)}
                <span className="text-xs font-bold text-muted"> {show.unit(l.key)}</span>
              </span>
              {deltaText !== null &&
                (DOWN_IS_GOOD.has(l.key) && Math.abs(delta!) >= 0.05 ? (
                  <DeltaPill value={delta!} good={delta! < 0} size="sm">
                    {deltaText}
                  </DeltaPill>
                ) : (
                  <span className="shrink-0 text-xs font-bold text-ink-2">{deltaText}</span>
                ))}
            </Link>
          );
        })}
        <div className="border-t border-line p-4">
          <FatThreeWays profile={profile} measurements={measurements} list={list} />
        </div>
        <Link to="/cuerpo/medidas" className="flex min-h-13 items-center justify-between border-t border-line px-4 text-[15px] font-bold text-brand-text">
          {t("measures.seeAll")}
          <FiChevronRight size={18} strokeWidth={2.4} aria-hidden />
        </Link>
      </Card>
    </>
  );
}

/**
 * The charts of the measures: body fat three ways, and one chart per measure. The waist chart is
 * left out where the page already draws one with the weigh-ins' waists (History).
 */
export function MeasureCharts({
  profile,
  measurements,
  list,
  from = -Infinity,
  withWaist,
}: {
  profile: ProfileDto;
  measurements: MeasurementDto[];
  list: BodyMeasureDto[];
  from?: number;
  withWaist: boolean;
}) {
  const { t, tf } = useI18n();
  const f = useFormat();
  const show = useMeasureText(profile);
  const latest = latestMeasures(list);
  const cm = (k: MeasureKey, stored: number) => `${show.text(k, stored)} ${show.unit(k)}`;
  /** What the published references recommend for a measure, next to its newest value. */
  const referenceOf = (k: MeasureKey, value: number, measuredAt: string) => {
    if (k === "waist") {
      // Healthy is under half your height (waist-to-height ratio under 0.5).
      const max = profile.heightCm / 2;
      const vars = { max: cm(k, max), height: cm(k, profile.heightCm), diff: cm(k, Math.abs(value - max)) };
      return tf(value < max ? "measures.refWaistGood" : "measures.refWaistOver", vars);
    }
    const r = measureReference(profile, k, value, measuredAt);
    if (!r) return null;
    if (r.kind === "neck") return tf("measures.refNeck", { max: cm(k, r.max), apnea: cm(k, r.apnea) });
    if (r.kind === "thigh") return tf("measures.refThigh", { min: cm(k, r.min) });
    if (r.kind === "suprailiac") return tf("measures.refSuprailiac", { pct: f.number(r.pct), min: f.number(r.min, 0), max: f.number(r.max, 0) });
    return t("measures.refNone");
  };
  /** The newest value of a measure with its date, and what is recommended. */
  const nowOf = (k: MeasureKey) => {
    const l = latest.find((x) => x.key === k);
    if (!l) return null;
    const text = tf("measures.latest", { value: cm(k, l.value), date: f.date(l.measuredAt) });
    const ref = referenceOf(k, l.value, l.measuredAt);
    return ref ? `${text} ${ref}` : text;
  };
  const inRange = list.filter((m) => Date.parse(m.measuredAt) >= from);
  const fatRows: Row[] = [
    ...measurements
      .filter((m) => Date.parse(m.measuredAt) >= from && isFull(m))
      .map((m) => ({ t: Date.parse(m.measuredAt), scale: bodyFatOf(profile, m)?.value ?? null, navy: null, caliper: null })),
    ...inRange.map((m) => {
      const e = estimatesOf(profile, m);
      return { t: Date.parse(m.measuredAt), scale: null, navy: e.navy, caliper: e.caliper };
    }),
  ].sort((a, b) => a.t - b.t);
  const fatSeries: Series[] = [
    { key: "scale", label: t("measures.fatScale"), kind: "caliche" },
    { key: "navy", label: t("measures.fatNavy"), kind: "xiaomi" },
    { key: "caliper", label: t("measures.fatCaliper"), kind: "third" },
  ];
  const hasEstimate = fatRows.some((r) => r.navy !== null || r.caliper !== null);
  const rows: Row[] = [...inRange]
    .sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt))
    .map((m) => ({
      t: Date.parse(m.measuredAt),
      ...Object.fromEntries(MEASURE_KEYS.map((k) => [k, m[fieldOf(k)] === null ? null : show.value(k, m[fieldOf(k)]!)])),
    }));
  const keys = MEASURE_KEYS.filter((k) => (withWaist || k !== "waist") && list.some((m) => m[fieldOf(k)] !== null));
  return (
    <>
      {hasEstimate && (
        <TrendChart
          title={t("measures.chartFat")}
          rows={fatRows}
          series={fatSeries}
          unit=" %"
          about={t("measures.chartFatAbout")}
          formatTick={(n) => f.number(n, 0)}
          formatValue={(n) => f.number(n)}
        />
      )}
      {keys.map((k) => (
        <TrendChart
          key={k}
          title={`${t(`measure.${k}` as MessageKey)} (${show.unit(k)})`}
          rows={rows}
          series={[{ key: k, label: t(`measure.${k}` as MessageKey), kind: "caliche" }]}
          unit={` ${show.unit(k)}`}
          about={t(k === "waist" ? "about.waist" : (`measures.about.${k}` as MessageKey))}
          now={nowOf(k)}
          empty={t("measures.chartOne")}
          formatTick={(n) => f.number(n, 0)}
          formatValue={(n) => f.number(n, k === "suprailiac" ? 0 : 1)}
        />
      ))}
    </>
  );
}

/** Body > Measures: body fat three ways, the charts and every record. */
export function MeasuresPage({ profile, measurements }: { profile: ProfileDto; measurements: MeasurementDto[] }) {
  const { t, tf } = useI18n();
  const f = useFormat();
  const show = useMeasureText(profile);
  const query = useBodyMeasures();
  const list = query.data ?? [];
  return (
    <div className="flex flex-col gap-3.5">
      <BodyTop subtitle={list.length > 0 ? tf("measures.recordCount", { n: list.length }) : t("measures.subtitle")}>
        <IconLink to="/agregar?tipo=medidas" label={t("measures.measure")}>
          <FiPlus size={20} strokeWidth={2.2} aria-hidden />
        </IconLink>
      </BodyTop>
      {!query.isPending && list.length === 0 && <MeasuresCard profile={profile} measurements={measurements} />}
      {list.length > 0 && (
        <>
          <Card>
            <FatThreeWays profile={profile} measurements={measurements} list={list} />
          </Card>
          <MeasureCharts profile={profile} measurements={measurements} list={list} withWaist />
          <SectionHeader title={t("measures.records")} />
          <Card padded={false}>
            {list.map((m) => {
              const e = estimatesOf(profile, m);
              const values = MEASURE_KEYS.flatMap((k) => {
                const v = m[fieldOf(k)];
                return v === null ? [] : [`${t(`measure.${k}` as MessageKey)} ${show.text(k, v)} ${show.unit(k)}`];
              });
              const fats = [
                e.navy !== null ? `${t("measures.fatNavy")} ${f.number(e.navy)} %` : null,
                e.caliper !== null ? `${t("measures.fatCaliper")} ${f.number(e.caliper)} %` : null,
              ].filter(Boolean);
              return (
                <Link key={m.id} to={`/medidas/${m.id}`} className="flex min-h-16 items-center gap-3 border-t border-line px-4 py-3 text-ink first:border-t-0">
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-[15px] font-bold">
                      {f.dateTime(m.measuredAt)}
                      {m.source === "claude" && <span className="ml-1.5 text-xs font-semibold text-muted">· {t("measures.byClaude")}</span>}
                    </span>
                    <span className="text-[13px] font-semibold text-ink-2">{values.join(" · ")}</span>
                    {fats.length > 0 && <span className="text-xs font-semibold text-muted">{fats.join(" · ")}</span>}
                    {m.note && <span className="text-xs font-semibold text-muted italic">{m.note}</span>}
                  </span>
                  <FiChevronRight size={18} strokeWidth={2.4} className="shrink-0 text-muted" aria-hidden />
                </Link>
              );
            })}
          </Card>
        </>
      )}
    </div>
  );
}

/** Tape measures shown in the form, in order; hip only for women (the Navy formula needs it) or when already measured. */
export function formKeys(profile: ProfileDto, existing?: BodyMeasureDto | null) {
  return TAPE_KEYS.filter((k) => k !== "hip" || profile.sex === "female" || existing?.hipCm != null);
}
