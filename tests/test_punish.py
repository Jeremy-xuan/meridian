"""惩罚提醒（punish.py）的单元测试：假的 dws 和假的模型，真实的 SQLite。

消息样例取自世界名校组的真实格式（12-10 / 12-16 的卫生检查）。
"""
import json
import sqlite3
import unittest
from datetime import datetime, timedelta, timezone

import punish

CN = timezone(timedelta(hours=8))


def at(s):  # "12-16 12:51" → 钉钉返回的时间字符串
    return f"2026-{s}:00"


MEMBERS = [
    {"openDingtalkId": "o-wu", "name": "吴宇轩", "memberGroupNick": "吴宇轩"},
    {"openDingtalkId": "o-zhou", "name": "周怡君", "memberGroupNick": "周怡君"},
    {"openDingtalkId": "o-gin", "name": "金", "memberGroupNick": "Ginsburg"},
    {"openDingtalkId": "o-li", "name": "李汶熹", "memberGroupNick": "李汶熹 Lizzy"},
]

MSG = {"messageId": "m1", "sender": "李汶熹 Lizzy", "createTime": at("12-16 12:51"),
       "text": "昨日卫生@周怡君 宿舍中午未打扫60个波比@吴宇轩 非厨房未打扫120个波比\n今日卫生@吴宇轩 非厨房未打扫60个波比，晚上请记得打扫@Ginsburg [送花花]"}
CHAT = {"messageId": "m0", "sender": "吴宇轩", "createTime": at("12-16 12:40"), "text": "今天中午吃什么"}


class FakeDws:
    def __init__(self, messages):
        self.messages, self.sent, self.member_calls = messages, [], 0

    def read_group_raw(self, group, start_iso):
        return list(self.messages)

    def group_members(self, group):
        self.member_calls += 1
        return MEMBERS

    def send_dm_open_id(self, open_id, text):
        self.sent.append((open_id, text))


class PunishTest(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)")
        self.prompts = []
        self.reply = "[]"
        self.saved = (punish.GROUP, punish.ISSUERS, punish.REMIND_AT, punish.SEND, punish.call_model, punish._now)
        punish.GROUP, punish.ISSUERS, punish.REMIND_AT, punish.SEND = "g-world", set(), "21:00", False
        punish.call_model = lambda p: (self.prompts.append(p), self.reply)[1]
        self.set_now("12-16 13:00")

    def tearDown(self):
        punish.GROUP, punish.ISSUERS, punish.REMIND_AT, punish.SEND, punish.call_model, punish._now = self.saved

    def set_now(self, s):
        punish._now = lambda: datetime.strptime(f"2026-{s}", "%Y-%m-%d %H:%M")

    def get(self, conn, key, default=""):
        r = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        return r[0] if r else default

    def put(self, conn, key, value):
        conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", (key, value))

    def run_round(self, dws):
        return punish.run(dws, self.conn, self.get, self.put)

    def rows(self):
        return [dict(r) for r in self.conn.execute("SELECT * FROM punishments ORDER BY id")]

    def test_records_each_punishment_and_skips_chatter(self):
        # 模型说：周怡君 60、吴宇轩 120、吴宇轩 60；@Ginsburg 只是通知，不算
        self.reply = json.dumps([{"message": 1, "member": 2, "amount": "60个波比", "reason": "宿舍中午未打扫"},
                                 {"message": 1, "member": 1, "amount": "120个波比", "reason": "非厨房未打扫（昨日）"},
                                 {"message": 1, "member": 1, "amount": "60个波比", "reason": "非厨房未打扫（今日）"}], ensure_ascii=False)
        dws = FakeDws([CHAT, MSG])
        stats = self.run_round(dws)
        self.assertEqual(stats["new"], 3)
        prompt = self.prompts[-1]
        self.assertIn("今日卫生@吴宇轩", prompt)
        self.assertNotIn("今天中午吃什么", prompt)  # 没有 @ 的消息不送模型
        self.assertIn("[3] Ginsburg / 金", prompt)  # 成员名单带群昵称和姓名
        self.assertIn("只是被 @ 来通知、监督、记录的人", prompt)
        r = self.rows()
        self.assertEqual([(x["member_name"], x["amount"]) for x in r],
                         [("周怡君", "60个波比"), ("吴宇轩", "120个波比"), ("吴宇轩", "60个波比")])
        self.assertEqual(r[0]["remind_at"], "2026-12-16T21:00:00")  # 21:00 之前记的，当天 21:00 提醒
        self.assertEqual(r[0]["issuer"], "李汶熹 Lizzy")
        # 汇总消息又列一遍：已经记过的惩罚放进提示词，让模型别重复记
        dws.messages = [CHAT, MSG, {"messageId": "m2", "sender": "李汶熹 Lizzy", "createTime": at("12-16 21:50"),
                                    "text": "今日卫生（最终）@吴宇轩 60个波比@Ginsburg"}]
        self.reply = "[]"
        self.run_round(dws)
        self.assertIn("12-16 12:51 吴宇轩 60个波比（非厨房未打扫（今日））", self.prompts[-1])
        self.assertIn("重申或汇总", self.prompts[-1])
        # 再跑一轮：没有新消息，不再调用模型、不重复记录
        n = len(self.prompts)
        self.assertEqual(self.run_round(dws)["new"], 0)
        self.assertEqual(len(self.prompts), n)
        self.assertEqual(len(self.rows()), 3)

    def test_reaction_by_the_person_marks_done_others_do_not(self):
        self.reply = json.dumps([{"message": 1, "member": 1, "amount": "60个波比", "reason": "未打扫"}], ensure_ascii=False)
        msg = dict(MSG)
        dws = FakeDws([msg])
        self.run_round(dws)
        msg["reactions"] = {"details": [{"emoji": "OK", "replyUsers": ["Ginsburg"]}]}  # 别人点的表情不算
        self.assertEqual(self.run_round(dws)["done"], 0)
        msg["reactions"] = {"details": [{"emoji": "OK", "replyUsers": ["Ginsburg", "吴宇轩"]}]}
        self.assertEqual(self.run_round(dws)["done"], 1)
        self.assertIsNotNone(self.rows()[0]["done_at"])

    def test_remind_once_at_time_dry_run_by_default(self):
        self.reply = json.dumps([{"message": 1, "member": 1, "amount": "60个波比", "reason": "未打扫"}], ensure_ascii=False)
        dws = FakeDws([MSG])
        self.assertEqual(self.run_round(dws)["reminded"], 0)  # 13:00，还没到 21:00
        self.set_now("12-16 21:05")
        stats = self.run_round(dws)
        self.assertEqual(stats["reminded"], 1)
        self.assertEqual(dws.sent, [])  # 演练：不发私信
        self.assertEqual(self.run_round(dws)["reminded"], 0)  # 只提醒一次

    def test_send_mode_dms_by_open_id_and_skips_done(self):
        punish.SEND = True
        self.reply = json.dumps([{"message": 1, "member": 1, "amount": "60个波比", "reason": "未打扫"},
                                 {"message": 1, "member": 2, "amount": "60个波比", "reason": "未打扫"}], ensure_ascii=False)
        msg = dict(MSG)
        dws = FakeDws([msg])
        self.run_round(dws)
        msg["reactions"] = {"details": [{"emoji": "赞", "replyUsers": ["周怡君"]}]}  # 周怡君提醒前就做完了
        self.set_now("12-16 21:05")
        self.run_round(dws)
        self.assertEqual([x[0] for x in dws.sent], ["o-wu"])
        self.assertIn("60个波比", dws.sent[0][1])
        self.assertIn("回一个表情", dws.sent[0][1])

    def test_after_remind_time_goes_to_next_day(self):
        self.assertEqual(punish.remind_time(datetime(2026, 12, 16, 21, 38)), datetime(2026, 12, 17, 21, 0))
        self.assertEqual(punish.remind_time(datetime(2026, 12, 16, 12, 51)), datetime(2026, 12, 16, 21, 0))

    def test_issuer_filter_and_model_failure_keeps_cursor(self):
        punish.ISSUERS = {"宫一理"}
        dws = FakeDws([MSG])
        self.run_round(dws)
        self.assertEqual(self.prompts, [])  # 不是指定的人发的，不送模型
        punish.ISSUERS = set()
        self.put(self.conn, "pn_cursor:g-world", "")
        self.reply = "我觉得没有"
        with self.assertRaises(RuntimeError):
            self.run_round(dws)
        self.assertEqual(self.get(self.conn, "pn_cursor:g-world"), "")  # 识别失败：游标不动，下一轮重来
        self.assertEqual(len(self.prompts), 2)  # 带着错误提示重试过一次

    def test_disabled_without_group(self):
        punish.GROUP = ""
        self.assertEqual(self.run_round(FakeDws([MSG]))["new"], 0)
        self.assertEqual(self.prompts, [])


if __name__ == "__main__":
    unittest.main()
