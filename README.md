# QFlareBot 卡片调试

插件在群聊或单聊中返回发起者下一张分享卡片的 JSON。v0.3.0 使用 `cards` 匹配器，需要 **QFlareBot v0.10.0 或更高版本**（SDK 契约 v8）。

## 使用

1. 确认框架已绑定 D1。打开面板「插件 → 添加插件 → 仓库链接」，粘贴 `clown145/qflarebot-plugin-card-debug`，点击「预检」，通过后点击「确认安装并构建」。
2. 发送 `/卡片调试`（别名 `/carddebug`），等待机器人确认。
3. 用同一账号在原会话中直接分享一张卡片，限时 **120 秒**。每次只捕获一张，继续测试需重新发送命令。

要接收群里未 @ 机器人的分享，请群主开启[获取群内全部消息](https://qflarebot.github.io/deploy-qq#_5-在群里打开权限)。

`/卡片调试 状态` 可查看剩余时间，`/卡片调试 取消` 可提前结束等待。普通文字、粘贴的链接、引用中的旧卡片以及其他人的分享都不会消耗等待次数。

**群内回复对所有群成员可见。** 报告保留卡片中的完整链接和参数。分享测试结果前请检查其中的账号标识和私人链接。

## 报告格式

- `t` 为 QQ 事件名。`d` 包含消息类型 `message_type`、原始正文 `content`、完整卡片 `ark_data` 及可选的 `msg_elements`。报告省略事件外层的作者、群标识、消息 ID 和 `message_scene`。
- 只有顶层 `message_type` 为 `3` 且 `ark_data` 为对象的消息才会触发。若该卡片带有嵌套元素，报告保留元素位置与嵌套卡片，省略普通聊天元素的正文。
- 分段回复带有 `〔序号/总数〕`。删除每段的首行及紧随其后的换行，再按顺序拼接，段间不要添加字符。
- 超长报告优先发送 UTF-8 文件 `card.json`。文件发送失败时最多补发四段文本，末尾会提示截断。文本发送返回 HTTP 400 或 413 且仍有回复额度时，插件也会尝试发送文件。

插件只申请 `db` 权限。D1 保存机器人、会话与发起者组合的哈希和截止时间。插件不存储卡片或报告，也不访问卡片中的链接。

## 群聊分享样本

以下样本来自五次 `GROUP_MESSAGE_CREATE` 推送。个人标识和图片地址已替换，分享链接省略部分参数。不同客户端或分享方式返回的字段可能不同。

| 来源 | 匹配条件 | 样本中的内容标识 |
| --- | --- | --- |
| 网易云音乐 | `type: 'tuwen', tag: '网易云音乐'` | `jump_url` 的 `id` |
| QQ 音乐 | `type: 'tuwen', tag: 'QQ音乐'` | `jump_url` 的 `songmid`，保留前导零 |
| 酷狗音乐 | `type: 'tuwen', tag: '酷狗音乐'` | `jump_url` 带有 `action=single`、`hash` 和 `e_album_audio_id` |
| 哔哩哔哩 | `type: 'miniapp', source: '哔哩哔哩'` | 有标题和预览图，未见跳转链接或 BV 号 |
| 知乎 | `type: 'miniapp', source: '知乎'` | 有来源和预览图，未见标题、跳转链接或内容 ID |

优先读取 `ark_data.fields`。多行正文中的字段顺序会变化。`desc` 可能含作品说明，`preview` 和 `source_logo` 分别指向预览图和来源图标。

<details>
<summary>网易云音乐 · tuwen</summary>

```json
{
  "t": "GROUP_MESSAGE_CREATE",
  "d": {
    "message_type": 3,
    "content": "[卡片消息] 图文H5\n摘要: [分享]生年不满百 Vive Hodie\ntitle: 生年不满百 Vive Hodie\ndesc: HOYO-MiX\njump_url: https://y.music.163.com/m/song?id=3411268312&userid=example\ntag: 网易云音乐",
    "ark_data": {
      "prompt": "[分享]生年不满百 Vive Hodie",
      "ark_type": "tuwen",
      "ark_name": "图文H5",
      "fields": {
        "desc": "HOYO-MiX",
        "jump_url": "https://y.music.163.com/m/song?id=3411268312&userid=example",
        "title": "生年不满百 Vive Hodie",
        "tag": "网易云音乐"
      }
    }
  }
}
```

</details>

<details>
<summary>QQ 音乐 · tuwen</summary>

```json
{
  "t": "GROUP_MESSAGE_CREATE",
  "d": {
    "message_type": 3,
    "content": "[卡片消息] 图文H5\n摘要: [分享]海滨小城 Seaside Town\njump_url: https://i.y.qq.com/v8/playsong.html?platform=11&songmid=001oPafl2KBsrr&type=0&source=qq\ntag: QQ音乐\ntitle: 海滨小城 Seaside Town\ndesc: HOYO-MiX",
    "ark_data": {
      "prompt": "[分享]海滨小城 Seaside Town",
      "ark_type": "tuwen",
      "ark_name": "图文H5",
      "fields": {
        "desc": "HOYO-MiX",
        "jump_url": "https://i.y.qq.com/v8/playsong.html?platform=11&songmid=001oPafl2KBsrr&type=0&source=qq",
        "tag": "QQ音乐",
        "title": "海滨小城 Seaside Town"
      }
    }
  }
}
```

</details>

<details>
<summary>酷狗音乐 · tuwen</summary>

```json
{
  "t": "GROUP_MESSAGE_CREATE",
  "d": {
    "message_type": 3,
    "content": "[卡片消息] 图文H5\n摘要: [分享]WHITE ALBUM\ntag: 酷狗音乐\ntitle: WHITE ALBUM\ndesc: 平野綾 ·《ホワイトアルバム》动画第6、8、10、16-17、24集插曲 \njump_url: https://m.kugou.com/share/?u=example&action=single&hash=950e7dc0b1d4ab7128a16c48b78a1c78&album_id=569524&e_album_audio_id=gug6uc0",
    "ark_data": {
      "prompt": "[分享]WHITE ALBUM",
      "ark_type": "tuwen",
      "ark_name": "图文H5",
      "fields": {
        "desc": "平野綾 ·《ホワイトアルバム》动画第6、8、10、16-17、24集插曲 ",
        "jump_url": "https://m.kugou.com/share/?u=example&action=single&hash=950e7dc0b1d4ab7128a16c48b78a1c78&album_id=569524&e_album_audio_id=gug6uc0",
        "tag": "酷狗音乐",
        "title": "WHITE ALBUM"
      }
    }
  }
}
```

</details>

<details>
<summary>哔哩哔哩 · miniapp</summary>

```json
{
  "t": "GROUP_MESSAGE_CREATE",
  "d": {
    "message_type": 3,
    "content": "[卡片消息] 小程序\n摘要: [QQ小程序]无损音质 |（酸爵士/缓拍）Nothing Much Better To Do——Hiroshi Fujiwara【1994 FULL ALBUM】\nsource_logo: http://example.org/bilibili/logo.jpg\ntitle: 无损音质 |（酸爵士/缓拍）Nothing Much Better To Do——Hiroshi Fujiwara【1994 FULL ALBUM】\npreview: https://example.org/bilibili/preview.jpg\nsource: 哔哩哔哩",
    "ark_data": {
      "prompt": "[QQ小程序]无损音质 |（酸爵士/缓拍）Nothing Much Better To Do——Hiroshi Fujiwara【1994 FULL ALBUM】",
      "ark_type": "miniapp",
      "ark_name": "小程序",
      "fields": {
        "preview": "https://example.org/bilibili/preview.jpg",
        "source": "哔哩哔哩",
        "source_logo": "http://example.org/bilibili/logo.jpg",
        "title": "无损音质 |（酸爵士/缓拍）Nothing Much Better To Do——Hiroshi Fujiwara【1994 FULL ALBUM】"
      }
    }
  }
}
```

</details>

<details>
<summary>知乎 · miniapp</summary>

```json
{
  "t": "GROUP_MESSAGE_CREATE",
  "d": {
    "message_type": 3,
    "content": "[卡片消息] 小程序\n摘要: [QQ小程序]\nsource: 知乎\nsource_logo: http://example.org/zhihu/logo.jpg\npreview: https://example.org/zhihu/preview.jpg",
    "ark_data": {
      "prompt": "[QQ小程序]",
      "ark_type": "miniapp",
      "ark_name": "小程序",
      "fields": {
        "preview": "https://example.org/zhihu/preview.jpg",
        "source": "知乎",
        "source_logo": "http://example.org/zhihu/logo.jpg"
      }
    }
  }
}
```

</details>

## 本地开发

使用 Node.js 22.18+ 和 pnpm 10。将插件与 [QFlareBot 源码](https://github.com/QFlareBot/QFlareBot)（v0.10.0 或更高版本）放在同一父目录下，目录名分别为 `qflarebot-plugin-card-debug` 和 `QFlareBot`。

```sh
cd QFlareBot
pnpm install --frozen-lockfile --filter '@qqbot/plugin-cli...'
pnpm --filter '@qqbot/plugin-cli...' build
cd ../qflarebot-plugin-card-debug
npm ci
npm run typecheck
npm test
```

修改匹配规则或版本后，运行 `npm run sync` 并提交更新后的 `manifest.json`。

[群消息事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_message_create.html) · [单聊消息事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_message_create.html) · [插件开发指南](https://qflarebot.github.io/plugin-guide) · [卡片匹配器](https://qflarebot.github.io/plugin-guide#卡片匹配器)
