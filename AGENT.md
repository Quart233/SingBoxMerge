# Agent

协作契约是霍尔三元组 `{profile.yaml} C {sing-box check}`。意图以此外部可验证。

P 是 `profile.yaml`。订阅正文不是另一份意图，是其中 `upstream` 指到的操作数。

C 是程序。内部按闭环展开成三层，一层的 Q 是下一层的 P：转换、分组、接入。不要为 DNS、拨号字段或版本再开一层。版本是接入这一步的参数。

Q 落在生成结果上，不落在 `profile.yaml` 上。每个 profile 按对应 `--target` 生成的配置都要能通过 `sing-box check`。验的 sing-box 版本要和这个 target 一致，否则验的是另一个谓词。

`tests/` 不是这个 Q。它保住 `check` 看不见的合取项：规则顺序、`dns-rules` 接在模板后面、`DoH` 是 `direct` 而不是 `selector`。测试绿了不能代替 `sing-box check`。说明写对了、JSON 看起来对了，也不算终态。

字面量一律先转类型。这是进领域对象之前的前提，不是进去之后再补的步骤。

自己写的字符串先换成对应类型：协议和策略只在 `EndpointType`、`PolicyType`、`URI` 里写一次，tag 用 `outboundTag()`。构造、比较、分支都用这些类型，不再写 `"vless"`、`"selector"` 这类字面量。

没有类型的输入（订阅 JSON）在边界按这些类型收窄，再交给 `Endpoint` 或 `Policy`。不要另做 `isEndpointType` 这类扫描键值的判断。领域对象只接受已经收窄的值；类型一旦丢掉，不要在调用处再包一层补回来。

归约用 `map`、`filter`、`reduce`，不要 `for` 里 `if` 再 `push`。提前抛错的图遍历不在此列。
