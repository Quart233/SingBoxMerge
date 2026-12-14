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
2. profile 的 `policies` 是 `direct` 或 `block`，可带拨号字段。缺少的 `direct`、
   `block` 从种子策略补上。这些 tag 已存在，不再按第 3 条生成 `selector`。
3. 规则里点到、且还不存在的 outbound 名，生成 `selector`。成员先是
   `default`，再是固定地区组。同一地区的多个订阅源并成一组。 地区组不加
   `default`：`default` 已以地区组为成员，再引用会成环。
4. 每个订阅源再生成一个同名 `urltest`，成员是该源改写后的端点 tag。
5. 同名 tag 不重复追加。
6. 生成名为 `default` 的
   `selector`，成员先是配置文件顶层的端点，再是地区组。同名只留一次。`route.final`
   覆盖成这个 tag。顶层端点或种子策略里已有同名出站则不再生成。
7. `route.rule_set` 来自配置文件顶层，不读模板。远程规则集怎么下载由版本策略决定。
8. logical 路由动作不读模板，模板里的 `type: logical` 规则丢掉。`dns-hijack`
   为真时，在开头的 action 规则（如 `sniff`）之后插入一条：端口 53 或协议
   `dns`，动作 `hijack-dns`，并保留模板里的
   `proxyDns`。为假或省略时不插入，并去掉 `proxyDns` 及指向它的 DNS
   规则；`dns.final` 若是 `proxyDns` 则改成 `localDns`。为真时先本地解析，再按
   `route.rules` 选 outbound。为假时先按域名路由，目标域名交给选出的远端端点解析；
   `direct` 没有远端端点，要自己解析就在 `policies` 上写 `domain_resolver`。
9. 模板路由里带 `rule_set` 的规则丢掉，不和 profile 按 tag 合并。profile 的
   `rules` 整段接在剩下的模板规则后面，先后就是最终顺序。每项有 `outbound`，以及
   `rule_set`、`domain_suffix` 至少一项，两项可以同时写。这些 outbound 名仍按第 3
   条处理。模板 DNS 规则不按本条丢掉；profile 的 DNS 分流见第 10 条。
10. profile 的 `dns-rules` 接在模板 `dns.rules` 后面，不替换模板规则。每项有
    `server`，以及 `rule_set`、`domain_suffix` 至少一项。有 `rule_set` 时名字必须在顶层
    `rule_set` 里，`server` 必须是留下的 DNS server。`dns-hijack` 为假时，指向
    `proxyDns` 的追加项一并丢掉，不算悬空。

地区分组由 Provider 的 `prefix()` 决定，组名就是这个前缀，不带订阅源名：

- `Region`：取节点名 `|` 前的英文国名，对不上归 `misc`。
- `RegExp`：取国旗 emoji，没有归 `misc`。

写进配置时，把这个前缀换成订阅源名。`Japan | tokyo` 来自 `daniu` 写成
`daniu | tokyo`。`🇭🇰 HKG 1` 写成 `daniu HKG 1`。没有前缀的节点归
`misc`，订阅源名加在 tag
前面。换完如果同名，就保留原来的节点名，前面加订阅源名，例如
`daniu Hong Kong | 01`，不再和别的地区合成一个 tag。

## 版本策略

生成结果按 sing-box 版本分三档：`1.12.0`、`1.14.0`、`1.16.0`。差别在远程规则集怎么下载。

- `1.12.0`：每条远程规则集写 `download_detour: default`。不写 `http_clients`，也不写
  `route.default_http_client`。
- `1.14.0` 和 `1.16.0`：生成一个 `detour` 为 `default` 的 HTTP 客户端，写入顶层
  `http_clients` 和 `route.default_http_client`，并把每条远程规则集的 `http_client`
  设成它。`1.16.0` 已经删掉 `download_detour`，下载方式和 `1.14.0` 相同。

`generate` 用 `--target` 指定这三档，省略等于 `1.12.0`。`server` 不接受 `--target`，按请求的
User-Agent 选。

官方客户端的 User-Agent 形如 `SFA (sing-box 1.14.4; language zh_CN)`。`SFA`、`SFI`、
`SFM`、`SFT`、`SFW`、`SFL` 都认。程序只读其中的 sing-box 版本号：不到 1.14 用 `1.12.0`，不到
1.16 用 `1.14.0`，否则用 `1.16.0`。`1.14.0-rc.3` 仍按 `1.14.0`，`-` 或 `+` 后面的预发布后缀不降档。对不上这个格式的 UA，包括没有 UA，按 `1.12.0` 回退。

## 用法

```sh
deno run --allow-read --allow-net main.ts generate -n tproxy --target 1.14.0
deno run --allow-read --allow-net main.ts server -p 3000 -l 127.0.0.1
```

`server` 按路径选 profile：`GET /tproxy`、`/socks5`、`/mobile`。版本由请求的 User-Agent
决定，见版本策略。

配置写在 `profile.yaml`，不在 `main.ts` 里写死。顶层除了 profile 名，还有共用的
`providers`、`rule_set` 和 `outbounds`。现有 profile 是
`tproxy`、`socks5`、`mobile`，只表示接入形态。这三项不写进 profile，各 profile
直接复用。`template` 是模板；不带路径的文件名从 `templates/` 找。`dns-hijack`
是布尔，省略等于 `false`。`dns-rules` 是追加的 DNS 分流，每项有 `server`，以及 `rule_set`、
`domain_suffix` 至少一项，接在模板 `dns.rules` 后面。省略等于不追加。`dns-hijack`
为假时，指向 `proxyDns` 的项丢掉。tproxy 和 mobile 打开劫持，先本地解析再选出口。
socks5 关掉劫持，先按域名选出口，再把域名交给远端端点解析。`DoH` 是 `direct`，没有远端
端点，所以拨号字段是 `domain_resolver: DNSPod`。`policies` 写在 profile 里，只收
`direct` 和 `block`。`providers` 的键是订阅名。`prefix`
指定分组策略：`Region` 用国名，`RegExp` 用国旗。组名就是这个前缀；节点 tag
里的前缀换成订阅源名。`type` 是 `base64` 或 `json`，`upstream` 是订阅
URL。`outbounds` 是端点 JSON，按 tag 写进生成结果，并作为 `default`
的成员排在地区组前面。不从模板读。`rule_set` 每项要有
`tag`、`type`、`format`、`url`；不要写 `download_detour` 或 `http_client`，生成时按版本策略填。`rules` 是路由，每项有 `outbound`，以及 `rule_set`、`domain_suffix` 至少一项。模板里带
`rule_set` 的规则会丢掉，这些规则再整段接在模板规则后面。

`generate` 把 JSON 打到 stdout。`server` 启动时拉一次订阅，按路径返回对应
profile，例如 `/tproxy`。对不上的路径返回 404。 每个请求按 Nginx
访问日志写一行到 stderr：`IP method path header status`。

| 参数            | 说明                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------- |
| `-c, --config`  | profile 文件，默认是 `main.ts` 旁边的 `profile.yaml`                                        |
| `-n, --profile` | `generate` 的 profile 名。文件里只有一个时可省略。`server` 不用                             |
| `-t, --target`  | `generate` 的 sing-box 版本，见版本策略。省略等于 `1.12.0`。`server` 不用 |
| `-p, --port`    | `server` 监听端口，默认 3000                                                                |
| `-l, --listen`  | `server` 监听地址，默认 `0.0.0.0`                                                           |

自带模板：`templates/tproxy.json`、`templates/socks5.json`、`templates/mobile.json`。

订阅格式：

- JSON：顶层 `outbounds` 数组。不认识的 `type` 会丢掉。
- Base64：解码后按行读取 `vmess://`、`vless://`、`trojan://`、`ss://`。

## 测试

```sh
deno task test
```

## 闭环

程序内部是一条三层霍尔链。一层的后置条件是下一层的前置条件。不要为 DNS、拨号字段或版本再开一层；版本是接入这一步的参数。`compose` 只证明三段接起来仍然成立，不能代替前两层。

输入是订阅正文，不是供应商的登录会话。`upstream` 只是一个 URL。程序读一次正文，按 `type`
解析。登录、人机验证、Cloudflare，以及各家对网络环境的要求，没有固定模式，不在这个项目里。这些可以是另外写的服务；只要返回的仍是订阅正文，把
URL 填进 `upstream` 即可。读正文在链外面：拿到正文或抛错，不是第四步。

| 步骤 | 霍尔表达式                                         | 后置条件说明                                                                                                                                                                                                                                    |
| ---- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 转换 | `{正文} Parser {端点}`                             | 认识的 JSON `type` 原样保留，URI 按 scheme 分派。认不出的丢掉。                                                                                                                                                                                 |
| 分组 | `{端点} Provider {地区组}`                         | `prefix()` 决定组名，节点 tag 里的前缀换成订阅源名。每个订阅源再有一个同名 `urltest`，用来看该源的可用性，不接入 `default` 或规则组。                                                                                                            |
| 接入 | `{模板, 端点, 策略, profile} Profile {配置}`       | 模板只带 inbound、DNS 和接入相关的路由。出站、默认出口、`rule_set` 和 profile 的路由由程序写入。`dns-hijack` 为真时先本地解析，再按路由选 outbound。为假时先按域名路由，解析交给选出的远端端点；`direct` 用 `domain_resolver`。这些是这一层的合取项。 |

现有实现是四种协议、`Region` 与 `RegExp` 两种分组、`tproxy` / `socks5` /
`mobile` 三种模板。

## 扩展点

新能力和这三步对齐。加一步的实现，不改另外两步的契约。

### 新 Parser

新协议加一个函数，返回 `Endpoint` 或 `undefined`。在
`EndpointType`、`parsers/mod.ts` 的 scheme 分派和 JSON
收窄、`profiles/config.ts` 的端点收窄里各登记一次。字面量只写在类型上。

只出现在 JSON 订阅里的协议，登记类型和两处收窄即可，不要按协议重写。URI 还要在
`parsers/mod.ts` 按 scheme 分派。认不出的 scheme 或 `type` 继续丢掉，不要在
Profile 里补。

现有四种 URI 只覆盖各自 scheme 的一部分：VMess 的 `transport` 是空对象，VLESS
不写传输层，Trojan 固定 TCP。要补传输或加协议，改对应 Parser。

### 新分组策略

新策略继承 `Provider`，实现 `prefix()`。返回值就是组名；对不上时返回 `misc`。在
`Strategy`、`providers/mod.ts` 的 `strategies`，以及 `profiles/config.ts` 的
`asStrategy` 里登记。`profile.yaml` 的 `prefix` 用这个名字。`base64` 和 `json`
两种上游都要有对应的加载函数。

`prefix()` 只决定组名。改 tag、合并同一地区的多个订阅源、生成按订阅源的
`urltest`，仍由 `Provider` 和 Profile 做。策略不要自己写选择图。

### 新接入形态

在 `templates/` 加一份模板，在 `profile.yaml` 加一个 profile 名，写上
`template`、`dns-hijack` 和 `rules`。要追加 DNS 分流再写 `dns-rules`。要带拨号字段的
`direct` 或 `block` 再写 `policies`。不带路径的文件名从 `templates/`
找。`providers`、`rule_set`、`outbounds` 留在文件顶层，各 profile 共用，不要写进
profile。

模板只放 inbound、DNS 和接入相关的路由。不要写出站；非空的 `outbounds`
会直接失败。模板里的 `rule_set` 路由、`type: logical` 规则和 `route.final`
不会被采用。模板 `dns.rules` 会保留，`dns-rules` 接在后面。
