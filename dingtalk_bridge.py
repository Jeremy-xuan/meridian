"""
Meridian · 钉钉 Stream 模式长连接桥接守护脚本 (dingtalk_bridge.py)
==================================================================
用途：
  不需要公网 IP、不需要买服务器！只要在钉钉开放平台建一个机器人并开启「Stream 模式」，
  把 Client ID、Client Secret 和本网站「班委中枢」里的接入 Token 填进来，运行本脚本即可
  实时监听钉钉群里的老师与同学消息，自动解析 DDL / 时间区间并同步到冠军班网站，同时在群里回复确认卡片。

快速使用（仅需 2 步）：
  1. 安装官方轻量 SDK：
       pip install dingtalk-stream
  2. 设置环境变量或命令行参数并启动：
       python dingtalk_bridge.py --client-id <AppKey> --client-secret <AppSecret> --token <班委中枢里的Token>
     （也可以通过环境变量 DINGTALK_CLIENT_ID / DINGTALK_CLIENT_SECRET / MERIDIAN_TOKEN / MERIDIAN_URL 传入）
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request


def forward_to_meridian(server_url: str, token: str, text: str, sender: str) -> dict:
    endpoint = f"{server_url.rstrip('/')}/api/integrations/dingtalk"
    body = json.dumps(
        {
            "text": text,
            "sender": sender or "钉钉群成员",
            "source_type": "stream",
        },
        ensure_ascii=False,
    ).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=body,
        headers={"Content-Type": "application/json", "X-Meridian-Token": token},  # 放在请求头里，不进访问日志
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main():
    parser = argparse.ArgumentParser(description="Meridian 钉钉 Stream 自动收录桥接器")
    parser.add_argument("--client-id", default=os.environ.get("DINGTALK_CLIENT_ID", ""), help="钉钉应用 Client ID (AppKey)")
    parser.add_argument("--client-secret", default=os.environ.get("DINGTALK_CLIENT_SECRET", ""), help="钉钉应用 Client Secret (AppSecret)")
    parser.add_argument("--token", default=os.environ.get("MERIDIAN_TOKEN", ""), help="冠军班「班委中枢」中的钉钉接入 Token")
    parser.add_argument("--server", default=os.environ.get("MERIDIAN_URL", "http://127.0.0.1:8000"), help="冠军班网站地址，默认 http://127.0.0.1:8000")
    args = parser.parse_args()

    if not args.client_id or not args.client_secret or not args.token:
        print("请提供 --client-id、--client-secret 与 --token（或在环境变量中设置）。")
        print("提示：Token 可在冠军班网站「05 班委中枢 -> 钉钉群自动收录」中一键复制。")
        sys.exit(1)

    try:
        import dingtalk_stream
    except ImportError:
        print("未检测到 dingtalk-stream 库，请先运行：")
        print("    pip install dingtalk-stream")
        sys.exit(1)

    class MeridianDDLBotHandler(dingtalk_stream.ChatbotHandler):
        async def process(self, callback: dingtalk_stream.CallbackMessage):
            incoming = dingtalk_stream.ChatbotMessage.from_dict(callback.data)
            content = (incoming.text.content if incoming.text else "").strip()
            sender = incoming.sender_nick or "钉钉群成员"
            if not content:
                return dingtalk_stream.AckMessage.STATUS_OK, "empty"

            print(f"[钉钉收到] {sender}: {content[:80]}")
            try:
                res = forward_to_meridian(args.server, args.token, content, sender)
                if res.get("msgtype") == "markdown" and res.get("markdown"):
                    self.reply_markdown(res["markdown"]["title"], res["markdown"]["text"], incoming)
                elif res.get("msgtype") == "text" and res.get("text"):
                    self.reply_text(res["text"]["content"], incoming)
                print(f"[收录结果] 新增 {res.get('created_count', 0)} 条 ({res.get('parser_used', 'local')})")
            except urllib.error.URLError as exc:
                print(f"[转发失败] 无法连接冠军班服务 {args.server}: {exc}")
            except Exception as exc:
                print(f"[处理异常] {exc}")

            return dingtalk_stream.AckMessage.STATUS_OK, "OK"

    print("====================================================")
    print("  MERIDIAN · 钉钉 Stream 自动收录桥接器 启动中...")
    print(f"  目标工作台：{args.server}")
    print("  模式：全员（老师 + 同学）消息智能解析自动收录")
    print("====================================================")

    credential = dingtalk_stream.Credential(args.client_id, args.client_secret)
    client = dingtalk_stream.DingTalkStreamClient(credential)
    client.register_callback_handler(dingtalk_stream.ChatbotMessage.TOPIC, MeridianDDLBotHandler())
    client.start_forever()


if __name__ == "__main__":
    main()
