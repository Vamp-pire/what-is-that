import { expect, test } from 'claude-code/testing'

const text = '이건 {{API|프로그램끼리 주고받는 창구}}와 `{{x|y}}` 예시예요.\n\n그냥 문단'
const VP = { columns: 120, rows: 40 }

for (const n of ['1', '2', '3', '4'] as const) {
  test(`style ${n} draws on desktop`, async $ => {
    await $.command.run({ command: 'wit-style', args: n } as unknown as Parameters<typeof $.command.run>[0])
    const ui = await $.ui.mount({ plugin: 'what-is-that', surface: 'desktop', component: 'AssistantMessage', viewport: VP, props: { text, isFirstOfReply: true } })
    const all = JSON.stringify(await ui.drawn())
    expect(all.includes('API?')).toBe(true)
    expect(all.includes('{{x|y}}')).toBe(true)
    expect(all.includes('프로그램끼리')).toBe(n !== '4')
    await ui.unmount()
  })
}

test('phone: one dim line', async $ => {
  await $.command.run({ command: 'wit-style', args: '1' } as unknown as Parameters<typeof $.command.run>[0])
  const ui = await $.ui.mount({ plugin: 'what-is-that', surface: 'mobile', component: 'AssistantMessage', props: { text, isFirstOfReply: true } })
  const all = JSON.stringify(await ui.drawn())
  expect(all.includes('↳ ')).toBe(true)
  await ui.unmount()
})

test('style 3 on a phone: tap opens the chip', async $ => {
  await $.command.run({ command: 'wit-style', args: '3' } as unknown as Parameters<typeof $.command.run>[0])
  const ui = await $.ui.mount({ plugin: 'what-is-that', surface: 'mobile', component: 'AssistantMessage', props: { text, isFirstOfReply: true } })
  const before = JSON.stringify(await ui.drawn())
  expect(before.includes('"display":"flex"')).toBe(false)
  const btn = await ui.find({ type: 'Button' })
  expect(btn).toBeDefined()
  await ui.press({ key: btn!.key! })
  expect(JSON.stringify(await ui.drawn()).includes('"display":"flex"')).toBe(true)
  await ui.unmount()
})

const table = '비교해 볼게요.\n| 이름 | 설명 |\n| --- | --- |\n| {{SDK|개발 도구 모음}} | 쉬움 |\n\n끝'

for (const n of ['1', '2', '3', '4'] as const) {
  test(`style ${n}: a marker in a table keeps the table whole`, async $ => {
    await $.command.run({ command: 'wit-style', args: n } as unknown as Parameters<typeof $.command.run>[0])
    const ui = await $.ui.mount({ plugin: 'what-is-that', surface: 'desktop', component: 'AssistantMessage', viewport: VP, props: { text: table, isFirstOfReply: true } })
    const all = JSON.stringify(await ui.drawn())
    expect(all.includes('{{')).toBe(false)
    expect(all.includes('| SDK | 쉬움 |')).toBe(true)
    expect(all.includes('개발 도구 모음')).toBe(true)
    await ui.unmount()
  })
}
