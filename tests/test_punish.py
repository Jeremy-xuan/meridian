"""惩罚提醒（punish.py）的单元测试：假的 dws 和假的模型，真实的 SQLite。

消息样例取自世界名校组的真实格式（12-16 的卫生检查）。规则：泰国时间 08:30 私信提醒 + 给站长日报，
回「加一」算完成，11:00 没回就在群里回复原消息并 @ 本人。
"""
import json
import sqlite3
import unittest
from datetime import datetime

import punish


def at(s):  # "12-16 12:51"（北京时间）→ 钉钉返回的时间字符串
    return f"2026-{s}:00"


MEMBERS = [
    {"openDingtalkId": "o-wu", "name": "吴宇轩", "memberGroupNick": "吴宇轩"},
    {"openDingtalkId": "o-zhou", "name": "周怡君", "memberGroupNick": "周怡君"},
    {"openDingtalkId": "o-gin", "name": "金", "memberGroupNick": "Ginsburg"},
    {"openDingtalkId": "o-li", "name": "李汶熹", "memberGroupNick": "李汶熹 Lizzy"},
    {"openDingtalkId": "o-gong", "name": "宫一理", "memberGroupNick": "宫一理"},
]

MSG = {"messageId": "m1", "sender": "李汶熹 Lizzy", "senderId": "o-li", "createTime": at("12-16 12:51"),
       "text": "昨日卫生@周怡君 宿舍中午未打扫60个波比@吴宇轩 非厨房未打扫120个波比\n今日卫生@吴宇轩 非厨房未打扫60个波比，晚上请记得打扫@Ginsburg [送花花]"}
CHAT = {"messageId": "m0", "sender": "吴宇轩", "createTime": at("12-16 12:40"), "text": "今天中午吃什么"}
THREE = json.dumps({"announcements": [1], "punishments": [
    {"message": 1, "member": 2, "amount": "60个波比", "reason": "宿舍中午未打扫"},
    {"message": 1, "member": 1, "amount": "120个波比", "reason": "非厨房未打扫（昨日）"},
    {"message": 1, "member": 1, "amount": "60个波比", "reason": "非厨房未打扫（今日）"}]}, ensure_ascii=False)


class FakeDws:
    def __init__(self, messages):
        self.messages, self.dms, self.replies = messages, [], []

    def read_group_raw(self, group, start_iso):
        return list(self.messages)

    def group_members(self, group):
        return MEMBERS

    def send_dm_open_id(self, open_id, text):
        self.dms.append((open_id, text))

    def reply_group_message(self, group, msg_id, text, ids):
        self.replies.append((msg_id, text, ids))


class PunishTest(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)")
        self.prompts, self.reply = [], "{}"
        names = ("GROUP", "ISSUERS", "UTC_OFFSET", "REMIND_AT", "ESCALATE_AT", "DONE_EMOJI", "REPORT_TO", "SEND", "call_model", "_now")
        self.saved = {n: getattr(punish, n) for n in names}
        punish.GROUP, punish.ISSUERS, punish.UTC_OFFSET = "g-world", {}, 7
        punish.REMIND_AT, punish.ESCALATE_AT, punish.DONE_EMOJI = "08:30", "11:00", "加一"
        punish.REPORT_TO, punish.SEND = "", False
        punish.call_model = lambda p: (self.prompts.append(p), self.reply)[1]
        self.set_now("12-16 13:00")

    def tearDown(self):
        for n, v in self.saved.items():
            setattr(punish, n, v)

    def set_now(self, s):  # 北京时间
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

    def test_times_are_thai_local(self):
        # 北京 12:51 = 泰国 11:51，已过当天 08:30 → 第二天泰国 08:30 = 北京 09:30；11:00 泰国 = 北京 12:00
        r = punish.remind_time(datetime(2026, 12, 16, 12, 51))
        self.assertEqual(r, datetime(2026, 12, 17, 9, 30))
        self.assertEqual(punish.escalate_time(r), datetime(2026, 12, 17, 12, 0))
        # 北京 09:00 = 泰国 08:00，当天 08:30 还没到 → 当天提醒
        self.assertEqual(punish.remind_time(datetime(2026, 12, 16, 9, 0)), datetime(2026, 12, 16, 9, 30))

    def test_records_each_punishment_and_skips_chatter(self):
        self.reply = THREE
        dws = FakeDws([CHAT, MSG])
        self.assertEqual(self.run_round(dws)["new"], 3)
        prompt = self.prompts[-1]
        self.assertIn("今日卫生@吴宇轩", prompt)
        self.assertNotIn("今天中午吃什么", prompt)  # 没名单时只送带 @ 的消息
        self.assertIn("[3] Ginsburg / 金", prompt)
        self.assertIn("只是被 @ 来通知、监督、记录的人", prompt)
        r = self.rows()
        self.assertEqual([(x["member_name"], x["amount"]) for x in r],
                         [("周怡君", "60个波比"), ("吴宇轩", "120个波比"), ("吴宇轩", "60个波比")])
        self.assertEqual((r[0]["remind_at"], r[0]["escalate_at"]), ("2026-12-17T09:30:00", "2026-12-17T12:00:00"))
        # 汇总消息又列一遍：已经记过的放进提示词，让模型别重复记
        dws.messages = [CHAT, MSG, {"messageId": "m2", "sender": "李汶熹 Lizzy", "createTime": at("12-16 21:50"),
                                    "text": "今日卫生（最终）@吴宇轩 60个波比@Ginsburg"}]
        self.reply = "{}"
        self.run_round(dws)
        self.assertIn("12-16 12:51 吴宇轩 60个波比（非厨房未打扫（今日））", self.prompts[-1])
        n = len(self.prompts)
        self.assertEqual(self.run_round(dws)["new"], 0)  # 没有新消息：不调用模型、不重复记录
        self.assertEqual(len(self.prompts), n)
        self.assertEqual(len(self.rows()), 3)

    def test_only_plus_one_by_the_person_counts(self):
        self.reply = json.dumps({"punishments": [{"message": 1, "member": 1, "amount": "60个波比"}]}, ensure_ascii=False)
        msg = dict(MSG)
        dws = FakeDws([msg])
        self.run_round(dws)
        msg["reactions"] = {"details": [{"emoji": "加一", "replyUsers": ["Ginsburg"]},   # 别人回的不算
                                        {"emoji": "OK", "replyUsers": ["吴宇轩"]}]}      # 本人回别的表情不算
        self.assertEqual(self.run_round(dws)["done"], 0)
        msg["reactions"]["details"].append({"emoji": "加一", "replyUsers": ["吴宇轩"]})
        self.assertEqual(self.run_round(dws)["done"], 1)

    def test_remind_then_escalate_dry_run_by_default(self):
        self.reply = THREE
        dws = FakeDws([MSG])
        self.run_round(dws)
        self.set_now("12-17 09:29")
        self.assertFalse(punish.due(self.conn))
        self.set_now("12-17 09:30")  # 泰国 08:30
        self.assertTrue(punish.due(self.conn))
        self.assertEqual(self.run_round(dws)["reminded"], 3)
        self.assertEqual((dws.dms, dws.replies), ([], []))  # 演练：不发
        self.assertEqual(self.run_round(dws)["reminded"], 0)  # 只提醒一次
        self.assertFalse(punish.due(self.conn))
        self.set_now("12-17 12:00")  # 泰国 11:00
        self.assertTrue(punish.due(self.conn))
        self.assertEqual(self.run_round(dws)["escalated"], 3)
        self.assertEqual(dws.replies, [])

    def test_send_mode_dm_then_group_at_skips_done(self):
        punish.SEND = True
        self.reply = THREE
        msg = dict(MSG)
        dws = FakeDws([msg])
        self.run_round(dws)
        msg["reactions"] = {"details": [{"emoji": "加一", "replyUsers": ["周怡君"]}]}  # 周怡君提醒前就做完了
        self.set_now("12-17 09:31")
        self.run_round(dws)
        self.assertEqual([x[0] for x in dws.dms], ["o-wu"])  # 同一个人的两项合成一条私信
        self.assertIn("120个波比（非厨房未打扫（昨日））、60个波比（非厨房未打扫（今日））", dws.dms[0][1])
        self.assertIn("在 12-16 11:51 记的", dws.dms[0][1])  # 北京 12:51 = 泰国 11:51：发给同学的一律用当地时间
        self.assertIn("回「加一」", dws.dms[0][1])
        self.assertIn("11:00 前没回的，会在群里 @ 你", dws.dms[0][1])
        self.set_now("12-17 12:01")
        self.run_round(dws)
        self.assertEqual(len(dws.replies), 1)  # 同一条原消息的人合成一条群回复
        msg_id, text, ids = dws.replies[0]
        self.assertEqual((msg_id, ids), ("m1", ["o-wu"]))
        self.assertIn("<@o-wu> 120个波比、60个波比", text)  # 每人只 @ 一次
        self.assertEqual(text.count("<@o-wu>"), 1)
        self.assertNotIn("o-zhou", text)

    def test_issuers_list_and_daily_report(self):
        punish.SEND = True
        punish.ISSUERS = punish._parse_issuers("李汶熹:o-li, 宫一理")  # 一个按 ID 认，一个按名字认
        punish.REPORT_TO = "吴宇轩"
        self.reply = THREE
        dws = FakeDws([CHAT, MSG])
        self.run_round(dws)
        self.assertNotIn("今天中午吃什么", self.prompts[-1])  # 不是委员发的不送模型
        self.assertIn("公布惩罚或检查结果", self.prompts[-1])
        self.set_now("12-17 09:30")
        self.run_round(dws)
        report = [t for o, t in dws.dms if t.startswith("【惩罚日报】")]
        self.assertEqual(len(report), 1)
        self.assertIn("12-16 08:30 – 12-17 08:30", report[0])
        self.assertIn("没有公布惩罚的委员：宫一理", report[0])  # 李汶熹（按 ID 认出）公布了，宫一理没有
        self.assertIn("吴宇轩 120个波比（非厨房未打扫（昨日）） · 李汶熹 12-16 11:51", report[0])  # 日报显示真名和当地时间
        self.assertIn("吴宇轩 120个波比", report[0])
        n = len(dws.dms)
        self.run_round(dws)
        self.assertEqual(len(dws.dms), n)  # 日报一天只发一次
        self.assertFalse(punish.due(self.conn))

    def test_dry_run_still_sends_report_to_admin_only(self):
        punish.REPORT_TO = "吴宇轩"
        self.reply = THREE
        dws = FakeDws([MSG])
        self.run_round(dws)
        self.set_now("12-17 09:30")
        self.run_round(dws)
        self.assertEqual(len(dws.dms), 1)  # 只有日报，给同学的提醒没发
        self.assertEqual(dws.dms[0][0], "o-wu")
        self.assertIn("演练模式", dws.dms[0][1])

    def test_issuer_matched_by_id_even_after_nick_change(self):
        punish.ISSUERS = punish._parse_issuers("谢蓝萱:o-lucy")
        renamed = {"messageId": "m9", "sender": "Lucy 逗（改了昵称）", "senderId": "o-lucy", "createTime": at("12-16 13:00"), "text": "今日卫生全部合格"}
        other = {"messageId": "m8", "sender": "谢蓝萱", "senderId": "o-someone-else", "createTime": at("12-16 12:59"), "text": "@吴宇轩 冒名 60个波比"}
        self.reply = json.dumps({"announcements": [1], "punishments": []})
        self.run_round(FakeDws([other, renamed]))
        self.assertIn("今日卫生全部合格", self.prompts[-1])
        self.assertNotIn("冒名", self.prompts[-1])  # 只看 ID，名字一样也不算
        self.assertEqual(self.conn.execute("SELECT issuer FROM punish_announcements").fetchone()[0], "谢蓝萱")

    def test_model_failure_keeps_cursor(self):
        self.reply = "我觉得没有"
        stats = self.run_round(FakeDws([MSG]))  # 识别失败不抛错：后面的提醒、日报照常
        self.assertIn("识别失败", stats["error"])
        self.assertEqual(self.get(self.conn, "pn_cursor:g-world"), "")  # 游标不动，下一轮重来
        self.assertEqual(len(self.prompts), 2)  # 带着错误提示重试过一次

    def test_disabled_without_group(self):
        punish.GROUP = ""
        self.assertEqual(self.run_round(FakeDws([MSG]))["new"], 0)
        self.assertFalse(punish.due(self.conn))
        self.assertEqual(self.prompts, [])


if __name__ == "__main__":
    unittest.main()
