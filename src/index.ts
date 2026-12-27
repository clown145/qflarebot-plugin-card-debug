import { definePlugin, type CardInput, type CommandInput, type Session } from '@qqbot/sdk'
import { sendReport } from './report.js'

const lifetime = 120_000
const usage = '发送 /卡片调试 开始一次测试。也可以用 /卡片调试 状态 或 /卡片调试 取消。'

// Bind the pending test to a single sender and conversation without retaining raw IDs.
async function scope(session: Session): Promise<string> {
  const data = JSON.stringify([session.botId, session.scene, session.targetId, session.userId])
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

function eligible(s: Session): boolean {
  const raw = s.raw as { author?: { bot?: unknown } } | null
  return (s.scene === 'group' || s.scene === 'c2c') && s.canReply &&
    !!s.userId && !!s.targetId && s.userId !== s.botId && raw?.author?.bot !== true
}

async function command({ ctx, session, argText }: CommandInput) {
  if (!eligible(session)) return
  const mode = argText.trim()
  const key = await scope(session)
  if (mode === '取消' || mode === 'cancel') {
    await ctx.db.run('DELETE FROM {pending} WHERE scope = ?', key)
    return '已停止当前会话中的卡片调试。'
  }
  if (mode === '状态' || mode === 'status') {
    const row = await ctx.db.first<{ deadline: number }>('SELECT deadline FROM {pending} WHERE scope = ?', key)
    if (!row) return '当前没有等待中的测试。发送 /卡片调试 可再测一次。'
    const left = Math.ceil((row.deadline - Date.now()) / 1000)
    if (left <= 0) return '上次等待已超时，未收到卡片。请检查群里是否开启了「获取群内全部消息」，也可在私聊重试。'
    return '仍在等待你的下一张卡片，剩余 ' + left + ' 秒。请直接分享卡片，普通文字和引用不会触发。'
  }
  if (mode && mode !== '开始' && mode !== 'start') return usage
  const now = Date.now()
  await ctx.db.run('DELETE FROM {pending} WHERE deadline <= ?', now)
  await ctx.db.run('INSERT OR REPLACE INTO {pending} (scope, deadline) VALUES (?, ?)', key, now + lifetime)
  return '请在 120 秒内向这里直接分享一张卡片。卡片正文和原始 JSON 会发到本会话，包含完整链接及参数，过长时会发文件。请勿分享隐私内容。可用 /卡片调试 取消。'
}

async function inspectCard(input: CardInput) {
  const { ctx, session } = input
  if (!eligible(session) || session.addressedToOthers) return
  const key = await scope(session)
  const row = await ctx.db.first<{ deadline: number }>('SELECT deadline FROM {pending} WHERE scope = ?', key)
  if (!row || row.deadline <= Date.now()) return
  // Claim once, even if two events arrive together on different Worker instances.
  const { changes } = await ctx.db.run(
    'DELETE FROM {pending} WHERE scope = ? AND deadline = ? AND deadline > ?', key, row.deadline, Date.now(),
  )
  if (changes) await sendReport(input)
}

export default definePlugin({
  name: 'card-debug',
  displayName: '卡片调试',
  description: '原样返回自己分享的下一张卡片及其正文，保留完整链接、未知字段和嵌套卡片。',
  apiVersion: 8,
  permissions: ['db'],
  hooks: {
    async onInstall(ctx) {
      await ctx.db.exec('CREATE TABLE IF NOT EXISTS {pending} (scope TEXT PRIMARY KEY, deadline INTEGER NOT NULL)')
    },
  },
  commands: {
    '卡片调试': {
      aliases: ['carddebug'],
      description: '查看分享卡片原始 JSON',
      usage: '/卡片调试 [开始|状态|取消]',
      scenes: ['c2c', 'group'],
      handler: command,
    },
  },
  cards: [{ scenes: ['group', 'c2c'], handler: inspectCard }],
})
