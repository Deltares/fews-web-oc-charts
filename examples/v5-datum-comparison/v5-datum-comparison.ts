import '../shared/v5.css'
import './v5-datum-comparison.css'
import {
  alignGroup,
  axis,
  createPlot,
  line,
  linearScale,
  rule,
  text,
  timeScale,
  zoom,
  type Plot,
  type ScaleHandle,
} from '@lib'

// Compares vertical datums in one chart with the v5 API as it is today (issue #292).
//
// The #292 model, applied here by hand because the library does not have it yet:
// - stored values stay in their source unit and source datum;
// - a per-series datum shift {from, to, offset} and an axis unit conversion
//   {unit, scale, offset, digits} are applied for presentation only;
// - one axis = one unit + one datum; mixing is refused, never drawn silently.

const levelHost = document.querySelector<HTMLElement>('#level')
const differenceHost = document.querySelector<HTMLElement>('#difference')
const rightAxisSelect = document.querySelector<HTMLSelectElement>('#right-axis')
const status = document.querySelector<HTMLOutputElement>('#status')
if (!levelHost || !differenceHost || !rightAxisSelect || !status) {
  throw new Error('The datum comparison example is missing required elements.')
}
const statusOutput: HTMLOutputElement = status

/** Datum shift per series: value in `to` = value in `from` + offset (offset in source unit). */
interface DatumShift {
  readonly from: string
  readonly to: string
  readonly offset: number
}

/** Axis unit conversion: display = value × scale + offset. */
interface UnitConversion {
  readonly unit: string
  readonly scale: number
  readonly offset: number
  readonly digits: number
}

const metre: UnitConversion = { unit: 'm', scale: 1, offset: 0, digits: 2 }
const foot: UnitConversion = { unit: 'ft', scale: 1 / 0.3048, offset: 0, digits: 1 }

// Approximate tidal levels at Vlissingen in m NAP. Illustrative, not official values.
const levels = [
  { id: 'mhw', name: 'MHW', nap: 2.0, stroke: '#7556a8' },
  { id: 'msl', name: 'MSL', nap: 0.05, stroke: '#5c6b77' },
  { id: 'mlw', name: 'MLW', nap: -1.75, stroke: '#7556a8' },
  { id: 'lat', name: 'LAT', nap: -2.7, stroke: '#c45508' },
] as const
const latNap = levels[3].nap

// The right axis of the upper panel reads NAP values in LAT: a datum shift NAP -> LAT.
const napToLat: DatumShift = { from: 'NAP', to: 'LAT Vlissingen', offset: -latNap }
// Terneuzen is stored against a local gauge zero 5.00 m below NAP (illustrative).
const terneuzenToNap: DatumShift = { from: 'Terneuzen gauge zero', to: 'NAP', offset: -5 }

// --- Synthetic data: 3 days of 10-minute values -----------------------------------------------

const minute = 60_000
const hour = 60 * minute
const step = 10 * minute
const start = Date.UTC(2026, 2, 9)
const end = start + 72 * hour
const count = (end - start) / step + 1
const times = Float64Array.from({ length: count }, (_, index) => start + index * step)

/** M2 + S2 + M4 tide around MSL with a modest wind set-up on the second day, in m NAP. */
function tide(time: number, amplitude: number, lagHours: number) {
  const hours = (time - start) / hour
  const phase = hours - lagHours
  const astronomical =
    1.72 * Math.cos((2 * Math.PI * phase) / 12.42 + 0.4) +
    0.46 * Math.cos((2 * Math.PI * phase) / 12 - 0.6) +
    0.14 * Math.cos((2 * Math.PI * phase) / 6.21 + 1.2)
  const setUp = 0.32 * Math.exp(-(((hours - 38) / 10) ** 2))
  const noise = 0.015 * Math.sin(hours * 7.3) + 0.01 * Math.sin(hours * 13.1 + 1)
  return 0.05 + amplitude * astronomical + setUp + noise
}

// Stored series, each in its own source datum. These arrays are never changed.
const vlissingen = { datum: 'NAP', values: times.map((time) => tide(time, 1, 0)) }
const terneuzen = {
  datum: terneuzenToNap.from,
  values: times.map((time) => tide(time, 1.08, 0.35) - terneuzenToNap.offset),
}

/** Presentation-only datum shift; returns a new array and leaves the stored values alone. */
function shifted(values: Float64Array, shift: DatumShift) {
  return values.map((value) => value + shift.offset)
}

/** Refuses a series whose datum is not the axis datum, instead of drawing it silently. */
function inDatum(
  series: { datum: string; values: Float64Array },
  datum: string,
  shift?: DatumShift,
) {
  if (series.datum === datum) return series.values
  if (shift && shift.from === series.datum && shift.to === datum)
    return shifted(series.values, shift)
  throw new Error(`Refused: series in ${series.datum} cannot be drawn on an axis in ${datum}.`)
}

const vlissingenNap = inDatum(vlissingen, 'NAP')
const terneuzenNap = inDatum(terneuzen, 'NAP', terneuzenToNap)
// Case 3: the gap as data. A difference of two series in the same datum has no datum itself.
const difference = terneuzenNap.map((value, index) => value - vlissingenNap[index])

// --- Scales ------------------------------------------------------------------------------------

const t = timeScale({ domain: [start, end], timeZone: 'UTC' })
const nap = linearScale({ domain: [-3.2, 2.8] })
// No fixed domain: the difference autoscales to its data.
const gap = linearScale({ padding: 0.1, nice: true })

// MISSING LIBRARY FEATURE (input for #292): a linked axis. v5 can bind two axis() marks to the
// same scale, and axis.format can relabel ticks, but the ticks are always computed in the
// scale's own domain. Relabelling NAP ticks as LAT gives 0.70, 1.20, 1.70 ... instead of nice
// LAT ticks. There is no way to give an axis its own {datum shift, unit conversion} and have
// ticks computed in that display space.
//
// Closest honest version with today's API: a second, presentation-only scale whose domain is
// kept in step with the data scale through a domain subscription. No mark is drawn against it.
const napView = linearScale({ domain: [-3.2, 2.8] })
const gapView = linearScale({ domain: [-0.5, 0.5] })

let rightMode = rightAxisSelect.value as 'm' | 'ft' | 'relabel'
const conversion = () => (rightMode === 'ft' ? foot : metre)
const toLatDisplay = (value: number) =>
  (value + napToLat.offset) * conversion().scale + conversion().offset
// A difference converts by the unit factor only: no datum offset, no unit offset.
const toGapDisplay = (value: number) => value * conversion().scale

/**
 * Keeps `view` at `map(source.domain)`. It listens to both scales because the zoom plugin
 * also zooms the view scale on its own (it cannot know the scale is derived), and a zoom
 * reset restores the view scale's initial domain, which is stale after a unit change.
 * Subscriptions run in the frame scheduler, so the view can trail the source by one frame.
 */
function link(
  plot: Plot,
  source: ScaleHandle<'linear'>,
  view: ScaleHandle<'linear'>,
  map: (value: number) => number,
) {
  const sync = () => {
    const [low, high] = source.domain.get()
    const wanted = [map(low), map(high)] as const
    const [viewLow, viewHigh] = view.domain.get()
    const tolerance = Math.abs(wanted[1] - wanted[0]) * 1e-9
    if (Math.abs(viewLow - wanted[0]) > tolerance || Math.abs(viewHigh - wanted[1]) > tolerance) {
      view.update({ domain: wanted })
    }
  }
  plot.subscribe(source.domain, sync, { immediate: true })
  plot.subscribe(view.domain, sync)
  return sync
}

// --- Axes --------------------------------------------------------------------------------------

const timeAxis = axis('t', { position: 'bottom', label: 'Time (UTC)', tickCount: 6 })
const napAxis = axis('nap', { position: 'left', label: 'Water level', unit: 'm NAP', grid: true })
const latAxis = axis('napView', { position: 'right', label: 'Water level', unit: 'm LAT' })
// The format-only alternative: a second axis on the NAP scale itself. Honest about the value,
// but the ticks sit at nice NAP values, so the LAT labels are not round numbers.
const relabelledAxis = axis('nap', {
  id: 'nap-relabelled',
  position: 'right',
  label: 'Water level',
  unit: 'm LAT (NAP ticks)',
  format: (value) => toLatDisplay(Number(value)).toFixed(metre.digits),
})
const gapAxis = axis('gap', {
  position: 'left',
  label: 'Difference',
  unit: 'm',
  grid: true,
  tickCount: 4,
})
const gapViewAxis = axis('gapView', {
  position: 'right',
  label: 'Difference',
  unit: 'm',
  tickCount: 4,
})

// --- Marks -------------------------------------------------------------------------------------

// Case 2: datum reference lines, drawn in the plot's datum (NAP) with their level as label.
const signed = (value: number) => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(2)}`
const referenceRules = levels.map((level) =>
  rule({ id: level.id, scale: 'nap', value: level.nap, stroke: level.stroke, strokeWidth: 1 }),
)
const referenceLabels = text({
  id: 'datum-labels',
  x: 't',
  y: 'nap',
  xValues: levels.map(() => start + 2 * hour),
  yValues: levels.map((level) => level.nap),
  textValues: levels.map((level) => `${level.name} = ${signed(level.nap)} m NAP`),
  dy: -4,
  fontSize: 11,
  fill: '#3d4b57',
  textAnchor: 'start',
  dominantBaseline: 'text-bottom',
})

const alignment = alignGroup()
const margins = { left: 72, right: 72, top: 16, bottom: 48 }

// Case 1: the water level is drawn once, against NAP.
const levelPlot = createPlot(levelHost, {
  align: alignment,
  margins,
  directions: { t: 'x', nap: 'y', napView: 'y' },
  scales: { t, nap, napView },
  axes: [timeAxis, napAxis, latAxis],
  marks: [
    ...referenceRules,
    referenceLabels,
    line({
      id: 'vlissingen',
      label: 'Vlissingen',
      x: 't',
      y: 'nap',
      xValues: times,
      yValues: vlissingenNap,
      stroke: '#1677a6',
      strokeWidth: 2,
      digits: 2,
    }),
  ],
  plugins: [zoom({ mode: 'xy' })],
})

// Case 3: the gap as data, sharing the time scale.
const differencePlot = createPlot(differenceHost, {
  align: alignment,
  margins,
  directions: { t: 'x', gap: 'y', gapView: 'y' },
  scales: { t, gap, gapView },
  axes: [
    axis('t', { position: 'bottom', label: 'Time (UTC)', tickCount: 6 }),
    gapAxis,
    gapViewAxis,
  ],
  marks: [
    rule({ id: 'zero', scale: 'gap', value: 0, stroke: '#5c6b77', strokeWidth: 1 }),
    line({
      id: 'terneuzen-minus-vlissingen',
      label: 'Terneuzen − Vlissingen',
      x: 't',
      y: 'gap',
      xValues: times,
      yValues: difference,
      stroke: '#d17b0f',
      strokeWidth: 1.5,
      digits: 2,
    }),
  ],
  plugins: [zoom({ mode: 'xy' })],
})

const syncLat = link(levelPlot, nap, napView, toLatDisplay)
const syncGap = link(differencePlot, gap, gapView, toGapDisplay)

function applyRightMode() {
  const unit = conversion().unit
  latAxis.update({ unit: `${unit} LAT` })
  gapViewAxis.update({ unit })
  levelPlot.update({
    axes: [timeAxis, napAxis, rightMode === 'relabel' ? relabelledAxis : latAxis],
  })
  syncLat()
  syncGap()
  statusOutput.textContent =
    rightMode === 'relabel'
      ? 'Right axis: NAP ticks relabelled in LAT (axis.format). Labels are exact but not round.'
      : `Right axis: linked view scale in ${unit} LAT. Difference: × ${conversion().scale.toFixed(4)}, no offset.`
}

rightAxisSelect.addEventListener('change', () => {
  rightMode = rightAxisSelect.value as typeof rightMode
  applyRightMode()
})
applyRightMode()

function dispose() {
  levelPlot.destroy()
  differencePlot.destroy()
}

window.addEventListener(
  'pagehide',
  (event) => {
    if (!event.persisted) dispose()
  },
  { once: true },
)
import.meta.hot?.dispose(dispose)
