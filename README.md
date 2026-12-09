# SingBox-Merge

把订阅节点填进 sing-box 模板，生成一份带分组出站的配置。路由、DNS、inbound
留在模板里，程序只补 `outbounds`。

## 两种出站

sing-box 的 `outbounds` 里有两类值，程序里分开建模，写出配置时再合成一个数组：

- **端点**（`Endpoint`）：远程节点。`vmess`、`vless`、`trojan`、`shadowsocks`。只带协议字段，不引用别的
  tag。
- **策略**（`Policy`）：路由决策。`direct`、`block`
  没有成员；`selector`、`urltest` 的成员只是 tag。

JSON 订阅里的节点已经是端点，原样保留，不再按协议重写。URI 订阅按 scheme 分派到
`vmess`、`vless`、`trojan`、`shadowsocks`。

## 语义边界

端点和策略互斥。已经进领域的出站只有这两种，没有第三种。

`Parser`、`Provider`、`Profile`
不是出站，是操作这两种语义的对象。它们各自只排除自己那一截，合不成「凡是出站，必是端点或策略」：

- `Parser`：订阅里能按 `EndpointType`
  收窄的才变成端点，其余丢掉。这是边界上的部分函数，不是「所有输入都是端点」。
- `Provider`：手里的端点按 `prefix()` 收成策略，成员是这些端点的 tag。`name` 和
  `prefix` 的参数仍是字符串。
- `Profile`：把模板、种子策略和 Provider 的产物并到一张图里。模板出站和规则里的
  outbound 名没有收成这两种语义。重复
  tag、悬空引用、环在生成时排除，不是类型上的全称。

模板是还在边界外的反例。

## 合并规则

1. 模板里已有的出站按 tag 保留，不整段覆盖，也不改模板对象。
2. 缺少的 `direct`、`block` 从种子策略补上。
3. 规则里点到、且还不存在的 outbound 名，生成
   `selector`。成员是订阅源按地区分出的组。
4. 每个订阅源再生成一个同名 `urltest`，成员是该源的端点 tag。
5. 同名 tag 不重复追加。

地区分组由 Provider 的 `prefix()` 决定：

- `Region`：取节点名 `|` 前的英文国名，对不上归 `misc`。
- `RegExp`：取国旗 emoji，没有归 `misc`。

## 用法

```sh
deno run --allow-read --allow-net main.ts generate -t <template-url> -s <subscription-url>
deno run --allow-read --allow-net main.ts server -p 3000 -l 127.0.0.1
```

`generate` 把 JSON 打到 stdout。`server`
启动时拉一次订阅，之后每个请求返回同一份配置。

| 参数                 | 说明                                |
| -------------------- | ----------------------------------- |
| `-t, --template`     | 模板 URL，支持 `file://` 和 HTTP(S) |
| `-s, --subscription` | 订阅 URL                            |
| `-p, --port`         | `server` 监听端口，默认 3000        |
| `-l, --listen`       | `server` 监听地址，默认 `0.0.0.0`   |

自带模板：`templates/tproxy.json`、`templates/socks5.json`、`templates/mobile.json`。

订阅格式：

- JSON：顶层 `outbounds` 数组。不认识的 `type` 会丢掉。
- Base64：解码后按行读取 `vmess://`、`vless://`、`trojan://`、`ss://`。

命令行目前只接了一个 `Region.json`。Base64 订阅要在 `main.ts` 里改用
`Region.base64`，否则 `JSON.parse` 会失败。

## 测试

```sh
deno task test
```

## 还没做

- CLI 不能选 Provider，也不能一次合并多个订阅。
- URI 转换不完整：VMess 传输被清空，VLESS 不写传输层，Trojan 固定 TCP。
- 没有 hysteria2、tuic、wireguard 等协议，也不读 Clash/YAML。
- `urltest` 只有 `type`、`tag`、`outbounds`，没有测速 URL 和间隔。
- 服务不会刷新订阅，也没有鉴权。
