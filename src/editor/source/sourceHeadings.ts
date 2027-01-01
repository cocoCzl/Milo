import type { EditorHeading } from '../milkdown/EditorOutline'

type Index = { text: string; start: number; headings: EditorHeading[] }

const structural = /^[ \t>]*(?:[#~\x60=+*_-]|\d{1,9}[.)](?:[ \t]|\r?$))/

// List indentation is relative to the enclosing item or quote. Keep only the
// open containers, not a Markdown tree. A fence ends with its container.
type Container = number | '>'
const quote = /^ {0,3}> ?/
const item = /^( {0,3}(?:[-+*]|\d{1,9}[.)]))( +|$)/

function continuation(line: string, containers: Container[]) {
  let offset = 0
  for (let i = 0; i < containers.length; i++) {
    const container = containers[i]
    const rest = line.slice(offset)
    if (container === '>') {
      const prefix = quote.exec(rest)
      if (prefix) {
        offset += prefix[0].length
        continue
      }
    } else if (rest.startsWith(' '.repeat(container)) || !rest.trim()) {
      offset += Math.min(container, rest.length)
      continue
    }
    containers.length = i
    break
  }
  return line.slice(offset)
}

// Expand tabs only for block indentation. Positions always refer to the
// original UTF-16 string, including any CRLF and front matter.
function expandIndent(line: string) {
  if (!line.includes('\t')) return line
  let extra = 0
  return line.replace(/^[ \t>+*.\d)-]+/, (prefix) =>
    prefix.replace(/\t/g, (_, index) => {
      const width = 4 - ((index + extra) % 4)
      extra += width - 1
      return ' '.repeat(width)
    }),
  )
}

// The native textarea has no ProseMirror tree. Scan block prefixes and
// keep offsets in UTF-16, the same units as selectionStart and revealSourceMatch.
export function sourceHeadings(
  text: string,
  start: number,
  caret: number,
  previous?: Index,
): Index {
  if (previous?.text === text && previous.start === start) return previous
  if (previous && previous.start === start && caret >= start) {
    const delta = text.length - previous.text.length
    const line = Math.max(start, text.lastIndexOf('\n', caret - 1) + 1)
    const end = text.indexOf('\n', caret)
    const stop = end < 0 ? text.length : end
    const oldLine = previous.text.slice(line, stop - delta)
    const newLine = text.slice(line, stop)
    // A change confined to an ordinary line cannot open/close a fence or
    // change a heading. Rebase only subsequent positions, without reparsing.
    if (
      stop - delta >= line &&
      text.slice(0, line) === previous.text.slice(0, line) &&
      text.slice(stop) === previous.text.slice(stop - delta) &&
      !oldLine.includes('\n') &&
      !structural.test(oldLine) &&
      !structural.test(newLine) &&
      !!oldLine.trim() === !!newLine.trim() &&
      oldLine.match(/^[ \t>]*/)?.[0] === newLine.match(/^[ \t>]*/)?.[0] &&
      !/^[ \t>]*(?:=+|-+)[ \t]*(?:\r?\n|$)/.test(text.slice(stop + 1))
    ) {
      const headings =
        !delta || (previous.headings.at(-1)?.pos ?? -1) < stop - delta
          ? previous.headings
          : previous.headings.map((h) => (h.pos < stop - delta ? h : { ...h, pos: h.pos + delta }))
      return { text, start, headings }
    }
  }
  const headings: EditorHeading[] = []
  const containers: Container[] = []
  let fence: string | undefined
  let prior: { text: string; pos: number } | undefined
  function add(pos: number, level: number, label: string) {
    if (!label) return
    const id = 'source-' + headings.length
    headings.push({ id, key: id, pos, level, text: label })
  }

  for (let from = start; from < text.length; ) {
    const pos = from
    const newline = text.indexOf('\n', pos)
    const end = newline < 0 ? text.length : newline
    from = end + 1
    const depth = containers.length
    const raw = text.slice(pos, text[end - 1] === '\r' ? end - 1 : end)
    let body = continuation(expandIndent(raw), containers)
    if (depth !== containers.length) {
      fence = undefined
      prior = undefined
    }
    if (fence) {
      const close = /^ {0,3}(~+|\x60+)[ \t]*$/.exec(body)
      if (close?.[1].startsWith(fence)) fence = undefined
      continue
    }
    const previousLine = prior
    prior = undefined
    if (previousLine && /^ {0,3}(?:=+|-+)[ \t]*$/.test(body)) {
      add(previousLine.pos, body.includes('=') ? 1 : 2, previousLine.text)
      continue
    }

    while (true) {
      const prefix = quote.exec(body)
      if (prefix) {
        containers.push('>')
        body = body.slice(prefix[0].length)
        continue
      }
      const list = item.exec(body)
      if (!list || /^ {0,3}(?:(?:- *){3,}|(?:\* *){3,})$/.test(body)) break
      // Five or more spaces leave indented code after the single separator.
      const padding = list[2].length
      const width = list[1].length + (padding >= 1 && padding <= 4 ? padding : 1)
      containers.push(width)
      body = body.slice(width)
    }
    if (body.startsWith('    ')) continue
    const content = body.trim()
    if (!content) continue
    const opening = /^(~{3,}|\x60{3,})/.exec(content)
    if (opening && (content[0] === '~' || !content.slice(opening[0].length).includes('\x60'))) {
      fence = opening[0]
      continue
    }
    const atx = /^(#{1,6})(?=[ \t]|$)/.exec(content)
    if (atx) {
      const level = atx[0].length
      add(
        pos,
        level,
        content
          .slice(level)
          .replace(/[ \t]+#+$/, '')
          .trim(),
      )
    } else if (!/^(?:=+|-+|(?:- *){3,}|(?:\* *){3,}|(?:_ *){3,})$/.test(content)) {
      prior = { pos, text: content }
    }
  }
  return { text, start, headings }
}
