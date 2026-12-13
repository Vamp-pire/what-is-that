import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Style, Term } from '../types'

// Experimental build: four ways to show a term's meaning, switched with /wit-style 1-4.
//   1 bar      a slim line opens under the paragraph on hover (pushes text down)
//   2 reserve  a row is kept under the paragraph; the meaning covers it on hover (no jump)
//   3 float    a chip floats just under the term itself (position estimated)
//   4 band     the meaning shows in a fixed row above the prompt
// Where there is no hover (phone, terminal, narrow view) the meanings sit in one dim line.

const style = atom({ plugin: 'what-is-that', key: 'style' } as const, 3 as Style, { shape: 'style-1' })
const recent = atom({ plugin: 'what-is-that', key: 'terms' } as const, [] as Term[], { shape: 'terms-1' })
// Chips opened by a tap, where there is no hover: `<message hash>:<term scope>`.
const opened = atom({ plugin: 'what-is-that', key: 'open' } as const, [] as string[], { shape: 'open-1' })

const STYLES: Record<Style, string> = {
  1: 'bar: 문단 아래에 한 줄이 열림 (글이 밀림)',
  2: 'reserve: 문단 아래 자리를 미리 잡고 그 위에 겹쳐 뜸',
  3: 'float: 용어 바로 아래에 칩으로 뜸 (위치는 추정)',
  4: 'band: 입력창 위 고정 줄에 뜸',
}

// A pale Claude orange with dark brown words: raw colors, so it reads the same in light and dark mode.
const CHIP_BG = '#efc2ab'
const CHIP_INK = '#3d1a0e'

const HAS_MARK = /\{\{[^{}|\n]+\|[^{}\n]+\}\}/
const ALL_MARKS = /\{\{([^{}|\n]+)\|([^{}\n]+)\}\}/g

const INSTRUCTION = [
  '# Hover glossary',
  'The reader sees your reply through a glossary mod. Writing {{term|meaning}} attaches a short meaning to a word:',
  'the mod draws it as "term?" and shows the meaning when the reader hovers over or taps it.',
  '',
  '## Which words to mark',
  'Mark a word only when you are fairly sure this reader would stop and wonder what it means.',
  'Judge the reader from this conversation, not from the topic:',
  '- A word the reader has written themselves, or used correctly, is known. Never mark it.',
  '- A word you already marked or explained earlier in this conversation is known now.',
  '- If the reader asks what a word means, answer in your reply text; do not mark that word as well.',
  '- Everyday words and words most computer users know are never marked (파일, 폴더, 앱, 설치, 비밀번호, 브라우저, 링크, 업데이트, 로그인).',
  '- Prefer words specific to this field or project that the sentence depends on: without the meaning, the reader could not follow it.',
  '- Abbreviations and English jargon inside a Korean sentence are good candidates, but only when the reader has not used them.',
  'There is no quota. Most replies need 0–2 marks and never more than 3. A reply with no marks is fine. When in doubt, leave the word unmarked.',
  '',
  '## How to write a mark',
  '- term: the word exactly as it reads in the sentence, without particles. Put particles after the braces: {{캐시|...}}에.',
  '- meaning: plain words in the language of your reply, at most about 40 characters, ending as a noun phrase,',
  '  optionally with a short analogy in parentheses. Do not repeat the term. No | and no line break inside.',
  '- Mark each term once, at its first appearance.',
  '- Never mark inside code blocks, inline code, tables, headings, links, or tool inputs.',
  '- The mark replaces explaining the term in parentheses next to the word; do not do both.',
  '',
  '## Examples',
  'Good, when the reader has not used these words:',
  '- {{린트|코드 규칙 위반을 찾아 주는 자동 검사}}에서 오류가 났어요.',
  '- {{리베이스|내 커밋을 최신 코드 뒤로 옮겨 다시 쌓는 일}}를 하면 충돌이 줄어요.',
  '- 요청이 {{CORS|다른 주소에서 온 요청을 막는 브라우저 규칙}} 때문에 막혔어요.',
  'Bad:',
  '- {{파일|데이터를 저장하는 단위}}을 열어 보세요. (everyday word)',
  '- The reader wrote "API 연결이 안 돼" and you reply {{API|...}} 키를 확인해 보세요. (the reader used it)',
  '- Five marks in a three-line reply. (too many: keep the one the sentence depends on, or none)',
  '- {{배포|서버에 올리는 일}}(서버에 올리는 것)를 했어요. (explained twice)',
  '- {{PR이|...}} 열렸어요. (particle inside the term)',
].join('\n')

type Seg = { kind: 'text'; text: string; bold?: boolean; code?: boolean } | { kind: 'term'; term: string; meaning: string }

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

/** A term written as `API\` (the model escaped the `|` for a table) loses the backslash. */
const cleanTerm = (t: string) => t.trim().replace(/\\$/, '').trim()

/** A table row: has a `|` outside any {{term|meaning}} marker. */
const isRow = (line: string) => line.trim() !== '' && line.replace(ALL_MARKS, 'x').includes('|')
/** A table's delimiter row, like `| --- | :---: |`. */
const isDelim = (line: string) => line.includes('|') && line.includes('-') && /^[\s|:-]+$/.test(line)

/**
 * Splits a block into table and non-table runs. A table is a row followed by a delimiter row,
 * then every following row. Tables are drawn by Markdown, so the `|` in a marker must not reach it.
 */
function splitTables(block: string): { text: string; table: boolean }[] {
  const lines = block.split('\n')
  const out: { text: string; table: boolean }[] = []
  let prose: string[] = []
  const flush = () => {
    if (prose.length) out.push({ text: prose.join('\n'), table: false })
    prose = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const next = lines[i + 1]
    if (isRow(line) && next !== undefined && isDelim(next)) {
      flush()
      const rows = [line, next]
      i += 2
      while (i < lines.length && isRow(lines[i] ?? '')) rows.push(lines[i++] ?? '')
      i--
      out.push({ text: rows.join('\n'), table: true })
      continue
    }
    prose.push(line)
  }
  flush()
  return out
}

function inline(text: string): Seg[] {
  const segs: Seg[] = []
  const re = /\*\*([^*]+)\*\*/g
  let at = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > at) segs.push({ kind: 'text', text: text.slice(at, m.index) })
    segs.push({ kind: 'text', text: m[1] ?? '', bold: true })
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
    if (m[2] !== undefined) segs.push({ kind: 'text', text: m[2], code: true })
    else segs.push({ kind: 'term', term: cleanTerm(m[3] ?? ''), meaning: (m[4] ?? '').trim() })
    at = m.index + m[0].length
  }
  if (at < line.length) segs.push(...inline(line.slice(at)))
  return segs
}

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

/** One hover group per term, so a term in a reply and in the band light together. */
const scopeOf = (term: string) => `wit-${hash(term)}`

/** Terminal-cell width: Hangul and other wide scripts take two cells. */
function width(s: string): number {
  let w = 0
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0
    const wide =
      (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6)
    w += wide ? 2 : 1
  }
  return w
}

const segText = (s: Seg) => (s.kind === 'text' ? s.text : `${s.term}?`)

function termsOf(text: string): Term[] {
  const out: Term[] = []
  for (const m of text.matchAll(ALL_MARKS)) out.push({ term: cleanTerm(m[1] ?? ''), meaning: (m[2] ?? '').trim() })
  return out
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'wit-style', description: 'what-is-that: 뜻 표시 방식 바꾸기 (1-4)', argumentHint: '[1|2|3|4]' })
    return next(e)
  })

  on('command.run', { command: 'wit-style' }, async ($, e) => {
    const n = Number(e.args.trim())
    if (n === 1 || n === 2 || n === 3 || n === 4) {
      await update($, style, () => n)
      $.ui.toast(`what-is-that: ${n}번 ${STYLES[n]}`)
      return { text: `뜻 표시 방식을 ${n}번으로 바꿨어요. ${STYLES[n]}` }
    }
    const cur = await read($, style)
    const list = ([1, 2, 3, 4] as const).map(k => `${k === cur ? '▶' : ' '} ${k}. ${STYLES[k]}`).join('\n')
    return { text: `지금은 ${cur}번이에요. /wit-style 숫자 로 바꿀 수 있어요.\n${list}` }
  })

  on('prompt.compose', async ($, e, next) => {
    const result = await next(e)
    return { sections: [...result.sections, { id: 'what-is-that:instruction', text: INSTRUCTION, scope: 'session' as const }] }
  })

  on('turn.complete', async ($, e, next) => {
    const found = termsOf(e.answer)
    if (found.length) await update($, recent, () => found)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if ((await read($, style)) !== 4) return next(e)
    const terms = await read($, recent)
    if (!terms.length || e.surface === 'terminal' || e.surface === 'mobile') return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box key="wit-band" position="relative" height={1}>
        <Text dimColor>↳ ? 용어에 마우스를 올리면 뜻이 여기 떠요</Text>
        {terms.map(t => (
          <Box key={`b-${scopeOf(t.term)}`} position="absolute" top={0} left={0} display="none" hover={{ scope: scopeOf(t.term), display: 'flex' }} backgroundColor="suggestion" paddingX={1}>
            <Text color="inverseText" wrap="truncate-end">
              <Text weight="bold">{t.term}</Text>
              {`  ${t.meaning}`}
            </Text>
          </Box>
        ))}
      </Box>
    )
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const text: string = e.props.text
    if (e.props.isSummary || !HAS_MARK.test(text)) return next(e)

    const mode = await read($, style)
    const { Box, Text, Markdown, Button } = $.ui.resolve(e)
    const msgId = hash(text)
    const openNow = await read($, opened)
    const cols = e.viewport?.columns
    const canHover = (e.surface === 'desktop' || e.surface === 'vscode') && cols !== undefined && cols >= 70
    const W = Math.max(20, (cols ?? 80) - 2)

    // Rough row count of every block, to know how much room lies above and below a chip:
    // a chip drawn past the message's edge is cut off.
    // A block holding a table and a marker is split, so the table can go to Markdown whole.
    const isFence = (b: string) => /^\s*(```|~~~)/.test(b)
    const all = blocks(text).flatMap(b => (!isFence(b) && HAS_MARK.test(b) ? splitTables(b) : [{ text: b, table: false }]))
    const rowsOf = ({ text: b }: { text: string }) => b.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(width(l) / W)), 0)
    const blockRows = all.map(rowsOf)
    const sum = (a: number[]) => a.reduce((x, y) => x + y + 1, 0)

    const parts = all.map(({ text: block, table }, bi) => {
      const fenced = isFence(block)
      if (fenced || !HAS_MARK.test(block)) return <Markdown key={`md-${bi}`} text={block} />

      // A table keeps its Markdown layout: the marked terms show as plain words in their cells,
      // and their meanings sit in one dim line under the table.
      if (table) {
        const found = termsOf(block).filter((t, i, a) => a.findIndex(x => x.term === t.term) === i)
        const plain = block.replace(ALL_MARKS, (_m, term: string) => cleanTerm(term))
        return (
          <Box key={`tb-${bi}`} flexDirection="column">
            <Markdown text={plain} />
            <Text dimColor size="footnote">
              {'↳ '}
              {found.map((t, i) => (
                <Text key={`tf-${i}`}>
                  {i > 0 ? ' · ' : ''}
                  <Text weight="bold">{t.term}</Text>
                  {` ${t.meaning}`}
                </Text>
              ))}
            </Text>
          </Box>
        )
      }

      // Style 3 on a hover surface: each line flows as words in a wrapping row, and each term
      // is its own Box, so its chip is placed against the term itself, not an estimate.
      if (mode === 3) {
        const flow = block.split('\n').map((line, li) => {
          const { prefix, rest, heading } = lead(line)
          let off = width(prefix)
          const items = parse(rest).flatMap((sg, si) => {
            const at = off
            off += width(segText(sg))
            if (sg.kind === 'text') {
              const words = sg.text.match(/\S+\s*|\s+/g) ?? []
              return words.map((wd, wi) => (
                <Text key={`w-${si}-${wi}`} weight={sg.bold || heading ? 'bold' : undefined} mono={sg.code} color={sg.code ? 'permission' : undefined}>
                  {wd.replace(/\s/g, '\u00a0')}
                </Text>
              ))
            }
            const scope = scopeOf(sg.term)
            const w = Math.ceil(width(sg.meaning) * 0.75) + 2
            // Centre the chip over the term, shifting no further left than the term's own column.
            const tw = width(`${sg.term}?`)
            const col = at % W
            const shift = Math.min(col, Math.max(0, (w - tw) / 2))
            const side = col / W > 0.55 ? { right: -Math.min(shift, 2) } : { left: -shift }
            const vert = bi === 0 && li === 0 ? { top: 1 } : { bottom: 1 }
            // Touch: the term is a button that opens and closes its chip.
            const id = `${msgId}:${scope}`
            const isOpen = openNow.includes(id)
            const toggle = () => update($, opened, list => (list.includes(id) ? list.filter(x => x !== id) : [...list, id].slice(-50)))
            return [
              <Box key={`g-${si}`} position="relative">
                {canHover ? (
                  <Text underline color="suggestion" hover={{ scope, inverse: true }}>
                    {`${sg.term}?`}
                  </Text>
                ) : (
                  <Button key={`tap-${id}`} plain onPress={toggle}>
                    <Text underline color="suggestion" inverse={isOpen}>
                      {`${sg.term}?`}
                    </Text>
                  </Button>
                )}
                <Box
                  position="absolute"
                  {...vert}
                  {...side}
                  width={w}
                  {...(canHover ? { display: 'none' as const, hover: { scope, display: 'flex' as const } } : { display: isOpen ? ('flex' as const) : ('none' as const) })}
                  backgroundColor={CHIP_BG}
                  borderStyle="round"
                  borderColor={CHIP_BG}
                  paddingX="xs"
                >
                  <Text color={CHIP_INK} size="footnote">
                    {sg.meaning}
                  </Text>
                </Box>
              </Box>,
            ]
          })
          return (
            <Box key={`f-${li}`} flexDirection="row" flexWrap="wrap">
              {prefix ? <Text>{prefix.replace(/\s/g, '\u00a0')}</Text> : null}
              {items}
            </Box>
          )
        })
        return (
          <Box key={`p-${bi}`} flexDirection="column">
            {flow}
          </Box>
        )
      }

      const terms: (Term & { scope: string; row: number; col: number })[] = []
      let rowsBefore = 0
      const lines = block.split('\n').map((line, li) => {
        const { prefix, rest, heading } = lead(line)
        const segs = parse(rest)
        let off = width(prefix)
        const pieces = segs.map((s, si) => {
          const at = off
          off += width(segText(s))
          if (s.kind === 'text') {
            return (
              <Text key={`t-${si}`} weight={s.bold || heading ? 'bold' : undefined} mono={s.code} color={s.code ? 'permission' : undefined}>
                {s.text}
              </Text>
            )
          }
          const scope = scopeOf(s.term)
          terms.push({ term: s.term, meaning: s.meaning, scope, row: rowsBefore + Math.floor(at / W), col: at % W })
          return (
            <Text key={`g-${si}`} underline color="suggestion" hover={canHover ? { scope, inverse: true } : undefined}>
              {`${s.term}?`}
            </Text>
          )
        })
        rowsBefore += Math.max(1, Math.ceil(off / W))
        return (
          <Text key={`l-${li}`} weight={heading ? 'bold' : undefined}>
            {prefix}
            {pieces}
          </Text>
        )
      })

      // No hover here: one dim line holding every meaning of the paragraph.
      if (!canHover) {
        return (
          <Box key={`p-${bi}`} flexDirection="column">
            {lines}
            <Text dimColor size="footnote">
              {'↳ '}
              {terms.map((t, i) => (
                <Text key={`f-${i}`}>
                  {i > 0 ? ' · ' : ''}
                  <Text weight="bold">{t.term}</Text>
                  {` ${t.meaning}`}
                </Text>
              ))}
            </Text>
          </Box>
        )
      }

      if (mode === 4) {
        return (
          <Box key={`p-${bi}`} flexDirection="column">
            {lines}
          </Box>
        )
      }

      if (mode === 2) {
        return (
          <Box key={`p-${bi}`} flexDirection="column">
            {lines}
            <Box position="relative" height={1}>
              <Text dimColor>↳ ···</Text>
              {terms.map(t => (
                <Box key={`r-${t.scope}`} position="absolute" top={0} left={0} display="none" hover={{ scope: t.scope, display: 'flex' }} backgroundColor="suggestion" paddingX={1}>
                  <Text color="inverseText" wrap="truncate-end">
                    <Text weight="bold">{t.term}</Text>
                    {`  ${t.meaning}`}
                  </Text>
                </Box>
              ))}
            </Box>
          </Box>
        )
      }

      // mode 1: the repository's slim bar, opening under the paragraph.
      return (
        <Box key={`p-${bi}`} flexDirection="column">
          {lines}
          {terms.map(t => (
            <Box key={`s-${t.scope}`} display="none" hover={{ scope: t.scope, display: 'flex' }} paddingX={1}>
              <Text>
                <Text dimColor>↳ </Text>
                <Text weight="bold" color="suggestion">{t.term}</Text>
                <Text> — {t.meaning}</Text>
              </Text>
            </Box>
          ))}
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
