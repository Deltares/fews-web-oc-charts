# FEWS Web OC Charts

## Entry points

The package root exports the v4 classes and the v5 API. Applications that use only
v5 can import from `@deltares/fews-web-oc-charts/v5` instead:

```ts
import { createPlot, line, timeScale } from '@deltares/fews-web-oc-charts/v5'
```

Seven names exist in both APIs: `BrushMode`, `ZoomMode`, `AxisOptions`, `ScaleOptions`,
`TextOptions`, `TooltipOptions` and `ZoomOptions`. The package root keeps their v4 meaning, so
import the v5 meaning from `./v5`.

Both entry points can be tree-shaken. The v5 entry also keeps the v4 type
declarations out of type checking: it needs no `@types/d3`, `@types/luxon` or
`csstype`, and it works with `moduleResolution: node16` and `nodenext`.

## Chart background

Plots are transparent outside the plotting canvas, matching v4. By default,
`background: 'canvas'` applies the theme background only to the canvas (the
sector or annulus for polar plots). Set `--fews-chart-background` to customize
that color. Axes, titles and outer margins keep the host's background visible.

Use `background: 'plot'` to explicitly color the entire plot instead.

The default theme uses neutral grays:

| Token                     | Light     | Dark      |
| ------------------------- | --------- | --------- |
| `--fews-chart-background` | `#ffffff` | `#0a0a0a` |
| `--fews-chart-foreground` | `#525252` | `#a3a3a3` |
| `--fews-chart-grid`       | `#e5e5e5` | `#262626` |

Tooltips, cross-section labels and axis callouts use a white background in light
mode and a black background in dark mode. Callout and tooltip text also follows
the theme; cross-section sample labels retain their series colors. Override
`--fews-chart-tooltip-background` and `--fews-chart-tooltip-color` on the plot host
to customize these colors, including tooltips portalled to the document body.
With `theme: 'auto'`, the colors follow the system color scheme. Set `themeElement`
to observe live CSS class/style changes, as with other theme tokens.

Mouseover crosshair callouts render above persistent cross-section callouts and
sample labels, regardless of plugin installation order.

## Fonts

Charts use the plot host's computed `font-family` and a 12 px size unless the theme
tokens below are set on the host (or `themeElement`). The base pair is
`--fews-chart-font-family` and `--fews-chart-font-size`, with optional
`--fews-chart-font-weight` and `--fews-chart-font-variant-numeric`.

Tick labels, tooltips and time labels default to `tabular-nums` so digits line up; set their
`font-variant-numeric` token (or the base one) to change that.

Each text role has its own tokens, which fall back to the base ones:

| Role        | Prefix                     | Text                                                                        |
| ----------- | -------------------------- | --------------------------------------------------------------------------- |
| Tick labels | `--fews-chart-tick-`       | Axis tick labels, cartesian and polar                                       |
| Axis titles | `--fews-chart-axis-label-` | Axis labels and units                                                       |
| Plot title  | `--fews-chart-title-`      | The plot `title`                                                            |
| Legend      | `--fews-chart-legend-`     | Built-in legend labels (group headings stay semibold)                       |
| Tooltip     | `--fews-chart-tooltip-`    | HTML tooltip, crosshair, current-time, time-marker and cross-section labels |
| Time labels | `--fews-chart-time-label-` | Labels of `currentTime` and `timeMarkers` with `style: 'plain'`             |

Append `font-family`, `font-size` (pixels), `font-weight` or `font-variant-numeric`
to the prefix:

```css
.chart-host {
  --fews-chart-font-size: 12px;
  --fews-chart-tick-font-size: 11px;
  --fews-chart-axis-label-font-weight: 600;
  --fews-chart-title-font-size: 14px;
}
```

Layout measures every role with its own font: axis margins, the title band (twice the
title size), legend columns and badge widths. Set fonts through these tokens rather than
CSS on the SVG text, which the layout would not measure. Text marks keep their own
`fontFamily`, `fontSize` and `fontWeight` options and default to the base font.

Font families must be real font-family lists. A CSS-wide keyword such as
`--fews-chart-font-family: inherit` counts as unset; when nothing is set on the host
or its ancestors, the host's computed `font-family` is used.

## Automatic mark color contrast

FEWS configuration colors can be retained as source colors while improving their
visibility against the current theme:

```ts
const plot = createPlot(host, {
  theme: 'auto',
  colorContrast: 'auto',
  // scales, marks, plugins, ...
})
```

`colorContrast` defaults to `'none'`, preserving exact configured colors. Opting
into `'auto'` adjusts OKLCH lightness only when contrast is insufficient, preserving
hue and reducing chroma only when needed to fit sRGB. It targets **3:1 for mark
colors**, both on the plot background and on the tooltip background, and **4.5:1 for
colored text** on the background it is drawn on. The original mark configuration is never
modified; switching themes recalculates from the original colors rather than
repeatedly modifying an adjusted color.

Adjustment applies to lines, markers, fills, rules, text and vector marks, including
composite layers and their SVG/canvas renderers, legend swatches and highlights.
A mark color must reach its target against the plot background, where the mark is drawn,
and against the tooltip background, where its symbol is repeated, so both show the same
color. Text marks also use both. Tooltip names and cross-section sample labels are only
drawn on the tooltip background, so they use only that one.
Heatmap color-scale mappings and
their swatches remain unchanged because their colors encode values. Ensemble spread
bands are translucent context areas and also keep their configured fill, so they do
not darken behind the median and control lines drawn over them; give those lines a
`halo` (e.g. `median: { halo: 2 }`, a background-coloured outline of that many pixels
on each side) to keep them legible where bands overlap.

The comparison uses `--fews-chart-background` and `--fews-chart-tooltip-background` (or
their theme defaults), never transparent outer margins or an external legend's host
background. Changing either one recalculates the colors. In a dark plot with
`currentTime({ futureTint: true })` the tint is lighter than the background, so mark colors also
reach their target on the tinted background. When no color suits the plot, the tooltip and the
tint, the tint gives way first. A tint that darkens the background, as in light
plots, changes no color.
A translucent plot background, or `none`, is left out of the comparison, because what is
behind it is unknown; translucent tooltip backgrounds are rejected by automatic adjustment. If no
lightness reaches the target on both backgrounds, such as a mid-gray plot with a white
tooltip, the plot background decides. CSS color variables and `currentColor` resolve in the
plot host/theme context. Observe live host class/style changes with `themeElement`.
SVG paint servers such as gradients, `none` and context paints are left intact.

Alpha and separate fill opacity are preserved. Alpha is included in the contrast
calculation; when its target cannot be reached without changing alpha, adjustment
uses the highest attainable contrast. Separate fill opacity is not increased or
included in the target, so shaded areas retain their intended transparency.
This improves visibility, but does not guarantee accessibility for translucent
fills, thin lines, overlapping marks, or distinguishability between series.
Colors of the same hue that are all too dark (or too light) move to about the same
lightness, so they can end up nearly equal. On a `#383838` plot, for example, `blue`,
`mediumblue`, `navy` and `royalblue` become almost the same blue, `black`, `dimgray` and
`gray` the same gray, and `maroon`, `darkred` and `brown` the same red. Use different hues,
dashes or markers for series that must be told apart.

Use `plot.update({ colorContrast: 'none' })` to disable adjustment, or
`plot.update({ colorContrast: undefined })` to restore the default.

### The same color outside a plot

`adjustMarkColor(color, context)` returns the color a mark gets in a plot with
`colorContrast: 'auto'`, for example for the header of a table with the same series. Describe
the plot, not the contrast: the function knows the targets and the backgrounds that count.

```ts
import { adjustMarkColor } from '@deltares/fews-web-oc-charts'

const stroke = adjustMarkColor(series.color, {
  theme: 'dark', // the `theme` of the plot
  background: getComputedStyle(element).getPropertyValue('--canvas-fill'),
  colorContrast: settings.colorContrast, // 'none' returns the color unchanged
})
```

`background` is the value of `--fews-chart-background` of the plot. For a plot with
`currentTime({ futureTint: true })`, also pass `futureTint: { color, opacity }`: the values of
`--fews-chart-future-tint` (or else `--fews-chart-accent`) and
`--fews-chart-future-tint-opacity`, each optional as in the plot. Pass `tooltipBackground`
only if the plot sets `--fews-chart-tooltip-background`; otherwise the default of the theme
counts, as in the plot. An empty string stands for an unset variable.

There is no element to resolve the colors against, so values that depend on one throw an error:
`var()`, `currentColor`, keywords such as `inherit`, and `light-dark()` and system colors such
as `Canvas`, which follow the `color-scheme` of the element. Pass the computed color. `getPropertyValue()` on an element
gives the value of a custom property with its variables filled in. Modern notations such as
`oklch()` and `color-mix()` work, and are converted to sRGB as in the plot. That conversion
needs a browser; hex, `rgb()`, `hsl()` and named colors also work in a unit test without one,
if `theme` is `light` or `dark`. The function does not follow theme changes by itself: call it
again when the theme changes. Recent results are kept, so calling it on every render is cheap.

## Tooltip formatting

Coordinate visibility defaults to the value axis: `axis: 'x'` shows only y,
`axis: 'y'` shows only x, and `axis: 'xy'` shows both. Override these defaults
with `showX` and `showY`; passing `undefined` restores automatic visibility,
including after axis updates. `coordinateLabels` defaults to `false`; set it to
`true` to prefix coordinates with `x:` and `y:` in both visible and accessible
text, including time coordinates and heatmap ranges. These v5 defaults replace
the previous always-visible coordinates and implicit prefixes.

For vertical profiles, no application-specific renderer is needed:

```ts
const profileTooltip = tooltip({
  axis: 'y',
  position: 'top',
  crosshair: depthCrosshair,
  formatUnit: (context) => (context.scale === 'speed' ? 'm/s' : ''),
})
```

Only sampled x values appear; depth stays in the crosshair callout even between
samples. Explicit `showX: true, showY: false, coordinateLabels: false` gives the
same display. These options control coordinates, not composite raw values,
stacks/bounds or independent heatmap cell values. Tooltip names use the configured
legend label for every supported mark, including static lines and marker-only
lines, falling back to the mark ID or its built-in name when no label is set.

Use optional formatter hooks to customize tooltip values, units and ranges:

```ts
import { tooltip } from '@deltares/fews-web-oc-charts'

const inspection = tooltip({
  digits: 2,
  formatValue: (_value, context) => context.defaultText,
  formatUnit: (context) => (context.scale === 'discharge' ? 'm3/s' : ''),
  formatRange: (_lower, _upper, context) => `[${context.defaultText}]`,
})
```

`formatValue(value, context)` receives the raw coordinate, sample value or range
endpoint. `context.defaultText` preserves the built-in precision, category text,
and time-scale locale/time-zone formatting. `formatRange(lower, upper, context)`
receives raw endpoints for composite bounds (bars, histograms and stacked areas)
and heatmap x/y ranges; its default text joins the `formatValue` results with an
en dash. `formatUnit(context)` receives the formatted text as `defaultText` and
returns a suffix, appended with a space once per value or complete range.
Return an empty string for no unit. All hooks must return strings; errors propagate.

The exported `TooltipFormatContext` includes the `mark`, the `layer` (`{ id, label }`, for bars and
stacked areas), raw `hit` (including stack information where applicable), `axis`, named `scale`, `digits`, and
`defaultText`. Axis is `x` or `y`, or `value` for a heatmap cell's independent value
(which has no named positional scale). Horizontal composite values and bounds use
their x axis. Units are supplied by the hook, not inferred from axis labels.

Hooks affect both visible text and accessible labels, never source data or
crosshair callouts. Enabled linked crosshair coordinates are omitted from visible
text only when their displayed text exactly matches the tooltip's text, including units.
Hidden coordinates are omitted from both visible and accessible text. Formatter
results are rendered as plain text, not HTML.

Replace hooks using `inspection.update({ formatValue: ... })`, or pass `undefined`
to restore the default. Without hooks, existing formatting is unchanged.

Single-valued bars omit the implicit layer name. Explicit bar and stacked-area
layers show their label, falling back to their declared id. A labelled mark names
its layer rows `<mark label> · <layer label>`; a mark without a label names them by
the layer label alone, as the legend does.

Composite bounds (bars, histograms and stacked areas) default to `bounds: 'stacked'`:
only hits with a stack id append `bounds: lower–upper`. Use `bounds: 'always'`
to include unstacked bounds, or `bounds: 'never'` to omit bounds even for stacks.
Stack names remain visible independently of this setting. Visible text and
accessible labels follow the same policy; heatmap coordinate ranges are unaffected.
Change it with `inspection.update({ bounds: 'always' })`, or pass `undefined` to
restore `'stacked'`.

### Tooltip rows, header and layout

`formatValue` already receives the `mark`, so values can be formatted per mark,
e.g. centimetres for water levels and whole hectopascals for pressure:

```ts
const digits = new Map([
  [waterLevel, 2],
  [pressure, 0],
])
tooltip({
  formatValue: (value, context) =>
    typeof value === 'number' && context.axis !== 'x'
      ? value.toFixed(digits.get(context.mark) ?? 1)
      : context.defaultText,
})
```

Each row is a name followed by details (coordinates, values, stack, bounds…). Use
`formatEntry(entry, context)` to change or hide rows after their default text is
built. `entry` has the default `name` and `details`; each detail has a `key`
(`x`, `y`, `value`, `stack`, `bounds`, `member`, `range` or `probability`), an
optional `label` (shown as `label: text`) and its `text`. Return `undefined` to
keep the row, `null` to hide it, or `{ name?, details?, accessibleLabel? }` to
replace parts; strings in `details` are shown as they are. The accessible label
is rebuilt from the result unless you return one.

`context` says what the row describes, with raw numbers rather than text:

| `context.kind` | Row                                           | Extra context                                                              |
| -------------- | --------------------------------------------- | -------------------------------------------------------------------------- |
| `series`       | A line, series or histogram sample            | `hit.x`, `hit.y`                                                           |
| `layer`        | A bar or stacked-area layer                   | `layer: { id, label }`; `hit.value`, `hit.lower`, `hit.upper`, `hit.stack` |
| `heatmap`      | A heatmap cell                                | `hit.value` and the cell's x/y edges                                       |
| `ensemble`     | The nearest ensemble member or statistic line | `hit.member`, `hit.statistics`                                             |
| `ensemblePart` | An ensemble band, median, mean or control row | `part` (`part.band` holds a band's percentiles)                            |
| `exceedance`   | The ensemble exceedance row                   | `exceedance: { threshold, probability }`                                   |

`context.markLabel` is the mark's `label`, or `undefined` when its name falls back
to its id. On a time axis `context.ownX` is the time of the sample when it reads
differently from the time in the header, and `undefined` when it reads the same.

Names and values use the tooltip text color; the symbol before the name has the
color of the series.

`formatHeader(context)` adds one line above the rows. It receives the inspected
`x` (the crosshair's x coordinate, else the time of the pointer on a time axis, else
the first row's sample), its `scale`, the x formatted as a coordinate (`defaultText`)
and the rows' final text and `state`. Combine it with `showX: false` to show a shared
time once instead of on every row. The header also starts the tooltip's accessible
label.

The tooltip takes another side than `position` where it would otherwise cover the
pointer.

`maxDistance` leaves out a mark whose nearest sample is more than that many CSS
pixels from the pointer along the tooltip axis, so sparse series (observations,
late reports) don't show a value from another time.

`layout: 'columns'` aligns the names and right-aligns their details in a grid, so
the default `tabular-nums` tooltip digits line up.
The default `layout: 'inline'` follows each name with its details.

A meteogram panel with an ensemble plume and a probability bar per warning level:

```ts
tooltip({
  crosshair: timeCrosshair,
  showX: false,
  layout: 'columns',
  maxDistance: 20,
  formatUnit: () => 'm',
  formatHeader: ({ x }) => (typeof x === 'number' ? formatTime(x) : undefined),
  formatEntry: (entry, context) => {
    if (context.kind === 'ensemble') return null
    if (context.part?.band) {
      const [low, high] = context.part.band
      return { name: `P${low}–P${high}` }
    }
    if (context.kind === 'layer' && context.mark === probability) {
      const level = warningLevels[context.layer!.id]
      const hit = context.hit as CompositeHit
      return {
        name: `${level.label} ≥ ${level.value} m`,
        details: [`${Math.round(hit.value * 100)} %`],
      }
    }
    return undefined
  },
})
```

### Series without a value at the pointer

Along a time axis (`axis: 'x'` with a `timeScale`) a row shows a value only when the
series has one at the pointer's time:

- After its last value a series has `ended`, and before its first it has `notStarted`.
- Between two values the nearest one counts, so it is at most half a step away.
- Where values are missing there is a `gap`. Rows that are absent count as missing too
  when the series has a fixed step around the pointer. A series without a fixed step
  uses the values on either side of the pointer, however far apart.
- A bar and the step of an ensemble step curve are current over the time they are drawn.
- A sample within half a pixel of the pointer always counts.
- The first and last value, or a lone one, also count up to 4 pixels outside the series,
  about the radius of a marker, but never more than half a step. `ownX` has the time of
  the value there when it reads differently from the header.

`missing` sets what happens with a series without a value:

| `missing` | Row of a series without a value at the pointer                   |
| --------- | ---------------------------------------------------------------- |
| `hide`    | None (the default)                                               |
| `show`    | A muted row with the text of `formatMissing`, or "–"             |
| `nearest` | Its nearest visible value, from any time, as in earlier versions |

```ts
tooltip({
  missing: 'show',
  formatMissing: ({ state, lastX }) =>
    state === 'ended' ? `ended ${formatShortTime(lastX!)}` : 'no value',
  formatHeader: ({ defaultText }) => defaultText,
  formatEntry: ({ name, details }, { ownX }) =>
    ownX === undefined ? undefined : { name, details: [...details, formatShortTime(ownX)] },
})
```

The context of `formatMissing` has the `state`, the `mark`, `markLabel` and `layer`, the
row's `name`, the inspected `x` with its `scale`, and the time of the values before and
after it (`lastX` and `nextX`, `undefined` when there is none). Return `null` to hide the
row. `formatEntry` is not called for these rows. Muted text keeps a contrast of 4.5:1 or
more. Each row in the DOM has its state in `data-tooltip-state`.

### Many or long rows

The tooltip always stays inside the visible window and never covers the pointer. A tooltip that
does not fit everywhere in the window first wraps its names, over at most two lines, and then
shortens them with an ellipsis; values stay whole. Rows that still do not fit are left out, with
"+12" as the last line. Its size does not depend on the place of the pointer, so rows do not come
and go while the pointer moves. The accessible label keeps all rows.

`sortEntries: 'values-first'` puts series without a value after the others, so they are the first
to be left out. A function compares two rows, like `Array.sort`. It gets their `state`, `name`,
`kind`, `mark`, `markLabel`, `layer`, and the `hit` with the values, which is `undefined` for a
series without a value. `maxRows` limits the number of rows further, and `formatMore` gives the
text of the last line (`''` for no line):

```ts
tooltip({
  missing: 'show',
  sortEntries: 'values-first',
  maxRows: 15,
  formatMore: ({ hidden }) => `and ${hidden} more`,
})
```

An ensemble has a row for each of its parts; a compare function that returns 0 for rows with the
same `mark` keeps them together.

A crosshair that snaps to a mark still moves to the nearest sample of that mark, and the
tooltip then shows the values at that time. Other axes, `axis: 'y'` and `axis: 'xy'` keep
the nearest sample, and so do heatmaps and histograms. `maxDistance` works on top of these
rules, for values only.

## Cross-section labels

`crossSectionSelect` labels each selected line with its value at the selection. By
default the value uses the mark's `digits`, or a precision derived from the y domain.
`format` formats the selected x value in the callout; `formatValue(value, context)`
formats each sample value, with the `mark`, the sample's `x` and `index`, and
`defaultText` in `context`. Its result is also the `value` of the points in
`currentData`.

```ts
crossSectionSelect(now, onChange, {
  x: 'time',
  format: (time) => formatTime(time),
  formatValue: (value, { mark, defaultText }) =>
    mark === pressure ? `${value.toFixed(0)} hPa` : `${defaultText} m`,
})
```

With `draggable: true` the release callback (`onChange` above) runs once, when the drag
ends. `onDrag(value)` reports the value while the line is dragged, at most once per
animation frame, and once more with the final value just before the release callback.
Neither runs for `setValue()`.

```ts
crossSectionSelect(now, (time) => loadMap(time), {
  x: 'time',
  draggable: true,
  onDrag: (time) => previewMap(time),
})
```

### Series without a value at the selection

By default a series without a value at the selection falls back to its last valid point,
and shows that value as if it were current. Set `missing` to tell the difference:

| `missing` | Series that ended before the selection                                         | Gap, or not started yet  |
| --------- | ------------------------------------------------------------------------------ | ------------------------ |
| `last`    | Marker and label of the last valid point, like a current value (the default)   | Last valid point, if any |
| `ended`   | Open marker at the last valid point, and a muted label with its value and time | Nothing                  |
| `hide`    | Nothing                                                                        | Nothing                  |

```ts
crossSectionSelect(selectedTime, onChange, {
  x: 'time',
  missing: 'ended',
  formatEndedAt: (time) => formatShortTime(time), // "0.27 · 01:00"
  labelColor: 'neutral',
})
```

With `ended` and `hide`, the nearest of two points counts, at most half a step away. Exactly on a
missing value is a gap, and before the first value and after the last one there is none. When rows
are missing in a series with a usual step, each remaining row counts for half that step, and in
between is a gap. The step is that of the series itself around the selection, so this also works
for non-equidistant series. Markers, labels, `currentData` and `samples` all follow this rule.

The state depends only on the data and the selected value, not on the zoom. The tooltip has the
same rule on a time scale, but with a small reach, because a pointer cannot point exactly: half a
pixel around each value, and 4 pixels outside the first and last one. At the same time the two can
differ only within that reach.

Set `tolerance` to let the nearest value count up to a fixed distance instead, in x units
(milliseconds on a time scale) and inclusive. It is one value for all series of the plugin, and
the tooltip does not use it. With `interpolate: true` the value is that on the drawn line; where
there is no line, beside a missing value, it is the nearest value.

`last` keeps showing the first point at or after the selection, so its value can differ from that
in the tooltip. Use another mode when both must be equal.

Labels of current values on the same side of the line keep the vertical order of their points,
also when they do not all fit; then they overlap. This holds for every `missing`, so many labels
can be at other places than in 5.0.0-alpha.19 and before.

The muted label uses the tooltip text color, softened where that keeps it at 4.5:1 or more.

Series that ended at the same time share one box, with a row per value and that time once.
Each row has a mark in the color of its series. Equal values at the same place share a row. A
box that would be too high gets more columns. Labels of ended series give way to current
values: they are left out when there is no room near their marker, but the marker stays. Ended
points are in `currentData` too, with `ended: true`.

`labelColor: 'neutral'` shows the values in the tooltip text color, with a small mark in the
series color, instead of in the series color (`'series'`, the default).

`showLabels: false` draws no value labels, e.g. in a small plot. The points, the time below the
line and `currentData` stay. It can change at runtime:

```ts
selection.update({ showLabels: plot.size.get().height > 200 })
```

### The state of every series

`samples` is a signal with one entry per visible series in `marks`, also when it has no value at
the selection. A legend can show it as it is, and then says the same as the plot:

```ts
plot.subscribe(selection.samples, (samples) => {
  for (const { id, name, state, x, value } of samples) {
    if (state === 'value') setLegend(id, name, value)
    else if (state === 'ended') setLegend(id, name, `ended ${formatShortTime(x!)}`)
    else if (state === 'notStarted') setLegend(id, name, `starts ${formatShortTime(x!)}`)
    else setLegend(id, name, 'no value')
  }
})
```

| Field        | Content                                                                                |
| ------------ | -------------------------------------------------------------------------------------- |
| `state`      | `value`, `gap`, `ended` or `notStarted`, also with `missing: 'last'`                   |
| `x`          | Of the value; of the last one after the end, of the first one before the start         |
| `y`, `value` | The value to mark and its label text; `undefined` when the plot marks none             |
| `shown`      | Whether the plot draws it: not when it, or the selection, is outside the visible range |
| `id`, `name` | The mark's id, and its label or the name a tooltip shows by default                    |
| `mark`       | The mark itself                                                                        |

The list is empty while nothing is selected. `samples`, `currentData` (the drawn points) and
`value` work with `subscribe`. They change in the same frame as the plot, and only when their
content does. `formatValue` runs only for values that are drawn, or read through `samples`.

- Series without an `id` all have `undefined` there; use `mark` as the key.
- A handle that is shared by several plots reports the plot that was connected last.
- A plot that is hidden, e.g. with `display: none`, keeps its samples until it is shown again.

## Listening to changes

Use `subscribe()` to observe any library signal, including a shared scale's domain.
Notifications are scheduled and coalesced through the chart frame scheduler:

```ts
import { subscribe, timeScale } from '@deltares/fews-web-oc-charts'

const time = timeScale({ domain: [start, end] })
const stop = subscribe(time.domain, (domain, previous) => {
  // domain: readonly [number, number]; previous: readonly [number, number] | undefined
  model.value = domain
  console.log('Previous domain:', previous)
})

// Later, when the consumer is removed:
stop()
```

The optional `immediate` setting delivers the current value synchronously. Provide an
`AbortSignal` with `{ signal }` to unsubscribe when its controller is aborted. Subscriptions
created inside a reactive scope are disposed with that scope. Use `{ equals }` to override
the signal's equality check.

Use `plot.subscribe()` for subscriptions that should not outlive a plot. It accepts the same
options and returns the same idempotent unsubscribe function, and it also unsubscribes
automatically when the plot is destroyed. Subscribing through a destroyed plot throws.

```ts
const plot = createPlot(element, { scales: { time } })
plot.subscribe(time.domain, (domain) => {
  model.value = domain
})

// No separate cleanup is needed for the subscription:
plot.destroy()
```

Option snapshots are signals too. Subscribe to `time.options` to observe changes to
its explicit and resolved options, including when a full zoom reset clears an explicit
domain even if the visible domain stays the same:

```ts
plot.subscribe(time.options, (options, previous) => {
  console.log('Explicit domain:', options.explicit.domain)
  console.log('Previous explicit domain:', previous?.explicit.domain)
})
```

`domainchange` events continue to report changes to the visible domain, not changes to
the explicit domain option alone. Option notifications are published when resolved options
change; changing only an explicit override to the same resolved value does not notify.

Time scale domains use numeric epoch milliseconds and preserve fractional milliseconds
through domain updates, autoscaling, live-follow windows and projection. Setting
`nice: true` opts into UTC calendar-based domain rounding. Converting endpoints to
JavaScript `Date` objects truncates fractional milliseconds.

A gesture of many steps goes on from the domain in view, so options that change a domain do not count
again with every step. A pan and a zoom with two fingers set the domain exactly, without `nice`,
`padding`, `includeZero` and `symmetric`. The wheel leaves out `nice` and `padding`, and still keeps
zero in the domain with `includeZero` or in its middle with `symmetric`. A box zoom is a single step
and applies all of them. A reset, a domain from the application or a change of one of these options
applies them again.

Continuous scale constructors (`linearScale`, `logScale`, `timeScale`, `degreesScale`,
`angularScale` and `radialScale`) expose domains as `readonly [number, number]`.
`bandScale` exposes `readonly string[]`. These types are retained by `sharedScale()`,
domain updater callbacks and `subscribe()`. Domain options and writes use the same
types; annotate separately declared numeric pairs as tuples rather than `number[]`:

```ts
const domain: [number, number] = [start, end]
const time = timeScale({ domain })
time.domain.update(([from, to]) => [from + 0.25, to + 0.25])
```

Use `ScaleHandle<'time'>` (or another specific kind) when annotating a known scale.
The default `ScaleHandle` and dynamic `plot.scales` bindings remain general-purpose:
their domains contain numbers or strings, and runtime validation still enforces each
scale's domain rules. Brush events also use dynamic scale names and general domains;
forward them through the matching plot binding when the scale kind is not statically known.

For changes associated with a plot, use its typed `on()` method:

```ts
const stop = plot.on(
  'domainchange',
  ({ scale, domain, previous, explicit, source }) => {
    console.log(scale, domain, previous, explicit, source)
  },
  { signal: abortController.signal },
)
```

Domain events identify the scale binding, shared scale handle, effective domain,
whether the domain is explicit, and its source (`zoom`, `wheel`, `pan`, `brush`, `reset`,
`autoscale`, or `api`). `layoutchange` and `legendchange` use the same typed listener API.
Matching bubbling, composed DOM `CustomEvent`s are dispatched on `plot.element`, with
typed `detail` available to `HTMLElement` and `SVGElement` event listeners. Existing
`legendtoggle` and `brush` events are also available through `plot.on()`.

## Highlight width and halo

`highlight()` marks the hovered datum of each inspected mark: a dot on lines, an outline
on bars, areas and heatmap cells, and the full trace of the nearest ensemble member.
`width` sets the stroke width in pixels of traced lines, ticks and outlines (default 1).
`halo` draws every highlight shape beneath itself `halo` pixels wider on each side, in
`--fews-chart-highlight-halo`, which defaults to the plot background (default 0, no
halo). It separates a traced member from the other members of a plume:

```ts
highlight({ axis: 'x', marks: [plume], width: 1.5, halo: 1 })
```

## Horizontal colour code

`heatmap()` draws categorical series, such as the FEWS horizontal colour code display, on a
`bandScale()` y axis. Give its grid `yCategories`, one per row, instead of `yEdges`. Use one
heatmap per series when the series have their own time steps and colours. A `colorScale()` with
`breaks` colours by class: `colors[i]` applies from `breaks[i]` upwards, and lower values get
`unknown`. `NaN` values use `unknown` too (transparent by default).

```ts
const color = colorScale({ breaks: [0, 1, 2], colors: ['#1a9850', '#fee08b', '#d73027'] })
// values[i] colours the period from xEdges[i] to xEdges[i + 1].
const row = createGrid({ xEdges: [t0, t1, t2], yCategories: ['Lobith'], values: [0, 2] })

createPlot(host, {
  scales: { time: timeScale(), station: bandScale({ paddingInner: 0.2 }) },
  axes: [axis('time', { position: 'bottom' }), axis('station', { position: 'left' })],
  marks: [heatmap(row, { scales: { x: 'time', y: 'station' }, color })],
  plugins: [tooltip({ showY: false })],
})
```

Rows follow the mark order, from the bottom up; `reverse: true` on the band scale puts the first
row on top. Text values must be mapped to numbers first.

## Hit testing

`plot.hitTest({ clientX, clientY }, options)` runs the hit tests that `tooltip()` and
`highlight()` use at a client position, for example in a click handler. By default it
returns the single nearest hit of all inspectable marks; `axis: 'x'` or `'y'` returns each
mark's hit along that axis instead, and `marks` restricts the marks tested. It follows no
crosshair and returns no hits outside the plot region. An ensemble hit names the nearest
drawn `member`, or none when a statistic line is nearer.

```ts
plot.element.addEventListener('click', (event) => {
  const [nearest] = plot.hitTest(event, { marks: [plume] })
  if (nearest && nearest.hit.distance <= 8 && 'member' in nearest.hit && nearest.hit.member) {
    plume.update({ control: { member: nearest.hit.member.id } })
  }
})
```

## Updating bands

`band()` (also exported as `range()`) returns a reactive handle. Update interval
data and appearance without replacing the mark or calling `plot.update()`:

```ts
const envelope = band({
  id: 'envelope',
  x: 'time',
  y: 'value',
  xValues: [
    [t0, t0],
    [t1, t1],
  ],
  yValues: [
    [low0, high0],
    [low1, high1],
  ],
  curve: 'linear',
})

envelope.update({
  xValues: [
    [t1, t1],
    [t2, t2],
  ],
  yValues: [
    [low1, high1],
    [low2, high2],
  ],
  fill: '#1677a6',
  opacity: 0.3,
})
```

Updates accept `x`, `y`, `xValues`, `yValues`, `fill`, `opacity`, `curve`,
`shapeRendering`, `label`, `legendGroup` and `visible`.
Omitted fields stay unchanged. Passing `undefined` clears optional styling
(`opacity` returns to 1); both data arrays remain required and must have equal
lengths. Supply both arrays in one update when changing their length. Input ranges
are copied, and invalid updates throw without changing the mark.

Rendering, automatic scale domains and legend symbols react to updates. Existing
interval nodes and curved paths are reused while their geometry type stays the same.
Curved bands still require equal x endpoints and a cartesian plot. New scale bindings
are validated against every plot using the mark before an update is applied; the
target scales must exist and have the correct directions and types. Identity (`id`)
stays fixed; replace the mark to change it.

Legend visibility is preserved when omitted from an update, including changes made
by legend toggles. Use `visible: false` to hide the band or `visible: undefined` to
restore the default (`true`). Set `label: undefined` to remove its legend entry or
`legendGroup: undefined` to ungroup it. Bindings and legend options can be updated
alongside data and style in one atomic patch:

```ts
envelope.update({ y: 'forecast', label: 'Forecast range', legendGroup: 'Forecasts' })
```

## Series gaps

Series y values accept `null` or `NaN` for missing values. Both are stored as `NaN` gaps,
so nullable data from services can be passed directly to `createSeries`, `append`,
`prepend`, `replace`, `upsert` and `fromObjects`. Gaps are ignored by y extents.

```ts
const values = createSeries({ x: [t0, t1, t2], y: [1.2, null, 1.4] })
values.append({ x: [new Date(t3)], y: [null] })
```

## Symbols of bars

By default the symbol of a bar in the legend, the tooltip and a saved image has the
style of the bars. Thin outlines or a light fill, as narrow bars often need, can make
that symbol hard to read. `symbol` styles it apart from the bars:

```ts
bar(data, {
  x: 'time',
  scales: { x: 't', y: 'q' },
  interval: { start: 'time', end: 'end' },
  layout: 'stacked',
  opacity: 0.3,
  stroke: '#4477aa',
  strokeWidth: 0.25,
  symbol: { opacity: 1, strokeWidth: 0 },
  layers: [
    { id: 'rain', y: 'rain', fill: '#4477aa' },
    { id: 'snow', y: 'snow', fill: '#88ccee', symbol: { stroke: '#4477aa', strokeWidth: 1 } },
  ],
})
```

`symbol` takes `fill`, `opacity` (of the fill), `stroke` and `strokeWidth`. A key of a
layer's `symbol` goes before the same key of the mark's `symbol`, which goes before the
style of the bars. `update({ symbol: undefined })` removes it.

## Dashed ensemble members

`members.strokeDasharray` dashes the member lines of an `ensemble()`, in SVG and canvas
rendering, and in the symbols of the legend, the tooltip and a saved image. It takes a
value of the SVG `stroke-dasharray` attribute, such as `'4 3'`. Use lengths: canvas
rendering reads percentages as pixels.

```ts
ensemble(store, { x: 't', y: 'q', members: { strokeDasharray: '4 3' } })
```

## Box zoom and brush-driven domains

`zoom({ mode: 'x' | 'y' | 'xy' | 'auto' })` supports primary-button drag-to-zoom.
In `auto` mode, horizontal and vertical drags zoom that axis, while diagonal drags
zoom both axes. Since wheel zoom and double-click reset have no drag direction to
infer, they apply to both axes allowed by `wheel`.
The selection is shown while dragging and applied on release, with one
`domainchange` event per changed scale and `source: 'zoom'`. Horizontal and vertical
selections show brush-style directional handle guides while dragging; the guides
disappear on release or cancellation and are not persistent resize controls. Selected directions
must span at least 3 SVG pixels; clicks and cancelled drags do not zoom.
Selections are clamped to the plot, continuous scales use their local projections
(including reversed, log and time scales), and band scales are left unchanged.
Horizontal and vertical box zooms hold the other continuous axis at its current
range, rather than autoscaling it to the newly visible data. This also pauses
live follow on that axis. Clearing its domain, updating its autoscale policy, or
resetting that axis resumes automatic domain calculation.
`wheel: 'none'` disables only wheel zoom. `modifier` controls box zoom;
`wheelModifier` independently controls wheel zoom. Omitting `wheelModifier` (or
updating it to `undefined`) makes wheel zoom use `modifier`, preserving the shared
modifier behavior. Double-click reset remains modifier-independent.
Shift-wheel zoom also accepts horizontal wheel deltas, since browsers can redirect
the wheel movement to horizontal scrolling while Shift is held.

For example, use Shift for drag/box zoom, Ctrl for drag-to-pan, and no required
modifier for wheel zoom:

```ts
const navigation = zoom({
  mode: 'x',
  wheel: 'x',
  modifier: ModifierKey.Shift,
  wheelModifier: ModifierKey.None,
})
const panning = pan({ mode: 'x', modifier: ModifierKey.Ctrl })
// Install both handles in the plot's plugins array.
```

Matching brush and pan gestures take precedence over box zoom, independent of plugin
order. To combine interactions, use distinct modifiers, for example default box zoom,
`pan({ modifier: ModifierKey.Ctrl })` and the default Shift brush. A pan with
`modifier: ModifierKey.None` owns all drags, so remove it to enable box zoom.

By default, brush remains selection-only: it does not change domains automatically. Domain
updates made synchronously in a `plot.on('brush', ...)` or DOM `brush` listener
are attributed to `source: 'brush'`:

```ts
plot.on('brush', ({ scales }) => {
  plot.scales.t.scale.domain.set(scales.t)
})
```

Deferred updates (after an `await`, timer or scheduled subscription) are independent
API changes and retain `source: 'api'`.
Echoing an equal persistent selection through `brush.setSelection()` does not cancel
an active drag; changing the controlled selection does. Equal scale domains do not
notify domain subscribers again, but explicit domain writes can still change
autoscale or live-follow behavior.
Box zoom and brush-driven domain updates pause a time scale's live follow window,
just like wheel zoom and pan; reset resumes following.

### Zoom state and reset from code

`state` of a zoom handle tells reactively whether the plot is zoomed and what it shows, and
`reset()` undoes the zoom, e.g. for a button of the application:

```ts
const navigation = zoom({ mode: 'x', wheel: 'x' })

plot.subscribe(navigation.state, ({ zoomed, domains }) => {
  resetButton.hidden = !zoomed
  resetButton.textContent = `Reset zoom (${formatPeriod(domains.time)})`
})
resetButton.addEventListener('click', () => navigation.reset())
```

`zoomed` becomes true by box zoom, wheel, pan and brush-driven domains, and `zoomedScales` names
the scales. It becomes false by a double click, `reset()`, `resumeFollow()`, or another domain
set by the application. Writing the zoomed domain back, as an application that stores it does,
changes nothing; on a time scale it may differ by less than a millisecond, so it can be stored as
`Date`. The same goes for the domain of an axis that a box zoom holds. An axis that is neither
zoomed nor held gets a fixed domain that way, like any domain from the application, so restore only
the domains that belong to a zoom. Shared scales share their state, also between zoom handles.

A box zoom along one axis holds the range of the other axis. That ends together with the zoom, so
also when the application sets another domain, and the axis then follows its data again. A live
time axis that was paused by the box zoom resumes. An axis shared by linked plots is held for as
long as one of them is zoomed, except that `reset()` always releases the axes of its own plots: a
shared live axis then resumes, while the other plot keeps the zoom of its own axis.

`reset()` works like a double click with the `reset` option, but never zooms back in with
`reset: 'toggle'`, and it also resets panned scales outside `mode`. Without a zoom it does
nothing. With `reset: 'initial'` it returns to the `domain` that the application set last. A
double click differs there: it returns to the `domain` that the scale had when the plugin was
installed, so it also undoes later domains from the application.

## Reading, moving and zooming with a finger

`touchGestures()` gives a finger its own gestures. It is a plugin, so a plot without it handles
touch as before. Only touch changes, decided per event: on a laptop with a touch screen, the mouse
and the pen keep `zoom()`, `pan()` and the hover of `crosshair()` and `tooltip()`.

```ts
const gestures = touchGestures({ axis: 'x' }) // 'y' for e.g. a vertical profile
const plot = createPlot(element, {
  scales: { time, level },
  axes,
  marks,
  plugins: [zoom({ mode: 'auto' }), crosshair({ mode: 'x' }), gestures],
})
```

| Gesture                              | What it does                                                                      |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| Tap or sideways drag in a plot       | Places the reading line, which stays after lifting                                |
| Tap in the chart but not in the plot | Removes the reading line                                                          |
| Drag along the axis                  | Pans the scales along `axis`                                                      |
| Two fingers                          | Zoom the scales along `axis` around their middle, and pan when they move together |
| Up and down                          | Scrolls the page                                                                  |

- The axis can be dragged from 16 px inside the plot to the end of its labels, over 44 px or more
  when the chart has that room. An axis with `crossAt` does not count. A chart without an axis in the
  direction of `axis`, e.g. the upper one of two charts above one time axis, has no strip: there one
  finger only reads, and two fingers move and zoom.
- The reading line appears when the finger moves sideways or lifts, so scrolling the page does not
  touch it. When the browser takes over a gesture to scroll, the line and the scales go back to where
  they were before the first finger. That is no choice of the user, so the `domainchange` event does
  not have the source of the gesture but the one that the domain had before, e.g. `autoscale`, `api`
  or that of an earlier zoom.
- A second finger ends what the first one did. After one of two fingers lifts, the other does
  nothing until it lifts too.
- The zoom follows the distance of the fingers along `axis`. Fingers that spread across it zoom
  nothing.
- Two quick taps do not reset the zoom like a double click; use `reset()` of the zoom handle for a
  button.
- Changes have the sources `pan` and `zoom`. They count as zoomed, pause a live window and are
  undone by a reset, like those of the mouse. Two fingers hold the range of the other axis like a
  box zoom does. The options of `zoom()` and `pan()` do not matter for touch, nor do the plugins
  have to be installed.
- The handles of `brush()` and of a draggable `crossSectionSelect()` keep their own drag.
- The plugin sets the CSS `touch-action` of the plot to `pan-y`, or to `pan-x` with `axis: 'y'`.

### The reading line

The line is the pointer of the plot, so `crosshair()`, `highlight()`, `tooltip()` and
`plot.pointer` follow it like a mouse. `pinned` tells it apart from a mouse:

```ts
plot.subscribe(plot.pointer, ({ x, inside, pinned }) => {
  showValues(inside ? x.get('time') : undefined, { keepOpen: pinned })
})
```

It stays at its value when the scales move. While it is out of view, `inside` is false and `pinned`
stays true. `value` of the handle has the value on the first scale along `axis`, and `setValue()`
places the line or, with `undefined`, removes it:

```ts
plot.subscribe(gestures.value, (time) => {
  closeButton.hidden = time === undefined
})
closeButton.addEventListener('click', () => gestures.setValue(undefined))
gestures.setValue(Date.UTC(2026, 0, 2))
```

There is one line at a time: a mouse or pen that moves over the plot takes its place, and `value` is
then undefined.

Plots that are linked with `sharedPointer()` have one line together. Create one `touchGestures()` per
plot: plots with their own scales cannot share a handle and a pointer, and the console warns when
they do. `value` is only set in the plot where the line was placed, so an application that shows the
values in its own legend reads `state` of the shared pointer, for a mouse and a finger alike:

```ts
const pointer = sharedPointer()
const time = timeScale()
const createLinked = (element: HTMLElement, marks: PlotMark[]) => {
  const gestures = touchGestures()
  const plugins = [crosshair({ mode: 'x', pointer }), tooltip({ pinned: false }), gestures]
  return {
    gestures,
    plot: createPlot(element, { scales: { time, level: linearScale() }, marks, plugins }),
  }
}

subscribe(pointer.state, ({ values, pinned }) => {
  // Undefined when nothing is inspected: the legend then shows e.g. the latest values.
  const inspected = values.find(({ scale }) => scale === time)?.value
  updateLegend(inspected, { closable: pinned })
})
```

The state keeps a pinned value that is out of view; compare it with `time.domain.get()` to leave it
out. `setValue(undefined)` of any of the handles and a tap next to any of the plots remove the line.

A finger can cover the tooltip. `tooltip({ pinned: false })` shows it for a mouse or pen only, for an
application that shows the values elsewhere. By default it is shown, until the page scrolls.

## Overview brushes bound to detail scales

Use an explicit `targets` map to connect overview scale names to independent detail
scales. The brush initializes its selection from the targets when installed, updates
them continuously during dragging, and follows subsequent target-domain changes:

```ts
const detailTime = timeScale({ domain: [start, end] })
const navigator = brush({
  mode: 'x',
  persistent: true,
  modifier: ModifierKey.None,
  targets: { t: detailTime },
})
const overview = createPlot(overviewHost, {
  scales: { t: timeScale({ domain: [fullStart, fullEnd] }) },
  directions: { t: 'x' },
  plugins: [navigator],
})
```

Targets require `persistent: true` and continuous scales of the same kind as their
named overview scales, with strictly increasing domains. Each target must be distinct
and cannot be any scale installed in that overview plot. `targets` and shared
`selection` handles are mutually exclusive. Multiple mappings support `xy`; `auto`
derives the initial selection direction from the mapped overview scales.

User gestures update targets with `source: 'brush'` and pause live-follow mode.
`setSelection()` also updates mapped targets, with normal API attribution; passing
`undefined` clears only the selection and leaves the target domains unchanged.
Target changes are reflected through the frame scheduler without emitting new brush
events. Equal echoes preserve the gesture; genuine external selection changes cancel it.
Target synchronization stops when the plugin is removed or its plot is destroyed,
and restarts from the current target domains when reinstalled. Resetting targets is
still explicit; clearing a selection does not reset or resume live-follow mode.

## Aligning vertically stacked plots

Share an `alignGroup()` through the plots' `align` option to coordinate their left
and right plot boundaries:

```ts
const alignment = alignGroup()
const detail = createPlot(detailHost, { align: alignment, scales, axes, marks })
const overview = createPlot(overviewHost, { align: alignment, scales: overviewScales })
```

This is opt-in and supports Cartesian plots with outside or inset axes. Hosts should
share a horizontal origin; alignment is in local SVG coordinates, not page coordinates.
The group uses the largest natural left inset and smallest natural right boundary,
so narrower plots constrain the common plotting width. Top and bottom margins remain
independent. Each plot reports its unaligned requirements, avoiding margin feedback
loops as axes, labels, themes or sizes change. Empty plot areas remain valid. A plot
that is suspended because it is out of view still reports a new width, with the margins
of its last drawing, so the plots in view use the new width at once. The same goes for
a plot stopped with `pause()`: it keeps its old drawing until `resume()`. A plot
whose width becomes `0` (such as a hidden container) keeps its margins in the group so
visible peers of the same width neither collapse nor shift sideways, but its last width
does not hold back peers that become wider; a plot that has never had a positive width
does not take part until it gets one.

`alignment.bounds` exposes the coordinated `{ left, right }` coordinates as a signal,
or `undefined` until a member reports a positive width. Removing `align` (including via
`setConfig()`) or destroying a plot releases its contribution and lets peers shrink
their padding again. No separate group cleanup is required.

Plots with a `left` or `right` legend only line up when their legends are equally
wide. Give every plot of the group the same `legend({ position: 'right', width: 160 })`:
the legend box then takes exactly that width in CSS pixels, and labels that do not fit
are truncated with an ellipsis, keeping the full text in a `<title>` and the entry's
accessible name. `width` also applies to corner overlays; `top` and `bottom` legends
span the chart and ignore it.

Gridlines of both axis styles are solid hairlines in `--fews-chart-grid` (or the
theme's `grid` token). For the dotted FEWS grid, opt in per axis with
`axis('y', { style: 'classic', grid: true, gridDasharray: '2' })`; the classic frame
and zero line stay solid.

## Tick labels that fit

Labels on a horizontal axis keep at least 8 pixels between them, on both lines of a time axis.
When the `tickCount` of the axis does not fit the plot, the axis takes a coarser regular step,
such as every second, third or fourth day at midnight instead of every day. Tick marks and
gridlines follow the labels. A wider plot gets the requested ticks back. A step with a single label
is only taken when no step leaves two. While a plot is panned the axis does not return to a finer
step, so that the labels don't jump; a new span, width or format starts afresh. A log axis
that has no room for all labels shows the powers of ten, or 1, 2 and 5 of each power where that
would be a single label. In the default style it keeps all its ticks and gridlines and only leaves
out labels, unless the labels that fit are at other values, such as 1.5 and 2 instead of 1.2 and 1.4.

The same holds for the height of a vertical axis: in a low plot it takes fewer ticks, so that the
lines of its labels keep at least 2 pixels between them, and `tickCount` is the most that it asks
for. On a linear scale the labels are at multiples of one step, so zero keeps its label when it is in the domain,
also on a reversed axis. Two labels remain when there is room for them. Every axis of
a plot fits its own labels, so the ticks of a left and a right axis need not be at the same height.
The labels of a band scale are never left out.

Labels of a time axis that would lie under the time of `crossSectionSelect` or of the pointer
(`crosshair` with `labels.x`) are hidden completely while it is there, so that no half date stays
in view. Tick marks stay.

## Axes without data

A scale without data falls back to a domain such as 0 to 1, and its axis shows numbers that mean
nothing. `whenEmpty: 'blank'` leaves them out:

```ts
axis('level', { position: 'left', label: 'Water level', grid: true, whenEmpty: 'blank' })
```

While the scale has no data, the axis has no ticks, labels or gridlines, and the crosshair shows
no value for it. The axis line and its label stay, and so do the other axes. A scale with a
configured `domain` or `defaultDomain`, or with `autoscale: 'fixed'`, always keeps its numbers, so
leave `defaultDomain` out when there is nothing to configure. The default is `'domain'`.

`whenEmpty: 'blank-always'` also leaves out the numbers of a configured range while there is no
data. The range itself does not change:

```ts
axis('level', { position: 'left', whenEmpty: 'blank-always' })
```

A time label without a time is not drawn, in any mode: not in `crossSectionSelect` or a time
marker with `undefined` or `null`, and not on a time scale without data and configured domain
(it would read 1 January 1970).

```ts
const selection = crossSectionSelect(selectedTime ?? null, onChange, { x: 'time' })
selection.setValue(undefined) // hides the line and its labels
```

## Rules with a text

`rule()` draws a line over the whole plot at a value of a linear or time scale, for example a
threshold. `label` is its name in the legend. `text` is what the plot shows on the line:

```ts
rule({
  id: 'warning',
  scale: 'level',
  value: 4,
  stroke: '#ffff00',
  strokeWidth: 2,
  outline: true,
  label: 'Warning',
  text: 'Warning 4.0 m',
})
```

| Option         | Default | Meaning                                                                                  |
| -------------- | ------- | ---------------------------------------------------------------------------------------- |
| `text`         | -       | Text on the line. Without it nothing is drawn.                                           |
| `textAnchor`   | `'end'` | `'start'`: the left of a horizontal line, the top of a vertical one. `'end'`: the other. |
| `textFlip`     | `false` | Whether the text may go to the other edge when there is no room at its own.              |
| `textPriority` | `value` | Of texts that would overlap, the one with the highest priority goes first.               |
| `outline`      | `false` | Keep the exact color, with an outline where that is needed.                              |

The text has the colors of the tooltip, with a dot in the color of the line. It is always on its
own line. It gives way to a text with a higher priority, a value label or point of
`crossSectionSelect`, and the label of `currentTime` or `timeMarkers`, and takes the first of these
places that is free:

1. the edge of `textAnchor`;
2. the other edge, with `textFlip`;
3. beside what is in the way, as near to its own edge as possible. Without `textFlip` it stays in
   its own half of the line, so that with an axis on both sides it is still nearest to its own.

Without such a place, or when it is wider than the plot, the text is left out. The line always
stays. While panning or on a refresh the text keeps its place until it has to move, or until a place
that is at least 8 pixels nearer to its own edge comes free.

At the very top or bottom of the plot the text moves inside. When it would then cover another rule,
which it would seem to name, it sticks out of the plot as far as there is room: up to the edge of
the drawing, or over the tick marks of an axis on that side. It is left out only when another rule
is still about as near to it as its own.

Elsewhere a text is centered on its own line. Where rules are less than about 10 pixels apart it can
cover a part of the next line. Vertical lines, such as the selection or the current time, can run
through a text. Set `textPriority` when a plot has both horizontal and vertical rules with a text: a
time is a much higher number than a level.

A rule outside the domain of its axis has no line and no text. Hiding it in the legend hides both.
Rules are not found by the tooltip, the crosshair, a selection or `hitTest`.

**Range of the axis.** Neither a rule nor its text counts for autoscaling. Include the values that
must be in view with a function:

```ts
linearScale({
  autoscale: ({ data }) => {
    const [low, high] = data ? [Number(data[0]), Number(data[1])] : [0, 1]
    return [Math.min(low, 4), Math.max(high, 4)]
  },
})
```

**Bright colors.** With `colorContrast: 'auto'`, yellow becomes olive on a white plot. A rule with
`outline: true` keeps its exact color, with or without that setting. When it has less than 3:1
contrast, it gets an outline on both sides, in the nearest shade of the same color that does have
3:1. The outline is part of `strokeWidth`: a third on each side, so that all rules look equally
heavy. On a thin line the screen blends both colors, which gives less contrast; a wider line shows
them better. The dot at the text and the symbol in the legend have the same outline.

**Screen readers.** The texts are hidden from them, like all of the drawing. Give each rule a
`label` and show the legend, or mention the values near the plot.

## Marking the current time

`currentTime()` draws a vertical line at the current time on a time scale, with a small
triangle below it that shows the time on hover.

```ts
const clock = sharedClock({ interval: 1000 })
clock.start()

createPlot(host, {
  scales: { time: timeScale({ timeZone: 'Europe/Amsterdam' }), level: linearScale() },
  plugins: [currentTime({ clock, label: 'always' })],
})
```

| Option       | Default   | Meaning                                                                       |
| ------------ | --------- | ----------------------------------------------------------------------------- |
| `x`          | -         | Time scale to mark. Required only if the plot has more than one x time scale. |
| `clock`      | -         | `sharedClock` to follow. The application starts and stops it.                 |
| `label`      | `hover`   | When to show the time: `hover`, `always` or `none`.                           |
| `text`       | -         | Fixed text such as `Now`, always visible in a badge on top of the line.       |
| `style`      | `default` | `plain` for text beside the line instead of a badge (see below).              |
| `futureTint` | `false`   | Tints the plot area after the current time, behind the grid and the marks.    |
| `format`     | -         | Formats the label. By default it uses the time zone and locale of the scale.  |

```ts
currentTime({ clock, text: t('now'), label: 'none', futureTint: true })
```

The badge sits above the plot, or inside its top edge when it would cover an axis label or
the plot title, or when there is no room above. When `label` shows the time as well, the
badge holds both: `Now · 12:00`. Labels of `timeMarkers` and
`crossSectionSelect` stay clear of it.
The badge and the line use `--fews-chart-accent`. Set the tint with
`--fews-chart-future-tint` (default: the accent color) and `--fews-chart-future-tint-opacity`
(default `0.08`); both keep their rendered values in exported SVGs without the page styles
(those fallbacks refresh when the plot renders, so set `themeElement` if a tint variable
changes on an ancestor, otherwise an export before the next render still has the old value).
When the whole domain is after the current time, all of it is tinted. Clock ticks redraw
nothing until the line, the tint or the text changes visibly (half a pixel).

Without a `clock`, the plugin updates every 10 seconds on a private clock, which pauses
while the plot is off-screen. Share one clock when several plots show the current time,
so their lines always agree. The line and its label are hidden while the time is outside the
domain.

### A plain look, with less height

`currentTime` and `timeMarkers` both have `style: 'plain'`: no badge and no triangle, but text
beside a line of 1.5 px that extends above the plot. The line of now is solid, those of the markers
are dashed.

```ts
createPlot(host, {
  scales,
  marks,
  margins: { top: 20 },
  plugins: [
    currentTime({ text: 'Now', label: 'none', futureTint: true, style: 'plain' }),
    timeMarkers({ markers, style: 'plain' }),
  ],
})
```

The labels need the font size plus 4 px above the plot, so 16 px at the default of 12 px. Set the
font with `--fews-chart-time-label-font-size` and the other `--fews-chart-time-label-font-*`
variables; the weight is 600 by default. The colors are those of the default look:
`--fews-chart-accent` and `--fews-chart-time-marker-color`.

A label is always directly beside its own line. It is on the right, or on the left when it would
reach the margin right of the plot, when a text such as an axis title is in the way, or when another
line follows closely: that of a marker for now, and that of now or another marker for a marker.
Without a place above the plot it goes inside, up to two rows lower. The label of a marker is left
out when that has no place either, for example with now close on one side and a run on the other, so
name the runs near the chart as well. The label of now is always shown. When it
is inside the plot with markers close on both sides, the line of a marker that would cross it starts
below it.

So the line of now or a marker never crosses the label of another. A line extends above the plot
only next to its own label there, so it does not cross an axis title or the plot title either.
Series and grid lines can run behind a label inside the plot, which has an outline in the background
color. There, now gets a darker or lighter shade of the accent color if it needs one to be readable
on the tint.

## Marking other moments

`timeMarkers()` marks moments such as T0 of a forecast run. Each marker has a small triangle
at the top of the plot with a label above it, and a dotted line over the height of the plot.

```ts
const runs = timeMarkers({
  markers: [
    { id: 'run-1', time: t0, label: 'T0' },
    { id: 'run-2', time: otherT0, label: 'T0 [2]' },
  ],
})

createPlot(host, { scales, marks, plugins: [currentTime({ text: 'Now' }), runs] })

runs.update({ markers: [{ id: 'run-3', time: nextT0, label: 'T0' }] })
```

`time` is in milliseconds, and `id` must be unique. `update()` replaces the whole list. Set
`x` to name the time scale if the plot has more than one. A marker outside the visible domain,
or with `null` or `undefined` as its `time`, is not drawn.

Labels at the time axis never cover each other. The label of `currentTime` is placed first,
then the markers in the order of the list. (With `style: 'plain'` the places are different, see
above, but the same rules apply.) A label is never nearer to another marker than to
its own. Without room above its triangle it moves aside, or goes beside its line inside the
plot; that is also its place without a margin above the plot, or when it would cover an axis
label or the title. When the line of the current time would cross it there and the other side
is taken, it goes past that line. A label is left out only when there is no clear place near its marker; the
line and triangle stay. Value labels of `crossSectionSelect` move out of the way as well.

With three or more markers close together, the label of a middle one can be left out, because
every place near it is nearer to a neighbor. Put the most important marker first in the list: it
is the first to get a place. While zooming, the labels of later markers can change place, or
disappear and return.

Markers use `--fews-chart-time-marker-color` (default: the foreground color) and the tooltip
font, or that of the time labels with `style: 'plain'`. They are part of the SVG, so they are in exported images,
in the color they have on the page. Like the current time, they are
hidden from screen readers: mention an important moment in the text next to the chart as well.

## Exporting a plot as an image

`plotToPng()` makes a PNG of what a plot shows now, and `plotToSvg()` a standalone SVG document.
They also accept a polar or skew-T plot.

```ts
const image = {
  title: 'Water level at Example Lock',
  lines: ['Run: 1 January 2026 06:00', 'Time zone: UTC'],
  unit: 'm',
  width: 1200,
  height: 675,
}

// Copy. Safari only allows this within the click: pass the promise, without an await before it.
const item = new ClipboardItem({ 'image/png': plotToPng(plot, image) })
await navigator.clipboard.write([item])

// Download.
const link = document.createElement('a')
link.href = URL.createObjectURL(await plotToPng(plot, image))
link.download = 'water-level.png'
link.click()
setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
```

The image has the current domains, so a zoomed plot stays zoomed, and leaves out hidden marks. It
includes the current time, its tint, time markers, and the selected time with its value labels. It
leaves out the crosshair, tooltip, brush and highlight. The plot on the page does not change: it is
not resized, and no events are sent.

| Option         | Default        | Meaning                                                                             |
| -------------- | -------------- | ----------------------------------------------------------------------------------- |
| `width`        | plot + padding | Width of the whole image in CSS pixels.                                             |
| `height`       | plot + header  | Height of the whole image. It grows if the header leaves the plot less than 120 px. |
| `scale`        | `2`            | PNG only: pixels per CSS pixel.                                                     |
| `theme`        | `light`        | `light` or `dark`, whatever the page has. `colorContrast` follows it.               |
| `background`   | by theme       | Color behind the whole image.                                                       |
| `variables`    | -              | CSS variables for the image, such as `{ '--fews-chart-accent': '#0a5' }`.           |
| `title`        | plot title     | Title above the plot. It wraps, as do the lines and the legend.                     |
| `lines`        | -              | Lines of text below the title. For example, the time zone of the time axis.         |
| `legend`       | `true`         | `false`, a list of `{ label, symbol }`, or a function that makes one (see below).   |
| `unit`         | -              | Caption directly above the plot.                                                    |
| `crossSection` | `true`         | Whether the selected time and its value labels are in the image.                    |
| `fonts`        | -              | Font files to embed (see below).                                                    |

By default the legend has all visible marks with a `label`. A function gets all legend entries, with
the hidden ones and in the colors of the image:

```ts
await plotToPng(plot, {
  legend: (entries) =>
    entries
      .filter((entry) => entry.visibility !== 'hidden')
      .map(({ label, symbol }) => ({ label: translate(label), symbol })),
})
```

**Colors.** When the plot already has the wanted theme, the image uses the `--fews-chart-*` colors
of the page. Otherwise it uses the defaults of the library. Frame and plot have one background, and
with `colorContrast: 'auto'` the colors are adjusted to it. With a `background` of your own, that
includes the text. Give mark colors that come from a
variable of the application, such as `var(--brand)`, their light value in `variables`.

**Fonts.** An image cannot use the web fonts of the page. Without `fonts`, the text gets the next
font in the `font-family` list. To embed a web font, which the page must have loaded as well:

```ts
await plotToPng(plot, { fonts: [{ family: 'Example Sans', source: '/fonts/example-sans.woff2' }] })
```

The page must be allowed to fetch it (`connect-src`). Digits do not get `tabular-nums` in an image.

**Content-Security-Policy.** `'unsafe-inline'` is not needed. `plotToPng()` needs `blob:` or `data:`
in `img-src`. With `fonts`, the string of `plotToSvg()` has one `<style>` element, for `@font-face`.
A strict policy blocks it when you put that string into the page with `innerHTML`, and the text
then gets another font. A PNG, and an SVG file or `<img>`, are not affected.

**Axes.** The margins become wider where tick labels, such as the date at the end of a time axis,
would be cut off. The image grows when the caption of an axis does not fit. In an image that is
hardly larger than its labels, they can still be cut off.

**Limits.** Marks with `renderer: 'canvas'` become shapes in the image, so a very large heatmap
takes longer and makes a large SVG. WebKit does not draw the soft shadow of value labels; in an image they
have a thin outline as well. The
promise is rejected with the reason when an option is not valid, a font cannot be loaded, the plot
is destroyed, or the browser cannot make a canvas of this size.

## Rebuilding configurations

`plot.setConfig(config)` reconciles by identity. Mark renderers are reused for the same
mark kind and `id`, so value marks such as `line`, `rule` and `text` can be recreated
for every configuration. Scales, axes and plugins are handles that own state such as
live domains and active gestures: passing a new handle replaces the old one and its
state. Keep these handles stable and change them with `handle.update()`.

`handleCache()` does this for configurations that are rebuilt declaratively, for
example from a framework computed value:

```ts
const handles = handleCache()

function toConfig(chart: ChartConfig): PlotConfig {
  return handles.collect(() => ({
    scales: {
      x: handles.use('x', timeScale, { domain: chart.domain }),
      y: handles.use('y', linearScale, { nice: true, includeZero: chart.includeZero }),
    },
    axes: [handles.use('axis:y', axis, 'y', { position: 'left', label: chart.label })],
    marks: chart.series.map((item) =>
      line({ id: item.id, x: 'x', y: 'y', xValues: item.times, yValues: item.values }),
    ),
    plugins: [handles.use('zoom', zoom, { wheel: 'x' })],
  }))
}

plot.setConfig(toConfig(nextChart))
```

`use(key, factory, ...args)` returns the handle cached under `key`, or creates it with
`factory(...args)`. A trailing plain-object argument holds the options. On reuse, only
options that changed since the previous `use` of that key are passed to `update()`, and
options that are no longer supplied are unset, including nested ones. Unchanged
configuration therefore does not reset live state: a zoomed domain is kept until the
configured `domain` itself changes. A different factory or different leading arguments,
such as the scale name of an `axis`, create a new handle.

Option values are compared structurally for plain objects and arrays, and by identity
for functions, stores and library handles. Hoist callbacks such as `autoscale` or
`format` out of the rebuild to avoid reapplying them on every pass. `collect()` batches
its updates and forgets keys that were not used, so removed handles are dropped; a key
used twice in one pass throws. Use `delete(key)` or `clear()` to force recreation.

A handle installed in a plot normally rejects an update that refers to marks, plugins or
scales the plot does not have. Inside `collect()` those checks wait for the configuration
being built, so a cached `highlight({ marks })` or `series(data, { y })` can refer to
marks and scales that the next `setConfig` adds. `setConfig` validates the complete
configuration; a handle that is left inconsistent with its plot because `setConfig` was
never called is reported with `reportError` after the pass.

## Nonlinear `ColourBar` ticks

For the v4 `ColourBar` with `type: 'nonlinear'` (and no explicit `tickValues`), `ticks`
defaults to `5`. Ticks are picked at a regular step and always include the lowest and
highest values, dropping intermediate labels only when there is not enough room for them.
Pass `ticks: 0` to omit all tick labels (for example on a compact colour strip), or
`ticks: 1` (or `2`) to label only both endpoints (or the single value when the colour map
has one entry).
