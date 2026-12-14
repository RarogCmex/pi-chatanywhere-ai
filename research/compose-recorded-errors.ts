/**
 * Evidence script (not part of the suite): "print what pi composes".
 *
 * Drives pi-ai's real chat and Responses adapters against recorded ChatAnywhere
 * error bodies and prints the `errorMessage` pi builds, on pi 1.10.0, for
 * 2026-12-14. This is the step that decides whether an error rewrite is needed at
 * all and which tokens pi's classifiers will match — the same shapes are pinned
 * in `test/errors.test.ts`.
 *
 *   node --import ./test/no-network.ts research/compose-recorded-errors.ts
 */
import { openAICompletionsApi, openAIResponsesApi, normalizeContext } from "@earendil-works/pi-ai";
import { entryToModel } from "../models.ts";
import { CATALOG_BY_ID } from "../catalog.ts";

const bodies = [
  [401, '{"error":{"message":"ApiKey错误(当前请求使用的ApiKey: sk-de****000)。wrong api key【如果您遇到问题，欢迎加入QQ群咨询：1009368550】","type":"chatanywhere_error","param":null,"code":"401 UNAUTHORIZED"}}'],
  [401, '{"error":{"message":"请求客户端IP已被封禁，请勿使用代理或公用服务器访问本服务。(当前请求使用的ApiKey: sk-tq****yfe)","type":"chatanywhere_error","param":null,"code":"401 UNAUTHORIZED"}}'],
  [403, '{"error":{"message":"免费API仅可使用免费模型目录中的模型，请通过 /models 接口查看当前可用模型。如有更多需求，请访问 https://chatanywhere.tech/ 购买付费API。Free API keys may only use models in the free model catalog.","type":"chatanywhere_error","param":null,"code":"403 FORBIDDEN"}}'],
  [404, '{"error":{"code":"404 NOT_FOUND","message":"接口不存在，可能是URL路径配置有误，请修改后重试。参考文档 https://docs.chatanywhere.tech/","param":null,"type":"chatanywhere_error"}}'],
  [503, '{"error":{"message":"模型无返回结果，可能是内容违规、输入过长、输入格式有误或负载较高，请检查后再试。No response, please try again.【如果您遇到问题，欢迎加入QQ群咨询：1009368550】","type":"chatanywhere_error","param":null,"code":"503 SERVICE_UNAVAILABLE"}}'],
] as const;

const ctx = normalizeContext({ systemPrompt: "x", messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
for (const [status, body] of bodies) {
  for (const [name, api, entry, apiId] of [
    ["chat", openAICompletionsApi(), CATALOG_BY_ID.get("gpt-4o-mini")!, "openai-completions"],
    ["resp", openAIResponsesApi(), CATALOG_BY_ID.get("gpt-4o-mini")!, "openai-responses"],
  ] as const) {
    const model = entryToModel(entry, "https://api.chatanywhere.org/v1", 6.7252, apiId as any);
    const stream = (api as any).streamSimple(model, ctx, {
      apiKey: "sk-test",
      fetch: async () => new Response(body, { status, headers: { "content-type": "application/json" } }),
    });
    let acc: any;
    for await (const ev of stream) { if (ev.type === "error") acc = ev; if (ev.type === "done") acc = ev; }
    const msg = acc?.error ?? acc?.message;
    console.log(`[${name} ${status}] stop=${msg?.stopReason} err=${JSON.stringify((msg?.errorMessage ?? "").slice(0, 220))}`);
  }
}
