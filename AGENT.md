# Agent

字面量一律先转类型。这是进领域对象之前的前提，不是进去之后再补的步骤。

自己写的字符串先换成对应类型：协议和策略只在 `EndpointType`、`PolicyType`、`URI` 里写一次，tag 用 `outboundTag()`。构造、比较、分支都用这些类型，不再写 `"vless"`、`"selector"` 这类字面量。

没有类型的输入（订阅 JSON）在边界按这些类型收窄，再交给 `Endpoint` 或 `Policy`。不要另做 `isEndpointType` 这类扫描键值的判断。领域对象只接受已经收窄的值；类型一旦丢掉，不要在调用处再包一层补回来。

归约用 `map`、`filter`、`reduce`，不要 `for` 里 `if` 再 `push`。提前抛错的图遍历不在此列。
