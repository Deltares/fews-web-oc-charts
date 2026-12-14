import '../shared/v5.css'
import {
  axis,
  createPlot,
  createTable,
  histogram,
  line,
  linearScale,
  timeScale,
  type DisplayConversionOptions,
} from '@lib'

function required<T extends HTMLElement>(selector: string) {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`The compact axis example is missing ${selector}.`)
  return element
}

const displays: Record<string, DisplayConversionOptions> = {
  m: { unit: 'm', scale: 1, digits: 2 },
  ft: { unit: 'ft', scale: 1 / 0.3048, digits: 1 },
}
// 51 ensemble members, binned into 14 bins over their range.
const members = Array.from(
  { length: 51 },
  (_, index) => 1.2 + Math.sin(index * 1.7) * 0.6 + index / 60,
)
const low = Math.min(...members)
const high = Math.max(...members)
const edges = Array.from({ length: 15 }, (_, index) => low + ((high - low) * index) / 14)
const ends: [number, number] = [edges[0], edges.at(-1)!]
const margins = { top: 0, right: 0, bottom: 0, left: 0 }

function lens(host: HTMLElement) {
  const level = linearScale({
    domain: ends,
    unit: { source: 'm', datum: 'NAP', display: displays.m },
  })
  const levelAxis = axis('level', {
    position: 'bottom',
    style: 'compact',
    tickValues: edges,
    labelValues: ends,
  })
  createPlot(host, {
    width: 220,
    height: 69,
    margins,
    directions: { level: 'x', count: 'y' },
    scales: { level, count: linearScale({ nice: true }) },
    axes: [levelAxis],
    marks: [
      histogram(createTable({ row: members.map((_, index) => index), member: members }), {
        x: 'member',
        scales: { x: 'level', y: 'count' },
        bins: edges,
        fill: '#4477aa',
      }),
    ],
  })
  return { level, levelAxis }
}

const lenses = [lens(required('#light')), lens(required('#dark'))]

const hour = 3_600_000
const start = Date.UTC(2026, 11, 13)
const hours = Array.from({ length: 49 }, (_, index) => start + index * hour)
createPlot(required('#time'), {
  width: 220,
  height: 69,
  margins,
  directions: { t: 'x', q: 'y' },
  scales: {
    t: timeScale({ domain: [hours[0], hours.at(-1)!], timeZone: 'UTC' }),
    q: linearScale(),
  },
  axes: [
    axis('t', {
      position: 'bottom',
      style: 'compact',
      tickValues: hours.filter((_, index) => index % 6 === 0),
      labelValues: hours.filter((_, index) => index % 12 === 0),
      locale: 'en-GB',
    }),
  ],
  marks: [
    line({
      x: 't',
      y: 'q',
      xValues: hours,
      yValues: hours.map((_, index) => Math.sin(index / 5)),
      stroke: '#4477aa',
    }),
  ],
})

const unit = required<HTMLSelectElement>('#unit')
const every = required<HTMLInputElement>('#every')
const afterLast = required<HTMLInputElement>('#after-last')
function apply() {
  for (const { level, levelAxis } of lenses) {
    level.update({ unit: { display: displays[unit.value] } })
    levelAxis.update({
      labelValues: every.checked ? edges : ends,
      unitPosition: afterLast.checked ? 'after-last' : 'hidden',
    })
  }
  for (const span of document.querySelectorAll('.unit')) span.textContent = `${unit.value} NAP`
}
for (const control of [unit, every, afterLast]) control.addEventListener('change', apply)
