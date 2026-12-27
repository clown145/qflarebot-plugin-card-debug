import { expect, it } from 'vitest'
import { extractManifest, validateManifest } from '@qqbot/sdk'
import declared from '../manifest.json'
import pkg from '../package.json'
import plugin from './index.js'

it('声明清单与源码一致且通过 SDK 校验', () => {
  const manifest = extractManifest(plugin, pkg)
  expect(validateManifest(manifest)).toEqual([])
  expect(declared, '请运行 npm run sync 更新清单').toEqual(manifest)
})

it('通过卡片匹配器监听群聊和私聊，无需订阅所有消息', () => {
  expect(declared.cards).toEqual([{ scenes: ['group', 'c2c'] }])
  expect(declared.events).toEqual([])
})
