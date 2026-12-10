# SingBox-Merge

把订阅节点填进 sing-box 模板，生成一份带分组出站的配置。inbound、DNS
和接入相关的路由留在模板里。程序补出站，覆盖默认出口和 `rule_set`，并接上
profile 的 geosite/geoip 路由和 logical 路由动作。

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
- `Provider`：手里的端点按 `prefix()` 收成策略。组名就是这个前缀。成员 tag
  把前缀换成订阅源名。`name` 和 `prefix` 的参数仍是字符串。
- `Profile`：把模板、种子策略、配置文件顶层的端点和 Provider
  的产物并到一张图里。规则里的 outbound 名没有收成这两种语义。重复
  tag、悬空引用、环在生成时排除，不是类型上的全称。

模板不提供出站。规则里的 outbound 名仍是边界外的字符串。

## 合并规则

1. 配置文件顶层的端点按 tag 保留。模板不读 `outbounds`，也不改模板对象。
2. 缺少的 `direct`、`block` 从种子策略补上。
3. 规则里点到、且还不存在的 outbound 名，生成
   `selector`。成员先是 `default`，再是固定地区组。同一地区的多个订阅源并成一组。
   地区组不加 `default`：`default` 已以地区组为成员，再引用会成环。
4. 每个订阅源再生成一个同名 `urltest`，成员是该源改写后的端点 tag。
5. 同名 tag 不重复追加。
6. 生成名为 `default` 的
   `selector`，成员先是配置文件顶层的端点，再是地区组。同名只留一次。`route.final`
   覆盖成这个 tag。顶层端点或种子策略里已有同名出站则不再生成。
7. `route.rule_set` 来自配置文件顶层，不读模板。每条的 `download_detour` 写成
   `default`。
8. logical 路由动作不读模板，模板里的 `type: logical` 规则丢掉。`dns-hijack`
   为真时，在开头的 action 规则（如 `sniff`）之后插入一条：端口 53 或协议
   `dns`，动作 `hijack-dns`，并保留模板里的
   `proxyDns`。为假或省略时不插入，并去掉 `proxyDns` 及指向它的 DNS
   规则；`dns.final` 若是 `proxyDns` 则改成 `localDns`。
9. 模板路由里带 `rule_set` 的规则丢掉，不和 profile 按 tag 合并。profile 的
   `rules` 整段接在剩下的模板规则后面，先后就是最终顺序。每项只有 `rule_set` 和
   `outbound`。这些 outbound 名仍按第 3 条处理。DNS 里的 `rule_set` 不在此列。

地区分组由 Provider 的 `prefix()` 决定，组名就是这个前缀，不带订阅源名：

- `Region`：取节点名 `|` 前的英文国名，对不上归 `misc`。
- `RegExp`：取国旗 emoji，没有归 `misc`。

写进配置时，把这个前缀换成订阅源名。`Japan | tokyo` 来自 `daniu` 写成
`daniu | tokyo`。`🇭🇰 HKG 1` 写成 `daniu HKG 1`。没有前缀的节点归
`misc`，订阅源名加在 tag 前面。

## 用法

```sh
deno run --allow-read --allow-net main.ts generate -n tproxy
deno run --allow-read --allow-net main.ts server -p 3000 -l 127.0.0.1 -n tproxy
```

配置写在 `profile.yaml`，不在 `main.ts` 里写死。顶层除了 profile 名，还有共用的
`providers`、`rule_set` 和 `outbounds`。现有 profile 是
`tproxy`、`socks5`、`mobile`，只表示接入形态。这三项不写进 profile，各 profile
直接复用。`template` 是模板；不带路径的文件名从 `templates/` 找。`dns-hijack`
是布尔，省略等于 `false`。`providers` 的键是订阅名。`prefix`
指定分组策略：`Region` 用国名，`RegExp` 用国旗。组名就是这个前缀；节点 tag
里的前缀换成订阅源名。`type` 是 `base64` 或 `json`，`upstream` 是订阅
URL。`outbounds` 是端点 JSON，按 tag 写进生成结果，并作为 `default`
的成员排在地区组前面。不从模板读。`rule_set` 每项要有
`tag`、`type`、`format`、`url`；不要写 `download_detour`，生成时会填成
`default`。`rules` 是 geosite/geoip 路由，每项只有 `rule_set` 和
`outbound`。模板里的同类规则会丢掉，这些规则再整段接在模板规则后面。

`generate` 把 JSON 打到 stdout。`server`
启动时拉一次订阅，之后每个请求返回同一份配置。

| 参数            | 说明                                                 |
| --------------- | ---------------------------------------------------- |
| `-c, --config`  | profile 文件，默认是 `main.ts` 旁边的 `profile.yaml` |
| `-n, --profile` | profile 名。文件里只有一个时可省略                   |
| `-p, --port`    | `server` 监听端口，默认 3000                         |
| `-l, --listen`  | `server` 监听地址，默认 `0.0.0.0`                    |

自带模板：`templates/tproxy.json`、`templates/socks5.json`、`templates/mobile.json`。

订阅格式：

- JSON：顶层 `outbounds` 数组。不认识的 `type` 会丢掉。
- Base64：解码后按行读取 `vmess://`、`vless://`、`trojan://`、`ss://`。

## 测试

```sh
deno task test
```

## 还没做

- URI 转换不完整：VMess 传输被清空，VLESS 不写传输层，Trojan 固定 TCP。
- 没有 hysteria2、tuic、wireguard 等协议，也不读 Clash/YAML。
- `urltest` 只有 `type`、`tag`、`outbounds`，没有测速 URL 和间隔。
- 服务不会刷新订阅，也没有鉴权。
