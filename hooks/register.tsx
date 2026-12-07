import type { Register } from 'claude-code'

// Claude writes a term the reader may not know as {{term|meaning}}.
// This mod draws it as "term?" and reveals the meaning on hover
// (desktop / VS Code). Where there is no hover (phone, terminal) the
// meanings are listed under the paragraph instead.

const HAS_MARK = /\{\{[^{}|\n]+\|[^{}\n]+\}\}/

const INSTRUCTION = [
  '# Hover glossary',
  'The reader sees your reply through a glossary mod. When you use a technical term, jargon, abbreviation or',
  'concept the reader likely does not know (especially on its first appearance), write it as {{term|meaning}}:',
  'the term exactly as it should appear, then a short plain-language meaning, ideally with an intuitive analogy,',
  'in the language of your reply, at most about 80 characters. Example: {{API|프로그램끼리 주고받는 창구 (식당의 주문 창구 같은 것)}}.',
  'The mod draws it as "term?" and shows the meaning when the reader hovers over it.',
  'This replaces explaining such terms in parentheses next to the word. Mark at most 3–5 key terms per reply, and each term only once.',
  'Never use the marker inside code blocks, inline code, tables, headings, links, or tool inputs, and do not mark common words.',
].join('\n')

type Seg = { kind: 'text'; text: string; bold?: boolean; code?: boolean } | { kind: 'term'; term: string; meaning: string }

/** Split a block into Markdown parts and paragraphs that hold markers, leaving fenced code alone. */
function blocks(text: string): string[] {
  const out: string[] = []
  let cur: string[] = []
  let inFence = false
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
    if (!inFence && line.trim() === '' && cur.length) {
      out.push(cur.join('\n'))
      cur = []
      continue
    }
    cur.push(line)
  }
  if (cur.length) out.push(cur.join('\n'))
  return out
}

/** Light inline markdown: **bold** and `code`; everything else stays as written. */
function inline(text: string): Seg[] {
  const segs: Seg[] = []
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g
  let at = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > at) segs.push({ kind: 'text', text: text.slice(at, m.index) })
    if (m[1] !== undefined) segs.push({ kind: 'text', text: m[1], bold: true })
    else segs.push({ kind: 'text', text: m[2] ?? '', code: true })
    at = m.index + m[0].length
  }
  if (at < text.length) segs.push({ kind: 'text', text: text.slice(at) })
  return segs
}

function parse(line: string): Seg[] {
  const segs: Seg[] = []
  const token = /(`([^`]+)`|\{\{([^{}|\n]+)\|([^{}\n]+)\}\})/g
  let at = 0
  let m: RegExpExecArray | null
  while ((m = token.exec(line))) {
    if (m.index > at) segs.push(...inline(line.slice(at, m.index)))
    if (m[2] !== undefined) {
      segs.push({ kind: 'text', text: m[2], code: true })
    } else {
      segs.push({ kind: 'term', term: (m[3] ?? '').trim(), meaning: (m[4] ?? '').trim() })
    }
    at = m.index + m[0].length
  }
  if (at < line.length) segs.push(...inline(line.slice(at)))
  return segs
}

/** A list bullet or heading opener drawn plainly, since this paragraph is not Markdown. */
function lead(line: string): { prefix: string; rest: string; heading: boolean } {
  const h = /^\s*#{1,6}\s+(.*)$/.exec(line)
  if (h) return { prefix: '', rest: h[1] ?? '', heading: true }
  const b = /^(\s*)[-*+]\s+(.*)$/.exec(line)
  if (b) return { prefix: `${b[1] ?? ''}• `, rest: b[2] ?? '', heading: false }
  const n = /^(\s*\d+[.)]\s+)(.*)$/.exec(line)
  if (n) return { prefix: n[1] ?? '', rest: n[2] ?? '', heading: false }
  return { prefix: '', rest: line, heading: false }
}

function hash(s: string): string {
  let x = 5381
  for (let i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0
  return (x >>> 0).toString(36)
}

export const register: Register = on => {
  on('prompt.compose', async ($, e, next) => {
    const result = await next(e)
    return {
      sections: [...result.sections, { id: 'what-is-that:instruction', text: INSTRUCTION, scope: 'session' as const }],
    }
  })

  on('ui.render', { component: 'AssistantMessage' }, ($, e, next) => {
    const text: string = e.props.text
    if (e.props.isSummary || !HAS_MARK.test(text)) return next(e)

    const { Box, Text, Markdown } = $.ui.resolve(e)
    // A browser tab on a phone reports itself as `desktop` but has no pointer to hover with.
    // Treat a narrow (or unmeasured) view as touch and list the meanings under the paragraph.
    const cols = e.viewport?.columns
    const canHover = (e.surface === 'desktop' || e.surface === 'vscode') && cols !== undefined && cols >= 70
    const base = hash(text)
    let n = 0

    const parts = blocks(text).map((block, bi) => {
      const fenced = /^\s*(```|~~~)/.test(block)
      if (fenced || !HAS_MARK.test(block)) return <Markdown key={`md-${bi}`} text={block} />

      const terms: { term: string; meaning: string; scope: string }[] = []
      const lines = block.split('\n').map((line, li) => {
        const { prefix, rest, heading } = lead(line)
        const pieces = parse(rest).map((s, si) => {
          if (s.kind === 'text') {
            return (
              <Text key={`t-${si}`} weight={s.bold || heading ? 'bold' : undefined} mono={s.code} color={s.code ? 'permission' : undefined}>
                {s.text}
              </Text>
            )
          }
          const scope = `hg-${base}-${n++}`
          terms.push({ term: s.term, meaning: s.meaning, scope })
          return (
            <Text key={`g-${si}`} underline color="suggestion" hover={canHover ? { scope, inverse: true } : undefined}>
              {`${s.term}?`}
            </Text>
          )
        })
        return (
          <Text key={`l-${li}`} weight={heading ? 'bold' : undefined}>
            {prefix}
            {pieces}
          </Text>
        )
      })

      const notes = terms.map(t =>
        canHover ? (
          <Box key={t.scope} display="none" hover={{ scope: t.scope, display: 'flex' }} paddingX={1}>
            <Text>
              <Text dimColor>↳ </Text>
              <Text weight="bold" color="suggestion">{t.term}</Text>
              <Text> — {t.meaning}</Text>
            </Text>
          </Box>
        ) : (
          <Text key={t.scope} dimColor size="footnote">
            ? {t.term}: {t.meaning}
          </Text>
        ),
      )

      return (
        <Box key={`p-${bi}`} flexDirection="column">
          {lines}
          {notes}
        </Box>
      )
    })

    return (
      <Box flexDirection="column" gap={1}>
        {parts}
      </Box>
    )
  })
}
