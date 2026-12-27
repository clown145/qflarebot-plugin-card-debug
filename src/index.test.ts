import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockContext, createMockSession, runCommand, type MockSessionOptions } from '@qqbot/sdk/testing'
import plugin, { observe } from './index.js'
import { fileData, maxPages, needsFile, pages, report } from './report.js'

let db: DatabaseSync
function makeContext() {
  return createMockContext(plugin, {
    rewriteSql: true,
    db: {
      table: name => name,
      async exec(sql) { db.exec(sql) },
      async run(sql, ...args) {
        const { changes } = db.prepare(sql).run(...args as SQLInputValue[])
        return { changes: Number(changes) }
      },
      async first<T>(sql: string, ...args: unknown[]) {
        return (db.prepare(sql).get(...args as SQLInputValue[]) as T | undefined) ?? null
      },
      async all<T>(sql: string, ...args: unknown[]) {
        return db.prepare(sql).all(...args as SQLInputValue[]) as T[]
      },
    },
  })
}
let ctx: ReturnType<typeof makeContext>
beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  ctx = makeContext()
  await plugin.hooks!.onInstall!(ctx)
})
afterEach(() => {
  db.close()
  vi.useRealTimers()
})
const sample = {
  message_type: 3,
  content: '[卡片消息] 示例文字',
  id: 'private-message-id',
  group_openid: 'group-private',
  author: { member_openid: 'user-private' },
  message_scene: { ext: ['auth_token=original-token'] },
  ark_data: {
    ark_type: 'feed', ark_name: '图文卡片', prompt: '[分享] 成都',
    fields: {
      title: '成都', desc: '赵雷', tag: '网易云音乐',
      jump_url: 'https://music.163.com/#/song?id=436514312&userid=123456789&from=test%2Bqq',
      preview: 'https://example.org/hidden', extra: '扩展字段', other: [{ x: -2, flag: false, labels: ['中文', '🎧'], empty: null }],
    },
  },
}
async function start(arg = '', session: MockSessionOptions = {}) {
  const result = await runCommand(plugin, '卡片调试', arg, { ctx, session })
  return result.replies[0]
}
async function incoming(options: MockSessionOptions = {}) {
  const session = createMockSession({ event: 'qq.group.message', raw: sample, ...options })
  await observe({ session, ctx })
  expect(session.sent).toHaveLength(0)
  return session.replies
}
function decode(raw: unknown) {
  return JSON.parse(report(createMockSession({ raw }))).d
}
it('只接收一次，原样返回卡片和正文，事件外层身份及鉴权信息不属于卡片', async () => {
  expect(await incoming()).toEqual([])
  expect(await start()).toContain('120 秒')
  expect(JSON.stringify(db.prepare('SELECT * FROM p_card_debug_pending').all())).not.toContain('mock-')
  const rows = await incoming()
  expect(rows).toHaveLength(1)
  expect(JSON.parse(rows[0] as string)).toEqual({
    t: 'GROUP_MESSAGE_CREATE',
    d: { message_type: 3, content: sample.content, ark_data: sample.ark_data },
  })
  expect(rows[0]).not.toMatch(/private|original-token|auth_token/)
  expect(await incoming()).toEqual([])
  expect(db.prepare('SELECT * FROM p_card_debug_pending').all()).toHaveLength(0)
})
it('群、成员、机器人相互隔离，不消耗命令和自发消息', async () => {
  await start()
  for (const option of [{ userId: 'someone' }, { targetId: 'another' }, { botId: 'second' },
    { raw: { author: { bot: true } } }, { canReply: false }, { addressedToOthers: true },
    { content: '/卡片调试 状态' }, { userId: '' }, { scene: 'c2c' as const }]) {
    expect(await incoming(option)).toEqual([])
  }
  expect(await start('状态')).toContain('仍在等待')
  expect(await incoming({ event: 'qq.group.at_message' })).toHaveLength(1)
})
it('到期、取消和重新启用', async () => {
  vi.useFakeTimers()
  await start()
  vi.advanceTimersByTime(120001)
  expect(await incoming()).toEqual([])
  expect(await start('状态')).toContain('超时')
  await start()
  await start('取消')
  expect(await incoming()).toEqual([])
  await start()
  expect(await incoming()).toHaveLength(1)
})
it('并发时只有一个请求能取走待测标记', async () => {
  await start()
  const results = await Promise.all([incoming(), incoming(), incoming()])
  expect(results.flat()).toHaveLength(1)
})
it('私聊只有普通正文或分享链接时保留原文', async () => {
  const opt = { scene: 'c2c', event: 'qq.c2c.message' } as const
  const raw = { message_type: 0, content: '  [分享] https://example.org/a?key=one&b=%2F  ' }
  await start('', opt)
  const [text] = await incoming({ ...opt, raw })
  expect(JSON.parse(text as string)).toEqual({ t: 'C2C_MESSAGE_CREATE', d: raw })
})

it('空正文、缺失字段、非标准类型、序列化字符串都不改值', () => {
  for (const raw of [
    { message_type: 0, content: '' }, { message_type: 3 }, { ark_data: null },
    { ark_data: { fields: 'unparsed' } }, { ark_data: '{"raw":true}' },
    { message_type: 3, content: '一行\n二行', ark_data: { extra: [], fields: null, '未知字段': false } },
  ]) expect(decode(raw)).toEqual(raw)
})

it('多张及深层卡片保持原始下标，不转述其他人的普通聊天内容', () => {
  const card = { message_type: 3, content: 'https://example.org/c?src=a', ark_data: { ark_type: 'miniapp', fields: { path: 'pages/a?id=123' } } }
  const misc = { message_type: 0, content: '普通聊天内容', author: { username: 'other' } }
  const nested = { message_type: 103, msg_elements: [misc, card] }
  const raw = { ...sample, msg_elements: [...Array(13).fill(misc), { message_type: 101, msg_elements: [nested, card] }] }
  const result = decode(raw)
  expect(result.ark_data).toEqual(sample.ark_data)
  expect(result.msg_elements).toHaveLength(14)
  expect(result.msg_elements[13].msg_elements[0].msg_elements[1]).toEqual(card)
  expect(result.msg_elements[13].msg_elements[1]).toEqual(card)
  expect(JSON.stringify(result)).not.toMatch(/普通聊天内容|username|private-message-id/)
})

it('网易云图文、其他平台、短链、HTML 实体、链接参数及新字段原样保留', () => {
  const links = [
    'https://163cn.tv/abcd1234',
    'https://y.music.163.com/m/song?x=1&amp;id=436514312',
    'https://music.163.com/playlist?id=436514312',
    'https://example.org/video/BV1234567890?from=A+B&share_uid=12345678#part1',
  ]
  for (const jump_url of links) {
    const raw = {
      message_type: 3, content: jump_url,
      ark_data: { ark_type: 'tuwen', ark_name: '图文H5', prompt: '[分享] 测试', extra: { v: 1 },
        fields: { jump_url, preview: jump_url, tag: '演示', nickname: '展示名', custom_key: '@示例', long: 'A'.repeat(150) } },
    }
    expect(decode(raw)).toEqual(raw)
  }
})

it('长消息按页顺序回复，拼接后逐字符一致，表情不会切成两个代理项', async () => {
  const raw = { message_type: 3, ark_data: { fields: { title: '🎧'.repeat(850), desc: '未截断' } } }
  const session = createMockSession({ raw, event: 'qq.group.message' })
  const body = report(session)
  expect(needsFile(body)).toBe(false)
  await start()
  const sent = await incoming({ raw }) as string[]
  expect(sent.length).toBeGreaterThan(1)
  expect(sent.length).toBeLessThanOrEqual(maxPages)
  for (const [i, item] of sent.entries()) {
    expect(item.startsWith('〔' + (i + 1) + '/' + sent.length + '〕\n')).toBe(true)
    expect(item.length).toBeLessThanOrEqual(850)
    expect(new TextDecoder().decode(new TextEncoder().encode(item))).toBe(item)
  }
  expect(sent.map(page => page.slice(page.indexOf('\n') + 1)).join('')).toBe(body)
  expect(pages('中'.repeat(819) + '🌙' + '文')[0]).not.toMatch(/[\uD800-\uDBFF]$/)
})

it('超长卡片发一份 UTF-8 JSON 文件，文件内容可以无损还原', async () => {
  const raw = { message_type: 3, ark_data: { fields: { detail: '音乐🎧'.repeat(3000) } } }
  await start()
  const sent = await incoming({ raw })
  expect(sent).toHaveLength(1)
  const file = sent[0] as { media: { type: string; filename: string; base64: string } }
  expect(file.media).toMatchObject({ type: 'file', filename: 'card.json' })
  expect(JSON.parse(Buffer.from(file.media.base64, 'base64').toString('utf8')).d).toEqual(raw)
  expect(fileData('🍀')).toBe(Buffer.from('🍀').toString('base64'))
})

it('文本载荷太大时仅补发一份完整 JSON 文件', async () => {
  await start()
  const session = createMockSession({ raw: sample })
  const reply = vi.spyOn(session, 'reply').mockResolvedValueOnce({ ok: false, status: 413, raw: null })
  await observe({ ctx, session })
  expect(reply).toHaveBeenCalledTimes(2)
  expect(session.replies).toEqual([{ media: { type: 'file', filename: 'card.json', base64: fileData(report(session)) } }])
  expect(session.sent).toHaveLength(0)
})

it('文件不可用时仅使用剩余的被动回复次数并明确提示截断', async () => {
  await start()
  const session = createMockSession({ raw: { message_type: 3, ark_data: { detail: '文'.repeat(5000) } } })
  const reply = vi.spyOn(session, 'reply').mockResolvedValueOnce({ ok: false, status: 400, raw: null })
  await observe({ ctx, session })
  expect(reply).toHaveBeenCalledTimes(5)
  expect(session.replies).toHaveLength(4)
  expect(session.replies.at(-1)).toContain('截断')
  expect(session.sent).toHaveLength(0)
})

it('运行时限制被动回复时停止发送后续片段', async () => {
  await start()
  const session = createMockSession({ maxPassiveReplies: 1, raw: { ark_data: { detail: '音'.repeat(2200) } } })
  const reply = vi.spyOn(session, 'reply')
  await observe({ ctx, session })
  expect(reply).toHaveBeenCalledTimes(2)
  expect(session.replies).toHaveLength(1)
  expect(session.sent).toHaveLength(0)
})
