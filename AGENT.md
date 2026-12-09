# Agent

字面量一律先转类型。

协议和策略的字符串只在对应的常量里写一次：`EndpointType`、`PolicyType`、`URI`。之后的构造、比较、分支都用这些成员，不再写 `"vless"`、`"selector"` 这类字面量。

没有类型的输入（订阅 JSON）先按这些成员收窄，再交给 `Endpoint` 或 `Policy`。不要另做 `isEndpointType` 这类扫描键值的判断。
