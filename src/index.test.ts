import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockContext, createMockSession, runCommand, type MockSessionOptions } from '@qqbot/sdk/testing'
import plugin, { observe } from './index.js'
import { report } from './report.js'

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
      jump_url: 'https://music.163.com/#/song?id=436514312&userid=123456789&token=fake-token',
      preview: 'https://example.org/hidden', extra: 'hidden content', auth_token: 'hidden',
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
it('一次只接收本人的下一条消息，识别歌曲并过滤身份及链接参数', async () => {
  expect(await incoming()).toEqual([])
  expect(await start()).toContain('120 秒')
  expect(JSON.stringify(db.prepare('SELECT * FROM p_card_debug_pending').all())).not.toContain('mock-')
  const rows = await incoming()
  expect(rows).toHaveLength(1)
  const text = rows[0]
  for (const value of ['GROUP_MESSAGE_CREATE', 'message_type = 3', 'feed', '成都', '赵雷', 'jump_url', '436514312', 'preview', 'extra']) {
    expect(text).toContain(value)
  }
  expect(text).not.toMatch(/private|original-token|fake-token|123456789|auth_token|https?:|hidden/)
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
it('私聊也能检查只收到文字的情形，不重发原文', async () => {
  const opt = { scene: 'c2c', event: 'qq.c2c.message' } as const
  await start('', opt)
  const [text] = await incoming({ ...opt, raw: { message_type: 0, content: 'user confidential data' } })
  expect(text).toContain('C2C_MESSAGE_CREATE')
  expect(text).toContain('未见结构化卡片')
  expect(text).not.toContain('confidential')
})
it('可区别空事件、卡片缺失和嵌套引用', () => {
  const show = (raw: unknown) => report(createMockSession({ raw }))
  expect(show({ message_type: 0, content: '' })).toContain('content = 空')
  expect(show({ message_type: 3 })).toContain('缺少可读')
  expect(show({ message_type: 103, msg_elements: [sample] })).toContain('msg_elements[0].ark_data（引用）')
  expect(show({ message_type: 101, msg_elements: [{}, sample] })).toContain('msg_elements[1].ark_data')
  expect(show({ message_type: 3, ark_data: { fields: 'invalid' } })).toContain('格式未知')
})
it('短链、移动分享、非单曲链接和非网易云域名', () => {
  const link = (jump_url: string) => report(createMockSession({ raw: { ark_data: { fields: { jump_url } } } }))
  expect(link('https://163cn.tv/abcd1234')).toContain('短链')
  expect(link('https://y.music.163.com/m/song?x=1&amp;id=436514312')).toContain('436514312')
  expect(link('https://music.163.com/playlist?id=436514312')).not.toContain('436514312')
  expect(link('https://music.163.com.example.org/song?id=436514312')).not.toContain('436514312')
})
it('有 URL、长数字、敏感标签或陌生字段时隐藏值，限制输出长度', () => {
  const raw = { ark_data: { prompt: 'https://example.org/secret', fields: {
    title: 'QQ 123456789', desc: 'token=123', custom_value: 'private', tags: ['中国', '网易云'],
    source: 'A'.repeat(2048), nickname: 'test-user', avatar: 'dont-send',
  } } }
  const result = report(createMockSession({ raw }))
  expect(result).not.toMatch(/secret|123|private|test-user|dont-send|example\.org/)
  expect(result).toContain('网易云')
  expect(result.length).toBeLessThanOrEqual(850)
})
