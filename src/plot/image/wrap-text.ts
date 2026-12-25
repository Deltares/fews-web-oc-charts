export type Measure = (text: string) => number

/** The part of a word that fits, at least one character. */
function fittingLength(characters: readonly string[], width: number, measure: Measure) {
  let low = 1
  let high = characters.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (measure(characters.slice(0, middle).join('')) <= width) low = middle
    else high = middle - 1
  }
  return low
}

/** Breaks text into lines of at most `width`, between words, or within a word that is too long. */
export function wrapText(text: string, width: number, measure: Measure): string[] {
  return text.split(/\r\n|\r|\n/).flatMap((paragraph) => {
    const lines: string[] = []
    let line = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const extended = line ? `${line} ${word}` : word
      if (measure(extended) <= width) {
        line = extended
        continue
      }
      if (line) lines.push(line)
      let rest = Array.from(word)
      while (rest.length > 1 && measure(rest.join('')) > width) {
        const length = fittingLength(rest, width, measure)
        lines.push(rest.slice(0, length).join(''))
        rest = rest.slice(length)
      }
      line = rest.join('')
    }
    return [...lines, line]
  })
}
