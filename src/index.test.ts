import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockContext, createMockSession, runCommand, type MockContext, type MockSessionOptions } from '@qqbot/sdk/testing'
import type { OutgoingMessage } from '@qqbot/sdk'
import plugin from './index.js'

let db: DatabaseSync
let ctx: MockContext

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  ctx = createMockContext(plugin, {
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
  await plugin.hooks!.onInstall!(ctx)
})

afterEach(() => {
  db.close()
  vi.useRealTimers()
})

const song = {
  message_type: 3,
  content: '[卡片消息] 图文H5\n摘要: [分享] 成都',
  ark_data: {
    ark_type: 'tuwen',
    ark_name: '图文H5',
    prompt: '[分享] 成都',
    fields: {
      title: '成都', desc: '赵雷', tag: '网易云音乐',
      jump_url: 'https://music.163.com/#/song?id=436514312&userid=123456789&from=test%2Bqq',
      extra: [{ index: 0, lyrics: false, tags: ['中文', '🎧'], detail: null }],
    },
  },
}

async function command(arg = '', session: MockSessionOptions = {}) {
  const result = await runCommand(plugin, '卡片调试', arg, { ctx, session })
  return result.replies[0]
}

function share(options: MockSessionOptions = {}) {
  return createMockSession({ event: 'qq.group.message', raw: song, ...options })
}

async function deliver(session = share()) {
  if (!session.card) throw new Error('测试消息应包含顶层结构化卡片')
  await plugin.cards![0]!.handler({ session, ctx, card: session.card })
  expect(session.sent).toEqual([])
  return session.replies
}

function readFile(replies: OutgoingMessage[]) {
  expect(replies).toHaveLength(1)
  const [file] = replies
  if (!file || typeof file === 'string' || !file.media?.base64) throw new Error('未收到 JSON 文件')
  expect(file.media).toMatchObject({ type: 'file', filename: 'card.json' })
  return JSON.parse(Buffer.from(file.media.base64, 'base64').toString('utf8'))
}

it('只返回一次完整的卡片和正文，不附带事件外层的身份与鉴权信息', async () => {
  expect(await deliver()).toEqual([])
  expect(await command()).toContain('120 秒')
  const raw = {
    ...song,
    author: { member_openid: 'user-private' },
    group_openid: 'group-private',
    message_scene: { ext: ['auth_token=private'] },
  }
  const replies = await deliver(share({ raw }))
  expect(replies).toHaveLength(1)
  expect(JSON.parse(replies[0] as string)).toEqual({ t: 'GROUP_MESSAGE_CREATE', d: song })
  expect(await deliver()).toEqual([])
})

it('同一会话中只有发起者本人的卡片可以用掉等待', async () => {
  await command()
  for (const option of [
    { userId: 'someone' }, { targetId: 'another' }, { botId: 'second' }, { scene: 'c2c' as const },
    { raw: { ...song, author: { bot: true } } }, { userId: 'test-bot' }, { userId: '' },
    { canReply: false }, { addressedToOthers: true },
  ]) {
    expect(await deliver(share(option))).toEqual([])
  }
  expect(await command('状态')).toContain('仍在等待')
  expect(await deliver(share({ event: 'qq.group.at_message' }))).toHaveLength(1)
})

it('到期、取消和重新启用', async () => {
  vi.useFakeTimers()
  await command()
  vi.advanceTimersByTime(120_000)
  expect(await deliver()).toEqual([])
  expect(await command('状态')).toContain('超时')
  await command()
  await command('取消')
  expect(await deliver()).toEqual([])
  await command()
  expect(await deliver()).toHaveLength(1)
})

it('多张卡片同时送达时只领取一次等待', async () => {
  await command()
  const replies = await Promise.all([deliver(), deliver(), deliver()])
  expect(replies.flat()).toHaveLength(1)
})

it('私聊中仅凭卡片结构触发，保留空正文和非标准字段', async () => {
  const options = { scene: 'c2c', event: 'qq.c2c.message' } as const
  const raw = { message_type: 3, content: '', ark_data: { ark_type: 'future', fields: 'unparsed', extension: [null] } }
  await command('', options)
  const [text] = await deliver(share({ ...options, raw }))
  expect(JSON.parse(text as string)).toEqual({ t: 'C2C_MESSAGE_CREATE', d: raw })
})

it('保留嵌套卡片的层级与下标，不转述旁边的普通聊天', async () => {
  const mini = { message_type: 3, content: '小程序', ark_data: { ark_type: 'miniapp', fields: { path: 'pages/a?id=123' } } }
  const text = { message_type: 0, content: '私聊正文', author: { username: 'other' } }
  const quote = { message_type: 103, msg_elements: [text, mini, { ...text, ark_data: {} }] }
  const malformed = { message_type: 3, content: '无效卡片正文', ark_data: [] }
  const raw = { ...mini, msg_elements: [quote, malformed, mini] }
  await command()
  const [reply] = await deliver(share({ raw }))
  expect(JSON.parse(reply as string).d.msg_elements).toEqual([
    { message_type: 103, msg_elements: [{ message_type: 0 }, mini, { message_type: 0, ark_data: {} }] },
    { message_type: 3, ark_data: [] },
    mini,
  ])
})

it('分段回复按页拼接后完整还原中文和表情', async () => {
  const raw = { message_type: 3, ark_data: { fields: { title: '试听' + '音乐🎧'.repeat(500) } } }
  await command()
  const parts = await deliver(share({ raw }))
  expect(parts.length).toBeGreaterThan(1)
  const json = parts.map((page, i) => {
    if (typeof page !== 'string') throw new Error('应当收到分段文本')
    const header = '〔' + (i + 1) + '/' + parts.length + '〕\n'
    expect(page.startsWith(header)).toBe(true)
    // QQ receives each page independently, so an emoji must survive that page's UTF-8 round trip.
    return Buffer.from(page.slice(header.length)).toString()
  }).join('')
  expect(JSON.parse(json).d).toEqual(raw)
})

it('超长卡片发送一个可还原的 UTF-8 JSON 文件', async () => {
  const raw = { message_type: 3, ark_data: { fields: { detail: '音乐🎧'.repeat(3000) } } }
  await command()
  expect(readFile(await deliver(share({ raw }))).d).toEqual(raw)
})

it('文本载荷太大时仅补发一份完整 JSON 文件', async () => {
  await command()
  const session = share()
  vi.spyOn(session, 'reply').mockResolvedValueOnce({ ok: false, status: 413, raw: null })
  expect(readFile(await deliver(session)).d).toEqual(song)
})

it('文件发送失败时只用剩余的被动回复次数，并明确提示截断', async () => {
  await command()
  const session = share({ raw: { message_type: 3, ark_data: { detail: '文'.repeat(5000) } } })
  const reply = vi.spyOn(session, 'reply').mockResolvedValueOnce({ ok: false, status: 400, raw: null })
  const replies = await deliver(session)
  expect(reply).toHaveBeenCalledTimes(5)
  expect(replies.at(-1)).toContain('截断')
})

it('被动回复额度耗尽时立即停止', async () => {
  await command()
  const session = share({ maxPassiveReplies: 1, raw: { message_type: 3, ark_data: { detail: '音'.repeat(2200) } } })
  const reply = vi.spyOn(session, 'reply')
  expect(await deliver(session)).toHaveLength(1)
  expect(reply).toHaveBeenCalledTimes(2)
})
